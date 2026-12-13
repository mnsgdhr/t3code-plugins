import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { PivotDevlogEntry, PivotProjectDevlog } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  CheckCircle2Icon,
  ClockIcon,
  ExternalLinkIcon,
  FolderGit2Icon,
  GitCommitHorizontalIcon,
  ListChecksIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { ProjectFavicon } from "../ProjectFavicon";
import {
  zoomDevlogCameraAtPoint,
  type DevlogCamera,
  type DevlogTimelineLayout,
} from "./projectDevlogLayout";
import { resolveEntrySubRequirements } from "./projectDevlogSubRequirements";

function formatCompactDate(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function resolveInitialRequirementSummary(devlog: PivotProjectDevlog): string {
  const title = devlog.initialRequirementTitle?.trim();
  if (title) return title;
  const cleaned = devlog.initialRequirement
    .replace(/!\[[^\]]*\]\(t3-context:\/\/[^)]+\)/g, " ")
    .replace(/^(?:呃+|嗯+|哦+|那个|这个|就是|我想|我希望|我要|请帮我|帮我|请)\s*[，,、。]?\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  const firstClause = cleaned.split(/[。！？!?\n]/)[0]?.trim() ?? cleaned;
  return firstClause.length <= 28 ? firstClause : `${firstClause.slice(0, 27)}…`;
}

