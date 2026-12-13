import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/shell";
import type {
  OrchestrationV2PlanArtifact,
  OrchestrationV2ProviderGoal,
  RunId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { deriveLiveStepChecklist } from "./liveStepChecklist";
import { shouldShowGoalBanner } from "./ThreadActivityBanners";

const RUN_1 = "run-1" as RunId;
const RUN_2 = "run-2" as RunId;

function makeTodoPlan(
  steps: ReadonlyArray<{ id: string; text: string; status: "pending" | "running" | "completed" }>,
): OrchestrationV2PlanArtifact {
  return {
    id: "plan-1",
    threadId: "thread-1",
    runId: RUN_1,
    nodeId: "node-1",
    kind: "todo_list",
    status: "active",
    steps,
  } as unknown as OrchestrationV2PlanArtifact;
}

function makeDynamicToolItem(
  id: string,
  toolName: string,
  input: Record<string, unknown>,
  status: "running" | "completed" = "running",
): ThreadStructureVisibleTurnItem {
  return {
    item: {
      id,
      threadId: "thread-1",
      runId: RUN_1,
      nodeId: "node-1",
      type: "dynamic_tool",
      toolName,
      input,
      status,
    },
  } as unknown as ThreadStructureVisibleTurnItem;
}

describe("liveStepChecklist", () => {
  it("extracts Antigravity-style checklist steps and fine-grained live activity label", () => {
    const snapshot = deriveLiveStepChecklist({
      plans: [
        makeTodoPlan([
          { id: "s1", text: "Inspect contracts and server wiring", status: "completed" },
          { id: "s2", text: "Build ProjectDevlogStore and service", status: "running" },
          { id: "s3", text: "Verify live in browser", status: "pending" },
        ]),
      ],
      visibleTurnItems: [
        makeDynamicToolItem(
          "tool-1",
          "read_file",
          { Path: "/tmp/Pivot-T3/apps/server/src/persistence/Migrations/120_PivotRouterEval.ts" },
          "running",
        ),
      ],
      latestRunId: RUN_1,
      isWorking: true,
    });

    expect(snapshot).not.toBeNull();
    expect(snapshot!.steps).toHaveLength(3);
    expect(snapshot!.completedCount).toBe(1);
    expect(snapshot!.totalCount).toBe(3);
    expect(snapshot!.allCompleted).toBe(false);
    expect(snapshot!.currentActivityLabel).toBe("Reading 120_PivotRouterEval.ts");
    expect(snapshot!.recentActivities).toHaveLength(1);
  });

  it("shows a live activity strip while working even before a todo_list checklist is emitted", () => {
    const snapshot = deriveLiveStepChecklist({
      plans: [],
      visibleTurnItems: [
        {
          item: {
            id: "cmd-1",
            threadId: "thread-1",
            runId: RUN_1,
            nodeId: "node-1",
            type: "command_execution",
            input: "vp test run src/pivot/ProjectDevlogService.test.ts",
            status: "running",
          },
        } as unknown as ThreadStructureVisibleTurnItem,
      ],
      latestRunId: RUN_1,
      isWorking: true,
    });

    expect(snapshot).not.toBeNull();
    expect(snapshot!.steps).toHaveLength(0);
    expect(snapshot!.currentActivityLabel).toContain("Running vp test run");
  });

  it("returns null when idle and no checklist exists", () => {
    const snapshot = deriveLiveStepChecklist({
      plans: [],
      visibleTurnItems: [],
      latestRunId: null,
      isWorking: false,
    });
    expect(snapshot).toBeNull();
  });

  it("drops a previous run's completed checklist once a newer run starts", () => {
    const completedRun1Plan = makeTodoPlan([
      { id: "s1", text: "Step 1", status: "completed" },
      { id: "s2", text: "Step 2", status: "completed" },
    ]);

    // Still on RUN_1 right after it finished: keep showing RUN_1's completed checklist.
    const idleOnRun1 = deriveLiveStepChecklist({
      plans: [completedRun1Plan],
      visibleTurnItems: [],
      latestRunId: RUN_1,
      isWorking: false,
    });
    expect(idleOnRun1?.steps).toHaveLength(2);
    expect(idleOnRun1?.allCompleted).toBe(true);

    // Once RUN_2 starts without its own todo_list yet, never resurrect RUN_1's steps.
    const workingOnRun2 = deriveLiveStepChecklist({
      plans: [completedRun1Plan],
      visibleTurnItems: [],
      latestRunId: RUN_2,
      isWorking: true,
    });
    expect(workingOnRun2?.steps).toHaveLength(0);
    expect(workingOnRun2?.currentActivityLabel).toBe("Thinking…");

    // Once RUN_2 finishes without emitting a todo_list, return null cleanly.
    const idleOnRun2 = deriveLiveStepChecklist({
      plans: [completedRun1Plan],
      visibleTurnItems: [],
      latestRunId: RUN_2,
      isWorking: false,
    });
    expect(idleOnRun2).toBeNull();
  });

  it("clears previous run steps immediately on optimistic send before the new run commits", () => {
    const completedRun1Plan = makeTodoPlan([
      { id: "s1", text: "Old completed step", status: "completed" },
    ]);

    const snapshot = deriveLiveStepChecklist({
      plans: [completedRun1Plan],
      visibleTurnItems: [],
      latestRunId: RUN_1,
      isWorking: false,
      hasPendingNewUserMessage: true,
    });
    expect(snapshot).not.toBeNull();
    expect(snapshot!.steps).toHaveLength(0);
    expect(snapshot!.isWorking).toBe(true);
    expect(snapshot!.currentActivityLabel).toBe("Thinking…");
  });
});

describe("shouldShowGoalBanner", () => {
  const completedGoal = {
    objective: "Implement local TradingView charting workspace",
    status: "complete",
    tokensUsed: 159_000,
    timeUsedSeconds: 1308,
  } as unknown as OrchestrationV2ProviderGoal;

  const activeGoal = {
    objective: "Implement local TradingView charting workspace",
    status: "active",
  } as unknown as OrchestrationV2ProviderGoal;

  it("shows a completed goal right after the goal run finishes, then hides it on a new message", () => {
    const goalRunMessages = [
      {
        role: "user" as const,
        createdBy: "user" as const,
        runId: RUN_1,
        text: "/goal Implement local TradingView charting workspace",
      },
    ];

    // Right after RUN_1 finishes: show completed goal banner.
    expect(
      shouldShowGoalBanner({
        goal: completedGoal,
        isWorking: false,
        hasPendingOptimisticTurn: false,
        messages: goalRunMessages,
        latestRunId: RUN_1,
      }),
    ).toBe(true);

    // Immediately when user sends a new message (optimistic): hide.
    expect(
      shouldShowGoalBanner({
        goal: completedGoal,
        isWorking: false,
        hasPendingOptimisticTurn: true,
        messages: goalRunMessages,
        latestRunId: RUN_1,
      }),
    ).toBe(false);

    // While new turn is working: hide.
    expect(
      shouldShowGoalBanner({
        goal: completedGoal,
        isWorking: true,
        hasPendingOptimisticTurn: false,
        messages: goalRunMessages,
        latestRunId: RUN_2,
      }),
    ).toBe(false);

    // After subsequent normal message completes: stay hidden.
    expect(
      shouldShowGoalBanner({
        goal: completedGoal,
        isWorking: false,
        hasPendingOptimisticTurn: false,
        messages: [
          ...goalRunMessages,
          {
            role: "user" as const,
            createdBy: "user" as const,
            runId: RUN_2,
            text: "Now wire real market data feeds",
          },
        ],
        latestRunId: RUN_2,
      }),
    ).toBe(false);
  });

  it("always keeps active goals visible and hides completed goals after /goal clear", () => {
    expect(
      shouldShowGoalBanner({
        goal: activeGoal,
        isWorking: true,
        hasPendingOptimisticTurn: false,
        messages: [],
        latestRunId: RUN_1,
      }),
    ).toBe(true);

    expect(
      shouldShowGoalBanner({
        goal: completedGoal,
        isWorking: false,
        hasPendingOptimisticTurn: false,
        messages: [
          {
            role: "user" as const,
            createdBy: "user" as const,
            runId: RUN_1,
            text: "/goal Implement local TradingView charting workspace",
          },
          {
            role: "user" as const,
            createdBy: "user" as const,
            runId: RUN_2,
            text: "/goal clear",
          },
        ],
        latestRunId: RUN_2,
      }),
    ).toBe(false);
  });
});
