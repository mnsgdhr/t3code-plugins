import type {
  PivotArtifactLifecycle,
  PivotArtifactVerdict,
  PivotCleanupActionItem,
  PivotCleanupAskProjectAgentResult,
  PivotTrackedArtifact,
} from "@t3tools/contracts";
import { T, Var, useGT } from "gt-react";
import {
  BookmarkIcon,
  BotIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  InfoIcon,
  LockIcon,
  LockOpenIcon,
  MessageSquareTextIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatBytes } from "../../lib/formatBytes";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";

const VERDICT_FILTERS: ReadonlyArray<PivotArtifactVerdict | "all"> = [
  "needs_review",
  "safe_delete",
  "must_keep",
  "all",
];

type FileCategoryId =
  | "archive"
  | "binary_model"
  | "data"
  | "image"
  | "log_temp"
  | "document"
  | "code"
  | "other";

interface ArtifactGroup {
  readonly key: string;
  readonly projectName: string;
  readonly projectRoot: string | null;
  readonly category: FileCategoryId;
  readonly items: ReadonlyArray<PivotTrackedArtifact>;
  readonly totalBytes: number;
  readonly latestUsedAt: string;
}

function classifyFileCategory(filePath: string): FileCategoryId {
  const lower = filePath.toLowerCase();
  if (/\.(?:tar\.gz|tgz|tar\.bz2|tar\.xz|tar|zip|7z|rar|gz|xz|zst|bz2)$/.test(lower)) {
    return "archive";
  }
  if (
    /\.(?:dmg|pkg|exe|msi|appimage|deb|rpm|iso|gguf|safetensors|onnx|pt|pth|ckpt|bin|wasm)$/.test(
      lower,
    )
  ) {
    return "binary_model";
  }
  if (
    /\.(?:sqlite|sqlite3|db|db-wal|db-shm|parquet|arrow|csv|tsv|jsonl|ndjson|json|sql|dump)$/.test(
      lower,
    )
  ) {
    return "data";
  }
  if (/\.(?:png|jpe?g|webp|gif|bmp|svg|ico|heic|mp4|mov|webm|mkv|mp3|wav|m4a)$/.test(lower)) {
    return "image";
  }
  if (
    /\.(?:log|tmp|temp|bak|orig|part|out|err|pid|swp|trace)$/.test(lower) ||
    /(?:^|[\\/._-])(?:tmp|temp|debug|scratch|trace|dump|repro)(?:[\\/._-]|$)/.test(lower)
  ) {
    return "log_temp";
  }
  if (/\.(?:pdf|docx?|xlsx?|pptx?|md|mdx|txt|rtf|epub|html?)$/.test(lower)) {
    return "document";
  }
  if (
    /\.(?:ts|tsx|js|jsx|mjs|cjs|py|rs|go|java|kt|swift|c|cc|cpp|h|hpp|rb|php|sh|zsh|bash|css|scss|yaml|yml|toml)$/.test(
      lower,
    )
  ) {
    return "code";
  }
  return "other";
}

function projectNameFromArtifact(item: PivotTrackedArtifact, fallback: string): string {
  if (item.projectRoot) {
    const parts = item.projectRoot.split(/[\\/]/).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1] ?? item.projectRoot;
  }
  const parts = item.filePath.split(/[\\/]/).filter(Boolean);
  return parts.length >= 2 ? (parts[parts.length - 2] ?? fallback) : fallback;
}

function relativeDisplayPath(item: PivotTrackedArtifact): string {
  if (item.projectRoot && item.filePath.startsWith(item.projectRoot)) {
    const rel = item.filePath.slice(item.projectRoot.length).replace(/^[\\/]+/, "");
    if (rel.length > 0) return rel;
  }
  return item.filePath;
}

function shortenRoot(root: string | null): string {
  if (!root) return "";
  const parts = root.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return root;
  return `…/${parts.slice(-2).join("/")}`;
}

