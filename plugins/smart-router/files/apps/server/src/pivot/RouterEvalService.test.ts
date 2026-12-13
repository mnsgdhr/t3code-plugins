import { describe, expect, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { LocalRouterRuntimeService } from "./LocalRouterRuntimeService.ts";
import {
  computeEngineMetrics,
  evaluateLoraHoldoutGate,
  inferImplicitOutcome,
  RouterEvalService,
  RouterEvalServiceLive,
  scoreSingleDecision,
} from "./RouterEvalService.ts";
import { RouterEvalStoreLive } from "./RouterEvalStore.ts";
import { inferTierForManualModelSelection } from "./SmartRouterResolver.ts";

const mockRuntimeLayer = Layer.succeed(LocalRouterRuntimeService, {
  getModelsDir: () => "/tmp/t3-models-test",
  getStatus: () =>
    Effect.succeed({
      llamaServerPath: "/opt/homebrew/bin/llama-server",
      llamaServerAvailable: true,
      state: "stopped",
      activePreset: null,
      port: null,
      activeLoraVersion: null,
      mlxAvailable: false,
      lastUsedAt: null,
      lastError: null,
      models: [],
    }),
  isModelDownloaded: () => false,
  getModelPath: () => "/tmp/t3-models-test/model.gguf",
  downloadModel: () => Effect.die("unused"),
  ensureRunning: () => Effect.succeed(null),
  getActiveEndpointIfReady: () => null,
  touchUsage: () => {},
  stop: () =>
    Effect.succeed({
      llamaServerPath: "/opt/homebrew/bin/llama-server",
      llamaServerAvailable: true,
      state: "stopped",
      activePreset: null,
      port: null,
      activeLoraVersion: null,
      mlxAvailable: false,
      lastUsedAt: null,
      lastError: null,
      models: [],
    }),
  isMlxAvailable: () => Effect.succeed(false),
});

const mockHostProcessLayer = Layer.mergeAll(
  Layer.succeed(HostProcess.HomeDirectory, "/tmp"),
  Layer.succeed(HostProcess.Environment, {}),
  Layer.succeed(HostProcess.Platform, "darwin"),
);

const testLayer = RouterEvalServiceLive.pipe(
  Layer.provide(RouterEvalStoreLive),
  Layer.provide(mockRuntimeLayer),
  Layer.provide(SqlitePersistence.layerMemory),
  Layer.provide(mockHostProcessLayer),
);

describe("RouterEvalService (Pareto Utility, Implicit Signals, Shadow A/B, LoRA Gate)", () => {
  it("scores exact, over-routed, and under-routed decisions with asymmetric penalty", () => {
    expect(scoreSingleDecision("hard", "hard")).toEqual({ score: 100, relation: "exact" });
    expect(scoreSingleDecision("standard", "fast")).toEqual({ score: 75, relation: "over" });
    expect(scoreSingleDecision("hard", "cheap")).toEqual({ score: 40, relation: "over" });
    expect(scoreSingleDecision("cheap", "hard")).toEqual({ score: 0, relation: "under" });

    const balanced = computeEngineMetrics(
      "local:qwen3-4b",
      [
        { predictedTier: "hard", goldTier: "hard", latencyMs: 60 },
        { predictedTier: "fast", goldTier: "fast", latencyMs: 50 },
        { predictedTier: "cheap", goldTier: "cheap", latencyMs: 40 },
        { predictedTier: "standard", goldTier: "cheap", latencyMs: 55 },
      ],
      "balanced",
    );
    expect(balanced.exactMatchRate).toBe(0.75);
    expect(balanced.underRouteRate).toBe(0);
    expect(balanced.estimatedFirstPassRate).toBe(1);
    expect(balanced.costSavingsRate).toBeGreaterThan(0.5);
    expect(balanced.utilityScore).toBeGreaterThan(0.8);

    // Under-routing hurts utility significantly more than mild over-routing
    const underRouted = computeEngineMetrics(
      "always-cheap",
      [
        { predictedTier: "cheap", goldTier: "hard", latencyMs: 5 },
        { predictedTier: "cheap", goldTier: "standard", latencyMs: 5 },
      ],
      "balanced",
    );
    expect(underRouted.underRouteRate).toBe(1);
    expect(underRouted.utilityScore).toBeLessThan(0);
  });

  it("enforces Holdout LoRA safety gate against utility regressions and under-routing spikes", () => {
    expect(
      evaluateLoraHoldoutGate({
        holdoutUtility: 0.85,
        baselineUtility: 0.8,
        holdoutUnderRouteRate: 0.04,
        baselineUnderRouteRate: 0.05,
      }).passed,
    ).toBe(true);

    expect(
      evaluateLoraHoldoutGate({
        holdoutUtility: 0.88,
        baselineUtility: 0.8,
        holdoutUnderRouteRate: 0.12,
        baselineUnderRouteRate: 0.04,
      }).passed,
    ).toBe(false);

    expect(
      evaluateLoraHoldoutGate({
        holdoutUtility: 0.78,
        baselineUtility: 0.8,
        holdoutUnderRouteRate: 0.03,
        baselineUnderRouteRate: 0.04,
      }).passed,
    ).toBe(false);
  });

  it("derives implicit outcomes for rework, tool failures, and trivial over-routed hard turns", () => {
    const rework = inferImplicitOutcome({
      predictedTier: "cheap",
      outputTokens: 200,
      turnDurationMs: 3000,
      toolErrorCount: 0,
      interrupted: false,
      reworkTriggered: true,
      manualUpgraded: false,
      correctionFollowUp: false,
    });
    expect(rework.outcome).toBe("under_routed");
    expect(rework.goldTier).toBe("fast");
    expect(rework.isMistake).toBe(true);

    const trivialHard = inferImplicitOutcome({
      predictedTier: "hard",
      outputTokens: 120,
      turnDurationMs: 2500,
      toolErrorCount: 0,
      interrupted: false,
      reworkTriggered: false,
      manualUpgraded: false,
      correctionFollowUp: false,
    });
    expect(trivialHard.outcome).toBe("over_routed");
    expect(trivialHard.goldTier).toBe("standard");
    expect(trivialHard.isMistake).toBe(true);
  });

  it.effect(
    "persists decisions, captures user & War Room signals, runs Shadow A/B, and exports JSONL",
    () =>
      Effect.gen(function* () {
        const evalSvc = yield* RouterEvalService;

        // 1. Test classify + record decision
        const res1 = yield* evalSvc.testClassify({
          promptText: "请帮我改一下首页按钮文案",
          engine: "rule",
          recordDecision: true,
        });
        expect(res1.tier).toBe("cheap");
        expect(res1.decisionId).toBeTruthy();

        const res2 = yield* evalSvc.testClassify({
          promptText: "帮我重构分布式锁与并发鉴权架构",
          engine: "rule",
          recordDecision: true,
        });
        expect(res2.tier).toBe("hard");
        expect(res2.decisionId).toBeTruthy();

        // 2. Submit explicit feedback -> marks mistake exemplar & updates gold tier
        const fb1 = yield* evalSvc.submitFeedback({
          decisionId: res1.decisionId!,
          feedback: "too_weak",
          goldTier: "standard",
        });
        expect(fb1.inferredOutcome).toBe("under_routed");
        expect(fb1.goldTier).toBe("standard");
        expect(fb1.isMistakeExemplar).toBe(true);

        const fb2 = yield* evalSvc.submitFeedback({
          decisionId: res2.decisionId!,
          feedback: "just_right",
        });
        expect(fb2.inferredOutcome).toBe("pass");
        expect(fb2.goldTier).toBe("hard");

        // 3. Shadow A/B replay over labeled samples
        const shadow = yield* evalSvc.runShadowEval({
          engines: ["rule"],
          utilityPreference: "balanced",
        });
        expect(shadow.sampleCount).toBe(2);
        expect(shadow.metricsByEngine).toHaveLength(1);
        expect(shadow.metricsByEngine[0]?.engine).toBe("rule");

        // 4. Eval summary reflects counts, shadow run, and mistake count
        const summary = yield* evalSvc.getEvalSummary({});
        expect(summary.totalDecisions).toBe(2);
        expect(summary.labeledDecisions).toBe(2);
        expect(summary.mistakeExemplarCount).toBe(1);
        expect(summary.latestShadowRun?.runId).toBe(shadow.runId);

        // 5. Export ChatML JSONL dataset
        const exported = yield* evalSvc.exportDataset({ holdoutRatio: 0.5 });
        expect(exported.trainCount).toBeGreaterThanOrEqual(1);
        expect(exported.holdoutCount).toBeGreaterThanOrEqual(1);
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "infers manual model tiers, preserves manual_selection gold labels on telemetry settlement, and handles multi-turn follow-up + assistant records",
    () =>
      Effect.gen(function* () {
        const evalSvc = yield* RouterEvalService;

        const providers: ReadonlyArray<ServerProvider> = [
          {
            instanceId: ProviderInstanceId.make("codex"),
            driver: ProviderDriverKind.make("codex"),
            displayName: "Codex",
            enabled: true,
            installed: true,
            version: "0.171.0",
            status: "ready",
            auth: { status: "authenticated" },
            checkedAt: "2026-11-28T10:00:00.000Z",
            models: [
              { slug: "gpt-6.2-astra", name: "GPT-6.2-Astra", isCustom: false, capabilities: null },
              { slug: "gpt-6.1-terra", name: "GPT-6.1-Terra", isCustom: false, capabilities: null },
            ],
            slashCommands: [],
            skills: [],
          },
        ];

        // 1. Infer manual selection tier from policy/model heuristics
        expect(
          inferTierForManualModelSelection({
            selection: {
              instanceId: ProviderInstanceId.make("codex"),
              model: "gpt-6.2-astra",
              options: [{ id: "reasoningEffort", value: "xhigh" }],
            },
            providers,
            settings: null,
          }),
        ).toBe("hard");
        expect(
          inferTierForManualModelSelection({
            selection: {
              instanceId: ProviderInstanceId.make("codex"),
              model: "claude-haiku-4-5",
            },
            providers,
            settings: null,
          }),
        ).toBe("cheap");

        // 2. Manual selection shadow prediction with initialGoldTier = hard when classifier said cheap -> mistake exemplar
        const manualId = yield* evalSvc.recordDecision({
          threadId: "thread-manual-1",
          source: "chat",
          promptText: "请帮我看下这个按钮名称",
          classification: {
            tier: "cheap",
            confidence: 0.9,
            latencyMs: 12,
            engineUsed: "rule",
            modelUsed: "heuristic-v1",
            loraVersion: null,
            fallbackUsed: false,
            reason: "short",
            rawToken: "C",
          },
          resolvedProviderId: "codex",
          resolvedModel: "gpt-6.2-astra",
          initialGoldTier: "hard",
          initialLabelSource: "manual_selection",
        });
        expect(manualId).toBeTruthy();

        // Telemetry settlement updates tokens & cost without overwriting manual_selection gold label
        yield* evalSvc.recordTurnOutcome({
          threadId: "thread-manual-1",
          inputTokens: 1200,
          outputTokens: 450,
          turnDurationMs: 8500,
          toolErrorCount: 0,
          interrupted: false,
        });
        const settledManual = yield* evalSvc.getLatestDecisionForThread("thread-manual-1");
        expect(settledManual?.labelSource).toBe("manual_selection");
        expect(settledManual?.goldTier).toBe("hard");
        expect(settledManual?.isMistakeExemplar).toBe(true);
        expect(settledManual?.inputTokens).toBe(1200);
        expect(settledManual?.outputTokens).toBe(450);

        // 3. Smart Router single-turn outcome settlement -> implicit pass
        yield* evalSvc.recordDecision({
          threadId: "thread-auto-1",
          source: "chat",
          promptText: "实现登录表单校验",
          classification: {
            tier: "standard",
            confidence: 0.85,
            latencyMs: 18,
            engineUsed: "rule",
            modelUsed: "heuristic-v1",
            loraVersion: null,
            fallbackUsed: false,
            reason: "standard",
            rawToken: "S",
          },
          resolvedProviderId: "codex",
          resolvedModel: "gpt-6.2-sol",
        });
        yield* evalSvc.recordTurnOutcome({
          threadId: "thread-auto-1",
          inputTokens: 900,
          outputTokens: 600,
          turnDurationMs: 11000,
          toolErrorCount: 0,
          interrupted: false,
        });
        const settledAuto = yield* evalSvc.getLatestDecisionForThread("thread-auto-1");
        expect(settledAuto?.labelSource).toBe("implicit");
        expect(settledAuto?.inferredOutcome).toBe("pass");
        expect(settledAuto?.goldTier).toBe("standard");

        // 4. Multi-turn follow-up correction on thread-auto-1 escalates standard -> hard
        yield* evalSvc.recordFollowUpSignal({
          threadId: "thread-auto-1",
          promptText: "不对，你漏掉了边界条件，重新完整写一遍",
        });
        const escalated = yield* evalSvc.getLatestDecisionForThread("thread-auto-1");
        expect(escalated?.inferredOutcome).toBe("under_routed");
        expect(escalated?.goldTier).toBe("hard");
        expect(escalated?.isMistakeExemplar).toBe(true);

        // 5. Assistant source decision
        yield* evalSvc.recordDecision({
          threadId: "pivot-assistant",
          source: "assistant",
          promptText: "帮我检查今天日历",
          classification: {
            tier: "cheap",
            confidence: 0.8,
            latencyMs: 5,
            engineUsed: "rule",
            modelUsed: "heuristic-v1",
            loraVersion: null,
            fallbackUsed: false,
            reason: "assistant",
            rawToken: "C",
          },
          resolvedProviderId: "codex",
          resolvedModel: "gpt-6.2-sol",
        });
        yield* evalSvc.recordTurnOutcome({
          threadId: "pivot-assistant",
          turnDurationMs: 1500,
        });
        const assistantLatest = yield* evalSvc.getLatestDecisionForThread("pivot-assistant");
        expect(assistantLatest?.source).toBe("assistant");
        expect(assistantLatest?.labelSource).toBe("implicit");

        const summary = yield* evalSvc.getEvalSummary({});
        expect(summary.totalDecisions).toBe(3);
        expect(summary.labeledDecisions).toBe(3);
      }).pipe(Effect.provide(testLayer)),
  );
});
