import {
  PivotArtifactCleanupError,
  type PivotCleanupApplyActionsInput,
  type PivotCleanupApplyActionsResult,
  type PivotCleanupAskProjectAgentInput,
  type PivotCleanupAskProjectAgentResult,
  type PivotCleanupBenchmarkInput,
  type PivotCleanupBenchmarkResult,
  type PivotCleanupConfig,
  type PivotCleanupDashboard,
  type PivotCleanupListArtifactsInput,
  type PivotCleanupListCachesInput,
  type PivotCleanupQuarantineIdsInput,
  type PivotCleanupQuarantineMutationResult,
  type PivotCleanupRunSummary,
  type PivotCleanupRunTier1Input,
  type PivotCleanupScanInput,
  type PivotCleanupUpdateConfigInput,
  type PivotQuarantineEntry,
  type PivotRebuildableCacheItem,
  type PivotTrackedArtifact,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { forkParked } from "../serverActivation.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as PivotArtifactLedgerStore from "./PivotArtifactLedgerStore.ts";
import * as PivotArtifactSafetyGuard from "./PivotArtifactSafetyGuard.ts";
import * as PivotArtifactTriageService from "./PivotArtifactTriageService.ts";
import * as PivotCacheScanner from "./PivotCacheScanner.ts";
import type { CacheScanProjectInput } from "./PivotCacheScanner.ts";
import * as PivotExternalSessionScanner from "./PivotExternalSessionScanner.ts";
import { measureScreenshotsDir, pruneOldScreenshots } from "./pivotScreenshots.ts";
import * as PivotSessionScratch from "./PivotSessionScratch.ts";

const DAY_MS = 86_400_000;
const MAX_CANDIDATE_FILES_PER_PROJECT = 80;
const IGNORED_SCAN_DIRS = new Set([
  ".git",
  "node_modules",
  ".venv",
  "venv",
  "dist",
  "build",
  ".next",
  ".nuxt",
  "target",
  ".turbo",
  ".cache",
  "__pycache__",
  ".pytest_cache",
]);

function isCandidateWorkspaceArtifact(name: string, sizeBytes: number): boolean {
  if (sizeBytes >= 2 * 1024 * 1024) return true;
  return /(?:^|[._-])(?:tmp|temp|debug|scratch|dump|trace|repro|bench|snapshot|test_output)(?:[._-]|$)|\.(?:tmp|bak|orig|part|log|ndjson|rdb|sqlite-wal|dump|csv|png|mp4|zip|tar|dmg)$/i.test(
    name,
  );
}

export class PivotArtifactCleanupService extends Context.Service<
  PivotArtifactCleanupService,
  {
    readonly getDashboard: Effect.Effect<PivotCleanupDashboard, PivotArtifactCleanupError>;
    readonly getConfig: Effect.Effect<PivotCleanupConfig, PivotArtifactCleanupError>;
    readonly updateConfig: (
      patch: PivotCleanupUpdateConfigInput,
    ) => Effect.Effect<PivotCleanupConfig, PivotArtifactCleanupError>;
    readonly listArtifacts: (
      input?: PivotCleanupListArtifactsInput,
    ) => Effect.Effect<ReadonlyArray<PivotTrackedArtifact>, PivotArtifactCleanupError>;
    readonly listCaches: (
      input?: PivotCleanupListCachesInput,
    ) => Effect.Effect<ReadonlyArray<PivotRebuildableCacheItem>, PivotArtifactCleanupError>;
    readonly scanNow: (
      input?: PivotCleanupScanInput,
    ) => Effect.Effect<PivotCleanupRunSummary, PivotArtifactCleanupError>;
    readonly applyActions: (
      input: PivotCleanupApplyActionsInput,
    ) => Effect.Effect<PivotCleanupApplyActionsResult, PivotArtifactCleanupError>;
    readonly runTier1: (
      input?: PivotCleanupRunTier1Input,
    ) => Effect.Effect<PivotCleanupRunSummary, PivotArtifactCleanupError>;
    readonly listQuarantine: Effect.Effect<
      ReadonlyArray<PivotQuarantineEntry>,
      PivotArtifactCleanupError
    >;
    readonly restoreQuarantine: (
      input: PivotCleanupQuarantineIdsInput,
    ) => Effect.Effect<PivotCleanupQuarantineMutationResult, PivotArtifactCleanupError>;
    readonly purgeQuarantine: (
      input: PivotCleanupQuarantineIdsInput,
    ) => Effect.Effect<PivotCleanupQuarantineMutationResult, PivotArtifactCleanupError>;
    readonly benchmarkModels: (
      input?: PivotCleanupBenchmarkInput,
    ) => Effect.Effect<PivotCleanupBenchmarkResult, PivotArtifactCleanupError>;
    readonly askProjectAgent: (
      input: PivotCleanupAskProjectAgentInput,
    ) => Effect.Effect<PivotCleanupAskProjectAgentResult, PivotArtifactCleanupError>;
    readonly recordLiveRunArtifacts: (input: {
      readonly threadId: string;
      readonly runId: string;
    }) => Effect.Effect<void>;
    readonly onMilestoneCompleted: (input: {
      readonly projectId: string;
      readonly iterationId?: string | undefined;
    }) => Effect.Effect<void>;
  }
>()("t3/pivot/PivotArtifactCleanupService") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const random = yield* SecureRandom.SecureRandom;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const isWindows = yield* HostProcess.isWindows;
  const store = yield* PivotArtifactLedgerStore.PivotArtifactLedgerStore;
  const externalScanner = yield* PivotExternalSessionScanner.PivotExternalSessionScanner;
  const cacheScanner = yield* PivotCacheScanner.PivotCacheScanner;
  const safetyGuard = yield* PivotArtifactSafetyGuard.PivotArtifactSafetyGuard;
  const triageService = yield* PivotArtifactTriageService.PivotArtifactTriageService;
  const scratch = yield* PivotSessionScratch.PivotSessionScratch;
  const maybeProjectStore = yield* Effect.serviceOption(ProjectStore.ProjectStoreV2);
  const maybeProjectionStore = yield* Effect.serviceOption(ProjectionStore.ProjectionStoreV2);
  const maybeGit = yield* Effect.serviceOption(GitVcsDriver.GitVcsDriver);

  const quarantineRoot = path.join(config.stateDir, "pivot-quarantine");
  const pivotScreenshotsDir = path.join(config.stateDir, "pivot-screenshots");
  const operationSemaphore = yield* Semaphore.make(1);
  const cachedCachesRef = yield* Ref.make<ReadonlyArray<PivotRebuildableCacheItem>>([]);

  const pathKey = (target: string) => {
    const resolved = path.resolve(target);
    return isWindows ? resolved.toLowerCase() : resolved;
  };

  const isInside = (root: string, target: string) => {
    const rel = path.relative(pathKey(root), pathKey(target));
    return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
  };

  const resolveProjectCatalog = Effect.fnUntraced(function* () {
    const projects: Array<CacheScanProjectInput> = [];
    const seen = new Set<string>();
    const activeByProject = new Set<string>();

    if (Option.isSome(maybeProjectionStore)) {
      const snapshot = yield* maybeProjectionStore.value
        .getShellSnapshot()
        .pipe(Effect.orElseSucceed(() => null));
      if (snapshot) {
        for (const thread of snapshot.threads) {
          if (thread.activeRunId !== null || thread.status === "running") {
            activeByProject.add(String(thread.projectId));
          }
        }
      }
    }

    if (Option.isSome(maybeProjectStore)) {
      const shells = yield* maybeProjectStore.value
        .listShells()
        .pipe(Effect.orElseSucceed(() => []));
      for (const proj of shells) {
        const key = pathKey(proj.workspaceRoot);
        if (seen.has(key)) continue;
        seen.add(key);
        projects.push({
          projectId: String(proj.id),
          projectName: proj.title || path.basename(proj.workspaceRoot),
          projectRoot: path.resolve(proj.workspaceRoot),
          hasActiveThread: activeByProject.has(String(proj.id)),
        });
      }
    }

    const cfg = yield* store.getConfig.pipe(Effect.orElseSucceed(() => null));
    for (const extraRoot of cfg?.scanRoots ?? []) {
      const resolved = path.resolve(extraRoot);
      const key = pathKey(resolved);
      if (seen.has(key)) continue;
      seen.add(key);
      projects.push({
        projectId: null,
        projectName: path.basename(resolved) || resolved,
        projectRoot: resolved,
        hasActiveThread: false,
      });
    }

    return projects;
  });

  const collectUntrackedWorkspaceFiles = Effect.fnUntraced(function* (projectRoot: string) {
    const candidates: Array<{
      readonly filePath: string;
      readonly sizeBytes: number;
      readonly mtimeMs: number;
    }> = [];
    const seen = new Set<string>();

    // Prefer git status for untracked files when project is a git repo.
    if (
      Option.isSome(maybeGit) &&
      (yield* fs.exists(path.join(projectRoot, ".git")).pipe(Effect.orElseSucceed(() => false)))
    ) {
      const res = yield* maybeGit.value
        .execute({
          operation: "PivotArtifactCleanup.untrackedFiles",
          cwd: projectRoot,
          args: ["ls-files", "--others", "--exclude-standard"],
          allowNonZeroExit: true,
          maxOutputBytes: 512 * 1024,
        })
        .pipe(Effect.orElseSucceed(() => null));
      if (res && res.exitCode === 0) {
        for (const rel of res.stdout.split(/\r?\n/)) {
          if (!rel.trim()) continue;
          const full = path.resolve(projectRoot, rel.trim());
          const stat = yield* fs.lstat(full).pipe(Effect.orElseSucceed(() => null));
          if (!stat || stat.type !== "File") continue;
          const key = pathKey(full);
          if (seen.has(key)) continue;
          seen.add(key);
          candidates.push({
            filePath: full,
            sizeBytes: Number(stat.size),
            mtimeMs: Option.isSome(stat.mtime) ? stat.mtime.value.getTime() : 0,
          });
          if (candidates.length >= MAX_CANDIDATE_FILES_PER_PROJECT) break;
        }
      }
    }

    // Shallow scan (depth <= 2) for large or obviously temporary files even in non-git folders.
    const queue: Array<{ readonly dir: string; readonly depth: number }> = [
      { dir: projectRoot, depth: 0 },
    ];
    while (queue.length > 0 && candidates.length < MAX_CANDIDATE_FILES_PER_PROJECT) {
      const current = queue.shift()!;
      const entries = yield* fs.readDirectory(current.dir).pipe(Effect.orElseSucceed(() => []));
      for (const name of entries) {
        if (IGNORED_SCAN_DIRS.has(name)) continue;
        const full = path.join(current.dir, name);
        const stat = yield* fs.lstat(full).pipe(Effect.orElseSucceed(() => null));
        if (!stat || stat.type === "SymbolicLink") continue;
        if (stat.type === "Directory") {
          if (current.depth < 2 && !name.startsWith(".")) {
            queue.push({ dir: full, depth: current.depth + 1 });
          }
          continue;
        }
        if (stat.type !== "File") continue;
        const sizeBytes = Number(stat.size);
        if (!isCandidateWorkspaceArtifact(name, sizeBytes)) continue;
        const key = pathKey(full);
        if (seen.has(key)) continue;
        seen.add(key);
        candidates.push({
          filePath: full,
          sizeBytes,
          mtimeMs: Option.isSome(stat.mtime) ? stat.mtime.value.getTime() : 0,
        });
        if (candidates.length >= MAX_CANDIDATE_FILES_PER_PROJECT) break;
      }
    }

    return candidates;
  });

  const moveFileToQuarantine = Effect.fn("PivotArtifactCleanupService.moveFileToQuarantine")(
    function* (input: {
      readonly filePath: string;
      readonly reason: string;
      readonly sourceAgent: string;
      readonly retentionDays: number;
      readonly artifactId?: string | undefined;
    }) {
      const resolved = path.resolve(input.filePath);
      const stat = yield* fs.lstat(resolved).pipe(Effect.orElseSucceed(() => null));
      if (!stat || stat.type !== "File") {
        return yield* new PivotArtifactCleanupError({
          message: `Cannot quarantine missing or non-file path: ${resolved}`,
        });
      }
      const sizeBytes = Number(stat.size);
      const nowMs = yield* Clock.currentTimeMillis;
      const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
      const expiresIso = DateTime.formatIso(
        DateTime.makeUnsafe(nowMs + Math.max(1, input.retentionDays) * DAY_MS),
      );
      const dateBucket = nowIso.slice(0, 10);
      const entryId = yield* random.uuidV4();
      const targetDir = path.join(quarantineRoot, dateBucket, entryId);
      const quarantinePath = path.join(targetDir, path.basename(resolved));

      yield* fs.makeDirectory(targetDir, { recursive: true }).pipe(
        Effect.mapError(
          (cause) =>
            new PivotArtifactCleanupError({
              message: `Failed to prepare quarantine directory: ${cause.message}`,
            }),
        ),
      );

      // Prefer atomic rename; fall back to copy + remove across filesystems (EXDEV).
      yield* fs.rename(resolved, quarantinePath).pipe(
        Effect.catch(() =>
          fs
            .copy(resolved, quarantinePath)
            .pipe(Effect.andThen(fs.remove(resolved, { force: true }))),
        ),
        Effect.mapError(
          (cause) =>
            new PivotArtifactCleanupError({
              message: `Failed to move file to quarantine: ${cause.message}`,
            }),
        ),
      );

      const entry: PivotQuarantineEntry = {
        id: entryId,
        originalPath: resolved,
        quarantinePath,
        sizeBytes,
        reason: input.reason,
        sourceAgent: input.sourceAgent,
        status: "quarantined",
        quarantinedAt: nowIso,
        expiresAt: expiresIso,
        resolvedAt: null,
      };
      yield* store.insertQuarantineEntry(entry);
      if (input.artifactId) {
        yield* store.deleteArtifactById(input.artifactId).pipe(Effect.ignore);
      }
      return entry;
    },
  );

  const purgeExpiredQuarantine = Effect.fn("PivotArtifactCleanupService.purgeExpiredQuarantine")(
    function* () {
      const nowMs = yield* Clock.currentTimeMillis;
      const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
      const active = yield* store.listQuarantineEntries("quarantined");
      let purgedCount = 0;
      let bytesFreed = 0;
      for (const entry of active) {
        const expiresMs = Date.parse(entry.expiresAt);
        if (!Number.isFinite(expiresMs) || expiresMs > nowMs) continue;
        yield* fs
          .remove(path.dirname(entry.quarantinePath), { recursive: true, force: true })
          .pipe(Effect.ignore);
        yield* store.updateQuarantineStatus({
          id: entry.id,
          status: "purged",
          resolvedAt: nowIso,
        });
        purgedCount += 1;
        bytesFreed += entry.sizeBytes;
      }
      return { purgedCount, bytesFreed };
    },
  );

  const runTier1Internal = Effect.fn("PivotArtifactCleanupService.runTier1Internal")(function* (
    trigger: "scheduled" | "manual" | "milestone",
    dryRunOverride?: boolean,
  ) {
    const startedMs = yield* Clock.currentTimeMillis;
    const startedAt = DateTime.formatIso(DateTime.makeUnsafe(startedMs));
    const cfg = yield* store.getConfig;
    const dryRun = dryRunOverride ?? cfg.dryRunOnly;
    const artifacts = yield* store.listArtifacts({ limit: 500 });

    let safeDeleteCount = 0;
    let needsReviewCount = 0;
    let quarantinedCount = 0;
    let bytesFreed = 0;

    for (const artifact of artifacts) {
      if (artifact.verdict === "needs_review") {
        needsReviewCount += 1;
        continue;
      }
      if (artifact.verdict !== "safe_delete" || artifact.pinned) continue;
      if (artifact.lifecycle === "L3_permanent") continue;

      // Re-run deterministic safety guard immediately before moving anything.
      const safety = yield* safetyGuard.evaluate({
        filePath: artifact.filePath,
        projectRoot: artifact.projectRoot,
        pinned: artifact.pinned,
        hasExplicitTempSource: artifact.lifecycle === "L0_ephemeral",
      });
      if (safety.blocked || safety.forceReviewOnly) continue;

      safeDeleteCount += 1;
      if (!dryRun) {
        const moved = yield* moveFileToQuarantine({
          filePath: artifact.filePath,
          reason: artifact.reason || "Tier 1 automated cleanup",
          sourceAgent: artifact.sourceAgent,
          retentionDays: cfg.quarantineRetentionDays,
          artifactId: artifact.id,
        }).pipe(Effect.orElseSucceed(() => null));
        if (moved) {
          quarantinedCount += 1;
          bytesFreed += moved.sizeBytes;
        }
      }
    }

    if (!dryRun) {
      const expired = yield* purgeExpiredQuarantine().pipe(
        Effect.orElseSucceed(() => ({ purgedCount: 0, bytesFreed: 0 })),
      );
      const staleScratch = yield* scratch
        .sweepStale()
        .pipe(Effect.orElseSucceed(() => ({ removedDirs: 0, bytesFreed: 0 })));
      const oldShots = yield* pruneOldScreenshots({
        fs,
        path,
        screenshotsDir: pivotScreenshotsDir,
      }).pipe(Effect.orElseSucceed(() => ({ removedCount: 0, bytesFreed: 0 })));
      bytesFreed += expired.bytesFreed + staleScratch.bytesFreed + oldShots.bytesFreed;
    }

    const caches = yield* Ref.get(cachedCachesRef);
    const tier2 = caches.filter((c) => c.tier === "tier2_stale_cache");
    const tier3 = caches.filter((c) => c.tier === "tier3_active_cache");

    const summary: PivotCleanupRunSummary = {
      id: yield* random.uuidV4(),
      trigger,
      dryRun,
      tier1ScannedCount: artifacts.length,
      tier1SafeDeleteCount: safeDeleteCount,
      tier1NeedsReviewCount: needsReviewCount,
      tier1QuarantinedCount: quarantinedCount,
      tier1BytesFreed: bytesFreed,
      tier2CacheCount: tier2.length,
      tier2ReclaimableBytes: tier2.reduce((sum, item) => sum + item.sizeBytes, 0),
      tier3CacheCount: tier3.length,
      tier3ReclaimableBytes: tier3.reduce((sum, item) => sum + item.sizeBytes, 0),
      modelUsed: `${cfg.modelMode}${cfg.modelSlug ? ` (${cfg.modelSlug})` : ""}`,
      startedAt,
      finishedAt: DateTime.formatIso(yield* DateTime.now),
      error: null,
    };
    yield* store.insertCleanupRun(summary).pipe(Effect.ignore);
    return summary;
  });

  const scanNowInternal = Effect.fn("PivotArtifactCleanupService.scanNowInternal")(function* (
    input?: PivotCleanupScanInput,
  ) {
    const startedMs = yield* Clock.currentTimeMillis;
    const startedAt = DateTime.formatIso(DateTime.makeUnsafe(startedMs));
    const cfg = yield* store.getConfig;
    const catalog = yield* resolveProjectCatalog();
    const selectedProjects =
      input?.projectRoots && input.projectRoots.length > 0
        ? input.projectRoots.map((root) => {
            const resolved = path.resolve(root);
            const match = catalog.find((p) => pathKey(p.projectRoot) === pathKey(resolved));
            return (
              match ?? {
                projectId: null,
                projectName: path.basename(resolved) || resolved,
                projectRoot: resolved,
                hasActiveThread: false,
              }
            );
          })
        : catalog;

    const externalResult =
      input?.includeExternalSessions !== false
        ? yield* externalScanner.syncIndex({ agents: cfg.externalAgents })
        : { indexedCount: 0, updatedCount: 0, sessions: [] };

    const nowMs = yield* Clock.currentTimeMillis;
    const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
    let scannedCount = 0;
    let safeDeleteCount = 0;
    let needsReviewCount = 0;
    let lastModelUsed: string | null = null;
    // Cap per-file LLM triage calls during a bulk scan so large workspaces finish in seconds;
    // users can run deep grounded analysis on any group on demand via "Ask Project Agent".
    const MAX_LLM_TRIAGE_PER_SCAN = 6;
    let llmTriageCallsUsed = 0;

    for (const project of selectedProjects) {
      const files = (yield* collectUntrackedWorkspaceFiles(project.projectRoot)).toSorted(
        (a, b) => b.sizeBytes - a.sizeBytes,
      );
      const seenPathKeys = new Set<string>();

      for (const file of files) {
        scannedCount += 1;
        const key = pathKey(file.filePath);
        seenPathKeys.add(key);
        const existing = yield* store.getArtifactByPathKey(key);
        const sessionRef =
          externalScanner.findSessionRefForPath(
            file.filePath,
            externalResult.sessions,
            file.mtimeMs,
          ) ??
          existing?.sessionRef ??
          null;

        const safety = yield* safetyGuard.evaluate({
          filePath: file.filePath,
          projectRoot: project.projectRoot,
          pinned: existing?.pinned ?? false,
          hasExplicitTempSource: false,
        });

        const wantsChinese =
          !input?.preferredLanguage ||
          input.preferredLanguage.toLowerCase().startsWith("zh") ||
          input.preferredLanguage === "system";
        const existingReasonNeedsLocalization =
          existing !== null && wantsChinese && !/[\u4e00-\u9fff]/.test(existing.reason);

        const unchangedAlreadyTriaged =
          existing !== null &&
          existing.sizeBytes === file.sizeBytes &&
          existing.triageModelUsed !== null &&
          existing.triageModelUsed !== "scan-only" &&
          !safety.blocked &&
          !existingReasonNeedsLocalization;

        const ageDays = Math.max(0, Math.floor((nowMs - file.mtimeMs) / DAY_MS));
        let decision: {
          readonly lifecycle: PivotTrackedArtifact["lifecycle"];
          readonly verdict: PivotTrackedArtifact["verdict"];
          readonly confidence: number;
          readonly reason: string;
          readonly modelUsed: string;
        };

        if (unchangedAlreadyTriaged) {
          decision = {
            lifecycle: existing.lifecycle,
            verdict: existing.verdict,
            confidence: existing.confidence,
            reason: existing.reason,
            modelUsed: existing.triageModelUsed ?? "cached",
          };
        } else if (existingReasonNeedsLocalization && existing) {
          const localized = yield* triageService.triage(
            {
              filePath: file.filePath,
              projectRoot: project.projectRoot,
              sizeBytes: file.sizeBytes,
              inGit: safety.inGit,
              gitDirty: safety.gitDirty,
              ageDays,
              referenceCount: existing.referenceCount,
              sourceAgent: sessionRef?.agent ?? existing.sourceAgent ?? "workspace",
              sessionRef,
              safetyBlocked: safety.blocked,
              forceReviewOnly: safety.forceReviewOnly,
              safetyBlockers: safety.blockers,
              preferredLanguage: input?.preferredLanguage ?? "zh-CN",
              skipLlm: true,
            },
            cfg,
          );
          decision = {
            lifecycle: existing.lifecycle,
            verdict: existing.verdict,
            confidence: existing.confidence,
            reason: localized.reason,
            modelUsed: existing.triageModelUsed ?? "heuristic",
          };
        } else if (input?.runTriage !== false) {
          const skipLlm =
            safety.blocked ||
            safety.forceReviewOnly ||
            llmTriageCallsUsed >= MAX_LLM_TRIAGE_PER_SCAN;
          if (!skipLlm) {
            llmTriageCallsUsed += 1;
          }
          decision = yield* triageService.triage(
            {
              filePath: file.filePath,
              projectRoot: project.projectRoot,
              sizeBytes: file.sizeBytes,
              inGit: safety.inGit,
              gitDirty: safety.gitDirty,
              ageDays,
              referenceCount: existing?.referenceCount ?? 1,
              sourceAgent: sessionRef?.agent ?? existing?.sourceAgent ?? "workspace",
              sessionRef,
              safetyBlocked: safety.blocked,
              forceReviewOnly: safety.forceReviewOnly,
              safetyBlockers: safety.blockers,
              preferredLanguage: input?.preferredLanguage,
              skipLlm,
            },
            cfg,
          );
        } else {
          decision = {
            lifecycle: existing?.lifecycle ?? "L2_milestone",
            verdict: safety.blocked ? ("must_keep" as const) : ("needs_review" as const),
            confidence: safety.blocked ? 1 : 0.5,
            reason: safety.blockers[0] ?? "Scanned without LLM triage",
            modelUsed: "scan-only",
          };
        }

        lastModelUsed = decision.modelUsed;
        if (decision.verdict === "safe_delete") safeDeleteCount += 1;
        if (decision.verdict === "needs_review") needsReviewCount += 1;
        const lastUsedAtIso =
          file.mtimeMs > 0 ? DateTime.formatIso(DateTime.makeUnsafe(file.mtimeMs)) : nowIso;

        yield* store.upsertArtifact({
          id: existing?.id ?? (yield* random.uuidV4()),
          pathKey: key,
          filePath: file.filePath,
          projectId: project.projectId,
          projectRoot: project.projectRoot,
          sizeBytes: file.sizeBytes,
          inGit: safety.inGit,
          gitDirty: safety.gitDirty,
          sourceKind: sessionRef ? "external_session" : (existing?.sourceKind ?? "workspace_scan"),
          sourceAgent: sessionRef?.agent ?? existing?.sourceAgent ?? "workspace",
          threadId: existing?.threadId ?? null,
          externalSessionId: sessionRef?.sessionId ?? existing?.externalSessionId ?? null,
          iterationId: existing?.iterationId ?? null,
          sessionRef,
          lifecycle: decision.lifecycle,
          verdict: decision.verdict,
          confidence: decision.confidence,
          reason: decision.reason,
          safetyBlockers: safety.blockers,
          triageModelUsed: decision.modelUsed,
          lastUsedAt: lastUsedAtIso,
          nowIso,
          triagedAt: unchangedAlreadyTriaged ? (existing.lastTriagedAt ?? nowIso) : nowIso,
        });
      }

      // Prune stale ledger entries for files removed from disk since the last scan.
      const existingInProject = yield* store.listArtifacts({
        projectRoot: project.projectRoot,
        limit: 500,
      });
      for (const stale of existingInProject) {
        if (seenPathKeys.has(stale.pathKey)) continue;
        const stillExists = yield* fs.exists(stale.filePath).pipe(Effect.orElseSucceed(() => true));
        if (!stillExists) {
          yield* store.deleteArtifactById(stale.id).pipe(Effect.ignore);
        }
      }
    }

    let caches = yield* Ref.get(cachedCachesRef);
    if (input?.includeCaches !== false) {
      caches = yield* cacheScanner.scanProjects({
        projects: selectedProjects,
        staleProjectDays: cfg.tier2StaleProjectDays,
      });
      yield* Ref.set(cachedCachesRef, caches);
    }

    const tier2 = caches.filter((c) => c.tier === "tier2_stale_cache");
    const tier3 = caches.filter((c) => c.tier === "tier3_active_cache");

    const summary: PivotCleanupRunSummary = {
      id: yield* random.uuidV4(),
      trigger: "scan",
      dryRun: input?.dryRun ?? cfg.dryRunOnly,
      tier1ScannedCount: scannedCount,
      tier1SafeDeleteCount: safeDeleteCount,
      tier1NeedsReviewCount: needsReviewCount,
      tier1QuarantinedCount: 0,
      tier1BytesFreed: 0,
      tier2CacheCount: tier2.length,
      tier2ReclaimableBytes: tier2.reduce((sum, item) => sum + item.sizeBytes, 0),
      tier3CacheCount: tier3.length,
      tier3ReclaimableBytes: tier3.reduce((sum, item) => sum + item.sizeBytes, 0),
      modelUsed: lastModelUsed,
      startedAt,
      finishedAt: DateTime.formatIso(yield* DateTime.now),
      error: null,
    };
    yield* store.insertCleanupRun(summary).pipe(Effect.ignore);
    return summary;
  });

  const scanNow = Effect.fn("PivotArtifactCleanupService.scanNow")(
    (input?: PivotCleanupScanInput) => operationSemaphore.withPermits(1)(scanNowInternal(input)),
  );

  const getDashboard = Effect.gen(function* () {
    const cfg = yield* store.getConfig;
    const [artifacts, quarantine, recentRuns, externalCount, catalog, scratchBytes, shotMetrics] =
      yield* Effect.all([
        store.listArtifacts({ limit: 500 }),
        store.listQuarantineEntries("quarantined"),
        store.listRecentRuns(12),
        store.countExternalSessions,
        resolveProjectCatalog(),
        scratch.getTotalBytes,
        measureScreenshotsDir({ fs, path, screenshotsDir: pivotScreenshotsDir }),
      ]);

    const caches = yield* Ref.get(cachedCachesRef);
    const safeDelete = artifacts.filter((a) => a.verdict === "safe_delete" && !a.pinned);
    const needsReview = artifacts.filter((a) => a.verdict === "needs_review" && !a.pinned);
    const mustKeep = artifacts.filter((a) => a.verdict === "must_keep" || a.pinned);
    const tier2 = caches.filter((c) => c.tier === "tier2_stale_cache");
    const tier3 = caches.filter((c) => c.tier === "tier3_active_cache");

    return {
      config: cfg,
      tier1: {
        safeDeleteCount: safeDelete.length,
        safeDeleteBytes: safeDelete.reduce((sum, a) => sum + a.sizeBytes, 0),
        needsReviewCount: needsReview.length,
        needsReviewBytes: needsReview.reduce((sum, a) => sum + a.sizeBytes, 0),
        mustKeepCount: mustKeep.length,
        scratchDirBytes: scratchBytes,
        screenshotBytes: shotMetrics.totalBytes,
      },
      tier2: {
        cacheCount: tier2.length,
        reclaimableBytes: tier2.reduce((sum, c) => sum + c.sizeBytes, 0),
        projectCount: new Set(tier2.map((c) => c.projectRoot)).size,
      },
      tier3: {
        cacheCount: tier3.length,
        reclaimableBytes: tier3.reduce((sum, c) => sum + c.sizeBytes, 0),
        projectCount: new Set(tier3.map((c) => c.projectRoot)).size,
      },
      quarantine: {
        activeCount: quarantine.length,
        activeBytes: quarantine.reduce((sum, q) => sum + q.sizeBytes, 0),
      },
      externalSessionsIndexed: externalCount,
      availableProjectRoots: catalog.map((p) => ({
        projectId: p.projectId,
        name: p.projectName,
        workspaceRoot: p.projectRoot,
      })),
      latestRun: recentRuns[0] ?? null,
      recentRuns,
    } satisfies PivotCleanupDashboard;
  }).pipe(Effect.withSpan("PivotArtifactCleanupService.getDashboard"));

  const applyActions = Effect.fn("PivotArtifactCleanupService.applyActions")(function* (
    input: PivotCleanupApplyActionsInput,
  ) {
    return yield* operationSemaphore.withPermits(1)(
      Effect.gen(function* () {
        const cfg = yield* store.getConfig;
        let succeeded = 0;
        let failed = 0;
        let bytesFreed = 0;
        const errors: Array<string> = [];

        for (const action of input.actions) {
          if (action.kind === "quarantine_artifact") {
            const artifact = yield* store.getArtifactById(action.artifactId);
            if (!artifact) {
              failed += 1;
              errors.push(`Artifact not found: ${action.artifactId}`);
              continue;
            }
            if (artifact.verdict === "must_keep" || artifact.pinned) {
              failed += 1;
              errors.push(
                `Locked as must-keep (${artifact.filePath}): unlock to review queue first before quarantining.`,
              );
              continue;
            }
            const safety = yield* safetyGuard.evaluate({
              filePath: artifact.filePath,
              projectRoot: artifact.projectRoot,
              pinned: artifact.pinned,
              hasExplicitTempSource: true,
            });
            if (safety.blocked) {
              failed += 1;
              errors.push(`Blocked (${artifact.filePath}): ${safety.blockers.join(", ")}`);
              continue;
            }
            const moved = yield* moveFileToQuarantine({
              filePath: artifact.filePath,
              reason: artifact.reason || "Approved by user",
              sourceAgent: artifact.sourceAgent,
              retentionDays: cfg.quarantineRetentionDays,
              artifactId: artifact.id,
            }).pipe(Effect.result);
            if (moved._tag === "Success") {
              succeeded += 1;
              bytesFreed += moved.success.sizeBytes;
            } else {
              failed += 1;
              errors.push(moved.failure.message);
            }
          } else if (action.kind === "delete_cache") {
            const resolvedRoot = path.resolve(action.projectRoot);
            const resolvedCache = path.resolve(action.cachePath);
            if (!isInside(resolvedRoot, resolvedCache)) {
              failed += 1;
              errors.push(`Refused to remove cache outside project root: ${resolvedCache}`);
              continue;
            }
            const caches = yield* Ref.get(cachedCachesRef);
            const known = caches.find((c) => pathKey(c.cachePath) === pathKey(resolvedCache));
            if (!known) {
              failed += 1;
              errors.push(`Cache path is not in current verified scan list: ${resolvedCache}`);
              continue;
            }
            const removeRes = yield* fs
              .remove(resolvedCache, { recursive: true, force: true })
              .pipe(Effect.result);
            if (removeRes._tag === "Success") {
              succeeded += 1;
              bytesFreed += known.sizeBytes;
              yield* Ref.update(cachedCachesRef, (list) =>
                list.filter((c) => pathKey(c.cachePath) !== pathKey(resolvedCache)),
              );
            } else {
              failed += 1;
              errors.push(`Failed to delete cache ${resolvedCache}: ${removeRes.failure.message}`);
            }
          } else if (action.kind === "set_lifecycle") {
            const updated = yield* store.setArtifactLifecycle({
              id: action.artifactId,
              lifecycle: action.lifecycle,
            });
            if (updated) succeeded += 1;
            else {
              failed += 1;
              errors.push(`Artifact not found: ${action.artifactId}`);
            }
          } else if (action.kind === "set_pinned") {
            const updated = yield* store.setArtifactPinned({
              id: action.artifactId,
              pinned: action.pinned,
            });
            if (updated) succeeded += 1;
            else {
              failed += 1;
              errors.push(`Artifact not found: ${action.artifactId}`);
            }
          } else if (action.kind === "unlock_to_review") {
            const artifact = yield* store.getArtifactById(action.artifactId);
            if (!artifact) {
              failed += 1;
              errors.push(`Artifact not found: ${action.artifactId}`);
              continue;
            }
            if (artifact.inGit) {
              failed += 1;
              errors.push(`Git-tracked files cannot be unlocked for cleanup: ${artifact.filePath}`);
              continue;
            }
            yield* store.setArtifactPinned({ id: action.artifactId, pinned: false });
            const updated = yield* store.setArtifactLifecycle({
              id: action.artifactId,
              lifecycle: "L2_milestone",
              verdict: "needs_review",
              reason: "已解除必须保留锁定，请确认后再决定是否移入隔离区",
            });
            if (updated) succeeded += 1;
            else {
              failed += 1;
              errors.push(`Failed to unlock artifact: ${action.artifactId}`);
            }
          }
        }

        return {
          succeeded,
          failed,
          bytesFreed,
          errors,
        } satisfies PivotCleanupApplyActionsResult;
      }),
    );
  });

  const restoreQuarantine = Effect.fn("PivotArtifactCleanupService.restoreQuarantine")(function* (
    input: PivotCleanupQuarantineIdsInput,
  ) {
    return yield* operationSemaphore.withPermits(1)(
      Effect.gen(function* () {
        const nowIso = DateTime.formatIso(yield* DateTime.now);
        let processed = 0;
        let failed = 0;
        let bytesAffected = 0;
        const errors: Array<string> = [];

        for (const id of input.ids) {
          const entry = yield* store.getQuarantineEntryById(id);
          if (!entry || entry.status !== "quarantined") {
            failed += 1;
            errors.push(`Quarantine entry not restorable: ${id}`);
            continue;
          }
          const exists = yield* fs
            .exists(entry.quarantinePath)
            .pipe(Effect.orElseSucceed(() => false));
          if (!exists) {
            failed += 1;
            errors.push(`Quarantined file missing on disk: ${entry.quarantinePath}`);
            continue;
          }
          const origExists = yield* fs
            .exists(entry.originalPath)
            .pipe(Effect.orElseSucceed(() => false));
          const nowMs = yield* Clock.currentTimeMillis;
          const targetPath = origExists
            ? `${entry.originalPath}.restored-${nowMs}`
            : entry.originalPath;

          yield* fs
            .makeDirectory(path.dirname(targetPath), { recursive: true })
            .pipe(Effect.ignore);
          const restored = yield* fs.rename(entry.quarantinePath, targetPath).pipe(
            Effect.catch(() =>
              fs
                .copy(entry.quarantinePath, targetPath)
                .pipe(Effect.andThen(fs.remove(entry.quarantinePath, { force: true }))),
            ),
            Effect.result,
          );
          if (restored._tag === "Success") {
            yield* fs
              .remove(path.dirname(entry.quarantinePath), { recursive: true, force: true })
              .pipe(Effect.ignore);
            yield* store.updateQuarantineStatus({
              id: entry.id,
              status: "restored",
              resolvedAt: nowIso,
            });
            processed += 1;
            bytesAffected += entry.sizeBytes;
          } else {
            failed += 1;
            errors.push(`Failed to restore ${entry.originalPath}: ${restored.failure.message}`);
          }
        }

        return {
          processed,
          failed,
          bytesAffected,
          errors,
        } satisfies PivotCleanupQuarantineMutationResult;
      }),
    );
  });

  const purgeQuarantine = Effect.fn("PivotArtifactCleanupService.purgeQuarantine")(function* (
    input: PivotCleanupQuarantineIdsInput,
  ) {
    return yield* operationSemaphore.withPermits(1)(
      Effect.gen(function* () {
        const nowIso = DateTime.formatIso(yield* DateTime.now);
        let processed = 0;
        let failed = 0;
        let bytesAffected = 0;
        const errors: Array<string> = [];

        for (const id of input.ids) {
          const entry = yield* store.getQuarantineEntryById(id);
          if (!entry || entry.status !== "quarantined") {
            failed += 1;
            errors.push(`Quarantine entry not active: ${id}`);
            continue;
          }
          const removed = yield* fs
            .remove(path.dirname(entry.quarantinePath), { recursive: true, force: true })
            .pipe(Effect.result);
          if (removed._tag === "Success") {
            yield* store.updateQuarantineStatus({
              id: entry.id,
              status: "purged",
              resolvedAt: nowIso,
            });
            processed += 1;
            bytesAffected += entry.sizeBytes;
          } else {
            failed += 1;
            errors.push(`Failed to purge ${entry.id}: ${removed.failure.message}`);
          }
        }

        return {
          processed,
          failed,
          bytesAffected,
          errors,
        } satisfies PivotCleanupQuarantineMutationResult;
      }),
    );
  });

  const recordLiveRunArtifacts = Effect.fn("PivotArtifactCleanupService.recordLiveRunArtifacts")(
    function* (input: { readonly threadId: string; readonly runId: string }) {
      const cfg = yield* store.getConfig.pipe(Effect.orElseSucceed(() => null));
      if (!cfg?.enabled) return;
      if (Option.isNone(maybeProjectionStore) || Option.isNone(maybeProjectStore)) return;

      const shell = yield* maybeProjectionStore.value
        .getThreadShell(input.threadId as never)
        .pipe(Effect.orElseSucceed(() => null));
      if (!shell) return;
      const projects = yield* maybeProjectStore.value
        .listShells()
        .pipe(Effect.orElseSucceed(() => []));
      const project = projects.find((p) => String(p.id) === String(shell.projectId));
      const root = shell.worktreePath ?? project?.workspaceRoot ?? null;
      if (!root) return;

      const files = yield* collectUntrackedWorkspaceFiles(path.resolve(root));
      const nowMs = yield* Clock.currentTimeMillis;
      const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

      for (const file of files.slice(0, 25)) {
        const key = pathKey(file.filePath);
        const existing = yield* store
          .getArtifactByPathKey(key)
          .pipe(Effect.orElseSucceed(() => null));
        const safety = yield* safetyGuard.evaluate({
          filePath: file.filePath,
          projectRoot: path.resolve(root),
          pinned: existing?.pinned ?? false,
          hasExplicitTempSource: false,
        });
        const sessionRef = {
          agent: "pivot-t3",
          sessionId: input.threadId,
          title: shell.title || "Pivot Thread",
          summary: `Live Pivot-T3 run ${input.runId}`,
          status: shell.settledAt ? ("completed" as const) : ("active" as const),
          timestamp: nowIso,
        };
        const decision = yield* triageService.triage(
          {
            filePath: file.filePath,
            projectRoot: path.resolve(root),
            sizeBytes: file.sizeBytes,
            inGit: safety.inGit,
            gitDirty: safety.gitDirty,
            ageDays: Math.max(0, Math.floor((nowMs - file.mtimeMs) / DAY_MS)),
            referenceCount: (existing?.referenceCount ?? 0) + 1,
            sourceAgent: "pivot-t3",
            sessionRef,
            safetyBlocked: safety.blocked,
            forceReviewOnly: safety.forceReviewOnly,
            safetyBlockers: safety.blockers,
          },
          cfg,
        );
        yield* store
          .upsertArtifact({
            id: existing?.id ?? (yield* random.uuidV4()),
            pathKey: key,
            filePath: file.filePath,
            projectId: String(shell.projectId),
            projectRoot: path.resolve(root),
            sizeBytes: file.sizeBytes,
            inGit: safety.inGit,
            gitDirty: safety.gitDirty,
            sourceKind: "live_pivot",
            sourceAgent: "pivot-t3",
            threadId: input.threadId,
            externalSessionId: null,
            iterationId: null,
            sessionRef,
            lifecycle:
              existing && existing.referenceCount >= 2 && decision.lifecycle === "L0_ephemeral"
                ? "L2_milestone"
                : decision.lifecycle,
            verdict: decision.verdict,
            confidence: decision.confidence,
            reason: decision.reason,
            safetyBlockers: safety.blockers,
            triageModelUsed: decision.modelUsed,
            incrementReference: true,
            nowIso,
            triagedAt: nowIso,
          })
          .pipe(Effect.ignore);
      }
    },
  );

  const onMilestoneCompleted = Effect.fn("PivotArtifactCleanupService.onMilestoneCompleted")(
    function* (input: { readonly projectId: string; readonly iterationId?: string | undefined }) {
      const cfg = yield* store.getConfig.pipe(Effect.orElseSucceed(() => null));
      if (!cfg?.enabled) return;
      const artifacts = yield* store
        .listArtifacts({ lifecycle: "L2_milestone", limit: 300 })
        .pipe(Effect.orElseSucceed(() => []));
      for (const artifact of artifacts) {
        if (artifact.projectId !== input.projectId || artifact.pinned) continue;
        if (
          input.iterationId &&
          artifact.iterationId &&
          artifact.iterationId !== input.iterationId
        ) {
          continue;
        }
        yield* store
          .setArtifactLifecycle({
            id: artifact.id,
            lifecycle: "L1_daily",
            verdict: "needs_review",
            reason: "Linked project milestone completed: ready for cleanup review",
          })
          .pipe(Effect.ignore);
      }
      yield* operationSemaphore.withPermits(1)(runTier1Internal("milestone")).pipe(Effect.ignore);
    },
  );

  const listCaches = Effect.fn("PivotArtifactCleanupService.listCaches")(function* (
    input?: PivotCleanupListCachesInput,
  ) {
    let caches = yield* Ref.get(cachedCachesRef);
    if (caches.length === 0) {
      const cfg = yield* store.getConfig;
      const catalog = yield* resolveProjectCatalog();
      caches = yield* cacheScanner.scanProjects({
        projects: catalog,
        staleProjectDays: cfg.tier2StaleProjectDays,
      });
      yield* Ref.set(cachedCachesRef, caches);
    }
    return caches.filter(
      (item) =>
        (!input?.tier || item.tier === input.tier) &&
        (!input?.projectRoot || pathKey(item.projectRoot) === pathKey(input.projectRoot)),
    );
  });

  const benchmarkModels = Effect.fn("PivotArtifactCleanupService.benchmarkModels")(function* (
    input?: PivotCleanupBenchmarkInput,
  ) {
    const cfg = yield* store.getConfig;
    let samples = yield* store.listArtifacts({ limit: input?.limit ?? 10 });
    if (samples.length === 0) {
      yield* scanNow({ includeExternalSessions: true, includeCaches: false, runTriage: false });
      samples = yield* store.listArtifacts({ limit: input?.limit ?? 10 });
    }
    return yield* triageService.benchmarkModels({
      samples,
      config: cfg,
      request: input ?? {},
    });
  });

  const readProjectOverviewSnippet = Effect.fnUntraced(function* (projectRoot: string) {
    const docNames = ["AGENTS.md", "README.md", "pyproject.toml", "package.json"];
    const chunks: Array<string> = [];
    let totalLen = 0;
    for (const name of docNames) {
      if (totalLen >= 2200) break;
      const fullPath = path.join(projectRoot, name);
      const raw = yield* fs.readFileString(fullPath).pipe(Effect.orElseSucceed(() => ""));
      if (!raw.trim()) continue;
      const slice = raw.trim().slice(0, Math.min(900, 2200 - totalLen));
      chunks.push(`--- ${name} ---\n${slice}`);
      totalLen += slice.length;
    }
    return chunks.join("\n\n");
  });

  const collectGitContextForProject = Effect.fnUntraced(function* (
    projectRoot: string,
    artifacts: ReadonlyArray<PivotTrackedArtifact>,
  ) {
    const refsById = new Map<string, ReadonlyArray<string>>();
    let recentCommits: ReadonlyArray<string> = [];

    if (
      Option.isNone(maybeGit) ||
      !(yield* fs.exists(path.join(projectRoot, ".git")).pipe(Effect.orElseSucceed(() => false)))
    ) {
      return { recentCommits, refsById };
    }

    const logRes = yield* maybeGit.value
      .execute({
        operation: "PivotArtifactCleanup.projectRecentCommits",
        cwd: projectRoot,
        args: ["log", "-n", "8", "--oneline"],
        allowNonZeroExit: true,
        maxOutputBytes: 16 * 1024,
      })
      .pipe(Effect.orElseSucceed(() => null));
    if (logRes && logRes.exitCode === 0) {
      recentCommits = logRes.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .slice(0, 8);
    }

    for (const artifact of artifacts) {
      const base = path.basename(artifact.filePath);
      if (base.length < 3) {
        refsById.set(artifact.id, []);
        continue;
      }
      const grepRes = yield* maybeGit.value
        .execute({
          operation: "PivotArtifactCleanup.grepFileRefs",
          cwd: projectRoot,
          args: ["grep", "-n", "-F", "--max-count=3", "--", base],
          allowNonZeroExit: true,
          maxOutputBytes: 32 * 1024,
        })
        .pipe(Effect.orElseSucceed(() => null));
      if (grepRes && grepRes.exitCode === 0) {
        const hits = grepRes.stdout
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line.length > 0)
          .slice(0, 5)
          .map((line) => (line.length > 180 ? `${line.slice(0, 177)}...` : line));
        refsById.set(artifact.id, hits);
      } else {
        refsById.set(artifact.id, []);
      }
    }

    return { recentCommits, refsById };
  });

  const askProjectAgent = Effect.fn("PivotArtifactCleanupService.askProjectAgent")(function* (
    input: PivotCleanupAskProjectAgentInput,
  ) {
    return yield* operationSemaphore.withPermits(1)(
      Effect.gen(function* () {
        const cfg = yield* store.getConfig;
        const uniqueIds = [...new Set(input.artifactIds)].slice(0, 12);
        const artifacts: Array<PivotTrackedArtifact> = [];
        for (const id of uniqueIds) {
          const found = yield* store.getArtifactById(id);
          if (found) artifacts.push(found);
        }
        if (artifacts.length === 0) {
          return {
            projectRoot: null,
            agentUsed: "none",
            groupSummary: "",
            items: [],
            updatedCount: 0,
          } satisfies PivotCleanupAskProjectAgentResult;
        }

        const primary = artifacts[0]!;
        const projectRoot = primary.projectRoot ?? path.dirname(primary.filePath);
        const projectName = path.basename(projectRoot) || projectRoot;

        // Detect which provider instance normally handles this project from its latest thread.
        let preferredInstanceId: string | null = null;
        let preferredModelSlug: string | null = null;
        if (Option.isSome(maybeProjectionStore) && primary.projectId) {
          const snapshot = yield* maybeProjectionStore.value
            .getShellSnapshot()
            .pipe(Effect.orElseSucceed(() => null));
          const latestThread = snapshot?.threads
            .filter((t) => String(t.projectId) === primary.projectId)
            .toSorted(
              (a, b) => DateTime.toEpochMillis(b.updatedAt) - DateTime.toEpochMillis(a.updatedAt),
            )[0];
          if (latestThread?.modelSelection) {
            preferredInstanceId = String(latestThread.modelSelection.instanceId);
            preferredModelSlug = latestThread.modelSelection.model;
          }
        }

        const [projectOverview, gitContext, nowMs] = yield* Effect.all([
          readProjectOverviewSnippet(projectRoot),
          collectGitContextForProject(projectRoot, artifacts),
          Clock.currentTimeMillis,
        ]);

        const candidates = artifacts.map((artifact) => {
          const rel =
            artifact.projectRoot && artifact.filePath.startsWith(artifact.projectRoot)
              ? artifact.filePath.slice(artifact.projectRoot.length).replace(/^[\\/]+/, "")
              : path.basename(artifact.filePath);
          const parsedLast = Date.parse(artifact.lastUsedAt);
          const ageDays = Number.isFinite(parsedLast)
            ? Math.max(0, Math.floor((nowMs - parsedLast) / DAY_MS))
            : 0;
          return {
            artifactId: artifact.id,
            filePath: artifact.filePath,
            relativePath: rel || artifact.filePath,
            sizeBytes: artifact.sizeBytes,
            inGit: artifact.inGit,
            pinned: artifact.pinned,
            ageDays,
            codeReferences: gitContext.refsById.get(artifact.id) ?? [],
            sessionRef: artifact.sessionRef,
          };
        });

        const analysis = yield* triageService.analyzeWithProjectAgent({
          projectName,
          projectRoot,
          projectOverview,
          recentCommits: gitContext.recentCommits,
          preferredLanguage: input.preferredLanguage,
          preferredInstanceId,
          preferredModelSlug,
          config: cfg,
          candidates,
        });

        let updatedCount = 0;
        const resultItems: Array<PivotCleanupAskProjectAgentResult["items"][number]> = [];

        for (const item of analysis.items) {
          const artifact = artifacts.find((a) => a.id === item.artifactId);
          if (!artifact) continue;
          const safety = yield* safetyGuard.evaluate({
            filePath: artifact.filePath,
            projectRoot: artifact.projectRoot,
            pinned: artifact.pinned,
            hasExplicitTempSource: false,
          });
          const safeVerdict =
            safety.blocked || artifact.pinned
              ? ("must_keep" as const)
              : item.verdict === "safe_delete" && item.confidence < cfg.confidenceThreshold
                ? ("needs_review" as const)
                : item.verdict;
          const safeLifecycle =
            safety.blocked || artifact.pinned ? ("L3_permanent" as const) : item.lifecycle;
          const combinedReason = item.advice
            ? `${item.description} · ${item.advice}`
            : item.description;

          const updated = yield* store.updateArtifactTriage({
            id: artifact.id,
            lifecycle: safeLifecycle,
            verdict: safeVerdict,
            confidence: item.confidence,
            reason: combinedReason.slice(0, 320),
            triageModelUsed: `project-agent:${analysis.agentUsed}`,
          });
          if (updated) updatedCount += 1;
          resultItems.push({
            artifactId: item.artifactId,
            filePath: item.filePath,
            description: item.description,
            advice: item.advice,
            verdict: safeVerdict,
            lifecycle: safeLifecycle,
            confidence: item.confidence,
            codeReferences: [...item.codeReferences],
          });
        }

        return {
          projectRoot,
          agentUsed: analysis.agentUsed,
          groupSummary: analysis.groupSummary,
          items: resultItems,
          updatedCount,
        } satisfies PivotCleanupAskProjectAgentResult;
      }),
    );
  });

  // Periodic background Tier 1 scheduler
  yield* forkParked(
    Effect.gen(function* () {
      const cfg = yield* store.getConfig.pipe(Effect.orElseSucceed(() => null));
      if (!cfg?.enabled) return;
      yield* operationSemaphore
        .withPermits(1)(
          Effect.gen(function* () {
            const catalog = yield* resolveProjectCatalog();
            if (catalog.length > 0) {
              yield* scanNowInternal({
                includeExternalSessions: true,
                includeCaches: true,
                runTriage: true,
                dryRun: cfg.dryRunOnly,
              }).pipe(Effect.ignore);
            }
            yield* runTier1Internal("scheduled");
          }),
        )
        .pipe(Effect.ignore);
    }).pipe(
      Effect.repeat(Schedule.spaced("6 hours")),
      Effect.asVoid,
      Effect.catchCause((cause) =>
        Effect.logWarning("Pivot artifact cleanup scheduled sweep failed", { cause }),
      ),
    ),
  );

  const listArtifacts = Effect.fn("PivotArtifactCleanupService.listArtifacts")(
    (input?: PivotCleanupListArtifactsInput) => store.listArtifacts(input),
  );
  const runTier1 = Effect.fn("PivotArtifactCleanupService.runTier1")(
    (input?: PivotCleanupRunTier1Input) =>
      operationSemaphore.withPermits(1)(
        Effect.gen(function* () {
          const existing = yield* store.listArtifacts({ limit: 1 });
          if (existing.length === 0) {
            const catalog = yield* resolveProjectCatalog();
            if (catalog.length > 0) {
              yield* scanNowInternal({
                includeExternalSessions: true,
                includeCaches: true,
                runTriage: true,
                dryRun: input?.dryRun ?? true,
              }).pipe(Effect.ignore);
            }
          }
          return yield* runTier1Internal("manual", input?.dryRun);
        }),
      ),
  );

  return PivotArtifactCleanupService.of({
    getDashboard,
    getConfig: store.getConfig,
    updateConfig: store.updateConfig,
    listArtifacts,
    listCaches,
    scanNow,
    applyActions,
    runTier1,
    listQuarantine: store.listQuarantineEntries(),
    restoreQuarantine,
    purgeQuarantine,
    benchmarkModels,
    askProjectAgent,
    recordLiveRunArtifacts,
    onMilestoneCompleted,
  });
});

export const layer = Layer.effect(PivotArtifactCleanupService, make).pipe(
  Layer.provide(SecureRandom.layerWebCrypto),
);
