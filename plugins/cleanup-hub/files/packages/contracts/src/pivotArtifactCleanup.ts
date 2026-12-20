import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { PivotLocalRouterModelPreset } from "./pivotRouterEval.ts";

export const PivotArtifactLifecycle = Schema.Literals([
  "L0_ephemeral",
  "L1_daily",
  "L2_milestone",
  "L3_permanent",
]);
export type PivotArtifactLifecycle = typeof PivotArtifactLifecycle.Type;

export const PivotArtifactVerdict = Schema.Literals(["safe_delete", "must_keep", "needs_review"]);
export type PivotArtifactVerdict = typeof PivotArtifactVerdict.Type;

export const PivotCleanupTier = Schema.Literals([
  "tier1_junk",
  "tier2_stale_cache",
  "tier3_active_cache",
]);
export type PivotCleanupTier = typeof PivotCleanupTier.Type;

export const PivotExternalAgentKind = Schema.Literals(["codex", "antigravity", "pi"]);
export type PivotExternalAgentKind = typeof PivotExternalAgentKind.Type;

export const PivotArtifactSourceKind = Schema.Literals([
  "live_pivot",
  "external_session",
  "workspace_scan",
]);
export type PivotArtifactSourceKind = typeof PivotArtifactSourceKind.Type;

export const PivotCleanupModelMode = Schema.Literals([
  "custom_provider",
  "local_small",
  "hybrid_local_then_strong",
  "auto_strongest",
]);
export type PivotCleanupModelMode = typeof PivotCleanupModelMode.Type;

export const PivotCleanupConfig = Schema.Struct({
  enabled: Schema.Boolean,
  dryRunOnly: Schema.Boolean,
  tier1AutoScheduleHours: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 168 })),
  quarantineRetentionDays: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 90 })),
  tier2StaleProjectDays: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 365 })),
  modelMode: PivotCleanupModelMode,
  providerInstanceId: Schema.NullOr(TrimmedNonEmptyString),
  modelSlug: Schema.NullOr(TrimmedNonEmptyString),
  localModelPreset: PivotLocalRouterModelPreset,
  confidenceThreshold: Schema.Number.check(Schema.isBetween({ minimum: 0.5, maximum: 1 })),
  scanRoots: Schema.Array(TrimmedNonEmptyString),
  externalAgents: Schema.Array(PivotExternalAgentKind),
  updatedAt: IsoDateTime,
});
export type PivotCleanupConfig = typeof PivotCleanupConfig.Type;

export const PivotCleanupUpdateConfigInput = Schema.Struct({
  enabled: Schema.optional(Schema.Boolean),
  dryRunOnly: Schema.optional(Schema.Boolean),
  tier1AutoScheduleHours: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 168 })),
  ),
  quarantineRetentionDays: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 90 })),
  ),
  tier2StaleProjectDays: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 365 })),
  ),
  modelMode: Schema.optional(PivotCleanupModelMode),
  providerInstanceId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  modelSlug: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  localModelPreset: Schema.optional(PivotLocalRouterModelPreset),
  confidenceThreshold: Schema.optional(
    Schema.Number.check(Schema.isBetween({ minimum: 0.5, maximum: 1 })),
  ),
  scanRoots: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  externalAgents: Schema.optional(Schema.Array(PivotExternalAgentKind)),
});
export type PivotCleanupUpdateConfigInput = typeof PivotCleanupUpdateConfigInput.Type;

export const PivotArtifactSessionRef = Schema.Struct({
  agent: Schema.String,
  sessionId: Schema.String,
  title: Schema.String,
  summary: Schema.String,
  status: Schema.Literals(["active", "completed", "abandoned", "unknown"]),
  timestamp: Schema.NullOr(IsoDateTime),
});
export type PivotArtifactSessionRef = typeof PivotArtifactSessionRef.Type;

