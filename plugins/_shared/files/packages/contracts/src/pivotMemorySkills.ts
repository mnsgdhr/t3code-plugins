import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const PivotSkillScope = Schema.Literals(["global", "project"]);
export type PivotSkillScope = typeof PivotSkillScope.Type;

export const PivotSkillSyncTarget = Schema.Literals(["claude", "codex", "antigravity"]);
export type PivotSkillSyncTarget = typeof PivotSkillSyncTarget.Type;

export const PivotManagedSkill = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  description: Schema.String,
  scope: PivotSkillScope,
  projectId: Schema.NullOr(TrimmedNonEmptyString),
  path: TrimmedNonEmptyString,
  directory: TrimmedNonEmptyString,
  body: Schema.String,
  enabled: Schema.Boolean,
  autoMatch: Schema.Boolean,
  tags: Schema.Array(Schema.String),
  syncedTargets: Schema.Array(PivotSkillSyncTarget),
  usageCount: NonNegativeInt,
  lastUsedAt: Schema.NullOr(IsoDateTime),
  updatedAt: IsoDateTime,
});
export type PivotManagedSkill = typeof PivotManagedSkill.Type;

export const PivotSkillListInput = Schema.Struct({
  projectId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  projectCwd: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
});
export type PivotSkillListInput = typeof PivotSkillListInput.Type;

export const PivotSkillSaveInput = Schema.Struct({
  id: Schema.optional(TrimmedNonEmptyString),
  name: TrimmedNonEmptyString,
  description: Schema.String,
  scope: PivotSkillScope,
  projectId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  projectCwd: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  body: Schema.String,
  enabled: Schema.optional(Schema.Boolean),
  autoMatch: Schema.optional(Schema.Boolean),
  tags: Schema.optional(Schema.Array(Schema.String)),
});
export type PivotSkillSaveInput = typeof PivotSkillSaveInput.Type;

export const PivotSkillDeleteInput = Schema.Struct({
  id: TrimmedNonEmptyString,
  scope: PivotSkillScope,
  projectCwd: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
});
export type PivotSkillDeleteInput = typeof PivotSkillDeleteInput.Type;

export const PivotSkillDeleteResult = Schema.Struct({
  deleted: Schema.Boolean,
  id: TrimmedNonEmptyString,
});
export type PivotSkillDeleteResult = typeof PivotSkillDeleteResult.Type;

export const PivotSkillToggleInput = Schema.Struct({
  id: TrimmedNonEmptyString,
  enabled: Schema.optional(Schema.Boolean),
  autoMatch: Schema.optional(Schema.Boolean),
});
export type PivotSkillToggleInput = typeof PivotSkillToggleInput.Type;

export const PivotSkillToggleResult = Schema.Struct({
  id: TrimmedNonEmptyString,
  enabled: Schema.Boolean,
  autoMatch: Schema.Boolean,
});
export type PivotSkillToggleResult = typeof PivotSkillToggleResult.Type;

export const PivotSkillImportInput = Schema.Struct({
  scope: PivotSkillScope,
  projectId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  projectCwd: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  locale: Schema.optional(Schema.String),
});
export type PivotSkillImportInput = typeof PivotSkillImportInput.Type;

export const PivotSkillImportResult = Schema.Struct({
  imported: Schema.Array(PivotManagedSkill),
  skippedCount: NonNegativeInt,
  sourcesScanned: Schema.Array(Schema.String),
  engineUsed: Schema.optional(Schema.String),
});
export type PivotSkillImportResult = typeof PivotSkillImportResult.Type;

export const PivotSkillEnrichInput = Schema.Struct({
  scope: Schema.optional(PivotSkillScope),
  projectId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  projectCwd: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  locale: Schema.optional(Schema.String),
  force: Schema.optional(Schema.Boolean),
});
export type PivotSkillEnrichInput = typeof PivotSkillEnrichInput.Type;

