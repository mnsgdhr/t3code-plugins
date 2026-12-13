import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ContextMenuSource } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import {
  SidebarDeviceAgentHeader,
  SidebarDeviceHeader,
  SidebarDeviceProjectHeader,
} from "./SidebarDeviceTreeHeaders";
import type {
  SidebarDeviceAgentNode,
  SidebarDeviceProjectNode,
  SidebarDeviceTreeNode,
} from "./sidebarDeviceTree";
import { deviceAgentSyncKey, deviceProjectSyncKey } from "./useDeviceSessionSync";

export function SidebarDeviceTreeSection({
  deviceTreeNodes,
  syncingDeviceIds,
  syncingAgentKeys,
  syncingProjectKeys,
  onToggleDevice,
  onNewThreadOnDevice,
  onSyncDeviceSessions,
  onDeviceContextMenu,
  onToggleAgent,
  onSyncAgentSessions,
  onAgentContextMenu,
  onToggleProject,
  onNewThreadInProject,
// @kit devlog
  onOpenDevlog,
// @kit *
  onSyncProjectSessions,
  onProjectContextMenu,
  onToggleShowAllSettled,
  renderThreadRow,
}: {
  readonly deviceTreeNodes: readonly SidebarDeviceTreeNode[];
  readonly syncingDeviceIds: ReadonlySet<string>;
  readonly syncingAgentKeys: ReadonlySet<string>;
  readonly syncingProjectKeys: ReadonlySet<string>;
  readonly onToggleDevice: (node: SidebarDeviceTreeNode) => void;
  readonly onNewThreadOnDevice: (node: SidebarDeviceTreeNode) => void;
  readonly onSyncDeviceSessions: (node: SidebarDeviceTreeNode) => void;
  readonly onDeviceContextMenu: (
    node: SidebarDeviceTreeNode,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
  readonly onToggleAgent: (node: SidebarDeviceAgentNode) => void;
  readonly onSyncAgentSessions: (node: SidebarDeviceAgentNode) => void;
  readonly onAgentContextMenu: (
    node: SidebarDeviceAgentNode,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
  readonly onToggleProject: (node: SidebarDeviceProjectNode) => void;
  readonly onNewThreadInProject: (node: SidebarDeviceProjectNode) => void;
// @kit devlog
  readonly onOpenDevlog: (node: SidebarDeviceProjectNode) => void;
// @kit *
  readonly onSyncProjectSessions: (node: SidebarDeviceProjectNode) => void;
  readonly onProjectContextMenu: (
    node: SidebarDeviceProjectNode,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
  readonly onToggleShowAllSettled: (projectRowKey: string) => void;
  readonly renderThreadRow: (
    thread: EnvironmentThreadShell,
    section: "active" | "settled",
    parentRowId: string,
    isDeviceTree: boolean,
  ) => ReactNode;
}) {
  const gt = useGT();
  const showPrimaryBadge = deviceTreeNodes.length > 1;

  return (
    <>
      {deviceTreeNodes.map((deviceNode) => {
        const deviceHasProjects = deviceNode.hasProjects;
        const isDeviceSyncing = syncingDeviceIds.has(String(deviceNode.environmentId));

        return (
          <Fragment key={`device-node-group:${deviceNode.environmentId}`}>
            <SidebarDeviceHeader
              key={`device-node:${deviceNode.environmentId}`}
              node={deviceNode}
              showPrimaryBadge={showPrimaryBadge}
              isSyncingSessions={isDeviceSyncing}
              onToggle={onToggleDevice}
              onNewThreadOnDevice={onNewThreadOnDevice}
              onSyncDeviceSessions={onSyncDeviceSessions}
              onContextMenu={onDeviceContextMenu}
            />
            {deviceNode.agents.map((agentNode) => {
              const isAgentSyncing =
                isDeviceSyncing ||
                syncingAgentKeys.has(
                  deviceAgentSyncKey(deviceNode.environmentId, agentNode.agentKey),
                );
              const canSyncAgent =
                deviceNode.connected && !agentNode.isUnassigned && deviceHasProjects;

              return (
                <Fragment key={`device-agent-group:${agentNode.key}`}>
                  <SidebarDeviceAgentHeader
                    key={agentNode.key}
                    node={agentNode}
                    canSyncSessions={canSyncAgent}
                    isSyncingSessions={isAgentSyncing}
                    onToggle={onToggleAgent}
                    onSyncAgentSessions={onSyncAgentSessions}
                    onContextMenu={onAgentContextMenu}
                  />
                  {agentNode.projects.map((projectNode) => {
                    const isProjectSyncing =
                      isAgentSyncing ||
                      syncingProjectKeys.has(
                        deviceProjectSyncKey(deviceNode.environmentId, projectNode.project.id),
                      );
                    const canSyncProject = deviceNode.connected && !projectNode.project.isScratch;

                    return (
                      <Fragment key={`device-project-group:${projectNode.key}`}>
                        <SidebarDeviceProjectHeader
                          key={projectNode.key}
                          node={projectNode}
                          canSyncSessions={canSyncProject}
                          isSyncingSessions={isProjectSyncing}
                          onToggle={onToggleProject}
                          onNewThread={onNewThreadInProject}
// @kit devlog
                          onOpenDevlog={onOpenDevlog}
// @kit *
                          onSyncSessions={onSyncProjectSessions}
                          onContextMenu={onProjectContextMenu}
                        />
                        {projectNode.activeThreads.map((thread) =>
                          renderThreadRow(thread, "active", projectNode.key, true),
                        )}
                        {projectNode.activeThreads.length > 0 &&
                          projectNode.settledThreads.length > 0 && (
                            <li
                              key={`${projectNode.key}:settled-divider`}
                              className="relative list-none before:pointer-events-none before:absolute before:inset-y-0 before:left-2.5 before:w-px before:bg-sidebar-border/45 after:pointer-events-none after:absolute after:inset-y-0 after:left-5.5 after:w-px after:bg-sidebar-border/35"
                            >
                              <div className="py-0.5 pe-2 ps-11 text-3xs font-medium text-sidebar-muted-foreground/70">
                                <T>External or completed sessions</T>
                              </div>
                            </li>
                          )}
                        {projectNode.settledThreads.map((thread) =>
                          renderThreadRow(thread, "settled", projectNode.key, true),
                        )}
                        {(projectNode.hiddenSettledCount > 0 || projectNode.canShowLessSettled) && (
                          <li
                            key={`${projectNode.key}:settled-more`}
                            className="relative list-none before:pointer-events-none before:absolute before:inset-y-0 before:left-2.5 before:w-px before:bg-sidebar-border/45 after:pointer-events-none after:absolute after:inset-y-0 after:left-5.5 after:w-px after:bg-sidebar-border/35"
                          >
                            <button
                              type="button"
                              data-sidebar-row={`${projectNode.key}:settled-more`}
                              data-sidebar-parent={projectNode.key}
                              onClick={() => onToggleShowAllSettled(projectNode.key)}
                              className="flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-md pe-2 ps-11 text-left text-2xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                            >
                              <ChevronDownIcon
                                aria-hidden
                                className={cn(
                                  "size-3 shrink-0",
                                  projectNode.canShowLessSettled && "rotate-180",
                                )}
                              />
                              {projectNode.canShowLessSettled
                                ? gt`Hide history`
                                : gt`Show ${{ count: projectNode.hiddenSettledCount }} more`}
                            </button>
                          </li>
                        )}
                      </Fragment>
                    );
                  })}
                </Fragment>
              );
            })}
          </Fragment>
        );
      })}
    </>
  );
}
