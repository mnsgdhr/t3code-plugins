// @effect-diagnostics nodeBuiltinImport:off -- Spawns optional local mlx_lm trainer and writes JSONL training datasets.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import {
  DEFAULT_PIVOT_ROUTER_CLASSIFIER_CONFIG,
  type PivotLocalRouterModelPreset,
  type PivotModelTier,
  type PivotRouterClassifierConfig,
  type PivotRouterDecisionRecord,
  type PivotRouterDisagreementSample,
  type PivotRouterEngineMetrics,
  PivotRouterError,
  type PivotRouterEvalSummary,
  type PivotRouterEvalSummaryInput,
  type PivotRouterExportDatasetInput,
  type PivotRouterExportDatasetResult,
  type PivotRouterFeedbackInput,
  type PivotRouterLabelSource,
  type PivotRouterLoraVersion,
  type PivotRouterOutcome,
  type PivotRouterRollbackLoraInput,
  type PivotRouterRuntimeStatus,
  type PivotRouterShadowEvalInput,
  type PivotRouterShadowEvalRun,
  type PivotRouterTestClassifyInput,
  type PivotRouterTestClassifyResult,
  type PivotRouterTrainLoraInput,
  type PivotRouterUtilityPreference,
  PivotRouterClassifierConfig as PivotRouterClassifierConfigSchema,
  ProviderInstanceId,
  SMART_ROUTER_DRIVER_KIND,
  type ServerSettings,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import { resolveMlxLoraBinary } from "./LocalRouterRuntimeService.ts";
import {
  buildSingleTokenClassificationMessages,
  classifyPromptWithLocalRouter,
  extractMistakeExemplarsFromDecisions,
  sanitizePromptForRouter,
  type RouterClassificationResult,
} from "./LocalRouterClassifier.ts";
import { LocalRouterRuntimeService } from "./LocalRouterRuntimeService.ts";
import { RouterEvalStore } from "./RouterEvalStore.ts";

const execFileAsync = NodeUtil.promisify(NodeChildProcess.execFile);
const decodeClassifierConfigOption = Schema.decodeUnknownOption(PivotRouterClassifierConfigSchema);

const TIER_RELATIVE_COST: Readonly<Record<PivotModelTier, number>> = {
  cheap: 1,
  fast: 2,
  standard: 5,
  hard: 10,
};

const TIER_RANK: Readonly<Record<PivotModelTier, number>> = {
  cheap: 0,
  fast: 1,
  standard: 2,
  hard: 3,
};

const TIER_BY_RANK: ReadonlyArray<PivotModelTier> = ["cheap", "fast", "standard", "hard"];

const TIER_TO_LETTER: Readonly<Record<PivotModelTier, string>> = {
  hard: "H",
  fast: "F",
  cheap: "C",
  standard: "S",
};

const UTILITY_WEIGHTS: Readonly<
  Record<PivotRouterUtilityPreference, { readonly lambda: number; readonly mu: number }>
> = {
  cost_first: { lambda: 0.45, mu: 0.6 },
  balanced: { lambda: 0.25, mu: 0.7 },
  quality_first: { lambda: 0.12, mu: 0.9 },
};

const CORRECTION_USER_PATTERN =
  /不对|没解决|还是报错|还是不行|搞错了|重新写|没修好|仍然失败|wrong|still failing|broken|doesn't work|did not fix/i;

function stepTierUp(tier: PivotModelTier): PivotModelTier {
  const next = Math.min(TIER_BY_RANK.length - 1, TIER_RANK[tier] + 1);
  return TIER_BY_RANK[next] ?? "hard";
}

function stepTierDown(tier: PivotModelTier): PivotModelTier {
  const prev = Math.max(0, TIER_RANK[tier] - 1);
  return TIER_BY_RANK[prev] ?? "cheap";
}

export function scoreSingleDecision(
  predicted: PivotModelTier,
  gold: PivotModelTier,
): { readonly score: number; readonly relation: "exact" | "over" | "under" } {
  const diff = TIER_RANK[predicted] - TIER_RANK[gold];
  if (diff === 0) return { score: 100, relation: "exact" };
  if (diff < 0) return { score: 0, relation: "under" };
  return { score: diff === 1 ? 75 : 40, relation: "over" };
}

