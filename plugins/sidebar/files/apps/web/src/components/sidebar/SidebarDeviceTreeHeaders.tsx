import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ContextMenuSource } from "@t3tools/contracts";
import {
  BotIcon,
  ChevronDownIcon,
  FolderIcon,
// @kit devlog
  GitCommitHorizontalIcon,
// @kit *
  RefreshCwIcon,
  SquarePenIcon,
} from "lucide-react";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { memo } from "react";

import { cn } from "~/lib/utils";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { useUiStateStore } from "../../uiStateStore";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { ProjectFavicon } from "../ProjectFavicon";
import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  sidebarDeviceAgentRowId,
  sidebarDeviceRowId,
  type SidebarDeviceAgentNode,
  type SidebarDeviceProjectNode,
  type SidebarDeviceTreeNode,
} from "./sidebarDeviceTree";

const TREE_DOT_CLASS_NAME = {
  attention: "bg-warning",
  failed: "bg-error",
  unread: "bg-success",
  working: "bg-info",
} as const;

const TREE_DOT_LABEL = {
  attention: msg({ context: "project folder status, read after its name" })`, needs you`,
  failed: msg({ context: "project folder status, read after its name" })`, failed`,
  unread: msg({ context: "project folder status, read after its name" })`, done`,
  working: msg({ context: "project folder status, read after its name" })`, working`,
} as const;

