import {
  DEFAULT_PIVOT_ROUTER_CLASSIFIER_CONFIG,
  type EnvironmentId,
  type PivotModelRouteTarget,
  type PivotModelRoutingPolicy,
  type PivotModelTier,
  type PivotReasoningEffort,
  type PivotRouterClassifierConfig,
  type ProviderInstanceConfig,
  type ServerProvider,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT, useMessages } from "gt-react";
import { BarChart3Icon, CpuIcon, RotateCcwIcon, RouteIcon, SaveIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { EMPTY_SERVER_PROVIDERS, providersIgnoringCheckedAtAtom } from "../../state/server";
import { Button } from "../ui/button";
import { formatProviderLabel, sortDetectedProviders } from "../pivot/pivotProviderUtils";
import {
  buildClientRecommendedRoutingPolicy,
  formatClientReasoningEffort,
  getClientModelReasoningInfo,
  pickClientBestModelForTier,
  PIVOT_MODEL_TIERS,
  PIVOT_REASONING_EFFORTS,
  reconcileClientEffortForModel,
  resolveClientModelEntry,
  TIER_HINT,
  TIER_LABEL,
  tierBadgeClass,
} from "../pivot/pivotRoutingClient";
import { SettingsSection } from "./settingsLayout";
import { SmartRouterClassifierTab } from "./SmartRouterClassifierTab";
import { SmartRouterEvalTab } from "./SmartRouterEvalTab";

function readClassifierFromInstanceConfig(config: unknown): PivotRouterClassifierConfig {
  if (config === null || typeof config !== "object" || Array.isArray(config)) {
    return DEFAULT_PIVOT_ROUTER_CLASSIFIER_CONFIG;
  }
  const raw = (config as { readonly classifier?: unknown }).classifier;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return DEFAULT_PIVOT_ROUTER_CLASSIFIER_CONFIG;
  }
  return {
    ...DEFAULT_PIVOT_ROUTER_CLASSIFIER_CONFIG,
    ...(raw as Partial<PivotRouterClassifierConfig>),
    autoTrain: {
      ...DEFAULT_PIVOT_ROUTER_CLASSIFIER_CONFIG.autoTrain,
      ...(raw as { readonly autoTrain?: Partial<PivotRouterClassifierConfig["autoTrain"]> })
        .autoTrain,
    },
  };
}

function readPolicyFromInstanceConfig(config: unknown): PivotModelRoutingPolicy | null {
  if (config === null || typeof config !== "object" || Array.isArray(config)) {
    return null;
  }
  const raw = (config as { readonly routingPolicy?: unknown }).routingPolicy;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const candidate = raw as Partial<PivotModelRoutingPolicy>;
  if (
    typeof candidate.enabled !== "boolean" ||
    typeof candidate.autoEscalateOnRework !== "boolean" ||
    typeof candidate.preferAuxiliaryCooperation !== "boolean" ||
    !candidate.tiers ||
    typeof candidate.tiers !== "object"
  ) {
    return null;
  }
  return candidate as PivotModelRoutingPolicy;
}

