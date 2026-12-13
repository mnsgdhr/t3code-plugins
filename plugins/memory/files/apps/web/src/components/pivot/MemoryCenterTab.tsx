import type {
  PivotCuratorDecisionAction,
  PivotCuratorRun,
  PivotCuratorStatus,
  PivotCuratorUpdateConfigInput,
  PivotMemoryCategory,
  PivotMemoryExtractProjectResult,
  PivotMemoryImportExternalResult,
  PivotMemoryItem,
  PivotMemoryPromoteToSkillResult,
  PivotMemoryRecallPreviewResult,
  PivotMemoryRuleFile,
  PivotMemorySaveInput,
  PivotMemoryScanExternalResult,
  PivotMemoryScope,
  PivotMemorySourceAgent,
  PivotMemoryStatus,
  PivotMemoryTier,
  ServerProvider,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  AlertTriangleIcon,
  ArrowUpDownIcon,
  BotIcon,
  CalendarIcon,
  CheckIcon,
  CompassIcon,
  DownloadIcon,
  EyeIcon,
  FileTextIcon,
  FolderGit2Icon,
  GlobeIcon,
  LayersIcon,
  PinIcon,
  PlusIcon,
  RefreshCwIcon,
  SaveIcon,
  SearchIcon,
  Trash2Icon,
  Wand2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { MemoryDetailDrawer } from "./MemoryDetailDrawer";

const CATEGORY_LABELS: Record<PivotMemoryCategory, string> = {
  fact: "项目知识与实现",
  pitfall: "踩坑与排错",
  decision: "架构决策",
  constraint: "硬性红线",
  preference: "个人偏好",
};

const SOURCE_AGENT_LABELS: Record<PivotMemorySourceAgent, string> = {
  pivot: "Pivot 原生",
  codex: "Codex",
  claude: "Claude",
  antigravity: "Antigravity",
  project_file: "仓库规则",
};

const CURATOR_ACTION_LABELS: Record<PivotCuratorDecisionAction, string> = {
  adopt: "自动采纳",
  merge: "融合更新",
  promote_skill: "升格技能",
  reject: "已驳回",
  defer: "暂留待审",
};

type CategoryFilterMode = "all" | "fact" | "pitfall" | "rules" | "preference" | "pending";
type ScopeFilterMode = "all" | "current" | "global";

function NewMemoryEditorCard({
  projectId,
  projectName,
  isBusy,
  onSave,
  onCancel,
}: {
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly isBusy: boolean;
  readonly onSave: (input: PivotMemorySaveInput) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const [category, setCategory] = useState<PivotMemoryCategory>("fact");
  const [tier, setTier] = useState<PivotMemoryTier>(projectId ? "L3_episodic" : "L1_global");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [customProjectName, setCustomProjectName] = useState(projectName ?? "");
  const [tagsRaw, setTagsRaw] = useState("");
  const [content, setContent] = useState("");
  const [pinned, setPinned] = useState(false);

  const scope: PivotMemoryScope = tier === "L1_global" || !projectId ? "global" : "project";
  const canSave = title.trim().length > 0 && content.trim().length > 0 && !isBusy;

  return (
    <div
      data-testid="pivot-memory-editor"
      className="rounded-2xl border border-pivot-accent/45 bg-card/95 p-4 shadow-md"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm font-semibold text-foreground">
          <T>新建记忆文档（同步写入本地 .md 归档与检索库）</T>
        </div>
        <Button type="button" size="icon-xs" variant="ghost" onClick={onCancel}>
          <XIcon className="size-3.5" />
        </Button>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <div>
          <label className="block text-2xs font-medium text-muted-foreground">
            <T>记忆类型</T>
          </label>
          <select
            aria-label={gt`记忆类型`}
            value={category}
            onChange={(event) => {
              const nextCat = event.target.value as PivotMemoryCategory;
              setCategory(nextCat);
              if (nextCat === "preference") {
                setTier("L1_global");
              } else if (nextCat === "constraint" || nextCat === "decision") {
                setTier(projectId ? "L2_project" : "L1_global");
              }
            }}
            className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-pivot-accent"
          >
            {(Object.keys(CATEGORY_LABELS) as Array<PivotMemoryCategory>).map((cat) => (
              <option key={cat} value={cat}>
                {CATEGORY_LABELS[cat]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-2xs font-medium text-muted-foreground">
            <T>分发策略</T>
          </label>
          <select
            aria-label={gt`分发策略`}
            value={tier}
            onChange={(event) => setTier(event.target.value as PivotMemoryTier)}
            className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-pivot-accent"
          >
            <option value="L3_episodic">{gt`按需语义召回（省 Token，适合具体知识/踩坑）`}</option>
            {projectId ? (
              <option value="L2_project">{gt`当前项目对话常驻（适合项目核心架构/红线）`}</option>
            ) : null}
            <option value="L1_global">{gt`全局全项目常驻（适合个人偏好/全局红线）`}</option>
          </select>
        </div>

        <div className="flex items-end pb-1">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs">
            <Switch checked={pinned} onCheckedChange={setPinned} />
            <span>
              <T>置顶高优注入</T>
            </span>
          </label>
        </div>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-2xs font-medium text-muted-foreground">
            <T>记忆标题</T>
          </label>
          <input
            type="text"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={gt`如：GPTokens Stripe 钱包动态支付方式修复`}
            className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-pivot-accent"
          />
        </div>
        <div>
          <label className="block text-2xs font-medium text-muted-foreground">
            <T>所属项目（可选）</T>
          </label>
          <input
            type="text"
            value={customProjectName}
            onChange={(event) => setCustomProjectName(event.target.value)}
            placeholder={gt`如 demoportal、newssite、pivot`}
            className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-pivot-accent"
          />
        </div>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-2xs font-medium text-muted-foreground">
            <T>一句话摘要（留空则自动提炼）</T>
          </label>
          <input
            type="text"
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
            placeholder={gt`简述这条记忆记录的核心结论`}
            className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-pivot-accent"
          />
        </div>
        <div>
          <label className="block text-2xs font-medium text-muted-foreground">
            <T>标签（英文逗号分隔，留空自动生成）</T>
          </label>
          <input
            type="text"
            value={tagsRaw}
            onChange={(event) => setTagsRaw(event.target.value)}
            placeholder={gt`如 支付与计费, Stripe, 排错复盘`}
            className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-pivot-accent"
          />
        </div>
      </div>

      <div className="mt-3">
        <label className="block text-2xs font-medium text-muted-foreground">
          <T>详细记录（支持完整 Markdown，记录背景、根因、做法与验证结论）</T>
        </label>
        <textarea
          rows={5}
          value={content}
          onChange={(event) => setContent(event.target.value)}
          placeholder={gt`填写详细技术上下文、实现方案、踩坑原因与排查结论…`}
          className="mt-1 w-full rounded-xl border border-border bg-background p-2.5 font-mono text-xs leading-relaxed text-foreground outline-none focus:border-pivot-accent"
        />
      </div>

      <div className="mt-3 flex items-center justify-end gap-2">
        <Button type="button" size="xs" variant="ghost" onClick={onCancel}>
          <T>取消</T>
        </Button>
        <Button
          type="button"
          size="xs"
          variant="default"
          data-testid="pivot-memory-save-btn"
          disabled={!canSave}
          onClick={() =>
            onSave({
              scope,
              projectId: scope === "project" ? projectId : null,
              projectName: customProjectName.trim() || null,
              tier,
              category,
              title: title.trim(),
              summary: summary.trim(),
              content: content.trim(),
              tags: tagsRaw
                .split(",")
                .map((t) => t.trim())
                .filter(Boolean),
              status: "active",
              pinned,
            })
          }
        >
          <SaveIcon className="size-3" />
          <T>保存为记忆文档</T>
        </Button>
      </div>
    </div>
  );
}

export function MemoryCenterTab({
  memories,
  providers,
  projectId,
  projectName,
  projectCwd,
  ruleFiles,
  externalScan,
  curatorStatus,
  isBusy,
  lastImportResult,
  lastPromotedResult,
  lastExtractResult,
  recallPreviewResult,
  onSaveMemory,
  onUpdateStatus,
  onDeleteMemory,
  onImportExternalMemories,
  onUpdateCuratorConfig,
  onRunCurator,
  onPromoteToSkill,
  onRecallPreview,
  onExtractProject,
  onSyncProjectRules,
  onOpenThread,
  onJumpToSkillsTab,
}: {
  readonly memories: ReadonlyArray<PivotMemoryItem>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly projectCwd: string | null;
  readonly ruleFiles: ReadonlyArray<PivotMemoryRuleFile>;
  readonly externalScan: PivotMemoryScanExternalResult | null;
  readonly curatorStatus: PivotCuratorStatus | null;
  readonly isBusy: boolean;
  readonly lastImportResult: PivotMemoryImportExternalResult | null;
  readonly lastPromotedResult: PivotMemoryPromoteToSkillResult | null;
  readonly lastExtractResult: PivotMemoryExtractProjectResult | null;
  readonly recallPreviewResult: PivotMemoryRecallPreviewResult | null;
  readonly onSaveMemory: (input: PivotMemorySaveInput) => void;
  readonly onUpdateStatus: (
    id: string,
    patch: { readonly status?: PivotMemoryStatus; readonly pinned?: boolean },
  ) => void;
  readonly onDeleteMemory: (id: string) => void;
  readonly onImportExternalMemories: () => void;
  readonly onUpdateCuratorConfig: (input: PivotCuratorUpdateConfigInput) => void;
  readonly onRunCurator: () => void;
  readonly onPromoteToSkill: (memory: PivotMemoryItem, customSkillName?: string) => void;
  readonly onRecallPreview: (query: string, includeAllProjects: boolean) => void;
  readonly onExtractProject: () => void;
  readonly onSyncProjectRules: (direction: "import_from_agents_md" | "export_to_agents_md") => void;
  readonly onOpenThread: (threadId: string) => void;
  readonly onJumpToSkillsTab: () => void;
}) {
  const gt = useGT();
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilterMode>("all");
  const [scopeFilter, setScopeFilter] = useState<ScopeFilterMode>("all");
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<"date" | "hits">("date");
  const [search, setSearch] = useState("");
  const [creatingNew, setCreatingNew] = useState(false);
  const [showRulesPanel, setShowRulesPanel] = useState(false);
  const [selectedMemoryId, setSelectedMemoryId] = useState<string | null>(null);
  const [recallQuery, setRecallQuery] = useState("");
  const [recallAllProjects, setRecallAllProjects] = useState(true);
  const [showRawInjection, setShowRawInjection] = useState(false);
  const [expandedCuratorRunId, setExpandedCuratorRunId] = useState<string | null>(null);

  const readyModelOptions: Array<{
    readonly value: string;
    readonly label: string;
    readonly instanceId: string;
    readonly modelSlug: string;
  }> = [];
  for (const provider of providers) {
    if (
      !provider.enabled ||
      !provider.installed ||
      provider.auth.status === "unauthenticated" ||
      provider.status === "error"
    ) {
      continue;
    }
    const providerLabel = provider.displayName || String(provider.driver);
    for (const model of provider.models) {
      if (model.supportsTextGeneration === false) continue;
      readyModelOptions.push({
        value: `${String(provider.instanceId)}::${model.slug}`,
        label: `${providerLabel} · ${model.name || model.slug}`,
        instanceId: String(provider.instanceId),
        modelSlug: model.slug,
      });
    }
  }
  const curatorConfig = curatorStatus?.config ?? null;
  const recentCuratorRuns: ReadonlyArray<PivotCuratorRun> = curatorStatus?.recentRuns ?? [];
  const latestCuratorRun = recentCuratorRuns[0] ?? null;
  const selectedCuratorModelValue =
    curatorConfig?.selectionMode === "custom" &&
    curatorConfig.providerInstanceId &&
    curatorConfig.modelSlug
      ? `${curatorConfig.providerInstanceId}::${curatorConfig.modelSlug}`
      : "auto_strongest";

  const selectedMemory = selectedMemoryId
    ? (memories.find((m) => m.id === selectedMemoryId) ?? null)
    : null;

  const pendingCount = memories.filter((m) => m.status === "pending").length;
  const factCount = memories.filter((m) => m.category === "fact").length;
  const pitfallCount = memories.filter((m) => m.category === "pitfall").length;
  const promotedCount = memories.filter((m) => Boolean(m.promotedSkillName)).length;

  // Build tag/project filter pills sorted by frequency
  const tagCounts = new Map<string, number>();
  for (const item of memories) {
    for (const rawTag of item.tags) {
      const clean = rawTag.trim();
      if (!clean) continue;
      tagCounts.set(clean, (tagCounts.get(clean) ?? 0) + 1);
    }
  }
  const topTagPills = Array.from(tagCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 16);
  const activeSelectedTag = selectedTag && tagCounts.has(selectedTag) ? selectedTag : null;

  const normalizedSearch = search.trim().toLowerCase();
  const filtered = memories
    .filter((item) => {
      if (categoryFilter === "pending") {
        if (item.status !== "pending") return false;
      } else if (categoryFilter === "rules") {
        if (item.category !== "decision" && item.category !== "constraint") return false;
      } else if (categoryFilter !== "all") {
        if (item.category !== categoryFilter) return false;
      }

      if (scopeFilter === "current") {
        const matchesProj =
          (projectId && item.projectId === projectId) ||
          (projectName && item.projectName?.toLowerCase() === projectName.toLowerCase());
        if (!matchesProj) return false;
      } else if (scopeFilter === "global") {
        if (item.scope !== "global") return false;
      }

      if (activeSelectedTag && !item.tags.includes(activeSelectedTag)) return false;

      if (!normalizedSearch) return true;
      return (
        item.title.toLowerCase().includes(normalizedSearch) ||
        item.summary.toLowerCase().includes(normalizedSearch) ||
        item.content.toLowerCase().includes(normalizedSearch) ||
        (item.projectName?.toLowerCase().includes(normalizedSearch) ?? false) ||
        item.tags.some((t) => t.toLowerCase().includes(normalizedSearch))
      );
    })
    .toSorted((a, b) => {
      if (sortBy === "hits") {
        return b.hitCount - a.hitCount || b.recordedAt.localeCompare(a.recordedAt);
      }
      return b.recordedAt.localeCompare(a.recordedAt) || Number(b.pinned) - Number(a.pinned);
    });

  const handleOpenMemoryFromRecall = (item: PivotMemoryItem) => {
    setSelectedMemoryId(item.id);
  };

  const tokenPercent = recallPreviewResult
    ? Math.min(
        100,
        Math.round(
          (recallPreviewResult.totalEstimatedTokens /
            Math.max(1, recallPreviewResult.tokenBudget)) *
            100,
        ),
      )
    : 0;

  return (
    <div className="space-y-4">
      {/* 1. Memory Vault Summary KPIs */}
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-border/80 bg-card/85 px-4 py-3">
          <div className="text-3xs font-medium text-muted-foreground">
            <T>记忆文档总数（MD + SQLite）</T>
          </div>
          <div className="mt-1 text-xl font-semibold text-foreground tabular-nums">
            {memories.length}
          </div>
          <div className="mt-0.5 text-3xs text-muted-foreground">
            <T>按日期归档在 ~/.t3/memories</T>
          </div>
        </div>
        <div className="rounded-2xl border border-border/80 bg-card/85 px-4 py-3">
          <div className="text-3xs font-medium text-muted-foreground">
            <T>项目知识与实现细节</T>
          </div>
          <div className="mt-1 text-xl font-semibold text-foreground tabular-nums">{factCount}</div>
          <div className="mt-0.5 text-3xs text-muted-foreground">
            <T>随时回溯过往项目是怎么做的</T>
          </div>
        </div>
        <div className="rounded-2xl border border-border/80 bg-card/85 px-4 py-3">
          <div className="text-3xs font-medium text-muted-foreground">
            <T>踩坑排查与经验教训</T>
          </div>
          <div className="mt-1 text-xl font-semibold text-foreground tabular-nums">
            {pitfallCount}
          </div>
          <div className="mt-0.5 text-3xs text-muted-foreground">
            <T>沉淀根因分析，避免不同 Agent 重复踩坑</T>
          </div>
        </div>
        <div className="rounded-2xl border border-border/80 bg-card/85 px-4 py-3">
          <div className="text-3xs font-medium text-muted-foreground">
            <T>已升格 Skill / 待审阅草稿</T>
          </div>
          <div className="mt-1 text-xl font-semibold text-foreground tabular-nums">
            {promotedCount} / {pendingCount}
          </div>
          <div className="mt-0.5 text-3xs text-muted-foreground">
            <T>把反复用到的经验直接固化成 Skill</T>
          </div>
        </div>
      </div>

      {/* 2. Autonomous Experience Curator Agent Panel */}
      <div
        data-testid="pivot-curator-panel"
        className="space-y-3 rounded-2xl border border-pivot-accent/40 bg-card/90 p-4 shadow-xs"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-foreground">
              <BotIcon className="size-4 text-pivot-accent" />
              <T>专属经验提炼审阅官 Agent（全自动评估与采纳）</T>
              {curatorConfig ? (
                <span className="rounded-full border border-pivot-accent/40 bg-pivot-accent/12 px-2 py-0.5 text-3xs font-medium text-pivot-accent">
                  {curatorConfig.resolvedAgentLabel}
                </span>
              ) : null}
            </div>
            <p className="text-2xs text-muted-foreground">
              <T>
                默认优先选用你智能路由中配置的高性价比主力模型（额度耗尽自动切换备用），对照你全部现有
                Skill 与历史记忆评估每条新经验的去留、融合或升格，直接自动采纳生效。
              </T>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={gt`选择经验提炼审阅官 Agent`}
              data-testid="pivot-curator-model-select"
              value={selectedCuratorModelValue}
              disabled={isBusy}
              onChange={(event) => {
                const raw = event.target.value;
                if (raw === "auto_strongest") {
                  onUpdateCuratorConfig({
                    selectionMode: "auto_strongest",
                    providerInstanceId: null,
                    modelSlug: null,
                  });
                  return;
                }
                const matched = readyModelOptions.find((opt) => opt.value === raw);
                if (matched) {
                  onUpdateCuratorConfig({
                    selectionMode: "custom",
                    providerInstanceId: matched.instanceId,
                    modelSlug: matched.modelSlug,
                  });
                }
              }}
              className="h-8 max-w-60 rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-pivot-accent"
            >
              <option value="auto_strongest">{gt`跟随智能路由优选模型（推荐）`}</option>
              {readyModelOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <Button
              type="button"
              size="xs"
              variant="default"
              data-testid="pivot-curator-run-btn"
              disabled={isBusy || memories.length === 0}
              onClick={onRunCurator}
            >
              <BotIcon className="size-3" />
              <T>召唤审阅官自动评估</T>
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-5 border-t border-border/60 pt-2.5 text-2xs">
          <label className="inline-flex cursor-pointer items-center gap-2">
            <Switch
              checked={curatorConfig?.autoCurateEnabled ?? true}
              disabled={isBusy}
              onCheckedChange={(checked) => onUpdateCuratorConfig({ autoCurateEnabled: checked })}
            />
            <span className="text-foreground/90">
              <T>对话完成后自动提炼并自动裁决入库</T>
            </span>
          </label>

          <label className="inline-flex cursor-pointer items-center gap-2">
            <Switch
              checked={curatorConfig?.autoPromoteSkills ?? false}
              disabled={isBusy}
              onCheckedChange={(checked) => onUpdateCuratorConfig({ autoPromoteSkills: checked })}
            />
            <span className="text-foreground/90">
              <T>高价值重复流程自动升格为 Skill</T>
            </span>
          </label>
        </div>

        {/* Audit log */}
        {recentCuratorRuns.length > 0 && latestCuratorRun
          ? (() => {
              const deferredCount = latestCuratorRun.decisions.filter(
                (d) => d.action === "defer",
              ).length;
              const isFallbackRun =
                latestCuratorRun.agentLabel.includes("降级") ||
                latestCuratorRun.agentLabel.includes("规则评估");

              return (
                <div
                  data-testid="pivot-curator-runs"
                  className="space-y-2 rounded-xl border border-border/75 bg-background/70 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-2xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">
                        <T>最近自动评估裁决记录</T>
                      </span>
                      <span
                        className={cn(
                          "rounded-md px-1.5 py-0.5 text-3xs",
                          isFallbackRun
                            ? "bg-warning/15 text-warning-foreground"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        {latestCuratorRun.agentLabel}
                      </span>
                      <span className="text-3xs text-muted-foreground tabular-nums">
                        {latestCuratorRun.createdAt.slice(0, 16).replace("T", " ")}
                      </span>
                    </div>
                    <div className="text-3xs text-muted-foreground tabular-nums">
                      <T>
                        评估 <Var>{latestCuratorRun.analyzedCount}</Var> · 自动采纳{" "}
                        <Var>{latestCuratorRun.adoptedCount}</Var> · 融合{" "}
                        <Var>{latestCuratorRun.mergedCount}</Var> · 升格 Skill{" "}
                        <Var>{latestCuratorRun.promotedSkillCount}</Var> · 驳回{" "}
                        <Var>{latestCuratorRun.rejectedCount}</Var>
                      </T>
                      {deferredCount > 0 ? (
                        <>
                          {" · "}
                          <T>
                            暂留待审 <Var>{deferredCount}</Var>
                          </T>
                        </>
                      ) : null}
                    </div>
                  </div>

                  {isFallbackRun ? (
                    <div
                      data-testid="pivot-curator-fallback-banner"
                      className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-2.5 py-2 text-2xs text-warning-foreground"
                    >
                      <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                      <span>
                        <T>
                          当前记录触发了「降级保守规则评估」：大模型未成功返回合法裁决，因此新经验已暂留待审、未自动入库，待大模型恢复后将自动重审。
                        </T>
                      </span>
                    </div>
                  ) : null}

                  <p className="text-xs leading-relaxed text-foreground/90">
                    {latestCuratorRun.summary}
                  </p>

                  {latestCuratorRun.decisions.length > 0 ? (
                    <div className="space-y-1.5 pt-1">
                      {(expandedCuratorRunId === latestCuratorRun.runId
                        ? latestCuratorRun.decisions
                        : latestCuratorRun.decisions.slice(0, 4)
                      ).map((dec) => (
                        <div
                          key={`${latestCuratorRun.runId}:${dec.action}:${dec.title}:${dec.targetMemoryId ?? dec.sourceMemoryIds.join(",")}`}
                          className="rounded-lg border border-border/70 bg-card/85 px-2.5 py-2 text-3xs"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={cn(
                                "rounded-full px-1.5 py-0.5 font-semibold",
                                dec.action === "adopt"
                                  ? "bg-success/15 text-success-foreground"
                                  : dec.action === "promote_skill"
                                    ? "bg-pivot-accent/15 text-pivot-accent"
                                    : dec.action === "merge"
                                      ? "bg-info/15 text-info-foreground"
                                      : dec.action === "defer"
                                        ? "bg-warning/15 text-warning-foreground"
                                        : "bg-muted text-muted-foreground",
                              )}
                            >
                              {CURATOR_ACTION_LABELS[dec.action]}
                            </span>
                            <span className="font-medium text-foreground">{dec.title}</span>
                            {dec.skillName ? (
                              <span className="font-mono text-pivot-accent">${dec.skillName}</span>
                            ) : null}
                          </div>
                          <div className="mt-0.5 text-muted-foreground">{dec.reason}</div>
                        </div>
                      ))}

                      {latestCuratorRun.decisions.length > 4 ? (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCuratorRunId((prev) =>
                              prev === latestCuratorRun.runId ? null : latestCuratorRun.runId,
                            )
                          }
                          className="cursor-pointer text-3xs font-medium text-pivot-accent hover:underline"
                        >
                          {expandedCuratorRunId === latestCuratorRun.runId ? (
                            <T>收起完整裁决明细</T>
                          ) : (
                            <T>
                              展开全部 <Var>{latestCuratorRun.decisions.length}</Var> 条裁决明细
                            </T>
                          )}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })()
          : null}
      </div>

      {/* 3. External Agent Memory Takeover Banner */}
      {externalScan && externalScan.availableCount > 0 ? (
        <div
          data-testid="pivot-memory-external-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-pivot-accent/45 bg-pivot-accent/10 px-4 py-3"
        >
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-foreground">
              <DownloadIcon className="size-3.5 text-pivot-accent" />
              <T>
                检测到本机外部 Agent 仍有 <Var>{externalScan.availableCount}</Var>{" "}
                份未接管的历史记忆文档
              </T>
            </div>
            <div className="flex flex-wrap gap-1.5 text-3xs text-muted-foreground">
              {externalScan.sources.map((src) => (
                <span
                  key={`${src.agent}:${src.path}`}
                  className="rounded-md border border-border/70 bg-background/70 px-2 py-0.5 tabular-nums"
                >
                  {src.label}: {src.fileCount}
                </span>
              ))}
            </div>
          </div>

          <Button
            type="button"
            size="xs"
            variant="default"
            data-testid="pivot-memory-banner-import-btn"
            disabled={isBusy}
            onClick={onImportExternalMemories}
          >
            <DownloadIcon className="size-3" />
            <T>一键接管导入全部记忆</T>
          </Button>
        </div>
      ) : null}

      {/* Feedback banners */}
      {lastImportResult ? (
        <div
          data-testid="pivot-memory-import-result"
          className="rounded-xl border border-success/35 bg-success/10 px-3.5 py-2 text-xs text-success-foreground"
        >
          <T>
            已完成外部记忆接管（引擎：<Var>{lastImportResult.engineUsed}</Var>）：新导入{" "}
            <Var>{lastImportResult.importedCount}</Var> 份带日期 MD 记忆文档，去重跳过{" "}
            <Var>{lastImportResult.skippedCount}</Var> 份。
          </T>
        </div>
      ) : null}

      {lastPromotedResult ? (
        <div
          data-testid="pivot-memory-promoted-result"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-success/35 bg-success/10 px-3.5 py-2 text-xs text-success-foreground"
        >
          <span>
            <T>
              已将记忆文档成功升格为统一技能{" "}
              <span className="font-mono font-semibold">
                <Var>{`$${lastPromotedResult.skill.name}`}</Var>
              </span>
              ，现在可在对话中通过 $ 直接唤起或自动匹配！
            </T>
          </span>
          <button
            type="button"
            onClick={onJumpToSkillsTab}
            className="cursor-pointer font-semibold underline-offset-2 hover:underline"
          >
            <T>前往统一技能库</T>
          </button>
        </div>
      ) : null}

      {lastExtractResult ? (
        <div
          data-testid="pivot-memory-extract-result"
          className="rounded-xl border border-info/35 bg-info/10 px-3.5 py-2 text-xs text-info-foreground"
        >
          <T>
            项目对话提炼完成（引擎：<Var>{lastExtractResult.engineUsed}</Var>）：新增{" "}
            <Var>{lastExtractResult.addedCount}</Var> 条，更新合并{" "}
            <Var>{lastExtractResult.updatedCount}</Var> 条。
          </T>
        </div>
      ) : null}

      {/* 3. Cross-Project Recall & Visual Dispatch Preview Workbench */}
      <div
        data-testid="pivot-memory-recall-workbench"
        className="rounded-2xl border border-border/90 bg-card/85 p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
              <CompassIcon className="size-3.5 text-pivot-accent" />
              <T>跨项目快速回忆 & Agent 按需分发预览</T>
            </div>
            <p className="mt-0.5 text-2xs text-muted-foreground">
              <T>
                输入你想查的历史项目/某功能当年怎么做的，或模拟发给 Agent
                的任务描述，实时预览命中的记忆文档、开发日志、Skill 与 Token 占用。
              </T>
            </p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-2xs text-muted-foreground">
            <Switch checked={recallAllProjects} onCheckedChange={setRecallAllProjects} />
            <span>
              <T>跨全部历史项目检索</T>
            </span>
          </label>
        </div>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            onRecallPreview(recallQuery, recallAllProjects);
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <div className="relative min-w-64 flex-1">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              data-testid="pivot-memory-recall-input"
              value={recallQuery}
              onChange={(event) => setRecallQuery(event.target.value)}
              placeholder={gt`如：以前 demoportal 支付宝结账怎么修的？或 TradingView 渐变线坑`}
              className="h-8 w-full rounded-lg border border-border bg-background pr-2.5 pl-8 text-xs text-foreground outline-none focus:border-pivot-accent"
            />
          </div>
          <Button
            type="submit"
            size="xs"
            variant="default"
            data-testid="pivot-memory-recall-btn"
            disabled={isBusy || recallQuery.trim().length === 0}
          >
            <EyeIcon className="size-3" />
            <T>回忆并预览分发</T>
          </Button>
        </form>

        {recallPreviewResult ? (
          <div
            data-testid="pivot-memory-recall-result"
            className="space-y-3 border-t border-border/75 pt-3"
          >
            <div className="rounded-xl border border-pivot-accent/35 bg-pivot-accent/8 px-3 py-2 text-xs text-foreground">
              <span className="font-semibold text-pivot-accent">
                <T>智能回忆结论：</T>
              </span>
              {recallPreviewResult.recallSummary}
            </div>

            <div className="grid gap-3 lg:grid-cols-2">
              {/* Left: Matched Memories & Devlog Hits */}
              <div className="space-y-2 rounded-xl border border-border/80 bg-background/70 p-3">
                <div className="flex items-center justify-between text-2xs font-semibold text-foreground">
                  <span>
                    <T>
                      命中的记忆文档 (<Var>{recallPreviewResult.hits.length}</Var>)
                      <Var>
                        {recallPreviewResult.devlogHits.length > 0
                          ? ` · 开发日志 (${recallPreviewResult.devlogHits.length})`
                          : ""}
                      </Var>
                    </T>
                  </span>
                  <span className="text-3xs font-normal text-muted-foreground">
                    {gt`点击任意条目展开全文`}
                  </span>
                </div>

                {recallPreviewResult.hits.length === 0 &&
                recallPreviewResult.devlogHits.length === 0 ? (
                  <div className="py-4 text-center text-2xs text-muted-foreground">
                    <T>暂无直接匹配的记忆文档或开发日志，可先导入外部记忆后再试。</T>
                  </div>
                ) : (
                  <div className="max-h-64 space-y-1.5 overflow-y-auto scrollbar-gutter-both pr-1">
                    {recallPreviewResult.hits.map((hit) => (
                      <button
                        key={`recall-hit:${hit.memory.id}`}
                        type="button"
                        onClick={() => handleOpenMemoryFromRecall(hit.memory)}
                        className="w-full cursor-pointer rounded-lg border border-border/75 bg-card/90 p-2 text-left transition hover:border-pivot-accent/50"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1 text-3xs">
                          <div className="flex flex-wrap items-center gap-1">
                            <span
                              className={cn(
                                "rounded-full px-1.5 py-0.5 font-medium",
                                hit.injectionMode === "recalled_on_demand"
                                  ? "bg-pivot-accent/15 text-pivot-accent"
                                  : "bg-info/15 text-info-foreground",
                              )}
                            >
                              {hit.injectionMode === "always_global"
                                ? gt`全局常驻`
                                : hit.injectionMode === "always_project"
                                  ? gt`项目常驻`
                                  : gt`按需召回`}
                            </span>
                            <span className="text-muted-foreground">
                              {hit.memory.recordedAt.slice(0, 10)}
                            </span>
                            {hit.memory.projectName ? (
                              <span className="font-mono text-foreground/80">
                                {hit.memory.projectName}
                              </span>
                            ) : null}
                          </div>
                          <span className="text-muted-foreground tabular-nums">
                            ~{hit.estimatedTokens} tok
                          </span>
                        </div>
                        <div className="mt-1 text-xs font-medium text-foreground">
                          {hit.memory.title}
                        </div>
                        <div className="mt-0.5 text-3xs text-muted-foreground">
                          {hit.matchReason}
                        </div>
                      </button>
                    ))}

                    {recallPreviewResult.devlogHits.map((dl) => (
                      <div
                        key={`devlog-hit:${dl.projectId}:${dl.entryTitle}`}
                        className="rounded-lg border border-border/70 bg-muted/40 p-2 text-left"
                      >
                        <div className="flex items-center gap-1.5 text-3xs text-muted-foreground">
                          <span className="rounded-full bg-muted px-1.5 py-0.5 font-medium text-foreground/80">
                            <T>开发日志</T>
                          </span>
                          <span>{dl.date.slice(0, 10)}</span>
                          <span className="font-mono">{dl.projectName}</span>
                        </div>
                        <div className="mt-1 text-xs font-medium text-foreground">
                          {dl.entryTitle}
                        </div>
                        {dl.summary ? (
                          <div className="mt-0.5 line-clamp-2 text-3xs text-muted-foreground">
                            {dl.summary}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Right: Visual Token Budget & Exact Payload Sent to Agent */}
              <div className="space-y-2 rounded-xl border border-border/80 bg-background/70 p-3">
                <div className="flex items-center justify-between text-2xs font-semibold text-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <LayersIcon className="size-3.5 text-pivot-accent" />
                    <T>实际注入 Agent 上下文与 Token 预算</T>
                  </span>
                  <span className="font-mono text-3xs text-muted-foreground tabular-nums">
                    <T>
                      <Var>{recallPreviewResult.totalEstimatedTokens}</Var> /{" "}
                      <Var>{recallPreviewResult.tokenBudget}</Var> tokens (<Var>{tokenPercent}</Var>
                      %)
                    </T>
                  </span>
                </div>

                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-pivot-accent transition-all"
                    style={{ width: `${tokenPercent}%` }}
                  />
                </div>

                {recallPreviewResult.matchedSkills.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 text-3xs">
                    <span className="text-muted-foreground">
                      <T>联动命中 Skill：</T>
                    </span>
                    {recallPreviewResult.matchedSkills.map((sk) => (
                      <span
                        key={`matched-skill:${sk.name}`}
                        className="rounded-md border border-pivot-accent/40 bg-pivot-accent/12 px-2 py-0.5 font-mono text-pivot-accent"
                      >
                        ${sk.name} · {sk.matchMode === "explicit" ? gt`显式指定` : gt`自动匹配`}
                      </span>
                    ))}
                  </div>
                ) : null}

                <div className="flex items-center justify-between pt-1 text-3xs text-muted-foreground">
                  <span>
                    <T>真实下发给 Claude / Codex / Gemini 的前置报文：</T>
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowRawInjection((prev) => !prev)}
                    className="cursor-pointer font-medium text-pivot-accent hover:underline"
                  >
                    {showRawInjection ? <T>收起原文</T> : <T>展开原文</T>}
                  </button>
                </div>

                <pre
                  className={cn(
                    "overflow-auto whitespace-pre-wrap rounded-lg border border-border/70 bg-card p-2.5 font-mono text-3xs leading-relaxed text-muted-foreground",
                    showRawInjection ? "max-h-72" : "max-h-32",
                  )}
                >
                  {recallPreviewResult.renderedInjectionPreview ||
                    gt`（本次无需要注入的记忆或技能）`}
                </pre>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {/* 4. Vault Toolbar & Filters */}
      <div className="space-y-3 rounded-2xl border border-border/80 bg-card/75 px-4 py-3 backdrop-blur-md">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="inline-flex flex-wrap rounded-lg border border-border bg-background/70 p-0.5 text-xs">
            {(
              [
                ["all", `全部 (${memories.length})`],
                ["fact", `项目知识 (${factCount})`],
                ["pitfall", `踩坑排错 (${pitfallCount})`],
                ["rules", "决策与红线"],
                ["preference", "个人偏好"],
                ["pending", `待审阅 (${pendingCount})`],
              ] as ReadonlyArray<readonly [CategoryFilterMode, string]>
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                data-testid={`pivot-memory-cat-${mode}`}
                onClick={() => setCategoryFilter(mode)}
                className={cn(
                  "cursor-pointer rounded-md px-2.5 py-1 font-medium transition",
                  categoryFilter === mode
                    ? "bg-pivot-accent/15 text-pivot-accent"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={gt`项目范围筛选`}
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value as ScopeFilterMode)}
              className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-pivot-accent"
            >
              <option value="all">{gt`全部项目与通用`}</option>
              {projectId ? <option value="current">{gt`仅当前项目`}</option> : null}
              <option value="global">{gt`跨项目通用`}</option>
            </select>

            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => setSortBy((prev) => (prev === "date" ? "hits" : "date"))}
            >
              <ArrowUpDownIcon className="size-3" />
              {sortBy === "date" ? <T>按日期最新</T> : <T>按命中最多</T>}
            </Button>

            <div className="relative min-w-52">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={gt`搜索标题、摘要、正文或项目…`}
                className="h-8 w-full rounded-lg border border-border bg-background pr-2.5 pl-8 text-xs text-foreground outline-none focus:border-pivot-accent"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="xs"
              variant="outline"
              data-testid="pivot-memory-import-external-btn"
              disabled={isBusy}
              onClick={onImportExternalMemories}
            >
              <DownloadIcon className="size-3" />
              <T>一键导入外部记忆</T>
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              data-testid="pivot-memory-distill-btn"
              disabled={isBusy || memories.length === 0}
              onClick={onRunCurator}
            >
              <BotIcon className="size-3" />
              <T>召唤审阅官自动评估</T>
            </Button>
            {projectId ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                data-testid="pivot-memory-extract-btn"
                disabled={isBusy}
                onClick={onExtractProject}
              >
                <RefreshCwIcon className={cn("size-3", isBusy && "animate-spin")} />
                <T>从当前对话抽取</T>
              </Button>
            ) : null}
            {projectCwd ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => setShowRulesPanel((prev) => !prev)}
              >
                <FileTextIcon className="size-3" />
                <T>规则文件桥接 (AGENTS.md)</T>
              </Button>
            ) : null}
          </div>

          <Button
            type="button"
            size="xs"
            variant="default"
            data-testid="pivot-memory-new-btn"
            disabled={isBusy}
            onClick={() => setCreatingNew(true)}
          >
            <PlusIcon className="size-3" />
            <T>新建记忆文档</T>
          </Button>
        </div>
      </div>

      {/* 5. Clickable Tag & Project Pills */}
      {topTagPills.length > 0 ? (
        <div data-testid="pivot-memory-tag-filters" className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedTag(null)}
            className={cn(
              "cursor-pointer rounded-full border px-2.5 py-0.5 text-3xs font-medium transition",
              activeSelectedTag === null
                ? "border-pivot-accent/50 bg-pivot-accent/15 text-pivot-accent"
                : "border-border bg-card/70 text-muted-foreground hover:text-foreground",
            )}
          >
            <T>全部标签</T>
          </button>
          {topTagPills.map(([tag, count]) => {
            const active = activeSelectedTag === tag;
            return (
              <button
                key={`mem-filter-tag:${tag}`}
                type="button"
                data-testid={`pivot-memory-tag-pill-${tag}`}
                onClick={() => setSelectedTag((prev) => (prev === tag ? null : tag))}
                className={cn(
                  "cursor-pointer rounded-full border px-2.5 py-0.5 text-3xs font-medium transition tabular-nums",
                  active
                    ? "border-pivot-accent/50 bg-pivot-accent/15 text-pivot-accent"
                    : "border-border bg-card/70 text-muted-foreground hover:text-foreground",
                )}
              >
                {tag} ({count})
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Project Rules Bridge */}
      {showRulesPanel && projectCwd ? (
        <div className="space-y-3 rounded-2xl border border-border/90 bg-card/90 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-foreground">
                <T>项目静态规则文件视图（防止双脑冲突）</T>
              </div>
              <p className="text-2xs text-muted-foreground">
                <T>
                  可把仓库现有的 AGENTS.md / CLAUDE.md 导入统一记忆库，或将核心记忆回写到 AGENTS.md
                  托管区块。
                </T>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={isBusy}
                onClick={() => onSyncProjectRules("import_from_agents_md")}
              >
                <T>从规则文件导入</T>
              </Button>
              <Button
                type="button"
                size="xs"
                variant="default"
                disabled={isBusy}
                onClick={() => onSyncProjectRules("export_to_agents_md")}
              >
                <T>回写 AGENTS.md</T>
              </Button>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {ruleFiles.map((file) => (
              <div
                key={file.path}
                className="rounded-xl border border-border/75 bg-background/75 p-3"
              >
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span>{file.filename}</span>
                  <span className="text-3xs text-muted-foreground">
                    {file.exists ? <T>已存在</T> : <T>未创建</T>}
                  </span>
                </div>
                <pre className="mt-2 max-h-36 overflow-auto whitespace-pre-wrap font-mono text-3xs leading-relaxed text-muted-foreground">
                  {file.exists && file.content.trim().length > 0
                    ? file.content.slice(0, 1200)
                    : gt`（暂无内容）`}
                </pre>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* New Memory Editor */}
      {creatingNew ? (
        <NewMemoryEditorCard
          projectId={projectId}
          projectName={projectName}
          isBusy={isBusy}
          onCancel={() => setCreatingNew(false)}
          onSave={(input) => {
            onSaveMemory(input);
            setCreatingNew(false);
          }}
        />
      ) : null}

      {/* 6. Vault Memory Document Cards */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-card/50 px-6 py-12 text-center">
          <div className="text-sm font-medium text-foreground">
            <T>当前筛选下暂无记忆文档</T>
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            <T>
              你可以点击上方「一键导入外部记忆」接管 Codex / Claude / Antigravity
              的历史文档记忆，或「新建记忆文档」。
            </T>
          </p>
        </div>
      ) : (
        <div className="space-y-2.5" data-testid="pivot-memory-list">
          {filtered.map((item) => {
            const isDisabled = item.status === "disabled";
            const isPending = item.status === "pending";
            return (
              <div
                key={item.id}
                data-testid={`pivot-memory-card-${item.id}`}
                className={cn(
                  "rounded-2xl border bg-card/90 p-3.5 transition-colors",
                  isDisabled
                    ? "border-border/50 opacity-65"
                    : isPending
                      ? "border-warning/45 bg-warning/5"
                      : item.pinned
                        ? "border-pivot-accent/45"
                        : "border-border/90",
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-3xs">
                      <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2 py-0.5 font-medium text-muted-foreground tabular-nums">
                        <CalendarIcon className="size-2.5" />
                        {item.recordedAt.slice(0, 10)}
                      </span>
                      <span className="rounded-full border border-info/30 bg-info/10 px-2 py-0.5 font-medium text-info-foreground">
                        {SOURCE_AGENT_LABELS[item.sourceAgent]}
                      </span>
                      {item.projectName ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 font-medium text-foreground/85">
                          <FolderGit2Icon className="size-2.5" />
                          {item.projectName}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 text-muted-foreground">
                          <GlobeIcon className="size-2.5" />
                          <T>通用</T>
                        </span>
                      )}
                      <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-muted-foreground">
                        {CATEGORY_LABELS[item.category]}
                      </span>
                      {item.promotedSkillName ? (
                        <span className="rounded-full border border-success/40 bg-success/12 px-2 py-0.5 font-mono font-medium text-success-foreground">
                          ${item.promotedSkillName}
                        </span>
                      ) : null}
                      {isPending ? (
                        <span className="rounded-full border border-warning/45 bg-warning/15 px-2 py-0.5 font-semibold text-warning-foreground">
                          <T>待审阅</T>
                        </span>
                      ) : null}
                      {item.hitCount > 0 ? (
                        <span className="text-muted-foreground tabular-nums">
                          <T>
                            命中 <Var>{item.hitCount}</Var> 次
                          </T>
                        </span>
                      ) : null}
                    </div>

                    <button
                      type="button"
                      onClick={() => setSelectedMemoryId(item.id)}
                      className="mt-1.5 block cursor-pointer text-left text-xs font-semibold text-foreground hover:text-pivot-accent"
                    >
                      {item.title}
                    </button>

                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                      {item.summary || item.content}
                    </p>

                    {item.tags.length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {item.tags.map((tag) => {
                          const isSelected = activeSelectedTag === tag;
                          return (
                            <button
                              key={`${item.id}:tag:${tag}`}
                              type="button"
                              onClick={() => setSelectedTag((prev) => (prev === tag ? null : tag))}
                              className={cn(
                                "cursor-pointer rounded-md px-1.5 py-0.5 text-3xs transition",
                                isSelected
                                  ? "bg-pivot-accent/20 font-medium text-pivot-accent"
                                  : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground",
                              )}
                            >
                              #{tag}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {isPending ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => onUpdateStatus(item.id, { status: "active" })}
                      >
                        <CheckIcon className="size-3" />
                        <T>采纳</T>
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      data-testid={`pivot-memory-open-detail-${item.id}`}
                      onClick={() => setSelectedMemoryId(item.id)}
                    >
                      <FileTextIcon className="size-3" />
                      <T>详情</T>
                    </Button>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={gt`升格为 Skill`}
                      disabled={isBusy}
                      onClick={() => onPromoteToSkill(item)}
                    >
                      <Wand2Icon className="size-3.5 text-pivot-accent" />
                    </Button>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant={item.pinned ? "secondary" : "ghost"}
                      aria-label={gt`置顶记忆`}
                      disabled={isBusy}
                      onClick={() => onUpdateStatus(item.id, { pinned: !item.pinned })}
                    >
                      <PinIcon className={cn("size-3.5", item.pinned && "text-pivot-accent")} />
                    </Button>
                    <Switch
                      checked={item.status === "active"}
                      disabled={isBusy}
                      onCheckedChange={(checked) =>
                        onUpdateStatus(item.id, { status: checked ? "active" : "disabled" })
                      }
                      aria-label={gt`启用记忆`}
                    />
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={gt`删除记忆`}
                      disabled={isBusy}
                      onClick={() => onDeleteMemory(item.id)}
                    >
                      <Trash2Icon className="size-3.5 text-destructive" />
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Detail Slide-over Drawer */}
      <MemoryDetailDrawer
        memory={selectedMemory}
        projectId={projectId}
        isBusy={isBusy}
        onClose={() => setSelectedMemoryId(null)}
        onSave={onSaveMemory}
        onUpdateStatus={onUpdateStatus}
        onDelete={onDeleteMemory}
        onPromoteToSkill={onPromoteToSkill}
        onOpenThread={onOpenThread}
      />
    </div>
  );
}
