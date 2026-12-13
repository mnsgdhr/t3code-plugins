import {
  getThreadSortTimestamp,
  toSortableTimestamp,
} from "@t3tools/client-runtime/state/thread-sort";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, EnvironmentMachineKind, ProviderDriverKind } from "@t3tools/contracts";

import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import type { Project, Thread } from "../../types";

export const UNASSIGNED_AGENT_KEY = "__unassigned__";
export const DEFAULT_PROJECT_SETTLED_PREVIEW = 5;

const FALLBACK_AGENT_LABELS: Readonly<Record<string, string>> = {
  codex: "Codex",
  antigravity: "Antigravity",
  claudeAgent: "Claude",
  pi: "Pi",
  opencode: "OpenCode",
  cursor: "Cursor",
};

export interface SidebarDeviceInput {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly machineKind: EnvironmentMachineKind;
  readonly connected: boolean;
  readonly isPrimary: boolean;
}

export interface SidebarDeviceAgentProviderInfo {
  readonly driverKind: ProviderDriverKind;
  readonly displayName: string;
  readonly accentColor?: string | undefined;
  readonly acpRegistryAgentId?: string | undefined;
  readonly acpRegistryIconUrl?: string | undefined;
}

export interface SidebarDeviceTreeHiddenState {
  readonly devicesById: Readonly<Record<string, boolean>>;
  readonly agentsByKey: Readonly<Record<string, boolean>>;
  readonly projectsByKey: Readonly<Record<string, boolean>>;
}

export type SidebarDeviceTreeVisibilityMode = "normal" | "hidden";

export interface SidebarDeviceProjectNode {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly agentKey: string;
  readonly project: Project;
  readonly displayName: string;
  readonly group: SidebarProjectSnapshot | null;
  readonly collapsed: boolean;
  readonly activeThreads: readonly Thread[];
  readonly settledThreads: readonly Thread[];
  readonly hiddenSettledCount: number;
  readonly canShowLessSettled: boolean;
  readonly threads: readonly Thread[];
  readonly hiddenThreads: readonly Thread[];
  readonly activeThreadCount: number;
  readonly settledThreadCount: number;
  readonly totalThreadCount: number;
}

export interface SidebarDeviceAgentNode {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly agentKey: string;
  readonly label: string;
  readonly isUnassigned: boolean;
  readonly providerInfo: SidebarDeviceAgentProviderInfo | null;
  readonly collapsed: boolean;
  readonly projects: readonly SidebarDeviceProjectNode[];
  readonly activeThreadCount: number;
  readonly settledThreadCount: number;
  readonly totalThreadCount: number;
  readonly hiddenThreads: readonly Thread[];
}

export interface SidebarDeviceTreeNode {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly machineKind: EnvironmentMachineKind;
  readonly connected: boolean;
  readonly isPrimary: boolean;
  readonly collapsed: boolean;
  readonly hasProjects: boolean;
  readonly agents: readonly SidebarDeviceAgentNode[];
  readonly activeThreadCount: number;
  readonly settledThreadCount: number;
  readonly totalThreadCount: number;
  readonly hiddenThreads: readonly Thread[];
}

export function sidebarDeviceRowId(environmentId: EnvironmentId): string {
  return `device:${environmentId}`;
}

export function sidebarDeviceAgentRowId(environmentId: EnvironmentId, agentKey: string): string {
  return `device-agent:${environmentId}:${agentKey}`;
}

export function sidebarDeviceProjectRowId(
  environmentId: EnvironmentId,
  agentKey: string,
  projectId: string,
): string {
  return `device-project:${environmentId}:${agentKey}:${projectId}`;
}

export function sidebarDeviceProjectHiddenKey(
  environmentId: EnvironmentId,
  projectId: string,
): string {
  return `${environmentId}:${projectId}`;
}

export function resolveThreadAgentKey(thread: Thread): string {
  return (
    thread.runtime?.providerInstanceId ?? thread.modelSelection?.instanceId ?? UNASSIGNED_AGENT_KEY
  );
}

