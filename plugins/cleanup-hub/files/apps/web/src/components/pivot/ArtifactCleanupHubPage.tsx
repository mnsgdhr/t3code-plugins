import type {
  EnvironmentId,
  PivotCleanupActionItem,
  PivotCleanupAskProjectAgentResult,
  PivotCleanupBenchmarkInput,
  PivotCleanupBenchmarkResult,
  PivotCleanupUpdateConfigInput,
  PivotRebuildableCacheItem,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, Var, useGT } from "gt-react";
import {
  ArchiveRestoreIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  FolderSearchIcon,
  HardDriveIcon,
  ListChecksIcon,
  MonitorIcon,
  RefreshCwIcon,
  ServerIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { useFormattingLocale } from "../../i18n/I18nProvider";

import {
  useEnvironmentIdentities,
  useEnvironmentProviders,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbText } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { ArtifactCleanupConfigTab } from "./ArtifactCleanupConfigTab";
import { ArtifactCleanupOverviewTab } from "./ArtifactCleanupOverviewTab";
import { ArtifactQuarantineTab } from "./ArtifactQuarantineTab";
import { ArtifactReviewQueueTab } from "./ArtifactReviewQueueTab";
import { usePivotAction } from "./usePivotAction";

type CleanupTab = "overview" | "review" | "quarantine" | "config";

export function ArtifactCleanupHubPage() {
  const gt = useGT();
  const locale = useFormattingLocale();
  const navigate = useNavigate();
  const search = useSearch({ from: "/_chat/cleanup-hub" });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environments = useEnvironmentIdentities();
  const providersByEnv = useEnvironmentProviders();

  const [overrideEnvId, setOverrideEnvId] = useState<EnvironmentId | null>(null);
  const [selectedRoots, setSelectedRoots] = useState<ReadonlySet<string>>(() => new Set());
  const [scopeOpen, setScopeOpen] = useState(false);
  const [benchmarkResult, setBenchmarkResult] = useState<PivotCleanupBenchmarkResult | null>(null);
  const [agentReportsByKey, setAgentReportsByKey] = useState<
    Readonly<Record<string, PivotCleanupAskProjectAgentResult>>
  >({});
  const { busyAction, isBusy, errorMessage, runAction } = usePivotAction<string>();

  const targetEnvironmentId: EnvironmentId | null =
    overrideEnvId ??
    (search.environmentId as EnvironmentId | undefined) ??
    primaryEnvironmentId ??
    environments[0]?.environmentId ??
    null;

  const activeTab: CleanupTab = search.tab ?? "overview";
  const providers = targetEnvironmentId ? (providersByEnv.get(targetEnvironmentId) ?? []) : [];

  const canWrite = useAtomValue(
    serverEnvironment.pivotCleanupApplyActions.permissionAtom(targetEnvironmentId),
  );

  const dashboardQuery = useEnvironmentQuery(
    targetEnvironmentId
      ? serverEnvironment.pivotCleanupGetDashboard({
          environmentId: targetEnvironmentId,
          input: undefined,
        })
      : null,
  );
  const artifactsQuery = useEnvironmentQuery(
    targetEnvironmentId
      ? serverEnvironment.pivotCleanupListArtifacts({
          environmentId: targetEnvironmentId,
          input: { limit: 300 },
        })
      : null,
  );
  const cachesQuery = useEnvironmentQuery(
    targetEnvironmentId
      ? serverEnvironment.pivotCleanupListCaches({
          environmentId: targetEnvironmentId,
          input: {},
        })
      : null,
  );
  const quarantineQuery = useEnvironmentQuery(
    targetEnvironmentId
      ? serverEnvironment.pivotCleanupListQuarantine({
          environmentId: targetEnvironmentId,
          input: undefined,
        })
      : null,
  );

  const scanNowCmd = useAtomCommand(serverEnvironment.pivotCleanupScanNow);
  const runTier1Cmd = useAtomCommand(serverEnvironment.pivotCleanupRunTier1);
  const applyActionsCmd = useAtomCommand(serverEnvironment.pivotCleanupApplyActions);
  const updateConfigCmd = useAtomCommand(serverEnvironment.pivotCleanupUpdateConfig);
  const restoreQuarantineCmd = useAtomCommand(serverEnvironment.pivotCleanupRestoreQuarantine);
  const purgeQuarantineCmd = useAtomCommand(serverEnvironment.pivotCleanupPurgeQuarantine);
  const benchmarkModelsCmd = useAtomCommand(serverEnvironment.pivotCleanupBenchmarkModels);
  const askProjectAgentCmd = useAtomCommand(serverEnvironment.pivotCleanupAskProjectAgent);

  const dashboard = dashboardQuery.data ?? null;
  const allArtifacts = artifactsQuery.data ?? [];
  const allCaches = cachesQuery.data ?? [];
  const quarantine = quarantineQuery.data ?? [];

  const matchesSelectedRoot = (root: string | null) =>
    selectedRoots.size === 0 || (root !== null && selectedRoots.has(root));

  const artifacts = allArtifacts.filter((item) => matchesSelectedRoot(item.projectRoot));
  const caches = allCaches.filter((item) => matchesSelectedRoot(item.projectRoot));

  const tier2Caches = caches
    .filter((c) => c.tier === "tier2_stale_cache")
    .toSorted((a, b) => b.sizeBytes - a.sizeBytes);
  const tier3Caches = caches
    .filter((c) => c.tier === "tier3_active_cache")
    .toSorted((a, b) => b.sizeBytes - a.sizeBytes);

  const selectedEnv = environments.find((env) => env.environmentId === targetEnvironmentId) ?? null;

  const setTab = (next: CleanupTab) => {
    void navigate({
      to: "/cleanup-hub",
      search: {
        environmentId: targetEnvironmentId ?? undefined,
        tab: next,
      },
      replace: true,
    });
  };

  const toggleProjectRoot = (root: string) => {
    setSelectedRoots((prev) => {
      const next = new Set(prev);
      if (next.has(root)) next.delete(root);
      else next.add(root);
      return next;
    });
  };

  const handleScanNow = () => {
    if (!targetEnvironmentId) return;
    void runAction(
      "scan",
      async () => {
        const result = await scanNowCmd({
          environmentId: targetEnvironmentId,
          input: {
            projectRoots: selectedRoots.size > 0 ? [...selectedRoots] : undefined,
            includeExternalSessions: true,
            includeCaches: true,
            runTriage: true,
            dryRun: true,
            preferredLanguage: locale,
          },
        });
        if (result._tag === "Success") {
          toastManager.add({
            type: "success",
            title: gt`Cleanup scan complete`,
            description: gt`Scanned ${result.value.tier1ScannedCount} files (${result.value.tier1NeedsReviewCount} for review) and ${result.value.tier2CacheCount + result.value.tier3CacheCount} caches.`,
          });
        }
        return result;
      },
      gt`Failed to scan projects.`,
    );
  };

  const handleRunTier1 = (dryRun: boolean) => {
    if (!targetEnvironmentId) return;
    void runAction(
      "tier1",
      async () => {
        const result = await runTier1Cmd({
          environmentId: targetEnvironmentId,
          input: { dryRun },
        });
        if (result._tag === "Success") {
          toastManager.add({
            type: "success",
            title: dryRun ? gt`Tier 1 dry-run complete` : gt`Tier 1 cleanup complete`,
            description: dryRun
              ? gt`${result.value.tier1SafeDeleteCount} safe-to-delete files identified.`
              : gt`Moved ${result.value.tier1QuarantinedCount} files to quarantine.`,
          });
        }
        return result;
      },
      gt`Failed to run Tier 1 cleanup.`,
    );
  };

  const handleApplyActions = async (actions: ReadonlyArray<PivotCleanupActionItem>) => {
    if (!targetEnvironmentId || actions.length === 0) return;
    await runAction(
      "actions",
      async () => {
        const result = await applyActionsCmd({
          environmentId: targetEnvironmentId,
          input: { actions: [...actions] },
        });
        if (result._tag === "Success") {
          toastManager.add({
            type: result.value.failed > 0 ? "warning" : "success",
            title: gt`Applied ${result.value.succeeded} actions`,
            description:
              result.value.failed > 0
                ? (result.value.errors[0] ?? gt`${result.value.failed} actions failed.`)
                : undefined,
          });
        }
        return result;
      },
      gt`Failed to apply cleanup actions.`,
    );
  };

  const handleDeleteCaches = (items: ReadonlyArray<PivotRebuildableCacheItem>) =>
    handleApplyActions(
      items.map((item) => ({
        kind: "delete_cache" as const,
        cachePath: item.cachePath,
        projectRoot: item.projectRoot,
      })),
    );

  const handleSaveConfig = (patch: PivotCleanupUpdateConfigInput) => {
    if (!targetEnvironmentId) return;
    void runAction(
      "config",
      async () => {
        const result = await updateConfigCmd({
          environmentId: targetEnvironmentId,
          input: patch,
        });
        if (result._tag === "Success") {
          toastManager.add({
            type: "success",
            title: gt`Cleanup settings saved`,
          });
        }
        return result;
      },
      gt`Failed to save cleanup settings.`,
    );
  };

  const handleRestoreQuarantine = (ids: ReadonlyArray<string>) => {
    if (!targetEnvironmentId || ids.length === 0) return;
    void runAction(
      "restore",
      async () => {
        const result = await restoreQuarantineCmd({
          environmentId: targetEnvironmentId,
          input: { ids: [...ids] },
        });
        if (result._tag === "Success") {
          toastManager.add({
            type: "success",
            title: gt`Restored ${result.value.processed} files`,
          });
        }
        return result;
      },
      gt`Failed to restore quarantined files.`,
    );
  };

  const handlePurgeQuarantine = (ids: ReadonlyArray<string>) => {
    if (!targetEnvironmentId || ids.length === 0) return;
    void runAction(
      "purge",
      async () => {
        const result = await purgeQuarantineCmd({
          environmentId: targetEnvironmentId,
          input: { ids: [...ids] },
        });
        if (result._tag === "Success") {
          toastManager.add({
            type: "success",
            title: gt`Permanently purged ${result.value.processed} files`,
          });
        }
        return result;
      },
      gt`Failed to purge quarantined files.`,
    );
  };

  const handleRunBenchmark = (input: PivotCleanupBenchmarkInput) => {
    if (!targetEnvironmentId) return;
    void runAction(
      "benchmark",
      async () => {
        const result = await benchmarkModelsCmd({
          environmentId: targetEnvironmentId,
          input,
        });
        if (result._tag === "Success") {
          setBenchmarkResult(result.value);
        }
        return result;
      },
      gt`Failed to run model comparison.`,
    );
  };

  const handleAskProjectAgent = async (
    groupKey: string,
    artifactIds: ReadonlyArray<string>,
  ): Promise<void> => {
    if (!targetEnvironmentId || artifactIds.length === 0) return;
    await runAction(
      "ask_agent",
      async () => {
        const result = await askProjectAgentCmd({
          environmentId: targetEnvironmentId,
          input: {
            artifactIds: artifactIds.slice(0, 12),
            preferredLanguage: locale,
          },
        });
        if (result._tag === "Success") {
          setAgentReportsByKey((prev) => ({
            ...prev,
            [groupKey]: result.value,
          }));
          toastManager.add({
            type: "success",
            title: gt`Project agent analysis complete`,
            description: gt`Evaluated ${result.value.updatedCount} files with ${result.value.agentUsed}.`,
          });
        }
        return result;
      },
      gt`Failed to consult project agent.`,
    );
  };

  return (
    <SidebarInset className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <WorkspacePageHeader
        electron={isElectron}
        className="shrink-0 justify-between border-b border-border"
      >
        <WorkspaceBreadcrumb ariaLabel={gt`Storage and Artifact Cleanup Hub`}>
          <WorkspaceBreadcrumbText>
            <T>Storage & Artifact Cleanup Hub</T>
          </WorkspaceBreadcrumbText>
        </WorkspaceBreadcrumb>
        <div className="flex items-center gap-2">
          {dashboard ? (
            <span className="hidden text-2xs text-muted-foreground sm:inline">
              <T>
                <Var>{dashboard.externalSessionsIndexed}</Var> Codex/Antigravity/Pi sessions
              </T>
            </span>
          ) : null}
          <Button size="xs" disabled={isBusy || !targetEnvironmentId} onClick={handleScanNow}>
            <RefreshCwIcon className="size-3.5" />
            {busyAction === "scan" ? <T>Scanning…</T> : <T>Scan Projects</T>}
          </Button>
        </div>
      </WorkspacePageHeader>

      {/* Fixed compact control header (pinned while content below scrolls) */}
      <div className="shrink-0 border-b border-border bg-background/95 px-6 py-2.5 backdrop-blur-sm">
        <div className="mx-auto max-w-5xl space-y-2.5">
          {/* Row 1: Machine switcher (left) + Project scope filter (right) */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {environments.length > 0 ? (
              <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-border bg-muted/40 p-0.5">
                {environments.map((env) => {
                  const active = env.environmentId === targetEnvironmentId;
                  const isLocal = env.environmentId === primaryEnvironmentId;
                  return (
                    <Button
                      key={String(env.environmentId)}
                      size="xs"
                      variant={active ? "default" : "ghost"}
                      onClick={() => {
                        setOverrideEnvId(env.environmentId);
                        setSelectedRoots(new Set());
                        setBenchmarkResult(null);
                        setAgentReportsByKey({});
                      }}
                    >
                      {isLocal ? (
                        <MonitorIcon className="size-3.5" />
                      ) : (
                        <ServerIcon className="size-3.5" />
                      )}
                      <span>{env.label}</span>
                      {isLocal ? (
                        <span className="ml-0.5 opacity-75">
                          (<T>This Mac</T>)
                        </span>
                      ) : null}
                    </Button>
                  );
                })}
              </div>
            ) : null}

            {dashboard && dashboard.availableProjectRoots.length > 0 ? (
              <div className="flex items-center gap-1.5">
                {selectedRoots.size > 0 ? (
                  <Button size="xs" variant="ghost" onClick={() => setSelectedRoots(new Set())}>
                    <T>All projects</T>
                  </Button>
                ) : null}
                <Button
                  size="xs"
                  variant={selectedRoots.size > 0 ? "secondary" : "outline"}
                  onClick={() => setScopeOpen((open) => !open)}
                >
                  <FolderSearchIcon className="size-3.5" />
                  {selectedRoots.size > 0 ? (
                    <T>
                      <Var>{selectedRoots.size}</Var> /{" "}
                      <Var>{dashboard.availableProjectRoots.length}</Var> projects
                    </T>
                  ) : (
                    <T>
                      All <Var>{dashboard.availableProjectRoots.length}</Var> projects
                    </T>
                  )}
                  {scopeOpen ? (
                    <ChevronUpIcon className="size-3.5" />
                  ) : (
                    <ChevronDownIcon className="size-3.5" />
                  )}
                </Button>
              </div>
            ) : null}
          </div>

          {/* Collapsible project filter tray */}
          {scopeOpen && dashboard && dashboard.availableProjectRoots.length > 0 ? (
            <div className="flex flex-wrap gap-1.5 rounded-lg border border-border bg-card px-3 py-2">
              {dashboard.availableProjectRoots.map((proj) => {
                const selected = selectedRoots.has(proj.workspaceRoot);
                return (
                  <Button
                    key={proj.workspaceRoot}
                    size="xs"
                    variant={selected ? "default" : "outline"}
                    onClick={() => toggleProjectRoot(proj.workspaceRoot)}
                  >
                    {proj.name}
                  </Button>
                );
              })}
            </div>
          ) : null}

          {/* Row 2: Section tabs */}
          <div className="flex flex-wrap items-center gap-1">
            <Button
              size="xs"
              variant={activeTab === "overview" ? "default" : "ghost"}
              onClick={() => setTab("overview")}
            >
              <HardDriveIcon className="size-3.5" />
              <T>3-Tier Overview</T>
            </Button>
            <Button
              size="xs"
              variant={activeTab === "review" ? "default" : "ghost"}
              onClick={() => setTab("review")}
            >
              <ListChecksIcon className="size-3.5" />
              <T>Review Queue</T>
              {dashboard && dashboard.tier1.needsReviewCount > 0 ? (
                <Badge variant="secondary">{dashboard.tier1.needsReviewCount}</Badge>
              ) : null}
            </Button>
            <Button
              size="xs"
              variant={activeTab === "quarantine" ? "default" : "ghost"}
              onClick={() => setTab("quarantine")}
            >
              <ArchiveRestoreIcon className="size-3.5" />
              <T>Quarantine</T>
              {dashboard && dashboard.quarantine.activeCount > 0 ? (
                <Badge variant="secondary">{dashboard.quarantine.activeCount}</Badge>
              ) : null}
            </Button>
            <Button
              size="xs"
              variant={activeTab === "config" ? "default" : "ghost"}
              onClick={() => setTab("config")}
            >
              <SlidersHorizontalIcon className="size-3.5" />
              <T>Model & Policy</T>
            </Button>
          </div>

          {errorMessage ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
              {errorMessage}
            </div>
          ) : null}

          {busyAction ? (
            <div className="rounded-lg border border-info/40 bg-info/10 px-3 py-1.5 text-xs text-info">
              {busyAction === "actions"
                ? gt`Cleaning selected files and caches in the background. Large build directories may take 10 to 90 seconds…`
                : busyAction === "scan"
                  ? gt`Scanning projects, indexing Codex/Antigravity/Pi sessions, and measuring caches…`
                  : busyAction === "tier1"
                    ? gt`Running Tier 1 scan and cleanup sweep…`
                    : busyAction === "ask_agent"
                      ? gt`Consulting local project agent with codebase references and session history…`
                      : gt`Processing cleanup operation…`}
            </div>
          ) : null}
        </div>
      </div>

      {/* Scrollable content region */}
      <div className="scrollbar-gutter-both flex-1 overflow-y-auto px-6 py-4">
        <div className="mx-auto max-w-5xl space-y-4">
          {!dashboard ? (
            dashboardQuery.error ? (
              <div className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-6 text-xs text-foreground">
                <p className="font-medium">
                  <T>
                    Cleanup Hub is not yet available on{" "}
                    <Var>{selectedEnv?.label ?? "this device"}</Var>.
                  </T>
                </p>
                <p className="mt-1 text-muted-foreground">
                  <T>
                    Update and restart the Pivot-T3 server on that machine to scan and clean its
                    projects remotely from here.
                  </T>
                </p>
              </div>
            ) : (
              <div className="rounded-xl border border-border bg-card px-4 py-10 text-center text-xs text-muted-foreground">
                <T>Loading cleanup telemetry for selected environment…</T>
              </div>
            )
          ) : activeTab === "overview" ? (
            <ArtifactCleanupOverviewTab
              dashboard={dashboard}
              tier2Caches={tier2Caches}
              tier3Caches={tier3Caches}
              busy={isBusy}
              busyAction={busyAction}
              canWrite={canWrite}
              onRunTier1={handleRunTier1}
              onEnableAutoCleanup={() => handleSaveConfig({ enabled: true, dryRunOnly: false })}
              onDeleteCaches={handleDeleteCaches}
              onJumpToReview={() => setTab("review")}
            />
          ) : activeTab === "review" ? (
            <ArtifactReviewQueueTab
              artifacts={artifacts}
              busy={isBusy}
              busyAction={busyAction}
              canWrite={canWrite}
              agentReportsByKey={agentReportsByKey}
              onApplyActions={handleApplyActions}
              onAskProjectAgent={handleAskProjectAgent}
            />
          ) : activeTab === "quarantine" ? (
            <ArtifactQuarantineTab
              entries={quarantine}
              busy={isBusy}
              canWrite={canWrite}
              onRestore={handleRestoreQuarantine}
              onPurge={handlePurgeQuarantine}
            />
          ) : (
            <ArtifactCleanupConfigTab
              key={`${String(targetEnvironmentId)}:${dashboard.config.updatedAt}`}
              config={dashboard.config}
              providers={providers}
              busy={isBusy}
              canWrite={canWrite}
              benchmarkResult={benchmarkResult}
              onSaveConfig={handleSaveConfig}
              onRunBenchmark={handleRunBenchmark}
            />
          )}
        </div>
      </div>
    </SidebarInset>
  );
}
