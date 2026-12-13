import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

export const PivotModelTier = Schema.Literals(["hard", "fast", "cheap", "standard"]);
export type PivotModelTier = typeof PivotModelTier.Type;

export const PivotReasoningEffort = TrimmedNonEmptyString;
export type PivotReasoningEffort = typeof PivotReasoningEffort.Type;

export const PivotModelRouteTarget = Schema.Struct({
  providerInstanceId: TrimmedNonEmptyString,
  model: Schema.NullOr(Schema.String),
  reasoningEffort: Schema.optional(Schema.NullOr(PivotReasoningEffort)),
});
export type PivotModelRouteTarget = typeof PivotModelRouteTarget.Type;

export const PivotTierSlotConfig = Schema.Struct({
  primary: Schema.NullOr(PivotModelRouteTarget),
  auxiliary: Schema.NullOr(PivotModelRouteTarget),
});
export type PivotTierSlotConfig = typeof PivotTierSlotConfig.Type;

export const PivotModelRoutingPolicy = Schema.Struct({
  enabled: Schema.Boolean,
  autoEscalateOnRework: Schema.Boolean,
  preferAuxiliaryCooperation: Schema.Boolean,
  tiers: Schema.Struct({
    hard: PivotTierSlotConfig,
    fast: PivotTierSlotConfig,
    cheap: PivotTierSlotConfig,
    standard: PivotTierSlotConfig,
  }),
});
export type PivotModelRoutingPolicy = typeof PivotModelRoutingPolicy.Type;
