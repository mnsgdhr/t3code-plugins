import type {
  PivotReasoningEffort,
  ProviderOptionSelection,
  ServerProviderModel,
} from "@t3tools/contracts";
import {
  EFFORT_FALLBACK_ORDER,
  buildRecommendedRoutingPolicy,
  findReasoningDescriptor,
  isProviderReadyForRouting,
  pickBestModelForTier,
  pickRecommendedEffortForModel,
} from "@t3tools/shared/pivotRouting";

export {
  buildRecommendedRoutingPolicy,
  isProviderReadyForRouting,
  pickBestModelForTier,
  pickRecommendedEffortForModel,
};

/**
 * Maps a Pivot reasoning effort onto a model's native T3 option descriptor.
 * Exact native IDs (e.g. `ultra`, `max`, `xhigh`, `low`, `off`) pass through verbatim;
 * cross-model fallbacks degrade gracefully to the closest supported option on that model.
 */
export function resolveProviderReasoningOption(
  model: ServerProviderModel | undefined,
  effort: PivotReasoningEffort | null | undefined,
): ProviderOptionSelection | null {
  if (!effort) return null;
  const descriptor = findReasoningDescriptor(model);
  if (!descriptor || descriptor.options.length === 0) {
    return null;
  }
  const choicesByLower = new Map(
    descriptor.options.map((choice) => [choice.id.toLowerCase(), choice.id]),
  );
  const normalized = effort.trim().toLowerCase();
  const direct = choicesByLower.get(normalized);
  if (direct) {
    return { id: descriptor.id, value: direct };
  }
  const fallbackOrder = EFFORT_FALLBACK_ORDER[normalized] ?? [];
  for (const candidate of fallbackOrder) {
    const matched = choicesByLower.get(candidate);
    if (matched) {
      return { id: descriptor.id, value: matched };
    }
  }
  const fallback = descriptor.options.find((opt) => opt.isDefault)?.id ?? descriptor.options[0]?.id;
  return fallback ? { id: descriptor.id, value: fallback } : null;
}