export const PivotSkillEnrichResult = Schema.Struct({
  enrichedCount: NonNegativeInt,
  skippedCount: NonNegativeInt,
  engineUsed: Schema.String,
  skills: Schema.Array(PivotManagedSkill),
});
export type PivotSkillEnrichResult = typeof PivotSkillEnrichResult.Type;

export const PivotSkillSyncSymlinksInput = Schema.Struct({
  id: TrimmedNonEmptyString,
  targets: Schema.Array(PivotSkillSyncTarget),
  projectCwd: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
});
export type PivotSkillSyncSymlinksInput = typeof PivotSkillSyncSymlinksInput.Type;

export const PivotMemoryScope = Schema.Literals(["global", "project"]);
export type PivotMemoryScope = typeof PivotMemoryScope.Type;

export const PivotMemoryTier = Schema.Literals(["L1_global", "L2_project", "L3_episodic"]);
export type PivotMemoryTier = typeof PivotMemoryTier.Type;

export const PivotMemoryCategory = Schema.Literals([
  "preference",
  "constraint",
  "decision",
  "pitfall",
  "fact",
]);
export type PivotMemoryCategory = typeof PivotMemoryCategory.Type;

export const PivotMemoryStatus = Schema.Literals(["active", "pending", "disabled"]);
export type PivotMemoryStatus = typeof PivotMemoryStatus.Type;

export const PivotMemorySourceAgent = Schema.Literals([
  "pivot",
  "codex",
  "claude",
  "antigravity",
  "project_file",
]);
export type PivotMemorySourceAgent = typeof PivotMemorySourceAgent.Type;

