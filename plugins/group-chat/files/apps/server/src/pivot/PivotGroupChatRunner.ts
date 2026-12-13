// @effect-diagnostics nodeBuiltinImport:off -- Uses node:crypto for unique IDs.
import * as NodeCrypto from "node:crypto";
import {
  type ChatAttachment,
  CommandId,
  MessageId,
  type ModelSelection,
  type PivotGroupChatDetail,
  PivotGroupChatError,
  type PivotGroupChatMember,
  ProjectId,
  type RunId,
  ThreadId,
} from "@t3tools/contracts";
import {
  SUBAGENT_RESULT_TURN_ITEM_TYPES,
  subagentResultForRun,
} from "@t3tools/provider-core/server/subagentProjection";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import {
  clearSmartRouterQuotaExhausted,
  detectSoftQuotaReply,
  isUsageLimitErrorMessage,
  parseQuotaResetAtIso,
  recordSmartRouterQuotaExhausted,
} from "./SmartRouterQuotaTracker.ts";

export interface RunMemberTurnInput {
  readonly chat: PivotGroupChatDetail;
  readonly member: PivotGroupChatMember;
  readonly round: number;
  readonly prompt: string;
  readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
}

export interface RunMemberTurnResult {
  readonly content: string;
  readonly backingThreadId: string | null;
}

export interface PivotGroupChatRunnerShape {
  readonly validateModels: (chat: PivotGroupChatDetail) => Effect.Effect<void, PivotGroupChatError>;
  readonly runMemberTurn: (
    input: RunMemberTurnInput,
  ) => Effect.Effect<RunMemberTurnResult, PivotGroupChatError>;
  readonly runSupervisorAudit: (input: {
    readonly chat: PivotGroupChatDetail;
    readonly prompt: string;
  }) => Effect.Effect<string, PivotGroupChatError>;
  readonly runReportSynthesis: (input: {
    readonly chat: PivotGroupChatDetail;
    readonly prompt: string;
    readonly modelSelectionOverride?: ModelSelection | undefined;
  }) => Effect.Effect<string, PivotGroupChatError>;
}

export class PivotGroupChatRunner extends Context.Service<
  PivotGroupChatRunner,
  PivotGroupChatRunnerShape
>()("t3/pivot/PivotGroupChatRunner") {}

const FAST_TURN_TIMEOUT = "90 seconds";
const SUPERVISOR_TIMEOUT = "60 seconds";
const REPORT_TIMEOUT = "120 seconds";
const DEEP_TURN_WAIT_TIMEOUT_MS = 180_000;

function toQuotaAwareRunnerError(input: {
  readonly prefix: string;
  readonly detail: string;
  readonly modelSelection: ModelSelection;
}): PivotGroupChatError {
  if (isUsageLimitErrorMessage(input.detail) || detectSoftQuotaReply(input.detail)) {
    const resetAt = parseQuotaResetAtIso(input.detail);
    recordSmartRouterQuotaExhausted({
      providerInstanceId: String(input.modelSelection.instanceId),
      driver: String(input.modelSelection.instanceId),
      model: input.modelSelection.model,
      resetAt,
    });
    return new PivotGroupChatError({
      message: `${input.prefix}: ${input.detail}`,
      code: "quota_exhausted",
      providerInstanceId: String(input.modelSelection.instanceId),
      model: input.modelSelection.model,
      resetAt,
    });
  }
  return new PivotGroupChatError({
    message: `${input.prefix}: ${input.detail}`,
    code: "general",
  });
}

function toRunnerError(prefix: string, cause: unknown): PivotGroupChatError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new PivotGroupChatError({ message: `${prefix}: ${detail}`, code: "general" });
}

