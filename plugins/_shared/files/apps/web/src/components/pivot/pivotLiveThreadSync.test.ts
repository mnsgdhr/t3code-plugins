import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { describe, expect, it } from "vite-plus/test";

import { selectDefaultWarRoomProject, summarizeLiveThreadsByProject } from "./pivotLiveThreadSync";

const NOW = "2026-11-27T01:53:02.000Z";
const EARLIER = "2026-11-26T10:00:00.000Z";

function makeProject(id: string, title: string): EnvironmentProject {
  return {
    id: id as EnvironmentProject["id"],
    environmentId: "env-local" as EnvironmentProject["environmentId"],
    title,
    cwd: `/tmp/${title}`,
    workspaceRoot: `/tmp/${title}`,
    defaultModelSelection: null,
    scripts: [],
    createdAt: EARLIER as unknown as EnvironmentProject["createdAt"],
    updatedAt: EARLIER as unknown as EnvironmentProject["updatedAt"],
  } as unknown as EnvironmentProject;
}

function makeThread(overrides: {
  id: string;
  projectId: string;
  title: string;
  runtimeStatus?: "idle" | "running" | "waiting" | "completed" | "failed" | "queued";
  latestRunId?: string | null;
  latestVisibleText?: string | null;
  hasPendingApprovals?: boolean;
  updatedAt?: string;
}): EnvironmentThreadShell {
  const runtimeStatus = overrides.runtimeStatus ?? "completed";
  const latestRunId = overrides.latestRunId === undefined ? "run-1" : overrides.latestRunId;
  const updatedAt = overrides.updatedAt ?? NOW;

  return {
    environmentId: "env-local",
    id: overrides.id,
    projectId: overrides.projectId,
    title: overrides.title,
    providerInstanceId: "codex",
    modelSelection: {
      providerInstanceId: "codex",
      model: "gpt-6.2-sol",
      options: [{ id: "reasoningEffort", value: "high" }],
    },
    branch: "main",
    worktreePath: null,
    createdAt: EARLIER,
    updatedAt,
    archivedAt: null,
    deletedAt: null,
    latestTurn: null,
    latestRun: latestRunId
      ? {
          id: latestRunId,
          status: runtimeStatus === "running" ? "running" : "completed",
          completedAt: runtimeStatus === "running" ? null : updatedAt,
        }
      : null,
    runtime: {
      status: runtimeStatus,
      activeRunId: runtimeStatus === "running" ? "run-active" : null,
      lastError: null,
      updatedAt,
    },
    hasPendingApprovals: overrides.hasPendingApprovals ?? false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    itemCount: overrides.latestVisibleText ? 2 : 0,
    visibleItemCount: overrides.latestVisibleText ? 2 : 0,
    latestUserMessageAt: updatedAt,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
    },
    delegatedFrom: null,
    source: {
      status: runtimeStatus,
      activityRunStatus: runtimeStatus,
      pendingRuntimeRequest: null,
      lastError: null,
      latestVisibleMessage: overrides.latestVisibleText
        ? { text: overrides.latestVisibleText, createdAt: updatedAt }
        : null,
    },
  } as unknown as EnvironmentThreadShell;
}

describe("pivotLiveThreadSync", () => {
  it("selects the project with active or substantive live threads over an empty first project", () => {
    const serverProject = makeProject("proj-server", "server");
    const pivotProject = makeProject("proj-pivot", "pivot");

    const emptyThread = makeThread({
      id: "t-empty",
      projectId: "proj-server",
      title: "New thread",
      latestRunId: null,
    });
    const activeThread = makeThread({
      id: "t-live",
      projectId: "proj-pivot",
      title: "规划本地 TradingView 看盘工具",
      runtimeStatus: "running",
      latestVisibleText: "正在分析 K 线组件架构",
    });

    const chosen = selectDefaultWarRoomProject(
      [serverProject, pivotProject],
      [emptyThread, activeThread],
    );
    expect(chosen?.id).toBe("proj-pivot");
  });

  it("summarizes live total, running, and waiting thread counts per project", () => {
    const runningThread = makeThread({
      id: "t-run",
      projectId: "proj-pivot",
      title: "Active thread",
      runtimeStatus: "running",
    });
    const waitingThread = makeThread({
      id: "t-wait",
      projectId: "proj-pivot",
      title: "Approval thread",
      runtimeStatus: "waiting",
      hasPendingApprovals: true,
    });
    const stats = summarizeLiveThreadsByProject([runningThread, waitingThread]).get("proj-pivot");
    expect(stats?.total).toBe(2);
    expect(stats?.running).toBe(1);
    expect(stats?.waiting).toBe(1);
  });
});