export const PivotMemoryItem = Schema.Struct({
  id: TrimmedNonEmptyString,
  scope: PivotMemoryScope,
  projectId: Schema.NullOr(TrimmedNonEmptyString),
  projectName: Schema.NullOr(Schema.String),
  tier: PivotMemoryTier,
  category: PivotMemoryCategory,
  title: TrimmedNonEmptyString,
  summary: Schema.String,
  content: Schema.String,
  tags: Schema.Array(Schema.String),
  status: PivotMemoryStatus,
  pinned: Schema.Boolean,
  confidence: Schema.Number,
  sourceAgent: PivotMemorySourceAgent,
  sourcePath: Schema.NullOr(Schema.String),
  archivePath: Schema.NullOr(Schema.String),
  sourceThreadId: Schema.NullOr(TrimmedNonEmptyString),
  sourceMessageId: Schema.NullOr(TrimmedNonEmptyString),
  distilledFromIds: Schema.Array(Schema.String),
  promotedSkillName: Schema.NullOr(Schema.String),
  hitCount: NonNegativeInt,
  lastUsedAt: Schema.NullOr(IsoDateTime),
  recordedAt: IsoDateTime,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type PivotMemoryItem = typeof PivotMemoryItem.Type;

export const PivotMemoryListInput = Schema.Struct({
  projectId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  scope: Schema.optional(PivotMemoryScope),
  status: Schema.optional(PivotMemoryStatus),
  query: Schema.optional(Schema.String),
  includeAllProjects: Schema.optional(Schema.Boolean),
});
export type PivotMemoryListInput = typeof PivotMemoryListInput.Type;

export const PivotMemorySaveInput = Schema.Struct({
  id: Schema.optional(TrimmedNonEmptyString),
  scope: PivotMemoryScope,
  projectId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  projectName: Schema.optional(Schema.NullOr(Schema.String)),
  tier: PivotMemoryTier,
  category: PivotMemoryCategory,
  title: TrimmedNonEmptyString,
  summary: Schema.optional(Schema.String),
  content: Schema.String,
  tags: Schema.optional(Schema.Array(Schema.String)),
  status: Schema.optional(PivotMemoryStatus),
  pinned: Schema.optional(Schema.Boolean),
  recordedAt: Schema.optional(IsoDateTime),
});
export type PivotMemorySaveInput = typeof PivotMemorySaveInput.Type;

export const PivotMemoryUpdateStatusInput = Schema.Struct({
  id: TrimmedNonEmptyString,
  status: Schema.optional(PivotMemoryStatus),
  pinned: Schema.optional(Schema.Boolean),
});
export type PivotMemoryUpdateStatusInput = typeof PivotMemoryUpdateStatusInput.Type;

export const PivotMemoryDeleteInput = Schema.Struct({
  id: TrimmedNonEmptyString,
});
export type PivotMemoryDeleteInput = typeof PivotMemoryDeleteInput.Type;

export const PivotMemoryDeleteResult = Schema.Struct({
  deleted: Schema.Boolean,
  id: TrimmedNonEmptyString,
});
export type PivotMemoryDeleteResult = typeof PivotMemoryDeleteResult.Type;

export const PivotMemoryExtractProjectInput = Schema.Struct({
  projectId: TrimmedNonEmptyString,
});
export type PivotMemoryExtractProjectInput = typeof PivotMemoryExtractProjectInput.Type;

export const PivotMemoryExtractProjectResult = Schema.Struct({
  addedCount: NonNegativeInt,
  updatedCount: NonNegativeInt,
  items: Schema.Array(PivotMemoryItem),
  engineUsed: Schema.String,
});
export type PivotMemoryExtractProjectResult = typeof PivotMemoryExtractProjectResult.Type;

export const PivotMemoryRuleFile = Schema.Struct({
  filename: Schema.String,
  path: Schema.String,
  exists: Schema.Boolean,
  content: Schema.String,
});
export type PivotMemoryRuleFile = typeof PivotMemoryRuleFile.Type;

export const PivotMemoryProjectRulesInput = Schema.Struct({
  projectId: TrimmedNonEmptyString,
  projectCwd: TrimmedNonEmptyString,
});
export type PivotMemoryProjectRulesInput = typeof PivotMemoryProjectRulesInput.Type;

export const PivotMemoryProjectRulesResult = Schema.Struct({
  files: Schema.Array(PivotMemoryRuleFile),
});
export type PivotMemoryProjectRulesResult = typeof PivotMemoryProjectRulesResult.Type;

export const PivotMemorySyncProjectRulesInput = Schema.Struct({
  projectId: TrimmedNonEmptyString,
  projectCwd: TrimmedNonEmptyString,
  direction: Schema.Literals(["import_from_agents_md", "export_to_agents_md"]),
});
export type PivotMemorySyncProjectRulesInput = typeof PivotMemorySyncProjectRulesInput.Type;

export const PivotMemorySyncProjectRulesResult = Schema.Struct({
  importedCount: NonNegativeInt,
  exportedPath: Schema.NullOr(Schema.String),
});
export type PivotMemorySyncProjectRulesResult = typeof PivotMemorySyncProjectRulesResult.Type;

export const PivotMemoryExternalSourceStat = Schema.Struct({
  agent: PivotMemorySourceAgent,
  label: Schema.String,
  path: Schema.String,
  fileCount: NonNegativeInt,
});
export type PivotMemoryExternalSourceStat = typeof PivotMemoryExternalSourceStat.Type;

export const PivotMemoryScanExternalInput = Schema.Struct({
  projectCwd: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
});
export type PivotMemoryScanExternalInput = typeof PivotMemoryScanExternalInput.Type;

export const PivotMemoryScanExternalResult = Schema.Struct({
  availableCount: NonNegativeInt,
  alreadyImportedCount: NonNegativeInt,
  sources: Schema.Array(PivotMemoryExternalSourceStat),
});
export type PivotMemoryScanExternalResult = typeof PivotMemoryScanExternalResult.Type;

export const PivotMemoryImportExternalInput = Schema.Struct({
  projectId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  projectCwd: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  locale: Schema.optional(Schema.String),
});
export type PivotMemoryImportExternalInput = typeof PivotMemoryImportExternalInput.Type;

export const PivotMemoryImportExternalResult = Schema.Struct({
  importedCount: NonNegativeInt,
  skippedCount: NonNegativeInt,
  sourcesScanned: Schema.Array(Schema.String),
  engineUsed: Schema.String,
  bySourceAgent: Schema.Array(
    Schema.Struct({
      agent: PivotMemorySourceAgent,
      count: NonNegativeInt,
    }),
  ),
});
export type PivotMemoryImportExternalResult = typeof PivotMemoryImportExternalResult.Type;

export const PivotMemoryDistillInput = Schema.Struct({
  projectId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  locale: Schema.optional(Schema.String),
  limit: Schema.optional(NonNegativeInt),
});
export type PivotMemoryDistillInput = typeof PivotMemoryDistillInput.Type;

export const PivotMemoryDistillResult = Schema.Struct({
  createdCount: NonNegativeInt,
  updatedCount: NonNegativeInt,
  analyzedCount: NonNegativeInt,
  engineUsed: Schema.String,
  items: Schema.Array(PivotMemoryItem),
});
export type PivotMemoryDistillResult = typeof PivotMemoryDistillResult.Type;

export const PivotMemoryPromoteToSkillInput = Schema.Struct({
  memoryId: TrimmedNonEmptyString,
  skillName: Schema.optional(TrimmedNonEmptyString),
  scope: Schema.optional(PivotSkillScope),
  projectId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  projectCwd: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  locale: Schema.optional(Schema.String),
});
export type PivotMemoryPromoteToSkillInput = typeof PivotMemoryPromoteToSkillInput.Type;

export const PivotMemoryPromoteToSkillResult = Schema.Struct({
  skill: PivotManagedSkill,
  memory: PivotMemoryItem,
  engineUsed: Schema.String,
});
export type PivotMemoryPromoteToSkillResult = typeof PivotMemoryPromoteToSkillResult.Type;

export const PivotMemoryRecallPreviewInput = Schema.Struct({
  query: TrimmedNonEmptyString,
  projectId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  projectCwd: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  includeAllProjects: Schema.optional(Schema.Boolean),
  locale: Schema.optional(Schema.String),
});
export type PivotMemoryRecallPreviewInput = typeof PivotMemoryRecallPreviewInput.Type;

export const PivotMemoryRecallHit = Schema.Struct({
  memory: PivotMemoryItem,
  injectionMode: Schema.Literals(["always_global", "always_project", "recalled_on_demand"]),
  matchReason: Schema.String,
  score: Schema.Number,
  estimatedTokens: NonNegativeInt,
});
export type PivotMemoryRecallHit = typeof PivotMemoryRecallHit.Type;

export const PivotMemoryDevlogRecallHit = Schema.Struct({
  projectId: Schema.String,
  projectName: Schema.String,
  entryTitle: Schema.String,
  summary: Schema.String,
  date: Schema.String,
});
export type PivotMemoryDevlogRecallHit = typeof PivotMemoryDevlogRecallHit.Type;

export const PivotMemoryMatchedSkillPreview = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  matchMode: Schema.Literals(["explicit", "auto_match"]),
});
export type PivotMemoryMatchedSkillPreview = typeof PivotMemoryMatchedSkillPreview.Type;

