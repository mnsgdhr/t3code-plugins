import { describe, expect, it } from "vite-plus/test";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";

import { devlogProjectRefKey, resolveDevlogTarget } from "./projectDevlogTarget";

const WIN_ENV = EnvironmentId.make("env-windows-demo");
const MAC_ENV = EnvironmentId.make("env-macbook-pro");

function makeProject(environmentId: EnvironmentId, id: string, title: string): EnvironmentProject {
  return {
    environmentId,
    id: ProjectId.make(id),
    title,
    workspaceRoot: `/workspace/${title}`,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-11-30T10:00:00.000Z",
    updatedAt: "2026-11-30T10:00:00.000Z",
    pinnedAt: null,
    archivedAt: null,
    isScratch: false,
  } as unknown as EnvironmentProject;
}

function makeThread(
  environmentId: EnvironmentId,
  projectId: string,
  id: string,
): EnvironmentThreadShell {
  return {
    environmentId,
    id: ThreadId.make(id),
    projectId: ProjectId.make(projectId),
    title: "Thread",
    createdAt: "2026-11-30T10:00:00.000Z",
    updatedAt: "2026-11-30T10:00:00.000Z",
    archivedAt: null,
    deletedAt: null,
    settledAt: null,
    latestRun: null,
  } as unknown as EnvironmentThreadShell;
}

describe("resolveDevlogTarget", () => {
  it("routes a remote MacBook project opened on Windows to the MacBook environment", () => {
    const winProject = makeProject(WIN_ENV, "win-proj-1", "win-app");
    const macProject = makeProject(MAC_ENV, "mac-proj-pivot", "Pivot");

    const resolved = resolveDevlogTarget({
      projects: [winProject, macProject],
      allThreads: [],
      primaryEnvironmentId: WIN_ENV,
      searchEnvironmentId: String(MAC_ENV),
      searchProjectId: "mac-proj-pivot",
      overrideRefKey: null,
    });

    expect(resolved.activeProject).toBe(macProject);
    expect(resolved.targetEnvironmentId).toBe(MAC_ENV);
    expect(resolved.projectId).toBe("mac-proj-pivot");
    expect(resolved.refKey).toBe(devlogProjectRefKey(String(MAC_ENV), "mac-proj-pivot"));
  });

  it("finds a remote project across environments even when devlogEnvironmentId is omitted", () => {
    const winProject = makeProject(WIN_ENV, "win-proj-1", "win-app");
    const macProject = makeProject(MAC_ENV, "mac-proj-pivot", "Pivot");

    const resolved = resolveDevlogTarget({
      projects: [winProject, macProject],
      allThreads: [],
      primaryEnvironmentId: WIN_ENV,
      searchEnvironmentId: null,
      searchProjectId: "mac-proj-pivot",
      overrideRefKey: null,
    });

    expect(resolved.activeProject).toBe(macProject);
    expect(resolved.targetEnvironmentId).toBe(MAC_ENV);
    expect(resolved.projectId).toBe("mac-proj-pivot");
  });

  it("preserves explicit remote target without falling back to a local project while remote projects hydrate", () => {
    const winProject = makeProject(WIN_ENV, "win-proj-1", "win-app");

    const resolved = resolveDevlogTarget({
      projects: [winProject],
      allThreads: [],
      primaryEnvironmentId: WIN_ENV,
      searchEnvironmentId: String(MAC_ENV),
      searchProjectId: "mac-proj-pivot",
      overrideRefKey: null,
    });

    expect(resolved.activeProject).toBeNull();
    expect(resolved.targetEnvironmentId).toBe(MAC_ENV);
    expect(resolved.projectId).toBe("mac-proj-pivot");
    expect(resolved.refKey).toBe(devlogProjectRefKey(String(MAC_ENV), "mac-proj-pivot"));
  });

  it("switches environments when dropdown overrideRefKey selects another device's project", () => {
    const winProject = makeProject(WIN_ENV, "shared-id", "Shared");
    const macProject = makeProject(MAC_ENV, "shared-id", "Shared");

    const resolved = resolveDevlogTarget({
      projects: [winProject, macProject],
      allThreads: [makeThread(WIN_ENV, "shared-id", "t-1")],
      primaryEnvironmentId: WIN_ENV,
      searchEnvironmentId: String(WIN_ENV),
      searchProjectId: "shared-id",
      overrideRefKey: devlogProjectRefKey(String(MAC_ENV), "shared-id"),
    });

    expect(resolved.activeProject).toBe(macProject);
    expect(resolved.targetEnvironmentId).toBe(MAC_ENV);
    expect(resolved.projectId).toBe("shared-id");
  });
});