function useHiddenThreadDot(hiddenThreads: readonly EnvironmentThreadShell[]) {
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  if (hiddenThreads.length === 0) return null;
  return resolveSidebarFolderDot(
    hiddenThreads.map((thread) => ({
      ...thread,
      lastVisitedAt: resolveThreadLastVisitedAt(
        thread.lastVisitedAt,
        localLastVisitedAtById[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
      ),
    })),
  );
}

export const SidebarDeviceHeader = memo(function SidebarDeviceHeader(props: {
  node: SidebarDeviceTreeNode;
  showPrimaryBadge: boolean;
  isSyncingSessions?: boolean;
  onToggle: (node: SidebarDeviceTreeNode) => void;
  onNewThreadOnDevice?: ((node: SidebarDeviceTreeNode) => void) | undefined;
  onSyncDeviceSessions?: ((node: SidebarDeviceTreeNode) => void) | undefined;
  onContextMenu?: (
    node: SidebarDeviceTreeNode,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { node, isSyncingSessions = false } = props;
  const rowId = sidebarDeviceRowId(node.environmentId);
  const dot = useHiddenThreadDot(node.collapsed ? node.hiddenThreads : []);
  const hasProjects = node.hasProjects;
  const canStartOnDevice = hasProjects && props.onNewThreadOnDevice !== undefined;
  const canSyncOnDevice = node.connected && hasProjects && props.onSyncDeviceSessions !== undefined;
  const hasHoverActions = canStartOnDevice || canSyncOnDevice;

  return (
    <li
      data-testid="sidebar-device-node"
      className="group/device-node relative mt-2.5 list-none first:mt-0"
    >
      <button
        type="button"
        data-sidebar-row={rowId}
        aria-expanded={!node.collapsed}
        onClick={() => props.onToggle(node)}
        onContextMenu={(event) => {
          if (!props.onContextMenu) return;
          event.preventDefault();
          props.onContextMenu(
            node,
            { x: event.clientX, y: event.clientY },
            contextMenuSourceOf(event),
          );
        }}
        className="flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-(--control-radius) px-1.5 text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
            node.collapsed && "-rotate-90",
          )}
        />
        <span className="relative inline-flex shrink-0 items-center">
          <EnvironmentMachineIcon
            aria-hidden
            kind={node.machineKind}
            className={cn(
              "size-3.5 shrink-0",
              node.connected ? "text-sidebar-foreground/80" : "text-sidebar-muted-foreground/50",
            )}
          />
          <span
            aria-hidden
            className={cn(
              "absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-1 ring-sidebar",
              node.connected ? "bg-success" : "bg-muted-foreground/45",
            )}
          />
        </span>
        <span className="min-w-0 flex-1 truncate text-xs font-semibold tracking-tight text-sidebar-foreground/85">
          {node.label}
        </span>
        {node.isPrimary && props.showPrimaryBadge ? (
          <span className="shrink-0 rounded-full border border-sidebar-border/80 bg-accent/70 px-1.5 py-px text-3xs font-medium text-sidebar-muted-foreground">
            <T>本机</T>
          </span>
        ) : null}
        {dot ? (
          <span className={cn("size-1.5 shrink-0 rounded-full", TREE_DOT_CLASS_NAME[dot])}>
            <span className="sr-only">{m(TREE_DOT_LABEL[dot])}</span>
          </span>
        ) : null}
        {node.totalThreadCount > 0 ? (
          <span
            className={cn(
              "shrink-0 text-2xs tabular-nums text-sidebar-muted-foreground",
              hasHoverActions &&
                "group-hover/device-node:invisible group-has-[[data-sidebar-action-for]:focus]/device-node:invisible pointer-coarse:invisible",
              isSyncingSessions && "invisible",
            )}
          >
            {node.totalThreadCount}
          </span>
        ) : null}
      </button>
      {hasHoverActions ? (
        <span
          className={cn(
            "absolute inset-y-0 right-1.5 flex items-center gap-0.5 transition-opacity focus-within:opacity-100 group-hover/device-node:opacity-100 pointer-coarse:opacity-100",
            isSyncingSessions ? "opacity-100" : "opacity-0",
          )}
        >
          {canSyncOnDevice ? (
            <SharedTooltipTrigger
              render={
                <Button
                  data-sidebar-action-for={rowId}
                  data-testid="sidebar-device-sync-btn"
                  size="icon-xs"
                  variant="ghost-muted"
                  disabled={isSyncingSessions}
                  aria-label={gt`同步「${{ device: node.label }}」的外部会话`}
                  onClick={() => props.onSyncDeviceSessions?.(node)}
                />
              }
              label={
                <T>
                  同步 <Var>{node.label}</Var> 的外部会话
                </T>
              }
            >
              <RefreshCwIcon
                aria-hidden
                className={cn(isSyncingSessions && "animate-spin text-info")}
              />
            </SharedTooltipTrigger>
          ) : null}
          {canStartOnDevice ? (
            <SharedTooltipTrigger
              render={
                <Button
                  data-sidebar-action-for={rowId}
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`在「${{ device: node.label }}」新建会话`}
                  onClick={() => props.onNewThreadOnDevice?.(node)}
                />
              }
              label={
                <T>
                  在 <Var>{node.label}</Var> 新建会话
                </T>
              }
            >
              <SquarePenIcon aria-hidden />
            </SharedTooltipTrigger>
          ) : null}
        </span>
      ) : null}
    </li>
  );
});

