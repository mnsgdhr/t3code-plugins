import {
  type ModelSelection,
  type PivotModelRoutingPolicy,
  type PivotModelTier,
  type PivotReasoningEffort,
  PivotModelRoutingPolicy as PivotModelRoutingPolicySchema,
  PivotReasoningEffort as PivotReasoningEffortSchema,
  ProviderInstanceId,
  SMART_ROUTER_DRIVER_KIND,
  type ServerProvider,
  type ServerProviderModel,
  type ServerSettings,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  buildRecommendedRoutingPolicy,
  isProviderReadyForRouting,
  pickBestModelForTier,
  pickRecommendedEffortForModel,
  resolveProviderReasoningOption,
} from "./ModelRoutingEngine.ts";
import type { RouterClassificationResult } from "./LocalRouterClassifier.ts";
import type { RouterEvalServiceShape } from "./RouterEvalService.ts";
import { getSmartRouterQuotaCooldown } from "./SmartRouterQuotaTracker.ts";

export { SMART_ROUTER_DRIVER_KIND };

const decodeRoutingPolicyOption = Schema.decodeUnknownOption(PivotModelRoutingPolicySchema);
const isPivotReasoningEffort = Schema.is(PivotReasoningEffortSchema);

const REASONING_OPTION_DESCRIPTOR = {
  id: "reasoningEffort",
  label: "Reasoning effort",
  description: "Use the tier default or the closest effort level supported by the model.",
  type: "select" as const,
  role: "reasoning" as const,
  options: [
    { id: "auto", label: "Tier default", isDefault: true },
    { id: "minimal", label: "Minimal" },
    { id: "low", label: "Low" },
    { id: "medium", label: "Medium" },
    { id: "high", label: "High" },
    { id: "xhigh", label: "Extra high" },
    { id: "max", label: "Max" },
    { id: "ultra", label: "Ultra" },
  ],
};

export const SMART_ROUTER_MODELS: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "smart-auto",
    name: "Smart Router · Auto",
    shortName: "Auto",
    isCustom: false,
    isDefault: true,
    supportsTextGeneration: false,
    capabilities: { optionDescriptors: [REASONING_OPTION_DESCRIPTOR] },
  },
  {
    slug: "smart-hard",
    name: "Deep reasoning · Hard",
    shortName: "Deep reasoning",
    isCustom: false,
    supportsTextGeneration: false,
    capabilities: { optionDescriptors: [REASONING_OPTION_DESCRIPTOR] },
  },
  {
    slug: "smart-fast",
    name: "Batch · Fast",
    shortName: "Fast batch",
    isCustom: false,
    supportsTextGeneration: false,
    capabilities: { optionDescriptors: [REASONING_OPTION_DESCRIPTOR] },
  },
  {
    slug: "smart-cheap",
    name: "Economy · Cheap",
    shortName: "Economy",
    isCustom: false,
    supportsTextGeneration: false,
    capabilities: { optionDescriptors: [REASONING_OPTION_DESCRIPTOR] },
  },
  {
    slug: "smart-standard",
    name: "Balanced · Standard",
    shortName: "Balanced",
    isCustom: false,
    supportsTextGeneration: false,
    capabilities: { optionDescriptors: [REASONING_OPTION_DESCRIPTOR] },
  },
];

const PROMPT_HARD_KEYWORDS =
  /架构|重构|并发|鉴权|认证|加密|事务|竞态|跨模块|根因|死锁|性能瓶颈|设计方案|系统设计|复杂|深入分析|全链路|architecture|refactor|concurren|deadlock|security|auth|root cause|distributed|migration plan/i;
const PROMPT_FAST_BULK_KEYWORDS =
  /批量|全部文件|所有文件|多文件|样板|补全测试|生成测试|批量修改|报表|导出|迁移所有|遍历|批量重命名|batch|bulk|boilerplate|all files|generate tests|migrate all/i;
const PROMPT_CHEAP_LIGHT_KEYWORDS =
  /文案|翻译|润色|解释一下|是什么|怎么用|帮我看|查一下|简单改|改个名|配色|图标|注释|总结一下|translate|explain|what is|typo|rename|summary|copy edit/i;