export const PivotTrackedArtifact = Schema.Struct({
  id: TrimmedNonEmptyString,
  pathKey: TrimmedNonEmptyString,
  filePath: TrimmedNonEmptyString,
  projectId: Schema.NullOr(TrimmedNonEmptyString),
  projectRoot: Schema.NullOr(Schema.String),
  sizeBytes: NonNegativeInt,
  inGit: Schema.Boolean,
  gitDirty: Schema.Boolean,
  sourceKind: PivotArtifactSourceKind,
  sourceAgent: Schema.String,
  threadId: Schema.NullOr(TrimmedNonEmptyString),
  externalSessionId: Schema.NullOr(TrimmedNonEmptyString),
  iterationId: Schema.NullOr(TrimmedNonEmptyString),
  sessionRef: Schema.NullOr(PivotArtifactSessionRef),
  lifecycle: PivotArtifactLifecycle,
  verdict: PivotArtifactVerdict,
  confidence: Schema.Number,
  reason: Schema.String,
  safetyBlockers: Schema.Array(Schema.String),
  triageModelUsed: Schema.NullOr(Schema.String),
  referenceCount: NonNegativeInt,
  pinned: Schema.Boolean,
  firstSeenAt: IsoDateTime,
  lastUsedAt: IsoDateTime,
  lastTriagedAt: Schema.NullOr(IsoDateTime),
  updatedAt: IsoDateTime,
});
export type PivotTrackedArtifact = typeof PivotTrackedArtifact.Type;

export const PivotRebuildableCacheKind = Schema.Literals([
  "node_modules",
  "python_venv",
  "build_output",
  "rust_target",
  "tool_cache",
  "python_cache",
]);
export type PivotRebuildableCacheKind = typeof PivotRebuildableCacheKind.Type;

export const PivotRebuildableCacheItem = Schema.Struct({
  id: TrimmedNonEmptyString,
  projectId: Schema.NullOr(TrimmedNonEmptyString),
  projectName: Schema.String,
  projectRoot: TrimmedNonEmptyString,
  cachePath: TrimmedNonEmptyString,
  relativePath: Schema.String,
  cacheKind: PivotRebuildableCacheKind,
  tier: Schema.Literals(["tier2_stale_cache", "tier3_active_cache"]),
  sizeBytes: NonNegativeInt,
  rebuildCommand: Schema.String,
  projectLastActiveAt: IsoDateTime,
  projectInactiveDays: NonNegativeInt,
  projectActive: Schema.Boolean,
});
export type PivotRebuildableCacheItem = typeof PivotRebuildableCacheItem.Type;

export const PivotQuarantineStatus = Schema.Literals(["quarantined", "restored", "purged"]);
export type PivotQuarantineStatus = typeof PivotQuarantineStatus.Type;

export const PivotQuarantineEntry = Schema.Struct({
  id: TrimmedNonEmptyString,
  originalPath: TrimmedNonEmptyString,
  quarantinePath: TrimmedNonEmptyString,
  sizeBytes: NonNegativeInt,
  reason: Schema.String,
  sourceAgent: Schema.String,
  status: PivotQuarantineStatus,
  quarantinedAt: IsoDateTime,
  expiresAt: IsoDateTime,
  resolvedAt: Schema.NullOr(IsoDateTime),
});
export type PivotQuarantineEntry = typeof PivotQuarantineEntry.Type;

export const PivotCleanupRunSummary = Schema.Struct({
  id: TrimmedNonEmptyString,
  trigger: Schema.Literals(["scheduled", "manual", "milestone", "scan"]),
  dryRun: Schema.Boolean,
  tier1ScannedCount: NonNegativeInt,
  tier1SafeDeleteCount: NonNegativeInt,
  tier1NeedsReviewCount: NonNegativeInt,
  tier1QuarantinedCount: NonNegativeInt,
  tier1BytesFreed: NonNegativeInt,
  tier2CacheCount: NonNegativeInt,
  tier2ReclaimableBytes: NonNegativeInt,
  tier3CacheCount: NonNegativeInt,
  tier3ReclaimableBytes: NonNegativeInt,
  modelUsed: Schema.NullOr(Schema.String),
  startedAt: IsoDateTime,
  finishedAt: IsoDateTime,
  error: Schema.NullOr(Schema.String),
});
export type PivotCleanupRunSummary = typeof PivotCleanupRunSummary.Type;

