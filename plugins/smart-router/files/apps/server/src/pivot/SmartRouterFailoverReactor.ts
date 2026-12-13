import {
  CommandId,
  MessageId,
  type ModelSelection,
  type OrchestrationV2Command,
  type OrchestrationV2ProviderFailure,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  ProviderInstanceId,
  type ThreadId,
} from "@t3tools/contracts";
import {
  latestExecutedRun,
  latestRootProviderFailure,
} from "@t3tools/shared/orchestrationV2ThreadError";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { RouterEvalService } from "./RouterEvalService.ts";
import {
  clearSmartRouterQuotaExhausted,
  recordSmartRouterQuotaExhausted,
} from "./SmartRouterQuotaTracker.ts";
import {
  getRecentSmartRoutedTurn,
  recordRecentSmartRoutedTurn,
  resolveSmartRouterSelection,
} from "./SmartRouterResolver.ts";

const MAX_SMART_ROUTER_FAILOVERS_PER_TURN = 3;
const MAX_HANDLED_RUN_IDS = 500;
const PROVENANCE_WINDOW_MS = 2 * 60 * 60 * 1000;

export interface SmartRouterFailoverReactorShape {
  readonly start: () => Effect.Effect<void, never, Scope.Scope>;
}

export class SmartRouterFailoverReactor extends Context.Service<
  SmartRouterFailoverReactor,
  SmartRouterFailoverReactorShape
>()("t3/pivot/SmartRouterFailoverReactor") {}

type FailureScanItem =
  | Extract<OrchestrationV2TurnItem, { type: "error" }>
  | { readonly type: Exclude<OrchestrationV2TurnItem["type"], "error"> };

/**
 * Finds a `usage_limit` terminal failure attached to the failed run.
 */
export function findUsageLimitFailureForRun(
  run: OrchestrationV2Run | null,
  turnItems: ReadonlyArray<FailureScanItem>,
): OrchestrationV2ProviderFailure | null {
  const rootFailure = latestRootProviderFailure(run, turnItems);
  if (rootFailure?.class === "usage_limit") {
    return rootFailure;
  }
  if (!run || run.status !== "failed") return null;
  for (let i = turnItems.length - 1; i >= 0; i -= 1) {
    const item = turnItems[i];
    if (
      item &&
      item.type === "error" &&
      item.status === "failed" &&
      item.runId === run.id &&
      item.failure?.class === "usage_limit"
    ) {
      return item.failure;
    }
  }
  return null;
}

/**
 * Builds an automatic `message.dispatch` continuation command targeting the healthy backup model.
 */
export function buildFailoverContinuationCommand(input: {
  readonly threadId: ThreadId;
  readonly failedRun: OrchestrationV2Run;
  readonly backupSelection: ModelSelection;
  readonly failoverCount: number;
  readonly failedProviderId: string;
  readonly failedModel: string;
}): OrchestrationV2Command {
  const suffix = `${input.threadId}:${input.failedRun.id}:${input.failoverCount}`;
  return {
    type: "message.dispatch",
    commandId: CommandId.make(`smart-failover:${suffix}`),
    messageId: MessageId.make(`smart-failover:${suffix}`),
    threadId: input.threadId,
    manualContinuationOfRunId: input.failedRun.id,
    modelSelection: input.backupSelection,
    text: `原模型（${input.failedProviderId}/${input.failedModel}）已达到用量上限，智能路由已自动切换至有额度的备用模型（${String(input.backupSelection.instanceId)}/${input.backupSelection.model}）。请直接继续完成上一条用户请求。`,
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "agent",
    creationSource: "server",
  };
}

