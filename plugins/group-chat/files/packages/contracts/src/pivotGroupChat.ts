import * as Schema from "effect/Schema";

import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { PivotAssistantAttachment, PivotAssistantAttachmentInput } from "./pivotAssistant.ts";

export const PivotGroupChatExecutionMode = Schema.Literals(["deep", "fast"]);
export type PivotGroupChatExecutionMode = typeof PivotGroupChatExecutionMode.Type;

export const PivotGroupChatRound1Mode = Schema.Literals(["blind", "sequential"]);
export type PivotGroupChatRound1Mode = typeof PivotGroupChatRound1Mode.Type;

export const PivotGroupChatStatus = Schema.Literals([
  "idle",
  "running",
  "paused",
  "synthesizing",
  "completed",
  "stopped",
  "error",
]);
export type PivotGroupChatStatus = typeof PivotGroupChatStatus.Type;

export const PivotGroupChatStopReason = Schema.Literals([
  "consensus",
  "stalled",
  "max_rounds",
  "user_stopped",
  "error",
]);
export type PivotGroupChatStopReason = typeof PivotGroupChatStopReason.Type;

export const PivotGroupChatMessageKind = Schema.Literals([
  "user",
  "agent_turn",
  "supervisor_verdict",
  "system",
  "final_report",
]);
export type PivotGroupChatMessageKind = typeof PivotGroupChatMessageKind.Type;

export const PivotGroupChatMemberInput = Schema.Struct({
  displayName: TrimmedNonEmptyString,
  rolePrompt: Schema.optional(Schema.NullOr(Schema.String)),
  modelSelection: ModelSelection,
});
export type PivotGroupChatMemberInput = typeof PivotGroupChatMemberInput.Type;

export const PivotGroupChatMember = Schema.Struct({
  id: TrimmedNonEmptyString,
  displayName: TrimmedNonEmptyString,
  rolePrompt: Schema.NullOr(Schema.String),
  modelSelection: ModelSelection,
  backingThreadId: Schema.NullOr(Schema.String),
  colorToken: Schema.String,
});
export type PivotGroupChatMember = typeof PivotGroupChatMember.Type;

export const PivotGroupChatSupervisorConfig = Schema.Struct({
  modelSelection: ModelSelection,
  maxRounds: Schema.Int,
  stagnantLimit: Schema.Int,
});
export type PivotGroupChatSupervisorConfig = typeof PivotGroupChatSupervisorConfig.Type;

export const PivotGroupChatUnresolvedIssue = Schema.Struct({
  topic: Schema.String,
  positions: Schema.Record(Schema.String, Schema.String),
});
export type PivotGroupChatUnresolvedIssue = typeof PivotGroupChatUnresolvedIssue.Type;

export const PivotGroupChatNoveltyAssessment = Schema.Struct({
  hasNewArguments: Schema.Boolean,
  hasNewEvidence: Schema.Boolean,
  hasPositionShift: Schema.Boolean,
  summary: Schema.String,
});
export type PivotGroupChatNoveltyAssessment = typeof PivotGroupChatNoveltyAssessment.Type;

export const PivotGroupChatSupervisorVerdict = Schema.Struct({
  decision: Schema.Literals(["consensus", "continue", "stop_stalled"]),
  reason: Schema.String,
  noveltyAssessment: PivotGroupChatNoveltyAssessment,
  consensusPoints: Schema.Array(Schema.String),
  unresolvedIssues: Schema.Array(PivotGroupChatUnresolvedIssue),
  nextRoundFocus: Schema.NullOr(Schema.String),
});
export type PivotGroupChatSupervisorVerdict = typeof PivotGroupChatSupervisorVerdict.Type;

export const PivotGroupChatLedger = Schema.Struct({
  round: Schema.Int,
  consensusPoints: Schema.Array(Schema.String),
  unresolvedIssues: Schema.Array(PivotGroupChatUnresolvedIssue),
  evidenceIndex: Schema.Array(Schema.String),
});
export type PivotGroupChatLedger = typeof PivotGroupChatLedger.Type;

export const PivotGroupChatMemberPosition = Schema.Struct({
  memberId: Schema.String,
  displayName: Schema.String,
  stance: Schema.String,
  keyEvidence: Schema.Array(Schema.String),
});
export type PivotGroupChatMemberPosition = typeof PivotGroupChatMemberPosition.Type;