export const PivotCleanupDashboard = Schema.Struct({
  config: PivotCleanupConfig,
  tier1: Schema.Struct({
    safeDeleteCount: NonNegativeInt,
    safeDeleteBytes: NonNegativeInt,
    needsReviewCount: NonNegativeInt,
    needsReviewBytes: NonNegativeInt,
    mustKeepCount: NonNegativeInt,
    scratchDirBytes: NonNegativeInt,
    screenshotBytes: NonNegativeInt,
  }),
  tier2: Schema.Struct({
    cacheCount: NonNegativeInt,
    reclaimableBytes: NonNegativeInt,
    projectCount: NonNegativeInt,
  }),
  tier3: Schema.Struct({
    cacheCount: NonNegativeInt,
    reclaimableBytes: NonNegativeInt,
    projectCount: NonNegativeInt,
  }),
  quarantine: Schema.Struct({
    activeCount: NonNegativeInt,
    activeBytes: NonNegativeInt,
  }),
  externalSessionsIndexed: NonNegativeInt,
  availableProjectRoots: Schema.Array(
    Schema.Struct({
      projectId: Schema.NullOr(TrimmedNonEmptyString),
      name: Schema.String,
      workspaceRoot: TrimmedNonEmptyString,
    }),
  ),
  latestRun: Schema.NullOr(PivotCleanupRunSummary),
  recentRuns: Schema.Array(PivotCleanupRunSummary),
});
export type PivotCleanupDashboard = typeof PivotCleanupDashboard.Type;

export const PivotCleanupListArtifactsInput = Schema.Struct({
  verdict: Schema.optional(PivotArtifactVerdict),
  lifecycle: Schema.optional(PivotArtifactLifecycle),
  projectRoot: Schema.optional(TrimmedNonEmptyString),
  limit: Schema.optional(NonNegativeInt),
});
export type PivotCleanupListArtifactsInput = typeof PivotCleanupListArtifactsInput.Type;

export const PivotCleanupListCachesInput = Schema.Struct({
  tier: Schema.optional(Schema.Literals(["tier2_stale_cache", "tier3_active_cache"])),
  projectRoot: Schema.optional(TrimmedNonEmptyString),
});
export type PivotCleanupListCachesInput = typeof PivotCleanupListCachesInput.Type;

export const PivotCleanupScanInput = Schema.Struct({
  projectRoots: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  includeExternalSessions: Schema.optional(Schema.Boolean),
  includeCaches: Schema.optional(Schema.Boolean),
  runTriage: Schema.optional(Schema.Boolean),
  dryRun: Schema.optional(Schema.Boolean),
  preferredLanguage: Schema.optional(Schema.String),
});
export type PivotCleanupScanInput = typeof PivotCleanupScanInput.Type;

export const PivotCleanupActionItem = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("quarantine_artifact"),
    artifactId: TrimmedNonEmptyString,
  }),
  Schema.Struct({
    kind: Schema.Literal("delete_cache"),
    cachePath: TrimmedNonEmptyString,
    projectRoot: TrimmedNonEmptyString,
  }),
  Schema.Struct({
    kind: Schema.Literal("set_lifecycle"),
    artifactId: TrimmedNonEmptyString,
    lifecycle: PivotArtifactLifecycle,
  }),
  Schema.Struct({
    kind: Schema.Literal("set_pinned"),
    artifactId: TrimmedNonEmptyString,
    pinned: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("unlock_to_review"),
    artifactId: TrimmedNonEmptyString,
  }),
]);
export type PivotCleanupActionItem = typeof PivotCleanupActionItem.Type;

export const PivotCleanupApplyActionsInput = Schema.Struct({
  actions: Schema.Array(PivotCleanupActionItem),
});
export type PivotCleanupApplyActionsInput = typeof PivotCleanupApplyActionsInput.Type;

export const PivotCleanupApplyActionsResult = Schema.Struct({
  succeeded: NonNegativeInt,
  failed: NonNegativeInt,
  bytesFreed: NonNegativeInt,
  errors: Schema.Array(Schema.String),
});
export type PivotCleanupApplyActionsResult = typeof PivotCleanupApplyActionsResult.Type;

