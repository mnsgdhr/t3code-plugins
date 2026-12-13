import {
  SMART_ROUTER_DRIVER_KIND,
  type PivotModelRouteTarget,
  type PivotModelRoutingPolicy,
  type PivotModelTier,
  type PivotReasoningEffort,
  type PivotTierSlotConfig,
  type SelectProviderOptionDescriptor,
  type ServerProvider,
  type ServerProviderModel,
} from "@t3tools/contracts";

export const PIVOT_MODEL_TIERS: ReadonlyArray<PivotModelTier> = [
  "hard",
  "fast",
  "cheap",
  "standard",
];

export const PIVOT_REASONING_EFFORTS: ReadonlyArray<PivotReasoningEffort> = [
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
];

const REASONING_DESCRIPTOR_IDS = new Set([
  "reasoningEffort",
  "reasoning_effort",
  "effort",
  "thinkingLevel",
  "thinking_level",
  "thought_level",
]);

const TIER_NATIVE_EFFORT_PREFERENCE: Readonly<Record<PivotModelTier, ReadonlyArray<string>>> = {
  hard: ["xhigh", "max", "high", "ultra", "medium", "low"],
  standard: ["medium", "high", "low", "minimal", "off", "none"],
  fast: ["low", "minimal", "medium", "off", "none"],
  cheap: ["minimal", "off", "none", "low", "medium"],
};

export const EFFORT_FALLBACK_ORDER: Readonly<Record<string, ReadonlyArray<string>>> = {
  ultra: ["ultra", "max", "xhigh", "high", "medium", "low"],
  max: ["max", "ultra", "xhigh", "high", "medium", "low"],
  xhigh: ["xhigh", "max", "ultra", "high", "medium", "low"],
  high: ["high", "xhigh", "max", "medium", "low"],
  medium: ["medium", "high", "low", "minimal"],
  low: ["low", "minimal", "medium", "off", "none"],
  minimal: ["minimal", "off", "none", "low", "medium"],
  off: ["off", "none", "minimal", "low"],
  none: ["none", "off", "minimal", "low"],
};

function defaultReasoningEffortForTier(tier: PivotModelTier): PivotReasoningEffort {
  switch (tier) {
    case "hard":
      return "xhigh";
    case "standard":
      return "medium";
    case "fast":
      return "low";
    case "cheap":
      return "minimal";
  }
}

export function findReasoningDescriptor(
  model: ServerProviderModel | null | undefined,
): SelectProviderOptionDescriptor | null {
  const descriptors = model?.capabilities?.optionDescriptors;
  if (!descriptors || descriptors.length === 0) return null;
  for (const descriptor of descriptors) {
    if (descriptor.type !== "select") continue;
    if (descriptor.role === "reasoning" || REASONING_DESCRIPTOR_IDS.has(descriptor.id)) {
      return descriptor;
    }
  }
  return null;
}

export function resolveModelEntry(
  provider: ServerProvider | null | undefined,
  modelSlug: string | null | undefined,
): ServerProviderModel | null {
  if (!provider || provider.models.length === 0) return null;
  const trimmed = modelSlug?.trim();
  if (trimmed) {
    return provider.models.find((item) => item.slug === trimmed) ?? null;
  }
  return provider.models.find((item) => item.isDefault) ?? provider.models[0] ?? null;
}

/**
 * Picks the recommended native reasoning option ID for a given model and routing tier.
 * - If the model advertises native reasoning options, returns one of its exact supported IDs.
 * - If the model advertises capabilities with no reasoning option, returns `null`.
 * - If model capabilities have not been loaded yet, falls back to the canonical tier effort.
 */
export function pickRecommendedEffortForModel(
  model: ServerProviderModel | null | undefined,
  tier: PivotModelTier,
): PivotReasoningEffort | null {
  const descriptor = findReasoningDescriptor(model);
  if (descriptor && descriptor.options.length > 0) {
    const byLower = new Map(descriptor.options.map((opt) => [opt.id.toLowerCase(), opt.id]));
    for (const candidate of TIER_NATIVE_EFFORT_PREFERENCE[tier]) {
      const exact = byLower.get(candidate);
      if (exact) return exact;
    }
    const fallbackId =
      descriptor.options.find((opt) => opt.isDefault)?.id ?? descriptor.options[0]?.id;
    return fallbackId ?? null;
  }
  if (model && model.capabilities !== null && model.capabilities !== undefined) {
    return null;
  }
  return defaultReasoningEffortForTier(tier);
}

