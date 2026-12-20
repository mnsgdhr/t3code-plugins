import type { PivotCleanupDashboard, PivotRebuildableCacheItem } from "@t3tools/contracts";
import { T, Var, useGT } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  HardDriveIcon,
  LayersIcon,
  PlayIcon,
  ShieldCheckIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { formatBytes } from "../../lib/formatBytes";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";

function shortenProjectRoot(projectRoot: string): string {
  const parts = projectRoot.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return projectRoot;
  return `…/${parts.slice(-2).join("/")}`;
}

function formatLocalRunTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso.slice(0, 16).replace("T", " ");
  return new Intl.DateTimeFormat(undefined, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(ms);
}

export function ArtifactCleanupOverviewTab({
  dashboard,
  tier2Caches,
  tier3Caches,
  busy,
  busyAction,
  canWrite,
  onRunTier1,
  onEnableAutoCleanup,
  onDeleteCaches,
  onJumpToReview,
}: {
  readonly dashboard: PivotCleanupDashboard;
  readonly tier2Caches: ReadonlyArray<PivotRebuildableCacheItem>;
  readonly tier3Caches: ReadonlyArray<PivotRebuildableCacheItem>;
  readonly busy: boolean;
  readonly busyAction: string | null;
  readonly canWrite: boolean;
  readonly onRunTier1: (dryRun: boolean) => void;
  readonly onEnableAutoCleanup: () => void;
  readonly onDeleteCaches: (items: ReadonlyArray<PivotRebuildableCacheItem>) => Promise<void>;
  readonly onJumpToReview: () => void;
}) {
  const gt = useGT();
  const [selectedTier2, setSelectedTier2] = useState<ReadonlySet<string>>(() => new Set());
  const [selectedTier3, setSelectedTier3] = useState<ReadonlySet<string>>(() => new Set());
  const [tier3Expanded, setTier3Expanded] = useState(false);

  const toggleSelection = (
    setter: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>,
    id: string,
  ) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedTier2Items = tier2Caches.filter((c) => selectedTier2.has(c.id));
  const selectedTier2Bytes = selectedTier2Items.reduce((sum, c) => sum + c.sizeBytes, 0);
  const selectedTier3Items = tier3Caches.filter((c) => selectedTier3.has(c.id));
  const selectedTier3Bytes = selectedTier3Items.reduce((sum, c) => sum + c.sizeBytes, 0);
  const tier2ReclaimableBytes = tier2Caches.reduce((sum, c) => sum + c.sizeBytes, 0);
  const tier2ProjectCount = new Set(tier2Caches.map((c) => c.projectRoot)).size;
  const tier3ReclaimableBytes = tier3Caches.reduce((sum, c) => sum + c.sizeBytes, 0);
  const tier3ProjectCount = new Set(tier3Caches.map((c) => c.projectRoot)).size;

  const isAutoCleanupActive = dashboard.config.enabled && !dashboard.config.dryRunOnly;
  const isObserveOnly = dashboard.config.enabled && dashboard.config.dryRunOnly;

  return (
    <div className="space-y-6">
      {/* Three-tier summary cards */}
      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <ShieldCheckIcon className="size-4 text-success" />
              <T>Tier 1 · Safe Auto Junk</T>
            </div>
            {isAutoCleanupActive ? (
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-success/30 bg-success/15 px-2 py-0.5 text-2xs font-medium text-success">
                <span className="size-1.5 rounded-full bg-success" />
                <T>Auto Running</T>
              </span>
            ) : isObserveOnly ? (
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-warning/30 bg-warning/15 px-2 py-0.5 text-2xs font-medium text-warning">
                <span className="size-1.5 rounded-full bg-warning" />
                <T>Observe Only</T>
              </span>
            ) : (
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-muted px-2 py-0.5 text-2xs font-medium text-muted-foreground">
                <span className="size-1.5 rounded-full bg-muted-foreground" />
                <T>Paused</T>
              </span>
            )}
          </div>
          <div className="mt-3 text-2xl font-bold tabular-nums">
            {formatBytes(
              dashboard.tier1.safeDeleteBytes +
                dashboard.tier1.scratchDirBytes +
                dashboard.tier1.screenshotBytes,
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            <T>
              <Var>{dashboard.tier1.safeDeleteCount}</Var> safe-to-delete files ·{" "}
              <Var>{dashboard.tier1.needsReviewCount}</Var> awaiting human review
            </T>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            <T>
              Scratch: <Var>{formatBytes(dashboard.tier1.scratchDirBytes)}</Var> · Screenshots:{" "}
              <Var>{formatBytes(dashboard.tier1.screenshotBytes)}</Var>
            </T>
          </p>
          <p className="mt-1.5 text-2xs text-muted-foreground">
            {isAutoCleanupActive ? (
              <T>
                Auto-sweeps every <Var>{dashboard.config.tier1AutoScheduleHours}</Var>h into 7-day
                quarantine
              </T>
            ) : isObserveOnly ? (
              <T>
                Checks every <Var>{dashboard.config.tier1AutoScheduleHours}</Var>h without deleting
                files yet
              </T>
            ) : (
              <T>Automatic scheduled sweep is off</T>
            )}
          </p>
          {dashboard.latestRun ? (
            <p className="mt-0.5 text-2xs text-muted-foreground">
              <T>
                Last sweep: <Var>{formatLocalRunTime(dashboard.latestRun.finishedAt)}</Var> (
                <Var>{dashboard.latestRun.tier1ScannedCount}</Var> checked)
              </T>
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap gap-2">
            {!isAutoCleanupActive ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busy || !canWrite}
                onClick={onEnableAutoCleanup}
              >
                <ShieldCheckIcon className="size-3.5 text-success" />
                <T>Enable Auto Cleanup</T>
              </Button>
            ) : null}
            <Button
              size="xs"
              disabled={
                busy ||
                !canWrite ||
                (dashboard.tier1.safeDeleteCount === 0 &&
                  dashboard.tier1.scratchDirBytes === 0 &&
                  dashboard.tier1.screenshotBytes === 0)
              }
              onClick={() => onRunTier1(false)}
            >
              <Trash2Icon className="size-3.5" />
              {busyAction === "tier1" ? <T>Running…</T> : <T>Clean Now (Quarantine)</T>}
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={busy || !canWrite}
              onClick={() => onRunTier1(true)}
            >
              <PlayIcon className="size-3.5" />
              {busyAction === "tier1" ? <T>Running…</T> : <T>Preview Sweep (No Delete)</T>}
            </Button>
            {dashboard.tier1.needsReviewCount > 0 ? (
              <Button size="xs" variant="ghost" onClick={onJumpToReview}>
                <T>
                  Review uncertain (<Var>{dashboard.tier1.needsReviewCount}</Var>)
                </T>
              </Button>
            ) : null}
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <HardDriveIcon className="size-4 text-warning" />
              <T>Tier 2 · Stale Project Caches</T>
            </div>
            <Badge variant="outline">
              <T>Manual</T>
            </Badge>
          </div>
          <div className="mt-3 text-2xl font-bold tabular-nums">
            {formatBytes(tier2ReclaimableBytes)}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            <T>
              <Var>{tier2Caches.length}</Var> rebuildable caches across{" "}
              <Var>{tier2ProjectCount}</Var> completed/stale projects (≥{" "}
              <Var>{dashboard.config.tier2StaleProjectDays}</Var>d idle)
            </T>
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            <T>Source code, docs, and data remain untouched.</T>
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <LayersIcon className="size-4 text-info" />
              <T>Tier 3 · Active Project Caches</T>
            </div>
            <Badge variant="outline">
              <T>Emergency Manual</T>
            </Badge>
          </div>
          <div className="mt-3 text-2xl font-bold tabular-nums">
            {formatBytes(tier3ReclaimableBytes)}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            <T>
              <Var>{tier3Caches.length}</Var> rebuildable caches across{" "}
              <Var>{tier3ProjectCount}</Var> active projects
            </T>
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            <T>Stop active builds before deleting caches. This action cannot be undone.</T>
          </p>
        </div>
      </div>

      {/* Tier 2 cache list */}
      <section className="rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold">
              <T>Tier 2 · Stale & Completed Project Rebuildable Caches</T>
            </h3>
            <p className="text-xs text-muted-foreground">
              <T>Deleting a cache removes the entire directory immediately. You cannot restore it from quarantine.</T>
            </p>
          </div>
          <div className="flex items-center gap-2">
            {tier2Caches.length > 0 ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  setSelectedTier2(
                    selectedTier2.size === tier2Caches.length
                      ? new Set()
                      : new Set(tier2Caches.map((c) => c.id)),
                  )
                }
              >
                {selectedTier2.size === tier2Caches.length ? gt`Deselect all` : gt`Select all`}
              </Button>
            ) : null}
            <Button
              size="xs"
              disabled={busy || !canWrite || selectedTier2Items.length === 0}
              onClick={() => {
                void onDeleteCaches(selectedTier2Items).then(() => {
                  setSelectedTier2(new Set());
                });
              }}
            >
              <Trash2Icon className="size-3.5" />
              {busyAction === "actions" ? (
                <T>Cleaning…</T>
              ) : (
                <T>
                  Delete permanently (<Var>{formatBytes(selectedTier2Bytes)}</Var>)
                </T>
              )}
            </Button>
          </div>
        </div>
        {tier2Caches.length === 0 ? (
          <div className="px-4 py-6 text-xs text-muted-foreground">
            <T>
              No stale project caches detected yet. Click "Scan Projects" above to inspect
              directories.
            </T>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {tier2Caches.map((item) => (
              <label
                key={item.id}
                className="flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5 hover:bg-muted/40"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <input
                    type="checkbox"
                    checked={selectedTier2.has(item.id)}
                    onChange={() => toggleSelection(setSelectedTier2, item.id)}
                    aria-label={item.cachePath}
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
                      <span className="truncate">{item.projectName}</span>
                      <span className="truncate text-2xs font-normal text-muted-foreground">
                        {shortenProjectRoot(item.projectRoot)}
                      </span>
                      <code className="rounded bg-muted px-1.5 py-0.5 text-2xs">
                        {item.relativePath}
                      </code>
                      <Badge variant="secondary">{item.cacheKind}</Badge>
                    </div>
                    <div className="mt-0.5 truncate text-2xs text-muted-foreground">
                      <T>
                        Idle <Var>{item.projectInactiveDays}</Var>d · Rebuild:{" "}
                        <code>
                          <Var>{item.rebuildCommand}</Var>
                        </code>
                      </T>
                    </div>
                  </div>
                </div>
                <span className="shrink-0 text-xs font-semibold tabular-nums">
                  {formatBytes(item.sizeBytes)}
                </span>
              </label>
            ))}
          </div>
        )}
      </section>

      {/* Tier 3 cache list (collapsed by default) */}
      <section className="rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <button
            type="button"
            className="flex items-center gap-2 text-left text-sm font-semibold"
            onClick={() => setTier3Expanded((open) => !open)}
          >
            {tier3Expanded ? (
              <ChevronDownIcon className="size-4" />
            ) : (
              <ChevronRightIcon className="size-4" />
            )}
            <T>
              Tier 3 · Active Project Rebuildable Caches (<Var>{tier3Caches.length}</Var> ·{" "}
              <Var>{formatBytes(tier3ReclaimableBytes)}</Var>)
            </T>
          </button>
          {tier3Expanded ? (
            <Button
              size="xs"
              variant="destructive"
              disabled={busy || !canWrite || selectedTier3Items.length === 0}
              onClick={() => {
                void onDeleteCaches(selectedTier3Items).then(() => {
                  setSelectedTier3(new Set());
                });
              }}
            >
              <Trash2Icon className="size-3.5" />
              {busyAction === "actions" ? (
                <T>Cleaning…</T>
              ) : (
                <T>
                  Delete permanently (<Var>{formatBytes(selectedTier3Bytes)}</Var>)
                </T>
              )}
            </Button>
          ) : null}
        </div>
        {tier3Expanded ? (
          tier3Caches.length === 0 ? (
            <div className="border-t border-border px-4 py-5 text-xs text-muted-foreground">
              <T>No active project caches found.</T>
            </div>
          ) : (
            <div className="divide-y divide-border border-t border-border">
              {tier3Caches.map((item) => (
                <label
                  key={item.id}
                  className="flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5 hover:bg-muted/40"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <input
                      type="checkbox"
                      checked={selectedTier3.has(item.id)}
                      onChange={() => toggleSelection(setSelectedTier3, item.id)}
                      aria-label={item.cachePath}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
                        <span className="truncate">{item.projectName}</span>
                        <span className="truncate text-2xs font-normal text-muted-foreground">
                          {shortenProjectRoot(item.projectRoot)}
                        </span>
                        <code className="rounded bg-muted px-1.5 py-0.5 text-2xs">
                          {item.relativePath}
                        </code>
                        <Badge variant="outline">{item.cacheKind}</Badge>
                      </div>
                      <div className="mt-0.5 truncate text-2xs text-muted-foreground">
                        <T>
                          Rebuild:{" "}
                          <code>
                            <Var>{item.rebuildCommand}</Var>
                          </code>
                        </T>
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 text-xs font-semibold tabular-nums">
                    {formatBytes(item.sizeBytes)}
                  </span>
                </label>
              ))}
            </div>
          )
        ) : null}
      </section>
    </div>
  );
}