export const PivotMemoryRecallPreviewResult = Schema.Struct({
  query: Schema.String,
  recallSummary: Schema.String,
  engineUsed: Schema.String,
  totalEstimatedTokens: NonNegativeInt,
  tokenBudget: NonNegativeInt,
  hits: Schema.Array(PivotMemoryRecallHit),
  devlogHits: Schema.Array(PivotMemoryDevlogRecallHit),
  matchedSkills: Schema.Array(PivotMemoryMatchedSkillPreview),
  renderedInjectionPreview: Schema.String,
});
export type PivotMemoryRecallPreviewResult = typeof PivotMemoryRecallPreviewResult.Type;

export const PivotCuratorSelectionMode = Schema.Literals(["auto_strongest", "custom"]);
export type PivotCuratorSelectionMode = typeof PivotCuratorSelectionMode.Type;

export const PivotCuratorDecisionAction = Schema.Literals([
  "adopt",
  "merge",
  "promote_skill",
  "reject",
  "defer",
]);
export type PivotCuratorDecisionAction = typeof PivotCuratorDecisionAction.Type;

export const PivotCuratorTrigger = Schema.Literals(["manual", "auto_post_run", "auto_post_import"]);
export type PivotCuratorTrigger = typeof PivotCuratorTrigger.Type;