/**
 * Reconciles a persisted or user-selected effort onto a target model's native options.
 */
export function reconcileEffortForModel(
  model: ServerProviderModel | null | undefined,
  currentEffort: PivotReasoningEffort | null | undefined,
  tier?: PivotModelTier,
): PivotReasoningEffort | null {
  const descriptor = findReasoningDescriptor(model);
  if (descriptor && descriptor.options.length > 0) {
    const byLower = new Map(descriptor.options.map((opt) => [opt.id.toLowerCase(), opt.id]));
    if (currentEffort) {
      const normalized = currentEffort.trim().toLowerCase();
      const exact = byLower.get(normalized);
      if (exact) return exact;
      for (const candidate of EFFORT_FALLBACK_ORDER[normalized] ?? []) {
        const matched = byLower.get(candidate);
        if (matched) return matched;
      }
    }
    if (tier) {
      return pickRecommendedEffortForModel(model, tier);
    }
    return descriptor.options.find((opt) => opt.isDefault)?.id ?? descriptor.options[0]?.id ?? null;
  }
  if (model && model.capabilities !== null && model.capabilities !== undefined) {
    return null;
  }
  return currentEffort ?? (tier ? defaultReasoningEffortForTier(tier) : null);
}

function isProviderSelectableCandidate(provider: ServerProvider): boolean {
  const driver = String(provider.driver);
  if (driver === "testing" || driver === SMART_ROUTER_DRIVER_KIND) return false;
  return provider.installed && provider.enabled;
}

export function isProviderReadyForRouting(provider: ServerProvider): boolean {
  if (!isProviderSelectableCandidate(provider)) return false;
  return provider.status === "ready";
}

function parseVersionBoost(slug: string): number {
  const match = /(\d+)(?:\.(\d+))?/.exec(slug);
  if (!match) return 0;
  const major = Number(match[1] ?? 0);
  const minor = Number(match[2] ?? 0);
  return Math.min(30, major * 3 + minor * 1.5);
}

/**
 * Scores a provider's model for a specific routing tier (`hard`, `fast`, `cheap`, `standard`).
 */
export function pickBestModelForTier(
  models: ReadonlyArray<ServerProviderModel>,
  tier: PivotModelTier,
): string | null {
  if (models.length === 0) return null;

  const scoreModel = (model: ServerProviderModel): number => {
    const text = `${model.slug} ${model.name}`.toLowerCase();
    const versionBoost = parseVersionBoost(model.slug);
    let score = 10;

    if (tier === "hard") {
      score += versionBoost;
      if (/opus|thinking|reason|o3|o1|r1/.test(text)) score += 35;
      if (/deepseek.*pro|qwen.*max|kimi-k3|sol\b/.test(text)) score += 28;
      if (/pro\b|terra\b|max\b/.test(text)) score += 22;
      if (/sonnet|codex/.test(text)) score += 12;
      if (/flash|astra|fast/.test(text)) score -= 10;
      if (/mini|lite|haiku|luna|free|vision-exp/.test(text)) score -= 24;
      if (model.isDefault) score += 0.5;
      return score;
    }

    if (tier === "fast") {
      score += versionBoost * 0.5;
      if (/deepseek.*flash|astra\b|flash\b|fast/.test(text)) score += 34;
      if (/deepseek-v4\.1-flash/.test(text)) score += 8;
      if (/sonnet|code\b|glm-5\.3-flash|qwen.*flash/.test(text)) score += 18;
      if (/vision-exp|uncensored/.test(text)) score -= 14;
      if (/opus|o1|o3|terra\b/.test(text)) score -= 12;
      if (/free/.test(text)) score -= 6;
      return score;
    }

    if (tier === "cheap") {
      if (/free\b|lite\b|mini\b|haiku\b/.test(text)) score += 34;
      if (/deepseek.*flash|luna\b/.test(text)) score += 30;
      if (/flash\b/.test(text)) score += 18;
      if (/vision-exp|uncensored/.test(text)) score -= 12;
      if (/opus|pro\b|max\b|sol\b|terra\b/.test(text)) score -= 20;
      return score + versionBoost * 0.25;
    }

    score += versionBoost * 0.7;
    if (model.isDefault) score += 18;
    if (/sol\b|sonnet|deepseek.*pro|kimi.*code|plus\b|astra\b/.test(text)) score += 20;
    if (/pro\b|terra\b/.test(text)) score += 10;
    if (/free|lite|mini|haiku|vision-exp|uncensored/.test(text)) score -= 14;
    return score;
  };

  let best = models[0]!;
  let bestScore = scoreModel(best);
  for (let i = 1; i < models.length; i++) {
    const candidate = models[i]!;
    const s = scoreModel(candidate);
    if (s > bestScore) {
      best = candidate;
      bestScore = s;
    }
  }
  return best.slug;
}