export function classifyPromptModelTier(promptText: string): {
  readonly tier: PivotModelTier;
  readonly reason: string;
} {
  const trimmed = promptText.trim();
  if (!trimmed) {
    return { tier: "standard", reason: "默认均衡主力档" };
  }
  if (PROMPT_HARD_KEYWORDS.test(trimmed) || trimmed.length >= 600) {
    return { tier: "hard", reason: "检测到复杂架构/深度分析或长上下文任务，路由至强推理档" };
  }
  if (PROMPT_FAST_BULK_KEYWORDS.test(trimmed)) {
    return { tier: "fast", reason: "检测到批量/多文件常规任务，路由至高速批量档" };
  }
  if (trimmed.length <= 120 && PROMPT_CHEAP_LIGHT_KEYWORDS.test(trimmed)) {
    return { tier: "cheap", reason: "检测到轻量问答/简单微调，路由至经济轻量档" };
  }
  if (trimmed.length <= 45 && !/代码|实现|修复|bug|fix|build|implement/i.test(trimmed)) {
    return { tier: "cheap", reason: "短指令轻量交互，路由至经济轻量档" };
  }
  return { tier: "standard", reason: "常规开发任务，路由至均衡主力档" };
}

function extractSmartRouterPolicyFromConfig(config: unknown): PivotModelRoutingPolicy | null {
  if (config === null || typeof config !== "object" || Array.isArray(config)) {
    return null;
  }
  const rawPolicy = (config as { readonly routingPolicy?: unknown }).routingPolicy;
  if (rawPolicy === undefined || rawPolicy === null) {
    return null;
  }
  const decoded = decodeRoutingPolicyOption(rawPolicy);
  return Option.isSome(decoded) ? decoded.value : null;
}

export function extractGlobalSmartRouterPolicy(
  settings: Pick<ServerSettings, "providerInstances"> | null | undefined,
): PivotModelRoutingPolicy | null {
  if (!settings) return null;
  const defaultInstance = settings.providerInstances[ProviderInstanceId.make("smartRouter")];
  const fromDefault = extractSmartRouterPolicyFromConfig(defaultInstance?.config);
  if (fromDefault) return fromDefault;
  for (const instance of Object.values(settings.providerInstances)) {
    if (instance.driver === SMART_ROUTER_DRIVER_KIND) {
      const parsed = extractSmartRouterPolicyFromConfig(instance.config);
      if (parsed) return parsed;
    }
  }
  return null;
}

export function isSmartRouterInstanceId(
  instanceId: ProviderInstanceId,
  providers: ReadonlyArray<ServerProvider>,
  settings: Pick<ServerSettings, "providerInstances"> | null | undefined,
): boolean {
  if (String(instanceId) === "smartRouter") return true;
  const configured = settings?.providerInstances[instanceId];
  if (configured?.driver === SMART_ROUTER_DRIVER_KIND) return true;
  const live = providers.find((p) => p.instanceId === instanceId);
  return live?.driver === SMART_ROUTER_DRIVER_KIND;
}

/**
 * Infers which routing tier corresponds to a user's explicit direct model choice
 * so manual model picks can serve as shadow ground-truth labels for Smart Router.
 */
export function inferTierForManualModelSelection(input: {
  readonly selection: ModelSelection;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings: Pick<ServerSettings, "providerInstances"> | null | undefined;
}): PivotModelTier {
  const realProviders = input.providers.filter(
    (p) => p.driver !== SMART_ROUTER_DRIVER_KIND && String(p.driver) !== "testing",
  );
  const policy =
    extractGlobalSmartRouterPolicy(input.settings) ?? buildRecommendedRoutingPolicy(realProviders);
  const targetInstanceId = String(input.selection.instanceId);
  const targetModel = input.selection.model.trim();
  const explicitEffort = extractExplicitEffortOverride(input.selection);

  const tierOrder: ReadonlyArray<PivotModelTier> = ["hard", "standard", "fast", "cheap"];
  for (const tier of tierOrder) {
    const slot = policy.tiers[tier];
    for (const candidate of [slot.primary, slot.auxiliary]) {
      if (!candidate) continue;
      if (
        candidate.providerInstanceId === targetInstanceId &&
        (!candidate.model || candidate.model === targetModel)
      ) {
        if (explicitEffort === "xhigh" || explicitEffort === "max" || explicitEffort === "ultra") {
          return tier === "cheap" ? "standard" : "hard";
        }
        return tier;
      }
    }
  }

  const slugLower = targetModel.toLowerCase();
  if (
    explicitEffort === "xhigh" ||
    explicitEffort === "max" ||
    explicitEffort === "ultra" ||
    /opus|thinking|reason|\bo3\b|\bo1\b|\br1\b|terra\b|max\b|deepseek.*pro|kimi-k3/i.test(slugLower)
  ) {
    return "hard";
  }
  if (/free\b|lite\b|mini\b|haiku\b|luna\b/i.test(slugLower)) {
    return "cheap";
  }
  if (/flash\b|fast\b|astra\b/i.test(slugLower)) {
    return "fast";
  }
  if (explicitEffort === "minimal" || explicitEffort === "off" || explicitEffort === "none") {
    return "cheap";
  }
  if (explicitEffort === "high") {
    return "hard";
  }
  return "standard";
}