export function computeEngineMetrics(
  engine: string,
  samples: ReadonlyArray<{
    readonly predictedTier: PivotModelTier;
    readonly goldTier: PivotModelTier;
    readonly latencyMs: number;
  }>,
  preference: PivotRouterUtilityPreference,
): PivotRouterEngineMetrics {
  const count = samples.length;
  if (count === 0) {
    return {
      engine,
      sampleCount: 0,
      exactMatchRate: 0,
      estimatedFirstPassRate: 0,
      costSavingsRate: 0,
      underRouteRate: 0,
      overRouteRate: 0,
      avgLatencyMs: 0,
      avgDecisionScore: 0,
      utilityScore: 0,
    };
  }

  let exactCount = 0;
  let underCount = 0;
  let overCount = 0;
  let totalCost = 0;
  let totalLatency = 0;
  let totalScore = 0;

  for (const s of samples) {
    const scored = scoreSingleDecision(s.predictedTier, s.goldTier);
    totalScore += scored.score;
    if (scored.relation === "exact") exactCount += 1;
    else if (scored.relation === "under") underCount += 1;
    else overCount += 1;
    totalCost += TIER_RELATIVE_COST[s.predictedTier];
    totalLatency += s.latencyMs;
  }

  const exactMatchRate = exactCount / count;
  const underRouteRate = underCount / count;
  const overRouteRate = overCount / count;
  const estimatedFirstPassRate = Math.max(0, 1 - underRouteRate);
  const normalizedCost = totalCost / (count * TIER_RELATIVE_COST.hard);
  const costSavingsRate = Math.max(0, 1 - normalizedCost);
  const weights = UTILITY_WEIGHTS[preference];
  const utilityScore =
    estimatedFirstPassRate - weights.lambda * normalizedCost - weights.mu * underRouteRate;

  return {
    engine,
    sampleCount: count,
    exactMatchRate: Number(exactMatchRate.toFixed(4)),
    estimatedFirstPassRate: Number(estimatedFirstPassRate.toFixed(4)),
    costSavingsRate: Number(costSavingsRate.toFixed(4)),
    underRouteRate: Number(underRouteRate.toFixed(4)),
    overRouteRate: Number(overRouteRate.toFixed(4)),
    avgLatencyMs: Math.round(totalLatency / count),
    avgDecisionScore: Number((totalScore / count).toFixed(1)),
    utilityScore: Number(utilityScore.toFixed(4)),
  };
}

export function evaluateLoraHoldoutGate(input: {
  readonly holdoutUtility: number;
  readonly baselineUtility: number;
  readonly holdoutUnderRouteRate: number;
  readonly baselineUnderRouteRate: number;
}): { readonly passed: boolean; readonly reason: string } {
  const utilityImproved = input.holdoutUtility > input.baselineUtility;
  const underRouteSafe = input.holdoutUnderRouteRate <= input.baselineUnderRouteRate + 0.01;
  if (utilityImproved && underRouteSafe) {
    return {
      passed: true,
      reason: `验证集效用分提升 (${input.baselineUtility.toFixed(3)} → ${input.holdoutUtility.toFixed(3)}) 且欠配率受控`,
    };
  }
  if (!underRouteSafe) {
    return {
      passed: false,
      reason: `门禁拒绝：验证集欠配翻车率上升 (${(input.baselineUnderRouteRate * 100).toFixed(1)}% → ${(input.holdoutUnderRouteRate * 100).toFixed(1)}%)`,
    };
  }
  return {
    passed: false,
    reason: `门禁拒绝：验证集综合效用分未提升 (${input.baselineUtility.toFixed(3)} → ${input.holdoutUtility.toFixed(3)})`,
  };
}

export function inferImplicitOutcome(input: {
  readonly predictedTier: PivotModelTier;
  readonly outputTokens: number;
  readonly turnDurationMs: number;
  readonly toolErrorCount: number;
  readonly interrupted: boolean;
  readonly reworkTriggered: boolean;
  readonly manualUpgraded: boolean;
  readonly correctionFollowUp: boolean;
}): {
  readonly outcome: PivotRouterOutcome;
  readonly goldTier: PivotModelTier;
  readonly isMistake: boolean;
} {
  if (
    input.reworkTriggered ||
    input.manualUpgraded ||
    input.toolErrorCount >= 2 ||
    (input.interrupted && input.manualUpgraded) ||
    input.correctionFollowUp
  ) {
    const escalated = stepTierUp(input.predictedTier);
    return {
      outcome: "under_routed",
      goldTier: escalated,
      isMistake: escalated !== input.predictedTier,
    };
  }

  if (
    input.predictedTier === "hard" &&
    input.toolErrorCount === 0 &&
    !input.interrupted &&
    input.outputTokens > 0 &&
    input.outputTokens < 300 &&
    input.turnDurationMs > 0 &&
    input.turnDurationMs < 6_000
  ) {
    return {
      outcome: "over_routed",
      goldTier: "standard",
      isMistake: true,
    };
  }

  return {
    outcome: "pass",
    goldTier: input.predictedTier,
    isMistake: false,
  };
}

function estimateCostUsdForTurn(
  modelSlug: string | null | undefined,
  inputTokens: number,
  outputTokens: number,
  reasoningTokens: number,
): number {
  const slug = (modelSlug ?? "").toLowerCase();
  let inPerM = 2.5;
  let outPerM = 10.0;
  if (/flash|luna|mini|haiku|free|lite/.test(slug)) {
    inPerM = 0.25;
    outPerM = 1.0;
  } else if (/astra|deepseek/.test(slug)) {
    inPerM = 0.6;
    outPerM = 2.4;
  } else if (/opus|sol|terra|pro/.test(slug)) {
    inPerM = 5.0;
    outPerM = 20.0;
  }
  const usd = (inputTokens * inPerM + (outputTokens + reasoningTokens) * outPerM) / 1_000_000;
  return Number(usd.toFixed(6));
}

function extractClassifierConfigFromSettings(
  settings: Pick<ServerSettings, "providerInstances"> | null | undefined,
): PivotRouterClassifierConfig {
  if (!settings) return DEFAULT_PIVOT_ROUTER_CLASSIFIER_CONFIG;
  const defaultInst = settings.providerInstances[ProviderInstanceId.make("smartRouter")];
  const candidateConfig =
    defaultInst?.config ??
    Object.values(settings.providerInstances).find((i) => i.driver === SMART_ROUTER_DRIVER_KIND)
      ?.config;
  if (!candidateConfig || typeof candidateConfig !== "object" || Array.isArray(candidateConfig)) {
    return DEFAULT_PIVOT_ROUTER_CLASSIFIER_CONFIG;
  }
  const raw = (candidateConfig as { readonly classifier?: unknown }).classifier;
  if (!raw || typeof raw !== "object") return DEFAULT_PIVOT_ROUTER_CLASSIFIER_CONFIG;
  const decoded = decodeClassifierConfigOption(raw);
  return Option.isSome(decoded) ? decoded.value : DEFAULT_PIVOT_ROUTER_CLASSIFIER_CONFIG;
}