export function ProjectDevlogCanvas({
  devlog,
  project,
  layout,
  camera,
  fontScale,
  viewportSize,
  selectedEntryId,
  onViewportSizeChange,
  onCameraChange,
  onSelectEntry,
  onOpenThread,
}: {
  readonly devlog: PivotProjectDevlog;
  readonly project: EnvironmentProject | null;
  readonly layout: DevlogTimelineLayout;
  readonly camera: DevlogCamera;
  readonly fontScale: number;
  readonly viewportSize: { readonly width: number; readonly height: number };
  readonly selectedEntryId: string | null;
  readonly onViewportSizeChange: (next: {
    readonly width: number;
    readonly height: number;
  }) => void;
  readonly onCameraChange: (next: DevlogCamera) => void;
  readonly onSelectEntry: (entry: PivotDevlogEntry | null) => void;
  readonly onOpenThread: (threadId: string) => void;
}) {
  const gt = useGT();
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const [hoverRoot, setHoverRoot] = useState(false);
  const [hoveredEntryId, setHoveredEntryId] = useState<string | null>(null);
  const rootHoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const openRootHover = () => {
    if (rootHoverCloseTimerRef.current !== null) {
      clearTimeout(rootHoverCloseTimerRef.current);
      rootHoverCloseTimerRef.current = null;
    }
    setHoverRoot(true);
  };

  const scheduleCloseRootHover = () => {
    if (rootHoverCloseTimerRef.current !== null) {
      clearTimeout(rootHoverCloseTimerRef.current);
    }
    rootHoverCloseTimerRef.current = setTimeout(() => {
      rootHoverCloseTimerRef.current = null;
      setHoverRoot(false);
    }, 140);
  };

  const rootRequirementSummary = resolveInitialRequirementSummary(devlog);
  const derivedCamera = camera;
  const setCamera = onCameraChange;
  const cameraRef = useRef(derivedCamera);
  const onCameraChangeRef = useRef(onCameraChange);
  const px = (base: number) => `${Math.round(base * fontScale)}px`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs latest camera/callback for wheel handler and clears pending hover timer on unmount
  useEffect(() => {
    cameraRef.current = derivedCamera;
    onCameraChangeRef.current = onCameraChange;
  }, [derivedCamera, onCameraChange]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears pending hover close timeout when the canvas unmounts
  useEffect(() => {
    return () => {
      if (rootHoverCloseTimerRef.current !== null) {
        clearTimeout(rootHoverCloseTimerRef.current);
        rootHoverCloseTimerRef.current = null;
      }
    };
  }, []);

  const observeViewport = (el: HTMLDivElement | null) => {
    if (!el) return;
    onViewportSizeChange({
      width: el.clientWidth || 1040,
      height: el.clientHeight || 600,
    });
    const onWheel = (event: WheelEvent) => {
      const currentCamera = cameraRef.current;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const rect = el.getBoundingClientRect();
        const clampedDelta = Math.max(-24, Math.min(24, event.deltaY));
        const factor = Math.exp(-clampedDelta * 0.0045);
        onCameraChangeRef.current(
          zoomDevlogCameraAtPoint(currentCamera, currentCamera.scale * factor, {
            x: event.clientX - rect.left,
            y: event.clientY - rect.top,
          }),
        );
        return;
      }
      const deltaX = Math.abs(event.deltaX) > 0 ? event.deltaX : event.deltaY;
      if (Math.abs(deltaX) > 0) {
        onCameraChangeRef.current({
          ...currentCamera,
          x: currentCamera.x - deltaX * 0.85,
        });
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    const stopResize = observeResize(el, ([entry]) => {
      if (!entry) return;
      const w = entry.contentRect.width;
      const h = entry.contentRect.height;
      if (w > 0 && h > 0) {
        onViewportSizeChange({ width: w, height: h });
      }
    });
    return () => {
      el.removeEventListener("wheel", onWheel);
      stopResize();
    };
  };

  return (
    <section
      data-testid="project-devlog-canvas"
      className="pivot-canvas-studio relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      {/* Interactive Pan / Zoom Viewport */}
      <div
        ref={observeViewport}
        tabIndex={0}
        aria-label={gt`项目开发日志时间线画布，可拖拽平移，按住 Command 滚轮缩放`}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          if ((event.target as HTMLElement).closest("[data-devlog-interactive='true']")) return;
          dragRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            originX: derivedCamera.x,
            originY: derivedCamera.y,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (!drag || drag.pointerId !== event.pointerId) return;
          setCamera({
            ...derivedCamera,
            x: drag.originX + (event.clientX - drag.startX),
            y: drag.originY + (event.clientY - drag.startY),
          });
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        onPointerCancel={() => {
          dragRef.current = null;
        }}
        className="relative min-h-0 flex-1 overflow-hidden select-none cursor-grab active:cursor-grabbing outline-none"
      >
        {/* World Layer */}
        <div
          style={{
            width: `${layout.width}px`,
            height: `${layout.height}px`,
            transform: `translate(${derivedCamera.x}px, ${derivedCamera.y}px) scale(${derivedCamera.scale})`,
            transformOrigin: "0 0",
          }}
          className="absolute top-0 left-0"
        >
          {/* SVG Horizontal Spine + Vertical Requirement Stems */}
          <svg
            aria-hidden="true"
            width={layout.width}
            height={layout.height}
            className="pointer-events-none absolute inset-0 overflow-visible"
          >
            <defs>
              <linearGradient
                id="devlog-spine-grad"
                gradientUnits="userSpaceOnUse"
                x1={layout.spineStartX}
                y1={layout.spineY}
                x2={layout.spineEndX}
                y2={layout.spineY}
              >
                <stop offset="0%" stopColor="var(--color-pivot-accent)" stopOpacity="0.95" />
                <stop offset="65%" stopColor="var(--color-info)" stopOpacity="0.9" />
                <stop offset="100%" stopColor="var(--color-success)" stopOpacity="0.85" />
              </linearGradient>
            </defs>

            {/* Main Solid Timeline Spine */}
            <line
              x1={layout.spineStartX}
              y1={layout.spineY}
              x2={layout.spineEndX}
              y2={layout.spineY}
              stroke="url(#devlog-spine-grad)"
              strokeWidth={4}
              strokeLinecap="round"
            />

            {/* Extending Dashed Future Tail */}
            <line
              x1={layout.spineEndX}
              y1={layout.spineY}
              x2={layout.spineTailEndX}
              y2={layout.spineY}
              stroke="var(--color-info)"
              strokeOpacity={0.5}
              strokeWidth={2.5}
              strokeDasharray="6 7"
              strokeLinecap="round"
            />
            <path
              d={`M ${layout.spineTailEndX - 10} ${layout.spineY - 6} L ${layout.spineTailEndX} ${layout.spineY} L ${layout.spineTailEndX - 10} ${layout.spineY + 6}`}
              fill="none"
              stroke="var(--color-info)"
              strokeOpacity={0.6}
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Vertical Stems + Spine Junction Dots */}
            {layout.entries.map((item) => {
              const isSelected = selectedEntryId === item.entry.id;
              const isInProgress = item.entry.status === "in_progress";
              const stemColor = isSelected
                ? "var(--color-pivot-accent)"
                : isInProgress
                  ? "var(--color-info)"
                  : "var(--color-border)";
              return (
                <g key={item.entry.id}>
                  <line
                    x1={item.stemX}
                    y1={item.stemStartY}
                    x2={item.stemX}
                    y2={item.stemEndY}
                    stroke={stemColor}
                    strokeWidth={isSelected ? 3.25 : 2.5}
                    strokeOpacity={item.tier === "far" && !isSelected ? 0.72 : 1}
                    strokeLinecap="round"
                    className={isInProgress ? "pivot-edge-active" : undefined}
                  />
                  {/* Junction Halo */}
                  <circle
                    cx={item.stemX}
                    cy={item.stemStartY}
                    r={isSelected ? 10 : 8}
                    fill={
                      isSelected
                        ? "var(--color-pivot-accent)"
                        : isInProgress
                          ? "var(--color-info)"
                          : "var(--color-success)"
                    }
                    fillOpacity={0.22}
                  />
                  <circle
                    cx={item.stemX}
                    cy={item.stemStartY}
                    r={5}
                    fill={
                      isSelected
                        ? "var(--color-pivot-accent)"
                        : isInProgress
                          ? "var(--color-info)"
                          : "var(--color-success)"
                    }
                  />
                </g>
              );
            })}
          </svg>

          {/* Leftmost Rounded Project Root Box */}
          <div
            data-testid="devlog-project-root"
            data-devlog-interactive="true"
            style={{
              left: `${layout.projectBox.x}px`,
              top: `${layout.projectBox.y}px`,
              width: `${layout.projectBox.width}px`,
              height: `${layout.projectBox.height}px`,
            }}
            onMouseEnter={openRootHover}
            onMouseLeave={scheduleCloseRootHover}
            onClick={() => onSelectEntry(null)}
            className="absolute"
          >
            <div className="relative flex size-full cursor-pointer flex-col justify-between rounded-2xl border-2 border-pivot-accent/70 bg-gradient-to-br from-pivot-accent/14 via-card to-info/10 px-4 py-3.5 shadow-md backdrop-blur-md transition hover:border-pivot-accent hover:shadow-lg">
              <div className="flex min-w-0 items-center gap-2">
                {project ? (
                  <ProjectFavicon project={project} className="size-5 shrink-0" />
                ) : (
                  <FolderGit2Icon className="size-5 shrink-0 text-pivot-accent" />
                )}
                <span
                  style={{ fontSize: px(16) }}
                  className="truncate font-bold tracking-tight text-pivot-accent"
                >
                  {devlog.projectName}
                </span>
              </div>

              <div
                style={{ fontSize: px(20) }}
                className="line-clamp-2 font-bold leading-snug tracking-tight text-foreground"
              >
                {rootRequirementSummary || (
                  <span style={{ fontSize: px(16) }} className="font-medium text-muted-foreground">
                    <T>等待首条项目总需求</T>
                  </span>
                )}
              </div>

              <div
                style={{ fontSize: px(14) }}
                className="flex items-center justify-between gap-2 font-medium text-foreground/80"
              >
                <span>
                  <T>
                    <Var>{devlog.entries.length}</Var> 项后续需求
                  </T>
                </span>
              </div>
            </div>
          </div>

          {/* Empty Timeline Placeholder */}
          {layout.entries.length === 0 ? (
            <div
              style={{
                left: `${layout.spineStartX + 72}px`,
                top: `${layout.spineY - 120}px`,
              }}
              className="absolute w-88 rounded-2xl border border-dashed border-border bg-card/85 p-4 text-left backdrop-blur-md"
            >
              <div className="text-base font-semibold text-foreground">
                {rootRequirementSummary ? <T>项目总需求已确立</T> : <T>项目开发时间线已就绪</T>}
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                <T>
                  后续在该项目下展开的每个功能模块与演进节点（#1、#2、#3…）都会挂在这条时间线上，同一功能的反复修改与修
                  Bug 会自动归并到对应节点。
                </T>
              </p>
            </div>
          ) : null}

          {/* Staggered 2-Tier Vertical Requirement Branch Cards (#1 UP-near, #2 DOWN-near, #3 UP-far, #4 DOWN-far...) */}
          {layout.entries.map((item) => {
            const { entry, card, side, tier } = item;
            const isSelected = selectedEntryId === entry.id;
            const isHovered = hoveredEntryId === entry.id;
            const isInProgress = entry.status === "in_progress";
            const subRequirements = resolveEntrySubRequirements(entry);

            return (
              <div
                key={entry.id}
                data-testid={`devlog-entry-${entry.ordinal}`}
                data-devlog-side={side}
                data-devlog-tier={tier}
                data-devlog-interactive="true"
                onMouseEnter={() => setHoveredEntryId(entry.id)}
                onMouseLeave={() => setHoveredEntryId((prev) => (prev === entry.id ? null : prev))}
                style={{
                  left: `${card.x}px`,
                  top: `${card.y}px`,
                  width: `${card.width}px`,
                  height: `${card.height}px`,
                }}
                className={cn("absolute", isHovered ? "z-30" : isSelected ? "z-20" : "z-10")}
              >
                <button
                  type="button"
                  onClick={() => onSelectEntry(entry)}
                  onDoubleClick={() => {
                    const lastThread = entry.threadIds[entry.threadIds.length - 1];
                    if (lastThread) onOpenThread(lastThread);
                  }}
                  className={cn(
                    "relative flex size-full cursor-pointer flex-col justify-between overflow-hidden rounded-2xl border bg-card px-3.5 py-3 text-left shadow-sm backdrop-blur-md transition-all duration-200 outline-none hover:shadow-md focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-pivot-accent",
                    isInProgress
                      ? "border-info/60 ring-1 ring-inset ring-info/25 pivot-card-working"
                      : "border-border hover:border-pivot-accent/55",
                    isSelected &&
                      "border-pivot-accent ring-2 ring-inset ring-pivot-accent shadow-lg",
                  )}
                >
                  {/* Top Row: Ordinal #N + Status + Sub-requirement Count */}
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      <span
                        style={{ fontSize: px(14) }}
                        className={cn(
                          "inline-flex size-7 shrink-0 items-center justify-center rounded-full font-bold tabular-nums",
                          isSelected
                            ? "bg-pivot-accent text-pivot-ink"
                            : isInProgress
                              ? "bg-info/18 text-info-foreground"
                              : "bg-pivot-accent/16 text-pivot-accent",
                        )}
                      >
                        {entry.ordinal}
                      </span>
                      <span
                        style={{ fontSize: px(14) }}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold",
                          isInProgress
                            ? "border-info/35 bg-info/12 text-info-foreground"
                            : "border-success/35 bg-success/12 text-success-foreground",
                        )}
                      >
                        {isInProgress ? (
                          <span className="size-2 rounded-full bg-info" />
                        ) : (
                          <CheckCircle2Icon className="size-3.5" />
                        )}
                        {isInProgress ? <T>进行中</T> : <T>已完成</T>}
                      </span>
                    </div>

                    {subRequirements.length > 0 ? (
                      <span
                        style={{ fontSize: px(14) }}
                        className="shrink-0 rounded-full bg-muted px-2 py-0.5 font-medium text-foreground/80 tabular-nums"
                      >
                        <T>
                          <Var>{subRequirements.length}</Var> 项
                        </T>
                      </span>
                    ) : null}
                  </div>

                  {/* Middle Row: Large Requirement Title */}
                  <div
                    style={{ fontSize: px(20) }}
                    className="line-clamp-2 font-bold leading-snug text-foreground"
                  >
                    {entry.title}
                  </div>

                  {/* Bottom Row: Clean Timestamp Only */}
                  <div
                    style={{ fontSize: px(14) }}
                    className="flex items-center justify-end font-medium text-foreground/75 tabular-nums"
                  >
                    <span className="inline-flex items-center gap-1">
                      <ClockIcon className="size-3.5" />
                      {formatShortTime(entry.lastUpdatedAt)}
                    </span>
                  </div>
                </button>
              </div>
            );
          })}

          {/* Trailing Label at Spine Tip */}
          <div
            style={{
              left: `${layout.spineEndX + 16}px`,
              top: `${layout.spineY + 14}px`,
              fontSize: px(14),
            }}
            className="pointer-events-none absolute font-medium text-muted-foreground/85"
          >
            <T>时间线 · 持续演进</T>
          </div>
        </div>

        {/* Unscaled 1:1 Screen-Space Hover Popover: Project Initial Master Requirement */}
        {hoverRoot
          ? (() => {
              const basePopWidth = Math.round(480 * Math.max(1, 0.85 + fontScale * 0.15));
              const popoverWidth = Math.min(basePopWidth, Math.max(300, viewportSize.width - 32));
              const rootScreenX = derivedCamera.x + layout.projectBox.x * derivedCamera.scale;
              const rootScreenY = derivedCamera.y + layout.projectBox.y * derivedCamera.scale;
              const rootScreenH = layout.projectBox.height * derivedCamera.scale;
              const left = Math.max(
                16,
                Math.min(rootScreenX, viewportSize.width - popoverWidth - 16),
              );
              const top = Math.max(
                16,
                Math.min(rootScreenY + rootScreenH + 12, viewportSize.height - 260),
              );
              const maxHeight = Math.max(220, viewportSize.height - top - 16);
              return (
                <div
                  data-testid="devlog-initial-requirement-popover"
                  data-devlog-interactive="true"
                  onMouseEnter={openRootHover}
                  onMouseLeave={scheduleCloseRootHover}
                  style={{
                    left: `${left}px`,
                    top: `${top}px`,
                    width: `${popoverWidth}px`,
                    maxHeight: `${maxHeight}px`,
                  }}
                  className="pointer-events-auto absolute z-50 flex flex-col overflow-hidden rounded-2xl border border-pivot-accent/55 bg-card p-5 shadow-2xl backdrop-blur-xl"
                >
                  <div className="flex items-center justify-between gap-3">
                    <span
                      style={{ fontSize: px(18) }}
                      className="inline-flex items-center gap-2 font-bold text-pivot-accent"
                    >
                      <GitCommitHorizontalIcon className="size-5 shrink-0" />
                      <T>项目初始总需求</T>
                    </span>
                    {devlog.projectStartedAt ? (
                      <span
                        style={{ fontSize: px(14) }}
                        className="shrink-0 text-muted-foreground tabular-nums"
                      >
                        {formatCompactDate(devlog.projectStartedAt)}
                      </span>
                    ) : null}
                  </div>
                  <p
                    style={{ fontSize: px(16) }}
                    className="mt-3 min-h-0 flex-1 overflow-y-auto leading-relaxed text-foreground"
                  >
                    {devlog.initialRequirement ? (
                      devlog.initialRequirement
                    ) : (
                      <span className="text-muted-foreground">
                        <T>该项目尚未提交第一条需求。在对话框发出首条指令后会自动记录在此。</T>
                      </span>
                    )}
                  </p>
                  <div
                    style={{ fontSize: px(14) }}
                    className="mt-4 flex shrink-0 items-center justify-between border-t border-border/75 pt-3 text-muted-foreground"
                  >
                    <span>
                      <T>
                        累计 <Var>{devlog.entries.length}</Var> 项需求 ·{" "}
                        <Var>{devlog.totalThreadCount}</Var> 个会话
                      </T>
                    </span>
                    {devlog.initialThreadId ? (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          onOpenThread(devlog.initialThreadId!);
                        }}
                        className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-pivot-accent hover:underline"
                      >
                        <ExternalLinkIcon className="size-3.5" />
                        <T>查看初始会话</T>
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })()
          : null}

        {/* Unscaled 1:1 Screen-Space Hover Popover: Hovered Entry Sub-requirements */}
        {(() => {
          const hoveredItem = hoveredEntryId
            ? (layout.entries.find((item) => item.entry.id === hoveredEntryId) ?? null)
            : null;
          if (!hoveredItem) return null;
          const { entry, card, side } = hoveredItem;
          const subRequirements = resolveEntrySubRequirements(entry);
          const previewSubs = subRequirements.slice(0, 6);
          const hiddenSubCount = Math.max(0, subRequirements.length - previewSubs.length);

          const basePopWidth = Math.round(480 * Math.max(1, 0.85 + fontScale * 0.15));
          const popoverWidth = Math.min(basePopWidth, Math.max(300, viewportSize.width - 32));
          const cardScreenX = derivedCamera.x + card.x * derivedCamera.scale;
          const cardScreenY = derivedCamera.y + card.y * derivedCamera.scale;
          const cardScreenH = card.height * derivedCamera.scale;
          const left = Math.max(16, Math.min(cardScreenX, viewportSize.width - popoverWidth - 16));

          const placeBelow = side === "top" || cardScreenY < viewportSize.height * 0.42;
          const topPos = Math.max(
            16,
            Math.min(cardScreenY + cardScreenH + 12, viewportSize.height - 280),
          );
          const bottomPos = Math.max(
            16,
            Math.min(viewportSize.height - cardScreenY + 12, viewportSize.height - 280),
          );
          const maxHeight = placeBelow
            ? Math.max(220, viewportSize.height - topPos - 16)
            : Math.max(220, viewportSize.height - bottomPos - 16);

          return (
            <div
              data-testid={`devlog-entry-popover-${entry.ordinal}`}
              style={{
                left: `${left}px`,
                ...(placeBelow ? { top: `${topPos}px` } : { bottom: `${bottomPos}px` }),
                width: `${popoverWidth}px`,
                maxHeight: `${maxHeight}px`,
              }}
              className="pointer-events-none absolute z-50 flex flex-col overflow-hidden rounded-2xl border border-border bg-card p-5 shadow-2xl backdrop-blur-xl"
            >
              <div className="flex items-center justify-between gap-3">
                <span
                  style={{ fontSize: px(18) }}
                  className="inline-flex min-w-0 items-center gap-2 font-bold text-foreground"
                >
                  <ListChecksIcon className="size-5 shrink-0 text-pivot-accent" />
                  <span className="truncate">
                    #{entry.ordinal} {entry.title}
                  </span>
                </span>
                <span
                  style={{ fontSize: px(14) }}
                  className="shrink-0 rounded-full bg-pivot-accent/16 px-2.5 py-0.5 font-semibold text-pivot-accent tabular-nums"
                >
                  <T>
                    <Var>{subRequirements.length}</Var> 项
                  </T>
                </span>
              </div>

              {previewSubs.length > 0 ? (
                <ol className="mt-3.5 min-h-0 flex-1 space-y-2.5 overflow-y-auto">
                  {previewSubs.map((sub) => {
                    const showSeparateSummary =
                      sub.summary.trim().length > 0 && sub.summary.trim() !== sub.title.trim();
                    return (
                      <li
                        key={sub.id}
                        className="flex items-start gap-2.5 rounded-xl border border-border/75 bg-background/80 px-3.5 py-2.5"
                      >
                        <span
                          style={{ fontSize: px(14) }}
                          className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-pivot-accent/18 font-bold tabular-nums text-pivot-accent"
                        >
                          {sub.ordinal}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div
                            style={{ fontSize: px(16) }}
                            className="truncate font-semibold leading-snug text-foreground"
                          >
                            {sub.title}
                          </div>
                          {showSeparateSummary ? (
                            <p
                              style={{ fontSize: px(14) }}
                              className="mt-1 line-clamp-2 leading-relaxed text-foreground/80"
                            >
                              {sub.summary}
                            </p>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p
                  style={{ fontSize: px(16) }}
                  className="mt-3 leading-relaxed text-muted-foreground"
                >
                  {entry.summary}
                </p>
              )}

              {hiddenSubCount > 0 ? (
                <div
                  style={{ fontSize: px(14) }}
                  className="mt-2.5 shrink-0 font-medium text-muted-foreground"
                >
                  <T>
                    另有 <Var>{hiddenSubCount}</Var> 项子需求…
                  </T>
                </div>
              ) : null}

              <div
                style={{ fontSize: px(14) }}
                className="mt-3.5 flex shrink-0 items-center justify-between border-t border-border/75 pt-3 text-muted-foreground"
              >
                <span>
                  <T>
                    共 <Var>{entry.iterations.length}</Var> 轮对话 · 关联{" "}
                    <Var>{entry.threadIds.length}</Var> 个会话
                  </T>
                </span>
                <span className="font-semibold text-pivot-accent">
                  <T>点击查看详情</T>
                </span>
              </div>
            </div>
          );
        })()}
      </div>
    </section>
  );
}