function cleanSessionText(text: string): string {
  return text
    .replace(/^#\s*AGENTS\.md instructions[^\n]*\n?/i, "")
    .replace(/<in-app-browser-context[^>]*>[\s\S]*?(?:<\/in-app-browser-context>|$)/gi, "")
    .replace(
      /<(?:system-reminder|environment_context|INSTRUCTIONS)[^>]*>[\s\S]*?(?:<\/(?:system-reminder|environment_context|INSTRUCTIONS)>|$)/gi,
      "",
    )
    .replace(/\s*\(matched workspace directory for [^)]+\)\s*$/i, "")
    .trim();
}

function isRawMarkdownReport(text: string): boolean {
  return text.includes("|---|") || /^#{1,3}\s/.test(text);
}

function detectChineseUi(locale: string | undefined): boolean {
  const effective = locale || new Intl.DateTimeFormat().resolvedOptions().locale;
  return effective.toLowerCase().startsWith("zh");
}

function formatLocalTimestamp(
  iso: string | null | undefined,
  locale: string | undefined,
): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat(locale || undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(ms);
}

function computeLatestIso(items: ReadonlyArray<PivotTrackedArtifact>): string {
  let latestIso = items[0]?.lastUsedAt ?? "";
  let latestMs = Date.parse(latestIso);
  for (const item of items) {
    const ms = Date.parse(item.lastUsedAt);
    if (Number.isFinite(ms) && (!Number.isFinite(latestMs) || ms > latestMs)) {
      latestMs = ms;
      latestIso = item.lastUsedAt;
    }
  }
  return latestIso;
}

