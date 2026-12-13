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
  off: msg("关闭思考"),
  none: msg("不思考"),
  minimal: msg("极简思考"),
  low: msg("轻度思考"),
  medium: msg("标准思考"),
  high: msg("深度思考"),
  xhigh: msg("极限推理"),
  max: msg("Max"),
  ultra: msg("Ultra"),
};

const REASONING_EFFORT_SHORT_LABEL: Readonly<Record<string, string>> = {
  off: msg("关闭"),
  none: msg("无"),
  minimal: msg("极简"),
  low: msg("轻度"),
  medium: msg("标准"),
  high: msg("深度"),
  xhigh: msg("极限"),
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
  hard: msg("强推理档"),
  fast: msg("高速批量档"),
  cheap: msg("经济轻量档"),
  standard: msg("均衡主力档"),
} as const;

export const TIER_SHORT_LABEL = {
  hard: msg("强推理"),
  fast: msg("高速"),
  cheap: msg("经济"),
  standard: msg("均衡"),
} as const;

export const TIER_HINT = {
  hard: msg("困难/架构/跨分支契约/主 Agent 全局评估/返工兜底"),
  fast: msg("工作量大但不复杂：批量改造、报表、多步骤执行"),
  cheap: msg("简单轻量：单点小改、文案微调、状态问答"),
  standard: msg("常规中等复杂度开发任务（默认主力）"),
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