function SettingsRouteRow({
  roleLabel,
  tier,
  target,
  providers,
  disabled,
  onChange,
}: {
  readonly roleLabel: string;
  readonly tier: PivotModelTier;
  readonly target: PivotModelRouteTarget | null;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly disabled: boolean;
  readonly onChange: (next: PivotModelRouteTarget | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const instanceId = target?.providerInstanceId ?? "";
  const model = target?.model ?? "";
  const selectedProvider = providers.find((p) => String(p.instanceId) === instanceId) ?? null;
  const models = selectedProvider?.models ?? [];
  const selectedModelMeta = resolveClientModelEntry(selectedProvider, model);
  const reasoningInfo = getClientModelReasoningInfo(selectedProvider, model);
  const effectiveEffort =
    reconcileClientEffortForModel(selectedModelMeta, target?.reasoningEffort, tier) ?? "";

  return (
    <div className="grid grid-cols-12 items-center gap-2">
      <span className="col-span-2 truncate text-xs font-medium text-muted-foreground">
        {roleLabel}
      </span>

      <select
        aria-label={gt`${{ role: roleLabel }} 提供方`}
        disabled={disabled}
        value={instanceId}
        onChange={(event) => {
          const nextId = event.target.value;
          if (!nextId) {
            onChange(null);
            return;
          }
          const matched = providers.find((p) => String(p.instanceId) === nextId);
          const nextModelSlug = matched ? pickClientBestModelForTier(matched.models, tier) : null;
          const nextModelMeta = resolveClientModelEntry(matched, nextModelSlug);
          onChange({
            providerInstanceId: nextId,
            model: nextModelSlug,
            reasoningEffort: reconcileClientEffortForModel(
              nextModelMeta,
              target?.reasoningEffort,
              tier,
            ),
          });
        }}
        className="col-span-3 h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-pivot-accent"
      >
        <option value="">{gt`未设置`}</option>
        {providers.map((provider) => {
          const status = !provider.installed
            ? gt`未装`
            : provider.status === "ready"
              ? gt`就绪`
              : gt`待登`;
          return (
            <option key={String(provider.instanceId)} value={String(provider.instanceId)}>
              {formatProviderLabel(provider)} ({status})
            </option>
          );
        })}
      </select>

      {instanceId ? (
        <>
          {models.length > 0 ? (
            <select
              aria-label={gt`${{ role: roleLabel }} 模型`}
              disabled={disabled}
              value={model}
              onChange={(event) => {
                const nextSlug = event.target.value || null;
                const nextMeta = resolveClientModelEntry(selectedProvider, nextSlug);
                onChange({
                  providerInstanceId: instanceId,
                  model: nextSlug,
                  reasoningEffort: reconcileClientEffortForModel(
                    nextMeta,
                    target?.reasoningEffort,
                    tier,
                  ),
                });
              }}
              className="col-span-4 h-8 rounded-lg border border-border bg-background px-2 font-mono text-xs text-foreground outline-none focus:border-pivot-accent"
            >
              <option value="">{gt`默认模型`}</option>
              {models.map((item) => (
                <option key={item.slug} value={item.slug}>
                  {item.slug}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              disabled={disabled}
              value={model}
              onChange={(event) =>
                onChange({
                  providerInstanceId: instanceId,
                  model: event.target.value.trim() || null,
                  reasoningEffort: effectiveEffort || null,
                })
              }
              placeholder={gt`默认模型`}
              className="col-span-4 h-8 rounded-lg border border-border bg-background px-2.5 font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-pivot-accent"
            />
          )}

          {reasoningInfo.kind === "unsupported" ? (
            <select
              aria-label={gt`${{ role: roleLabel }} 思考强度`}
              disabled
              value=""
              className="col-span-3 h-8 rounded-lg border border-border/60 bg-muted/40 px-2 text-xs text-muted-foreground outline-none"
            >
              <option value="">{gt`无强度档位`}</option>
            </select>
          ) : reasoningInfo.kind === "native" ? (
            <select
              aria-label={gt`${{ role: roleLabel }} 思考强度`}
              disabled={disabled}
              value={effectiveEffort}
              onChange={(event) =>
                onChange({
                  providerInstanceId: instanceId,
                  model: model || null,
                  reasoningEffort: (event.target.value || null) as PivotReasoningEffort | null,
                })
              }
              className="col-span-3 h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-pivot-accent"
            >
              {reasoningInfo.options.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.isDefault ? gt`${{ label: opt.label }} (默认)` : opt.label}
                </option>
              ))}
            </select>
          ) : (
            <select
              aria-label={gt`${{ role: roleLabel }} 思考强度`}
              disabled={disabled}
              value={effectiveEffort}
              onChange={(event) =>
                onChange({
                  providerInstanceId: instanceId,
                  model: model || null,
                  reasoningEffort: (event.target.value || null) as PivotReasoningEffort | null,
                })
              }
              className="col-span-3 h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-pivot-accent"
            >
              {PIVOT_REASONING_EFFORTS.map((level) => (
                <option key={level} value={level}>
                  {formatClientReasoningEffort(level, m)}
                </option>
              ))}
            </select>
          )}
        </>
      ) : (
        <span className="col-span-7 text-xs text-muted-foreground">
          <T>仅使用另一候选</T>
        </span>
      )}
    </div>
  );
}

function SmartRouterPolicyEditor({
  initialPolicy,
  providers,
  readOnly,
  onSave,
}: {
  readonly initialPolicy: PivotModelRoutingPolicy;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly readOnly: boolean;
  readonly onSave: (next: PivotModelRoutingPolicy) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [draft, setDraft] = useState<PivotModelRoutingPolicy>(initialPolicy);
  const [savedNotice, setSavedNotice] = useState(false);
  const [prevIncomingKey, setPrevIncomingKey] = useState(() => JSON.stringify(initialPolicy));

  const isDirty = JSON.stringify(draft) !== JSON.stringify(initialPolicy);
  const incomingKey = JSON.stringify(initialPolicy);
  if (incomingKey !== prevIncomingKey) {
    setPrevIncomingKey(incomingKey);
    if (!isDirty) {
      setDraft(initialPolicy);
    }
  }

  const updateSlot = (
    tier: PivotModelTier,
    slotKey: "primary" | "auxiliary",
    next: PivotModelRouteTarget | null,
  ) => {
    setSavedNotice(false);
    setDraft((prev) => ({
      ...prev,
      tiers: {
        ...prev.tiers,
        [tier]: {
          ...prev.tiers[tier],
          [slotKey]: next,
        },
      },
    }));
  };

  return (
    <div data-testid="smart-router-settings-section" className="space-y-4">
      <div className="space-y-2.5 rounded-xl border border-border/80 bg-muted/25 p-3.5 text-xs">
        <label className="flex cursor-pointer items-center justify-between gap-3">
          <div>
            <div className="font-medium text-foreground">
              <T>启用四档智能分档路由</T>
            </div>
            <p className="mt-0.5 text-2xs text-muted-foreground">
              <T>
                在聊天模型选择器中选择「智能路由 ·
                自动分档」时，按任务复杂度与工作量自动匹配驱动、模型与思考强度。
              </T>
            </p>
          </div>
          <input
            type="checkbox"
            disabled={readOnly}
            checked={draft.enabled}
            onChange={(e) => {
              setSavedNotice(false);
              setDraft((prev) => ({ ...prev, enabled: e.target.checked }));
            }}
            className="size-4 accent-pivot-accent"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between gap-3 border-t border-border/60 pt-2.5">
          <div>
            <div className="font-medium text-foreground">
              <T>纠偏 / 返工自动升档</T>
            </div>
            <p className="mt-0.5 text-2xs text-muted-foreground">
              <T>经济轻量/高速档节点被打回返工时，自动升级到更高档位与更强思考强度。</T>
            </p>
          </div>
          <input
            type="checkbox"
            disabled={readOnly}
            checked={draft.autoEscalateOnRework}
            onChange={(e) => {
              setSavedNotice(false);
              setDraft((prev) => ({ ...prev, autoEscalateOnRework: e.target.checked }));
            }}
            className="size-4 accent-pivot-accent"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between gap-3 border-t border-border/60 pt-2.5">
          <div>
            <div className="font-medium text-foreground">
              <T>主备协同分摊（Codex 主力 + 非 Codex 辅助）</T>
            </div>
            <p className="mt-0.5 text-2xs text-muted-foreground">
              <T>
                高速与经济档优先让 Pi / DeepSeek 等辅助候选协同分摊，辅助未就绪时自动回落到 Codex
                主力。
              </T>
            </p>
          </div>
          <input
            type="checkbox"
            disabled={readOnly}
            checked={draft.preferAuxiliaryCooperation}
            onChange={(e) => {
              setSavedNotice(false);
              setDraft((prev) => ({ ...prev, preferAuxiliaryCooperation: e.target.checked }));
            }}
            className="size-4 accent-pivot-accent"
          />
        </label>
      </div>

      {/* 4 Tier Cards */}
      <div className="space-y-3">
        {PIVOT_MODEL_TIERS.map((tier) => (
          <div
            key={tier}
            className="space-y-2.5 rounded-xl border border-border/80 bg-card/70 p-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className={cn(
                  "inline-flex items-center rounded-full border px-2.5 py-0.5 text-2xs font-semibold",
                  tierBadgeClass(tier),
                )}
              >
                {m(TIER_LABEL[tier])}
              </span>
              <span className="text-2xs text-muted-foreground">{m(TIER_HINT[tier])}</span>
            </div>

            <SettingsRouteRow
              roleLabel={gt`主力（Codex优先）`}
              tier={tier}
              target={draft.tiers[tier].primary}
              providers={providers}
              disabled={readOnly}
              onChange={(next) => updateSlot(tier, "primary", next)}
            />
            <SettingsRouteRow
              roleLabel={gt`辅助（非Codex）`}
              tier={tier}
              target={draft.tiers[tier].auxiliary}
              providers={providers}
              disabled={readOnly}
              onChange={(next) => updateSlot(tier, "auxiliary", next)}
            />
          </div>
        ))}
      </div>

      {!readOnly ? (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setSavedNotice(false);
              setDraft(buildClientRecommendedRoutingPolicy(providers));
            }}
          >
            <RotateCcwIcon className="size-3.5" />
            <T>按本机已装 Agent 恢复推荐</T>
          </Button>

          <div className="flex items-center gap-2">
            {savedNotice && !isDirty ? (
              <span className="text-xs font-medium text-success">
                <T>已保存</T>
              </span>
            ) : null}
            <Button
              size="sm"
              variant="default"
              disabled={!isDirty}
              onClick={() => {
                onSave(draft);
                setSavedNotice(true);
              }}
            >
              <SaveIcon className="size-3.5" />
              <T>保存智能路由配置</T>
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function SmartRouterSettingsSection({
  environmentId,
  instance,
  readOnly,
  onSavePolicy,
  onSaveClassifier,
}: {
  readonly environmentId: EnvironmentId;
  readonly instance: ProviderInstanceConfig;
  readonly readOnly: boolean;
  readonly onSavePolicy: (policy: PivotModelRoutingPolicy) => void;
  readonly onSaveClassifier: (classifier: PivotRouterClassifierConfig) => void;
}) {
  const gt = useGT();
  const [activeTab, setActiveTab] = useState<"rules" | "classifier" | "eval">("rules");
  const rawProviders =
    useAtomValue(providersIgnoringCheckedAtAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const candidateProviders = sortDetectedProviders(rawProviders);
  const storedPolicy = readPolicyFromInstanceConfig(instance.config);
  const initialPolicy = storedPolicy ?? buildClientRecommendedRoutingPolicy(candidateProviders);
  const classifierConfig = readClassifierFromInstanceConfig(instance.config);

  return (
    <SettingsSection title={gt`智能路由 · 四档规则与评估闭环`}>
      <p className="mb-3 text-xs leading-relaxed text-muted-foreground">
        <T>
          配置四档模型与原生思考强度、管理内置托管本地判档模型（Qwen3-4B /
          8B），并查看性能与花费评估及影子 A/B 对比。
        </T>
      </p>

      <div
        data-testid="smart-router-tabs"
        className="mb-4 flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-muted/35 p-1"
      >
        {(
          [
            { id: "rules", label: gt`档位与模型规则`, icon: RouteIcon },
            { id: "classifier", label: gt`本地判档引擎`, icon: CpuIcon },
            { id: "eval", label: gt`效果评估与自训练`, icon: BarChart3Icon },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              data-testid={`smart-router-tab-${tab.id}`}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                isActive
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === "rules" ? (
        <>
          <div className="mb-3 flex items-center gap-2 rounded-lg border border-pivot-accent/25 bg-pivot-accent/8 px-3 py-2 text-xs text-foreground">
            <RouteIcon className="size-3.5 shrink-0 text-pivot-accent" />
            <T>
              该配置同时作用于「普通对话模型选择器」与「Pivot 项目流程看板」的默认智能分档路由。
            </T>
          </div>
          <SmartRouterPolicyEditor
            key={environmentId}
            initialPolicy={initialPolicy}
            providers={candidateProviders}
            readOnly={readOnly}
            onSave={onSavePolicy}
          />
        </>
      ) : activeTab === "classifier" ? (
        <SmartRouterClassifierTab
          key={environmentId}
          environmentId={environmentId}
          initialClassifier={classifierConfig}
          readOnly={readOnly}
          onSaveClassifier={onSaveClassifier}
        />
      ) : (
        <SmartRouterEvalTab
          key={environmentId}
          environmentId={environmentId}
          initialPreference={classifierConfig.utilityPreference}
        />
      )}
    </SettingsSection>
  );
}
