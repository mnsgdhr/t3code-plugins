import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { PivotModelTier, PivotReasoningEffort } from "./pivotRouting.ts";

export const PivotRouterClassifierEngine = Schema.Literals([
  "rule",
  "local_managed",
  "openai_compatible",
]);
export type PivotRouterClassifierEngine = typeof PivotRouterClassifierEngine.Type;

export const PivotLocalRouterModelPreset = Schema.Literals(["qwen3-4b-instruct", "qwen3-8b"]);
export type PivotLocalRouterModelPreset = typeof PivotLocalRouterModelPreset.Type;

export const PivotRouterUtilityPreference = Schema.Literals([
  "cost_first",
  "balanced",
  "quality_first",
]);
export type PivotRouterUtilityPreference = typeof PivotRouterUtilityPreference.Type;

export const PivotRouterAutoTrainConfig = Schema.Struct({
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  minNewSamples: NonNegativeInt.pipe(Schema.withDecodingDefault(Effect.succeed(100))),
  requireAcPower: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  minIdleMinutes: NonNegativeInt.pipe(Schema.withDecodingDefault(Effect.succeed(10))),
  holdoutRatio: Schema.Number.pipe(Schema.withDecodingDefault(Effect.succeed(0.2))),
});
export type PivotRouterAutoTrainConfig = typeof PivotRouterAutoTrainConfig.Type;

export const PivotRouterClassifierConfig = Schema.Struct({
  engine: PivotRouterClassifierEngine.pipe(
    Schema.withDecodingDefault(Effect.succeed("local_managed" as const)),
  ),
  localModelPreset: PivotLocalRouterModelPreset.pipe(
    Schema.withDecodingDefault(Effect.succeed("qwen3-4b-instruct" as const)),
  ),
  customEndpointUrl: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  customModelId: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  customApiKeyEnv: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  timeoutMs: NonNegativeInt.pipe(Schema.withDecodingDefault(Effect.succeed(800))),
  minConfidence: Schema.Number.pipe(Schema.withDecodingDefault(Effect.succeed(0.7))),
  idleUnloadMinutes: NonNegativeInt.pipe(Schema.withDecodingDefault(Effect.succeed(10))),
  enableMistakeBookFewShot: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  utilityPreference: PivotRouterUtilityPreference.pipe(
    Schema.withDecodingDefault(Effect.succeed("balanced" as const)),
  ),
  autoTrain: PivotRouterAutoTrainConfig.pipe(
    Schema.withDecodingDefault(
      Effect.succeed({
        enabled: false,
        minNewSamples: 100,
        requireAcPower: true,
        minIdleMinutes: 10,
        holdoutRatio: 0.2,
      }),
    ),
  ),
});
export type PivotRouterClassifierConfig = typeof PivotRouterClassifierConfig.Type;

export const DEFAULT_PIVOT_ROUTER_CLASSIFIER_CONFIG: PivotRouterClassifierConfig =
  Schema.decodeSync(PivotRouterClassifierConfig)({});

export const PivotRouterRuntimeState = Schema.Literals([
  "stopped",
  "starting",
  "ready",
  "downloading",
  "error",
]);
export type PivotRouterRuntimeState = typeof PivotRouterRuntimeState.Type;

export const PivotRouterModelFileInfo = Schema.Struct({
  preset: PivotLocalRouterModelPreset,
  displayName: Schema.String,
  filename: Schema.String,
  approxSizeLabel: Schema.String,
  sizeBytes: NonNegativeInt,
  downloaded: Schema.Boolean,
  downloading: Schema.Boolean,
  downloadProgress: Schema.Number,
  localPath: Schema.String,
  error: Schema.NullOr(Schema.String),
});
export type PivotRouterModelFileInfo = typeof PivotRouterModelFileInfo.Type;

export const PivotRouterRuntimeStatus = Schema.Struct({
  llamaServerPath: Schema.NullOr(Schema.String),
  llamaServerAvailable: Schema.Boolean,
  state: PivotRouterRuntimeState,
  activePreset: Schema.NullOr(PivotLocalRouterModelPreset),
  port: Schema.NullOr(NonNegativeInt),
  activeLoraVersion: Schema.NullOr(Schema.String),
  mlxAvailable: Schema.Boolean,
  lastUsedAt: Schema.NullOr(IsoDateTime),
  lastError: Schema.NullOr(Schema.String),
  models: Schema.Array(PivotRouterModelFileInfo),
});
export type PivotRouterRuntimeStatus = typeof PivotRouterRuntimeStatus.Type;

export const PivotRouterOutcome = Schema.Literals([
  "pass",
  "under_routed",
  "over_routed",
  "unknown",
]);
export type PivotRouterOutcome = typeof PivotRouterOutcome.Type;