export const recordManualSelectionShadow = Effect.fn(
  "SmartRouterResolver.recordManualSelectionShadow",
)(function* (input: {
  readonly routerEval: RouterEvalServiceShape | null | undefined;
  readonly selection: ModelSelection;
  readonly promptText: string;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings: Pick<ServerSettings, "providerInstances"> | null | undefined;
  readonly threadId?: string | null;
  readonly projectId?: string | null;
  readonly nodeId?: string | null;
  readonly source?: "chat" | "war_room" | "test" | "assistant";
  readonly attachmentCount?: number;
  readonly turnIndex?: number;
}) {
  if (!input.routerEval) return null;
  if (isSmartRouterInstanceId(input.selection.instanceId, input.providers, input.settings)) {
    return null;
  }
  if (String(input.selection.instanceId) === "testing") return null;
  const trimmed = input.promptText.trim();
  if (!trimmed) return null;

  const manualTier = inferTierForManualModelSelection({
    selection: input.selection,
    providers: input.providers,
    settings: input.settings,
  });
  const shadow = yield* input.routerEval
    .classifyForDispatch({
      promptText: trimmed,
      attachmentCount: input.attachmentCount ?? 0,
      ...(input.turnIndex !== undefined ? { turnIndex: input.turnIndex } : {}),
      allowColdStart: false,
    })
    .pipe(
      Effect.orElseSucceed(() => {
        const rule = classifyPromptModelTier(trimmed);
        return {
          tier: rule.tier,
          confidence: 0.55,
          reason: rule.reason,
          rawToken: null,
          engineUsed: "rule" as const,
          modelUsed: "heuristic-v1",
          loraVersion: null,
          latencyMs: 0,
          fallbackUsed: false,
        } satisfies RouterClassificationResult;
      }),
    );

  return yield* input.routerEval
    .recordDecision({
      threadId: input.threadId ?? null,
      projectId: input.projectId ?? null,
      nodeId: input.nodeId ?? null,
      source: input.source ?? "chat",
      promptText: trimmed,
      attachmentCount: input.attachmentCount ?? 0,
      ...(input.turnIndex !== undefined ? { turnIndex: input.turnIndex } : {}),
      classification: shadow,
      predictedEffort: extractExplicitEffortOverride(input.selection),
      resolvedProviderId: String(input.selection.instanceId),
      resolvedModel: input.selection.model,
      initialGoldTier: manualTier,
      initialLabelSource: "manual_selection",
    })
    .pipe(Effect.orElseSucceed(() => null));
});

function tierFromVirtualModelSlug(
  modelSlug: string,
  promptText: string,
): { readonly tier: PivotModelTier; readonly reason: string } {
  switch (modelSlug) {
    case "smart-hard":
      return { tier: "hard", reason: "手动选择强推理档" };
    case "smart-fast":
      return { tier: "fast", reason: "手动选择高速批量档" };
    case "smart-cheap":
      return { tier: "cheap", reason: "手动选择经济轻量档" };
    case "smart-standard":
      return { tier: "standard", reason: "手动选择均衡主力档" };
    default:
      return classifyPromptModelTier(promptText);
  }
}

function extractExplicitEffortOverride(selection: ModelSelection): PivotReasoningEffort | null {
  const options = selection.options;
  if (!options || options.length === 0) return null;
  const entry = options.find((opt) => opt.id === "reasoningEffort" || opt.id === "effort");
  if (!entry || typeof entry.value !== "string" || entry.value === "auto") {
    return null;
  }
  return isPivotReasoningEffort(entry.value) ? entry.value : null;
}