export function isSidebarThreadHidden(
  thread: Pick<Thread, "environmentId" | "projectId" | "runtime" | "modelSelection">,
  hiddenState: SidebarDeviceTreeHiddenState | undefined,
): boolean {
  if (!hiddenState) return false;
  if (hiddenState.devicesById[String(thread.environmentId)] === true) return true;
  const agentKey = resolveThreadAgentKey(thread as Thread);
  if (hiddenState.agentsByKey[sidebarDeviceAgentRowId(thread.environmentId, agentKey)] === true) {
    return true;
  }
  return (
    hiddenState.projectsByKey[
      sidebarDeviceProjectHiddenKey(thread.environmentId, String(thread.projectId))
    ] === true
  );
}

function formatAgentFallbackLabel(agentKey: string): string {
  if (agentKey === UNASSIGNED_AGENT_KEY) return "";
  return FALLBACK_AGENT_LABELS[agentKey] ?? agentKey;
}

function latestThreadsTimestamp(project: Project, threads: readonly Thread[]): number {
  if (threads.length > 0) {
    let latest = Number.NEGATIVE_INFINITY;
    for (const thread of threads) {
      latest = Math.max(latest, getThreadSortTimestamp(thread, "updated_at"));
    }
    return latest;
  }
  return toSortableTimestamp(project.updatedAt ?? project.createdAt) ?? Number.NEGATIVE_INFINITY;
}

interface ProjectAgentBucket {
  readonly project: Project;
  readonly group: SidebarProjectSnapshot | null;
  readonly activeThreads: Thread[];
  readonly settledThreads: Thread[];
}

interface AgentCandidate {
  readonly agentKey: string;
  readonly label: string;
  readonly isUnassigned: boolean;
  readonly providerInfo: SidebarDeviceAgentProviderInfo | null;
  readonly projectCandidates: Array<{
    readonly project: Project;
    readonly group: SidebarProjectSnapshot | null;
    readonly activeThreads: readonly Thread[];
    readonly settledThreads: readonly Thread[];
    readonly latestTs: number;
  }>;
  readonly hasActiveThreads: boolean;
  readonly latestTs: number;
}

/**
 * Builds the 4-level Device -> Agent -> Project -> Thread hierarchy for the left sidebar.
 * Projects stay strictly under their owning device (`environmentId`) and are grouped under
 * the agent(s) whose conversations belong to that project, including imported/settled history.
 */