async function isMacAcPowerAndIdle(
  platform: NodeJS.Platform,
  minIdleMinutes: number,
): Promise<{ readonly ok: boolean; readonly reason: string }> {
  if (platform !== "darwin") {
    return { ok: true, reason: "non-darwin host" };
  }
  try {
    const batt = await execFileAsync("pmset", ["-g", "batt"]);
    if (!/AC Power/i.test(batt.stdout)) {
      return { ok: false, reason: "当前使用电池供电，跳过自动训练" };
    }
    if (minIdleMinutes > 0) {
      const ioreg = await execFileAsync("ioreg", ["-c", "IOHIDSystem"]);
      const match = /"HIDIdleTime"\s*=\s*(\d+)/.exec(ioreg.stdout);
      if (match?.[1]) {
        const idleMinutes = Number(match[1]) / 1e9 / 60;
        if (idleMinutes < minIdleMinutes) {
          return {
            ok: false,
            reason: `系统空闲 ${idleMinutes.toFixed(1)} 分钟，未达到 ${String(minIdleMinutes)} 分钟门槛`,
          };
        }
      }
    }
    return { ok: true, reason: "已接通电源且处于空闲状态" };
  } catch {
    return { ok: true, reason: "电源/空闲检测不可用，继续执行" };
  }
}

export interface RouterEvalServiceShape {
  readonly getStatus: () => Effect.Effect<PivotRouterRuntimeStatus>;
  readonly downloadModel: (
    preset: PivotLocalRouterModelPreset,
  ) => Effect.Effect<PivotRouterRuntimeStatus, PivotRouterError>;
  readonly startRuntime: (
    preset: PivotLocalRouterModelPreset,
  ) => Effect.Effect<PivotRouterRuntimeStatus, PivotRouterError>;
  readonly stopRuntime: () => Effect.Effect<PivotRouterRuntimeStatus>;
  readonly classifyForDispatch: (input: {
    readonly promptText: string;
    readonly attachmentCount?: number;
    readonly turnIndex?: number;
    readonly allowColdStart?: boolean;
    readonly overrideEngine?: PivotRouterClassifierConfig["engine"];
    readonly overridePreset?: PivotLocalRouterModelPreset;
  }) => Effect.Effect<RouterClassificationResult>;
  readonly testClassify: (
    input: PivotRouterTestClassifyInput,
  ) => Effect.Effect<PivotRouterTestClassifyResult, PivotRouterError>;
  readonly recordDecision: (input: {
    readonly threadId?: string | null;
    readonly turnId?: string | null;
    readonly projectId?: string | null;
    readonly nodeId?: string | null;
    readonly source: "chat" | "war_room" | "test" | "assistant";
    readonly promptText: string;
    readonly attachmentCount?: number;
    readonly turnIndex?: number;
    readonly classification: RouterClassificationResult;
    readonly predictedEffort?: string | null;
    readonly resolvedProviderId?: string | null;
    readonly resolvedModel?: string | null;
    readonly initialGoldTier?: PivotModelTier | null;
    readonly initialLabelSource?: PivotRouterLabelSource | null;
  }) => Effect.Effect<string>;
  readonly getLatestDecisionForThread: (
    threadId: string,
  ) => Effect.Effect<PivotRouterDecisionRecord | null>;
  readonly recordTurnOutcome: (input: {
    readonly threadId: string;
    readonly inputTokens?: number;
    readonly outputTokens?: number;
    readonly reasoningTokens?: number;
    readonly turnDurationMs?: number;
    readonly toolErrorCount?: number;
    readonly interrupted?: boolean;
  }) => Effect.Effect<void>;
  readonly recordFollowUpSignal: (input: {
    readonly threadId: string;
    readonly promptText: string;
    readonly manualOverrideModel?: string | null;
  }) => Effect.Effect<void>;
  readonly submitFeedback: (
    input: PivotRouterFeedbackInput,
  ) => Effect.Effect<PivotRouterDecisionRecord, PivotRouterError>;
  readonly getEvalSummary: (
    input: PivotRouterEvalSummaryInput,
  ) => Effect.Effect<PivotRouterEvalSummary>;
  readonly runShadowEval: (
    input: PivotRouterShadowEvalInput,
  ) => Effect.Effect<PivotRouterShadowEvalRun, PivotRouterError>;
  readonly exportDataset: (
    input: PivotRouterExportDatasetInput,
  ) => Effect.Effect<PivotRouterExportDatasetResult, PivotRouterError>;
  readonly trainLora: (
    input: PivotRouterTrainLoraInput,
  ) => Effect.Effect<PivotRouterLoraVersion, PivotRouterError>;
  readonly rollbackLora: (
    input: PivotRouterRollbackLoraInput,
  ) => Effect.Effect<PivotRouterEvalSummary, PivotRouterError>;
}

export class RouterEvalService extends Context.Service<RouterEvalService, RouterEvalServiceShape>()(
  "t3/pivot/RouterEvalService",
) {}

