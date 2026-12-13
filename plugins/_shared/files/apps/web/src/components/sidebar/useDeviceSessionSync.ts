import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  AuthOrchestrationOperateScope,
  ProviderInstanceId,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { agentSessionImport } from "../../state/agentSessions";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { UNASSIGNED_AGENT_KEY } from "./sidebarDeviceTree";

const PERIODIC_SYNC_INTERVAL_MS = 120_000;

export interface SessionSyncSummary {
  readonly status: "completed" | "busy" | "unavailable" | "failed";
  readonly importedCount: number;
  readonly updatedCount: number;
  readonly skippedCount: number;
  readonly projectCount: number;
}

export function deviceAgentSyncKey(environmentId: EnvironmentId, agentKey: string): string {
  return `${environmentId}:${agentKey}`;
}

export function deviceProjectSyncKey(environmentId: EnvironmentId, projectId: ProjectId): string {
  return `${environmentId}:${projectId}`;
}

function emptySummary(status: SessionSyncSummary["status"]): SessionSyncSummary {
  return {
    status,
    importedCount: 0,
    updatedCount: 0,
    skippedCount: 0,
    projectCount: 0,
  };
}

export function useDeviceSessionSync(input: {
  readonly connectedEnvironmentIds: readonly EnvironmentId[];
  readonly projects: readonly EnvironmentProject[];
  readonly allProjectSnapshotsReady: boolean;
}) {
  const { connectedEnvironmentIds, projects, allProjectSnapshotsReady } = input;
  const importAgentSessions = useAtomCommand(agentSessionImport, {
    reportFailure: false,
  });
  const [syncingDeviceIds, setSyncingDeviceIds] = useState<ReadonlySet<string>>(() => new Set());
  const [syncingAgentKeys, setSyncingAgentKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [syncingProjectKeys, setSyncingProjectKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const syncingDeviceIdsRef = useRef<Set<string>>(new Set());
  const syncingAgentKeysRef = useRef<Set<string>>(new Set());
  const syncingProjectKeysRef = useRef<Set<string>>(new Set());
  const autoSyncedEnvKeysRef = useRef<Set<string>>(new Set());
  const connectedEnvKeysRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const generationRef = useRef(0);

  const connectedEnvIdsKey = connectedEnvironmentIds.map(String).toSorted().join("\0");

  const runBatchImport = async (inputBatch: {
    readonly environmentId: EnvironmentId;
    readonly targetProjects: readonly EnvironmentProject[];
    readonly providerInstanceId?: ProviderInstanceId;
    readonly forceRefreshFirst: boolean;
  }): Promise<SessionSyncSummary> => {
    const envKey = String(inputBatch.environmentId);
    const generation = generationRef.current;
    let importedCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    let hadSuccess = false;
    let hadFailure = false;

    for (const [index, project] of inputBatch.targetProjects.entries()) {
      if (
        !mountedRef.current ||
        generationRef.current !== generation ||
        !connectedEnvKeysRef.current.has(envKey)
      ) {
        break;
      }
      try {
        const result = await importAgentSessions({
          environmentId: inputBatch.environmentId,
          input: {
            projectId: project.id,
            ...(inputBatch.providerInstanceId !== undefined
              ? { providerInstanceId: inputBatch.providerInstanceId }
              : {}),
            ...(inputBatch.forceRefreshFirst && index === 0 ? { forceRefresh: true } : {}),
          },
        });
        if (result._tag === "Success") {
          hadSuccess = true;
          importedCount += result.value.importedCount;
          updatedCount += result.value.updatedCount ?? 0;
          skippedCount += result.value.skippedCount;
        } else {
          hadFailure = true;
        }
      } catch {
        hadFailure = true;
      }
    }

    return {
      status: hadFailure && !hadSuccess ? "failed" : "completed",
      importedCount,
      updatedCount,
      skippedCount,
      projectCount: inputBatch.targetProjects.length,
    };
  };

  const syncDeviceSessions = useStableCallback(
    async (
      environmentId: EnvironmentId,
      options?: { readonly manual?: boolean },
    ): Promise<SessionSyncSummary> => {
      const envKey = String(environmentId);
      if (!mountedRef.current) return emptySummary("busy");
      if (syncingDeviceIdsRef.current.has(envKey)) return emptySummary("busy");
      if (!connectedEnvKeysRef.current.has(envKey)) return emptySummary("unavailable");
      if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
        return emptySummary("unavailable");
      }

      const targetProjects = projects.filter(
        (project) =>
          project.environmentId === environmentId &&
          project.archivedAt === null &&
          !project.isScratch,
      );
      if (targetProjects.length === 0) return emptySummary("completed");

      syncingDeviceIdsRef.current.add(envKey);
      setSyncingDeviceIds(new Set(syncingDeviceIdsRef.current));
      try {
        const summary = await runBatchImport({
          environmentId,
          targetProjects,
          forceRefreshFirst: options?.manual === true,
        });
        syncingDeviceIdsRef.current.delete(envKey);
        if (mountedRef.current) {
          setSyncingDeviceIds(new Set(syncingDeviceIdsRef.current));
        }
        return summary;
      } catch (error) {
        syncingDeviceIdsRef.current.delete(envKey);
        if (mountedRef.current) {
          setSyncingDeviceIds(new Set(syncingDeviceIdsRef.current));
        }
        throw error;
      }
    },
  );

  const syncAgentSessions = useStableCallback(
    async (environmentId: EnvironmentId, agentKey: string): Promise<SessionSyncSummary> => {
      const envKey = String(environmentId);
      if (!mountedRef.current) return emptySummary("busy");
      if (agentKey === UNASSIGNED_AGENT_KEY) return emptySummary("unavailable");
      const key = deviceAgentSyncKey(environmentId, agentKey);
      if (syncingDeviceIdsRef.current.has(envKey) || syncingAgentKeysRef.current.has(key)) {
        return emptySummary("busy");
      }
      if (!connectedEnvKeysRef.current.has(envKey)) return emptySummary("unavailable");
      if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
        return emptySummary("unavailable");
      }

      const targetProjects = projects.filter(
        (project) =>
          project.environmentId === environmentId &&
          project.archivedAt === null &&
          !project.isScratch,
      );
      if (targetProjects.length === 0) return emptySummary("completed");

      syncingAgentKeysRef.current.add(key);
      setSyncingAgentKeys(new Set(syncingAgentKeysRef.current));
      try {
        const summary = await runBatchImport({
          environmentId,
          targetProjects,
          providerInstanceId: ProviderInstanceId.make(agentKey),
          forceRefreshFirst: true,
        });
        syncingAgentKeysRef.current.delete(key);
        if (mountedRef.current) {
          setSyncingAgentKeys(new Set(syncingAgentKeysRef.current));
        }
        return summary;
      } catch (error) {
        syncingAgentKeysRef.current.delete(key);
        if (mountedRef.current) {
          setSyncingAgentKeys(new Set(syncingAgentKeysRef.current));
        }
        throw error;
      }
    },
  );

  const syncProjectSessions = useStableCallback(
    async (
      environmentId: EnvironmentId,
      projectId: ProjectId,
      options?: { readonly providerInstanceId?: ProviderInstanceId },
    ): Promise<SessionSyncSummary> => {
      const envKey = String(environmentId);
      if (!mountedRef.current) return emptySummary("busy");
      const key = deviceProjectSyncKey(environmentId, projectId);
      if (syncingDeviceIdsRef.current.has(envKey) || syncingProjectKeysRef.current.has(key)) {
        return emptySummary("busy");
      }
      if (!connectedEnvKeysRef.current.has(envKey)) return emptySummary("unavailable");
      if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
        return emptySummary("unavailable");
      }

      const targetProject = projects.find(
        (project) =>
          project.environmentId === environmentId &&
          project.id === projectId &&
          project.archivedAt === null &&
          !project.isScratch,
      );
      if (!targetProject) return emptySummary("unavailable");

      syncingProjectKeysRef.current.add(key);
      setSyncingProjectKeys(new Set(syncingProjectKeysRef.current));
      try {
        const summary = await runBatchImport({
          environmentId,
          targetProjects: [targetProject],
          ...(options?.providerInstanceId !== undefined
            ? { providerInstanceId: options.providerInstanceId }
            : {}),
          forceRefreshFirst: true,
        });
        syncingProjectKeysRef.current.delete(key);
        if (mountedRef.current) {
          setSyncingProjectKeys(new Set(syncingProjectKeysRef.current));
        }
        return summary;
      } catch (error) {
        syncingProjectKeysRef.current.delete(key);
        if (mountedRef.current) {
          setSyncingProjectKeys(new Set(syncingProjectKeysRef.current));
        }
        throw error;
      }
    },
  );

  const triggerNewEnvSync = useEffectEvent(() => {
    const activeKeys = connectedEnvKeysRef.current;
    for (const cachedKey of Array.from(autoSyncedEnvKeysRef.current)) {
      if (!activeKeys.has(cachedKey)) {
        autoSyncedEnvKeysRef.current.delete(cachedKey);
      }
    }
    const newlyConnected = connectedEnvironmentIds.filter(
      (envId) => !autoSyncedEnvKeysRef.current.has(String(envId)),
    );
    for (const envId of newlyConnected) {
      autoSyncedEnvKeysRef.current.add(String(envId));
      void syncDeviceSessions(envId);
    }
  });

  const triggerPeriodicEnvSync = useEffectEvent(() => {
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    for (const envId of connectedEnvironmentIds) {
      void syncDeviceSessions(envId);
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs active external agent sessions on connect and every 2 minutes while visible
  useEffect(() => {
    mountedRef.current = true;
    const activeKeys = new Set(connectedEnvIdsKey ? connectedEnvIdsKey.split("\0") : []);
    connectedEnvKeysRef.current = activeKeys;
    const generation = ++generationRef.current;
    if (!allProjectSnapshotsReady || connectedEnvIdsKey.length === 0) {
      for (const key of Array.from(autoSyncedEnvKeysRef.current)) {
        if (!activeKeys.has(key)) {
          autoSyncedEnvKeysRef.current.delete(key);
        }
      }
      return () => {
        mountedRef.current = false;
      };
    }

    let timeoutId: number | null = null;
    const scheduleNext = () => {
      if (!mountedRef.current || generationRef.current !== generation) return;
      timeoutId = window.setTimeout(() => {
        if (!mountedRef.current || generationRef.current !== generation) return;
        triggerPeriodicEnvSync();
        scheduleNext();
      }, PERIODIC_SYNC_INTERVAL_MS);
    };

// @kit !session-sync
    return () => { mountedRef.current = false; };
// @kit session-sync
    const initialTimer = window.setTimeout(() => {
      if (!mountedRef.current || generationRef.current !== generation) return;
      triggerNewEnvSync();
      scheduleNext();
    }, 0);

    return () => {
      mountedRef.current = false;
      window.clearTimeout(initialTimer);
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
// @kit *
  }, [connectedEnvIdsKey, allProjectSnapshotsReady]);

  return {
    syncingDeviceIds,
    syncingAgentKeys,
    syncingProjectKeys,
    syncDeviceSessions,
    syncAgentSessions,
    syncProjectSessions,
  };
}
