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
import { T, useGT, Var, msg, useMessages } from "gt-react";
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
  fact: msg("Project knowledge"),
  pitfall: msg("Troubleshooting"),
  decision: msg("Architecture decision"),
  constraint: msg("Constraint"),
  preference: msg("Preference"),
};

const SOURCE_AGENT_LABELS: Record<PivotMemorySourceAgent, string> = {
  pivot: msg("Pivot"),
  codex: "Codex",
  claude: "Claude",
  antigravity: "Antigravity",
  project_file: msg("Project rules"),
};

const CURATOR_ACTION_LABELS: Record<PivotCuratorDecisionAction, string> = {
  adopt: msg("Accepted"),
  merge: msg("Merged"),
  promote_skill: msg("Promoted"),
  reject: msg("Rejected"),
  defer: msg("Pending"),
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
  const resolve = useMessages();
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
          <T>New memory (saved in Markdown and the local index)</T>
        </div>
        <Button type="button" size="icon-xs" variant="ghost" onClick={onCancel}>
          <XIcon className="size-3.5" />
        </Button>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <div>
          <label className="block text-2xs font-medium text-muted-foreground">
            <T>Memory type</T>
          </label>
          <select
            aria-label={gt`Memory type`}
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
                {resolve(CATEGORY_LABELS[cat])}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-2xs font-medium text-muted-foreground">
            <T>Context policy</T>
          </label>
          <select
            aria-label={gt`Context policy`}
            value={tier}
            onChange={(event) => setTier(event.target.value as PivotMemoryTier)}
            className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-pivot-accent"
          >
            <option value="L3_episodic">{gt`Recall on demand for specific facts and troubleshooting`}</option>
            {projectId ? (
              <option value="L2_project">{gt`Include in this project for architecture and constraints`}</option>
            ) : null}
            <option value="L1_global">{gt`Include in every project for preferences and shared rules`}</option>
          </select>
        </div>

        <div className="flex items-end pb-1">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs">
            <Switch checked={pinned} onCheckedChange={setPinned} />
            <span>
              <T>Pin as high priority</T>
            </span>
          </label>
        </div>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-2xs font-medium text-muted-foreground">
            <T>Memory title</T>
          </label>
          <input
            type="text"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={gt`Example · Fix payment options at checkout`}
            className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-pivot-accent"
          />
        </div>
        <div>
          <label className="block text-2xs font-medium text-muted-foreground">
            <T>Project (optional)</T>
          </label>
          <input
            type="text"
            value={customProjectName}
            onChange={(event) => setCustomProjectName(event.target.value)}
            placeholder={gt`Example · Atlas, Storefront`}
            className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-pivot-accent"
          />
        </div>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-2xs font-medium text-muted-foreground">
            <T>One-line summary (leave blank to generate)</T>
          </label>
          <input
            type="text"
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
            placeholder={gt`Summarize what you learned`}
            className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-pivot-accent"
          />
        </div>
        <div>
          <label className="block text-2xs font-medium text-muted-foreground">
            <T>Tags (comma-separated, optional)</T>
          </label>
          <input
            type="text"
            value={tagsRaw}
            onChange={(event) => setTagsRaw(event.target.value)}
            placeholder={gt`Example · Payments, Stripe, Debugging`}
            className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-pivot-accent"
          />
        </div>
      </div>

      <div className="mt-3">
        <label className="block text-2xs font-medium text-muted-foreground">
          <T>Notes in Markdown with context, cause, approach and verification</T>
        </label>
        <textarea
          rows={5}
          value={content}
          onChange={(event) => setContent(event.target.value)}
          placeholder={gt`Describe the context, implementation, pitfalls and findings…`}
          className="mt-1 w-full rounded-xl border border-border bg-background p-2.5 font-mono text-xs leading-relaxed text-foreground outline-none focus:border-pivot-accent"
        />
      </div>

      <div className="mt-3 flex items-center justify-end gap-2">
        <Button type="button" size="xs" variant="ghost" onClick={onCancel}>
          <T>Cancel</T>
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
          <T>Save memory</T>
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
  const resolve = useMessages();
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
            <T>Memories (Markdown + SQLite)</T>
          </div>
          <div className="mt-1 text-xl font-semibold text-foreground tabular-nums">
            {memories.length}
          </div>
          <div className="mt-0.5 text-3xs text-muted-foreground">
            <T>Archived by date in ~/.t3/memories</T>
          </div>
        </div>
        <div className="rounded-2xl border border-border/80 bg-card/85 px-4 py-3">
          <div className="text-3xs font-medium text-muted-foreground">
            <T>Project knowledge</T>
          </div>
          <div className="mt-1 text-xl font-semibold text-foreground tabular-nums">{factCount}</div>
          <div className="mt-0.5 text-3xs text-muted-foreground">
            <T>Review how past projects solved similar problems</T>
          </div>
        </div>
        <div className="rounded-2xl border border-border/80 bg-card/85 px-4 py-3">
          <div className="text-3xs font-medium text-muted-foreground">
            <T>Troubleshooting and lessons</T>
          </div>
          <div className="mt-1 text-xl font-semibold text-foreground tabular-nums">
            {pitfallCount}
          </div>
          <div className="mt-0.5 text-3xs text-muted-foreground">
            <T>Share root causes so other agents can avoid the same mistakes</T>
          </div>
        </div>
        <div className="rounded-2xl border border-border/80 bg-card/85 px-4 py-3">
          <div className="text-3xs font-medium text-muted-foreground">
            <T>Skills created / drafts pending</T>
          </div>
          <div className="mt-1 text-xl font-semibold text-foreground tabular-nums">
            {promotedCount} / {pendingCount}
          </div>
          <div className="mt-0.5 text-3xs text-muted-foreground">
            <T>Turn repeatable fixes into skills</T>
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
              <T>Memory curator</T>
              {curatorConfig ? (
                <span className="rounded-full border border-pivot-accent/40 bg-pivot-accent/12 px-2 py-0.5 text-3xs font-medium text-pivot-accent">
                  {curatorConfig.resolvedAgentLabel}
                </span>
              ) : null}
            </div>
            <p className="text-2xs text-muted-foreground">
              <T>The curator compares new notes with existing skills and memories. It can accept, merge or promote them using a routing model and its backup.</T>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={gt`Choose a curator`}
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
              <option value="auto_strongest">{gt`Recommended routing model`}</option>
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
              <T>Run review</T>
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
              <T>Automatically extract and review notes after a conversation</T>
            </span>
          </label>

          <label className="inline-flex cursor-pointer items-center gap-2">
            <Switch
              checked={curatorConfig?.autoPromoteSkills ?? false}
              disabled={isBusy}
              onCheckedChange={(checked) => onUpdateCuratorConfig({ autoPromoteSkills: checked })}
            />
            <span className="text-foreground/90">
              <T>Turn recurring workflows into skills automatically</T>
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
                        <T>Recent reviews</T>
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
                      <T>Reviewed <Var>{latestCuratorRun.analyzedCount}</Var> · Accepted{" "} <Var>{latestCuratorRun.adoptedCount}</Var> · Merged{" "} <Var>{latestCuratorRun.mergedCount}</Var> · Skills{" "} <Var>{latestCuratorRun.promotedSkillCount}</Var> · Rejected{" "} <Var>{latestCuratorRun.rejectedCount}</Var></T>
                      {deferredCount > 0 ? (
                        <>
                          {" · "}
                          <T>Pending <Var>{deferredCount}</Var></T>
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
                        <T>The model returned no valid decision. New notes are awaiting review and will be retried when the model is available.</T>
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
                              {resolve(CURATOR_ACTION_LABELS[dec.action])}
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
                            <T>Hide decisions</T>
                          ) : (
                            <T>Show all <Var>{latestCuratorRun.decisions.length}</Var> decisions</T>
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
              <T>Unimported memories on this device · <Var>{externalScan.availableCount}</Var>{" "}</T>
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
            <T>Import all memories</T>
          </Button>
        </div>
      ) : null}

      {/* Feedback banners */}
      {lastImportResult ? (
        <div
          data-testid="pivot-memory-import-result"
          className="rounded-xl border border-success/35 bg-success/10 px-3.5 py-2 text-xs text-success-foreground"
        >
          <T>Import complete (<Var>{lastImportResult.engineUsed}</Var>) · Added{" "} <Var>{lastImportResult.importedCount}</Var> · Duplicates skipped{" "} <Var>{lastImportResult.skippedCount}</Var></T>
        </div>
      ) : null}

      {lastPromotedResult ? (
        <div
          data-testid="pivot-memory-promoted-result"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-success/35 bg-success/10 px-3.5 py-2 text-xs text-success-foreground"
        >
          <span>
            <T>Created skill{" "} <span className="font-mono font-semibold"> <Var>{`$${lastPromotedResult.skill.name}`}</Var> </span>. Call it with $ or let the agent match it automatically.</T>
          </span>
          <button
            type="button"
            onClick={onJumpToSkillsTab}
            className="cursor-pointer font-semibold underline-offset-2 hover:underline"
          >
            <T>Go to skills</T>
          </button>
        </div>
      ) : null}

      {lastExtractResult ? (
        <div
          data-testid="pivot-memory-extract-result"
          className="rounded-xl border border-info/35 bg-info/10 px-3.5 py-2 text-xs text-info-foreground"
        >
          <T>Project extraction complete (<Var>{lastExtractResult.engineUsed}</Var>) · New{" "} <Var>{lastExtractResult.addedCount}</Var> · Merged{" "} <Var>{lastExtractResult.updatedCount}</Var></T>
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
              <T>Recall and context preview</T>
            </div>
            <p className="mt-0.5 text-2xs text-muted-foreground">
              <T>Search past work or enter a sample task to see matching memories, timeline entries, skills and estimated token usage.</T>
            </p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-2xs text-muted-foreground">
            <Switch checked={recallAllProjects} onCheckedChange={setRecallAllProjects} />
            <span>
              <T>All projects</T>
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
              placeholder={gt`How did we prevent duplicate payments?`}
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
            <T>Preview recall</T>
          </Button>
        </form>

        {recallPreviewResult ? (
          <div
            data-testid="pivot-memory-recall-result"
            className="space-y-3 border-t border-border/75 pt-3"
          >
            <div className="rounded-xl border border-pivot-accent/35 bg-pivot-accent/8 px-3 py-2 text-xs text-foreground">
              <span className="font-semibold text-pivot-accent">
                <T>Recall summary</T>
              </span>
              {recallPreviewResult.recallSummary}
            </div>

            <div className="grid gap-3 lg:grid-cols-2">
              {/* Left: Matched Memories & Devlog Hits */}
              <div className="space-y-2 rounded-xl border border-border/80 bg-background/70 p-3">
                <div className="flex items-center justify-between text-2xs font-semibold text-foreground">
                  <span>
                    <T>Matching notes (<Var>{recallPreviewResult.hits.length}</Var>) <Var>
                        {recallPreviewResult.devlogHits.length > 0
                          ? gt` · Timeline (${{ count: recallPreviewResult.devlogHits.length }})`
                          : ""}
                      </Var></T>
                  </span>
                  <span className="text-3xs font-normal text-muted-foreground">
                    {gt`Select a result to read it`}
                  </span>
                </div>

                {recallPreviewResult.hits.length === 0 &&
                recallPreviewResult.devlogHits.length === 0 ? (
                  <div className="py-4 text-center text-2xs text-muted-foreground">
                    <T>No matching memories or timeline entries. Try importing external memories.</T>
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
                                ? gt`Always included`
                                : hit.injectionMode === "always_project"
                                  ? gt`Project context`
                                  : gt`On demand`}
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
                            <T>Timeline</T>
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
                    <T>Context and token budget</T>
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
                      <T>Matched skill</T>
                    </span>
                    {recallPreviewResult.matchedSkills.map((sk) => (
                      <span
                        key={`matched-skill:${sk.name}`}
                        className="rounded-md border border-pivot-accent/40 bg-pivot-accent/12 px-2 py-0.5 font-mono text-pivot-accent"
                      >
                        ${sk.name} · {sk.matchMode === "explicit" ? gt`Explicit` : gt`Automatic match`}
                      </span>
                    ))}
                  </div>
                ) : null}

                <div className="flex items-center justify-between pt-1 text-3xs text-muted-foreground">
                  <span>
                    <T>Context sent to Claude, Codex or Gemini</T>
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowRawInjection((prev) => !prev)}
                    className="cursor-pointer font-medium text-pivot-accent hover:underline"
                  >
                    {showRawInjection ? <T>Hide text</T> : <T>Show text</T>}
                  </button>
                </div>

                <pre
                  className={cn(
                    "overflow-auto whitespace-pre-wrap rounded-lg border border-border/70 bg-card p-2.5 font-mono text-3xs leading-relaxed text-muted-foreground",
                    showRawInjection ? "max-h-72" : "max-h-32",
                  )}
                >
                  {recallPreviewResult.renderedInjectionPreview ||
                    gt`No memories or skills to include`}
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
                ["all", gt`All (${{ count: memories.length }})`],
                ["fact", gt`Facts (${{ count: factCount }})`],
                ["pitfall", gt`Troubleshooting (${{ count: pitfallCount }})`],
                ["rules", gt`Decisions & rules`],
                ["preference", gt`Preferences`],
                ["pending", gt`Pending (${{ count: pendingCount }})`],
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
              aria-label={gt`Filter by project`}
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value as ScopeFilterMode)}
              className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-pivot-accent"
            >
              <option value="all">{gt`All projects and shared notes`}</option>
              {projectId ? <option value="current">{gt`Current project`}</option> : null}
              <option value="global">{gt`Shared across projects`}</option>
            </select>

            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => setSortBy((prev) => (prev === "date" ? "hits" : "date"))}
            >
              <ArrowUpDownIcon className="size-3" />
              {sortBy === "date" ? <T>Newest first</T> : <T>Most used</T>}
            </Button>

            <div className="relative min-w-52">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={gt`Search notes or projects…`}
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
              <T>Import memories</T>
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
              <T>Run review</T>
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
                <T>Extract from chat</T>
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
                <T>Project rules (AGENTS.md)</T>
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
            <T>New memory</T>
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
            <T>All tags</T>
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
                <T>Project rule files</T>
              </div>
              <p className="text-2xs text-muted-foreground">
                <T>Import AGENTS.md or CLAUDE.md into the memory library, or write selected notes to a managed block in AGENTS.md.</T>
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
                <T>Import rules</T>
              </Button>
              <Button
                type="button"
                size="xs"
                variant="default"
                disabled={isBusy}
                onClick={() => onSyncProjectRules("export_to_agents_md")}
              >
                <T>Write to AGENTS.md</T>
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
                    {file.exists ? <T>Exists</T> : <T>Not created</T>}
                  </span>
                </div>
                <pre className="mt-2 max-h-36 overflow-auto whitespace-pre-wrap font-mono text-3xs leading-relaxed text-muted-foreground">
                  {file.exists && file.content.trim().length > 0
                    ? file.content.slice(0, 1200)
                    : gt`Empty`}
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
            <T>No memories match these filters</T>
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            <T>Import notes from Codex, Claude or Antigravity, or create a memory here.</T>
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
                        {resolve(SOURCE_AGENT_LABELS[item.sourceAgent])}
                      </span>
                      {item.projectName ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 font-medium text-foreground/85">
                          <FolderGit2Icon className="size-2.5" />
                          {item.projectName}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 text-muted-foreground">
                          <GlobeIcon className="size-2.5" />
                          <T>Shared</T>
                        </span>
                      )}
                      <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-muted-foreground">
                        {resolve(CATEGORY_LABELS[item.category])}
                      </span>
                      {item.promotedSkillName ? (
                        <span className="rounded-full border border-success/40 bg-success/12 px-2 py-0.5 font-mono font-medium text-success-foreground">
                          ${item.promotedSkillName}
                        </span>
                      ) : null}
                      {isPending ? (
                        <span className="rounded-full border border-warning/45 bg-warning/15 px-2 py-0.5 font-semibold text-warning-foreground">
                          <T>Pending review</T>
                        </span>
                      ) : null}
                      {item.hitCount > 0 ? (
                        <span className="text-muted-foreground tabular-nums">
                          <T>Uses <Var>{item.hitCount}</Var></T>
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
                        <T>Accept</T>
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
                      <T>Details</T>
                    </Button>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={gt`Create skill`}
                      disabled={isBusy}
                      onClick={() => onPromoteToSkill(item)}
                    >
                      <Wand2Icon className="size-3.5 text-pivot-accent" />
                    </Button>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant={item.pinned ? "secondary" : "ghost"}
                      aria-label={gt`Pin memory`}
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
                      aria-label={gt`Enable memory`}
                    />
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={gt`Delete memory`}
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
