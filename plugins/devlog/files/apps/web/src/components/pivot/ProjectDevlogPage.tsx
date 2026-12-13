import { useAtomValue } from "@effect/atom-react";
import {
  ProjectId,
  type EnvironmentId,
  type PivotDevlogEntryStatus,
  type PivotProjectDevlog,
} from "@t3tools/contracts";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT, useLocale, Var } from "gt-react";
import {
  ArrowLeftIcon,
  CpuIcon,
  FileTextIcon,
  FolderGit2Icon,
  GitCommitHorizontalIcon,
  Maximize2Icon,
  MinusIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { agentSessionImport } from "../../state/agentSessions";
import { useProjects, useThreadShells } from "../../state/entities";
import { useEnvironmentIdentities, usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { summarizeLiveThreadsByProject } from "./pivotLiveThreadSync";
import { devlogProjectRefKey, resolveDevlogTarget } from "./projectDevlogTarget";
import { ProjectDevlogCanvas } from "./ProjectDevlogCanvas";
import { ProjectDevlogDetailDrawer } from "./ProjectDevlogDetailDrawer";
import {
  clampDevlogFontScale,
  computeDevlogTimelineLayout,
  DEVLOG_FONT_SCALE_MAX,
  DEVLOG_FONT_SCALE_MIN,
  DEVLOG_FONT_SCALE_STEP,
  DEVLOG_ZOOM_MAX,
  DEVLOG_ZOOM_MIN,
  DEVLOG_ZOOM_STEP,
  fitDevlogCamera,
  stepDevlogZoomScale,
  zoomDevlogCameraAtPoint,
  type DevlogCamera,
} from "./projectDevlogLayout";

const DEVLOG_FONT_SCALE_STORAGE_KEY = "pivot.devlog.fontScale.v1";

function readInitialDevlogFontScale(): number {
  if (typeof window === "undefined") return 1;
  try {
    const raw = window.localStorage.getItem(DEVLOG_FONT_SCALE_STORAGE_KEY);
    if (!raw) return 1;
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) ? clampDevlogFontScale(parsed) : 1;
  } catch {
    return 1;
  }
}

export function ProjectDevlogPage() {
  const gt = useGT();
  const locale = useLocale();
  const navigate = useNavigate();
  const search = useSearch({ from: "/_chat/war-room" });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environments = useEnvironmentIdentities();
  const projects = useProjects();
  const allThreadShells = useThreadShells();

  const environmentLabelById = new Map(
    environments.map((env) => [String(env.environmentId), env.label] as const),
  );
  const searchKey = `${search.devlogEnvironmentId ?? ""}:${search.devlogProjectId ?? ""}`;
  const [overrideSelection, setOverrideSelection] = useState<{
    readonly forSearchKey: string;
    readonly refKey: string;
  } | null>(null);
  const activeOverrideRefKey =
    overrideSelection && overrideSelection.forSearchKey === searchKey
      ? overrideSelection.refKey
      : null;

  const { activeProject, targetEnvironmentId, projectId, refKey } = resolveDevlogTarget({
    projects,
    allThreads: allThreadShells,
    primaryEnvironmentId,
    searchEnvironmentId: search.devlogEnvironmentId ?? null,
    searchProjectId: search.devlogProjectId ?? null,
    overrideRefKey: activeOverrideRefKey,
  });

  const envThreads = targetEnvironmentId
    ? allThreadShells.filter((thread) => thread.environmentId === targetEnvironmentId)
    : allThreadShells;
  const targetEnvironmentLabel = targetEnvironmentId
    ? (environmentLabelById.get(String(targetEnvironmentId)) ?? null)
    : null;

  const threadsByEnv = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of allThreadShells) {
    const key = String(thread.environmentId);
    const list = threadsByEnv.get(key);
    if (list) list.push(thread);
    else threadsByEnv.set(key, [thread]);
  }
  const selectableProjects = projects.filter((project) => !project.archivedAt);
  const projectsByEnv = new Map<
    string,
    {
      readonly environmentId: EnvironmentId;
      readonly label: string;
      readonly isPrimary: boolean;
      readonly items: EnvironmentProject[];
    }
  >();
  for (const project of selectableProjects) {
    const key = String(project.environmentId);
    let bucket = projectsByEnv.get(key);
    if (!bucket) {
      bucket = {
        environmentId: project.environmentId,
        label: environmentLabelById.get(key) ?? key,
        isPrimary: project.environmentId === primaryEnvironmentId,
        items: [],
      };
      projectsByEnv.set(key, bucket);
    }
    bucket.items.push(project);
  }
  const groupedProjectSections = [...projectsByEnv.values()].toSorted((a, b) => {
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    return a.label.localeCompare(b.label);
  });
  const liveStatsByEnv = new Map(
    [...threadsByEnv.entries()].map(([envKey, envList]) => [
      envKey,
      summarizeLiveThreadsByProject(envList),
    ]),
  );

  const canSyncDevlog = useAtomValue(
    serverEnvironment.pivotDevlogSync.permissionAtom(targetEnvironmentId),
  );
  const canEditDevlog = useAtomValue(
    serverEnvironment.pivotDevlogUpdateEntry.permissionAtom(targetEnvironmentId),
  );

  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [devlogOverride, setDevlogOverride] = useState<{
    readonly refKey: string;
    readonly data: PivotProjectDevlog;
  } | null>(null);
  const [busyAction, setBusyAction] = useState<"sync" | "rebuild" | "edit" | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fontScale, setFontScale] = useState<number>(() => readInitialDevlogFontScale());
  const [viewportSize, setViewportSize] = useState({ width: 1040, height: 600 });
  const [manualCamera, setManualCamera] = useState<{
    readonly camera: DevlogCamera;
    readonly forRefKey: string;
    readonly forCount: number;
    readonly forFontScale: number;
  } | null>(null);

  const mountedRef = useRef(true);
  const refKeyRef = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mount lifetime and active project ref for in-flight RPC callbacks
  useEffect(() => {
    mountedRef.current = true;
    refKeyRef.current = refKey;
    return () => {
      mountedRef.current = false;
    };
  }, [refKey, refKeyRef]);

  const [prevRefKey, setPrevRefKey] = useState(refKey);
  if (refKey !== prevRefKey) {
    setPrevRefKey(refKey);
    if (devlogOverride !== null) setDevlogOverride(null);
    if (selectedEntryId !== null) setSelectedEntryId(null);
    if (errorMessage !== null) setErrorMessage(null);
  }

  const devlogQuery = useEnvironmentQuery(
    targetEnvironmentId === null || projectId === null
      ? null
      : serverEnvironment.pivotDevlogGet({
          environmentId: targetEnvironmentId,
          input: { projectId, locale },
        }),
  );

  const [prevQueryData, setPrevQueryData] = useState(devlogQuery.data);
  if (devlogQuery.data !== prevQueryData) {
    setPrevQueryData(devlogQuery.data);
    if (devlogOverride !== null) {
      setDevlogOverride(null);
    }
  }

  const importSessionsCmd = useAtomCommand(agentSessionImport, {
    reportFailure: false,
  });
  const syncCmd = useAtomCommand(serverEnvironment.pivotDevlogSync, {
    label: "pivot devlog sync",
  });
  const updateEntryCmd = useAtomCommand(serverEnvironment.pivotDevlogUpdateEntry, {
    label: "pivot devlog update entry",
  });
  const mergeEntriesCmd = useAtomCommand(serverEnvironment.pivotDevlogMergeEntries, {
    label: "pivot devlog merge entries",
  });
  const splitIterationCmd = useAtomCommand(serverEnvironment.pivotDevlogSplitIteration, {
    label: "pivot devlog split iteration",
  });

  const devlog: PivotProjectDevlog | null =
    devlogOverride && refKey && devlogOverride.refKey === refKey
      ? devlogOverride.data
      : devlogQuery.data;

  const activeProjectName = activeProject?.title ?? devlog?.projectName ?? gt`No project selected`;

  const selectedEntry =
    devlog && selectedEntryId
      ? (devlog.entries.find((entry) => entry.id === selectedEntryId) ?? null)
      : null;

  const layout = devlog ? computeDevlogTimelineLayout(devlog.entries, fontScale) : null;
  const derivedCamera: DevlogCamera = (() => {
    if (!devlog || !layout || !refKey) return { x: 0, y: 0, scale: 1 };
    if (
      manualCamera !== null &&
      manualCamera.forRefKey === refKey &&
      manualCamera.forCount === devlog.entries.length &&
      manualCamera.forFontScale === fontScale
    ) {
      return manualCamera.camera;
    }
    return fitDevlogCamera(viewportSize, layout, 42);
  })();

  const setCamera = (next: DevlogCamera) => {
    if (!devlog || !refKey) return;
    setManualCamera({
      camera: next,
      forRefKey: refKey,
      forCount: devlog.entries.length,
      forFontScale: fontScale,
    });
  };

  const updateFontScale = (next: number) => {
    const clamped = clampDevlogFontScale(next);
    setFontScale(clamped);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(DEVLOG_FONT_SCALE_STORAGE_KEY, String(clamped));
      } catch {
        // ignore storage quota errors
      }
    }
  };

  const handleZoomStep = (direction: 1 | -1) => {
    const nextScale = stepDevlogZoomScale(derivedCamera.scale, direction, DEVLOG_ZOOM_STEP);
    setCamera(
      zoomDevlogCameraAtPoint(derivedCamera, nextScale, {
        x: viewportSize.width / 2,
        y: viewportSize.height / 2,
      }),
    );
  };

  const handleZoomReset = () => {
    setCamera(
      zoomDevlogCameraAtPoint(derivedCamera, 1, {
        x: viewportSize.width / 2,
        y: viewportSize.height / 2,
      }),
    );
  };

  const handleFitCanvas = () => {
    if (!layout) return;
    setCamera(fitDevlogCamera(viewportSize, layout, 42));
  };

  const handleBackToChat = () => {
    if (!targetEnvironmentId) {
      void navigate({ to: "/" });
      return;
    }
    if (search.fromThreadId) {
      const fromThread = allThreadShells.find((t) => String(t.id) === search.fromThreadId);
      void navigate({
        to: "/$environmentId/$threadId",
        params: {
          environmentId: fromThread?.environmentId ?? targetEnvironmentId,
          threadId: search.fromThreadId,
        },
      });
      return;
    }
    const latestProjectThread = projectId
      ? [...envThreads]
          .filter((t) => String(t.projectId) === projectId && !t.archivedAt && !t.deletedAt)
          .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0]
      : null;
    if (latestProjectThread) {
      void navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: targetEnvironmentId, threadId: String(latestProjectThread.id) },
      });
      return;
    }
    void navigate({ to: "/" });
  };

  const handleOpenThread = (threadId: string) => {
    if (!targetEnvironmentId) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: targetEnvironmentId, threadId },
    });
  };

  const handleSync = (forceRebuild: boolean) => {
    if (!targetEnvironmentId || !projectId || !refKey || busyAction !== null || !canSyncDevlog) {
      return;
    }
    const callRefKey = refKey;
    setBusyAction(forceRebuild ? "rebuild" : "sync");
    setErrorMessage(null);
    void importSessionsCmd({
      environmentId: targetEnvironmentId,
      input: { projectId: ProjectId.make(projectId) },
    })
      .catch(() => undefined)
      .then(() =>
        syncCmd({
          environmentId: targetEnvironmentId,
          input: { projectId, locale, forceRebuild },
        }),
      )
      .then((result) => {
        if (!mountedRef.current || refKeyRef.current !== callRefKey) return;
        setBusyAction(null);
        if (result._tag === "Success") {
          setDevlogOverride({ refKey: callRefKey, data: result.value });
        } else {
          setErrorMessage(gt`Could not organize the timeline. Try again later.`);
        }
      });
  };

  const handleUpdateEntry = (payload: {
    readonly entryId: string;
    readonly title: string;
    readonly summary: string;
    readonly status: PivotDevlogEntryStatus;
  }) => {
    if (!targetEnvironmentId || !projectId || !refKey || busyAction !== null || !canEditDevlog) {
      return;
    }
    const callRefKey = refKey;
    setBusyAction("edit");
    setErrorMessage(null);
    void updateEntryCmd({
      environmentId: targetEnvironmentId,
      input: {
        projectId,
        locale,
        entryId: payload.entryId,
        title: payload.title,
        summary: payload.summary,
        status: payload.status,
      },
    }).then((result) => {
      if (!mountedRef.current || refKeyRef.current !== callRefKey) return;
      setBusyAction(null);
      if (result._tag === "Success") {
        setDevlogOverride({ refKey: callRefKey, data: result.value });
      } else {
        setErrorMessage(gt`Could not save the request.`);
      }
    });
  };

  const handleMergeEntries = (sourceEntryId: string, targetEntryId: string) => {
    if (!targetEnvironmentId || !projectId || !refKey || busyAction !== null || !canEditDevlog) {
      return;
    }
    const callRefKey = refKey;
    setBusyAction("edit");
    setErrorMessage(null);
    void mergeEntriesCmd({
      environmentId: targetEnvironmentId,
      input: { projectId, locale, sourceEntryId, targetEntryId },
    }).then((result) => {
      if (!mountedRef.current || refKeyRef.current !== callRefKey) return;
      setBusyAction(null);
      if (result._tag === "Success") {
        setDevlogOverride({ refKey: callRefKey, data: result.value });
        setSelectedEntryId(targetEntryId);
      } else {
        setErrorMessage(gt`Could not merge requests.`);
      }
    });
  };

  const handleSplitIteration = (entryId: string, iterationId: string) => {
    if (!targetEnvironmentId || !projectId || !refKey || busyAction !== null || !canEditDevlog) {
      return;
    }
    const callRefKey = refKey;
    setBusyAction("edit");
    setErrorMessage(null);
    void splitIterationCmd({
      environmentId: targetEnvironmentId,
      input: { projectId, locale, entryId, iterationId },
    }).then((result) => {
      if (!mountedRef.current || refKeyRef.current !== callRefKey) return;
      setBusyAction(null);
      if (result._tag === "Success") {
        setDevlogOverride({ refKey: callRefKey, data: result.value });
      } else {
        setErrorMessage(gt`Could not split the iteration.`);
      }
    });
  };

  const engineUsed = devlog?.engineUsed ?? "";

  return (
    <SidebarInset className="flex h-dvh min-h-0 flex-col overflow-hidden">
      <WorkspacePageHeader electron={isElectron}>
        <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
          {/* Left: Back to chat + Project-bound Breadcrumb */}
          <div className="flex min-w-0 shrink-0 items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              data-testid="devlog-back-to-chat"
              onClick={handleBackToChat}
            >
              <ArrowLeftIcon className="size-3.5" />
              <T>Back to chat</T>
            </Button>

            <span className="h-4 w-px bg-border" aria-hidden="true" />

            <WorkspaceBreadcrumb ariaLabel={gt`Project timeline`}>
              <WorkspaceBreadcrumbItem>
                <span className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground">
                  {activeProject ? (
                    <ProjectFavicon project={activeProject} className="size-3.5 shrink-0" />
                  ) : (
                    <FolderGit2Icon className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="max-w-28 truncate">{activeProjectName}</span>
                  {environments.length > 1 && targetEnvironmentLabel ? (
                    <span
                      data-testid="devlog-device-badge"
                      className="hidden shrink-0 rounded-full border border-border/80 bg-muted/60 px-1.5 py-px text-3xs font-medium text-muted-foreground sm:inline-block"
                    >
                      {targetEnvironmentLabel}
                    </span>
                  ) : null}
                </span>
              </WorkspaceBreadcrumbItem>
              <span className="hidden items-center gap-1.5 xl:inline-flex">
                <WorkspaceBreadcrumbSeparator>
                  <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
                </WorkspaceBreadcrumbSeparator>
                <WorkspaceBreadcrumbItem current>
                  <WorkspaceBreadcrumbText>
                    <span className="inline-flex items-center gap-1.5">
                      <GitCommitHorizontalIcon className="size-3.5 text-pivot-accent" />
                      <T>Timeline</T>
                    </span>
                  </WorkspaceBreadcrumbText>
                </WorkspaceBreadcrumbItem>
              </span>
            </WorkspaceBreadcrumb>
          </div>

          {/* Right: Font Scale + View Zoom + Engine Badge + Sync/Rebuild + Project Switcher */}
          <div className="flex shrink-0 items-center gap-1.5">
            {devlog ? (
              <div
                data-testid="devlog-font-controls"
                className="inline-flex h-7 items-center rounded-lg border border-border bg-card shadow-2xs"
              >
                <span className="hidden px-2 text-2xs font-medium text-muted-foreground xl:inline">
                  <T>Font size</T>
                </span>
                <button
                  type="button"
                  data-testid="devlog-font-dec"
                  aria-label={gt`Decrease font size`}
                  disabled={fontScale <= DEVLOG_FONT_SCALE_MIN}
                  onClick={() => updateFontScale(fontScale - DEVLOG_FONT_SCALE_STEP)}
                  className="inline-flex h-full cursor-pointer items-center justify-center px-2 text-xs font-semibold text-foreground/85 transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40 xl:border-l xl:border-border/75"
                >
                  A-
                </button>
                <button
                  type="button"
                  data-testid="devlog-font-reset"
                  aria-label={gt`Reset font size`}
                  onClick={() => updateFontScale(1)}
                  className="inline-flex h-full min-w-10 cursor-pointer items-center justify-center border-l border-border/75 px-1.5 text-2xs font-medium tabular-nums text-foreground/85 transition hover:bg-muted"
                >
                  {Math.round(fontScale * 100)}%
                </button>
                <button
                  type="button"
                  data-testid="devlog-font-inc"
                  aria-label={gt`Increase font size`}
                  disabled={fontScale >= DEVLOG_FONT_SCALE_MAX}
                  onClick={() => updateFontScale(fontScale + DEVLOG_FONT_SCALE_STEP)}
                  className="inline-flex h-full cursor-pointer items-center justify-center border-l border-border/75 px-2 text-xs font-semibold text-foreground/85 transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
                >
                  A+
                </button>
              </div>
            ) : null}

            {devlog ? (
              <div
                data-testid="devlog-zoom-controls"
                className="inline-flex h-7 items-center rounded-lg border border-border bg-card shadow-2xs"
              >
                <span className="hidden px-2 text-2xs font-medium text-muted-foreground xl:inline">
                  <T>View</T>
                </span>
                <button
                  type="button"
                  data-testid="devlog-zoom-out"
                  aria-label={gt`Zoom out`}
                  disabled={derivedCamera.scale <= DEVLOG_ZOOM_MIN}
                  onClick={() => handleZoomStep(-1)}
                  className="inline-flex h-full cursor-pointer items-center justify-center px-1.5 text-foreground/85 transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40 xl:border-l xl:border-border/75"
                >
                  <MinusIcon className="size-3.5" />
                </button>
                <button
                  type="button"
                  data-testid="devlog-zoom-reset"
                  aria-label={gt`Reset zoom to 100%`}
                  onClick={handleZoomReset}
                  className="inline-flex h-full min-w-10 cursor-pointer items-center justify-center border-l border-border/75 px-1.5 text-2xs font-medium tabular-nums text-foreground/85 transition hover:bg-muted"
                >
                  {Math.round(derivedCamera.scale * 100)}%
                </button>
                <button
                  type="button"
                  data-testid="devlog-zoom-in"
                  aria-label={gt`Zoom in`}
                  disabled={derivedCamera.scale >= DEVLOG_ZOOM_MAX}
                  onClick={() => handleZoomStep(1)}
                  className="inline-flex h-full cursor-pointer items-center justify-center border-l border-border/75 px-1.5 text-foreground/85 transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <PlusIcon className="size-3.5" />
                </button>
                <button
                  type="button"
                  data-testid="devlog-zoom-fit"
                  aria-label={gt`Fit to window`}
                  onClick={handleFitCanvas}
                  className="inline-flex h-full cursor-pointer items-center justify-center border-l border-border/75 px-1.5 text-foreground/85 transition hover:bg-muted"
                >
                  <Maximize2Icon className="size-3.5" />
                </button>
              </div>
            ) : null}

            {devlog ? (
              <span
                data-testid="devlog-engine-badge"
                className="hidden items-center gap-1 rounded-full border border-border/80 bg-muted/50 px-2.5 py-0.5 text-2xs font-medium text-muted-foreground 2xl:inline-flex"
              >
                <CpuIcon className="size-3 text-pivot-accent" />
                {engineUsed === "local:qwen3-8b" ? (
                  <T>Group with Qwen3-8B</T>
                ) : engineUsed === "local:qwen3-4b-instruct" ? (
                  <T>Group with Qwen3-4B</T>
                ) : engineUsed.startsWith("local:") ? (
                  <T>Group with local model</T>
                ) : (
                  <T>Group by structure</T>
                )}
                <span className="opacity-50">·</span>
                <T>Requests <Var>{devlog.entries.length}</Var></T>
              </span>
            ) : null}

            {devlog?.docsExport ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span
                      data-testid="devlog-docs-badge"
                      className="hidden items-center gap-1 rounded-full border border-border/80 bg-muted/50 px-2.5 py-0.5 text-2xs font-medium text-muted-foreground xl:inline-flex"
                    >
                      <FileTextIcon className="size-3 text-pivot-accent" />
                      <T>
                        <Var>{"docs/project-log"}</Var>
                      </T>
                    </span>
                  }
                />
                <TooltipPopup>
                  <T>Timeline synced to <Var>{devlog.docsExport.indexPath}</Var> (files{" "} <Var>{devlog.docsExport.filesWritten.length}</Var>)</T>
                </TooltipPopup>
              </Tooltip>
            ) : null}

            <Button
              type="button"
              size="xs"
              variant="outline"
              data-testid="devlog-sync-btn"
              disabled={!projectId || busyAction !== null || !canSyncDevlog}
              onClick={() => handleSync(false)}
            >
              <RefreshCwIcon className={cn("size-3", busyAction === "sync" && "animate-spin")} />
              <span className="hidden lg:inline">
                <T>Sync new messages</T>
              </span>
            </Button>

            <Button
              type="button"
              size="xs"
              variant="ghost"
              data-testid="devlog-rebuild-btn"
              disabled={!projectId || busyAction !== null || !canSyncDevlog}
              onClick={() => handleSync(true)}
            >
              <RotateCcwIcon className={cn("size-3", busyAction === "rebuild" && "animate-spin")} />
              <span className="hidden xl:inline">
                <T>Reorganize</T>
              </span>
            </Button>

            {selectableProjects.length > 1 ? (
              <select
                data-testid="devlog-project-selector"
                aria-label={gt`Switch project timeline`}
                value={refKey ?? ""}
                onChange={(event) => {
                  setOverrideSelection({
                    forSearchKey: searchKey,
                    refKey: event.target.value,
                  });
                  setSelectedEntryId(null);
                  setErrorMessage(null);
                }}
                className="h-7 max-w-44 rounded-lg border border-border bg-card px-2 text-xs font-medium text-foreground outline-none focus:border-pivot-accent"
              >
                {groupedProjectSections.length > 1
                  ? groupedProjectSections.map((section) => {
                      const envStats = liveStatsByEnv.get(String(section.environmentId));
                      return (
                        <optgroup key={String(section.environmentId)} label={section.label}>
                          {section.items.map((project) => {
                            const stat = envStats?.get(String(project.id));
                            const label =
                              stat && stat.total > 0
                                ? gt`${{ title: project.title }} (threads ${{ count: stat.total }})`
                                : project.title;
                            const optionValue = devlogProjectRefKey(
                              String(project.environmentId),
                              String(project.id),
                            );
                            return (
                              <option key={optionValue} value={optionValue}>
                                {label}
                              </option>
                            );
                          })}
                        </optgroup>
                      );
                    })
                  : selectableProjects.map((project) => {
                      const envStats = liveStatsByEnv.get(String(project.environmentId));
                      const stat = envStats?.get(String(project.id));
                      const label =
                        stat && stat.total > 0
                          ? gt`${{ title: project.title }} (threads ${{ count: stat.total }})`
                          : project.title;
                      const optionValue = devlogProjectRefKey(
                        String(project.environmentId),
                        String(project.id),
                      );
                      return (
                        <option key={optionValue} value={optionValue}>
                          {label}
                        </option>
                      );
                    })}
              </select>
            ) : null}
          </div>
        </div>
      </WorkspacePageHeader>

      {(errorMessage ?? devlogQuery.error) ? (
        <div className="border-b border-error/25 bg-error/10 px-4 py-2 text-xs text-error-foreground">
          {errorMessage ?? devlogQuery.error}
        </div>
      ) : null}

      {/* Main Content: Full Fishbone Timeline + Optional Requirement Detail Drawer */}
      {!projectId ? (
        <div className="pivot-canvas-studio flex min-h-0 flex-1 items-center justify-center p-8 text-center">
          <div className="max-w-md rounded-2xl border border-border bg-card/90 p-6 shadow-md">
            <GitCommitHorizontalIcon className="mx-auto size-8 text-pivot-accent" />
            <h2 className="mt-3 text-base font-semibold text-foreground">
              <T>Open a project folder first</T>
            </h2>
            <p className="mt-1.5 text-xs text-muted-foreground">
              <T>The timeline combines requests from all conversations in one project.</T>
            </p>
          </div>
        </div>
      ) : !devlog || !layout ? (
        <div className="pivot-canvas-studio flex min-h-0 flex-1 items-center justify-center p-8 text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card/90 px-4 py-2 text-xs font-medium text-muted-foreground shadow-sm">
            <RefreshCwIcon className="size-3.5 animate-spin text-pivot-accent" />
            <T>Organizing the timeline for <Var>{activeProjectName}</Var>…</T>
          </div>
        </div>
      ) : (
        <div className="relative flex min-h-0 flex-1 overflow-hidden bg-background">
          <ProjectDevlogCanvas
            devlog={devlog}
            project={activeProject}
            layout={layout}
            camera={derivedCamera}
            fontScale={fontScale}
            viewportSize={viewportSize}
            selectedEntryId={selectedEntry?.id ?? null}
            onViewportSizeChange={setViewportSize}
            onCameraChange={setCamera}
            onSelectEntry={(entry) => setSelectedEntryId(entry?.id ?? null)}
            onOpenThread={handleOpenThread}
          />

          {selectedEntry ? (
            <ProjectDevlogDetailDrawer
              key={selectedEntry.id}
              entry={selectedEntry}
              allEntries={devlog.entries}
              isBusy={busyAction !== null}
              canEdit={canEditDevlog}
              onClose={() => setSelectedEntryId(null)}
              onOpenThread={handleOpenThread}
              onUpdateEntry={handleUpdateEntry}
              onMergeEntries={handleMergeEntries}
              onSplitIteration={handleSplitIteration}
            />
          ) : null}
        </div>
      )}
    </SidebarInset>
  );
}