export const PivotGroupChatAdoptedItemAttribution = Schema.Struct({
  item: Schema.String,
  firstProposerMemberIds: Schema.Array(Schema.String),
  stage: Schema.Literals(["initial", "followup"]),
  introducedRound: Schema.optional(Schema.Int),
  evidence: Schema.optional(Schema.String),
});
export type PivotGroupChatAdoptedItemAttribution = typeof PivotGroupChatAdoptedItemAttribution.Type;

export const PivotGroupChatMemberStats = Schema.Struct({
  memberId: Schema.String,
  displayName: Schema.String,
  providerInstanceId: Schema.String,
  model: Schema.String,
  firstProposalAdoptedCount: Schema.Int,
  followUpSuggestionsAdoptedCount: Schema.Int,
  proposalsRejectedCount: Schema.Int,
  heldPreviousPositionCount: Schema.Int,
  concededToOtherCount: Schema.Int,
  zeroAdoptedCount: Schema.Int,
  adoptedOriginCount: Schema.Int,
  totalFinalPlanItems: Schema.Int,
  adoptionRatePercent: Schema.Number,
});
export type PivotGroupChatMemberStats = typeof PivotGroupChatMemberStats.Type;

export const PivotGroupChatAggregateModelStats = Schema.Struct({
  providerInstanceId: Schema.String,
  model: Schema.String,
  displayLabel: Schema.String,
  chatCount: Schema.Int,
  firstProposalAdoptedCount: Schema.Int,
  followUpSuggestionsAdoptedCount: Schema.Int,
  proposalsRejectedCount: Schema.Int,
  heldPreviousPositionCount: Schema.Int,
  concededToOtherCount: Schema.Int,
  zeroAdoptedCount: Schema.Int,
  averageAdoptionRatePercent: Schema.Number,
});
export type PivotGroupChatAggregateModelStats = typeof PivotGroupChatAggregateModelStats.Type;

export const PivotGroupChatFinalReport = Schema.Struct({
  outcome: Schema.Literals(["consensus", "diverged"]),
  title: Schema.String,
  summary: Schema.String,
  consensusPoints: Schema.Array(Schema.String),
  unresolvedIssues: Schema.Array(PivotGroupChatUnresolvedIssue),
  memberPositions: Schema.Array(PivotGroupChatMemberPosition),
  humanDecisionQuestions: Schema.Array(Schema.String),
  recommendedPlanMarkdown: Schema.String,
  finalPlanItems: Schema.optional(Schema.Array(PivotGroupChatAdoptedItemAttribution)),
  memberStats: Schema.optional(Schema.Array(PivotGroupChatMemberStats)),
  transcriptMarkdown: Schema.optional(Schema.String),
  generatedAt: IsoDateTime,
});
export type PivotGroupChatFinalReport = typeof PivotGroupChatFinalReport.Type;

export const PivotGroupChatMessage = Schema.Struct({
  id: TrimmedNonEmptyString,
  chatId: TrimmedNonEmptyString,
  sequence: Schema.Int,
  round: Schema.Int,
  kind: PivotGroupChatMessageKind,
  memberId: Schema.NullOr(Schema.String),
  senderLabel: Schema.String,
  modelSelection: Schema.NullOr(ModelSelection),
  content: Schema.String,
  attachments: Schema.optional(Schema.Array(PivotAssistantAttachment)),
  verdict: Schema.optional(Schema.NullOr(PivotGroupChatSupervisorVerdict)),
  backingThreadId: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
});
export type PivotGroupChatMessage = typeof PivotGroupChatMessage.Type;

