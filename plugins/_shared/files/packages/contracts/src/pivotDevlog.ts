import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const PivotDevlogEntryStatus = Schema.Literals(["in_progress", "completed"]);
export type PivotDevlogEntryStatus = typeof PivotDevlogEntryStatus.Type;

export const PivotDevlogIteration = Schema.Struct({
  id: TrimmedNonEmptyString,
  threadId: TrimmedNonEmptyString,
  threadTitle: Schema.String,
  messageId: Schema.NullOr(TrimmedNonEmptyString),
  userPrompt: Schema.String,
  rawUserPrompt: Schema.optional(Schema.String),
  changeSummary: Schema.String,
  createdAt: IsoDateTime,
});
export type PivotDevlogIteration = typeof PivotDevlogIteration.Type;

export const PivotDevlogSubRequirement = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  summary: Schema.String,
  iterationIds: Schema.Array(TrimmedNonEmptyString),
  createdAt: IsoDateTime,
  lastUpdatedAt: IsoDateTime,
});
export type PivotDevlogSubRequirement = typeof PivotDevlogSubRequirement.Type;

export const PivotDevlogFileChange = Schema.Struct({
  fileName: Schema.String,
  additions: NonNegativeInt,
  deletions: NonNegativeInt,
  threadId: TrimmedNonEmptyString,
  updatedAt: IsoDateTime,
});
export type PivotDevlogFileChange = typeof PivotDevlogFileChange.Type;

export const PivotDevlogPitfall = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  symptom: Schema.String,
  resolution: Schema.String,
  files: Schema.Array(Schema.String),
  recordedAt: IsoDateTime,
  source: Schema.Literals(["memory", "conversation"]),
  threadId: Schema.NullOr(TrimmedNonEmptyString),
});
export type PivotDevlogPitfall = typeof PivotDevlogPitfall.Type;

export const PivotDevlogDocsExport = Schema.Struct({
  rootDir: TrimmedNonEmptyString,
  indexPath: TrimmedNonEmptyString,
  filesWritten: Schema.Array(Schema.String),
  updatedAt: IsoDateTime,
});
export type PivotDevlogDocsExport = typeof PivotDevlogDocsExport.Type;

export const PivotDevlogEntry = Schema.Struct({
  id: TrimmedNonEmptyString,
  ordinal: NonNegativeInt,
  title: TrimmedNonEmptyString,
  summary: Schema.String,
  status: PivotDevlogEntryStatus,
  changes: Schema.Array(Schema.String),
  touchedFiles: Schema.optional(Schema.Array(Schema.String)),
  threadIds: Schema.Array(TrimmedNonEmptyString),
  iterations: Schema.Array(PivotDevlogIteration),
  subRequirements: Schema.optional(Schema.Array(PivotDevlogSubRequirement)),
  firstRequestedAt: IsoDateTime,
  lastUpdatedAt: IsoDateTime,
  userEdited: Schema.Boolean,
});
export type PivotDevlogEntry = typeof PivotDevlogEntry.Type;

export const PivotProjectDevlog = Schema.Struct({
  schemaVersion: Schema.optional(NonNegativeInt),
  projectId: TrimmedNonEmptyString,
  projectName: TrimmedNonEmptyString,
  workspaceRoot: Schema.optional(Schema.NullOr(Schema.String)),
  initialRequirement: Schema.String,
  initialRequirementTitle: Schema.optional(Schema.String),
  initialThreadId: Schema.NullOr(TrimmedNonEmptyString),
  projectStartedAt: Schema.NullOr(IsoDateTime),
  entries: Schema.Array(PivotDevlogEntry),
  fileChanges: Schema.optional(Schema.Array(PivotDevlogFileChange)),
  pitfalls: Schema.optional(Schema.Array(PivotDevlogPitfall)),
  docsExport: Schema.optional(Schema.NullOr(PivotDevlogDocsExport)),
  processedMessageIds: Schema.Array(Schema.String),
  totalThreadCount: NonNegativeInt,
  engineUsed: Schema.String,
  updatedAt: IsoDateTime,
});
export type PivotProjectDevlog = typeof PivotProjectDevlog.Type;

export const PivotDevlogGetInput = Schema.Struct({
  locale: Schema.optional(Schema.String),
  projectId: TrimmedNonEmptyString,
});
export type PivotDevlogGetInput = typeof PivotDevlogGetInput.Type;

export const PivotDevlogSyncInput = Schema.Struct({
  locale: Schema.optional(Schema.String),
  projectId: TrimmedNonEmptyString,
  forceRebuild: Schema.optional(Schema.Boolean),
});
export type PivotDevlogSyncInput = typeof PivotDevlogSyncInput.Type;

export const PivotDevlogUpdateEntryInput = Schema.Struct({
  locale: Schema.optional(Schema.String),
  projectId: TrimmedNonEmptyString,
  entryId: TrimmedNonEmptyString,
  title: Schema.optional(TrimmedNonEmptyString),
  summary: Schema.optional(Schema.String),
  status: Schema.optional(PivotDevlogEntryStatus),
});
export type PivotDevlogUpdateEntryInput = typeof PivotDevlogUpdateEntryInput.Type;

export const PivotDevlogMergeEntriesInput = Schema.Struct({
  locale: Schema.optional(Schema.String),
  projectId: TrimmedNonEmptyString,
  sourceEntryId: TrimmedNonEmptyString,
  targetEntryId: TrimmedNonEmptyString,
});
export type PivotDevlogMergeEntriesInput = typeof PivotDevlogMergeEntriesInput.Type;

export const PivotDevlogSplitIterationInput = Schema.Struct({
  locale: Schema.optional(Schema.String),
  projectId: TrimmedNonEmptyString,
  entryId: TrimmedNonEmptyString,
  iterationId: TrimmedNonEmptyString,
  newTitle: Schema.optional(TrimmedNonEmptyString),
});
export type PivotDevlogSplitIterationInput = typeof PivotDevlogSplitIterationInput.Type;

export class PivotDevlogError extends Schema.TaggedError<PivotDevlogError>()("PivotDevlogError", {
  message: Schema.String,
}) {}