/** Clears cooldown on completion and auto-fails over smart-routed usage_limit runs to a healthy backup. */
const makeSmartRouterFailoverReactor = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const maybeRouterEval = yield* Effect.serviceOption(RouterEvalService);

  const handledFailedRunIds = new Set<string>();
  const trackHandledRunId = (runId: string) => {
    handledFailedRunIds.add(runId);
    while (handledFailedRunIds.size > MAX_HANDLED_RUN_IDS) {
      const oldest = handledFailedRunIds.values().next().value;
      if (oldest === undefined) break;
      handledFailedRunIds.delete(oldest);
    }
  };

  const settleRouterTurnOutcome = Effect.fn("SmartRouterFailoverReactor.settleRouterTurnOutcome")(
    function* (
      threadId: ThreadId,
      runId: string,
      terminalStatus: "completed" | "failed" | "interrupted",
    ) {
      if (Option.isNone(maybeRouterEval)) return;
      const projection = yield* orchestrator
        .getThreadRecords(threadId, ["runs", "nodes", "providerTurns", "attempts"])
        .pipe(Effect.orElseSucceed(() => null));
      if (!projection) return;
      const run = projection.runs.find((r) => r.id === runId);
      if (!run) return;

      const startInstant = run.workStartedAt ?? run.startedAt ?? run.requestedAt;
      const endInstant = run.completedAt ?? DateTime.nowUnsafe();
      const turnDurationMs = Math.max(
        0,
        DateTime.toEpochMillis(endInstant) - DateTime.toEpochMillis(startInstant),
      );

      const attemptIds = new Set(
        (projection.attempts ?? []).filter((a) => a.runId === run.id).map((a) => a.id),
      );
      let inputTokens = 0;
      let outputTokens = 0;
      let reasoningTokens = 0;
      for (const turn of projection.providerTurns ?? []) {
        if (
          attemptIds.size > 0 &&
          (turn.runAttemptId === null || !attemptIds.has(turn.runAttemptId))
        ) {
          continue;
        }
        const usage = turn.turnTokenUsage ?? turn.tokenUsage;
        if (!usage) continue;
        const rawInput =
          "inputTokens" in usage
            ? usage.inputTokens
            : "usedTokens" in usage
              ? usage.usedTokens
              : undefined;
        const rawReasoning =
          "reasoningTokens" in usage
            ? usage.reasoningTokens
            : "reasoningOutputTokens" in usage
              ? usage.reasoningOutputTokens
              : undefined;
        inputTokens += (rawInput ?? 0) + (usage.cachedInputTokens ?? 0);
        outputTokens += usage.outputTokens ?? 0;
        reasoningTokens += rawReasoning ?? 0;
      }

      const toolErrorCount = (projection.nodes ?? []).filter(
        (n) => n.runId === run.id && n.kind === "tool_call" && n.status === "failed",
      ).length;

      yield* maybeRouterEval.value
        .recordTurnOutcome({
          threadId: String(threadId),
          ...(inputTokens > 0 ? { inputTokens } : {}),
          ...(outputTokens > 0 ? { outputTokens } : {}),
          ...(reasoningTokens > 0 ? { reasoningTokens } : {}),
          turnDurationMs,
          toolErrorCount,
          interrupted: terminalStatus !== "completed",
        })
        .pipe(Effect.ignore);
    },
  );

  const handleRunCompleted = Effect.fn("SmartRouterFailoverReactor.handleRunCompleted")(function* (
    threadId: ThreadId,
    runId: string,
  ) {
    const projection = yield* orchestrator.getThreadRecords(threadId, ["runs"]);
    const run = projection.runs.find((r) => r.id === runId);
    if (!run) return;
    const providers = yield* providerRegistry.getProviders;
    const provider = providers.find((p) => p.instanceId === run.providerInstanceId);
    clearSmartRouterQuotaExhausted(
      String(run.providerInstanceId),
      run.modelSelection.model,
      provider ? String(provider.driver) : null,
    );
    yield* settleRouterTurnOutcome(threadId, runId, "completed");
  });

  const handleRunFailed = Effect.fn("SmartRouterFailoverReactor.handleRunFailed")(function* (
    threadId: ThreadId,
    runId: string,
  ) {
    if (handledFailedRunIds.has(runId)) return;
    trackHandledRunId(runId);

    const projection = yield* orchestrator.getThreadRecords(threadId, [
      "runs",
      "turnItems",
      "messages",
      "runtimeRequests",
    ]);
    const failedRun = projection.runs.find((r) => r.id === runId) ?? null;
    if (!failedRun || failedRun.status !== "failed") return;
    if (
      projection.thread.archivedAt !== null ||
      projection.thread.deletedAt !== null ||
      projection.thread.settledOverride === "settled" ||
      projection.runtimeRequests.some((req) => req.status === "pending")
    ) {
      return;
    }
    if (latestExecutedRun(projection.runs)?.id !== failedRun.id) {
      return;
    }

    const failure = findUsageLimitFailureForRun(failedRun, projection.turnItems);
    if (!failure) {
      yield* settleRouterTurnOutcome(threadId, runId, "failed");
      return;
    }

    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    const providers = yield* providerRegistry.getProviders;
    const settings = yield* serverSettings.getSettings;
    const failedProvider = providers.find((p) => p.instanceId === failedRun.providerInstanceId);
    const failedProviderId = String(failedRun.providerInstanceId);
    const failedModel = failedRun.modelSelection.model;

    recordSmartRouterQuotaExhausted({
      providerInstanceId: failedProviderId,
      driver: failedProvider ? String(failedProvider.driver) : null,
      model: failedModel,
      resetAt: failure.resetAt ?? null,
      nowMs,
    });

    const recentTurn = getRecentSmartRoutedTurn(String(threadId));
    let tier: "hard" | "fast" | "cheap" | "standard" | null = null;
    let originalSelection: ModelSelection = {
      instanceId: ProviderInstanceId.make("smartRouter"),
      model: "smart-auto",
    };
    let promptText = "";
    let failoverCount = 0;
    let priorTriedTargets: ReadonlyArray<string> = [];

    const runRequestedMs = DateTime.toEpochMillis(failedRun.requestedAt);
    if (
      recentTurn &&
      recentTurn.resolvedProviderId === failedProviderId &&
      recentTurn.resolvedModel === failedModel &&
      Math.abs(recentTurn.dispatchedAtMs - runRequestedMs) <= PROVENANCE_WINDOW_MS
    ) {
      tier = recentTurn.tier;
      originalSelection = recentTurn.originalSelection;
      promptText = recentTurn.promptText;
      failoverCount = recentTurn.failoverCount;
      priorTriedTargets = recentTurn.triedTargets;
    } else if (Option.isSome(maybeRouterEval)) {
      const latestDecision = yield* maybeRouterEval.value
        .getLatestDecisionForThread(String(threadId))
        .pipe(Effect.orElseSucceed(() => null));
      const decisionTimeMs = latestDecision ? Date.parse(latestDecision.createdAt) : Number.NaN;
      if (
        latestDecision &&
        latestDecision.labelSource !== "manual_selection" &&
        latestDecision.routerEngine !== "manual" &&
        latestDecision.resolvedProviderId === failedProviderId &&
        latestDecision.resolvedModel === failedModel &&
        Number.isFinite(decisionTimeMs) &&
        Math.abs(decisionTimeMs - runRequestedMs) <= PROVENANCE_WINDOW_MS
      ) {
        tier = latestDecision.predictedTier;
        promptText = latestDecision.promptSanitized;
      }
    }

    if (!tier) return;
    if (failoverCount >= MAX_SMART_ROUTER_FAILOVERS_PER_TURN) {
      yield* Effect.logInfo("smartRouter.failover.max-attempts-reached", {
        threadId,
        runId,
        failoverCount,
      });
      return;
    }

    const failedKey = `${failedProviderId}::${failedModel}`;
    const triedTargetsSet = new Set<string>([...priorTriedTargets, failedKey]);
    const backup = resolveSmartRouterSelection({
      selection: originalSelection,
      promptText,
      providers,
      settings,
      overrideClassification: {
        tier,
        reason: "额度上限自动故障转移",
      },
      nowMs,
      excludeTargets: triedTargetsSet,
    });

    if (!backup.routed) {
      yield* Effect.logInfo("smartRouter.failover.no-available-backup", {
        threadId,
        runId,
        failedProviderId,
        failedModel,
      });
      return;
    }

    const nextFailoverCount = failoverCount + 1;
    const backupKey = `${String(backup.selection.instanceId)}::${backup.selection.model}`;
    recordRecentSmartRoutedTurn({
      threadId: String(threadId),
      tier,
      originalSelection,
      promptText,
      resolvedProviderId: String(backup.selection.instanceId),
      resolvedModel: backup.selection.model,
      failoverCount: nextFailoverCount,
      triedTargets: [...triedTargetsSet, backupKey],
      dispatchedAtMs: nowMs,
    });

    if (Option.isSome(maybeRouterEval)) {
      yield* maybeRouterEval.value
        .recordDecision({
          threadId: String(threadId),
          projectId: String(projection.thread.projectId),
          source: "chat",
          promptText: promptText || `[failover from ${failedProviderId}/${failedModel}]`,
          classification: {
            tier: backup.tier ?? tier,
            confidence: 1,
            latencyMs: 0,
            engineUsed: "failover",
            modelUsed: null,
            loraVersion: null,
            fallbackUsed: true,
            reason: backup.reason ?? `额度上限自动切换：${failedKey} -> ${backupKey}`,
            rawToken: null,
          },
          predictedEffort: backup.resolvedEffort ?? null,
          resolvedProviderId: String(backup.selection.instanceId),
          resolvedModel: backup.selection.model,
        })
        .pipe(Effect.ignore);
    }

    const continuationCommand = buildFailoverContinuationCommand({
      threadId,
      failedRun,
      backupSelection: backup.selection,
      failoverCount: nextFailoverCount,
      failedProviderId,
      failedModel,
    });

    yield* Effect.logInfo("smartRouter.failover.dispatching", {
      threadId,
      failedRunId: failedRun.id,
      from: failedKey,
      to: backupKey,
      failoverCount: nextFailoverCount,
    });

    yield* threads.dispatch(continuationCommand);
  });

  const start: SmartRouterFailoverReactorShape["start"] = Effect.fn(
    "SmartRouterFailoverReactor.start",
  )(function* () {
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) => {
        if (event.type !== "run.updated") return Effect.void;
        if (event.payload.status === "completed") {
          return Effect.forkChild(
            handleRunCompleted(event.threadId, event.payload.id).pipe(Effect.ignore),
          ).pipe(Effect.asVoid);
        }
        if (event.payload.status === "failed") {
          return Effect.forkChild(
            handleRunFailed(event.threadId, event.payload.id).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("smartRouter.failover.failed", {
                  threadId: event.threadId,
                  runId: event.payload.id,
                  cause,
                }),
              ),
            ),
          ).pipe(Effect.asVoid);
        }
        if (event.payload.status === "interrupted") {
          return Effect.forkChild(
            settleRouterTurnOutcome(event.threadId, event.payload.id, "interrupted").pipe(
              Effect.ignore,
            ),
          ).pipe(Effect.asVoid);
        }
        return Effect.void;
      }),
    );
  });

  return SmartRouterFailoverReactor.of({ start });
});

export const SmartRouterFailoverReactorLive = Layer.effect(
  SmartRouterFailoverReactor,
  makeSmartRouterFailoverReactor,
);
