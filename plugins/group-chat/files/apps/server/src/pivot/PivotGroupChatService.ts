// @effect-diagnostics nodeBuiltinImport:off -- Uses node:crypto for unique IDs.
import * as NodeCrypto from "node:crypto";
import {
  type ChatAttachment,
  IsoDateTime,
  type PivotAssistantAttachment,
  PivotGroupChatActionInput,
  PivotGroupChatCreateInput,
  PivotGroupChatDeleteResult,
  PivotGroupChatDetail,
  PivotGroupChatError,
  PivotGroupChatFinalReport,
  PivotGroupChatGetInput,
  PivotGroupChatInterjectInput,
  PivotGroupChatLedger,
  PivotGroupChatListResult,
  PivotGroupChatMember,
  PivotGroupChatMessage,
  PivotGroupChatRenameInput,
  PivotGroupChatSnapshot,
  PivotGroupChatSummary,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import { createAttachmentId, resolveAttachmentPath } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import { inferImageExtension } from "../imageMime.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import {
  decodeBase64Payload,
  isTextLikeAttachment,
  sanitizeAttachmentExt,
} from "./GroupAttachments.ts";
import {
  buildFallbackFinalReport,
  buildFinalReportPrompt,
  buildMemberTurnPrompt,
  buildStatsAuditPrompt,
  buildSupervisorAuditPrompt,
  computeNormalizedMemberStats,
  computeRoundSpeakerOrder,
  evaluateGuardrailDecision,
  parseFinalReport,
  parseStatsAudit,
  parseSupervisorVerdict,
} from "./PivotGroupChatPrompts.ts";
import { PivotGroupChatRunner } from "./PivotGroupChatRunner.ts";
import { PivotGroupChatStore } from "./PivotGroupChatStore.ts";
import {
  clearSmartRouterQuotaExhausted,
  isUsageLimitErrorMessage,
  parseQuotaResetAtIso,
} from "./SmartRouterQuotaTracker.ts";

export interface PivotGroupChatServiceShape {
  readonly listChats: () => Effect.Effect<PivotGroupChatListResult, PivotGroupChatError>;
  readonly subscribeList: () => Stream.Stream<PivotGroupChatListResult, PivotGroupChatError>;
  readonly getChat: (
    input: PivotGroupChatGetInput,
  ) => Effect.Effect<PivotGroupChatSnapshot, PivotGroupChatError>;
  readonly subscribeChat: (
    input: PivotGroupChatGetInput,
  ) => Stream.Stream<PivotGroupChatSnapshot, PivotGroupChatError>;
  readonly createChat: (
    input: PivotGroupChatCreateInput,
  ) => Effect.Effect<PivotGroupChatSnapshot, PivotGroupChatError>;
  readonly startChat: (
    input: PivotGroupChatActionInput,
  ) => Effect.Effect<PivotGroupChatSnapshot, PivotGroupChatError>;
  readonly pauseChat: (
    input: PivotGroupChatActionInput,
  ) => Effect.Effect<PivotGroupChatSnapshot, PivotGroupChatError>;
  readonly resumeChat: (
    input: PivotGroupChatActionInput,
  ) => Effect.Effect<PivotGroupChatSnapshot, PivotGroupChatError>;
  readonly stopAndReport: (
    input: PivotGroupChatActionInput,
  ) => Effect.Effect<PivotGroupChatSnapshot, PivotGroupChatError>;
  readonly interject: (
    input: PivotGroupChatInterjectInput,
  ) => Effect.Effect<PivotGroupChatSnapshot, PivotGroupChatError>;
  readonly renameChat: (
    input: PivotGroupChatRenameInput,
  ) => Effect.Effect<PivotGroupChatSnapshot, PivotGroupChatError>;
  readonly deleteChat: (
    input: PivotGroupChatActionInput,
  ) => Effect.Effect<PivotGroupChatDeleteResult, PivotGroupChatError>;
}

export class PivotGroupChatService extends Context.Service<
  PivotGroupChatService,
  PivotGroupChatServiceShape
>()("t3/pivot/PivotGroupChatService") {}

export const PivotGroupChatQuotaPollIntervalMs = Context.Reference<number>(
  "t3/pivot/PivotGroupChatQuotaPollIntervalMs",
  {
    defaultValue: () => 60_000,
  },
);

const MEMBER_COLOR_TOKENS = [
  "sky",
  "violet",
  "amber",
  "emerald",
  "rose",
  "cyan",
  "orange",
  "indigo",
] as const;

const DEFAULT_MAX_ROUNDS = 12;
const MIN_MAX_ROUNDS = 2;
const MAX_MAX_ROUNDS = 100;
const DEFAULT_STAGNANT_LIMIT = 2;
const MIN_STAGNANT_LIMIT = 1;
const MAX_STAGNANT_LIMIT = 10;
const MAX_GROUP_CHAT_ATTACHMENTS = 6;
const MAX_GROUP_CHAT_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const MAX_GROUP_CHAT_TEXT_PREVIEW_CHARS = 8_000;