export const PivotCuratorConfig = Schema.Struct({
  autoCurateEnabled: Schema.Boolean,
  autoPromoteSkills: Schema.Boolean,
  selectionMode: PivotCuratorSelectionMode,
  providerInstanceId: Schema.NullOr(TrimmedNonEmptyString),
  modelSlug: Schema.NullOr(TrimmedNonEmptyString),
  resolvedAgentLabel: Schema.String,
  updatedAt: IsoDateTime,
});
export type PivotCuratorConfig = typeof PivotCuratorConfig.Type;

export const PivotCuratorUpdateConfigInput = Schema.Struct({
  autoCurateEnabled: Schema.optional(Schema.Boolean),
  autoPromoteSkills: Schema.optional(Schema.Boolean),
  selectionMode: Schema.optional(PivotCuratorSelectionMode),
  providerInstanceId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  modelSlug: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
});
export type PivotCuratorUpdateConfigInput = typeof PivotCuratorUpdateConfigInput.Type;

export const PivotCuratorDecisionRecord = Schema.Struct({
  action: PivotCuratorDecisionAction,
  title: Schema.String,
  category: PivotMemoryCategory,
  reason: Schema.String,
  confidence: Schema.Number,
  targetMemoryId: Schema.NullOr(Schema.String),
  skillName: Schema.NullOr(Schema.String),
  sourceMemoryIds: Schema.Array(Schema.String),
});
export type PivotCuratorDecisionRecord = typeof PivotCuratorDecisionRecord.Type;

export const PivotCuratorRun = Schema.Struct({
  runId: TrimmedNonEmptyString,
  trigger: PivotCuratorTrigger,
  agentLabel: Schema.String,
  analyzedCount: NonNegativeInt,
  adoptedCount: NonNegativeInt,
  mergedCount: NonNegativeInt,
  rejectedCount: NonNegativeInt,
  promotedSkillCount: NonNegativeInt,
  summary: Schema.String,
  decisions: Schema.Array(PivotCuratorDecisionRecord),
  createdAt: IsoDateTime,
});
export type PivotCuratorRun = typeof PivotCuratorRun.Type;

export const PivotCuratorGetStatusInput = Schema.Struct({
  limit: Schema.optional(NonNegativeInt),
});
export type PivotCuratorGetStatusInput = typeof PivotCuratorGetStatusInput.Type;

export const PivotCuratorStatus = Schema.Struct({
  config: PivotCuratorConfig,
  recentRuns: Schema.Array(PivotCuratorRun),
});
export type PivotCuratorStatus = typeof PivotCuratorStatus.Type;

export const PivotCuratorRunInput = Schema.Struct({
  projectId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  projectCwd: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  locale: Schema.optional(Schema.String),
  limit: Schema.optional(NonNegativeInt),
  trigger: Schema.optional(PivotCuratorTrigger),
});
export type PivotCuratorRunInput = typeof PivotCuratorRunInput.Type;

export const PivotCuratorRunResult = Schema.Struct({
  run: PivotCuratorRun,
  items: Schema.Array(PivotMemoryItem),
});
export type PivotCuratorRunResult = typeof PivotCuratorRunResult.Type;

export class PivotMemorySkillError extends Schema.TaggedError<PivotMemorySkillError>()(
  "PivotMemorySkillError",
  {
    message: Schema.String,
  },
) {}