export const SidebarDeviceAgentHeader = memo(function SidebarDeviceAgentHeader(props: {
  node: SidebarDeviceAgentNode;
  canSyncSessions?: boolean;
  isSyncingSessions?: boolean;
  onToggle: (node: SidebarDeviceAgentNode) => void;
  onSyncAgentSessions?: ((node: SidebarDeviceAgentNode) => void) | undefined;
  onContextMenu?: (
    node: SidebarDeviceAgentNode,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { node, canSyncSessions = false, isSyncingSessions = false } = props;
  const parentId = sidebarDeviceRowId(node.environmentId);
  const dot = useHiddenThreadDot(node.collapsed ? node.hiddenThreads : []);
  const showSyncAction = canSyncSessions && props.onSyncAgentSessions !== undefined;

  return (
    <li
      data-testid="sidebar-device-agent-node"
      className="group/device-agent relative mt-0.5 list-none before:pointer-events-none before:absolute before:inset-y-0 before:left-2.5 before:w-px before:bg-sidebar-border/60"
    >
      <button
        type="button"
        data-sidebar-row={node.key}
        data-sidebar-parent={parentId}
        aria-expanded={!node.collapsed}
        onClick={() => props.onToggle(node)}
        onContextMenu={(event) => {
          if (!props.onContextMenu) return;
          event.preventDefault();
          props.onContextMenu(
            node,
            { x: event.clientX, y: event.clientY },
            contextMenuSourceOf(event),
          );
        }}
        className="flex h-6.5 w-full cursor-pointer items-center gap-1.5 rounded-(--control-radius) pr-2 ps-4 text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
            node.collapsed && "-rotate-90",
          )}
        />
        {node.providerInfo ? (
          <ProviderInstanceIcon
            driverKind={node.providerInfo.driverKind}
            displayName={node.providerInfo.displayName}
            accentColor={node.providerInfo.accentColor}
            acpRegistryAgentId={node.providerInfo.acpRegistryAgentId}
            acpRegistryIconUrl={node.providerInfo.acpRegistryIconUrl}
            className="size-3.5 shrink-0"
          />
        ) : node.isUnassigned ? (
          <FolderIcon aria-hidden className="size-3.5 shrink-0 text-sidebar-muted-foreground/75" />
        ) : (
          <BotIcon aria-hidden className="size-3.5 shrink-0 text-sidebar-muted-foreground/85" />
        )}
        <span className="min-w-0 flex-1 truncate text-2xs font-semibold tracking-wide text-sidebar-muted-foreground">
          {node.isUnassigned ? <T>其他项目</T> : node.label}
        </span>
        {dot ? (
          <span className={cn("size-1.5 shrink-0 rounded-full", TREE_DOT_CLASS_NAME[dot])}>
            <span className="sr-only">{m(TREE_DOT_LABEL[dot])}</span>
          </span>
        ) : null}
        {node.totalThreadCount > 0 ? (
          <span
            className={cn(
              "shrink-0 text-2xs tabular-nums text-sidebar-muted-foreground/80",
              showSyncAction &&
                "group-hover/device-agent:invisible group-has-[[data-sidebar-action-for]:focus]/device-agent:invisible pointer-coarse:invisible",
              isSyncingSessions && "invisible",
            )}
          >
            {node.totalThreadCount}
          </span>
        ) : null}
      </button>
      {showSyncAction ? (
        <span
          className={cn(
            "absolute inset-y-0 right-1.5 flex items-center gap-0.5 transition-opacity focus-within:opacity-100 group-hover/device-agent:opacity-100 pointer-coarse:opacity-100",
            isSyncingSessions ? "opacity-100" : "opacity-0",
          )}
        >
          <SharedTooltipTrigger
            render={
              <Button
                data-sidebar-action-for={node.key}
                data-testid="sidebar-agent-sync-btn"
                size="icon-xs"
                variant="ghost-muted"
                disabled={isSyncingSessions}
                aria-label={gt`同步「${{ agent: node.label }}」的外部会话`}
                onClick={() => props.onSyncAgentSessions?.(node)}
              />
            }
            label={
              <T>
                同步 <Var>{node.label}</Var> 的外部会话
              </T>
            }
          >
            <RefreshCwIcon
              aria-hidden
              className={cn(isSyncingSessions && "animate-spin text-info")}
            />
          </SharedTooltipTrigger>
        </span>
      ) : null}
    </li>
  );
});

