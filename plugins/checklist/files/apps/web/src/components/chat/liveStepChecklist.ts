import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/shell";
import type {
  OrchestrationV2PlanArtifact,
  OrchestrationV2PlanStep,
  RunId,
} from "@t3tools/contracts";
import { msg } from "gt-react";

import { m } from "../../i18n/messages";

export type LiveChecklistStepStatus = "pending" | "running" | "completed";

export interface LiveChecklistStep {
  readonly id: string;
  readonly text: string;
  readonly status: LiveChecklistStepStatus;
}

export interface LiveActivityDetailItem {
  readonly id: string;
  readonly label: string;
  readonly status: "running" | "completed" | "failed";
}

export interface LiveStepChecklistSnapshot {
  readonly planKey: string | null;
  readonly steps: ReadonlyArray<LiveChecklistStep>;
  readonly completedCount: number;
  readonly totalCount: number;
  readonly allCompleted: boolean;
  readonly currentActivityLabel: string | null;
  readonly recentActivities: ReadonlyArray<LiveActivityDetailItem>;
  readonly isWorking: boolean;
}

function compactLabel(raw: string, maxLen = 64): string {
  const normalized = raw.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen - 1)}…`;
}

function basenameOfPath(rawPath: string): string {
  const cleaned = rawPath.replace(/\\/g, "/").replace(/\/+$/, "");
  const parts = cleaned.split("/");
  return parts[parts.length - 1] || rawPath;
}

function firstStringFromRecord(
  record: Record<string, unknown> | undefined,
  keys: ReadonlyArray<string>,
): string | null {
  if (!record) return null;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

function formatTurnItemActivityLabel(
  projected: ThreadStructureVisibleTurnItem,
  workspaceRoot?: string,
): string | null {
  const item = projected.item;
  const active = item.status === "running" || item.status === "pending";

  switch (item.type) {
    case "command_execution": {
      const cmd = item.input?.trim() ?? item.title?.trim() ?? "";
      if (!cmd) return active ? m(msg("Running command…")) : m(msg("Ran command"));
      return active
        ? m(msg`Running ${{ command: compactLabel(cmd, 48) }}`)
        : m(msg`Ran ${{ command: compactLabel(cmd, 48) }}`);
    }
    case "file_change": {
      const name = basenameOfPath(item.fileName);
      return active ? m(msg`Editing ${{ file: name }}`) : m(msg`Edited ${{ file: name }}`);
    }
    case "web_search": {
      const query = item.patterns?.[0]?.trim() ?? item.title?.trim() ?? "";
      if (!query) return active ? m(msg("Searching the web…")) : m(msg("Searched the web"));
      return active
        ? m(msg`Searching ${{ query: compactLabel(query, 44) }}`)
        : m(msg`Searched ${{ query: compactLabel(query, 44) }}`);
    }
    case "file_search": {
      const query = item.title?.trim() ?? "";
      return active
        ? query
          ? m(msg`Searching ${{ query: compactLabel(query, 44) }}`)
          : m(msg("Searching files…"))
        : query
          ? m(msg`Searched ${{ query: compactLabel(query, 44) }}`)
          : m(msg("Searched files"));
    }
    case "dynamic_tool": {
      const inputRecord =
        item.input && typeof item.input === "object"
          ? (item.input as Record<string, unknown>)
          : undefined;
      const toolName = (item.toolName ?? item.title ?? "").trim();
      const lower = toolName.toLowerCase();
      const pathVal = firstStringFromRecord(inputRecord, [
        "path",
        "Path",
        "file_path",
        "filePath",
        "target_file",
        "TargetFile",
        "filename",
      ]);
      const queryVal = firstStringFromRecord(inputRecord, ["query", "Query", "pattern", "Pattern"]);

      if (pathVal) {
        const display =
          workspaceRoot && pathVal.startsWith(workspaceRoot)
            ? basenameOfPath(pathVal)
            : basenameOfPath(pathVal);
        if (lower.includes("read") || lower.includes("view") || lower.includes("open")) {
          return active ? m(msg`Reading ${{ file: display }}`) : m(msg`Read ${{ file: display }}`);
        }
        if (lower.includes("edit") || lower.includes("write") || lower.includes("patch")) {
          return active
            ? m(msg`Editing ${{ file: display }}`)
            : m(msg`Edited ${{ file: display }}`);
        }
        return compactLabel(`${toolName || "Tool"} ${display}`, 52);
      }

      if (
        queryVal &&
        (lower.includes("search") || lower.includes("grep") || lower.includes("find"))
      ) {
        return active
          ? m(msg`Searching ${{ query: compactLabel(queryVal, 42) }}`)
          : m(msg`Searched ${{ query: compactLabel(queryVal, 42) }}`);
      }

      if (item.title?.trim()) return compactLabel(item.title, 52);
      if (toolName) return compactLabel(toolName, 52);
      return active ? m(msg("Running tool…")) : m(msg("Ran tool"));
    }
    case "reasoning": {
      return active ? m(msg("Thinking…")) : null;
    }
    default:
      return null;
  }
}

function parseMarkdownChecklistSteps(markdown: string): Array<LiveChecklistStep> {
  const steps: Array<LiveChecklistStep> = [];
  for (const line of markdown.split(/\r?\n/)) {
    const checkbox = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.+)$/);
    if (checkbox) {
      const text = checkbox[2]!.trim();
      if (text.length > 0) {
        steps.push({
          id: `md-step-${steps.length + 1}`,
          text: compactLabel(text, 120),
          status: checkbox[1]!.toLowerCase() === "x" ? "completed" : "pending",
        });
      }
    }
  }
  return steps.slice(0, 12);
}

function normalizeSteps(
  rawSteps: ReadonlyArray<OrchestrationV2PlanStep>,
): Array<LiveChecklistStep> {
  return rawSteps
    .filter((step) => step.text.trim().length > 0)
    .map((step) => ({
      id: step.id,
      text: step.text.trim(),
      status: step.status,
    }));
}

export function deriveLiveStepChecklist({
  plans,
  visibleTurnItems,
  latestRunId,
  isWorking,
  hasPendingNewUserMessage = false,
  providerStartingLabel,
  workspaceRoot,
}: {
  readonly plans: ReadonlyArray<OrchestrationV2PlanArtifact>;
  readonly visibleTurnItems: ReadonlyArray<ThreadStructureVisibleTurnItem>;
  readonly latestRunId: RunId | null;
  readonly isWorking: boolean;
  readonly hasPendingNewUserMessage?: boolean;
  readonly providerStartingLabel?: string | null;
  readonly workspaceRoot?: string;
}): LiveStepChecklistSnapshot | null {
  // The moment the user dispatches a new message, immediately clear the previous
  // run's completed checklist and show fresh live status for the new message.
  if (hasPendingNewUserMessage) {
    return {
      planKey: "pending-turn",
      steps: [],
      completedCount: 0,
      totalCount: 0,
      allCompleted: false,
      currentActivityLabel: providerStartingLabel ?? m(msg("Thinking…")),
      recentActivities: [],
      isWorking: true,
    };
  }

  let planKey: string | null = null;
  let steps: Array<LiveChecklistStep> = [];

  // 1. Prefer the newest todo_list turn item strictly scoped to the latest run
  // (only allow runId === null when the thread has no latestRunId yet).
  for (let i = visibleTurnItems.length - 1; i >= 0; i -= 1) {
    const entry = visibleTurnItems[i]!;
    if (entry.item.type !== "todo_list") continue;
    if (latestRunId !== null && entry.item.runId !== latestRunId) {
      continue;
    }
    const candidate = normalizeSteps(entry.item.steps);
    if (candidate.length > 0) {
      planKey = `${String(entry.item.planId)}:${String(entry.item.runId ?? "thread")}`;
      steps = candidate;
      break;
    }
  }

  // 2. Fallback to plans projection (kind === "todo_list"), strictly scoped to latestRunId
  // so a previous completed run's checklist never lingers on a newer message/run.
  if (steps.length === 0 && plans.length > 0) {
    const todoPlans = plans.filter((plan) => plan.kind === "todo_list");
    const preferred =
      latestRunId !== null
        ? todoPlans.findLast((plan) => plan.runId === latestRunId)
        : (todoPlans.findLast((plan) => plan.status === "active") ??
          todoPlans[todoPlans.length - 1]);
    if (preferred && preferred.kind === "todo_list") {
      const candidate = normalizeSteps(preferred.steps);
      if (candidate.length > 0) {
        planKey = `${String(preferred.id)}:${String(preferred.runId ?? "thread")}`;
        steps = candidate;
      }
    }
  }

  // 3. Optional fallback: if actively working and a proposed_plan for the current run has checkboxes.
  if (steps.length === 0 && isWorking && plans.length > 0) {
    const latestProposed = plans.findLast(
      (plan) =>
        plan.kind === "proposed_plan" && (latestRunId === null || plan.runId === latestRunId),
    );
    if (latestProposed && latestProposed.kind === "proposed_plan") {
      const parsed = parseMarkdownChecklistSteps(latestProposed.markdown);
      if (parsed.length >= 2) {
        planKey = `${String(latestProposed.id)}:md`;
        steps = parsed;
      }
    }
  }

  // Collect fine-grained live activity + recent tool items for the latest run
  const scopedItems =
    latestRunId !== null
      ? visibleTurnItems.filter((entry) => entry.item.runId === latestRunId)
      : visibleTurnItems.slice(-24);

  let currentActivityLabel: string | null = null;
  const recentActivities: Array<LiveActivityDetailItem> = [];

  for (let i = scopedItems.length - 1; i >= 0; i -= 1) {
    const projected = scopedItems[i]!;
    const item = projected.item;
    if (
      item.type === "user_message" ||
      item.type === "assistant_message" ||
      item.type === "todo_list" ||
      item.type === "checkpoint" ||
      item.type === "system_notice"
    ) {
      continue;
    }

    const label = formatTurnItemActivityLabel(projected, workspaceRoot);
    if (!label) continue;

    if (currentActivityLabel === null && (isWorking || item.status === "running")) {
      currentActivityLabel = label;
    }

    if (item.type !== "reasoning" && recentActivities.length < 6) {
      recentActivities.push({
        id: String(item.id),
        label,
        status:
          item.status === "running" || item.status === "pending"
            ? "running"
            : item.status === "failed"
              ? "failed"
              : "completed",
      });
    }
  }

  const completedCount = steps.filter((s) => s.status === "completed").length;
  const totalCount = steps.length;
  const allCompleted = totalCount > 0 && completedCount === totalCount;

  if (isWorking && currentActivityLabel === null) {
    if (providerStartingLabel) {
      currentActivityLabel = providerStartingLabel;
    } else {
      const runningStep = steps.find((s) => s.status === "running");
      currentActivityLabel = runningStep ? compactLabel(runningStep.text, 56) : m(msg("Thinking…"));
    }
  } else if (!isWorking && currentActivityLabel === null && totalCount > 0) {
    currentActivityLabel = allCompleted
      ? m(msg`Completed ${{ done: completedCount }}/${{ total: totalCount }} steps`)
      : m(msg`${{ done: completedCount }}/${{ total: totalCount }} steps completed`);
  }

  if (steps.length === 0 && !isWorking) {
    return null;
  }
  if (steps.length === 0 && currentActivityLabel === null) {
    return null;
  }

  return {
    planKey,
    steps,
    completedCount,
    totalCount,
    allCompleted,
    currentActivityLabel,
    recentActivities,
    isWorking,
  };
}