export const PivotCleanupRunTier1Input = Schema.Struct({
  dryRun: Schema.optional(Schema.Boolean),
});
export type PivotCleanupRunTier1Input = typeof PivotCleanupRunTier1Input.Type;

export const PivotCleanupQuarantineIdsInput = Schema.Struct({
  ids: Schema.Array(TrimmedNonEmptyString),
});
export type PivotCleanupQuarantineIdsInput = typeof PivotCleanupQuarantineIdsInput.Type;

export const PivotCleanupQuarantineMutationResult = Schema.Struct({
  processed: NonNegativeInt,
  failed: NonNegativeInt,
  bytesAffected: NonNegativeInt,
  errors: Schema.Array(Schema.String),
});
export type PivotCleanupQuarantineMutationResult = typeof PivotCleanupQuarantineMutationResult.Type;

export const PivotCleanupBenchmarkInput = Schema.Struct({
  limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 30 }))),
  strongProviderInstanceId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  strongModelSlug: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  localModelPreset: Schema.optional(PivotLocalRouterModelPreset),
});
export type PivotCleanupBenchmarkInput = typeof PivotCleanupBenchmarkInput.Type;

export const PivotCleanupBenchmarkDecision = Schema.Struct({
  verdict: PivotArtifactVerdict,
  lifecycle: PivotArtifactLifecycle,
  confidence: Schema.Number,
  reason: Schema.String,
  latencyMs: NonNegativeInt,
  error: Schema.NullOr(Schema.String),
});
export type PivotCleanupBenchmarkDecision = typeof PivotCleanupBenchmarkDecision.Type;

export const PivotCleanupBenchmarkRow = Schema.Struct({
  artifactId: TrimmedNonEmptyString,
  filePath: TrimmedNonEmptyString,
  sizeBytes: NonNegativeInt,
  localDecision: PivotCleanupBenchmarkDecision,
  strongDecision: PivotCleanupBenchmarkDecision,
  verdictMatch: Schema.Boolean,
  lifecycleMatch: Schema.Boolean,
});
export type PivotCleanupBenchmarkRow = typeof PivotCleanupBenchmarkRow.Type;

export const PivotCleanupBenchmarkResult = Schema.Struct({
  localModelLabel: Schema.String,
  strongModelLabel: Schema.String,
  sampleCount: NonNegativeInt,
  verdictAgreementRate: Schema.Number,
  lifecycleAgreementRate: Schema.Number,
  rows: Schema.Array(PivotCleanupBenchmarkRow),
  finishedAt: IsoDateTime,
});
export type PivotCleanupBenchmarkResult = typeof PivotCleanupBenchmarkResult.Type;

export const PivotCleanupAskProjectAgentInput = Schema.Struct({
  artifactIds: Schema.Array(TrimmedNonEmptyString),
  preferredLanguage: Schema.optional(Schema.String),
});
export type PivotCleanupAskProjectAgentInput = typeof PivotCleanupAskProjectAgentInput.Type;

export const PivotCleanupProjectAgentItemAdvice = Schema.Struct({
  artifactId: TrimmedNonEmptyString,
  filePath: TrimmedNonEmptyString,
  description: Schema.String,
  advice: Schema.String,
  verdict: PivotArtifactVerdict,
  lifecycle: PivotArtifactLifecycle,
  confidence: Schema.Number,
  codeReferences: Schema.Array(Schema.String),
});
export type PivotCleanupProjectAgentItemAdvice = typeof PivotCleanupProjectAgentItemAdvice.Type;

export const PivotCleanupAskProjectAgentResult = Schema.Struct({
  projectRoot: Schema.NullOr(Schema.String),
  agentUsed: Schema.String,
  groupSummary: Schema.String,
  items: Schema.Array(PivotCleanupProjectAgentItemAdvice),
  updatedCount: NonNegativeInt,
});
export type PivotCleanupAskProjectAgentResult = typeof PivotCleanupAskProjectAgentResult.Type;

export class PivotArtifactCleanupError extends Schema.TaggedError<PivotArtifactCleanupError>()(
  "PivotArtifactCleanupError",
  {
    message: Schema.String,
  },
) {}