const CROSS_TIER_BACKUP_ORDER: Readonly<Record<PivotModelTier, ReadonlyArray<PivotModelTier>>> = {
  hard: ["standard", "fast", "cheap"],
  standard: ["hard", "fast", "cheap"],
  fast: ["standard", "cheap", "hard"],
  cheap: ["fast", "standard", "hard"],
};

export interface RecentSmartRoutedTurn {
  readonly threadId: string;
  readonly tier: PivotModelTier;
  readonly originalSelection: ModelSelection;
  readonly promptText: string;
  readonly resolvedProviderId: string;
  readonly resolvedModel: string;
  readonly failoverCount: number;
  readonly triedTargets: ReadonlyArray<string>;
  readonly dispatchedAtMs: number;
}

const MAX_RECENT_SMART_ROUTED_TURNS = 200;
const recentSmartRoutedTurns = new Map<string, RecentSmartRoutedTurn>();

export function recordRecentSmartRoutedTurn(entry: RecentSmartRoutedTurn): void {
  if (recentSmartRoutedTurns.has(entry.threadId)) {
    recentSmartRoutedTurns.delete(entry.threadId);
  }
  recentSmartRoutedTurns.set(entry.threadId, entry);
  while (recentSmartRoutedTurns.size > MAX_RECENT_SMART_ROUTED_TURNS) {
    const oldestKey = recentSmartRoutedTurns.keys().next().value;
    if (oldestKey === undefined) break;
    recentSmartRoutedTurns.delete(oldestKey);
  }
}

export function getRecentSmartRoutedTurn(threadId: string): RecentSmartRoutedTurn | null {
  return recentSmartRoutedTurns.get(threadId) ?? null;
}

export function clearRecentSmartRoutedTurn(threadId: string): void {
  recentSmartRoutedTurns.delete(threadId);
}

export function resetRecentSmartRoutedTurnsForTests(): void {
  recentSmartRoutedTurns.clear();
}

interface CandidateEntry {
  readonly provider: ServerProvider;
  readonly modelSlug: string;
  readonly reasoningEffort?: PivotReasoningEffort | null | undefined;
  readonly ready: boolean;
  readonly quota: ReturnType<typeof getSmartRouterQuotaCooldown>;
  readonly targetKey: string;
}

/**
 * Resolves a virtual `smartRouter` ModelSelection into a concrete executable T3 ModelSelection
 * (real provider instance + model slug + provider-native reasoningEffort option),
 * skipping quota-exhausted models and failing over across tiers/providers when needed.
 */