export const SidebarDeviceProjectHeader = memo(function SidebarDeviceProjectHeader(props: {
  node: SidebarDeviceProjectNode;
  canSyncSessions?: boolean;
  isSyncingSessions?: boolean;
  onToggle: (node: SidebarDeviceProjectNode) => void;
  onNewThread: (node: SidebarDeviceProjectNode) => void;
// @kit devlog
  onOpenDevlog: (node: SidebarDeviceProjectNode) => void;
// @kit *
  onSyncSessions?: ((node: SidebarDeviceProjectNode) => void) | undefined;
  onContextMenu?: (
    node: SidebarDeviceProjectNode,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { node, canSyncSessions = false, isSyncingSessions = false } = props;
  const rowId = node.key;
  const parentId = sidebarDeviceAgentRowId(node.environmentId, node.agentKey);
  const dot = useHiddenThreadDot(node.collapsed ? node.hiddenThreads : []);
  const showSyncAction = canSyncSessions && props.onSyncSessions !== undefined;

  return (
    <li
      data-testid="sidebar-device-project-node"
      className="group/device-project relative mt-0.5 list-none before:pointer-events-none before:absolute before:inset-y-0 before:left-2.5 before:w-px before:bg-sidebar-border/60 after:pointer-events-none after:absolute after:inset-y-0 after:left-5.5 after:w-px after:bg-sidebar-border/45"
    >
      <button
        type="button"
        data-sidebar-row={rowId}
        data-sidebar-parent={parentId}
        aria-expanded={!node.collapsed}
        onClick={() => props.onToggle(node)}
        onContextMenu={(event) => {
          if (!props.onContextMenu) return;
          event.preventDefault();
          props.onContextMenu(
            node,
            { x: event.clientX, y: event.clientY },
            contextMenuSourceOf(event),
          );
        }}
        className="flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-(--control-radius) pr-2 ps-7 text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
            node.collapsed && "-rotate-90",
          )}
        />
        <ProjectFavicon project={node.project} className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-sidebar-foreground/90">
          {node.displayName}
        </span>
        {dot ? (
          <span className={cn("size-1.5 shrink-0 rounded-full", TREE_DOT_CLASS_NAME[dot])}>
            <span className="sr-only">{m(TREE_DOT_LABEL[dot])}</span>
          </span>
        ) : null}
        {node.totalThreadCount > 0 ? (
          <span
            className={cn(
              "shrink-0 text-2xs tabular-nums text-sidebar-muted-foreground group-hover/device-project:invisible group-has-[[data-sidebar-action-for]:focus]/device-project:invisible pointer-coarse:invisible",
              isSyncingSessions && "invisible",
            )}
          >
            {node.totalThreadCount}
          </span>
        ) : null}
      </button>
      <span
        className={cn(
          "absolute inset-y-0 right-1.5 flex items-center gap-0.5 transition-opacity focus-within:opacity-100 group-hover/device-project:opacity-100 pointer-coarse:opacity-100",
          isSyncingSessions ? "opacity-100" : "opacity-0",
        )}
      >
        {showSyncAction ? (
          <SharedTooltipTrigger
            render={
              <Button
                data-sidebar-action-for={rowId}
                data-testid="sidebar-project-sync-btn"
                size="icon-xs"
                variant="ghost-muted"
                disabled={isSyncingSessions}
                aria-label={gt`同步「${{ project: node.displayName }}」的外部会话`}
                onClick={() => props.onSyncSessions?.(node)}
              />
            }
            label={
              <T>
                同步 <Var>{node.displayName}</Var> 的外部会话
              </T>
            }
          >
            <RefreshCwIcon
              aria-hidden
              className={cn(isSyncingSessions && "animate-spin text-info")}
            />
          </SharedTooltipTrigger>
        ) : null}
// @kit devlog
        <SharedTooltipTrigger
          render={
            <Button
              data-sidebar-action-for={rowId}
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`打开「${{ project: node.displayName }}」开发日志`}
              onClick={() => props.onOpenDevlog(node)}
            />
          }
          label={
            <T>
              <Var>{node.displayName}</Var> 开发日志
            </T>
          }
        >
          <GitCommitHorizontalIcon aria-hidden />
        </SharedTooltipTrigger>
// @kit *
        <SharedTooltipTrigger
          render={
            <Button
              data-sidebar-action-for={rowId}
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`在「${{ project: node.displayName }}」新建会话`}
              onClick={() => props.onNewThread(node)}
            />
          }
          label={
            <T>
              在 <Var>{node.displayName}</Var> 新建会话
            </T>
          }
        >
          <SquarePenIcon aria-hidden />
        </SharedTooltipTrigger>
      </span>
    </li>
  );
});