export const PivotGroupChatSummary = Schema.Struct({
  chatId: TrimmedNonEmptyString,
  title: Schema.String,
  projectId: Schema.NullOr(Schema.String),
  sourceThreadId: Schema.NullOr(Schema.String),
  topic: Schema.String,
  mode: PivotGroupChatExecutionMode,
  round1Mode: PivotGroupChatRound1Mode,
  status: PivotGroupChatStatus,
  stopReason: Schema.NullOr(PivotGroupChatStopReason),
  currentRound: Schema.Int,
  maxRounds: Schema.Int,
  stagnantRounds: Schema.Int,
  memberCount: Schema.Int,
  activeSpeakerMemberIds: Schema.Array(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type PivotGroupChatSummary = typeof PivotGroupChatSummary.Type;

export const PivotGroupChatDetail = Schema.Struct({
  chatId: TrimmedNonEmptyString,
  title: Schema.String,
  projectId: Schema.NullOr(Schema.String),
  sourceThreadId: Schema.NullOr(Schema.String),
  topic: Schema.String,
  contextSnapshot: Schema.NullOr(Schema.String),
  mode: PivotGroupChatExecutionMode,
  round1Mode: PivotGroupChatRound1Mode,
  status: PivotGroupChatStatus,
  stopReason: Schema.NullOr(PivotGroupChatStopReason),
  currentRound: Schema.Int,
  maxRounds: Schema.Int,
  stagnantRounds: Schema.Int,
  stagnantLimit: Schema.Int,
  members: Schema.Array(PivotGroupChatMember),
  supervisor: PivotGroupChatSupervisorConfig,
  ledger: Schema.NullOr(PivotGroupChatLedger),
  finalReport: Schema.NullOr(PivotGroupChatFinalReport),
  lastError: Schema.NullOr(Schema.String),
  activeSpeakerMemberIds: Schema.Array(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type PivotGroupChatDetail = typeof PivotGroupChatDetail.Type;

export const PivotGroupChatSnapshot = Schema.Struct({
  chat: PivotGroupChatDetail,
  messages: Schema.Array(PivotGroupChatMessage),
});
export type PivotGroupChatSnapshot = typeof PivotGroupChatSnapshot.Type;

export const PivotGroupChatListResult = Schema.Struct({
  chats: Schema.Array(PivotGroupChatSummary),
  backingThreadIds: Schema.Array(Schema.String),
  modelLeaderboard: Schema.optional(Schema.Array(PivotGroupChatAggregateModelStats)),
});
export type PivotGroupChatListResult = typeof PivotGroupChatListResult.Type;

export const PivotGroupChatListInput = Schema.Struct({});
export type PivotGroupChatListInput = typeof PivotGroupChatListInput.Type;

export const PivotGroupChatGetInput = Schema.Struct({
  chatId: TrimmedNonEmptyString,
});
export type PivotGroupChatGetInput = typeof PivotGroupChatGetInput.Type;

export const PivotGroupChatCreateInput = Schema.Struct({
  title: Schema.optional(Schema.String),
  projectId: Schema.optional(Schema.NullOr(Schema.String)),
  sourceThreadId: Schema.optional(Schema.NullOr(Schema.String)),
  topic: Schema.optional(Schema.String),
  contextSnapshot: Schema.optional(Schema.NullOr(Schema.String)),
  includeSourceContext: Schema.optional(Schema.Boolean),
  mode: PivotGroupChatExecutionMode,
  round1Mode: Schema.optional(PivotGroupChatRound1Mode),
  members: Schema.Array(PivotGroupChatMemberInput).pipe(
    Schema.check(Schema.isMinLength(2)),
    Schema.check(Schema.isMaxLength(8)),
  ),
  supervisor: Schema.Struct({
    modelSelection: ModelSelection,
    maxRounds: Schema.optional(Schema.Int),
    stagnantLimit: Schema.optional(Schema.Int),
  }),
  autoStart: Schema.optional(Schema.Boolean),
});
export type PivotGroupChatCreateInput = typeof PivotGroupChatCreateInput.Type;

export const PivotGroupChatActionInput = Schema.Struct({
  chatId: TrimmedNonEmptyString,
});
export type PivotGroupChatActionInput = typeof PivotGroupChatActionInput.Type;

export const PivotGroupChatInterjectInput = Schema.Struct({
  chatId: TrimmedNonEmptyString,
  text: Schema.optional(Schema.String),
  attachments: Schema.optional(Schema.Array(PivotAssistantAttachmentInput)),
  resumeDiscussion: Schema.optional(Schema.Boolean),
});
export type PivotGroupChatInterjectInput = typeof PivotGroupChatInterjectInput.Type;

export const PivotGroupChatRenameInput = Schema.Struct({
  chatId: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
});
export type PivotGroupChatRenameInput = typeof PivotGroupChatRenameInput.Type;

export const PivotGroupChatDeleteResult = Schema.Struct({
  deleted: Schema.Boolean,
  chatId: TrimmedNonEmptyString,
});
export type PivotGroupChatDeleteResult = typeof PivotGroupChatDeleteResult.Type;

export class PivotGroupChatError extends Schema.TaggedError<PivotGroupChatError>()(
  "PivotGroupChatError",
  {
    message: Schema.String,
    code: Schema.optional(Schema.Literals(["quota_exhausted", "timeout", "general"])),
    providerInstanceId: Schema.optional(Schema.String),
    model: Schema.optional(Schema.String),
    resetAt: Schema.optional(Schema.NullOr(Schema.String)),
  },
) {}