export function resolveSmartRouterSelection(input: {
  readonly selection: ModelSelection;
  readonly promptText: string;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings: Pick<ServerSettings, "providerInstances"> | null | undefined;
  readonly overrideClassification?: { readonly tier: PivotModelTier; readonly reason: string };
  readonly nowMs?: number;
  readonly excludeTargets?: ReadonlySet<string>;
}): {
  readonly selection: ModelSelection;
  readonly routed: boolean;
  readonly tier?: PivotModelTier;
  readonly reason?: string;
  readonly resolvedEffort?: PivotReasoningEffort | null;
  readonly quotaFailoverFrom?: {
    readonly providerInstanceId: string;
    readonly model: string;
    readonly resetAt: string | null;
  };
} {
  if (!isSmartRouterInstanceId(input.selection.instanceId, input.providers, input.settings)) {
    return { selection: input.selection, routed: false };
  }

  const nowMs = input.nowMs ?? DateTime.toEpochMillis(DateTime.nowUnsafe());
  const excludeTargets = input.excludeTargets;

  const realProviders = input.providers.filter(
    (p) => p.driver !== SMART_ROUTER_DRIVER_KIND && String(p.driver) !== "testing",
  );
  const providersById = new Map<string, ServerProvider>(
    realProviders.map((p) => [String(p.instanceId), p]),
  );

  const instanceConfig = input.settings?.providerInstances[input.selection.instanceId]?.config;
  const policy =
    extractSmartRouterPolicyFromConfig(instanceConfig) ??
    extractGlobalSmartRouterPolicy(input.settings) ??
    buildRecommendedRoutingPolicy(realProviders);

  const { tier, reason } =
    input.overrideClassification ??
    tierFromVirtualModelSlug(input.selection.model, input.promptText);
  const explicitEffort = extractExplicitEffortOverride(input.selection);

  const orderedCandidates: Array<CandidateEntry> = [];
  const seenKeys = new Set<string>();

  const pushTarget = (
    providerInstanceId: string,
    explicitModel: string | null | undefined,
    reasoningEffort: PivotReasoningEffort | null | undefined,
    candidateTier: PivotModelTier,
  ) => {
    const provider = providersById.get(providerInstanceId);
    if (!provider) return;
    const ready = isProviderReadyForRouting(provider);
    if (!ready && (!provider.installed || !provider.enabled)) return;
    const modelSlug =
      explicitModel?.trim() ||
      pickBestModelForTier(provider.models, candidateTier) ||
      provider.models[0]?.slug ||
      null;
    if (!modelSlug) return;
    const targetKey = `${String(provider.instanceId)}::${modelSlug}`;
    if (seenKeys.has(targetKey)) return;
    seenKeys.add(targetKey);
    orderedCandidates.push({
      provider,
      modelSlug,
      reasoningEffort,
      ready,
      quota: getSmartRouterQuotaCooldown(provider, modelSlug, nowMs),
      targetKey,
    });
  };

  // 1. Requested tier slot
  const primarySlot = policy.tiers[tier];
  const preferAux = policy.preferAuxiliaryCooperation && (tier === "fast" || tier === "cheap");
  const inTierTargets = preferAux
    ? [primarySlot.auxiliary, primarySlot.primary]
    : [primarySlot.primary, primarySlot.auxiliary];
  for (const target of inTierTargets) {
    if (!target) continue;
    pushTarget(target.providerInstanceId, target.model, target.reasoningEffort, tier);
  }

  // 2. Cross-tier backup slots
  for (const backupTier of CROSS_TIER_BACKUP_ORDER[tier]) {
    const backupSlot = policy.tiers[backupTier];
    for (const target of [backupSlot.primary, backupSlot.auxiliary]) {
      if (!target) continue;
      pushTarget(target.providerInstanceId, target.model, target.reasoningEffort, backupTier);
    }
  }

  // 3. Remaining ready / installed providers
  for (const provider of realProviders) {
    pushTarget(String(provider.instanceId), null, undefined, tier);
  }

  let skippedQuotaCandidate: CandidateEntry | null = null;
  let chosen: CandidateEntry | null = null;

  for (const candidate of orderedCandidates) {
    if (!candidate.ready) continue;
    const isExcluded = excludeTargets?.has(candidate.targetKey) ?? false;
    if (isExcluded || candidate.quota.exhausted) {
      if (!skippedQuotaCandidate) {
        skippedQuotaCandidate = candidate;
      }
      continue;
    }
    chosen = candidate;
    break;
  }

  if (!chosen) {
    if (excludeTargets && excludeTargets.size > 0) {
      return { selection: input.selection, routed: false };
    }
    chosen = orderedCandidates.find((c) => c.ready) ?? orderedCandidates[0] ?? null;
  }

  if (!chosen) {
    return { selection: input.selection, routed: false };
  }

  const modelDescriptor = chosen.provider.models.find((m) => m.slug === chosen.modelSlug);
  const resolvedEffort: PivotReasoningEffort | null =
    explicitEffort ??
    (chosen.reasoningEffort !== undefined
      ? chosen.reasoningEffort
      : pickRecommendedEffortForModel(modelDescriptor, tier));
  const nativeReasoningOption = resolveProviderReasoningOption(modelDescriptor, resolvedEffort);

  const failedCandidate =
    skippedQuotaCandidate !== null && skippedQuotaCandidate.targetKey !== chosen.targetKey
      ? skippedQuotaCandidate
      : null;
  const effectiveReason = failedCandidate
    ? `${reason}（原模型 ${String(failedCandidate.provider.instanceId)}/${failedCandidate.modelSlug} 额度已用尽，自动切换至有额度的备用模型 ${String(chosen.provider.instanceId)}/${chosen.modelSlug}）`
    : reason;

  return {
    selection: {
      instanceId: chosen.provider.instanceId,
      model: chosen.modelSlug,
      ...(nativeReasoningOption ? { options: [nativeReasoningOption] } : {}),
    },
    routed: true,
    tier,
    reason: effectiveReason,
    resolvedEffort,
    ...(failedCandidate
      ? {
          quotaFailoverFrom: {
            providerInstanceId: String(failedCandidate.provider.instanceId),
            model: failedCandidate.modelSlug,
            resetAt: failedCandidate.quota.resetAt,
          },
        }
      : {}),
  };
}