export function ArtifactReviewQueueTab({
  artifacts,
  busy,
  busyAction,
  canWrite,
  agentReportsByKey,
  onApplyActions,
  onAskProjectAgent,
}: {
  readonly artifacts: ReadonlyArray<PivotTrackedArtifact>;
  readonly busy: boolean;
  readonly busyAction: string | null;
  readonly canWrite: boolean;
  readonly agentReportsByKey: Readonly<Record<string, PivotCleanupAskProjectAgentResult>>;
  readonly onApplyActions: (actions: ReadonlyArray<PivotCleanupActionItem>) => Promise<void> | void;
  readonly onAskProjectAgent: (
    groupKey: string,
    artifactIds: ReadonlyArray<string>,
  ) => Promise<void>;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const isZhUi = detectChineseUi(locale);
  const [verdictFilter, setVerdictFilter] = useState<PivotArtifactVerdict | "all">("needs_review");
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(() => new Set());

  const filtered = artifacts
    .filter((item) => verdictFilter === "all" || item.verdict === verdictFilter)
    .toSorted((a, b) => b.sizeBytes - a.sizeBytes);

  // Merge similar files into (project + category) groups and sort groups largest-first.
  const groupMap = new Map<
    string,
    {
      projectName: string;
      projectRoot: string | null;
      category: FileCategoryId;
      items: Array<PivotTrackedArtifact>;
      totalBytes: number;
    }
  >();
  for (const item of filtered) {
    const projectName = projectNameFromArtifact(item, gt`Workspace`);
    const category = classifyFileCategory(item.filePath);
    const key = `${item.projectRoot ?? projectName}::${category}`;
    const existing = groupMap.get(key);
    if (existing) {
      existing.items.push(item);
      existing.totalBytes += item.sizeBytes;
    } else {
      groupMap.set(key, {
        projectName,
        projectRoot: item.projectRoot,
        category,
        items: [item],
        totalBytes: item.sizeBytes,
      });
    }
  }
  const groups: ReadonlyArray<ArtifactGroup> = [...groupMap.entries()]
    .map(([key, value]) => {
      const sortedItems = value.items.toSorted((a, b) => b.sizeBytes - a.sizeBytes);
      return {
        key,
        projectName: value.projectName,
        projectRoot: value.projectRoot,
        category: value.category,
        items: sortedItems,
        totalBytes: value.totalBytes,
        latestUsedAt: computeLatestIso(sortedItems),
      };
    })
    .toSorted((a, b) => b.totalBytes - a.totalBytes);

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleGroupSelection = (group: ArtifactGroup) => {
    const allSelected = group.items.every((item) => selectedIds.has(item.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const item of group.items) {
        if (allSelected) next.delete(item.id);
        else next.add(item.id);
      }
      return next;
    });
  };

  const toggleGroupExpand = (key: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const multiFileGroups = groups.filter((g) => g.items.length > 1);
  const allMultiExpanded =
    multiFileGroups.length > 0 && multiFileGroups.every((g) => expandedGroups.has(g.key));

  const isLockedMustKeep = (item: PivotTrackedArtifact) =>
    item.verdict === "must_keep" || item.pinned || item.inGit;

  const selectedItems = filtered.filter((item) => selectedIds.has(item.id));
  const selectedQuarantinable = selectedItems.filter((item) => !isLockedMustKeep(item));
  const selectedQuarantinableBytes = selectedQuarantinable.reduce(
    (sum, item) => sum + item.sizeBytes,
    0,
  );
  const selectedUnlockable = selectedItems.filter((item) => isLockedMustKeep(item) && !item.inGit);
  const isMustKeepTab = verdictFilter === "must_keep";

  const categoryLabel = (category: FileCategoryId) => {
    if (category === "archive") return gt`Archives & Backups (.tar.gz / .zip)`;
    if (category === "binary_model") return gt`Installers, Binaries & Models`;
    if (category === "data") return gt`Data & Database Files (.json / .csv / .db)`;
    if (category === "image") return gt`Images & Media (.png / .mp4)`;
    if (category === "log_temp") return gt`Logs & Temp Outputs (.log / .tmp)`;
    if (category === "document") return gt`Documents & Notes (.pdf / .md / .docx)`;
    if (category === "code") return gt`Untracked Code & Scripts`;
    return gt`Other Untracked Files`;
  };

  const categorySummary = (category: FileCategoryId) => {
    if (category === "archive") {
      return gt`Compressed bundles or rollback backups outside Git. Safe to quarantine once no longer needed.`;
    }
    if (category === "binary_model") {
      return gt`Large installers, compiled binaries, or local model weights. Check before removing to avoid re-downloading.`;
    }
    if (category === "data") {
      return gt`Exported datasets, JSON snapshots, or SQLite files. Confirm whether active experiments still read them.`;
    }
    if (category === "image") {
      return gt`Screenshots, generated graphics, or screen recordings created during sessions.`;
    }
    if (category === "log_temp") {
      return gt`Debug logs, traces, and scratch outputs from agent runs. Usually safe to move to quarantine.`;
    }
    if (category === "document") {
      return gt`Reports, specs, or exported documents. Pin permanent if you want to keep them long-term.`;
    }
    if (category === "code") {
      return gt`Uncommitted scripts or helper files not tracked by Git. Verify whether they were superseded.`;
    }
    return gt`Untracked workspace files with unclear lifecycle. Review before moving to quarantine.`;
  };

  const lifecycleLabel = (lifecycle: PivotArtifactLifecycle) => {
    if (lifecycle === "L0_ephemeral") return gt`L0 Ephemeral`;
    if (lifecycle === "L1_daily") return gt`L1 Daily`;
    if (lifecycle === "L2_milestone") return gt`L2 Project`;
    return gt`L3 Permanent`;
  };

  const verdictLabel = (verdict: PivotArtifactVerdict | "all") => {
    if (verdict === "needs_review") return gt`Needs Review`;
    if (verdict === "safe_delete") return gt`Safe to Delete`;
    if (verdict === "must_keep") return gt`Must Keep`;
    return gt`All`;
  };

  const runBatchAndClear = (actions: ReadonlyArray<PivotCleanupActionItem>) => {
    void Promise.resolve(onApplyActions(actions)).then(() => {
      setSelectedIds(new Set());
    });
  };

  return (
    <div className="space-y-3">
      {/* Compact sticky filter + batch action toolbar */}
      <div className="sticky top-0 z-10 -mx-6 -mt-4 space-y-2 border-b border-border/70 bg-background/95 px-6 py-2.5 backdrop-blur-sm">
        <div className="flex items-center gap-2 text-2xs text-muted-foreground">
          {isMustKeepTab ? (
            <LockIcon className="size-3.5 shrink-0 text-success" />
          ) : (
            <InfoIcon className="size-3.5 shrink-0 text-info" />
          )}
          <p className="truncate">
            {isMustKeepTab ? (
              <T>
                Must-keep files are locked against accidental deletion. Unlock an item to Needs
                Review only after confirming it can be removed.
              </T>
            ) : (
              <T>
                AI-uncertain files grouped by project and type, sorted largest first. Quarantine is
                recoverable for 7 days.
              </T>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {VERDICT_FILTERS.map((filter) => {
              const count =
                filter === "all"
                  ? artifacts.length
                  : artifacts.filter((a) => a.verdict === filter).length;
              return (
                <Button
                  key={filter}
                  size="xs"
                  variant={verdictFilter === filter ? "default" : "ghost"}
                  onClick={() => {
                    setVerdictFilter(filter);
                    setSelectedIds(new Set());
                  }}
                >
                  <span>{verdictLabel(filter)}</span>
                  <span className="ml-1 opacity-70">({count})</span>
                </Button>
              );
            })}
            {multiFileGroups.length > 0 ? (
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  setExpandedGroups(
                    allMultiExpanded ? new Set() : new Set(multiFileGroups.map((g) => g.key)),
                  )
                }
              >
                {allMultiExpanded ? gt`Collapse all groups` : gt`Expand all groups`}
              </Button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {isMustKeepTab ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busy || !canWrite || selectedUnlockable.length === 0}
                onClick={() =>
                  runBatchAndClear(
                    selectedUnlockable.map((item) => ({
                      kind: "unlock_to_review",
                      artifactId: item.id,
                    })),
                  )
                }
              >
                <LockOpenIcon className="size-3.5" />
                <T>
                  Unlock to Review (<Var>{selectedUnlockable.length}</Var>)
                </T>
              </Button>
            ) : (
              <>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy || !canWrite || selectedItems.length === 0}
                  onClick={() => {
                    const first = selectedItems[0];
                    const groupKey = first
                      ? `${first.projectRoot ?? projectNameFromArtifact(first, gt`Workspace`)}::${classifyFileCategory(first.filePath)}`
                      : "selected";
                    void onAskProjectAgent(
                      groupKey,
                      selectedItems.map((item) => item.id),
                    );
                  }}
                >
                  <BotIcon className="size-3.5 text-info" />
                  {busyAction === "ask_agent" ? (
                    <T>Consulting…</T>
                  ) : (
                    <T>
                      Ask Project Agent (<Var>{selectedItems.length}</Var>)
                    </T>
                  )}
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy || !canWrite || selectedItems.length === 0}
                  onClick={() =>
                    runBatchAndClear(
                      selectedItems.map((item) => ({
                        kind: "set_lifecycle",
                        artifactId: item.id,
                        lifecycle: "L2_milestone",
                      })),
                    )
                  }
                >
                  <BookmarkIcon className="size-3.5" />
                  <T>Keep for project</T>
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy || !canWrite || selectedItems.length === 0}
                  onClick={() =>
                    runBatchAndClear(
                      selectedItems.map((item) => ({
                        kind: "set_pinned",
                        artifactId: item.id,
                        pinned: true,
                      })),
                    )
                  }
                >
                  <LockIcon className="size-3.5" />
                  <T>Pin permanent</T>
                </Button>
                <Button
                  size="xs"
                  variant="destructive"
                  disabled={busy || !canWrite || selectedQuarantinable.length === 0}
                  onClick={() =>
                    runBatchAndClear(
                      selectedQuarantinable.map((item) => ({
                        kind: "quarantine_artifact",
                        artifactId: item.id,
                      })),
                    )
                  }
                >
                  <Trash2Icon className="size-3.5" />
                  <T>
                    Move to Quarantine (<Var>{selectedQuarantinable.length}</Var> ·{" "}
                    <Var>{formatBytes(selectedQuarantinableBytes)}</Var>)
                  </T>
                </Button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Grouped list sorted largest-first */}
      {groups.length === 0 ? (
        <div className="rounded-xl border border-border bg-card px-4 py-8 text-center text-xs text-muted-foreground">
          <T>No files match this filter. Run a project scan to populate the artifact ledger.</T>
        </div>
      ) : (
        <div className="space-y-3">
          {groups.map((group) => {
            const isSingle = group.items.length === 1;
            const isExpanded = isSingle || expandedGroups.has(group.key);
            const allSelected = group.items.every((item) => selectedIds.has(item.id));
            const someSelected = group.items.some((item) => selectedIds.has(item.id));
            const quarantinable = group.items.filter((item) => !isLockedMustKeep(item));
            const unlockable = group.items.filter((item) => isLockedMustKeep(item) && !item.inGit);
            const allGroupLocked = quarantinable.length === 0;
            const groupReport = agentReportsByKey[group.key] ?? null;
            const adviceByArtifactId = new Map(
              (groupReport?.items ?? []).map((entry) => [entry.artifactId, entry]),
            );

            return (
              <section key={group.key} className="rounded-xl border border-border bg-card">
                {/* Group header */}
                <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={allSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = !allSelected && someSelected;
                      }}
                      onChange={() => toggleGroupSelection(group)}
                      aria-label={`${group.projectName} ${categoryLabel(group.category)}`}
                    />
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {!isSingle ? (
                          <button
                            type="button"
                            className="inline-flex items-center gap-1 text-left text-xs font-semibold hover:underline"
                            onClick={() => toggleGroupExpand(group.key)}
                          >
                            {isExpanded ? (
                              <ChevronDownIcon className="size-3.5" />
                            ) : (
                              <ChevronRightIcon className="size-3.5" />
                            )}
                            <span>{group.projectName}</span>
                            <span className="text-muted-foreground">·</span>
                            <span>{categoryLabel(group.category)}</span>
                          </button>
                        ) : (
                          <span className="text-xs font-semibold">
                            {group.projectName} · {categoryLabel(group.category)}
                          </span>
                        )}
                        <Badge variant="secondary">
                          <T>
                            <Var>{group.items.length}</Var> files
                          </T>
                        </Badge>
                        {formatLocalTimestamp(group.latestUsedAt, locale) ? (
                          <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
                            <ClockIcon className="size-3" />
                            <T>
                              Last used:{" "}
                              <Var>{formatLocalTimestamp(group.latestUsedAt, locale)}</Var>
                            </T>
                          </span>
                        ) : null}
                        {group.projectRoot ? (
                          <span className="truncate text-2xs text-muted-foreground">
                            {shortenRoot(group.projectRoot)}
                          </span>
                        ) : null}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {categorySummary(group.category)}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-sm font-semibold tabular-nums">
                      {formatBytes(group.totalBytes)}
                    </span>
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={busy || !canWrite}
                      onClick={() =>
                        void onAskProjectAgent(
                          group.key,
                          group.items.slice(0, 12).map((item) => item.id),
                        )
                      }
                    >
                      <BotIcon className="size-3.5 text-info" />
                      {busyAction === "ask_agent" ? <T>Consulting…</T> : <T>Ask Project Agent</T>}
                    </Button>
                    {!isSingle ? (
                      allGroupLocked ? (
                        unlockable.length > 0 ? (
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={busy || !canWrite}
                            onClick={() =>
                              runBatchAndClear(
                                unlockable.map((item) => ({
                                  kind: "unlock_to_review",
                                  artifactId: item.id,
                                })),
                              )
                            }
                          >
                            <LockOpenIcon className="size-3.5" />
                            <T>Unlock group</T>
                          </Button>
                        ) : (
                          <Badge variant="outline">
                            <LockIcon className="mr-1 size-3" />
                            <T>Protected</T>
                          </Badge>
                        )
                      ) : (
                        <>
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={busy || !canWrite}
                            onClick={() =>
                              runBatchAndClear(
                                group.items.map((item) => ({
                                  kind: "set_pinned",
                                  artifactId: item.id,
                                  pinned: true,
                                })),
                              )
                            }
                          >
                            <T>Keep group</T>
                          </Button>
                          {quarantinable.length > 0 ? (
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={busy || !canWrite}
                              onClick={() =>
                                runBatchAndClear(
                                  quarantinable.map((item) => ({
                                    kind: "quarantine_artifact",
                                    artifactId: item.id,
                                  })),
                                )
                              }
                            >
                              <T>Quarantine group</T>
                            </Button>
                          ) : null}
                        </>
                      )
                    ) : null}
                  </div>
                </div>

                {/* Project Agent grounded analysis report for this group */}
                {groupReport?.groupSummary ? (
                  <div className="mx-4 mb-3 flex items-start gap-2 rounded-lg border border-info/30 bg-info/10 px-3 py-2 text-xs text-foreground">
                    <BotIcon className="mt-0.5 size-3.5 shrink-0 text-info" />
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-2xs font-semibold text-info">
                        <T>
                          Project Agent (<Var>{groupReport.agentUsed}</Var>)
                        </T>
                      </div>
                      <p className="text-xs leading-relaxed">{groupReport.groupSummary}</p>
                    </div>
                  </div>
                ) : null}

                {/* Expanded files sorted largest-first */}
                {isExpanded ? (
                  <div className="divide-y divide-border border-t border-border">
                    {group.items.map((item) => {
                      const cleanTitle = item.sessionRef
                        ? cleanSessionText(item.sessionRef.title)
                        : "";
                      const cleanSummaryRaw = item.sessionRef
                        ? cleanSessionText(item.sessionRef.summary)
                        : "";
                      const cleanSummary = isRawMarkdownReport(cleanSummaryRaw)
                        ? ""
                        : cleanSummaryRaw;
                      const userTriggerText = cleanSummary || cleanTitle;
                      const sessionTime = formatLocalTimestamp(item.sessionRef?.timestamp, locale);
                      const fileLastUsed = formatLocalTimestamp(item.lastUsedAt, locale);
                      const displayReason =
                        isZhUi && item.reason && !/[\u4e00-\u9fff]/.test(item.reason)
                          ? categorySummary(group.category)
                          : item.reason;
                      const itemAdvice = adviceByArtifactId.get(item.id) ?? null;
                      return (
                        <div
                          key={item.id}
                          className="flex items-start justify-between gap-4 px-4 py-2.5 pl-9"
                        >
                          <div className="flex min-w-0 items-start gap-2.5">
                            <input
                              type="checkbox"
                              className="mt-1"
                              checked={selectedIds.has(item.id)}
                              onChange={() => toggleId(item.id)}
                              aria-label={item.filePath}
                            />
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <code className="break-all text-xs font-medium">
                                  {relativeDisplayPath(item)}
                                </code>
                                <Badge variant="secondary">{lifecycleLabel(item.lifecycle)}</Badge>
                                <Badge
                                  variant={
                                    item.verdict === "safe_delete"
                                      ? "default"
                                      : item.verdict === "must_keep"
                                        ? "outline"
                                        : "secondary"
                                  }
                                >
                                  {verdictLabel(item.verdict)} · {Math.round(item.confidence * 100)}
                                  %
                                </Badge>
                                <Badge variant="outline">{item.sourceAgent}</Badge>
                                {fileLastUsed ? (
                                  <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
                                    <ClockIcon className="size-3" />
                                    <T>
                                      Last used: <Var>{fileLastUsed}</Var>
                                    </T>
                                  </span>
                                ) : null}
                                {item.pinned ? (
                                  <Badge variant="outline">
                                    <T>Pinned</T>
                                  </Badge>
                                ) : null}
                              </div>
                              <p className="text-xs text-muted-foreground">{displayReason}</p>
                              {itemAdvice && itemAdvice.codeReferences.length > 0 ? (
                                <div className="rounded-md border border-info/20 bg-info/5 px-2.5 py-1.5 text-2xs text-muted-foreground">
                                  <span className="font-medium text-info">
                                    <T>Code references:</T>
                                  </span>{" "}
                                  <code className="break-all">
                                    {itemAdvice.codeReferences.slice(0, 2).join(" | ")}
                                  </code>
                                </div>
                              ) : null}
                              {item.sessionRef && userTriggerText ? (
                                <div className="flex items-start gap-1.5 rounded-md bg-muted/50 px-2.5 py-1.5 text-2xs text-muted-foreground">
                                  <MessageSquareTextIcon className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
                                  <div className="min-w-0">
                                    <span className="font-medium text-foreground">
                                      <T>
                                        Triggered by prompt [
                                        <Var>
                                          {sessionTime
                                            ? `${item.sessionRef.agent} · ${sessionTime}`
                                            : item.sessionRef.agent}
                                        </Var>
                                        ]:
                                      </T>
                                    </span>{" "}
                                    <span>{userTriggerText}</span>
                                  </div>
                                </div>
                              ) : null}
                              {item.safetyBlockers.length > 0 ? (
                                <div className="text-2xs text-warning">
                                  <T>
                                    Safety guard: <Var>{item.safetyBlockers.join(" · ")}</Var>
                                  </T>
                                </div>
                              ) : null}
                            </div>
                          </div>

                          <div className="flex shrink-0 flex-col items-end gap-1.5">
                            <span className="text-xs font-semibold tabular-nums">
                              {formatBytes(item.sizeBytes)}
                            </span>
                            <div className="flex items-center gap-1">
                              {isLockedMustKeep(item) ? (
                                item.inGit ? (
                                  <Badge variant="outline">
                                    <LockIcon className="mr-1 size-3" />
                                    <T>Git Protected</T>
                                  </Badge>
                                ) : (
                                  <Button
                                    size="xs"
                                    variant="outline"
                                    disabled={busy || !canWrite}
                                    onClick={() =>
                                      runBatchAndClear([
                                        { kind: "unlock_to_review", artifactId: item.id },
                                      ])
                                    }
                                  >
                                    <LockOpenIcon className="size-3.5" />
                                    <T>Unlock to Review</T>
                                  </Button>
                                )
                              ) : (
                                <>
                                  {!isSingle ? (
                                    <Button
                                      size="xs"
                                      variant="ghost"
                                      disabled={busy || !canWrite}
                                      onClick={() => void onAskProjectAgent(group.key, [item.id])}
                                    >
                                      <BotIcon className="size-3 text-info" />
                                      <T>Ask Agent</T>
                                    </Button>
                                  ) : null}
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    disabled={busy || !canWrite}
                                    onClick={() =>
                                      runBatchAndClear([
                                        {
                                          kind: "set_pinned",
                                          artifactId: item.id,
                                          pinned: true,
                                        },
                                      ])
                                    }
                                  >
                                    {gt`Keep permanently`}
                                  </Button>
                                  <Button
                                    size="xs"
                                    variant="outline"
                                    disabled={busy || !canWrite}
                                    onClick={() =>
                                      runBatchAndClear([
                                        { kind: "quarantine_artifact", artifactId: item.id },
                                      ])
                                    }
                                  >
                                    <T>Move to Quarantine</T>
                                  </Button>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
