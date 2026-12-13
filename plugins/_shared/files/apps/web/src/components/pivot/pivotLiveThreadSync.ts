import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";

export interface LiveProjectThreadStats {
  readonly total: number;
  readonly running: number;
  readonly waiting: number;
  readonly latestUpdatedAtMs: number;
}

function parseIsoMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function isThreadWaitingForUser(thread: EnvironmentThreadShell): boolean {
  return (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.hasActionableProposedPlan ||
    thread.source.pendingRuntimeRequest !== null ||
    thread.runtime?.status === "waiting" ||
    thread.source.status === "waiting"
  );
}

function isThreadActivelyRunning(thread: EnvironmentThreadShell): boolean {
  if (isThreadWaitingForUser(thread)) return false;
  const runtimeStatus =
    thread.runtime?.status ?? thread.source.activityRunStatus ?? thread.source.status;
  if (
    runtimeStatus === "preparing" ||
    runtimeStatus === "starting" ||
    runtimeStatus === "running"
  ) {
    return true;
  }
  return thread.runtime?.activeRunId !== null && thread.runtime?.activeRunId !== undefined;
}

function isThreadQueued(thread: EnvironmentThreadShell): boolean {
  const runtimeStatus = thread.runtime?.status ?? thread.source.status;
  return runtimeStatus === "queued";
}

function isSubstantiveLiveThread(thread: EnvironmentThreadShell): boolean {
  if (thread.archivedAt !== null || thread.deletedAt !== null) return false;
  if (isThreadActivelyRunning(thread) || isThreadWaitingForUser(thread) || isThreadQueued(thread)) {
    return true;
  }
  if (thread.latestRun !== null || thread.runtime !== null) return true;
  if (thread.itemCount > 0 || thread.visibleItemCount > 0) return true;
  if (thread.source.latestVisibleMessage !== null) return true;
  if (thread.latestUserMessageAt !== null) return true;
  return false;
}

export function summarizeLiveThreadsByProject(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyMap<string, LiveProjectThreadStats> {
  const stats = new Map<
    string,
    { total: number; running: number; waiting: number; latestUpdatedAtMs: number }
  >();

  for (const thread of threads) {
    if (!isSubstantiveLiveThread(thread)) continue;
    const key = String(thread.projectId);
    const prev = stats.get(key) ?? {
      total: 0,
      running: 0,
      waiting: 0,
      latestUpdatedAtMs: 0,
    };
    prev.total += 1;
    if (isThreadActivelyRunning(thread) || isThreadQueued(thread)) {
      prev.running += 1;
    } else if (isThreadWaitingForUser(thread)) {
      prev.waiting += 1;
    }
    const updatedMs = parseIsoMs(thread.updatedAt);
    if (updatedMs > prev.latestUpdatedAtMs) {
      prev.latestUpdatedAtMs = updatedMs;
    }
    stats.set(key, prev);
  }

  return stats;
}

export function selectDefaultWarRoomProject(
  projects: ReadonlyArray<EnvironmentProject>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): EnvironmentProject | null {
  if (projects.length === 0) return null;
  const statsByProject = summarizeLiveThreadsByProject(threads);

  let best: EnvironmentProject | null = null;
  let bestScore = -1;
  let bestUpdatedMs = -1;

  for (const project of projects) {
    const stat = statsByProject.get(String(project.id));
    const score =
      stat && stat.running > 0 ? 3 : stat && stat.waiting > 0 ? 2 : stat && stat.total > 0 ? 1 : 0;
    const updatedMs = stat?.latestUpdatedAtMs ?? 0;

    if (score > bestScore || (score === bestScore && updatedMs > bestUpdatedMs)) {
      best = project;
      bestScore = score;
      bestUpdatedMs = updatedMs;
    }
  }

  return best ?? projects[0] ?? null;
}
