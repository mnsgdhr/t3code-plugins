import type {
  PivotModelTier,
  SelectProviderOptionDescriptor,
  ServerProvider,
  ServerProviderModel,
} from "@t3tools/contracts";
import {
  PIVOT_MODEL_TIERS,
  PIVOT_REASONING_EFFORTS,
  buildRecommendedRoutingPolicy,
  findReasoningDescriptor,
  pickBestModelForTier,
  reconcileEffortForModel,
  resolveModelEntry,
} from "@t3tools/shared/pivotRouting";
import { msg } from "gt-react";

export {
  PIVOT_MODEL_TIERS,
  PIVOT_REASONING_EFFORTS,
  buildRecommendedRoutingPolicy as buildClientRecommendedRoutingPolicy,
  pickBestModelForTier as pickClientBestModelForTier,
  reconcileEffortForModel as reconcileClientEffortForModel,
  resolveModelEntry as resolveClientModelEntry,
};

const REASONING_EFFORT_LABEL: Readonly<Record<string, string>> = {
  off: msg("Disable reasoning"),
  none: msg("No reasoning"),
  minimal: msg("Minimal reasoning"),
  low: msg("Low reasoning"),
  medium: msg("Standard reasoning"),
  high: msg("High reasoning"),
  xhigh: msg("Extra high reasoning"),
  max: msg("Max"),
  ultra: msg("Ultra"),
};

const REASONING_EFFORT_SHORT_LABEL: Readonly<Record<string, string>> = {
  off: msg("Close"),
  none: msg("None"),
  minimal: msg("Minimal"),
  low: msg("Low"),
  medium: msg("Standard"),
  high: msg("High"),
  xhigh: msg("Extra high"),
  max: msg("Max"),
  ultra: msg("Ultra"),
};

export type ClientModelReasoningInfo =
  | {
      readonly kind: "native";
      readonly descriptor: SelectProviderOptionDescriptor;
      readonly options: SelectProviderOptionDescriptor["options"];
    }
  | { readonly kind: "unsupported" }
  | { readonly kind: "unknown" };

export function getClientModelReasoningInfo(
  provider: ServerProvider | null | undefined,
  modelSlug: string | null | undefined,
): ClientModelReasoningInfo {
  const model = resolveModelEntry(provider, modelSlug);
  if (!model) return { kind: "unknown" };
  const descriptor = findReasoningDescriptor(model);
  if (descriptor && descriptor.options.length > 0) {
    return { kind: "native", descriptor, options: descriptor.options };
  }
  if (model.capabilities !== null && model.capabilities !== undefined) {
    return { kind: "unsupported" };
  }
  return { kind: "unknown" };
}

export function formatClientReasoningEffort(
  effort: string | null | undefined,
  translate: (message: string) => string,
  options?: { readonly short?: boolean; readonly model?: ServerProviderModel | null },
): string {
  if (!effort) return "";
  const descriptor = findReasoningDescriptor(options?.model);
  if (descriptor) {
    const native = descriptor.options.find(
      (opt) => opt.id.toLowerCase() === effort.trim().toLowerCase(),
    );
    if (native) return native.label;
  }
  const table = options?.short ? REASONING_EFFORT_SHORT_LABEL : REASONING_EFFORT_LABEL;
  const known = table[effort.trim().toLowerCase()];
  return known ? translate(known) : effort;
}

export const TIER_LABEL = {
  hard: msg("Deep reasoning"),
  fast: msg("Fast batch"),
  cheap: msg("Economy"),
  standard: msg("Balanced"),
} as const;

export const TIER_SHORT_LABEL = {
  hard: msg("Deep"),
  fast: msg("Fast"),
  cheap: msg("Budget"),
  standard: msg("Balanced"),
} as const;

export const TIER_HINT = {
  hard: msg("Architecture, cross-branch changes and difficult revisions"),
  fast: msg("Large batches, reports and multi-step tasks"),
  cheap: msg("Small edits, copy changes and status questions"),
  standard: msg("Everyday development tasks"),
} as const;

export function tierBadgeClass(tier: PivotModelTier): string {
  switch (tier) {
    case "hard":
      return "border-pivot-revision/35 bg-pivot-revision/12 text-pivot-revision";
    case "fast":
      return "border-info/35 bg-info/12 text-info-foreground";
    case "cheap":
      return "border-success/35 bg-success/12 text-success";
    case "standard":
      return "border-border bg-muted/70 text-foreground/85";
  }
}
