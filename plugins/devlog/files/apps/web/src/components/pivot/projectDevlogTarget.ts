import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId } from "@t3tools/contracts";

import { selectDefaultWarRoomProject } from "./pivotLiveThreadSync";

export function devlogProjectRefKey(environmentId: string, projectId: string): string {
  return `${environmentId}:${projectId}`;
}

export interface ResolvedDevlogTarget {
  readonly activeProject: EnvironmentProject | null;
  readonly targetEnvironmentId: EnvironmentId | null;
  readonly projectId: string | null;
  readonly refKey: string | null;
}

/**
 * Resolves which `(environmentId, projectId)` the Project Devlog view should query and mutate.
 * Always prefers the project's actual owning environment so remote projects opened from another
 * connected device load and sync against the machine where the workspace and devlog live.
 */
export function resolveDevlogTarget(input: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly allThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly searchEnvironmentId: string | null;
  readonly searchProjectId: string | null;
  readonly overrideRefKey: string | null;
}): ResolvedDevlogTarget {
  const {
    projects,
    allThreads,
    primaryEnvironmentId,
    searchEnvironmentId,
    searchProjectId,
    overrideRefKey,
  } = input;

  if (overrideRefKey) {
    const matched =
      projects.find(
        (project) =>
          devlogProjectRefKey(String(project.environmentId), String(project.id)) === overrideRefKey,
      ) ?? null;
    if (matched) {
      return {
        activeProject: matched,
        targetEnvironmentId: matched.environmentId,
        projectId: String(matched.id),
        refKey: devlogProjectRefKey(String(matched.environmentId), String(matched.id)),
      };
    }
    const separatorIndex = overrideRefKey.indexOf(":");
    if (separatorIndex > 0) {
      const envPart = overrideRefKey.slice(0, separatorIndex);
      const projPart = overrideRefKey.slice(separatorIndex + 1);
      if (envPart && projPart) {
        return {
          activeProject: null,
          targetEnvironmentId: EnvironmentId.make(envPart),
          projectId: projPart,
          refKey: overrideRefKey,
        };
      }
    }
  }

  if (searchProjectId) {
    if (searchEnvironmentId) {
      const exactMatch =
        projects.find(
          (project) =>
            String(project.environmentId) === searchEnvironmentId &&
            String(project.id) === searchProjectId,
        ) ?? null;
      return {
        activeProject: exactMatch,
        targetEnvironmentId: EnvironmentId.make(searchEnvironmentId),
        projectId: searchProjectId,
        refKey: devlogProjectRefKey(searchEnvironmentId, searchProjectId),
      };
    }

    const matchingProjects = projects.filter((project) => String(project.id) === searchProjectId);
    if (matchingProjects.length > 0) {
      const preferred =
        (primaryEnvironmentId
          ? matchingProjects.find((project) => project.environmentId === primaryEnvironmentId)
          : undefined) ?? matchingProjects[0]!;
      return {
        activeProject: preferred,
        targetEnvironmentId: preferred.environmentId,
        projectId: String(preferred.id),
        refKey: devlogProjectRefKey(String(preferred.environmentId), String(preferred.id)),
      };
    }
  }

  const primaryProjects = primaryEnvironmentId
    ? projects.filter((project) => project.environmentId === primaryEnvironmentId)
    : projects;
  const primaryThreads = primaryEnvironmentId
    ? allThreads.filter((thread) => thread.environmentId === primaryEnvironmentId)
    : allThreads;

  const fallback =
    selectDefaultWarRoomProject(primaryProjects, primaryThreads) ??
    selectDefaultWarRoomProject(projects, allThreads) ??
    projects[0] ??
    null;

  if (!fallback) {
    return {
      activeProject: null,
      targetEnvironmentId: primaryEnvironmentId,
      projectId: null,
      refKey: null,
    };
  }

  return {
    activeProject: fallback,
    targetEnvironmentId: fallback.environmentId,
    projectId: String(fallback.id),
    refKey: devlogProjectRefKey(String(fallback.environmentId), String(fallback.id)),
  };
}
