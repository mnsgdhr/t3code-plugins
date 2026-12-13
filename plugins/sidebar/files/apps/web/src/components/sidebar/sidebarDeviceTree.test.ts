import { describe, expect, it } from "vite-plus/test";
import {
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";

import type { Project, Thread } from "../../types";
import {
  buildSidebarDeviceTree,
  DEFAULT_PROJECT_SETTLED_PREVIEW,
  sidebarDeviceAgentRowId,
  sidebarDeviceProjectHiddenKey,
  sidebarDeviceProjectRowId,
  UNASSIGNED_AGENT_KEY,
  type SidebarDeviceAgentProviderInfo,
  type SidebarDeviceInput,
} from "./sidebarDeviceTree";

const ENV_A = EnvironmentId.make("env-local-a");
const ENV_B = EnvironmentId.make("env-remote-b");

function makeProject(
  overrides: Omit<Partial<Project>, "id"> & {
    id: string;
    environmentId: EnvironmentId;
    title: string;
  },
): Project {
  return {
    workspaceRoot: `/workspace/${overrides.title}`,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-11-27T10:00:00.000Z",
    updatedAt: "2026-11-27T10:00:00.000Z",
    pinnedAt: null,
    archivedAt: null,
    isScratch: false,
    ...overrides,
    id: ProjectId.make(overrides.id),
  } as Project;
}

function makeThread(overrides: {
  id: string;
  environmentId: EnvironmentId;
  projectId: string;
  title: string;
  agentInstanceId?: string;
  useRuntimeInstance?: boolean;
  settledAt?: string | null;
  updatedAt?: string;
}): Thread {
  const instanceId = overrides.agentInstanceId
    ? ProviderInstanceId.make(overrides.agentInstanceId)
    : ProviderInstanceId.make("codex");
  return {
    id: ThreadId.make(overrides.id),
    environmentId: overrides.environmentId,
    projectId: ProjectId.make(overrides.projectId),
    title: overrides.title,
    branch: null,
    worktreePath: null,
    parentLink: null,
    lineage: null,
    pinnedAt: null,
    snoozedAt: null,
    snoozedUntil: null,
    settledOverride: overrides.settledAt ? "settled" : null,
    settledAt: overrides.settledAt ?? null,
    unsettledAt: null,
    archivedAt: null,
    latestRun: null,
    modelSelection: { instanceId, model: "gpt-5" },
    runtime: overrides.useRuntimeInstance === true ? { providerInstanceId: instanceId } : null,
    pullRequests: [],
    issues: [],
    providerInstanceHistory: [],
    createdAt: overrides.updatedAt ?? "2026-11-27T11:00:00.000Z",
    updatedAt: overrides.updatedAt ?? "2026-11-27T11:00:00.000Z",
  } as unknown as Thread;
}

const DEVICES: readonly SidebarDeviceInput[] = [
  {
    environmentId: ENV_B,
    label: "Build-Server",
    machineKind: "server",
    connected: true,
    isPrimary: false,
  },
  {
    environmentId: ENV_A,
    label: "Demo 的MacBook Pro",
    machineKind: "laptop",
    connected: true,
    isPrimary: true,
  },
];

const PROVIDERS_BY_ENV = new Map<string, ReadonlyMap<string, SidebarDeviceAgentProviderInfo>>([
  [
    ENV_A,
    new Map([
      ["codex", { driverKind: ProviderDriverKind.make("codex"), displayName: "Codex" }],
      [
        "antigravity",
        { driverKind: ProviderDriverKind.make("antigravity"), displayName: "Antigravity" },
      ],
    ]),
  ],
  [
    ENV_B,
    new Map([["codex", { driverKind: ProviderDriverKind.make("codex"), displayName: "Codex" }]]),
  ],
]);

describe("buildSidebarDeviceTree (4-level Device -> Agent -> Project -> Thread)", () => {
  it("groups projects by device and agent, splitting multi-agent projects under each agent", () => {
    const projects = [
      makeProject({ id: "proj-srv-b", environmentId: ENV_B, title: "SampleNotes" }),
      makeProject({ id: "proj-srv-a", environmentId: ENV_A, title: "server" }),
      makeProject({ id: "proj-pivot-a", environmentId: ENV_A, title: "pivot" }),
      makeProject({ id: "proj-empty-a", environmentId: ENV_A, title: "Local-Workspace" }),
    ];
    const activeThreads = [
      makeThread({
        id: "t-a-ag",
        environmentId: ENV_A,
        projectId: "proj-pivot-a",
        title: "看盘工具",
        agentInstanceId: "antigravity",
        updatedAt: "2026-11-27T12:10:00.000Z",
      }),
      makeThread({
        id: "t-a-srv-ag",
        environmentId: ENV_A,
        projectId: "proj-srv-a",
        title: "Antigravity 登录误报",
        agentInstanceId: "antigravity",
        updatedAt: "2026-11-27T12:00:00.000Z",
      }),
      makeThread({
        id: "t-a-srv-codex",
        environmentId: ENV_A,
        projectId: "proj-srv-a",
        title: "Codex 调试",
        agentInstanceId: "codex",
        useRuntimeInstance: true,
        updatedAt: "2026-11-27T11:50:00.000Z",
      }),
      makeThread({
        id: "t-b-codex",
        environmentId: ENV_B,
        projectId: "proj-srv-b",
        title: "服务器策略",
        agentInstanceId: "codex",
        updatedAt: "2026-11-27T12:05:00.000Z",
      }),
    ];

    const tree = buildSidebarDeviceTree({
      environments: DEVICES,
      projects,
      activeThreads,
      providerEntriesByEnvironment: PROVIDERS_BY_ENV,
      routeRowThreadKey: null,
      collapsedDevicesById: {},
      isProjectCollapsed: () => false,
    });

    expect(tree.map((d) => d.label)).toEqual(["Demo 的MacBook Pro", "Build-Server"]);

    const macAgents = tree[0]!.agents;
    expect(macAgents.map((a) => a.agentKey)).toEqual([
      "antigravity",
      "codex",
      UNASSIGNED_AGENT_KEY,
    ]);
    expect(macAgents[0]!.label).toBe("Antigravity");
    expect(macAgents[0]!.projects.map((p) => p.displayName)).toEqual(["pivot", "server"]);
    expect(macAgents[0]!.projects[1]!.threads.map((t) => t.title)).toEqual([
      "Antigravity 登录误报",
    ]);

    expect(macAgents[1]!.label).toBe("Codex");
    expect(macAgents[1]!.projects.map((p) => p.displayName)).toEqual(["server"]);
    expect(macAgents[1]!.projects[0]!.threads.map((t) => t.title)).toEqual(["Codex 调试"]);

    expect(macAgents[2]!.isUnassigned).toBe(true);
    expect(macAgents[2]!.projects.map((p) => p.displayName)).toEqual(["Local-Workspace"]);

    expect(tree[1]!.agents.map((a) => a.agentKey)).toEqual(["codex"]);
    expect(tree[1]!.agents[0]!.projects[0]!.threads.map((t) => t.title)).toEqual(["服务器策略"]);
  });

  it("includes settled/imported threads inline with preview cap and expand toggle", () => {
    const projects = [
      makeProject({ id: "proj-demoslate", environmentId: ENV_A, title: "newssite" }),
    ];
    const activeThreads = [
      makeThread({
        id: "t-act-1",
        environmentId: ENV_A,
        projectId: "proj-demoslate",
        title: "当前活跃任务",
        agentInstanceId: "codex",
        updatedAt: "2026-11-30T10:00:00.000Z",
      }),
    ];
    const settledThreads = Array.from({ length: DEFAULT_PROJECT_SETTLED_PREVIEW + 3 }, (_, idx) =>
      makeThread({
        id: `t-imp-${idx}`,
        environmentId: ENV_A,
        projectId: "proj-demoslate",
        title: `导入历史-${idx}`,
        agentInstanceId: "codex",
        settledAt: `2026-11-29T1${idx}:00:00.000Z`,
        updatedAt: `2026-11-29T1${idx}:00:00.000Z`,
      }),
    );

    const collapsedPreview = buildSidebarDeviceTree({
      environments: [DEVICES[1]!],
      projects,
      activeThreads,
      settledThreads,
      routeRowThreadKey: null,
      collapsedDevicesById: {},
      isProjectCollapsed: () => false,
    });

    const node = collapsedPreview[0]!.agents[0]!.projects[0]!;
    expect(node.activeThreads.map((t) => t.id)).toEqual(["t-act-1"]);
    expect(node.settledThreads).toHaveLength(DEFAULT_PROJECT_SETTLED_PREVIEW);
    expect(node.hiddenSettledCount).toBe(3);
    expect(node.canShowLessSettled).toBe(false);
    expect(node.totalThreadCount).toBe(DEFAULT_PROJECT_SETTLED_PREVIEW + 4);

    const projectRowKey = sidebarDeviceProjectRowId(ENV_A, "codex", "proj-demoslate");
    const expandedAll = buildSidebarDeviceTree({
      environments: [DEVICES[1]!],
      projects,
      activeThreads,
      settledThreads,
      routeRowThreadKey: null,
      collapsedDevicesById: {},
      showAllSettledProjectKeys: new Set([projectRowKey]),
      isProjectCollapsed: () => false,
    });

    const expandedNode = expandedAll[0]!.agents[0]!.projects[0]!;
    expect(expandedNode.settledThreads).toHaveLength(DEFAULT_PROJECT_SETTLED_PREVIEW + 3);
    expect(expandedNode.hiddenSettledCount).toBe(0);
    expect(expandedNode.canShowLessSettled).toBe(true);
  });

  it("hides children cleanly when a device, agent, or project is collapsed even if it contains the route thread", () => {
    const projects = [
      makeProject({ id: "proj-a1", environmentId: ENV_A, title: "pivot" }),
      makeProject({ id: "proj-a2", environmentId: ENV_A, title: "newssite" }),
    ];
    const activeThreads = [
      makeThread({
        id: "t-hidden-active",
        environmentId: ENV_A,
        projectId: "proj-a1",
        title: "隐藏活跃",
        agentInstanceId: "antigravity",
      }),
    ];
    const settledThreads = [
      makeThread({
        id: "t-open-settled",
        environmentId: ENV_A,
        projectId: "proj-a2",
        title: "当前打开历史会话",
        agentInstanceId: "codex",
        settledAt: "2026-11-29T10:00:00.000Z",
      }),
    ];

    const routeRowThreadKey = `${ENV_A}:t-open-settled`;
    const collapsedDeviceTree = buildSidebarDeviceTree({
      environments: [DEVICES[1]!],
      projects,
      activeThreads,
      settledThreads,
      routeRowThreadKey,
      collapsedDevicesById: { [ENV_A]: true },
      isProjectCollapsed: () => true,
    });

    expect(collapsedDeviceTree[0]!.collapsed).toBe(true);
    expect(collapsedDeviceTree[0]!.hasProjects).toBe(true);
    expect(collapsedDeviceTree[0]!.hiddenThreads.map((t) => t.title)).toEqual(["隐藏活跃"]);
    expect(collapsedDeviceTree[0]!.agents).toEqual([]);

    const codexAgentRowKey = sidebarDeviceAgentRowId(ENV_A, "codex");
    const collapsedAgentTree = buildSidebarDeviceTree({
      environments: [DEVICES[1]!],
      projects,
      activeThreads,
      settledThreads,
      routeRowThreadKey,
      collapsedDevicesById: {},
      collapsedAgentsByKey: { [codexAgentRowKey]: true },
      isProjectCollapsed: () => true,
    });

    const codexAgent = collapsedAgentTree[0]!.agents.find((a) => a.agentKey === "codex")!;
    expect(codexAgent.collapsed).toBe(true);
    expect(codexAgent.projects).toEqual([]);

    const collapsedProjectTree = buildSidebarDeviceTree({
      environments: [DEVICES[1]!],
      projects,
      activeThreads,
      settledThreads,
      routeRowThreadKey,
      collapsedDevicesById: {},
      isProjectCollapsed: () => true,
    });

    const codexProject = collapsedProjectTree[0]!.agents.find((a) => a.agentKey === "codex")!
      .projects[0]!;
    expect(codexProject.collapsed).toBe(true);
    expect(codexProject.threads).toEqual([]);
  });

  it("partitions hidden devices, agents, and projects between normal and hidden views", () => {
    const projects = [
      makeProject({ id: "proj-a1", environmentId: ENV_A, title: "pivot" }),
      makeProject({ id: "proj-a2", environmentId: ENV_A, title: "newssite" }),
      makeProject({ id: "proj-b1", environmentId: ENV_B, title: "SampleNotes" }),
    ];
    const activeThreads = [
      makeThread({
        id: "t-a1",
        environmentId: ENV_A,
        projectId: "proj-a1",
        title: "Pivot task",
        agentInstanceId: "antigravity",
      }),
      makeThread({
        id: "t-a2",
        environmentId: ENV_A,
        projectId: "proj-a2",
        title: "Newssite task",
        agentInstanceId: "codex",
      }),
      makeThread({
        id: "t-b1",
        environmentId: ENV_B,
        projectId: "proj-b1",
        title: "Server task",
        agentInstanceId: "codex",
      }),
    ];

    const hiddenState = {
      devicesById: { [ENV_B]: true },
      agentsByKey: { [sidebarDeviceAgentRowId(ENV_A, "codex")]: true },
      projectsByKey: { [sidebarDeviceProjectHiddenKey(ENV_A, "proj-a1")]: true },
    };

    const normalTree = buildSidebarDeviceTree({
      environments: DEVICES,
      projects,
      activeThreads,
      providerEntriesByEnvironment: PROVIDERS_BY_ENV,
      routeRowThreadKey: null,
      collapsedDevicesById: {},
      isProjectCollapsed: () => false,
      hiddenState,
      visibilityMode: "normal",
    });

    // ENV_B is hidden; ENV_A is primary & connected so its header stays but all agents/projects are hidden.
    expect(normalTree.map((d) => d.environmentId)).toEqual([ENV_A]);
    expect(normalTree[0]!.agents).toEqual([]);
    expect(normalTree[0]!.totalThreadCount).toBe(0);

    const hiddenTree = buildSidebarDeviceTree({
      environments: DEVICES,
      projects,
      activeThreads,
      providerEntriesByEnvironment: PROVIDERS_BY_ENV,
      routeRowThreadKey: null,
      collapsedDevicesById: {},
      isProjectCollapsed: () => false,
      hiddenState,
      visibilityMode: "hidden",
    });

    expect(hiddenTree.map((d) => d.environmentId)).toEqual([ENV_A, ENV_B]);
    expect(hiddenTree[0]!.agents.map((a) => a.agentKey)).toEqual(["antigravity", "codex"]);
    expect(hiddenTree[0]!.agents[0]!.projects.map((p) => p.displayName)).toEqual(["pivot"]);
    expect(hiddenTree[0]!.agents[1]!.projects.map((p) => p.displayName)).toEqual(["newssite"]);
    expect(hiddenTree[1]!.agents.map((a) => a.agentKey)).toEqual(["codex"]);
    expect(hiddenTree[1]!.agents[0]!.projects.map((p) => p.displayName)).toEqual(["SampleNotes"]);
  });
});
