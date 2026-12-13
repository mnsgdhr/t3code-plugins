import { useAtomValue } from "@effect/atom-react";
import {
  DEFAULT_MODEL_BY_PROVIDER,
  DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER,
  type EnvironmentId,
  type ModelSelection,
  type PivotGroupChatCreateInput,
  type PivotGroupChatExecutionMode,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { Atom } from "effect/reactivity";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  PlusIcon,
  RefreshCwIcon,
  SaveIcon,
  Trash2Icon,
  UsersIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import {
  EMPTY_SERVER_PROVIDERS,
  providersIgnoringCheckedAtAtom,
  serverEnvironment,
} from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { formatProviderLabel, sortDetectedProviders } from "./pivotProviderUtils";
import {
  deleteGroupChatPreset,
  type PivotGroupChatConfigSnapshot,
  type PivotGroupChatPreset,
  readGroupChatPresets,
  readLastGroupChatConfig,
  saveGroupChatPreset,
  writeLastGroupChatConfig,
} from "./pivotGroupChatPresets";

interface MemberDraft {
  readonly key: string;
  readonly modelSelection: ModelSelection;
}

const ROUND_PRESETS = [6, 12, 25, 50, 100] as const;

const EMPTY_PROVIDERS_ATOM = Atom.make(EMPTY_SERVER_PROVIDERS);
const EMPTY_PERMISSION_ATOM = Atom.make(false);

function fallbackModelSlugForProvider(
  provider: ServerProvider,
  preferTextGeneration = false,
): string {
  return (
    (preferTextGeneration
      ? DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER[provider.driver]
      : undefined) ??
    DEFAULT_MODEL_BY_PROVIDER[provider.driver] ??
    "default"
  );
}

function needsRuntimeModelCatalog(provider: ServerProvider): boolean {
  return (
    provider.enabled &&
    provider.installed &&
    provider.models.length === 0 &&
    provider.auth.status !== "unauthenticated" &&
    (provider.driver === "antigravity" || provider.driver === "opencode")
  );
}

function formatRefreshError(error: unknown): string {
  if (
    typeof error === "object" &&
    error !== null &&
    "detail" in error &&
    typeof error.detail === "string" &&
    error.detail.trim().length > 0
  ) {
    return error.detail;
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return String(error);
}

function pickBestModelSlug(provider: ServerProvider, preferTextGeneration = false): string {
  const models = provider.models;
  const fallback = fallbackModelSlugForProvider(provider, preferTextGeneration);
  if (models.length === 0) return fallback;
  if (preferTextGeneration) {
    const textModels = models.filter((m) => m.supportsTextGeneration !== false);
    if (textModels.length > 0) {
      return (
        textModels.find((m) => m.isDefault && m.slug !== "default")?.slug ??
        textModels[0]?.slug ??
        fallback
      );
    }
  }
  return (
    models.find((m) => m.isDefault && m.slug !== "default")?.slug ??
    models.find((m) => !m.isCustom)?.slug ??
    models[0]?.slug ??
    fallback
  );
}

function resolveMemberModelSlug(
  provider: ServerProvider | undefined,
  currentModel: string,
  preferTextGeneration = false,
): string {
  if (!provider) return currentModel;
  if (provider.models.length === 0) {
    return !currentModel || currentModel === "default"
      ? fallbackModelSlugForProvider(provider, preferTextGeneration)
      : currentModel;
  }
  if (provider.models.some((m) => m.slug === currentModel)) return currentModel;
  return pickBestModelSlug(provider, preferTextGeneration);
}

function buildInitialMembers(providers: ReadonlyArray<ServerProvider>): MemberDraft[] {
  const ready = providers.filter((p) => p.enabled && p.installed);
  const pool = ready.length > 0 ? ready : providers;
  if (pool.length === 0) return [];

  if (pool.length >= 3) {
    return pool.slice(0, 3).map((provider, idx) => ({
      key: `init-${idx}`,
      modelSelection: {
        instanceId: provider.instanceId,
        model: pickBestModelSlug(provider),
      },
    }));
  }

  return [0, 1, 2].map((idx) => {
    const provider = pool[idx % pool.length]!;
    return {
      key: `init-${idx}`,
      modelSelection: {
        instanceId: provider.instanceId,
        model: pickBestModelSlug(provider),
      },
    };
  });
}

function pickInitialSupervisor(providers: ReadonlyArray<ServerProvider>): ModelSelection | null {
  const ready = providers.filter((p) => p.enabled && p.installed);
  const target = ready[0] ?? providers[0];
  if (!target) return null;
  return {
    instanceId: target.instanceId,
    model: pickBestModelSlug(target, true),
  };
}

function buildDistinctDisplayNames(
  members: readonly MemberDraft[],
  providers: ReadonlyArray<ServerProvider>,
): string[] {
  const rawNames = members.map((m) => {
    const provider = providers.find(
      (p) => String(p.instanceId) === String(m.modelSelection.instanceId),
    );
    return provider ? formatProviderLabel(provider) : String(m.modelSelection.instanceId);
  });
  const counts = new Map<string, number>();
  for (const name of rawNames) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  return rawNames.map((name) => {
    if ((counts.get(name) ?? 0) <= 1) return name;
    const idx = (seen.get(name) ?? 0) + 1;
    seen.set(name, idx);
    return `${name} #${idx}`;
  });
}

export interface PivotGroupChatQuickCreateProps {
  readonly environmentId: EnvironmentId | null;
  readonly projectId: string | null;
  readonly projectTitle: string | null;
  readonly sourceThreadId: string | null;
  readonly sourceThreadTitle: string | null;
  readonly isSubmitting: boolean;
  readonly compact?: boolean;
  readonly onCancel?: (() => void) | undefined;
  readonly onCreate: (input: PivotGroupChatCreateInput) => Promise<void>;
}

export function PivotGroupChatQuickCreate(props: PivotGroupChatQuickCreateProps) {
  const gt = useGT();
  const navigate = useNavigate();
  const rawProviders = useAtomValue(
    props.environmentId
      ? providersIgnoringCheckedAtAtom(props.environmentId)
      : EMPTY_PROVIDERS_ATOM,
  );
  const providers = sortDetectedProviders(rawProviders ?? EMPTY_SERVER_PROVIDERS);

  const [initialConfig] = useState(() => readLastGroupChatConfig());
  const [includeSourceContext, setIncludeSourceContext] = useState(() =>
    props.sourceThreadId ? (initialConfig?.includeSourceContext ?? true) : false,
  );
  const [mode, setMode] = useState<PivotGroupChatExecutionMode>(() =>
    initialConfig
      ? !props.projectId && initialConfig.mode === "deep"
        ? "fast"
        : initialConfig.mode
      : props.projectId
        ? "deep"
        : "fast",
  );
  const [maxRounds, setMaxRounds] = useState(() => initialConfig?.maxRounds ?? 12);
  const [stagnantLimit, setStagnantLimit] = useState(() => initialConfig?.stagnantLimit ?? 2);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [members, setMembers] = useState<MemberDraft[]>(() => {
    if (initialConfig && initialConfig.members.length >= 2) {
      return initialConfig.members.map((m, idx) => ({
        key: `saved-${idx}`,
        modelSelection: {
          instanceId: ProviderInstanceId.make(m.instanceId),
          model: m.model,
        },
      }));
    }
    return buildInitialMembers(providers);
  });
  const [supervisorSelection, setSupervisorSelection] = useState<ModelSelection | null>(() => {
    if (initialConfig?.supervisor) {
      return {
        instanceId: ProviderInstanceId.make(initialConfig.supervisor.instanceId),
        model: initialConfig.supervisor.model,
      };
    }
    return pickInitialSupervisor(providers);
  });
  const [nextKeySeq, setNextKeySeq] = useState(() =>
    Math.max(4, (initialConfig?.members.length ?? 0) + 1),
  );
  const [presets, setPresets] = useState<ReadonlyArray<PivotGroupChatPreset>>(() =>
    readGroupChatPresets(),
  );
  const [selectedPresetId, setSelectedPresetId] = useState("");
  const [isSavingPreset, setIsSavingPreset] = useState(false);
  const [presetNameDraft, setPresetNameDraft] = useState("");
  const [presetNotice, setPresetNotice] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [refreshErrorText, setRefreshErrorText] = useState<string | null>(null);
  const [refreshingInstanceIds, setRefreshingInstanceIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const autoRefreshedRef = useRef<Set<string>>(new Set());

  const canRefreshProviders = useAtomValue(
    props.environmentId
      ? serverEnvironment.refreshProviders.permissionAtom(props.environmentId)
      : EMPTY_PERMISSION_ATOM,
  );
  const refreshProvidersCmd = useAtomCommand(serverEnvironment.refreshProviders, {
    label: "pivot group chat refresh models",
    reportFailure: false,
  });

  const refreshProviderModels = (instanceId?: ProviderInstanceId) => {
    if (!props.environmentId || !canRefreshProviders) return Promise.resolve();
    const targets =
      instanceId !== undefined
        ? [String(instanceId)]
        : providers.filter((p) => p.enabled && p.installed).map((p) => String(p.instanceId));
    if (targets.length === 0) return Promise.resolve();
    setRefreshErrorText(null);
    setRefreshingInstanceIds((prev) => {
      const next = new Set(prev);
      for (const id of targets) next.add(id);
      return next;
    });
    return refreshProvidersCmd({
      environmentId: props.environmentId,
      input: {
        ...(instanceId !== undefined ? { instanceId } : {}),
        refreshModels: true,
      },
    })
      .then((result) => {
        if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
          setRefreshErrorText(formatRefreshError(squashAtomCommandFailure(result)));
        }
      })
      .finally(() => {
        setRefreshingInstanceIds((prev) => {
          const next = new Set(prev);
          for (const id of targets) next.delete(id);
          return next;
        });
      });
  };

  const hasEmptyRuntimeCatalog = providers.some(needsRuntimeModelCatalog);

  const triggerMissingCatalogRefresh = useEffectEvent(() => {
    if (!props.environmentId || !canRefreshProviders) return;
    for (const p of providers) {
      if (!needsRuntimeModelCatalog(p)) continue;
      const key = `${String(props.environmentId)}:${String(p.instanceId)}`;
      if (autoRefreshedRef.current.has(key)) continue;
      autoRefreshedRef.current.add(key);
      void refreshProviderModels(p.instanceId);
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- discovers runtime models once on mount for providers like Antigravity whose model catalog starts empty after restart
  useEffect(() => {
    if (!props.environmentId || !canRefreshProviders || !hasEmptyRuntimeCatalog) return;
    triggerMissingCatalogRefresh();
  }, [props.environmentId, canRefreshProviders, hasEmptyRuntimeCatalog]);

  const effectiveMembers = members.length > 0 ? members : buildInitialMembers(providers);
  const effectiveMode: PivotGroupChatExecutionMode =
    !props.projectId && mode === "deep" ? "fast" : mode;
  const rawSupervisor = supervisorSelection ?? pickInitialSupervisor(providers);
  const supervisorProvider = rawSupervisor
    ? (providers.find((p) => String(p.instanceId) === String(rawSupervisor.instanceId)) ??
      providers[0])
    : providers[0];
  const effectiveSupervisor = rawSupervisor
    ? {
        ...rawSupervisor,
        model: resolveMemberModelSlug(supervisorProvider, rawSupervisor.model, true),
      }
    : null;

  const selectedCatalogIssues: ServerProvider[] = [];
  const seenIssueInstanceIds = new Set<string>();
  const collectCatalogIssue = (provider: ServerProvider | undefined) => {
    if (!provider) return;
    const key = String(provider.instanceId);
    if (seenIssueInstanceIds.has(key)) return;
    if (
      provider.enabled &&
      provider.installed &&
      provider.models.length === 0 &&
      (provider.auth.status === "unauthenticated" || provider.status === "error")
    ) {
      seenIssueInstanceIds.add(key);
      selectedCatalogIssues.push(provider);
    }
  };
  for (const member of effectiveMembers) {
    const provider =
      providers.find((p) => String(p.instanceId) === String(member.modelSelection.instanceId)) ??
      providers[0];
    collectCatalogIssue(provider);
  }
  collectCatalogIssue(supervisorProvider);
  const showRefreshErrorDetail =
    refreshErrorText !== null &&
    (!selectedCatalogIssues.some((p) => p.auth.status === "unauthenticated") ||
      !refreshErrorText.toLowerCase().includes("sign in"));

  const buildSnapshot = (
    overrides?: Partial<{
      readonly members: readonly MemberDraft[];
      readonly supervisor: ModelSelection | null;
      readonly mode: PivotGroupChatExecutionMode;
      readonly maxRounds: number;
      readonly stagnantLimit: number;
      readonly includeSourceContext: boolean;
    }>,
  ): PivotGroupChatConfigSnapshot => {
    const draftMembers = overrides?.members ?? effectiveMembers;
    const sup = overrides?.supervisor !== undefined ? overrides.supervisor : effectiveSupervisor;
    return {
      members: draftMembers.map((m) => {
        const provider = providers.find(
          (p) => String(p.instanceId) === String(m.modelSelection.instanceId),
        );
        return {
          instanceId: String(m.modelSelection.instanceId),
          model: resolveMemberModelSlug(provider, m.modelSelection.model),
        };
      }),
      supervisor: sup ? { instanceId: String(sup.instanceId), model: sup.model } : null,
      mode: overrides?.mode ?? effectiveMode,
      maxRounds: overrides?.maxRounds ?? maxRounds,
      stagnantLimit: overrides?.stagnantLimit ?? stagnantLimit,
      includeSourceContext: overrides?.includeSourceContext ?? includeSourceContext,
    };
  };

  const persistLastConfig = (overrides?: Parameters<typeof buildSnapshot>[0]) => {
    writeLastGroupChatConfig(buildSnapshot(overrides));
  };

  const handleLoadPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    if (!presetId) return;
    const preset = presets.find((p) => p.id === presetId);
    if (!preset) return;
    const seqBase = nextKeySeq;
    const nextMembers: MemberDraft[] = preset.config.members.map((m, idx) => ({
      key: `preset-${seqBase}-${idx}`,
      modelSelection: {
        instanceId: ProviderInstanceId.make(m.instanceId),
        model: m.model,
      },
    }));
    const nextSup = preset.config.supervisor
      ? {
          instanceId: ProviderInstanceId.make(preset.config.supervisor.instanceId),
          model: preset.config.supervisor.model,
        }
      : effectiveSupervisor;
    const nextMode: PivotGroupChatExecutionMode =
      !props.projectId && preset.config.mode === "deep" ? "fast" : preset.config.mode;
    setNextKeySeq((n) => n + nextMembers.length);
    setMembers(nextMembers);
    if (nextSup) setSupervisorSelection(nextSup);
    setMode(nextMode);
    setMaxRounds(preset.config.maxRounds);
    setStagnantLimit(preset.config.stagnantLimit);
    setIncludeSourceContext(props.sourceThreadId ? preset.config.includeSourceContext : false);
    writeLastGroupChatConfig({
      ...preset.config,
      mode: nextMode,
    });
    setPresetNotice(gt`已载入配置「${preset.name}」`);
  };

  const handleOpenSavePreset = () => {
    const selected = presets.find((p) => p.id === selectedPresetId);
    const defaultNames = buildDistinctDisplayNames(effectiveMembers, providers);
    setPresetNameDraft(
      selected?.name ?? `${defaultNames.slice(0, 2).join(" + ")} (${effectiveMembers.length}人)`,
    );
    setIsSavingPreset(true);
    setPresetNotice(null);
  };

  const handleConfirmSavePreset = () => {
    const saved = saveGroupChatPreset(presetNameDraft, buildSnapshot());
    if (!saved) {
      setPresetNotice(gt`请输入配置名称并确保至少选择 2 个成员`);
      return;
    }
    writeLastGroupChatConfig(saved.preset.config);
    setPresets(saved.presets);
    setSelectedPresetId(saved.preset.id);
    setIsSavingPreset(false);
    setPresetNotice(gt`已保存配置「${saved.preset.name}」`);
  };

  const handleDeleteSelectedPreset = () => {
    if (!selectedPresetId) return;
    const target = presets.find((p) => p.id === selectedPresetId);
    const next = deleteGroupChatPreset(selectedPresetId);
    setPresets(next);
    setSelectedPresetId("");
    setPresetNotice(target ? gt`已删除配置「${target.name}」` : gt`已删除配置`);
  };

  const addMember = () => {
    if (effectiveMembers.length >= 6 || providers.length === 0) return;
    const provider = providers[effectiveMembers.length % providers.length]!;
    const nextIdx = nextKeySeq;
    setNextKeySeq((n) => n + 1);
    const nextMembers: MemberDraft[] = [
      ...effectiveMembers,
      {
        key: `mem-${nextIdx}`,
        modelSelection: {
          instanceId: provider.instanceId,
          model: pickBestModelSlug(provider),
        },
      },
    ];
    setMembers(nextMembers);
    persistLastConfig({ members: nextMembers });
  };

  const removeMember = (key: string) => {
    if (effectiveMembers.length <= 2) return;
    const nextMembers = effectiveMembers.filter((m) => m.key !== key);
    setMembers(nextMembers);
    persistLastConfig({ members: nextMembers });
  };

  const updateMemberProvider = (key: string, instanceIdRaw: string) => {
    const provider = providers.find((p) => String(p.instanceId) === instanceIdRaw);
    if (!provider) return;
    const nextMembers = effectiveMembers.map((m) =>
      m.key === key
        ? {
            ...m,
            modelSelection: {
              instanceId: provider.instanceId,
              model: pickBestModelSlug(provider),
            },
          }
        : m,
    );
    setMembers(nextMembers);
    persistLastConfig({ members: nextMembers });
  };

  const updateMemberModel = (key: string, model: string) => {
    const nextMembers = effectiveMembers.map((m) =>
      m.key === key
        ? {
            ...m,
            modelSelection: {
              ...m.modelSelection,
              model,
            },
          }
        : m,
    );
    setMembers(nextMembers);
    persistLastConfig({ members: nextMembers });
  };

  const handleSubmit = async () => {
    if (effectiveMembers.length < 2) {
      setErrorText(gt`至少需要选择 2 个参与讨论的 Agent。`);
      return;
    }
    if (!effectiveSupervisor) {
      setErrorText(gt`暂无可用监督员模型，请先在设置中配置并启用至少一个 Provider。`);
      return;
    }
    setErrorText(null);
    persistLastConfig();
    const displayNames = buildDistinctDisplayNames(effectiveMembers, providers);
    try {
      await props.onCreate({
        ...(props.projectId ? { projectId: props.projectId } : {}),
        ...(props.sourceThreadId ? { sourceThreadId: props.sourceThreadId } : {}),
        includeSourceContext,
        mode: effectiveMode,
        round1Mode: "blind",
        members: effectiveMembers.map((m, idx) => {
          const provider = providers.find(
            (p) => String(p.instanceId) === String(m.modelSelection.instanceId),
          );
          return {
            displayName: displayNames[idx] ?? String(m.modelSelection.instanceId),
            rolePrompt: null,
            modelSelection: {
              ...m.modelSelection,
              model: resolveMemberModelSlug(provider, m.modelSelection.model),
            },
          };
        }),
        supervisor: {
          modelSelection: effectiveSupervisor,
          maxRounds,
          stagnantLimit,
        },
        autoStart: false,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-3.5">
      {props.sourceThreadId ? (
        <div className="flex flex-col gap-1.5 rounded-lg border border-border/80 bg-muted/40 px-3 py-2 text-xs">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="shrink-0 font-medium text-foreground">
              <T>当前主会话：</T>
            </span>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">
              {props.sourceThreadTitle ?? props.sourceThreadId}
            </span>
            {props.projectTitle ? (
              <Badge variant="outline" size="sm" className="shrink-0">
                {props.projectTitle}
              </Badge>
            ) : null}
          </div>
          <label className="flex w-fit cursor-pointer items-center gap-1.5 text-muted-foreground">
            <input
              type="checkbox"
              checked={includeSourceContext}
              onChange={(e) => {
                setIncludeSourceContext(e.target.checked);
                persistLastConfig({ includeSourceContext: e.target.checked });
              }}
              className="accent-primary"
            />
            <T>携带最近对话上下文</T>
          </label>
        </div>
      ) : null}

      <div className="space-y-1.5 rounded-lg border border-border/75 bg-muted/25 px-2.5 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label={gt`载入已保存配置`}
            value={selectedPresetId}
            disabled={presets.length === 0}
            onChange={(e) => handleLoadPreset(e.target.value)}
            className="h-7 min-w-0 flex-1 truncate rounded-md border border-border bg-background px-2 text-xs text-foreground disabled:cursor-not-allowed disabled:opacity-60"
          >
            <option value="">
              {presets.length > 0 ? gt`载入已保存配置（${presets.length}）…` : gt`暂无已保存配置`}
            </option>
            {presets.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.name} ({preset.config.members.length}人)
              </option>
            ))}
          </select>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={providers.length === 0}
            onClick={handleOpenSavePreset}
          >
            <SaveIcon className="size-3.5" />
            <T>保存配置</T>
          </Button>
          {selectedPresetId ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`删除已选配置`}
                    onClick={handleDeleteSelectedPreset}
                  />
                }
              >
                <Trash2Icon className="size-3.5 text-muted-foreground" />
              </TooltipTrigger>
              <TooltipPopup>
                <T>删除已选配置</T>
              </TooltipPopup>
            </Tooltip>
          ) : null}
        </div>
        {isSavingPreset ? (
          <div className="flex items-center gap-1.5 pt-0.5">
            <input
              type="text"
              value={presetNameDraft}
              onChange={(e) => setPresetNameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleConfirmSavePreset();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setIsSavingPreset(false);
                }
              }}
              placeholder={gt`输入配置名称（同名将覆盖更新）`}
              className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus:outline-none"
            />
            <Button type="button" size="xs" onClick={handleConfirmSavePreset}>
              <T>保存</T>
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => setIsSavingPreset(false)}
            >
              <T>取消</T>
            </Button>
          </div>
        ) : null}
        {presetNotice ? <div className="text-2xs text-muted-foreground">{presetNotice}</div> : null}
      </div>

      <div className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <span className="block text-xs font-medium text-foreground">
              <T>选择参与 Agent 与模型（2–6 个）</T>
            </span>
            <span className="block text-2xs text-muted-foreground">
              <T>各成员均以理性客观视角就事论事分析，无需预设身份，创建后即可直接发消息。</T>
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {canRefreshProviders ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="outline"
                      disabled={providers.length === 0 || refreshingInstanceIds.size > 0}
                      aria-label={gt`刷新可用模型列表`}
                      onClick={() => void refreshProviderModels()}
                    />
                  }
                >
                  <RefreshCwIcon className="size-3" />
                </TooltipTrigger>
                <TooltipPopup>
                  <T>刷新各 Agent 可用模型列表</T>
                </TooltipPopup>
              </Tooltip>
            ) : null}
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={effectiveMembers.length >= 6 || providers.length === 0}
              onClick={addMember}
            >
              <PlusIcon className="size-3.5" />
              <T>添加</T>
            </Button>
          </div>
        </div>

        {providers.length === 0 ? (
          <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-muted-foreground">
            <T>当前环境暂无可用 Agent / Provider，请先在设置中启用至少一个 Provider。</T>
          </div>
        ) : (
          <div className="space-y-1.5">
            {effectiveMembers.map((member, idx) => {
              const selectedProvider =
                providers.find(
                  (p) => String(p.instanceId) === String(member.modelSelection.instanceId),
                ) ?? providers[0]!;
              const resolvedModel = resolveMemberModelSlug(
                selectedProvider,
                member.modelSelection.model,
              );
              const isRefreshingRow = refreshingInstanceIds.has(
                String(selectedProvider.instanceId),
              );
              const modelPool =
                selectedProvider.models.length > 0
                  ? selectedProvider.models
                  : [
                      {
                        slug: resolvedModel,
                        name: isRefreshingRow
                          ? gt`正在拉取模型列表…`
                          : selectedProvider.auth.status === "unauthenticated"
                            ? gt`未登录（需在设置中登录）`
                            : resolvedModel,
                      },
                    ];
              return (
                <div
                  key={member.key}
                  className="flex items-center gap-1.5 rounded-lg border border-border/80 bg-card/50 px-2 py-1.5"
                >
                  <span className="w-5 shrink-0 text-center text-2xs font-medium text-muted-foreground">
                    #{idx + 1}
                  </span>
                  <select
                    aria-label={gt`Agent 提供商`}
                    value={String(selectedProvider.instanceId)}
                    onChange={(e) => {
                      const p = providers.find(
                        (item) => String(item.instanceId) === e.target.value,
                      );
                      updateMemberProvider(member.key, e.target.value);
                      if (p && needsRuntimeModelCatalog(p)) {
                        void refreshProviderModels(p.instanceId);
                      }
                    }}
                    className="h-7 w-28 shrink-0 truncate rounded-md border border-border bg-background px-2 text-xs text-foreground"
                  >
                    {providers.map((p) => (
                      <option key={String(p.instanceId)} value={String(p.instanceId)}>
                        {formatProviderLabel(p)}
                        {!p.installed ? ` (${gt`未检测到`})` : ""}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={gt`Agent 模型`}
                    value={resolvedModel}
                    onChange={(e) => updateMemberModel(member.key, e.target.value)}
                    className="h-7 min-w-0 flex-1 truncate rounded-md border border-border bg-background px-2 text-xs text-foreground"
                  >
                    {modelPool.map((m) => (
                      <option key={m.slug} value={m.slug}>
                        {m.name || m.slug}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    className="shrink-0"
                    disabled={effectiveMembers.length <= 2}
                    aria-label={gt`移除成员`}
                    onClick={() => removeMember(member.key)}
                  >
                    <Trash2Icon className="size-3.5 text-muted-foreground" />
                  </Button>
                </div>
              );
            })}
          </div>
        )}
        {selectedCatalogIssues.length > 0 || showRefreshErrorDetail ? (
          <div className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-2xs text-foreground">
            <div className="min-w-0 flex-1 space-y-1">
              {selectedCatalogIssues.map((provider) => (
                <div key={String(provider.instanceId)}>
                  <span className="font-medium">{formatProviderLabel(provider)}：</span>
                  <span className="text-muted-foreground">
                    {provider.auth.status === "unauthenticated"
                      ? gt`当前环境尚未登录，无法获取模型列表。请前往「设置 → Provider」完成该环境的登录。`
                      : (provider.message ?? gt`暂时无法获取可用模型列表。`)}
                  </span>
                </div>
              ))}
              {showRefreshErrorDetail && refreshErrorText ? (
                <div className="text-muted-foreground">{refreshErrorText}</div>
              ) : null}
            </div>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                props.onCancel?.();
                void navigate({ to: "/settings/providers" });
              }}
            >
              <T>前往设置登录</T>
            </Button>
          </div>
        ) : null}
      </div>

      <div className={props.compact ? "space-y-2.5" : "grid gap-3 sm:grid-cols-2"}>
        <div className="space-y-1.5 rounded-lg border border-border/80 bg-card/40 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-foreground">
              <T>中立监督员模型</T>
            </span>
            <span className="text-3xs text-muted-foreground">
              <T>只判增量，用表格/图示总结</T>
            </span>
          </div>
          {effectiveSupervisor && supervisorProvider ? (
            <div className="flex items-center gap-2">
              <select
                aria-label={gt`监督员提供商`}
                value={String(effectiveSupervisor.instanceId)}
                onChange={(e) => {
                  const p = providers.find((item) => String(item.instanceId) === e.target.value);
                  if (!p) return;
                  const nextSup = {
                    instanceId: p.instanceId,
                    model: pickBestModelSlug(p, true),
                  };
                  setSupervisorSelection(nextSup);
                  persistLastConfig({ supervisor: nextSup });
                  if (needsRuntimeModelCatalog(p)) {
                    void refreshProviderModels(p.instanceId);
                  }
                }}
                className="h-7 w-28 shrink-0 truncate rounded-md border border-border bg-background px-2 text-xs text-foreground"
              >
                {providers.map((p) => (
                  <option key={String(p.instanceId)} value={String(p.instanceId)}>
                    {formatProviderLabel(p)}
                  </option>
                ))}
              </select>
              <select
                aria-label={gt`监督员模型`}
                value={effectiveSupervisor.model}
                onChange={(e) => {
                  const nextSup = {
                    ...effectiveSupervisor,
                    model: e.target.value,
                  };
                  setSupervisorSelection(nextSup);
                  persistLastConfig({ supervisor: nextSup });
                }}
                className="h-7 min-w-0 flex-1 truncate rounded-md border border-border bg-background px-2 text-xs text-foreground"
              >
                {(supervisorProvider.models.length > 0
                  ? supervisorProvider.models
                  : [
                      {
                        slug: effectiveSupervisor.model,
                        name: refreshingInstanceIds.has(String(supervisorProvider.instanceId))
                          ? gt`正在拉取模型列表…`
                          : supervisorProvider.auth.status === "unauthenticated"
                            ? gt`未登录（需在设置中登录）`
                            : effectiveSupervisor.model,
                      },
                    ]
                ).map((m) => (
                  <option key={m.slug} value={m.slug}>
                    {m.name || m.slug}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>

        <div className="space-y-1.5 rounded-lg border border-border/80 bg-card/40 p-2.5">
          <span className="block text-xs font-medium text-foreground">
            <T>分析模式</T>
          </span>
          <div className="flex gap-1.5">
            <button
              type="button"
              disabled={!props.projectId}
              onClick={() => {
                setMode("deep");
                persistLastConfig({ mode: "deep" });
              }}
              className={`flex-1 cursor-pointer rounded-md border px-2 py-1 text-left text-2xs transition ${
                effectiveMode === "deep"
                  ? "border-primary bg-primary/10 font-medium text-foreground"
                  : "border-border/70 bg-background text-muted-foreground hover:text-foreground"
              } disabled:cursor-not-allowed disabled:opacity-45`}
            >
              <div>
                <T>深度代码实证</T>
              </div>
              <div className="text-3xs opacity-75">
                <T>只读 Plan 查文件举证</T>
              </div>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("fast");
                persistLastConfig({ mode: "fast" });
              }}
              className={`flex-1 cursor-pointer rounded-md border px-2 py-1 text-left text-2xs transition ${
                effectiveMode === "fast"
                  ? "border-primary bg-primary/10 font-medium text-foreground"
                  : "border-border/70 bg-background text-muted-foreground hover:text-foreground"
              }`}
            >
              <div>
                <T>快速推演</T>
              </div>
              <div className="text-3xs opacity-75">
                <T>多模态直接讨论推理</T>
              </div>
            </button>
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-border/70 bg-muted/20">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="flex w-full cursor-pointer items-center justify-between px-3 py-1.5 text-2xs font-medium text-muted-foreground hover:text-foreground"
        >
          <span>
            <T>
              高级设置（最多 <Var>{maxRounds}</Var> 轮 · 连续 <Var>{stagnantLimit}</Var>{" "}
              轮无增量叫停）
            </T>
          </span>
          {showAdvanced ? (
            <ChevronDownIcon className="size-3.5" />
          ) : (
            <ChevronRightIcon className="size-3.5" />
          )}
        </button>
        {showAdvanced ? (
          <div
            className={
              props.compact
                ? "space-y-2.5 border-t border-border/60 p-2.5 text-xs"
                : "grid gap-3 border-t border-border/60 p-3 text-xs sm:grid-cols-3"
            }
          >
            <div className="space-y-1">
              <span className="block font-medium text-foreground">
                <T>发言顺序机制</T>
              </span>
              <div className="rounded-md border border-border/70 bg-background/70 px-2 py-1.5 text-2xs leading-relaxed text-muted-foreground">
                <T>
                  第 1 轮全员盲答并发（互不可见）；第 2 轮起采用随机轮换（N → N-1 → … → 1 公平循环）
                </T>
              </div>
            </div>
            <div className="space-y-1">
              <span className="block font-medium text-foreground">
                <T>最大轮次上限</T>
              </span>
              <div className="flex flex-wrap gap-1">
                {ROUND_PRESETS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => {
                      setMaxRounds(n);
                      persistLastConfig({ maxRounds: n });
                    }}
                    className={`cursor-pointer rounded border px-2 py-0.5 text-2xs ${
                      maxRounds === n
                        ? "border-primary bg-primary/15 font-medium text-foreground"
                        : "border-border bg-background text-muted-foreground"
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <span className="block font-medium text-foreground">
                <T>无增量叫停阈值</T>
              </span>
              <select
                value={stagnantLimit}
                onChange={(e) => {
                  const nextLimit = Number(e.target.value);
                  setStagnantLimit(nextLimit);
                  persistLastConfig({ stagnantLimit: nextLimit });
                }}
                className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs"
              >
                <option value={2}>{gt`连续 2 轮无新观点/实证即叫停（推荐）`}</option>
                <option value={3}>{gt`连续 3 轮无增量叫停`}</option>
                <option value={4}>{gt`连续 4 轮无增量叫停`}</option>
              </select>
            </div>
          </div>
        ) : null}
      </div>

      {errorText ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs break-words whitespace-pre-wrap text-destructive"
        >
          {errorText}
        </div>
      ) : null}

      <div className="flex items-center justify-end gap-2 pt-1">
        {props.onCancel ? (
          <Button type="button" size="sm" variant="outline" onClick={props.onCancel}>
            <T>取消</T>
          </Button>
        ) : null}
        <Button
          type="button"
          size={props.compact ? "sm" : "default"}
          disabled={props.isSubmitting || providers.length === 0}
          onClick={() => void handleSubmit()}
        >
          <UsersIcon className="size-3.5" />
          {props.isSubmitting ? <T>创建中…</T> : <T>进入群聊</T>}
        </Button>
      </div>
    </div>
  );
}

export interface PivotGroupChatCreateDialogProps {
  readonly open: boolean;
  readonly environmentId: EnvironmentId | null;
  readonly projectId: string | null;
  readonly projectTitle: string | null;
  readonly sourceThreadId: string | null;
  readonly sourceThreadTitle: string | null;
  readonly isSubmitting: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreate: (input: PivotGroupChatCreateInput) => Promise<void>;
}

export function PivotGroupChatCreateDialog(props: PivotGroupChatCreateDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup className="max-w-2xl">
        {props.open ? (
          <>
            <DialogHeader>
              <DialogTitle>
                <span className="flex items-center gap-2">
                  <UsersIcon className="size-4 text-pivot-accent" />
                  <T>拉多 Agent 群聊</T>
                </span>
              </DialogTitle>
              <DialogDescription>
                <T>
                  选好参与讨论的 Agent
                  与模型即可进群，进群后直接发文字、图片、文件或画板绘图开始讨论。
                </T>
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <PivotGroupChatQuickCreate
                environmentId={props.environmentId}
                projectId={props.projectId}
                projectTitle={props.projectTitle}
                sourceThreadId={props.sourceThreadId}
                sourceThreadTitle={props.sourceThreadTitle}
                isSubmitting={props.isSubmitting}
                onCancel={() => props.onOpenChange(false)}
                onCreate={props.onCreate}
              />
            </DialogPanel>
            <DialogFooter />
          </>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}