export const PivotRouterLabelSource = Schema.Literals([
  "implicit",
  "user_feedback",
  "judge_8b",
  "manual_selection",
]);
export type PivotRouterLabelSource = typeof PivotRouterLabelSource.Type;

export const PivotRouterDecisionRecord = Schema.Struct({
  id: TrimmedNonEmptyString,
  threadId: Schema.NullOr(Schema.String),
  turnId: Schema.NullOr(Schema.String),
  projectId: Schema.NullOr(Schema.String),
  nodeId: Schema.NullOr(Schema.String),
  source: Schema.Literals(["chat", "war_room", "test", "assistant"]),
  promptSanitized: Schema.String,
  promptChars: NonNegativeInt,
  attachmentCount: NonNegativeInt,
  hasCodeBlock: Schema.Boolean,
  turnIndex: NonNegativeInt,
  routerEngine: Schema.String,
  routerModel: Schema.NullOr(Schema.String),
  loraVersion: Schema.NullOr(Schema.String),
  predictedTier: PivotModelTier,
  predictedEffort: Schema.NullOr(PivotReasoningEffort),
  confidence: Schema.NullOr(Schema.Number),
  routerLatencyMs: NonNegativeInt,
  fallbackUsed: Schema.Boolean,
  reason: Schema.String,
  resolvedProviderId: Schema.NullOr(Schema.String),
  resolvedModel: Schema.NullOr(Schema.String),
  inputTokens: NonNegativeInt,
  outputTokens: NonNegativeInt,
  reasoningTokens: NonNegativeInt,
  estimatedCostUsd: Schema.Number,
  relativeCostWeight: Schema.Number,
  turnDurationMs: NonNegativeInt,
  toolErrorCount: NonNegativeInt,
  interrupted: Schema.Boolean,
  reworkTriggered: Schema.Boolean,
  manualOverrideTo: Schema.NullOr(Schema.String),
  inferredOutcome: PivotRouterOutcome,
  goldTier: Schema.NullOr(PivotModelTier),
  labelSource: Schema.NullOr(PivotRouterLabelSource),
  isMistakeExemplar: Schema.Boolean,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type PivotRouterDecisionRecord = typeof PivotRouterDecisionRecord.Type;

export const PivotRouterEngineMetrics = Schema.Struct({
  engine: Schema.String,
  sampleCount: NonNegativeInt,
  exactMatchRate: Schema.Number,
  estimatedFirstPassRate: Schema.Number,
  costSavingsRate: Schema.Number,
  underRouteRate: Schema.Number,
  overRouteRate: Schema.Number,
  avgLatencyMs: Schema.Number,
  avgDecisionScore: Schema.Number,
  utilityScore: Schema.Number,
});
export type PivotRouterEngineMetrics = typeof PivotRouterEngineMetrics.Type;

export const PivotRouterDisagreementSample = Schema.Struct({
  decisionId: TrimmedNonEmptyString,
  promptPreview: Schema.String,
  goldTier: PivotModelTier,
  predictions: Schema.Record(Schema.String, PivotModelTier),
});
export type PivotRouterDisagreementSample = typeof PivotRouterDisagreementSample.Type;

export const PivotRouterShadowEvalRun = Schema.Struct({
  runId: TrimmedNonEmptyString,
  sampleCount: NonNegativeInt,
  utilityPreference: PivotRouterUtilityPreference,
  engines: Schema.Array(Schema.String),
  metricsByEngine: Schema.Array(PivotRouterEngineMetrics),
  disagreements: Schema.Array(PivotRouterDisagreementSample),
  createdAt: IsoDateTime,
});
export type PivotRouterShadowEvalRun = typeof PivotRouterShadowEvalRun.Type;

export const PivotRouterLoraVersion = Schema.Struct({
  versionId: TrimmedNonEmptyString,
  basePreset: PivotLocalRouterModelPreset,
  sampleCount: NonNegativeInt,
  holdoutCount: NonNegativeInt,
  status: Schema.Literals(["active", "archived", "rejected", "training", "failed"]),
  holdoutUtility: Schema.Number,
  baselineUtility: Schema.Number,
  holdoutUnderRouteRate: Schema.Number,
  baselineUnderRouteRate: Schema.Number,
  active: Schema.Boolean,
  filePath: Schema.NullOr(Schema.String),
  notes: Schema.String,
  createdAt: IsoDateTime,
});
export type PivotRouterLoraVersion = typeof PivotRouterLoraVersion.Type;

export const PivotRouterEvalSummary = Schema.Struct({
  totalDecisions: NonNegativeInt,
  labeledDecisions: NonNegativeInt,
  mistakeExemplarCount: NonNegativeInt,
  utilityPreference: PivotRouterUtilityPreference,
  metrics: PivotRouterEngineMetrics,
  tierDistribution: Schema.Record(Schema.String, NonNegativeInt),
  recentDecisions: Schema.Array(PivotRouterDecisionRecord),
  latestShadowRun: Schema.NullOr(PivotRouterShadowEvalRun),
  loraVersions: Schema.Array(PivotRouterLoraVersion),
  activeLoraVersion: Schema.NullOr(Schema.String),
  mlxAvailable: Schema.Boolean,
  nextLoraThreshold: NonNegativeInt,
});
export type PivotRouterEvalSummary = typeof PivotRouterEvalSummary.Type;

export const PivotRouterStatusInput = Schema.Struct({});
export type PivotRouterStatusInput = typeof PivotRouterStatusInput.Type;

export const PivotRouterModelActionInput = Schema.Struct({
  preset: PivotLocalRouterModelPreset,
});
export type PivotRouterModelActionInput = typeof PivotRouterModelActionInput.Type;

export const PivotRouterEvalSummaryInput = Schema.Struct({
  limit: Schema.optional(NonNegativeInt),
  utilityPreference: Schema.optional(PivotRouterUtilityPreference),
});
export type PivotRouterEvalSummaryInput = typeof PivotRouterEvalSummaryInput.Type;

export const PivotRouterLatestForThreadInput = Schema.Struct({
  threadId: TrimmedNonEmptyString,
});
export type PivotRouterLatestForThreadInput = typeof PivotRouterLatestForThreadInput.Type;

export const PivotRouterFeedbackInput = Schema.Struct({
  decisionId: TrimmedNonEmptyString,
  feedback: Schema.Literals(["too_weak", "too_expensive", "just_right"]),
  goldTier: Schema.optional(PivotModelTier),
});
export type PivotRouterFeedbackInput = typeof PivotRouterFeedbackInput.Type;

export const PivotRouterShadowEvalInput = Schema.Struct({
  limit: Schema.optional(NonNegativeInt),
  engines: Schema.optional(Schema.Array(Schema.String)),
  utilityPreference: Schema.optional(PivotRouterUtilityPreference),
});
export type PivotRouterShadowEvalInput = typeof PivotRouterShadowEvalInput.Type;

export const PivotRouterExportDatasetInput = Schema.Struct({
  holdoutRatio: Schema.optional(Schema.Number),
});
export type PivotRouterExportDatasetInput = typeof PivotRouterExportDatasetInput.Type;

export const PivotRouterExportDatasetResult = Schema.Struct({
  outputDir: Schema.String,
  trainPath: Schema.String,
  holdoutPath: Schema.String,
  trainCount: NonNegativeInt,
  holdoutCount: NonNegativeInt,
});
export type PivotRouterExportDatasetResult = typeof PivotRouterExportDatasetResult.Type;

export const PivotRouterTrainLoraInput = Schema.Struct({
  basePreset: Schema.optional(PivotLocalRouterModelPreset),
  force: Schema.optional(Schema.Boolean),
});
export type PivotRouterTrainLoraInput = typeof PivotRouterTrainLoraInput.Type;

export const PivotRouterRollbackLoraInput = Schema.Struct({
  versionId: Schema.NullOr(TrimmedNonEmptyString),
});
export type PivotRouterRollbackLoraInput = typeof PivotRouterRollbackLoraInput.Type;

export const PivotRouterTestClassifyInput = Schema.Struct({
  promptText: TrimmedNonEmptyString,
  engine: Schema.optional(PivotRouterClassifierEngine),
  localModelPreset: Schema.optional(PivotLocalRouterModelPreset),
  recordDecision: Schema.optional(Schema.Boolean),
});
export type PivotRouterTestClassifyInput = typeof PivotRouterTestClassifyInput.Type;

export const PivotRouterTestClassifyResult = Schema.Struct({
  decisionId: Schema.NullOr(Schema.String),
  tier: PivotModelTier,
  confidence: Schema.NullOr(Schema.Number),
  latencyMs: NonNegativeInt,
  engineUsed: Schema.String,
  modelUsed: Schema.NullOr(Schema.String),
  fallbackUsed: Schema.Boolean,
  reason: Schema.String,
  rawToken: Schema.NullOr(Schema.String),
});
export type PivotRouterTestClassifyResult = typeof PivotRouterTestClassifyResult.Type;

export class PivotRouterError extends Schema.TaggedError<PivotRouterError>()("PivotRouterError", {
  code: Schema.Literals([
    "not_found",
    "runtime_unavailable",
    "download_failed",
    "training_unavailable",
    "insufficient_data",
    "invalid_request",
    "internal_error",
  ]),
  message: Schema.String,
}) {}