export function buildSidebarDeviceTree(input: {
  readonly environments: readonly SidebarDeviceInput[];
  readonly projects: readonly Project[];
  readonly activeThreads: readonly Thread[];
  readonly settledThreads?: readonly Thread[];
  readonly providerEntriesByEnvironment?: ReadonlyMap<
    string,
    ReadonlyMap<string, SidebarDeviceAgentProviderInfo>
  >;
  readonly routeRowThreadKey: string | null;
  readonly collapsedDevicesById: Readonly<Record<string, boolean>>;
  readonly collapsedAgentsByKey?: Readonly<Record<string, boolean>>;
  readonly showAllSettledProjectKeys?: ReadonlySet<string>;
  readonly isProjectCollapsed: (
    project: Project,
    agentKey: string,
    group: SidebarProjectSnapshot | null,
    hasActiveThreads: boolean,
  ) => boolean;
  readonly projectGroupByRefKey?: ReadonlyMap<string, SidebarProjectSnapshot>;
  readonly scopedProjectRefKeys?: ReadonlySet<string> | null;
  readonly hiddenState?: SidebarDeviceTreeHiddenState | undefined;
  readonly visibilityMode?: SidebarDeviceTreeVisibilityMode | undefined;
}): SidebarDeviceTreeNode[] {
  const settledThreads = input.settledThreads ?? [];
  const visibilityMode = input.visibilityMode ?? "normal";
  const hiddenState = input.hiddenState;

  const activeByProjectRef = new Map<string, Map<string, Thread[]>>();
  for (const thread of input.activeThreads) {
    const refKey = `${thread.environmentId}:${thread.projectId}`;
    const agentKey = resolveThreadAgentKey(thread);
    let byAgent = activeByProjectRef.get(refKey);
    if (!byAgent) {
      byAgent = new Map();
      activeByProjectRef.set(refKey, byAgent);
    }
    const list = byAgent.get(agentKey);
    if (list) list.push(thread);
    else byAgent.set(agentKey, [thread]);
  }

  const settledByProjectRef = new Map<string, Map<string, Thread[]>>();
  for (const thread of settledThreads) {
    const refKey = `${thread.environmentId}:${thread.projectId}`;
    const agentKey = resolveThreadAgentKey(thread);
    let byAgent = settledByProjectRef.get(refKey);
    if (!byAgent) {
      byAgent = new Map();
      settledByProjectRef.set(refKey, byAgent);
    }
    const list = byAgent.get(agentKey);
    if (list) list.push(thread);
    else byAgent.set(agentKey, [thread]);
  }

  const projectsByEnv = new Map<EnvironmentId, Project[]>();
  for (const project of input.projects) {
    const refKey = `${project.environmentId}:${project.id}`;
    if (input.scopedProjectRefKeys && !input.scopedProjectRefKeys.has(refKey)) {
      continue;
    }
    const bucket = projectsByEnv.get(project.environmentId);
    if (bucket) bucket.push(project);
    else projectsByEnv.set(project.environmentId, [project]);
  }

  const envMap = new Map<EnvironmentId, SidebarDeviceInput>();
  for (const env of input.environments) {
    envMap.set(env.environmentId, env);
  }
  for (const project of input.projects) {
    if (!envMap.has(project.environmentId)) {
      envMap.set(project.environmentId, {
        environmentId: project.environmentId,
        label: String(project.environmentId),
        machineKind: "server",
        connected: false,
        isPrimary: false,
      });
    }
  }

  const orderedEnvs = [...envMap.values()].toSorted((a, b) => {
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    if (a.connected !== b.connected) return a.connected ? -1 : 1;
    return (
      a.label.localeCompare(b.label) ||
      String(a.environmentId).localeCompare(String(b.environmentId))
    );
  });

  const result: SidebarDeviceTreeNode[] = [];

  for (const env of orderedEnvs) {
    const deviceHidden = hiddenState?.devicesById[String(env.environmentId)] === true;
    if (visibilityMode === "normal" && deviceHidden) {
      continue;
    }

    const rawProjects = projectsByEnv.get(env.environmentId) ?? [];
    const deviceCollapsed = input.collapsedDevicesById[String(env.environmentId)] === true;
    const providerMap = input.providerEntriesByEnvironment?.get(env.environmentId);

    const agentBuckets = new Map<string, ProjectAgentBucket[]>();
    const addToBucket = (agentKey: string, entry: ProjectAgentBucket) => {
      const list = agentBuckets.get(agentKey);
      if (list) list.push(entry);
      else agentBuckets.set(agentKey, [entry]);
    };

    for (const project of rawProjects) {
      const refKey = `${env.environmentId}:${project.id}`;
      const activeByAgent = activeByProjectRef.get(refKey);
      const settledByAgent = settledByProjectRef.get(refKey);
      const agentKeys = new Set<string>([
        ...(activeByAgent ? activeByAgent.keys() : []),
        ...(settledByAgent ? settledByAgent.keys() : []),
      ]);
      const group = input.projectGroupByRefKey?.get(refKey) ?? null;

      if (agentKeys.size === 0) {
        if (project.archivedAt) {
          continue;
        }
        const defaultAgentKey = project.defaultModelSelection?.instanceId ?? UNASSIGNED_AGENT_KEY;
        addToBucket(defaultAgentKey, {
          project,
          group,
          activeThreads: [],
          settledThreads: [],
        });
        continue;
      }

      for (const agentKey of agentKeys) {
        addToBucket(agentKey, {
          project,
          group,
          activeThreads: activeByAgent?.get(agentKey) ?? [],
          settledThreads: settledByAgent?.get(agentKey) ?? [],
        });
      }
    }

    const filteredAgentBuckets = new Map<string, ProjectAgentBucket[]>();
    for (const [agentKey, buckets] of agentBuckets) {
      const agentRowKey = sidebarDeviceAgentRowId(env.environmentId, agentKey);
      const agentHidden = hiddenState?.agentsByKey[agentRowKey] === true;
      if (visibilityMode === "normal") {
        if (agentHidden) continue;
        const visibleBuckets = buckets.filter(
          (bucket) =>
            hiddenState?.projectsByKey[
              sidebarDeviceProjectHiddenKey(env.environmentId, String(bucket.project.id))
            ] !== true,
        );
        if (visibleBuckets.length > 0) {
          filteredAgentBuckets.set(agentKey, visibleBuckets);
        }
      } else if (deviceHidden || agentHidden) {
        filteredAgentBuckets.set(agentKey, buckets);
      } else {
        const hiddenBuckets = buckets.filter(
          (bucket) =>
            hiddenState?.projectsByKey[
              sidebarDeviceProjectHiddenKey(env.environmentId, String(bucket.project.id))
            ] === true,
        );
        if (hiddenBuckets.length > 0) {
          filteredAgentBuckets.set(agentKey, hiddenBuckets);
        }
      }
    }

    if (visibilityMode === "hidden") {
      if (!deviceHidden && filteredAgentBuckets.size === 0) {
        continue;
      }
    } else if (filteredAgentBuckets.size === 0 && !env.isPrimary && !env.connected) {
      continue;
    }

    const agentCandidates: AgentCandidate[] = [];
    for (const [agentKey, buckets] of filteredAgentBuckets) {
      const providerInfo =
        agentKey === UNASSIGNED_AGENT_KEY ? null : (providerMap?.get(agentKey) ?? null);
      const isUnassigned = agentKey === UNASSIGNED_AGENT_KEY;
      const label = providerInfo?.displayName ?? formatAgentFallbackLabel(agentKey);

      const projectCandidates = buckets
        .map((bucket) => {
          const allProjectThreads = [...bucket.activeThreads, ...bucket.settledThreads];
          return {
            project: bucket.project,
            group: bucket.group,
            activeThreads: bucket.activeThreads,
            settledThreads: bucket.settledThreads,
            latestTs: latestThreadsTimestamp(bucket.project, allProjectThreads),
          };
        })
        .toSorted((a, b) => {
          const aPinned = Boolean(a.project.pinnedAt);
          const bPinned = Boolean(b.project.pinnedAt);
          if (aPinned !== bPinned) return aPinned ? -1 : 1;
          const aActive = a.activeThreads.length > 0;
          const bActive = b.activeThreads.length > 0;
          if (aActive !== bActive) return aActive ? -1 : 1;
          if (a.latestTs !== b.latestTs) return b.latestTs - a.latestTs;
          return a.project.title.localeCompare(b.project.title);
        });

      let latestTs = Number.NEGATIVE_INFINITY;
      let hasActiveThreads = false;
      for (const candidate of projectCandidates) {
        if (candidate.activeThreads.length > 0) hasActiveThreads = true;
        latestTs = Math.max(latestTs, candidate.latestTs);
      }

      agentCandidates.push({
        agentKey,
        label,
        isUnassigned,
        providerInfo,
        projectCandidates,
        hasActiveThreads,
        latestTs,
      });
    }

    agentCandidates.sort((a, b) => {
      if (a.isUnassigned !== b.isUnassigned) return a.isUnassigned ? 1 : -1;
      if (a.hasActiveThreads !== b.hasActiveThreads) return a.hasActiveThreads ? -1 : 1;
      if (a.latestTs !== b.latestTs) return b.latestTs - a.latestTs;
      return a.label.localeCompare(b.label) || a.agentKey.localeCompare(b.agentKey);
    });

    const visibleAgents: SidebarDeviceAgentNode[] = [];
    const hiddenDeviceThreads: Thread[] = [];
    let deviceActiveThreadCount = 0;
    let deviceSettledThreadCount = 0;
    const deviceHasProjects = agentCandidates.some((agent) => agent.projectCandidates.length > 0);

    for (const agent of agentCandidates) {
      const agentRowKey = sidebarDeviceAgentRowId(env.environmentId, agent.agentKey);
      const agentCollapsed = input.collapsedAgentsByKey?.[agentRowKey] === true;
      const visibleProjects: SidebarDeviceProjectNode[] = [];
      const hiddenAgentThreads: Thread[] = [];
      let agentActiveThreadCount = 0;
      let agentSettledThreadCount = 0;

      for (const candidate of agent.projectCandidates) {
        const projectRowKey = sidebarDeviceProjectRowId(
          env.environmentId,
          agent.agentKey,
          String(candidate.project.id),
        );
        agentActiveThreadCount += candidate.activeThreads.length;
        agentSettledThreadCount += candidate.settledThreads.length;

        if (deviceCollapsed || agentCollapsed) {
          for (const thread of candidate.activeThreads) {
            if (deviceCollapsed) {
              hiddenDeviceThreads.push(thread);
            } else {
              hiddenAgentThreads.push(thread);
            }
          }
          continue;
        }

        const projectCollapsed = input.isProjectCollapsed(
          candidate.project,
          agent.agentKey,
          candidate.group,
          candidate.activeThreads.length > 0,
        );

        if (projectCollapsed) {
          visibleProjects.push({
            key: projectRowKey,
            environmentId: env.environmentId,
            agentKey: agent.agentKey,
            project: candidate.project,
            displayName: candidate.project.title,
            group: candidate.group,
            collapsed: true,
            activeThreads: [],
            settledThreads: [],
            hiddenSettledCount: 0,
            canShowLessSettled: false,
            threads: [],
            hiddenThreads: candidate.activeThreads,
            activeThreadCount: candidate.activeThreads.length,
            settledThreadCount: candidate.settledThreads.length,
            totalThreadCount: candidate.activeThreads.length + candidate.settledThreads.length,
          });
          continue;
        }

        const routeSettledThread =
          input.routeRowThreadKey !== null
            ? candidate.settledThreads.find(
                (thread) =>
                  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)) ===
                  input.routeRowThreadKey,
              )
            : undefined;
        const showAllSettled = input.showAllSettledProjectKeys?.has(projectRowKey) === true;
        let visibleSettled: readonly Thread[] = candidate.settledThreads;
        let hiddenSettledCount = 0;
        let canShowLessSettled = false;

        if (candidate.settledThreads.length > DEFAULT_PROJECT_SETTLED_PREVIEW) {
          if (showAllSettled) {
            visibleSettled = candidate.settledThreads;
            canShowLessSettled = true;
          } else {
            const head = candidate.settledThreads.slice(0, DEFAULT_PROJECT_SETTLED_PREVIEW);
            const inHead = routeSettledThread
              ? head.some((t) => t.id === routeSettledThread.id)
              : false;
            visibleSettled = routeSettledThread && !inHead ? [...head, routeSettledThread] : head;
            hiddenSettledCount = candidate.settledThreads.length - visibleSettled.length;
          }
        }

        visibleProjects.push({
          key: projectRowKey,
          environmentId: env.environmentId,
          agentKey: agent.agentKey,
          project: candidate.project,
          displayName: candidate.project.title,
          group: candidate.group,
          collapsed: false,
          activeThreads: candidate.activeThreads,
          settledThreads: visibleSettled,
          hiddenSettledCount,
          canShowLessSettled,
          threads: [...candidate.activeThreads, ...visibleSettled],
          hiddenThreads: [],
          activeThreadCount: candidate.activeThreads.length,
          settledThreadCount: candidate.settledThreads.length,
          totalThreadCount: candidate.activeThreads.length + candidate.settledThreads.length,
        });
      }

      deviceActiveThreadCount += agentActiveThreadCount;
      deviceSettledThreadCount += agentSettledThreadCount;

      if (deviceCollapsed) {
        continue;
      }

      visibleAgents.push({
        key: agentRowKey,
        environmentId: env.environmentId,
        agentKey: agent.agentKey,
        label: agent.label,
        isUnassigned: agent.isUnassigned,
        providerInfo: agent.providerInfo,
        collapsed: agentCollapsed,
        projects: visibleProjects,
        activeThreadCount: agentActiveThreadCount,
        settledThreadCount: agentSettledThreadCount,
        totalThreadCount: agentActiveThreadCount + agentSettledThreadCount,
        hiddenThreads: hiddenAgentThreads,
      });
    }

    result.push({
      environmentId: env.environmentId,
      label: env.label,
      machineKind: env.machineKind,
      connected: env.connected,
      isPrimary: env.isPrimary,
      collapsed: deviceCollapsed,
      hasProjects: deviceHasProjects,
      agents: visibleAgents,
      activeThreadCount: deviceActiveThreadCount,
      settledThreadCount: deviceSettledThreadCount,
      totalThreadCount: deviceActiveThreadCount + deviceSettledThreadCount,
      hiddenThreads: hiddenDeviceThreads,
    });
  }

  return result;
}