function pickAuxiliaryProviderForTier(
  nonCodex: ReadonlyArray<ServerProvider>,
  tier: PivotModelTier,
): ServerProvider | null {
  if (nonCodex.length === 0) return null;
  const scoreProvider = (p: ServerProvider): number => {
    const driver = String(p.driver);
    const hasDeepSeek = p.models.some((m) => /deepseek/i.test(`${m.slug} ${m.name}`));
    const hasFlashOrFree = p.models.some((m) => /flash|haiku|mini|lite|free/i.test(m.slug));
    let score = (p.status === "ready" ? 25 : 8) + (p.models.length > 0 ? 5 : 0);
    if (tier === "hard") {
      if (driver === "antigravity") score += 40;
      else if (driver === "claudeAgent") score += 30;
      else if (driver === "pi") score += 18;
      else if (driver === "cursor") score += 14;
    } else if (tier === "fast" || tier === "cheap") {
      if (driver === "pi") score += 35 + (hasDeepSeek ? 20 : 0) + (hasFlashOrFree ? 8 : 0);
      else if (driver === "antigravity") score += 15;
      else if (driver === "opencode") score += 14;
    } else {
      if (driver === "pi") score += 26 + (hasDeepSeek ? 12 : 0);
      else if (driver === "antigravity") score += 24;
      else if (driver === "claudeAgent") score += 22;
    }
    return score;
  };
  return [...nonCodex].sort((a, b) => scoreProvider(b) - scoreProvider(a))[0] ?? null;
}

function makeTarget(
  provider: ServerProvider | null,
  tier: PivotModelTier,
): PivotModelRouteTarget | null {
  if (!provider) return null;
  const modelSlug = pickBestModelForTier(provider.models, tier);
  const modelMeta = resolveModelEntry(provider, modelSlug);
  return {
    providerInstanceId: String(provider.instanceId),
    model: modelSlug,
    reasoningEffort: pickRecommendedEffortForModel(modelMeta, tier),
  };
}

/**
 * Builds the default 4-tier smart routing policy from detected providers.
 */
export function buildRecommendedRoutingPolicy(
  providers: ReadonlyArray<ServerProvider>,
): PivotModelRoutingPolicy {
  const selectable = providers.filter(isProviderSelectableCandidate);
  const codexProvider =
    selectable.find((p) => String(p.driver) === "codex" && p.status === "ready") ??
    selectable.find((p) => String(p.driver) === "codex") ??
    null;

  const nonCodexProviders = selectable.filter((p) => String(p.driver) !== "codex");

  const buildSlot = (tier: PivotModelTier): PivotTierSlotConfig => {
    const auxProvider = pickAuxiliaryProviderForTier(nonCodexProviders, tier);
    if (codexProvider) {
      return {
        primary: makeTarget(codexProvider, tier),
        auxiliary: makeTarget(auxProvider, tier),
      };
    }
    const primaryFallback = auxProvider;
    const secondaryFallback =
      nonCodexProviders.find(
        (p) => primaryFallback && String(p.instanceId) !== String(primaryFallback.instanceId),
      ) ?? null;
    return {
      primary: makeTarget(primaryFallback, tier),
      auxiliary: makeTarget(secondaryFallback, tier),
    };
  };

  return {
    enabled: true,
    autoEscalateOnRework: true,
    preferAuxiliaryCooperation: true,
    tiers: {
      hard: buildSlot("hard"),
      fast: buildSlot("fast"),
      cheap: buildSlot("cheap"),
      standard: buildSlot("standard"),
    },
  };
}