/**
 * Async Effect wrapper used at live thread launch & message dispatch:
 * - Uses LocalRouterClassifier (Qwen3-4B / Qwen3-8B / custom / rule) for `smart-auto`
 * - Persists telemetry into SQLite `pivot_router_decisions` via RouterEvalService
 */
export const resolveSmartRouterSelectionWithEval = Effect.fn("SmartRouterResolver.resolveWithEval")(
  function* (input: {
    readonly selection: ModelSelection;
    readonly promptText: string;
    readonly providers: ReadonlyArray<ServerProvider>;
    readonly settings: Pick<ServerSettings, "providerInstances"> | null | undefined;
    readonly routerEval?: RouterEvalServiceShape | null;
    readonly threadId?: string | null;
    readonly projectId?: string | null;
    readonly nodeId?: string | null;
    readonly source?: "chat" | "war_room" | "assistant";
    readonly attachmentCount?: number;
    readonly turnIndex?: number;
  }) {
    if (!isSmartRouterInstanceId(input.selection.instanceId, input.providers, input.settings)) {
      return { selection: input.selection, routed: false as const };
    }

    let classification: RouterClassificationResult | null = null;
    const isAutoTier =
      input.selection.model === "smart-auto" ||
      (input.selection.model !== "smart-hard" &&
        input.selection.model !== "smart-fast" &&
        input.selection.model !== "smart-cheap" &&
        input.selection.model !== "smart-standard");

    if (isAutoTier && input.routerEval) {
      classification = yield* input.routerEval
        .classifyForDispatch({
          promptText: input.promptText,
          attachmentCount: input.attachmentCount ?? 0,
          turnIndex: input.turnIndex ?? 0,
          allowColdStart: false,
        })
        .pipe(Effect.orElseSucceed(() => null));
    }

    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    const resolved = resolveSmartRouterSelection({
      selection: input.selection,
      promptText: input.promptText,
      providers: input.providers,
      settings: input.settings,
      nowMs,
      ...(classification
        ? { overrideClassification: { tier: classification.tier, reason: classification.reason } }
        : {}),
    });

    if (resolved.routed && resolved.tier) {
      if (input.threadId) {
        recordRecentSmartRoutedTurn({
          threadId: input.threadId,
          tier: resolved.tier,
          originalSelection: input.selection,
          promptText: input.promptText,
          resolvedProviderId: String(resolved.selection.instanceId),
          resolvedModel: resolved.selection.model,
          failoverCount: 0,
          triedTargets: [`${String(resolved.selection.instanceId)}::${resolved.selection.model}`],
          dispatchedAtMs: nowMs,
        });
      }

      if (input.routerEval) {
        const recordClass: RouterClassificationResult = classification
          ? {
              ...classification,
              reason: resolved.reason ?? classification.reason,
            }
          : {
              tier: resolved.tier,
              confidence: null,
              latencyMs: 0,
              engineUsed: isAutoTier ? "rule" : "explicit",
              modelUsed: null,
              loraVersion: null,
              fallbackUsed: false,
              reason: resolved.reason ?? "智能路由分档",
              rawToken: null,
            };
        yield* input.routerEval
          .recordDecision({
            threadId: input.threadId ?? null,
            projectId: input.projectId ?? null,
            nodeId: input.nodeId ?? null,
            source: input.source ?? "chat",
            promptText: input.promptText,
            attachmentCount: input.attachmentCount ?? 0,
            turnIndex: input.turnIndex ?? 0,
            classification: recordClass,
            predictedEffort: resolved.resolvedEffort ?? null,
            resolvedProviderId: String(resolved.selection.instanceId),
            resolvedModel: resolved.selection.model,
          })
          .pipe(Effect.ignore);
      }
    }

    return resolved;
  },
);