function normalizeExpectedProbeReply(text: string): string {
  return text
    .trim()
    .replace(/^```(?:[a-zA-Z0-9_-]+)?\s*\n?/, "")
    .replace(/\n?\s*```$/, "")
    .trim()
    .replace(/[.。!！]+$/, "")
    .trim()
    .replace(/^["'`]+|["'`]+$/g, "")
    .trim()
    .replace(/[.。!！]+$/, "")
    .trim();
}

const makePivotGroupChatRunner = Effect.gen(function* () {
  const textGeneration = yield* TextGeneration.TextGeneration;
  const launches = yield* ThreadLaunch.ThreadLaunchService;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;

  const resolveProjectCwd = Effect.fn("PivotGroupChatRunner.resolveProjectCwd")(function* (
    projectIdRaw: string | null,
  ) {
    if (!projectIdRaw) return { cwd: process.cwd(), projectId: null as ProjectId | null };
    const projectId = ProjectId.make(projectIdRaw);
    const projectOpt = yield* projects.getById(projectId).pipe(Effect.option);
    if (Option.isSome(projectOpt) && Option.isSome(projectOpt.value)) {
      const proj = projectOpt.value.value;
      return {
        cwd: proj.workspaceRoot || process.cwd(),
        projectId: proj.id,
      };
    }
    return { cwd: process.cwd(), projectId: null as ProjectId | null };
  });

  const runTextCall = Effect.fn("PivotGroupChatRunner.runTextCall")(function* (input: {
    readonly cwd: string;
    readonly projectId: ProjectId | null;
    readonly prompt: string;
    readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
    readonly modelSelection: ModelSelection;
    readonly timeout: "60 seconds" | "90 seconds" | "120 seconds";
    readonly label: string;
    readonly expectPlainText?: boolean;
    readonly expectedResponse?: string;
  }) {
    const finalPrompt = input.expectPlainText
      ? `${input.prompt}\n\n【输出格式兼容说明】如果运行环境要求返回 JSON 对象，请仅返回 {"transcription": "<按议题要求的语言撰写的完整 Markdown 发言内容>"}；否则直接输出 Markdown 正文即可。`
      : input.prompt;
    const resultOpt = yield* textGeneration
      .generateTranscriptionPostProcessing({
        cwd: input.cwd,
        prompt: finalPrompt,
        ...(input.attachments && input.attachments.length > 0
          ? { attachments: input.attachments }
          : {}),
        modelSelection: input.modelSelection,
        exactSelection: { projectId: input.projectId },
      })
      .pipe(
        Effect.timeoutOption(input.timeout),
        Effect.mapError((cause) =>
          toQuotaAwareRunnerError({
            prefix: `${input.label} request failed`,
            detail: cause.detail,
            modelSelection: input.modelSelection,
          }),
        ),
      );

    if (Option.isNone(resultOpt)) {
      return yield* new PivotGroupChatError({
        message: `${input.label} timed out after ${input.timeout}.`,
        code: "timeout",
      });
    }
    const text = resultOpt.value.transcription.trim();
    if (!text) {
      return yield* new PivotGroupChatError({
        message: `${input.label} returned an empty response.`,
        code: "general",
      });
    }
    if (detectSoftQuotaReply(text)) {
      return yield* toQuotaAwareRunnerError({
        prefix: `${input.label} quota exhausted`,
        detail: text,
        modelSelection: input.modelSelection,
      });
    }
    if (
      input.expectedResponse !== undefined &&
      normalizeExpectedProbeReply(text) !== input.expectedResponse
    ) {
      const reply = text.replace(/\s+/g, " ").slice(0, 200);
      return yield* new PivotGroupChatError({
        message: `${input.label} returned an unexpected verification reply. ${reply}`,
      });
    }
    clearSmartRouterQuotaExhausted(
      String(input.modelSelection.instanceId),
      input.modelSelection.model,
      String(input.modelSelection.instanceId),
    );
    return text;
  });

  const validateModels: PivotGroupChatRunnerShape["validateModels"] = Effect.fn(
    "PivotGroupChatRunner.validateModels",
  )(function* (chat) {
    const { cwd, projectId } = yield* resolveProjectCwd(chat.projectId);
    const participants = [
      ...chat.members,
      { displayName: "Supervisor", modelSelection: chat.supervisor.modelSelection },
    ];
    const selections = Map.groupBy(participants, ({ modelSelection }) =>
      JSON.stringify([modelSelection.instanceId, modelSelection.model, modelSelection.options]),
    );
    const failures = yield* Effect.forEach(
      selections.values(),
      (group) =>
        Effect.gen(function* () {
          const { modelSelection } = group[0]!;
          const labels = group.map(({ displayName }) => displayName).join(", ");
          const label = `${labels} (${modelSelection.instanceId} / ${modelSelection.model})`;
          const token = `PIVOT-${NodeCrypto.randomBytes(6).toString("hex")}`;
          const response = yield* runTextCall({
            cwd,
            projectId,
            prompt: `This is a model availability check. Do not use tools. Reply with exactly ${token}, or return it as the value of the JSON field "transcription".`,
            modelSelection,
            timeout: SUPERVISOR_TIMEOUT,
            label,
            expectedResponse: token,
          }).pipe(Effect.result);
          return response._tag === "Failure" ? response.failure.message : null;
        }),
      { concurrency: 4 },
    );
    const errors = failures.filter((failure) => failure !== null);
    if (errors.length > 0) {
      return yield* new PivotGroupChatError({
        message: ["Model verification failed. Check the models below and retry.", ...errors].join("\n"),
      });
    }
  });

  const runDeepThreadTurn = Effect.fn("PivotGroupChatRunner.runDeepThreadTurn")(function* (input: {
    readonly chat: PivotGroupChatDetail;
    readonly member: PivotGroupChatMember;
    readonly round: number;
    readonly projectId: ProjectId;
    readonly prompt: string;
    readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
  }) {
    const commandId = CommandId.make(
      `gchat-${input.chat.chatId}-r${input.round}-${input.member.id}-${NodeCrypto.randomBytes(4).toString("hex")}`,
    );
    const messageId = MessageId.make(`gmsg-${NodeCrypto.randomBytes(6).toString("hex")}`);

    let existingThreadId: ThreadId | null = null;
    if (input.member.backingThreadId) {
      const candidateId = ThreadId.make(input.member.backingThreadId);
      const shell = yield* threads
        .getThreadShell(candidateId)
        .pipe(Effect.orElseSucceed(() => null));
      if (shell && shell.deletedAt === null && shell.archivedAt === null) {
        existingThreadId = candidateId;
      }
    }

    let threadId: ThreadId;
    let runId: RunId;

    if (existingThreadId) {
      const sent = yield* threads
        .sendToThread({
          projectId: input.projectId,
          commandId,
          threadId: existingThreadId,
          messageId,
          text: input.prompt,
          attachments: input.attachments ? [...input.attachments] : [],
          mode: "queue",
          createdBy: "system",
          creationSource: "server",
        })
        .pipe(
          Effect.mapError((cause) => toRunnerError(`${input.member.displayName}发送失败`, cause)),
        );
      threadId = existingThreadId;
      runId = sent.run.id;
    } else {
      const newThreadId = ThreadId.make(`gchat-${NodeCrypto.randomBytes(8).toString("hex")}`);
      const launched = yield* launches
        .launch({
          commandId,
          threadId: newThreadId,
          projectId: input.projectId,
          title: `${input.chat.title} · ${input.member.displayName}`,
          titleRenamed: true,
          modelSelection: input.member.modelSelection,
          runtimeMode: "full-access",
          interactionMode: "plan",
          workspaceStrategy: { type: "root" },
          initialMessage: {
            messageId,
            text: input.prompt,
            attachments: input.attachments ? [...input.attachments] : [],
          },
          createdBy: "system",
          creationSource: "server",
        })
        .pipe(
          Effect.mapError((cause) => toRunnerError(`${input.member.displayName}启动失败`, cause)),
        );
      const startedRun = launched.projection.runs.find((r) => r.userMessageId === messageId);
      if (!startedRun) {
        return yield* new PivotGroupChatError({
          message: `${input.member.displayName}启动会话后未生成有效执行轮次。`,
        });
      }
      threadId = launched.threadId;
      runId = startedRun.id;
    }

    const waited = yield* threads
      .waitForThread({
        projectId: input.projectId,
        threadId,
        runId,
        timeoutMs: DEEP_TURN_WAIT_TIMEOUT_MS,
      })
      .pipe(
        Effect.mapError((cause) => toRunnerError(`${input.member.displayName}等待回复失败`, cause)),
      );

    if (waited.timedOut || waited.run === null) {
      return yield* new PivotGroupChatError({
        message: `${input.member.displayName}在第 ${input.round} 轮超时未返回结论（超过 3 分钟）。`,
        code: "timeout",
      });
    }

    const records = yield* threads
      .getThreadRecords(threadId, ["messages", "turnItems", "providerTurns"], {
        messageRoles: ["assistant"],
        messageRunIds: [waited.run.id],
        turnItemRunId: waited.run.id,
        turnItemTypes: SUBAGENT_RESULT_TURN_ITEM_TYPES,
        providerTurnAttemptIds:
          waited.run.activeAttemptId === null ? [] : [waited.run.activeAttemptId],
      })
      .pipe(
        Effect.mapError((cause) => toRunnerError(`${input.member.displayName}读取回复失败`, cause)),
      );

    const reply = subagentResultForRun(records, waited.run).text.trim();
    if (waited.run.status !== "completed") {
      const errDetail =
        reply ||
        (waited.run.usageLimitContinuationOfRunId !== undefined
          ? "usage_limit reached"
          : `状态：${waited.run.status}`);
      return yield* toQuotaAwareRunnerError({
        prefix: `${input.member.displayName}在第 ${input.round} 轮未能正常完成`,
        detail: errDetail,
        modelSelection: input.member.modelSelection,
      });
    }
    if (!reply) {
      return yield* new PivotGroupChatError({
        message: `${input.member.displayName}在本轮完成了执行但未输出文本结论。`,
        code: "general",
      });
    }
    if (detectSoftQuotaReply(reply)) {
      return yield* toQuotaAwareRunnerError({
        prefix: `${input.member.displayName}额度不足`,
        detail: reply,
        modelSelection: input.member.modelSelection,
      });
    }
    clearSmartRouterQuotaExhausted(
      String(input.member.modelSelection.instanceId),
      input.member.modelSelection.model,
      String(input.member.modelSelection.instanceId),
    );
    return {
      content: reply,
      backingThreadId: String(threadId),
    } satisfies RunMemberTurnResult;
  });

  const runMemberTurn: PivotGroupChatRunnerShape["runMemberTurn"] = Effect.fn(
    "PivotGroupChatRunner.runMemberTurn",
  )(function* (input) {
    const resolved = yield* resolveProjectCwd(input.chat.projectId);
    if (input.chat.mode === "deep" && resolved.projectId !== null) {
      return yield* runDeepThreadTurn({
        chat: input.chat,
        member: input.member,
        round: input.round,
        projectId: resolved.projectId,
        prompt: input.prompt,
        attachments: input.attachments,
      });
    }
    const content = yield* runTextCall({
      cwd: resolved.cwd,
      projectId: resolved.projectId,
      prompt: input.prompt,
      attachments: input.attachments,
      modelSelection: input.member.modelSelection,
      timeout: FAST_TURN_TIMEOUT,
      label: input.member.displayName,
      expectPlainText: true,
    });
    return {
      content,
      backingThreadId: input.member.backingThreadId,
    };
  });

  const runSupervisorAudit: PivotGroupChatRunnerShape["runSupervisorAudit"] = Effect.fn(
    "PivotGroupChatRunner.runSupervisorAudit",
  )(function* ({ chat, prompt }) {
    const resolved = yield* resolveProjectCwd(chat.projectId);
    return yield* runTextCall({
      cwd: resolved.cwd,
      projectId: resolved.projectId,
      prompt,
      modelSelection: chat.supervisor.modelSelection,
      timeout: SUPERVISOR_TIMEOUT,
      label: "中立监督员",
    });
  });

  const runReportSynthesis: PivotGroupChatRunnerShape["runReportSynthesis"] = Effect.fn(
    "PivotGroupChatRunner.runReportSynthesis",
  )(function* ({ chat, prompt, modelSelectionOverride }) {
    const resolved = yield* resolveProjectCwd(chat.projectId);
    return yield* runTextCall({
      cwd: resolved.cwd,
      projectId: resolved.projectId,
      prompt,
      modelSelection: modelSelectionOverride ?? chat.supervisor.modelSelection,
      timeout: REPORT_TIMEOUT,
      label: "报告整理员",
    });
  });

  return PivotGroupChatRunner.of({
    validateModels,
    runMemberTurn,
    runSupervisorAudit,
    runReportSynthesis,
  });
});

export const PivotGroupChatRunnerLive = Layer.effect(
  PivotGroupChatRunner,
  makePivotGroupChatRunner,
);