function nowIso(): IsoDateTime {
  return DateTime.formatIso(DateTime.nowUnsafe()) as IsoDateTime;
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function deriveChatTitle(rawTitle: string | undefined, topic: string): string {
  const explicit = rawTitle?.trim();
  if (explicit) return explicit;
  const trimmedTopic = topic.trim();
  if (!trimmedTopic) return "新群聊";
  const firstLine = trimmedTopic.split(/\r?\n/)[0]?.trim() ?? "群聊讨论";
  return firstLine.length > 36 ? `${firstLine.slice(0, 36)}…` : firstLine || "群聊讨论";
}

function errorMessageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

const makePivotGroupChatService = Effect.gen(function* () {
  const store = yield* PivotGroupChatStore;
  const runner = yield* PivotGroupChatRunner;
  const serviceScope = yield* Effect.scope;
  const maybeServerConfig = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  const maybeFs = yield* Effect.serviceOption(FileSystem.FileSystem);
  const maybePath = yield* Effect.serviceOption(Path.Path);
  const maybeProviderRegistry = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
  const quotaPollIntervalMs = yield* PivotGroupChatQuotaPollIntervalMs;

  yield* store.recoverInterruptedChats(nowIso());

  const startingChats = yield* Ref.make<ReadonlySet<string>>(new Set());
  const activeFibersRef = yield* Ref.make<ReadonlyMap<string, Fiber.Fiber<void, never>>>(new Map());
  const quotaWatchFibersRef = yield* Ref.make<
    ReadonlyMap<string, { readonly token: symbol; readonly fiber: Fiber.Fiber<void, never> }>
  >(new Map());
  const activeSpeakersRef = yield* Ref.make<ReadonlyMap<string, ReadonlyArray<string>>>(new Map());
  const chatPubSub = yield* PubSub.unbounded<string>();
  const listPubSub = yield* PubSub.unbounded<void>();

  const notifyChanged = (chatId: string) =>
    Effect.all([PubSub.publish(chatPubSub, chatId), PubSub.publish(listPubSub, undefined)], {
      concurrency: "unbounded",
    }).pipe(Effect.asVoid);

  const cancelQuotaWatch = Effect.fn("PivotGroupChatService.cancelQuotaWatch")(function* (
    chatId: string,
  ) {
    const watchers = yield* Ref.get(quotaWatchFibersRef);
    const existing = watchers.get(chatId);
    if (existing) {
      yield* Ref.update(quotaWatchFibersRef, (current) => {
        const next = new Map(current);
        next.delete(chatId);
        return next;
      });
      yield* Fiber.interrupt(existing.fiber);
    }
  });

  const setActiveSpeakers = (chatId: string, speakerIds: ReadonlyArray<string>) =>
    Ref.update(activeSpeakersRef, (current) => {
      const next = new Map(current);
      if (speakerIds.length === 0) next.delete(chatId);
      else next.set(chatId, speakerIds);
      return next;
    });

  const requireChatDetail = Effect.fn("PivotGroupChatService.requireChatDetail")(function* (
    chatId: string,
  ) {
    const detail = yield* store.getChat(chatId);
    if (!detail) {
      return yield* new PivotGroupChatError({ message: `Group chat ${chatId} was not found.` });
    }
    const speakersMap = yield* Ref.get(activeSpeakersRef);
    return {
      ...detail,
      activeSpeakerMemberIds: speakersMap.get(chatId) ?? [],
    } satisfies PivotGroupChatDetail;
  });

  const withDiscussionStart =
    <I extends { readonly chatId: string }, A>(
      action: (input: I) => Effect.Effect<A, PivotGroupChatError>,
    ) =>
    (input: I) =>
      Effect.acquireUseRelease(
        Ref.modify(startingChats, (current) =>
          current.has(input.chatId) ? [false, current] : [true, new Set(current).add(input.chatId)],
        ),
        (acquired) =>
          acquired
            ? action(input)
            : Effect.fail(
                new PivotGroupChatError({ message: "群聊正在处理启动请求，请稍后重试。" }),
              ),
        (acquired) =>
          acquired
            ? Ref.update(startingChats, (current) => {
                const next = new Set(current);
                next.delete(input.chatId);
                return next;
              })
            : Effect.void,
      );

  const checkDiscussionStart = Effect.fn("PivotGroupChatService.checkDiscussionStart")(function* (
    chat: PivotGroupChatDetail,
  ) {
    if (chat.status === "running") return chat;
    yield* runner.validateModels(chat);
    return yield* requireChatDetail(chat.chatId);
  });

  const getChatSnapshot = Effect.fn("PivotGroupChatService.getChatSnapshot")(function* (
    chatId: string,
  ) {
    const chat = yield* requireChatDetail(chatId);
    const messages = yield* store.listMessages(chatId);
    return { chat, messages } satisfies PivotGroupChatSnapshot;
  });

  let launchDiscussionFiberRef: (chatId: string) => Effect.Effect<void, PivotGroupChatError> = () =>
    Effect.void;
  let launchSynthesizeFiberRef: (
    chatId: string,
    outcome: "consensus" | "diverged",
    stopReason: "consensus" | "stalled" | "max_rounds" | "user_stopped",
  ) => Effect.Effect<void, PivotGroupChatError> = () => Effect.void;

  const checkMemberQuotaBeforeTurn = Effect.fn("PivotGroupChatService.checkMemberQuotaBeforeTurn")(
    function* (member: PivotGroupChatMember) {
      if (Option.isNone(maybeProviderRegistry)) return null;
      const providers = yield* maybeProviderRegistry.value.getProviders.pipe(
        Effect.orElseSucceed(() => []),
      );
      const target = providers.find(
        (p) => String(p.instanceId) === String(member.modelSelection.instanceId),
      );
      if (!target) return null;
      const win = exhaustedUsageWindow(
        target,
        DateTime.toEpochMillis(DateTime.nowUnsafe()),
        member.modelSelection.model,
      );
      if (!win) return null;
      return {
        providerInstanceId: String(member.modelSelection.instanceId),
        model: member.modelSelection.model,
        resetAt: win.resetsAt ?? null,
        detail: win.resetsAt
          ? `当前额度已达上限（预计恢复时间：${win.resetsAt}）`
          : "当前额度已达上限",
      };
    },
  );

  const pauseForQuotaRecovery = Effect.fn("PivotGroupChatService.pauseForQuotaRecovery")(
    function* (input: {
      readonly chatId: string;
      readonly round: number;
      readonly targetLabel: string;
      readonly providerInstanceId: string;
      readonly model: string;
      readonly resetAt: string | null;
      readonly detail: string;
      readonly resumePhase:
        | { readonly kind: "discussion" }
        | {
            readonly kind: "synthesize";
            readonly outcome: "consensus" | "diverged";
            readonly stopReason: "consensus" | "stalled" | "max_rounds" | "user_stopped";
          };
    }) {
      yield* cancelQuotaWatch(input.chatId);
      yield* setActiveSpeakers(input.chatId, []);
      const chat = yield* requireChatDetail(input.chatId);
      const currentMessages = yield* store.listMessages(input.chatId);
      const lastMsg = currentMessages.at(-1);
      const modelTag = `${input.providerInstanceId} / ${input.model}`;
      const pollSeconds = Math.max(1, Math.round(quotaPollIntervalMs / 1000));
      const pollLabel =
        pollSeconds >= 60 ? `每 ${Math.round(pollSeconds / 60)} 分钟` : `每 ${pollSeconds} 秒`;

      if (
        !(
          lastMsg?.kind === "system" &&
          lastMsg.senderLabel === "额度暂停等待" &&
          lastMsg.content.includes(modelTag)
        )
      ) {
        yield* store.appendMessage({
          chatId: input.chatId,
          round: input.round,
          kind: "system",
          memberId: null,
          senderLabel: "额度暂停等待",
          modelSelection: null,
          content: `${input.targetLabel}（${modelTag}）额度不足：${input.detail}。群聊已自动暂停，系统将${pollLabel}检测额度，恢复后自动继续。`,
        });
      }

      const waitStatusText = `等待 ${input.targetLabel}（${modelTag}）额度恢复，已自动暂停并持续轮询检测…`;
      yield* store.updateChat({
        ...chat,
        status: "paused",
        lastError: waitStatusText,
        updatedAt: nowIso(),
      });
      yield* notifyChanged(input.chatId);

      const resetAtMs = input.resetAt ? Date.parse(input.resetAt) : Number.NaN;
      const watchToken = Symbol("quota-watch");
      const clearOwnWatcherEntry = Ref.update(quotaWatchFibersRef, (current) => {
        if (current.get(input.chatId)?.token !== watchToken) return current;
        const next = new Map(current);
        next.delete(input.chatId);
        return next;
      });
      const watcher = yield* Effect.gen(function* () {
        while (true) {
          yield* Effect.sleep(Duration.millis(quotaPollIntervalMs));
          const latest = yield* store.getChat(input.chatId).pipe(Effect.orElseSucceed(() => null));
          if (
            !latest ||
            latest.status !== "paused" ||
            !latest.lastError?.includes("等待 ") ||
            !latest.lastError?.includes("额度恢复")
          ) {
            return;
          }

          let recovered = false;
          if (Option.isSome(maybeProviderRegistry)) {
            yield* maybeProviderRegistry.value
              .refreshUsageLimits(ProviderInstanceId.make(input.providerInstanceId))
              .pipe(Effect.ignore);
            const providers = yield* maybeProviderRegistry.value.getProviders.pipe(
              Effect.orElseSucceed(() => []),
            );
            const provider = providers.find(
              (p) => String(p.instanceId) === input.providerInstanceId,
            );
            if (provider?.usageLimits) {
              const stillExhausted = exhaustedUsageWindow(
                provider,
                DateTime.toEpochMillis(DateTime.nowUnsafe()),
                input.model,
              );
              recovered = stillExhausted === undefined;
            } else {
              const nowMs = DateTime.toEpochMillis(DateTime.nowUnsafe());
              recovered = !Number.isFinite(resetAtMs) || nowMs >= resetAtMs;
            }
          } else {
            const nowMs = DateTime.toEpochMillis(DateTime.nowUnsafe());
            recovered = !Number.isFinite(resetAtMs) || nowMs >= resetAtMs;
          }

          if (!recovered) continue;

          clearSmartRouterQuotaExhausted(
            input.providerInstanceId,
            input.model,
            input.providerInstanceId,
          );
          yield* store.appendMessage({
            chatId: input.chatId,
            round: latest.currentRound,
            kind: "system",
            memberId: null,
            senderLabel: "额度已恢复",
            modelSelection: null,
            content: `${input.targetLabel}（${modelTag}）额度已恢复，自动继续群聊。`,
          });
          // Clear our registry entry before launching resumed work so launchDiscussionFiber's
          // cancelQuotaWatch call does not interrupt this watcher fiber mid-handoff.
          yield* clearOwnWatcherEntry;
          if (input.resumePhase.kind === "discussion") {
            yield* launchDiscussionFiberRef(input.chatId).pipe(Effect.ignore);
          } else {
            const synthPhase = input.resumePhase;
            yield* launchSynthesizeFiberRef(
              input.chatId,
              synthPhase.outcome,
              synthPhase.stopReason,
            ).pipe(Effect.ignore);
          }
          return;
        }
      }).pipe(
        Effect.ignoreCause,
        Effect.ensuring(clearOwnWatcherEntry),
        Effect.forkIn(serviceScope),
      );
      yield* Ref.update(quotaWatchFibersRef, (map) =>
        new Map(map).set(input.chatId, { token: watchToken, fiber: watcher }),
      );
    },
  );

  const synthesizeAndFinish = Effect.fn("PivotGroupChatService.synthesizeAndFinish")(function* (
    chatId: string,
    outcome: "consensus" | "diverged",
    stopReason: "consensus" | "stalled" | "max_rounds" | "user_stopped",
  ) {
    let chat = yield* requireChatDetail(chatId);
    yield* setActiveSpeakers(chatId, ["synthesizer"]);
    chat = { ...chat, status: "synthesizing", stopReason, updatedAt: nowIso() };
    yield* store.updateChat(chat);
    yield* notifyChanged(chatId);

    const allMessages = yield* store.listMessages(chatId);
    const prompt = buildFinalReportPrompt({ chat, outcome, stopReason, allMessages });
    const rawReportResult = yield* runner.runReportSynthesis({ chat, prompt }).pipe(Effect.result);
    if (
      rawReportResult._tag === "Failure" &&
      (rawReportResult.failure.code === "quota_exhausted" ||
        isUsageLimitErrorMessage(rawReportResult.failure.message))
    ) {
      const err = rawReportResult.failure;
      yield* pauseForQuotaRecovery({
        chatId,
        round: chat.currentRound,
        targetLabel: "监督汇总员",
        providerInstanceId:
          err.providerInstanceId ?? String(chat.supervisor.modelSelection.instanceId),
        model: err.model ?? chat.supervisor.modelSelection.model,
        resetAt: err.resetAt ?? parseQuotaResetAtIso(err.message),
        detail: err.message,
        resumePhase: { kind: "synthesize", outcome, stopReason },
      });
      return chat;
    }

    const generatedAt = nowIso();
    const fallbackInput = { chat, outcome, stopReason, allMessages, generatedAt };
    let report: PivotGroupChatFinalReport =
      rawReportResult._tag === "Success"
        ? parseFinalReport(rawReportResult.success, fallbackInput)
        : buildFallbackFinalReport(fallbackInput);

    // Second pass: dedicated chronological origin-attribution & stats audit (with compact fallback retry)
    const statsPrompt = buildStatsAuditPrompt({
      chat,
      allMessages,
      finalConsensusPoints: report.consensusPoints,
      recommendedPlanMarkdown: report.recommendedPlanMarkdown,
    });
    const statsResult = yield* runner
      .runReportSynthesis({ chat, prompt: statsPrompt })
      .pipe(Effect.result);
    if (
      statsResult._tag === "Failure" &&
      (statsResult.failure.code === "quota_exhausted" ||
        isUsageLimitErrorMessage(statsResult.failure.message))
    ) {
      const err = statsResult.failure;
      yield* pauseForQuotaRecovery({
        chatId,
        round: chat.currentRound,
        targetLabel: "统计审计员",
        providerInstanceId:
          err.providerInstanceId ?? String(chat.supervisor.modelSelection.instanceId),
        model: err.model ?? chat.supervisor.modelSelection.model,
        resetAt: err.resetAt ?? parseQuotaResetAtIso(err.message),
        detail: err.message,
        resumePhase: { kind: "synthesize", outcome, stopReason },
      });
      return chat;
    }

    const firstPassAudit =
      statsResult._tag === "Success"
        ? parseStatsAudit(statsResult.success, {
            chat,
            allMessages,
            consensusPoints: report.consensusPoints,
          })
        : null;

    if (firstPassAudit && !firstPassAudit.usedFallback) {
      report = {
        ...report,
        finalPlanItems: [...firstPassAudit.finalPlanItems],
        memberStats: [...firstPassAudit.memberStats],
      };
    } else {
      const fallbackAuditorSelection = chat.members.find(
        (m) =>
          String(m.modelSelection.instanceId) !==
            String(chat.supervisor.modelSelection.instanceId) ||
          m.modelSelection.model !== chat.supervisor.modelSelection.model,
      )?.modelSelection;
      const compactStatsPrompt = buildStatsAuditPrompt({
        chat,
        allMessages,
        finalConsensusPoints: report.consensusPoints,
        recommendedPlanMarkdown: report.recommendedPlanMarkdown,
        compact: true,
      });
      const retryResult = yield* runner
        .runReportSynthesis({
          chat,
          prompt: compactStatsPrompt,
          ...(fallbackAuditorSelection ? { modelSelectionOverride: fallbackAuditorSelection } : {}),
        })
        .pipe(Effect.result);
      if (
        retryResult._tag === "Failure" &&
        (retryResult.failure.code === "quota_exhausted" ||
          isUsageLimitErrorMessage(retryResult.failure.message))
      ) {
        const err = retryResult.failure;
        yield* pauseForQuotaRecovery({
          chatId,
          round: chat.currentRound,
          targetLabel: "统计审计员",
          providerInstanceId:
            err.providerInstanceId ??
            String((fallbackAuditorSelection ?? chat.supervisor.modelSelection).instanceId),
          model: err.model ?? (fallbackAuditorSelection ?? chat.supervisor.modelSelection).model,
          resetAt: err.resetAt ?? parseQuotaResetAtIso(err.message),
          detail: err.message,
          resumePhase: { kind: "synthesize", outcome, stopReason },
        });
        return chat;
      }
      const retryAudit =
        retryResult._tag === "Success"
          ? parseStatsAudit(retryResult.success, {
              chat,
              allMessages,
              consensusPoints: report.consensusPoints,
            })
          : null;
      const chosenAudit =
        retryAudit && !retryAudit.usedFallback
          ? retryAudit
          : (firstPassAudit ??
            retryAudit ??
            computeNormalizedMemberStats({
              chat,
              allMessages,
              consensusPoints: report.consensusPoints,
            }));
      report = {
        ...report,
        finalPlanItems: [...chosenAudit.finalPlanItems],
        memberStats: [...chosenAudit.memberStats],
      };
    }

    if (
      Option.isSome(maybeServerConfig) &&
      Option.isSome(maybeFs) &&
      Option.isSome(maybePath) &&
      report.transcriptMarkdown
    ) {
      const transcriptsDir = maybePath.value.join(
        maybeServerConfig.value.baseDir,
        "userdata",
        "pivot-group-chat-transcripts",
      );
      const transcriptFile = maybePath.value.join(transcriptsDir, `${chatId}.md`);
      yield* maybeFs.value.makeDirectory(transcriptsDir, { recursive: true }).pipe(
        Effect.flatMap(() =>
          maybeFs.value.writeFileString(transcriptFile, report.transcriptMarkdown!),
        ),
        Effect.ignore,
      );
    }

    yield* store.appendMessage({
      chatId,
      round: chat.currentRound,
      kind: "final_report",
      memberId: null,
      senderLabel: outcome === "consensus" ? "最终共识方案" : "多方分歧决策报告",
      modelSelection: chat.supervisor.modelSelection,
      content: report.recommendedPlanMarkdown,
      createdAt: generatedAt,
    });

    const finalStatus = outcome === "consensus" ? "completed" : "stopped";
    yield* setActiveSpeakers(chatId, []);
    const updatedChat: PivotGroupChatDetail = {
      ...chat,
      status: finalStatus,
      stopReason,
      finalReport: report,
      lastError: null,
      activeSpeakerMemberIds: [],
      updatedAt: nowIso(),
    };
    yield* store.updateChat(updatedChat);
    yield* notifyChanged(chatId);
    return updatedChat;
  });

  launchSynthesizeFiberRef = Effect.fn("PivotGroupChatService.launchSynthesizeFiber")(function* (
    chatId: string,
    outcome: "consensus" | "diverged",
    stopReason: "consensus" | "stalled" | "max_rounds" | "user_stopped",
  ) {
    const latest = yield* requireChatDetail(chatId);
    yield* store.updateChat({
      ...latest,
      status: "synthesizing",
      lastError: null,
      updatedAt: nowIso(),
    });
    yield* notifyChanged(chatId);
    const fiber = yield* synthesizeAndFinish(chatId, outcome, stopReason).pipe(
      Effect.asVoid,
      Effect.ignoreCause,
      Effect.ensuring(
        Ref.update(activeFibersRef, (current) => {
          const next = new Map(current);
          next.delete(chatId);
          return next;
        }),
      ),
      Effect.forkIn(serviceScope),
    );
    yield* Ref.update(activeFibersRef, (map) => new Map(map).set(chatId, fiber));
  });

  const persistMemberBackingThread = Effect.fn("PivotGroupChatService.persistMemberBackingThread")(
    function* (chat: PivotGroupChatDetail, memberId: string, backingThreadId: string | null) {
      if (!backingThreadId) return chat;
      const existing = chat.members.find((m) => m.id === memberId);
      if (!existing || existing.backingThreadId === backingThreadId) return chat;
      const nextMembers = chat.members.map((m) =>
        m.id === memberId ? { ...m, backingThreadId } : m,
      );
      const updated = { ...chat, members: nextMembers, updatedAt: nowIso() };
      yield* store.updateChat(updated);
      return updated;
    },
  );

  const collectTurnImageAttachments = Effect.fn(
    "PivotGroupChatService.collectTurnImageAttachments",
  )(function* (messages: ReadonlyArray<PivotGroupChatMessage>, isIncrementalThreadTurn: boolean) {
    if (Option.isNone(maybeServerConfig) || Option.isNone(maybeFs)) {
      return [] as ReadonlyArray<ChatAttachment>;
    }
    const { attachmentsDir } = maybeServerConfig.value;
    const targetMessages = isIncrementalThreadTurn
      ? messages.filter((m) => m.kind === "user").slice(-1)
      : messages.filter((m) => m.kind === "user");
    const seenIds = new Set<string>();
    const resolved: Array<ChatAttachment> = [];
    for (const msg of targetMessages) {
      for (const att of msg.attachments ?? []) {
        if (att.kind !== "image" || seenIds.has(att.id)) continue;
        const candidate: ChatAttachment = {
          type: "image",
          id: att.id,
          name: att.name,
          mimeType: att.mimeType,
          sizeBytes: att.sizeBytes,
        };
        const filePath = resolveAttachmentPath({ attachmentsDir, attachment: candidate });
        if (!filePath) continue;
        const exists = yield* maybeFs.value
          .exists(filePath)
          .pipe(Effect.orElseSucceed(() => false));
        if (exists) {
          seenIds.add(att.id);
          resolved.push(candidate);
        }
      }
    }
    return resolved;
  });

  const runMemberWithState = Effect.fn("PivotGroupChatService.runMemberWithState")(
    function* (input: {
      readonly chat: PivotGroupChatDetail;
      readonly member: PivotGroupChatMember;
      readonly round: number;
      readonly allMessages: ReadonlyArray<PivotGroupChatMessage>;
      readonly currentRoundPriorMessages: ReadonlyArray<PivotGroupChatMessage>;
      readonly nextRoundFocus: string | null;
    }) {
      const isIncrementalThreadTurn =
        input.chat.mode === "deep" &&
        input.chat.projectId !== null &&
        input.member.backingThreadId !== null;
      const attachments = yield* collectTurnImageAttachments(
        input.allMessages,
        isIncrementalThreadTurn,
      );
      const prompt = buildMemberTurnPrompt({
        chat: input.chat,
        member: input.member,
        round: input.round,
        isIncrementalThreadTurn,
        currentRoundPriorMessages: input.currentRoundPriorMessages,
        allMessages: input.allMessages,
        nextRoundFocus: input.nextRoundFocus,
      });
      return yield* runner
        .runMemberTurn({
          chat: input.chat,
          member: input.member,
          round: input.round,
          prompt,
          ...(attachments.length > 0 ? { attachments } : {}),
        })
        .pipe(Effect.result);
    },
  );

  const runDiscussionBody = Effect.fn("PivotGroupChatService.runDiscussionBody")(function* (
    chatId: string,
  ) {
    let nextRoundFocus: string | null = null;
    let initialMessages = yield* store.listMessages(chatId);
    let initialChat = yield* requireChatDetail(chatId);
    let resumeMidRound =
      initialChat.currentRound > 0 &&
      !initialMessages.some(
        (m) => m.kind === "supervisor_verdict" && m.round === initialChat.currentRound,
      );

    while (true) {
      let chat = yield* requireChatDetail(chatId);
      if (chat.status !== "running") break;

      if (!resumeMidRound && chat.currentRound >= chat.maxRounds) {
        yield* synthesizeAndFinish(chatId, "diverged", "max_rounds");
        break;
      }

      const round = resumeMidRound ? chat.currentRound : chat.currentRound + 1;
      resumeMidRound = false;
      if (chat.currentRound !== round || chat.lastError !== null) {
        chat = {
          ...chat,
          currentRound: round,
          lastError: null,
          updatedAt: nowIso(),
        };
        yield* store.updateChat(chat);
        yield* notifyChanged(chatId);
      }

      const orderedMembers = computeRoundSpeakerOrder(chat.members, round, chatId);
      let allMessages = yield* store.listMessages(chatId);
      const existingRoundMessages = allMessages.filter(
        (m) => m.kind === "agent_turn" && m.round === round,
      );
      const alreadySpokenIds = new Set(
        existingRoundMessages.map((m) => m.memberId).filter((id): id is string => Boolean(id)),
      );
      const roundMessages: PivotGroupChatMessage[] = [...existingRoundMessages];

      if (round === 1) {
        const pendingMembers = orderedMembers.filter((m) => !alreadySpokenIds.has(m.id));
        if (pendingMembers.length > 0) {
          let preflightQuota: {
            readonly member: PivotGroupChatMember;
            readonly providerInstanceId: string;
            readonly model: string;
            readonly resetAt: string | null;
            readonly detail: string;
          } | null = null;
          for (const member of pendingMembers) {
            const q = yield* checkMemberQuotaBeforeTurn(member);
            if (q) {
              preflightQuota = { member, ...q };
              break;
            }
          }
          if (preflightQuota) {
            yield* pauseForQuotaRecovery({
              chatId,
              round,
              targetLabel: preflightQuota.member.displayName,
              providerInstanceId: preflightQuota.providerInstanceId,
              model: preflightQuota.model,
              resetAt: preflightQuota.resetAt,
              detail: preflightQuota.detail,
              resumePhase: { kind: "discussion" },
            });
            break;
          }

          yield* setActiveSpeakers(
            chatId,
            pendingMembers.map((m) => m.id),
          );
          yield* notifyChanged(chatId);

          const batchResults = yield* Effect.forEach(
            pendingMembers,
            (member) =>
              runMemberWithState({
                chat,
                member,
                round,
                allMessages,
                currentRoundPriorMessages: [],
                nextRoundFocus,
              }).pipe(Effect.map((outcome) => ({ member, outcome }))),
            { concurrency: "unbounded" },
          );

          yield* setActiveSpeakers(chatId, []);
          let quotaHit: {
            readonly member: PivotGroupChatMember;
            readonly failure: PivotGroupChatError;
          } | null = null;
          let hadError: string | null = null;
          for (const { member, outcome } of batchResults) {
            if (outcome._tag === "Failure") {
              if (
                outcome.failure.code === "quota_exhausted" ||
                isUsageLimitErrorMessage(outcome.failure.message)
              ) {
                if (!quotaHit) quotaHit = { member, failure: outcome.failure };
                continue;
              }
              hadError = outcome.failure.message;
              yield* store.appendMessage({
                chatId,
                round,
                kind: "system",
                memberId: member.id,
                senderLabel: `${member.displayName}（执行异常）`,
                modelSelection: member.modelSelection,
                content: outcome.failure.message,
              });
              continue;
            }
            chat = yield* persistMemberBackingThread(
              chat,
              member.id,
              outcome.success.backingThreadId,
            );
            const appended = yield* store.appendMessage({
              chatId,
              round,
              kind: "agent_turn",
              memberId: member.id,
              senderLabel: member.displayName,
              modelSelection: member.modelSelection,
              content: outcome.success.content,
              backingThreadId: outcome.success.backingThreadId,
            });
            roundMessages.push(appended);
          }

          if (quotaHit) {
            yield* pauseForQuotaRecovery({
              chatId,
              round,
              targetLabel: quotaHit.member.displayName,
              providerInstanceId:
                quotaHit.failure.providerInstanceId ??
                String(quotaHit.member.modelSelection.instanceId),
              model: quotaHit.failure.model ?? quotaHit.member.modelSelection.model,
              resetAt: quotaHit.failure.resetAt ?? parseQuotaResetAtIso(quotaHit.failure.message),
              detail: quotaHit.failure.message,
              resumePhase: { kind: "discussion" },
            });
            break;
          }

          if (roundMessages.length === 0 || hadError !== null) {
            chat = {
              ...chat,
              currentRound: roundMessages.length === 0 ? Math.max(0, round - 1) : round,
              status: "paused",
              lastError: hadError ?? "第 1 轮未收到任何有效成员发言。",
              updatedAt: nowIso(),
            };
            yield* store.updateChat(chat);
            yield* notifyChanged(chatId);
            break;
          }
          allMessages = yield* store.listMessages(chatId);
          yield* notifyChanged(chatId);
        }
      } else {
        let pausedByFailure = false;
        for (const member of orderedMembers) {
          if (alreadySpokenIds.has(member.id)) continue;
          const latestCheck = yield* requireChatDetail(chatId);
          if (latestCheck.status !== "running") {
            pausedByFailure = true;
            break;
          }
          chat = latestCheck;

          const preflightQuota = yield* checkMemberQuotaBeforeTurn(member);
          if (preflightQuota) {
            yield* pauseForQuotaRecovery({
              chatId,
              round,
              targetLabel: member.displayName,
              providerInstanceId: preflightQuota.providerInstanceId,
              model: preflightQuota.model,
              resetAt: preflightQuota.resetAt,
              detail: preflightQuota.detail,
              resumePhase: { kind: "discussion" },
            });
            pausedByFailure = true;
            break;
          }

          yield* setActiveSpeakers(chatId, [member.id]);
          yield* notifyChanged(chatId);

          const outcome = yield* runMemberWithState({
            chat,
            member,
            round,
            allMessages,
            currentRoundPriorMessages: roundMessages,
            nextRoundFocus,
          });

          yield* setActiveSpeakers(chatId, []);
          if (outcome._tag === "Failure") {
            if (
              outcome.failure.code === "quota_exhausted" ||
              isUsageLimitErrorMessage(outcome.failure.message)
            ) {
              yield* pauseForQuotaRecovery({
                chatId,
                round,
                targetLabel: member.displayName,
                providerInstanceId:
                  outcome.failure.providerInstanceId ?? String(member.modelSelection.instanceId),
                model: outcome.failure.model ?? member.modelSelection.model,
                resetAt: outcome.failure.resetAt ?? parseQuotaResetAtIso(outcome.failure.message),
                detail: outcome.failure.message,
                resumePhase: { kind: "discussion" },
              });
              pausedByFailure = true;
              break;
            }
            yield* store.appendMessage({
              chatId,
              round,
              kind: "system",
              memberId: member.id,
              senderLabel: `${member.displayName}（执行异常）`,
              modelSelection: member.modelSelection,
              content: outcome.failure.message,
            });
            chat = {
              ...chat,
              status: "paused",
              lastError: outcome.failure.message,
              updatedAt: nowIso(),
            };
            yield* store.updateChat(chat);
            yield* notifyChanged(chatId);
            pausedByFailure = true;
            break;
          }

          chat = yield* persistMemberBackingThread(
            chat,
            member.id,
            outcome.success.backingThreadId,
          );
          const appended = yield* store.appendMessage({
            chatId,
            round,
            kind: "agent_turn",
            memberId: member.id,
            senderLabel: member.displayName,
            modelSelection: member.modelSelection,
            content: outcome.success.content,
            backingThreadId: outcome.success.backingThreadId,
          });
          roundMessages.push(appended);
          allMessages = [...allMessages, appended];
          yield* notifyChanged(chatId);
        }
        if (pausedByFailure) break;
      }

      // Neutral supervisor audit at the end of the round
      const checkBeforeAudit = yield* requireChatDetail(chatId);
      if (checkBeforeAudit.status !== "running") break;
      chat = checkBeforeAudit;

      yield* setActiveSpeakers(chatId, ["supervisor"]);
      yield* notifyChanged(chatId);

      const humanInterjections = allMessages.filter(
        (m) => m.kind === "user" && m.round >= Math.max(1, round - 1) && m.sequence > 1,
      );
      const auditPrompt = buildSupervisorAuditPrompt({
        chat,
        round,
        roundMessages,
        humanInterjections,
      });
      const auditResult = yield* runner
        .runSupervisorAudit({ chat, prompt: auditPrompt })
        .pipe(Effect.result);

      yield* setActiveSpeakers(chatId, []);
      if (auditResult._tag === "Failure") {
        if (
          auditResult.failure.code === "quota_exhausted" ||
          isUsageLimitErrorMessage(auditResult.failure.message)
        ) {
          yield* pauseForQuotaRecovery({
            chatId,
            round,
            targetLabel: "中立监督员",
            providerInstanceId:
              auditResult.failure.providerInstanceId ??
              String(chat.supervisor.modelSelection.instanceId),
            model: auditResult.failure.model ?? chat.supervisor.modelSelection.model,
            resetAt:
              auditResult.failure.resetAt ?? parseQuotaResetAtIso(auditResult.failure.message),
            detail: auditResult.failure.message,
            resumePhase: { kind: "discussion" },
          });
          break;
        }
        yield* store.appendMessage({
          chatId,
          round,
          kind: "system",
          memberId: null,
          senderLabel: "中立监督员（审计异常）",
          modelSelection: chat.supervisor.modelSelection,
          content: auditResult.failure.message,
        });
        chat = {
          ...chat,
          status: "paused",
          lastError: auditResult.failure.message,
          updatedAt: nowIso(),
        };
        yield* store.updateChat(chat);
        yield* notifyChanged(chatId);
        break;
      }

      const verdict = parseSupervisorVerdict(auditResult.success, chat.ledger);
      const guardrail = evaluateGuardrailDecision({
        verdict,
        currentRound: round,
        maxRounds: chat.maxRounds,
        prevStagnantRounds: chat.stagnantRounds,
        stagnantLimit: chat.stagnantLimit,
      });

      const evidenceItems = [...(chat.ledger?.evidenceIndex ?? [])];
      if (verdict.noveltyAssessment.hasNewEvidence && verdict.noveltyAssessment.summary) {
        evidenceItems.push(`第${round}轮: ${verdict.noveltyAssessment.summary}`);
      }
      const nextLedger: PivotGroupChatLedger = {
        round,
        consensusPoints: verdict.consensusPoints,
        unresolvedIssues: verdict.unresolvedIssues,
        evidenceIndex: evidenceItems.slice(-24),
      };

      const effectiveVerdict =
        guardrail.action === "stop_stalled" && verdict.decision === "continue"
          ? {
              ...verdict,
              decision: "stop_stalled" as const,
              reason: `${verdict.reason}（连续 ${guardrail.nextStagnantRounds} 轮未产生实质新观点/新实证，停滞保险丝已触发叫停）`,
              nextRoundFocus: null,
            }
          : verdict;

      yield* store.appendMessage({
        chatId,
        round,
        kind: "supervisor_verdict",
        memberId: null,
        senderLabel: "中立监督员",
        modelSelection: chat.supervisor.modelSelection,
        content: effectiveVerdict.reason,
        verdict: effectiveVerdict,
      });

      chat = {
        ...chat,
        stagnantRounds: guardrail.nextStagnantRounds,
        ledger: nextLedger,
        updatedAt: nowIso(),
      };
      yield* store.updateChat(chat);
      yield* notifyChanged(chatId);

      if (guardrail.action === "consensus") {
        yield* synthesizeAndFinish(chatId, "consensus", "consensus");
        break;
      }
      if (guardrail.action === "stop_stalled") {
        yield* synthesizeAndFinish(chatId, "diverged", "stalled");
        break;
      }
      if (guardrail.action === "stop_max_rounds") {
        yield* synthesizeAndFinish(chatId, "diverged", "max_rounds");
        break;
      }
      nextRoundFocus = effectiveVerdict.nextRoundFocus;
    }
  });

  const runDiscussionLoop = Effect.fn("PivotGroupChatService.runDiscussionLoop")(function* (
    chatId: string,
  ) {
    yield* runDiscussionBody(chatId).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? setActiveSpeakers(chatId, [])
          : Effect.gen(function* () {
              const errMsg = errorMessageOf(Cause.squash(cause));
              yield* setActiveSpeakers(chatId, []);
              const current = yield* store.getChat(chatId).pipe(Effect.orElseSucceed(() => null));
              if (current) {
                yield* store
                  .updateChat({
                    ...current,
                    status: "error",
                    stopReason: "error",
                    lastError: errMsg,
                    updatedAt: nowIso(),
                  })
                  .pipe(Effect.ignore);
                yield* notifyChanged(chatId);
              }
            }),
      ),
      Effect.ensuring(
        Ref.update(activeFibersRef, (current) => {
          const next = new Map(current);
          next.delete(chatId);
          return next;
        }),
      ),
    );
  });

  const launchDiscussionFiber = Effect.fn("PivotGroupChatService.launchDiscussionFiber")(function* (
    chatId: string,
  ) {
    yield* cancelQuotaWatch(chatId);
    const fibers = yield* Ref.get(activeFibersRef);
    const existing = fibers.get(chatId);
    if (existing) {
      yield* Fiber.interrupt(existing);
    }

    const current = yield* requireChatDetail(chatId);
    const updated: PivotGroupChatDetail = {
      ...current,
      status: "running",
      stopReason: null,
      lastError: null,
      updatedAt: nowIso(),
    };
    yield* store.updateChat(updated);
    yield* notifyChanged(chatId);

    const fiber = yield* runDiscussionLoop(chatId).pipe(Effect.forkIn(serviceScope));
    yield* Ref.update(activeFibersRef, (map) => new Map(map).set(chatId, fiber));
  });
  launchDiscussionFiberRef = launchDiscussionFiber;

  const listChats: PivotGroupChatServiceShape["listChats"] = Effect.fn(
    "PivotGroupChatService.listChats",
  )(function* () {
    const rows = yield* store.listChats();
    const speakersMap = yield* Ref.get(activeSpeakersRef);
    const chats: ReadonlyArray<PivotGroupChatSummary> = rows.chats.map((chat) => ({
      ...chat,
      activeSpeakerMemberIds: speakersMap.get(chat.chatId) ?? [],
    }));
    return {
      chats,
      backingThreadIds: rows.backingThreadIds,
      modelLeaderboard: [...rows.modelLeaderboard],
    } satisfies PivotGroupChatListResult;
  });

  const subscribeList: PivotGroupChatServiceShape["subscribeList"] = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(listPubSub);
        const initial = yield* listChats();
        return Stream.concat(
          Stream.succeed(initial),
          Stream.fromSubscription(subscription).pipe(Stream.mapEffect(() => listChats())),
        );
      }),
    );

  const getChat: PivotGroupChatServiceShape["getChat"] = (input) => getChatSnapshot(input.chatId);

  const subscribeChat: PivotGroupChatServiceShape["subscribeChat"] = (input) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(chatPubSub);
        const initial = yield* getChatSnapshot(input.chatId);
        return Stream.concat(
          Stream.succeed(initial),
          Stream.fromSubscription(subscription).pipe(
            Stream.filter((id) => id === input.chatId),
            Stream.mapEffect(() => store.getChat(input.chatId)),
            Stream.takeWhile((chat): chat is PivotGroupChatDetail => chat !== null),
            Stream.mapEffect(() => getChatSnapshot(input.chatId)),
          ),
        );
      }),
    );

  const createChat: PivotGroupChatServiceShape["createChat"] = Effect.fn(
    "PivotGroupChatService.createChat",
  )(function* (input) {
    const chatId = `gchat-${NodeCrypto.randomBytes(6).toString("hex")}`;
    const createdAt = nowIso();
    const topic = input.topic?.trim() ?? "";

    let resolvedContext = input.contextSnapshot?.trim() || null;
    let resolvedProjectId = input.projectId?.trim() || null;
    if (input.includeSourceContext !== false && input.sourceThreadId && !resolvedContext) {
      const sourceCtx = yield* store.readSourceThreadContext(input.sourceThreadId);
      if (sourceCtx) {
        resolvedContext = sourceCtx.contextText;
        if (!resolvedProjectId && sourceCtx.projectId) {
          resolvedProjectId = sourceCtx.projectId;
        }
      }
    }

    const members: PivotGroupChatMember[] = input.members.map((m, idx) => ({
      id: `mem-${idx + 1}-${NodeCrypto.randomBytes(3).toString("hex")}`,
      displayName: m.displayName.trim(),
      rolePrompt: m.rolePrompt?.trim() || null,
      modelSelection: m.modelSelection,
      backingThreadId: null,
      colorToken: MEMBER_COLOR_TOKENS[idx % MEMBER_COLOR_TOKENS.length]!,
    }));

    const detail: PivotGroupChatDetail = {
      chatId,
      title: deriveChatTitle(input.title, topic),
      projectId: resolvedProjectId,
      sourceThreadId: input.sourceThreadId?.trim() || null,
      topic,
      contextSnapshot: resolvedContext,
      mode: input.mode,
      round1Mode: input.round1Mode ?? "blind",
      status: "idle",
      stopReason: null,
      currentRound: 0,
      maxRounds: clampInt(
        input.supervisor.maxRounds,
        DEFAULT_MAX_ROUNDS,
        MIN_MAX_ROUNDS,
        MAX_MAX_ROUNDS,
      ),
      stagnantRounds: 0,
      stagnantLimit: clampInt(
        input.supervisor.stagnantLimit,
        DEFAULT_STAGNANT_LIMIT,
        MIN_STAGNANT_LIMIT,
        MAX_STAGNANT_LIMIT,
      ),
      members,
      supervisor: {
        modelSelection: input.supervisor.modelSelection,
        maxRounds: clampInt(
          input.supervisor.maxRounds,
          DEFAULT_MAX_ROUNDS,
          MIN_MAX_ROUNDS,
          MAX_MAX_ROUNDS,
        ),
        stagnantLimit: clampInt(
          input.supervisor.stagnantLimit,
          DEFAULT_STAGNANT_LIMIT,
          MIN_STAGNANT_LIMIT,
          MAX_STAGNANT_LIMIT,
        ),
      },
      ledger: null,
      finalReport: null,
      lastError: null,
      activeSpeakerMemberIds: [],
      createdAt,
      updatedAt: createdAt,
    };

    const shouldStart = topic.length > 0 && input.autoStart !== false;
    if (shouldStart) {
      yield* runner.validateModels(detail);
    }

    yield* store.createChat(detail);
    if (topic.length > 0) {
      yield* store.appendMessage({
        chatId,
        round: 0,
        kind: "user",
        memberId: null,
        senderLabel: "发起人",
        modelSelection: null,
        content: topic,
        createdAt,
      });
    }
    yield* notifyChanged(chatId);

    if (shouldStart) {
      yield* launchDiscussionFiber(chatId);
    }
    return yield* getChatSnapshot(chatId);
  });

  const startChat: PivotGroupChatServiceShape["startChat"] = Effect.fn(
    "PivotGroupChatService.startChat",
  )(function* (input) {
    yield* checkDiscussionStart(yield* requireChatDetail(input.chatId));
    yield* launchDiscussionFiber(input.chatId);
    return yield* getChatSnapshot(input.chatId);
  });

  const pauseChat: PivotGroupChatServiceShape["pauseChat"] = Effect.fn(
    "PivotGroupChatService.pauseChat",
  )(function* (input) {
    yield* cancelQuotaWatch(input.chatId);
    const fibers = yield* Ref.get(activeFibersRef);
    const active = fibers.get(input.chatId);
    if (active) {
      yield* Fiber.interrupt(active);
    }
    yield* setActiveSpeakers(input.chatId, []);
    const chat = yield* requireChatDetail(input.chatId);
    if (chat.status === "running" || chat.status === "synthesizing") {
      yield* store.updateChat({
        ...chat,
        status: "paused",
        updatedAt: nowIso(),
      });
      yield* notifyChanged(input.chatId);
    }
    return yield* getChatSnapshot(input.chatId);
  });

  const resumeChat: PivotGroupChatServiceShape["resumeChat"] = Effect.fn(
    "PivotGroupChatService.resumeChat",
  )(function* (input) {
    const chat = yield* checkDiscussionStart(yield* requireChatDetail(input.chatId));
    if (chat.currentRound >= chat.maxRounds) {
      yield* store.updateChat({
        ...chat,
        maxRounds: Math.min(MAX_MAX_ROUNDS, chat.maxRounds + 5),
        stagnantRounds: 0,
        updatedAt: nowIso(),
      });
    } else if (chat.stagnantRounds >= chat.stagnantLimit) {
      yield* store.updateChat({
        ...chat,
        stagnantRounds: 0,
        updatedAt: nowIso(),
      });
    }
    yield* launchDiscussionFiber(input.chatId);
    return yield* getChatSnapshot(input.chatId);
  });

  const stopAndReport: PivotGroupChatServiceShape["stopAndReport"] = Effect.fn(
    "PivotGroupChatService.stopAndReport",
  )(function* (input) {
    yield* cancelQuotaWatch(input.chatId);
    const fibers = yield* Ref.get(activeFibersRef);
    const active = fibers.get(input.chatId);
    if (active) {
      yield* Fiber.interrupt(active);
    }
    yield* setActiveSpeakers(input.chatId, []);
    yield* synthesizeAndFinish(input.chatId, "diverged", "user_stopped");
    return yield* getChatSnapshot(input.chatId);
  });

  const interject: PivotGroupChatServiceShape["interject"] = Effect.fn(
    "PivotGroupChatService.interject",
  )(function* (input) {
    let chat = yield* requireChatDetail(input.chatId);
    const trimmed = input.text?.trim() ?? "";
    const rawAttachments = (input.attachments ?? []).slice(0, MAX_GROUP_CHAT_ATTACHMENTS);
    if (trimmed.length === 0 && rawAttachments.length === 0) {
      return yield* new PivotGroupChatError({
        message: "请输入消息内容或添加至少一个附件。",
      });
    }
    const effectiveText = trimmed.length > 0 ? trimmed : "请查看并分析我附上的图片/文件。";

    const shouldResume = input.resumeDiscussion !== false;
    if (shouldResume) {
      chat = yield* checkDiscussionStart(chat);
    }

    const persistedAttachments: PivotAssistantAttachment[] = [];
    if (rawAttachments.length > 0) {
      let pivotAttachmentsDir: string | null = null;
      let modelAttachmentsDir: string | null = null;
      if (Option.isSome(maybeServerConfig) && Option.isSome(maybeFs) && Option.isSome(maybePath)) {
        pivotAttachmentsDir = maybePath.value.join(
          maybeServerConfig.value.baseDir,
          "userdata",
          "pivot-attachments",
        );
        modelAttachmentsDir = maybeServerConfig.value.attachmentsDir;
        yield* maybeFs.value
          .makeDirectory(pivotAttachmentsDir, { recursive: true })
          .pipe(Effect.ignore);
        yield* maybeFs.value
          .makeDirectory(modelAttachmentsDir, { recursive: true })
          .pipe(Effect.ignore);
      }

      for (const att of rawAttachments) {
        const decoded = decodeBase64Payload(att.dataBase64);
        if (decoded.byteLength > MAX_GROUP_CHAT_ATTACHMENT_BYTES) {
          return yield* new PivotGroupChatError({
            message: `附件「${att.name}」超过 8MB 大小限制。`,
          });
        }
        const id =
          createAttachmentId(input.chatId) ?? `att-${NodeCrypto.randomBytes(6).toString("hex")}`;
        const ext = sanitizeAttachmentExt(att.name, att.mimeType);
        const filename = `${id}${ext}`;
        let url: string | null = null;
        if (pivotAttachmentsDir && Option.isSome(maybeFs) && Option.isSome(maybePath)) {
          const fullPath = maybePath.value.join(pivotAttachmentsDir, filename);
          yield* maybeFs.value.writeFile(fullPath, decoded).pipe(
            Effect.mapError(
              (cause) =>
                new PivotGroupChatError({
                  message: `保存附件「${att.name}」失败: ${errorMessageOf(cause)}`,
                }),
            ),
          );
          url = `/api/pivot/assistant/attachments/${filename}`;
        }
        const kind: "image" | "file" = att.mimeType.toLowerCase().startsWith("image/")
          ? "image"
          : "file";
        if (
          kind === "image" &&
          modelAttachmentsDir &&
          Option.isSome(maybeFs) &&
          Option.isSome(maybePath)
        ) {
          const imgExt = inferImageExtension({ mimeType: att.mimeType, fileName: att.name });
          const modelImgPath = maybePath.value.join(modelAttachmentsDir, `${id}${imgExt}`);
          yield* maybeFs.value.writeFile(modelImgPath, decoded).pipe(Effect.ignore);
        }
        const textPreview = isTextLikeAttachment(att.name, att.mimeType)
          ? Buffer.from(decoded).toString("utf8").slice(0, MAX_GROUP_CHAT_TEXT_PREVIEW_CHARS)
          : null;
        persistedAttachments.push({
          id,
          name: att.name,
          mimeType: att.mimeType || "application/octet-stream",
          sizeBytes: decoded.byteLength || att.sizeBytes,
          kind,
          url,
          ...(textPreview !== null ? { textPreview } : {}),
        });
      }
    }

    const fibers = yield* Ref.get(activeFibersRef);
    const active = fibers.get(input.chatId);

    if (shouldResume) {
      yield* cancelQuotaWatch(input.chatId);
    }
    if (active && shouldResume) {
      yield* Fiber.interrupt(active);
    }

    const wasEmptyTopic = chat.topic.trim().length === 0;
    const derivedTopic =
      trimmed.length > 0 ? trimmed : persistedAttachments.map((a) => `[附件: ${a.name}]`).join(" ");
    const nextTopic = wasEmptyTopic ? derivedTopic : chat.topic;
    const nextTitle =
      wasEmptyTopic && (chat.title === "新群聊" || chat.title === "群聊讨论")
        ? deriveChatTitle(undefined, derivedTopic)
        : chat.title;

    yield* store.appendMessage({
      chatId: input.chatId,
      round: chat.currentRound,
      kind: "user",
      memberId: null,
      senderLabel: wasEmptyTopic ? "发起人" : "人类插话",
      modelSelection: null,
      content: effectiveText,
      ...(persistedAttachments.length > 0 ? { attachments: persistedAttachments } : {}),
    });

    if (shouldResume) {
      const bumpedMaxRounds =
        chat.currentRound >= chat.maxRounds
          ? Math.min(MAX_MAX_ROUNDS, chat.maxRounds + 5)
          : chat.maxRounds;
      chat = {
        ...chat,
        title: nextTitle,
        topic: nextTopic,
        stagnantRounds: 0,
        maxRounds: bumpedMaxRounds,
        finalReport: null,
        stopReason: null,
        lastError: null,
        updatedAt: nowIso(),
      };
      yield* store.updateChat(chat);
      yield* notifyChanged(input.chatId);
      yield* launchDiscussionFiber(input.chatId);
    } else {
      if (wasEmptyTopic) {
        chat = {
          ...chat,
          title: nextTitle,
          topic: nextTopic,
          updatedAt: nowIso(),
        };
        yield* store.updateChat(chat);
      }
      yield* notifyChanged(input.chatId);
    }

    return yield* getChatSnapshot(input.chatId);
  });

  const renameChat: PivotGroupChatServiceShape["renameChat"] = Effect.fn(
    "PivotGroupChatService.renameChat",
  )(function* (input) {
    const ok = yield* store.renameChat(input.chatId, input.title.trim(), nowIso());
    if (!ok) {
      return yield* new PivotGroupChatError({
        message: `Group chat ${input.chatId} was not found.`,
      });
    }
    yield* notifyChanged(input.chatId);
    return yield* getChatSnapshot(input.chatId);
  });

  const deleteChat: PivotGroupChatServiceShape["deleteChat"] = Effect.fn(
    "PivotGroupChatService.deleteChat",
  )(function* (input) {
    yield* cancelQuotaWatch(input.chatId);
    const fibers = yield* Ref.get(activeFibersRef);
    const active = fibers.get(input.chatId);
    if (active) {
      yield* Fiber.interrupt(active);
    }
    yield* setActiveSpeakers(input.chatId, []);
    const deleted = yield* store.deleteChat(input.chatId);
    yield* notifyChanged(input.chatId);
    return {
      deleted,
      chatId: input.chatId,
    } satisfies PivotGroupChatDeleteResult;
  });

  return PivotGroupChatService.of({
    listChats,
    subscribeList,
    getChat,
    subscribeChat,
    createChat,
    startChat: withDiscussionStart(startChat),
    pauseChat,
    resumeChat: withDiscussionStart(resumeChat),
    stopAndReport,
    interject: withDiscussionStart(interject),
    renameChat,
    deleteChat,
  });
});

export const PivotGroupChatServiceLive = Layer.effect(
  PivotGroupChatService,
  makePivotGroupChatService,
);