const makeRouterEvalService = Effect.gen(function* () {
  const store = yield* RouterEvalStore;
  const runtime = yield* LocalRouterRuntimeService;
  const maybeSettings = yield* Effect.serviceOption(ServerSettingsService.ServerSettingsService);
  const maybeServerConfig = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  const hostEnv = yield* HostProcess.Environment;
  const homeDir = yield* HostProcess.HomeDirectory;
  const platform = yield* HostProcess.Platform;

  const getClassifierConfig = Effect.fn("RouterEvalService.getClassifierConfig")(function* () {
    if (Option.isNone(maybeSettings)) return DEFAULT_PIVOT_ROUTER_CLASSIFIER_CONFIG;
    const settings = yield* maybeSettings.value.getSettings.pipe(Effect.orElseSucceed(() => null));
    return extractClassifierConfigFromSettings(settings);
  });

  const classifyForDispatch: RouterEvalServiceShape["classifyForDispatch"] = Effect.fn(
    "RouterEvalService.classifyForDispatch",
  )(function* (input) {
    const config = yield* getClassifierConfig();
    const mistakeRecords = config.enableMistakeBookFewShot
      ? yield* store.listMistakeExemplars(40)
      : [];
    const activeLora = yield* store.getActiveLoraVersion();
    const activeLoraForPreset =
      activeLora && activeLora.basePreset === (input.overridePreset ?? config.localModelPreset)
        ? { versionId: activeLora.versionId, filePath: activeLora.filePath }
        : null;

    return yield* classifyPromptWithLocalRouter({
      promptText: input.promptText,
      attachmentCount: input.attachmentCount ?? 0,
      turnIndex: input.turnIndex ?? 0,
      config,
      exemplars: extractMistakeExemplarsFromDecisions(mistakeRecords),
      runtime,
      activeLora: activeLoraForPreset,
      hostEnv,
      allowColdStart: input.allowColdStart ?? false,
      ...(input.overrideEngine ? { overrideEngine: input.overrideEngine } : {}),
      ...(input.overridePreset ? { overridePreset: input.overridePreset } : {}),
    });
  });

  const recordDecision: RouterEvalServiceShape["recordDecision"] = Effect.fn(
    "RouterEvalService.recordDecision",
  )(function* (input) {
    const now = yield* DateTime.now;
    const nowIso = DateTime.formatIso(now);
    const suffix = (yield* Random.nextIntBetween(0x100000, 0xffffff)).toString(36);
    const id = `rdec-${DateTime.toEpochMillis(now).toString(36)}-${suffix}`;
    const sanitized = sanitizePromptForRouter(input.promptText);
    const hasCodeBlock = /```|function\s+|class\s+|import\s+|SELECT\s+|CREATE TABLE/i.test(
      input.promptText,
    );
    const initialGoldTier = input.initialGoldTier ?? null;
    const initialLabelSource = initialGoldTier ? (input.initialLabelSource ?? null) : null;
    const initialScore = initialGoldTier
      ? scoreSingleDecision(input.classification.tier, initialGoldTier)
      : null;
    const initialOutcome: PivotRouterOutcome =
      initialScore === null
        ? "unknown"
        : initialScore.relation === "exact"
          ? "pass"
          : initialScore.relation === "under"
            ? "under_routed"
            : "over_routed";
    const record: PivotRouterDecisionRecord = {
      id,
      threadId: input.threadId ?? null,
      turnId: input.turnId ?? null,
      projectId: input.projectId ?? null,
      nodeId: input.nodeId ?? null,
      source: input.source,
      promptSanitized: sanitized,
      promptChars: input.promptText.length,
      attachmentCount: input.attachmentCount ?? 0,
      hasCodeBlock,
      turnIndex: input.turnIndex ?? 0,
      routerEngine: input.classification.engineUsed,
      routerModel: input.classification.modelUsed,
      loraVersion: input.classification.loraVersion,
      predictedTier: input.classification.tier,
      predictedEffort: input.predictedEffort ?? null,
      confidence: input.classification.confidence,
      routerLatencyMs: input.classification.latencyMs,
      fallbackUsed: input.classification.fallbackUsed,
      reason: input.classification.reason,
      resolvedProviderId: input.resolvedProviderId ?? null,
      resolvedModel: input.resolvedModel ?? null,
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      estimatedCostUsd: 0,
      relativeCostWeight: TIER_RELATIVE_COST[input.classification.tier],
      turnDurationMs: 0,
      toolErrorCount: 0,
      interrupted: false,
      reworkTriggered: false,
      manualOverrideTo: null,
      inferredOutcome: initialOutcome,
      goldTier: initialGoldTier,
      labelSource: initialLabelSource,
      isMistakeExemplar: initialGoldTier !== null && input.classification.tier !== initialGoldTier,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    yield* store.insertDecision(record);
    return id;
  });

  const getEvalSummary: RouterEvalServiceShape["getEvalSummary"] = Effect.fn(
    "RouterEvalService.getEvalSummary",
  )(function* (input) {
    const config = yield* getClassifierConfig();
    const preference = input.utilityPreference ?? config.utilityPreference;
    const limit = input.limit ?? 50;
    const [
      counts,
      recentDecisions,
      labeled,
      latestShadowRun,
      loraVersions,
      activeLora,
      mlxAvailable,
    ] = yield* Effect.all([
      store.countSummary(),
      store.listRecentDecisions(limit),
      store.listLabeledDecisions(500),
      store.getLatestShadowEvalRun(),
      store.listLoraVersions(),
      store.getActiveLoraVersion(),
      runtime.isMlxAvailable(),
    ]);

    const tierDistribution: Record<string, number> = {
      hard: 0,
      fast: 0,
      cheap: 0,
      standard: 0,
    };
    for (const d of recentDecisions) {
      tierDistribution[d.predictedTier] = (tierDistribution[d.predictedTier] ?? 0) + 1;
    }

    const metrics = computeEngineMetrics(
      "active",
      labeled
        .filter((d) => d.goldTier !== null)
        .map((d) => ({
          predictedTier: d.predictedTier,
          goldTier: d.goldTier!,
          latencyMs: d.routerLatencyMs,
        })),
      preference,
    );

    return {
      totalDecisions: counts.total,
      labeledDecisions: counts.labeled,
      mistakeExemplarCount: counts.mistakes,
      utilityPreference: preference,
      metrics,
      tierDistribution,
      recentDecisions,
      latestShadowRun,
      loraVersions,
      activeLoraVersion: activeLora?.versionId ?? null,
      mlxAvailable,
      nextLoraThreshold: Math.max(200, config.autoTrain.minNewSamples * 2),
    };
  });

  const exportDataset: RouterEvalServiceShape["exportDataset"] = Effect.fn(
    "RouterEvalService.exportDataset",
  )(function* (input) {
    const config = yield* getClassifierConfig();
    const holdoutRatio = Math.max(
      0.1,
      Math.min(0.4, input.holdoutRatio ?? config.autoTrain.holdoutRatio),
    );
    const labeledDesc = yield* store.listLabeledDecisions(2000);
    const labeled = [...labeledDesc].reverse().filter((d) => d.goldTier !== null);

    if (labeled.length < 2) {
      return yield* new PivotRouterError({
        code: "insufficient_data",
        message: "至少需要 2 条已标注路由样本才能导出训练集与验证集。",
      });
    }

    const holdoutCount = Math.max(1, Math.round(labeled.length * holdoutRatio));
    const trainSlice = labeled.slice(0, Math.max(1, labeled.length - holdoutCount));
    const holdoutSlice = labeled.slice(labeled.length - holdoutCount);

    const toJsonlLine = (record: PivotRouterDecisionRecord): string => {
      const messages = buildSingleTokenClassificationMessages({
        promptSanitized: record.promptSanitized,
        hasCodeBlock: record.hasCodeBlock,
        attachmentCount: record.attachmentCount,
        turnIndex: record.turnIndex,
        exemplars: [],
      });
      return JSON.stringify({
        messages: [...messages, { role: "assistant", content: TIER_TO_LETTER[record.goldTier!] }],
      });
    };

    const trainLines: string[] = [];
    for (const rec of trainSlice) {
      const line = toJsonlLine(rec);
      trainLines.push(line);
      // Upweight explicit user-corrected gold labels 2x
      if (rec.labelSource === "user_feedback") {
        trainLines.push(line);
      }
    }
    const holdoutLines = holdoutSlice.map(toJsonlLine);

    const runStamp = DateTime.formatIso(yield* DateTime.now).replace(/[:.]/g, "-");
    const trainingBaseDir = Option.isSome(maybeServerConfig)
      ? maybeServerConfig.value.baseDir
      : NodePath.join(homeDir, ".t3");
    const outputDir = NodePath.join(trainingBaseDir, "router-training", runStamp);
    const trainPath = NodePath.join(outputDir, "train.jsonl");
    const holdoutPath = NodePath.join(outputDir, "valid.jsonl");

    yield* Effect.tryPromise({
      try: async () => {
        await NodeFSP.mkdir(outputDir, { recursive: true });
        await NodeFSP.writeFile(trainPath, `${trainLines.join("\n")}\n`, "utf8");
        await NodeFSP.writeFile(holdoutPath, `${holdoutLines.join("\n")}\n`, "utf8");
      },
      catch: (err) =>
        new PivotRouterError({
          code: "internal_error",
          message: err instanceof Error ? err.message : String(err),
        }),
    });

    return {
      outputDir,
      trainPath,
      holdoutPath,
      trainCount: trainLines.length,
      holdoutCount: holdoutLines.length,
    };
  });

  return RouterEvalService.of({
    getStatus: Effect.fn("RouterEvalService.getStatus")(() => runtime.getStatus()),
    downloadModel: Effect.fn("RouterEvalService.downloadModel")((preset) =>
      runtime.downloadModel(preset),
    ),
    startRuntime: Effect.fn("RouterEvalService.startRuntime")(function* (preset) {
      const config = yield* getClassifierConfig();
      const activeLora = yield* store.getActiveLoraVersion();
      const loraForPreset = activeLora && activeLora.basePreset === preset ? activeLora : null;
      yield* runtime.ensureRunning({
        preset,
        loraPath: loraForPreset?.filePath ?? null,
        loraVersion: loraForPreset?.versionId ?? null,
        idleUnloadMinutes: config.idleUnloadMinutes,
        allowColdStart: true,
      });
      return yield* runtime.getStatus();
    }),
    stopRuntime: Effect.fn("RouterEvalService.stopRuntime")(() => runtime.stop()),
    classifyForDispatch,
    testClassify: Effect.fn("RouterEvalService.testClassify")(function* (input) {
      const classification = yield* classifyForDispatch({
        promptText: input.promptText,
        allowColdStart: true,
        ...(input.engine ? { overrideEngine: input.engine } : {}),
        ...(input.localModelPreset ? { overridePreset: input.localModelPreset } : {}),
      });
      let decisionId: string | null = null;
      if (input.recordDecision !== false) {
        decisionId = yield* recordDecision({
          source: "test",
          promptText: input.promptText,
          classification,
        });
      }
      return {
        decisionId,
        tier: classification.tier,
        confidence: classification.confidence,
        latencyMs: classification.latencyMs,
        engineUsed: classification.engineUsed,
        modelUsed: classification.modelUsed,
        fallbackUsed: classification.fallbackUsed,
        reason: classification.reason,
        rawToken: classification.rawToken,
      };
    }),
    recordDecision,
    getLatestDecisionForThread: Effect.fn("RouterEvalService.getLatestDecisionForThread")(
      (threadId: string) => store.getLatestDecisionForThread(threadId),
    ),
    recordTurnOutcome: Effect.fn("RouterEvalService.recordTurnOutcome")(function* (input) {
      const latest = yield* store.getLatestDecisionForThread(input.threadId);
      if (!latest) return;
      const nowIso = DateTime.formatIso(yield* DateTime.now);
      const inputTokens = input.inputTokens ?? latest.inputTokens;
      const outputTokens = input.outputTokens ?? latest.outputTokens;
      const reasoningTokens = input.reasoningTokens ?? latest.reasoningTokens;
      const turnDurationMs = input.turnDurationMs ?? latest.turnDurationMs;
      const toolErrorCount = input.toolErrorCount ?? latest.toolErrorCount;
      const interrupted = input.interrupted ?? latest.interrupted;
      const estimatedCostUsd = estimateCostUsdForTurn(
        latest.resolvedModel,
        inputTokens,
        outputTokens,
        reasoningTokens,
      );

      // Preserve human-verified or manual-selection gold labels while still recording telemetry.
      if (latest.labelSource === "user_feedback" || latest.labelSource === "manual_selection") {
        yield* store.updateDecision(latest.id, {
          inputTokens,
          outputTokens,
          reasoningTokens,
          estimatedCostUsd,
          turnDurationMs,
          toolErrorCount,
          interrupted,
          updatedAt: nowIso,
        });
        return;
      }

      const inferred = inferImplicitOutcome({
        predictedTier: latest.predictedTier,
        outputTokens,
        turnDurationMs,
        toolErrorCount,
        interrupted,
        reworkTriggered: latest.reworkTriggered,
        manualUpgraded: Boolean(latest.manualOverrideTo),
        correctionFollowUp: false,
      });

      yield* store.updateDecision(latest.id, {
        inputTokens,
        outputTokens,
        reasoningTokens,
        estimatedCostUsd,
        turnDurationMs,
        toolErrorCount,
        interrupted,
        inferredOutcome: inferred.outcome,
        goldTier: inferred.goldTier,
        labelSource: "implicit",
        isMistakeExemplar: inferred.isMistake,
        updatedAt: nowIso,
      });
    }),
    recordFollowUpSignal: Effect.fn("RouterEvalService.recordFollowUpSignal")(function* (input) {
      const latest = yield* store.getLatestDecisionForThread(input.threadId);
      if (
        !latest ||
        latest.labelSource === "user_feedback" ||
        latest.labelSource === "manual_selection" ||
        latest.routerEngine === "failover"
      ) {
        return;
      }
      const now = yield* DateTime.now;
      const nowMs = DateTime.toEpochMillis(now);
      const nowIso = DateTime.formatIso(now);
      const createdMs = Date.parse(latest.createdAt);
      const withinWindow = Number.isFinite(createdMs) && nowMs - createdMs <= 120_000;
      const isCorrection = CORRECTION_USER_PATTERN.test(input.promptText);
      const manualUpgraded =
        Boolean(input.manualOverrideModel) &&
        input.manualOverrideModel !== latest.resolvedModel &&
        withinWindow;

      if (!isCorrection && !manualUpgraded) {
        if (latest.inferredOutcome === "unknown") {
          yield* store.updateDecision(latest.id, {
            inferredOutcome: "pass",
            goldTier: latest.predictedTier,
            labelSource: "implicit",
            isMistakeExemplar: false,
            updatedAt: nowIso,
          });
        }
        return;
      }

      const escalated = stepTierUp(latest.predictedTier);
      yield* store.updateDecision(latest.id, {
        ...(manualUpgraded ? { manualOverrideTo: input.manualOverrideModel ?? null } : {}),
        inferredOutcome: "under_routed",
        goldTier: escalated,
        labelSource: "implicit",
        isMistakeExemplar: escalated !== latest.predictedTier,
        updatedAt: nowIso,
      });
    }),
    submitFeedback: Effect.fn("RouterEvalService.submitFeedback")(function* (input) {
      const existing = yield* store.getDecisionById(input.decisionId);
      if (!existing) {
        return yield* new PivotRouterError({
          code: "not_found",
          message: `未找到路由决策记录：${input.decisionId}`,
        });
      }
      const nowIso = DateTime.formatIso(yield* DateTime.now);
      let nextGoldTier: PivotModelTier;
      let nextOutcome: PivotRouterOutcome;
      let isMistake: boolean;

      if (input.feedback === "too_weak") {
        nextGoldTier = input.goldTier ?? stepTierUp(existing.predictedTier);
        nextOutcome = "under_routed";
        isMistake = true;
      } else if (input.feedback === "too_expensive") {
        nextGoldTier = input.goldTier ?? stepTierDown(existing.predictedTier);
        nextOutcome = "over_routed";
        isMistake = true;
      } else {
        nextGoldTier = input.goldTier ?? existing.predictedTier;
        nextOutcome = "pass";
        isMistake = false;
      }

      const updated = yield* store.updateDecision(existing.id, {
        inferredOutcome: nextOutcome,
        goldTier: nextGoldTier,
        labelSource: "user_feedback",
        isMistakeExemplar: isMistake,
        updatedAt: nowIso,
      });
      if (!updated) {
        return yield* new PivotRouterError({
          code: "not_found",
          message: `更新路由反馈失败：${input.decisionId}`,
        });
      }
      return updated;
    }),
    getEvalSummary,
    runShadowEval: Effect.fn("RouterEvalService.runShadowEval")(function* (input) {
      const config = yield* getClassifierConfig();
      const preference = input.utilityPreference ?? config.utilityPreference;
      const limit = Math.max(1, Math.min(200, input.limit ?? 100));
      const labeled = yield* store.listLabeledDecisions(limit);
      const samples = labeled.filter((d) => d.goldTier !== null);
      if (samples.length === 0) {
        return yield* new PivotRouterError({
          code: "insufficient_data",
          message: "尚无带标签的历史路由样本，请先在聊天或测试区产生决策并标注至少 1 条样本。",
        });
      }

      const candidateEngines: string[] = input.engines
        ? [...input.engines]
        : [
            "rule",
            ...(runtime.isModelDownloaded("qwen3-4b-instruct") ? ["local:qwen3-4b-instruct"] : []),
            ...(runtime.isModelDownloaded("qwen3-8b") ? ["local:qwen3-8b"] : []),
          ];
      if (!candidateEngines.includes("rule")) {
        candidateEngines.unshift("rule");
      }

      const perEngineSamples = new Map<
        string,
        Array<{
          readonly decisionId: string;
          readonly predictedTier: PivotModelTier;
          readonly goldTier: PivotModelTier;
          readonly latencyMs: number;
        }>
      >();
      const predictionsByDecision = new Map<string, Record<string, PivotModelTier>>();

      const [mistakeRecords, activeLora] = yield* Effect.all([
        config.enableMistakeBookFewShot ? store.listMistakeExemplars(40) : Effect.succeed([]),
        store.getActiveLoraVersion(),
      ]);

      for (const engineKey of candidateEngines) {
        const list: Array<{
          readonly decisionId: string;
          readonly predictedTier: PivotModelTier;
          readonly goldTier: PivotModelTier;
          readonly latencyMs: number;
        }> = [];
        const isLocal4b = engineKey === "local:qwen3-4b-instruct";
        const isLocal8b = engineKey === "local:qwen3-8b";
        const isOpenAiCompatible = engineKey === "openai_compatible";
        const overrideEngine =
          isLocal4b || isLocal8b
            ? ("local_managed" as const)
            : isOpenAiCompatible
              ? ("openai_compatible" as const)
              : ("rule" as const);
        const overridePreset = isLocal4b
          ? ("qwen3-4b-instruct" as const)
          : isLocal8b
            ? ("qwen3-8b" as const)
            : config.localModelPreset;
        const activeLoraForPreset =
          activeLora && activeLora.basePreset === overridePreset
            ? { versionId: activeLora.versionId, filePath: activeLora.filePath }
            : null;

        for (const rec of samples) {
          // Exclude the evaluated sample itself from mistake-book exemplars to prevent label leakage.
          const filteredExemplars = extractMistakeExemplarsFromDecisions(
            mistakeRecords.filter((m) => m.id !== rec.id),
          );
          const res = yield* classifyPromptWithLocalRouter({
            promptText: rec.promptSanitized,
            attachmentCount: rec.attachmentCount,
            turnIndex: rec.turnIndex,
            config,
            exemplars: filteredExemplars,
            runtime,
            activeLora: activeLoraForPreset,
            hostEnv,
            allowColdStart: true,
            overrideEngine,
            overridePreset,
          });
          list.push({
            decisionId: rec.id,
            predictedTier: res.tier,
            goldTier: rec.goldTier!,
            latencyMs: res.latencyMs,
          });
          const mapEntry = predictionsByDecision.get(rec.id) ?? {};
          mapEntry[engineKey] = res.tier;
          predictionsByDecision.set(rec.id, mapEntry);
        }
        perEngineSamples.set(engineKey, list);
      }

      const metricsByEngine = candidateEngines.map((engineKey) =>
        computeEngineMetrics(engineKey, perEngineSamples.get(engineKey) ?? [], preference),
      );

      const disagreements: PivotRouterDisagreementSample[] = [];
      for (const rec of samples) {
        const preds = predictionsByDecision.get(rec.id) ?? {};
        const distinct = new Set(Object.values(preds));
        if (distinct.size > 1 || Object.values(preds).some((p) => p !== rec.goldTier)) {
          disagreements.push({
            decisionId: rec.id,
            promptPreview: rec.promptSanitized.slice(0, 120),
            goldTier: rec.goldTier!,
            predictions: preds,
          });
          if (disagreements.length >= 10) break;
        }
      }

      const now = yield* DateTime.now;
      const nowIso = DateTime.formatIso(now);
      const run: PivotRouterShadowEvalRun = {
        runId: `seval-${DateTime.toEpochMillis(now).toString(36)}`,
        sampleCount: samples.length,
        utilityPreference: preference,
        engines: candidateEngines,
        metricsByEngine,
        disagreements,
        createdAt: nowIso,
      };
      yield* store.insertShadowEvalRun(run);
      return run;
    }),
    exportDataset,
    trainLora: Effect.fn("RouterEvalService.trainLora")(function* (input) {
      const config = yield* getClassifierConfig();
      const basePreset = input.basePreset ?? config.localModelPreset;
      const counts = yield* store.countSummary();

      if (!input.force && counts.labeled < 200) {
        return yield* new PivotRouterError({
          code: "insufficient_data",
          message: `当前已标注样本 ${String(counts.labeled)} 条，建议积累至 200 条再训练 LoRA（已启用 Stage 1 错题本实时生效）。`,
        });
      }

      if (!input.force && config.autoTrain.requireAcPower) {
        const envCheck = yield* Effect.promise(() =>
          isMacAcPowerAndIdle(platform, config.autoTrain.minIdleMinutes),
        );
        if (!envCheck.ok) {
          return yield* new PivotRouterError({
            code: "training_unavailable",
            message: envCheck.reason,
          });
        }
      }

      const mlxBin = resolveMlxLoraBinary(homeDir, hostEnv, platform);
      if (!mlxBin) {
        return yield* new PivotRouterError({
          code: "training_unavailable",
          message:
            "本机尚未安装 mlx_lm（Stage 1 错题本已自动生效）。如需开启本地 LoRA 微调，请运行：uv tool install mlx-lm 或 pip install mlx-lm",
        });
      }

      const exported = yield* exportDataset({ holdoutRatio: config.autoTrain.holdoutRatio });
      const now = yield* DateTime.now;
      const nowIso = DateTime.formatIso(now);
      const versionId = `lora-${basePreset}-${DateTime.toEpochMillis(now).toString(36)}`;
      const adapterDir = NodePath.join(exported.outputDir, "adapters");

      const hfModelId =
        basePreset === "qwen3-8b"
          ? "mlx-community/Qwen3-8B-4bit"
          : "mlx-community/Qwen3-4B-Instruct-2507-4bit";

      const trainOutcome = yield* Effect.tryPromise({
        try: async () => {
          await execFileAsync(
            "nice",
            [
              "-n",
              "15",
              mlxBin,
              "--model",
              hfModelId,
              "--train",
              "--data",
              exported.outputDir,
              "--iters",
              "200",
              "--batch-size",
              "2",
              "--adapter-path",
              adapterDir,
            ],
            {
              timeout: 15 * 60_000,
              maxBuffer: 16 * 1024 * 1024,
              env: { ...hostEnv },
            },
          );
          return adapterDir;
        },
        catch: (err) => (err instanceof Error ? err.message : String(err)),
      }).pipe(Effect.result);

      if (trainOutcome._tag === "Failure") {
        const failedVersion: PivotRouterLoraVersion = {
          versionId,
          basePreset,
          sampleCount: exported.trainCount,
          holdoutCount: exported.holdoutCount,
          status: "failed",
          holdoutUtility: 0,
          baselineUtility: 0,
          holdoutUnderRouteRate: 0,
          baselineUnderRouteRate: 0,
          active: false,
          filePath: null,
          notes: `训练失败：${trainOutcome.failure}`,
          createdAt: nowIso,
        };
        yield* store.insertLoraVersion(failedVersion);
        return failedVersion;
      }

      // Evaluate holdout baseline honestly; MLX outputs safetensors which cannot be passed directly to llama-server --lora without GGUF conversion.
      const labeled = yield* store.listLabeledDecisions(500);
      const holdoutSlice = labeled.slice(0, Math.min(exported.holdoutCount, labeled.length));
      const baselineMetrics = computeEngineMetrics(
        "baseline",
        holdoutSlice
          .filter((d) => d.goldTier !== null)
          .map((d) => ({
            predictedTier: d.predictedTier,
            goldTier: d.goldTier!,
            latencyMs: d.routerLatencyMs,
          })),
        config.utilityPreference,
      );

      const version: PivotRouterLoraVersion = {
        versionId,
        basePreset,
        sampleCount: exported.trainCount,
        holdoutCount: exported.holdoutCount,
        status: "rejected",
        holdoutUtility: baselineMetrics.utilityScore,
        baselineUtility: baselineMetrics.utilityScore,
        holdoutUnderRouteRate: baselineMetrics.underRouteRate,
        baselineUnderRouteRate: baselineMetrics.underRouteRate,
        active: false,
        filePath: trainOutcome.success,
        notes:
          "已完成 MLX safetensors 适配器训练；需转换为 GGUF LoRA 并通过真实 Holdout 评测后才可安全激活到 llama-server。",
        createdAt: nowIso,
      };
      yield* store.insertLoraVersion(version);
      return version;
    }),
    rollbackLora: Effect.fn("RouterEvalService.rollbackLora")(function* (input) {
      yield* store.setActiveLoraVersion(input.versionId);
      yield* runtime.stop();
      return yield* getEvalSummary({});
    }),
  });
});

export const RouterEvalServiceLive = Layer.effect(RouterEvalService, makeRouterEvalService);
