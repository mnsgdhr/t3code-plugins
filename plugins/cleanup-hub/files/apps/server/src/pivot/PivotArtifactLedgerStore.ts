import {
  PivotArtifactCleanupError,
  type PivotArtifactLifecycle,
  type PivotArtifactSessionRef,
  type PivotArtifactSourceKind,
  type PivotArtifactVerdict,
  type PivotCleanupConfig,
  type PivotCleanupModelMode,
  type PivotCleanupRunSummary,
  type PivotCleanupUpdateConfigInput,
  type PivotExternalAgentKind,
  type PivotLocalRouterModelPreset,
  type PivotQuarantineEntry,
  type PivotQuarantineStatus,
  type PivotTrackedArtifact,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

export interface PivotExternalSessionIndexRow {
  readonly sessionKey: string;
  readonly agent: PivotExternalAgentKind;
  readonly sessionId: string;
  readonly sourceFile: string;
  readonly sourceMtimeMs: number;
  readonly sourceSize: number;
  readonly cwd: string | null;
  readonly title: string;
  readonly summary: string;
  readonly status: "active" | "completed" | "abandoned" | "unknown";
  readonly touchedPaths: ReadonlyArray<string>;
  readonly sessionTimestamp: string | null;
  readonly indexedAt: string;
}

export interface UpsertTrackedArtifactInput {
  readonly id: string;
  readonly pathKey: string;
  readonly filePath: string;
  readonly projectId: string | null;
  readonly projectRoot: string | null;
  readonly sizeBytes: number;
  readonly inGit: boolean;
  readonly gitDirty: boolean;
  readonly sourceKind: PivotArtifactSourceKind;
  readonly sourceAgent: string;
  readonly threadId: string | null;
  readonly externalSessionId: string | null;
  readonly iterationId: string | null;
  readonly sessionRef: PivotArtifactSessionRef | null;
  readonly lifecycle: PivotArtifactLifecycle;
  readonly verdict: PivotArtifactVerdict;
  readonly confidence: number;
  readonly reason: string;
  readonly safetyBlockers: ReadonlyArray<string>;
  readonly triageModelUsed: string | null;
  readonly incrementReference?: boolean | undefined;
  readonly lastUsedAt?: string | undefined;
  readonly nowIso: string;
  readonly triagedAt: string | null;
}

const DEFAULT_CONFIG_ID = "default";

const toStoreError = (detail: string, cause: unknown) =>
  new PivotArtifactCleanupError({
    message: `${detail}: ${cause instanceof Error ? cause.message : String(cause)}`,
  });

function encodeJsonSafe(value: unknown): string {
  return JSON.stringify(value);
}

function parseJsonArray<T>(raw: string | null | undefined, fallback: ReadonlyArray<T>): Array<T> {
  if (!raw) return [...fallback];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Array<T>) : [...fallback];
  } catch {
    return [...fallback];
  }
}

function parseSessionRef(raw: string | null | undefined): PivotArtifactSessionRef | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const rec = parsed as Record<string, unknown>;
    if (typeof rec.agent !== "string" || typeof rec.sessionId !== "string") return null;
    const status =
      rec.status === "active" ||
      rec.status === "completed" ||
      rec.status === "abandoned" ||
      rec.status === "unknown"
        ? rec.status
        : "unknown";
    return {
      agent: rec.agent,
      sessionId: rec.sessionId,
      title: typeof rec.title === "string" ? rec.title : "",
      summary: typeof rec.summary === "string" ? rec.summary : "",
      status,
      timestamp: typeof rec.timestamp === "string" ? rec.timestamp : null,
    };
  } catch {
    return null;
  }
}

function defaultPivotCleanupConfig(nowIso: string): PivotCleanupConfig {
  return {
    enabled: true,
    dryRunOnly: true,
    tier1AutoScheduleHours: 6,
    quarantineRetentionDays: 7,
    tier2StaleProjectDays: 14,
    modelMode: "hybrid_local_then_strong",
    providerInstanceId: null,
    modelSlug: null,
    localModelPreset: "qwen3-8b",
    confidenceThreshold: 0.9,
    scanRoots: [],
    externalAgents: ["codex", "antigravity", "pi"],
    updatedAt: nowIso,
  };
}

interface ConfigDbRow {
  readonly enabled: number;
  readonly dry_run_only: number;
  readonly tier1_auto_schedule_hours: number;
  readonly quarantine_retention_days: number;
  readonly tier2_stale_project_days: number;
  readonly model_mode: string;
  readonly provider_instance_id: string | null;
  readonly model_slug: string | null;
  readonly local_model_preset: string;
  readonly confidence_threshold: number;
  readonly scan_roots_json: string;
  readonly external_agents_json: string;
  readonly updated_at: string;
}

interface ArtifactDbRow {
  readonly id: string;
  readonly path_key: string;
  readonly file_path: string;
  readonly project_id: string | null;
  readonly project_root: string | null;
  readonly size_bytes: number;
  readonly in_git: number;
  readonly git_dirty: number;
  readonly source_kind: string;
  readonly source_agent: string;
  readonly thread_id: string | null;
  readonly external_session_id: string | null;
  readonly iteration_id: string | null;
  readonly session_ref_json: string | null;
  readonly lifecycle: string;
  readonly verdict: string;
  readonly confidence: number;
  readonly reason: string;
  readonly safety_blockers_json: string;
  readonly triage_model_used: string | null;
  readonly reference_count: number;
  readonly pinned: number;
  readonly first_seen_at: string;
  readonly last_used_at: string;
  readonly last_triaged_at: string | null;
  readonly updated_at: string;
}

interface ExternalSessionDbRow {
  readonly session_key: string;
  readonly agent: string;
  readonly session_id: string;
  readonly source_file: string;
  readonly source_mtime_ms: number;
  readonly source_size: number;
  readonly cwd: string | null;
  readonly title: string;
  readonly summary: string;
  readonly status: string;
  readonly touched_paths_json: string;
  readonly session_timestamp: string | null;
  readonly indexed_at: string;
}

interface QuarantineDbRow {
  readonly id: string;
  readonly original_path: string;
  readonly quarantine_path: string;
  readonly size_bytes: number;
  readonly reason: string;
  readonly source_agent: string;
  readonly status: string;
  readonly quarantined_at: string;
  readonly expires_at: string;
  readonly resolved_at: string | null;
}

interface RunDbRow {
  readonly id: string;
  readonly trigger: string;
  readonly dry_run: number;
  readonly tier1_scanned_count: number;
  readonly tier1_safe_delete_count: number;
  readonly tier1_needs_review_count: number;
  readonly tier1_quarantined_count: number;
  readonly tier1_bytes_freed: number;
  readonly tier2_cache_count: number;
  readonly tier2_reclaimable_bytes: number;
  readonly tier3_cache_count: number;
  readonly tier3_reclaimable_bytes: number;
  readonly model_used: string | null;
  readonly started_at: string;
  readonly finished_at: string;
  readonly error: string | null;
}

function mapArtifactRow(row: ArtifactDbRow): PivotTrackedArtifact {
  return {
    id: row.id,
    pathKey: row.path_key,
    filePath: row.file_path,
    projectId: row.project_id,
    projectRoot: row.project_root,
    sizeBytes: Math.max(0, Math.trunc(row.size_bytes)),
    inGit: row.in_git === 1,
    gitDirty: row.git_dirty === 1,
    sourceKind: (row.source_kind === "live_pivot" ||
    row.source_kind === "external_session" ||
    row.source_kind === "workspace_scan"
      ? row.source_kind
      : "workspace_scan") as PivotArtifactSourceKind,
    sourceAgent: row.source_agent,
    threadId: row.thread_id,
    externalSessionId: row.external_session_id,
    iterationId: row.iteration_id,
    sessionRef: parseSessionRef(row.session_ref_json),
    lifecycle: (row.lifecycle === "L0_ephemeral" ||
    row.lifecycle === "L1_daily" ||
    row.lifecycle === "L2_milestone" ||
    row.lifecycle === "L3_permanent"
      ? row.lifecycle
      : "L2_milestone") as PivotArtifactLifecycle,
    verdict: (row.verdict === "safe_delete" ||
    row.verdict === "must_keep" ||
    row.verdict === "needs_review"
      ? row.verdict
      : "needs_review") as PivotArtifactVerdict,
    confidence: Number.isFinite(row.confidence) ? row.confidence : 0.5,
    reason: row.reason,
    safetyBlockers: parseJsonArray<string>(row.safety_blockers_json, []),
    triageModelUsed: row.triage_model_used,
    referenceCount: Math.max(1, Math.trunc(row.reference_count)),
    pinned: row.pinned === 1,
    firstSeenAt: row.first_seen_at,
    lastUsedAt: row.last_used_at,
    lastTriagedAt: row.last_triaged_at,
    updatedAt: row.updated_at,
  };
}

function mapRunRow(row: RunDbRow): PivotCleanupRunSummary {
  return {
    id: row.id,
    trigger:
      row.trigger === "scheduled" ||
      row.trigger === "manual" ||
      row.trigger === "milestone" ||
      row.trigger === "scan"
        ? row.trigger
        : "manual",
    dryRun: row.dry_run === 1,
    tier1ScannedCount: Math.max(0, Math.trunc(row.tier1_scanned_count)),
    tier1SafeDeleteCount: Math.max(0, Math.trunc(row.tier1_safe_delete_count)),
    tier1NeedsReviewCount: Math.max(0, Math.trunc(row.tier1_needs_review_count)),
    tier1QuarantinedCount: Math.max(0, Math.trunc(row.tier1_quarantined_count)),
    tier1BytesFreed: Math.max(0, Math.trunc(row.tier1_bytes_freed)),
    tier2CacheCount: Math.max(0, Math.trunc(row.tier2_cache_count)),
    tier2ReclaimableBytes: Math.max(0, Math.trunc(row.tier2_reclaimable_bytes)),
    tier3CacheCount: Math.max(0, Math.trunc(row.tier3_cache_count)),
    tier3ReclaimableBytes: Math.max(0, Math.trunc(row.tier3_reclaimable_bytes)),
    modelUsed: row.model_used,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    error: row.error,
  };
}

export class PivotArtifactLedgerStore extends Context.Service<
  PivotArtifactLedgerStore,
  {
    readonly getConfig: Effect.Effect<PivotCleanupConfig, PivotArtifactCleanupError>;
    readonly updateConfig: (
      patch: PivotCleanupUpdateConfigInput,
    ) => Effect.Effect<PivotCleanupConfig, PivotArtifactCleanupError>;
    readonly getArtifactById: (
      id: string,
    ) => Effect.Effect<PivotTrackedArtifact | null, PivotArtifactCleanupError>;
    readonly getArtifactByPathKey: (
      pathKey: string,
    ) => Effect.Effect<PivotTrackedArtifact | null, PivotArtifactCleanupError>;
    readonly upsertArtifact: (
      input: UpsertTrackedArtifactInput,
    ) => Effect.Effect<PivotTrackedArtifact, PivotArtifactCleanupError>;
    readonly listArtifacts: (input?: {
      readonly verdict?: PivotArtifactVerdict | undefined;
      readonly lifecycle?: PivotArtifactLifecycle | undefined;
      readonly projectRoot?: string | undefined;
      readonly limit?: number | undefined;
    }) => Effect.Effect<ReadonlyArray<PivotTrackedArtifact>, PivotArtifactCleanupError>;
    readonly setArtifactLifecycle: (input: {
      readonly id: string;
      readonly lifecycle: PivotArtifactLifecycle;
      readonly verdict?: PivotArtifactVerdict | undefined;
      readonly reason?: string | undefined;
    }) => Effect.Effect<PivotTrackedArtifact | null, PivotArtifactCleanupError>;
    readonly setArtifactPinned: (input: {
      readonly id: string;
      readonly pinned: boolean;
    }) => Effect.Effect<PivotTrackedArtifact | null, PivotArtifactCleanupError>;
    readonly updateArtifactTriage: (input: {
      readonly id: string;
      readonly lifecycle: PivotArtifactLifecycle;
      readonly verdict: PivotArtifactVerdict;
      readonly confidence: number;
      readonly reason: string;
      readonly triageModelUsed: string;
    }) => Effect.Effect<PivotTrackedArtifact | null, PivotArtifactCleanupError>;
    readonly deleteArtifactById: (id: string) => Effect.Effect<void, PivotArtifactCleanupError>;
    readonly listExternalSessions: Effect.Effect<
      ReadonlyArray<PivotExternalSessionIndexRow>,
      PivotArtifactCleanupError
    >;
    readonly upsertExternalSession: (
      row: PivotExternalSessionIndexRow,
    ) => Effect.Effect<void, PivotArtifactCleanupError>;
    readonly countExternalSessions: Effect.Effect<number, PivotArtifactCleanupError>;
    readonly insertQuarantineEntry: (
      entry: PivotQuarantineEntry,
    ) => Effect.Effect<void, PivotArtifactCleanupError>;
    readonly listQuarantineEntries: (
      status?: PivotQuarantineStatus,
    ) => Effect.Effect<ReadonlyArray<PivotQuarantineEntry>, PivotArtifactCleanupError>;
    readonly getQuarantineEntryById: (
      id: string,
    ) => Effect.Effect<PivotQuarantineEntry | null, PivotArtifactCleanupError>;
    readonly updateQuarantineStatus: (input: {
      readonly id: string;
      readonly status: PivotQuarantineStatus;
      readonly resolvedAt: string;
    }) => Effect.Effect<void, PivotArtifactCleanupError>;
    readonly insertCleanupRun: (
      run: PivotCleanupRunSummary,
    ) => Effect.Effect<void, PivotArtifactCleanupError>;
    readonly listRecentRuns: (
      limit?: number,
    ) => Effect.Effect<ReadonlyArray<PivotCleanupRunSummary>, PivotArtifactCleanupError>;
  }
>()("t3/pivot/PivotArtifactLedgerStore") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const getConfig = Effect.gen(function* () {
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const rows = yield* sql<ConfigDbRow>`
      SELECT enabled, dry_run_only, tier1_auto_schedule_hours, quarantine_retention_days,
             tier2_stale_project_days, model_mode, provider_instance_id, model_slug,
             local_model_preset, confidence_threshold, scan_roots_json, external_agents_json,
             updated_at
      FROM pivot_artifact_cleanup_config
      WHERE config_id = ${DEFAULT_CONFIG_ID}
      LIMIT 1
    `.pipe(Effect.mapError((cause) => toStoreError("Failed to read cleanup config", cause)));

    const row = rows[0];
    if (!row) return defaultPivotCleanupConfig(nowIso);
    const modelMode: PivotCleanupModelMode =
      row.model_mode === "custom_provider" ||
      row.model_mode === "local_small" ||
      row.model_mode === "hybrid_local_then_strong" ||
      row.model_mode === "auto_strongest"
        ? row.model_mode
        : "hybrid_local_then_strong";
    const localModelPreset: PivotLocalRouterModelPreset =
      row.local_model_preset === "qwen3-4b-instruct" ? "qwen3-4b-instruct" : "qwen3-8b";
    return {
      enabled: row.enabled === 1,
      dryRunOnly: row.dry_run_only === 1,
      tier1AutoScheduleHours: Math.max(1, Math.trunc(row.tier1_auto_schedule_hours)),
      quarantineRetentionDays: Math.max(1, Math.trunc(row.quarantine_retention_days)),
      tier2StaleProjectDays: Math.max(1, Math.trunc(row.tier2_stale_project_days)),
      modelMode,
      providerInstanceId: row.provider_instance_id,
      modelSlug: row.model_slug,
      localModelPreset,
      confidenceThreshold: Number.isFinite(row.confidence_threshold)
        ? row.confidence_threshold
        : 0.9,
      scanRoots: parseJsonArray<string>(row.scan_roots_json, []),
      externalAgents: parseJsonArray<PivotExternalAgentKind>(row.external_agents_json, [
        "codex",
        "antigravity",
        "pi",
      ]),
      updatedAt: row.updated_at,
    } satisfies PivotCleanupConfig;
  }).pipe(Effect.withSpan("PivotArtifactLedgerStore.getConfig"));

  const updateConfig = Effect.fn("PivotArtifactLedgerStore.updateConfig")(function* (
    patch: PivotCleanupUpdateConfigInput,
  ) {
    const current = yield* getConfig;
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const next: PivotCleanupConfig = {
      enabled: patch.enabled ?? current.enabled,
      dryRunOnly: patch.dryRunOnly ?? current.dryRunOnly,
      tier1AutoScheduleHours: patch.tier1AutoScheduleHours ?? current.tier1AutoScheduleHours,
      quarantineRetentionDays: patch.quarantineRetentionDays ?? current.quarantineRetentionDays,
      tier2StaleProjectDays: patch.tier2StaleProjectDays ?? current.tier2StaleProjectDays,
      modelMode: patch.modelMode ?? current.modelMode,
      providerInstanceId:
        patch.providerInstanceId !== undefined
          ? patch.providerInstanceId
          : current.providerInstanceId,
      modelSlug: patch.modelSlug !== undefined ? patch.modelSlug : current.modelSlug,
      localModelPreset: patch.localModelPreset ?? current.localModelPreset,
      confidenceThreshold: patch.confidenceThreshold ?? current.confidenceThreshold,
      scanRoots: patch.scanRoots !== undefined ? [...patch.scanRoots] : current.scanRoots,
      externalAgents:
        patch.externalAgents !== undefined ? [...patch.externalAgents] : current.externalAgents,
      updatedAt: nowIso,
    };

    yield* sql`
      INSERT INTO pivot_artifact_cleanup_config (
        config_id, enabled, dry_run_only, tier1_auto_schedule_hours, quarantine_retention_days,
        tier2_stale_project_days, model_mode, provider_instance_id, model_slug,
        local_model_preset, confidence_threshold, scan_roots_json, external_agents_json, updated_at
      ) VALUES (
        ${DEFAULT_CONFIG_ID},
        ${next.enabled ? 1 : 0},
        ${next.dryRunOnly ? 1 : 0},
        ${next.tier1AutoScheduleHours},
        ${next.quarantineRetentionDays},
        ${next.tier2StaleProjectDays},
        ${next.modelMode},
        ${next.providerInstanceId},
        ${next.modelSlug},
        ${next.localModelPreset},
        ${next.confidenceThreshold},
        ${encodeJsonSafe(next.scanRoots)},
        ${encodeJsonSafe(next.externalAgents)},
        ${next.updatedAt}
      )
      ON CONFLICT(config_id) DO UPDATE SET
        enabled = excluded.enabled,
        dry_run_only = excluded.dry_run_only,
        tier1_auto_schedule_hours = excluded.tier1_auto_schedule_hours,
        quarantine_retention_days = excluded.quarantine_retention_days,
        tier2_stale_project_days = excluded.tier2_stale_project_days,
        model_mode = excluded.model_mode,
        provider_instance_id = excluded.provider_instance_id,
        model_slug = excluded.model_slug,
        local_model_preset = excluded.local_model_preset,
        confidence_threshold = excluded.confidence_threshold,
        scan_roots_json = excluded.scan_roots_json,
        external_agents_json = excluded.external_agents_json,
        updated_at = excluded.updated_at
    `.pipe(Effect.mapError((cause) => toStoreError("Failed to save cleanup config", cause)));

    return next;
  });

  const getArtifactById = Effect.fn("PivotArtifactLedgerStore.getArtifactById")(function* (
    id: string,
  ) {
    const rows = yield* sql<ArtifactDbRow>`
      SELECT * FROM pivot_artifact_ledger WHERE id = ${id} LIMIT 1
    `.pipe(Effect.mapError((cause) => toStoreError("Failed to read artifact", cause)));
    return rows[0] ? mapArtifactRow(rows[0]) : null;
  });

  const getArtifactByPathKey = Effect.fn("PivotArtifactLedgerStore.getArtifactByPathKey")(
    function* (pathKey: string) {
      const rows = yield* sql<ArtifactDbRow>`
        SELECT * FROM pivot_artifact_ledger WHERE path_key = ${pathKey} LIMIT 1
      `.pipe(Effect.mapError((cause) => toStoreError("Failed to read artifact by path", cause)));
      return rows[0] ? mapArtifactRow(rows[0]) : null;
    },
  );

  const upsertArtifact = Effect.fn("PivotArtifactLedgerStore.upsertArtifact")(function* (
    input: UpsertTrackedArtifactInput,
  ) {
    const existing = yield* getArtifactByPathKey(input.pathKey);
    const id = existing?.id ?? input.id;
    const pinned = existing?.pinned ?? false;
    const referenceCount = existing
      ? existing.referenceCount + (input.incrementReference ? 1 : 0)
      : 1;
    // Pinned records always stay permanent/must_keep regardless of automated triage.
    const lifecycle: PivotArtifactLifecycle = pinned ? "L3_permanent" : input.lifecycle;
    const verdict: PivotArtifactVerdict = pinned ? "must_keep" : input.verdict;
    const reason = pinned ? existing?.reason || "Pinned by user" : input.reason;
    const firstSeenAt = existing?.firstSeenAt ?? input.nowIso;

    yield* sql`
      INSERT INTO pivot_artifact_ledger (
        id, path_key, file_path, project_id, project_root, size_bytes, in_git, git_dirty,
        source_kind, source_agent, thread_id, external_session_id, iteration_id,
        session_ref_json, lifecycle, verdict, confidence, reason, safety_blockers_json,
        triage_model_used, reference_count, pinned, first_seen_at, last_used_at,
        last_triaged_at, updated_at
      ) VALUES (
        ${id},
        ${input.pathKey},
        ${input.filePath},
        ${input.projectId},
        ${input.projectRoot},
        ${Math.max(0, Math.trunc(input.sizeBytes))},
        ${input.inGit ? 1 : 0},
        ${input.gitDirty ? 1 : 0},
        ${input.sourceKind},
        ${input.sourceAgent},
        ${input.threadId ?? existing?.threadId ?? null},
        ${input.externalSessionId ?? existing?.externalSessionId ?? null},
        ${input.iterationId ?? existing?.iterationId ?? null},
        ${input.sessionRef ? encodeJsonSafe(input.sessionRef) : existing?.sessionRef ? encodeJsonSafe(existing.sessionRef) : null},
        ${lifecycle},
        ${verdict},
        ${input.confidence},
        ${reason},
        ${encodeJsonSafe(input.safetyBlockers)},
        ${input.triageModelUsed ?? existing?.triageModelUsed ?? null},
        ${referenceCount},
        ${pinned ? 1 : 0},
        ${firstSeenAt},
        ${input.lastUsedAt ?? input.nowIso},
        ${input.triagedAt ?? existing?.lastTriagedAt ?? null},
        ${input.nowIso}
      )
      ON CONFLICT(path_key) DO UPDATE SET
        file_path = excluded.file_path,
        project_id = COALESCE(excluded.project_id, pivot_artifact_ledger.project_id),
        project_root = COALESCE(excluded.project_root, pivot_artifact_ledger.project_root),
        size_bytes = excluded.size_bytes,
        in_git = excluded.in_git,
        git_dirty = excluded.git_dirty,
        source_kind = excluded.source_kind,
        source_agent = excluded.source_agent,
        thread_id = COALESCE(excluded.thread_id, pivot_artifact_ledger.thread_id),
        external_session_id = COALESCE(excluded.external_session_id, pivot_artifact_ledger.external_session_id),
        iteration_id = COALESCE(excluded.iteration_id, pivot_artifact_ledger.iteration_id),
        session_ref_json = COALESCE(excluded.session_ref_json, pivot_artifact_ledger.session_ref_json),
        lifecycle = excluded.lifecycle,
        verdict = excluded.verdict,
        confidence = excluded.confidence,
        reason = excluded.reason,
        safety_blockers_json = excluded.safety_blockers_json,
        triage_model_used = COALESCE(excluded.triage_model_used, pivot_artifact_ledger.triage_model_used),
        reference_count = excluded.reference_count,
        last_used_at = excluded.last_used_at,
        last_triaged_at = COALESCE(excluded.last_triaged_at, pivot_artifact_ledger.last_triaged_at),
        updated_at = excluded.updated_at
    `.pipe(Effect.mapError((cause) => toStoreError("Failed to upsert artifact", cause)));

    const saved = yield* getArtifactById(id);
    if (!saved) {
      return yield* new PivotArtifactCleanupError({ message: "Failed to reload saved artifact." });
    }
    return saved;
  });

  const listArtifacts = Effect.fn("PivotArtifactLedgerStore.listArtifacts")(function* (input?: {
    readonly verdict?: PivotArtifactVerdict | undefined;
    readonly lifecycle?: PivotArtifactLifecycle | undefined;
    readonly projectRoot?: string | undefined;
    readonly limit?: number | undefined;
  }) {
    const limit = Math.min(500, Math.max(1, input?.limit ?? 250));
    const verdict = input?.verdict ?? null;
    const lifecycle = input?.lifecycle ?? null;
    const projectRoot = input?.projectRoot ?? null;
    const rows = yield* sql<ArtifactDbRow>`
      SELECT * FROM pivot_artifact_ledger
      WHERE (${verdict} IS NULL OR verdict = ${verdict})
        AND (${lifecycle} IS NULL OR lifecycle = ${lifecycle})
        AND (${projectRoot} IS NULL OR project_root = ${projectRoot})
      ORDER BY
        size_bytes DESC,
        updated_at DESC
      LIMIT ${limit}
    `.pipe(Effect.mapError((cause) => toStoreError("Failed to list artifacts", cause)));
    return rows.map(mapArtifactRow);
  });

  const setArtifactLifecycle = Effect.fn("PivotArtifactLedgerStore.setArtifactLifecycle")(
    function* (input: {
      readonly id: string;
      readonly lifecycle: PivotArtifactLifecycle;
      readonly verdict?: PivotArtifactVerdict | undefined;
      readonly reason?: string | undefined;
    }) {
      const existing = yield* getArtifactById(input.id);
      if (!existing) return null;
      const nowIso = DateTime.formatIso(yield* DateTime.now);
      const nextVerdict: PivotArtifactVerdict =
        input.verdict ?? (input.lifecycle === "L3_permanent" ? "must_keep" : existing.verdict);
      const nextPinned = input.lifecycle === "L3_permanent" ? true : existing.pinned;
      const nextReason = input.reason ?? existing.reason;
      yield* sql`
        UPDATE pivot_artifact_ledger
        SET lifecycle = ${input.lifecycle},
            verdict = ${nextVerdict},
            pinned = ${nextPinned ? 1 : 0},
            reason = ${nextReason},
            updated_at = ${nowIso}
        WHERE id = ${input.id}
      `.pipe(
        Effect.mapError((cause) => toStoreError("Failed to update artifact lifecycle", cause)),
      );
      return yield* getArtifactById(input.id);
    },
  );

  const setArtifactPinned = Effect.fn("PivotArtifactLedgerStore.setArtifactPinned")(
    function* (input: { readonly id: string; readonly pinned: boolean }) {
      const existing = yield* getArtifactById(input.id);
      if (!existing) return null;
      const nowIso = DateTime.formatIso(yield* DateTime.now);
      const nextLifecycle: PivotArtifactLifecycle = input.pinned
        ? "L3_permanent"
        : existing.lifecycle === "L3_permanent"
          ? "L2_milestone"
          : existing.lifecycle;
      const nextVerdict: PivotArtifactVerdict = input.pinned ? "must_keep" : "needs_review";
      yield* sql`
        UPDATE pivot_artifact_ledger
        SET pinned = ${input.pinned ? 1 : 0},
            lifecycle = ${nextLifecycle},
            verdict = ${nextVerdict},
            updated_at = ${nowIso}
        WHERE id = ${input.id}
      `.pipe(Effect.mapError((cause) => toStoreError("Failed to toggle artifact pin", cause)));
      return yield* getArtifactById(input.id);
    },
  );

  const updateArtifactTriage = Effect.fn("PivotArtifactLedgerStore.updateArtifactTriage")(
    function* (input: {
      readonly id: string;
      readonly lifecycle: PivotArtifactLifecycle;
      readonly verdict: PivotArtifactVerdict;
      readonly confidence: number;
      readonly reason: string;
      readonly triageModelUsed: string;
    }) {
      const existing = yield* getArtifactById(input.id);
      if (!existing) return null;
      const nowIso = DateTime.formatIso(yield* DateTime.now);
      yield* sql`
        UPDATE pivot_artifact_ledger
        SET lifecycle = ${input.lifecycle},
            verdict = ${input.verdict},
            confidence = ${input.confidence},
            reason = ${input.reason},
            triage_model_used = ${input.triageModelUsed},
            last_triaged_at = ${nowIso},
            updated_at = ${nowIso}
        WHERE id = ${input.id}
      `.pipe(Effect.mapError((cause) => toStoreError("Failed to update artifact triage", cause)));
      return yield* getArtifactById(input.id);
    },
  );

  const deleteArtifactById = Effect.fn("PivotArtifactLedgerStore.deleteArtifactById")(function* (
    id: string,
  ) {
    yield* sql`DELETE FROM pivot_artifact_ledger WHERE id = ${id}`.pipe(
      Effect.mapError((cause) => toStoreError("Failed to delete artifact row", cause)),
    );
  });

  const listExternalSessions = Effect.gen(function* () {
    const rows = yield* sql<ExternalSessionDbRow>`
      SELECT * FROM pivot_external_sessions_index
      ORDER BY COALESCE(session_timestamp, indexed_at) DESC
    `.pipe(Effect.mapError((cause) => toStoreError("Failed to list external sessions", cause)));
    return rows.map((row): PivotExternalSessionIndexRow => {
      const status: PivotExternalSessionIndexRow["status"] =
        row.status === "active" ||
        row.status === "completed" ||
        row.status === "abandoned" ||
        row.status === "unknown"
          ? row.status
          : "unknown";
      return {
        sessionKey: row.session_key,
        agent: (row.agent === "codex" || row.agent === "antigravity" || row.agent === "pi"
          ? row.agent
          : "codex") as PivotExternalAgentKind,
        sessionId: row.session_id,
        sourceFile: row.source_file,
        sourceMtimeMs: row.source_mtime_ms,
        sourceSize: row.source_size,
        cwd: row.cwd,
        title: row.title,
        summary: row.summary,
        status,
        touchedPaths: parseJsonArray<string>(row.touched_paths_json, []),
        sessionTimestamp: row.session_timestamp,
        indexedAt: row.indexed_at,
      };
    });
  }).pipe(Effect.withSpan("PivotArtifactLedgerStore.listExternalSessions"));

  const upsertExternalSession = Effect.fn("PivotArtifactLedgerStore.upsertExternalSession")(
    function* (row: PivotExternalSessionIndexRow) {
      yield* sql`
        INSERT INTO pivot_external_sessions_index (
          session_key, agent, session_id, source_file, source_mtime_ms, source_size,
          cwd, title, summary, status, touched_paths_json, session_timestamp, indexed_at
        ) VALUES (
          ${row.sessionKey},
          ${row.agent},
          ${row.sessionId},
          ${row.sourceFile},
          ${Math.trunc(row.sourceMtimeMs)},
          ${Math.trunc(row.sourceSize)},
          ${row.cwd},
          ${row.title},
          ${row.summary},
          ${row.status},
          ${encodeJsonSafe(row.touchedPaths)},
          ${row.sessionTimestamp},
          ${row.indexedAt}
        )
        ON CONFLICT(session_key) DO UPDATE SET
          source_file = excluded.source_file,
          source_mtime_ms = excluded.source_mtime_ms,
          source_size = excluded.source_size,
          cwd = excluded.cwd,
          title = excluded.title,
          summary = excluded.summary,
          status = excluded.status,
          touched_paths_json = excluded.touched_paths_json,
          session_timestamp = excluded.session_timestamp,
          indexed_at = excluded.indexed_at
      `.pipe(Effect.mapError((cause) => toStoreError("Failed to upsert external session", cause)));
    },
  );

  const countExternalSessions = Effect.gen(function* () {
    const rows = yield* sql<{ readonly count: number }>`
      SELECT COUNT(*) AS count FROM pivot_external_sessions_index
    `.pipe(Effect.mapError((cause) => toStoreError("Failed to count external sessions", cause)));
    return rows[0]?.count ?? 0;
  }).pipe(Effect.withSpan("PivotArtifactLedgerStore.countExternalSessions"));

  const insertQuarantineEntry = Effect.fn("PivotArtifactLedgerStore.insertQuarantineEntry")(
    function* (entry: PivotQuarantineEntry) {
      yield* sql`
        INSERT INTO pivot_cleanup_quarantine (
          id, original_path, quarantine_path, size_bytes, reason, source_agent,
          status, quarantined_at, expires_at, resolved_at
        ) VALUES (
          ${entry.id},
          ${entry.originalPath},
          ${entry.quarantinePath},
          ${Math.max(0, Math.trunc(entry.sizeBytes))},
          ${entry.reason},
          ${entry.sourceAgent},
          ${entry.status},
          ${entry.quarantinedAt},
          ${entry.expiresAt},
          ${entry.resolvedAt}
        )
      `.pipe(Effect.mapError((cause) => toStoreError("Failed to insert quarantine entry", cause)));
    },
  );

  const listQuarantineEntries = Effect.fn("PivotArtifactLedgerStore.listQuarantineEntries")(
    function* (status?: PivotQuarantineStatus) {
      const target = status ?? null;
      const rows = yield* sql<QuarantineDbRow>`
        SELECT * FROM pivot_cleanup_quarantine
        WHERE (${target} IS NULL OR status = ${target})
        ORDER BY quarantined_at DESC
        LIMIT 300
      `.pipe(Effect.mapError((cause) => toStoreError("Failed to list quarantine entries", cause)));
      return rows.map((row) => ({
        id: row.id,
        originalPath: row.original_path,
        quarantinePath: row.quarantine_path,
        sizeBytes: Math.max(0, Math.trunc(row.size_bytes)),
        reason: row.reason,
        sourceAgent: row.source_agent,
        status: (row.status === "quarantined" ||
        row.status === "restored" ||
        row.status === "purged"
          ? row.status
          : "quarantined") as PivotQuarantineStatus,
        quarantinedAt: row.quarantined_at,
        expiresAt: row.expires_at,
        resolvedAt: row.resolved_at,
      }));
    },
  );

  const getQuarantineEntryById = Effect.fn("PivotArtifactLedgerStore.getQuarantineEntryById")(
    function* (id: string) {
      const rows = yield* sql<QuarantineDbRow>`
        SELECT * FROM pivot_cleanup_quarantine WHERE id = ${id} LIMIT 1
      `.pipe(Effect.mapError((cause) => toStoreError("Failed to read quarantine entry", cause)));
      const row = rows[0];
      if (!row) return null;
      return {
        id: row.id,
        originalPath: row.original_path,
        quarantinePath: row.quarantine_path,
        sizeBytes: Math.max(0, Math.trunc(row.size_bytes)),
        reason: row.reason,
        sourceAgent: row.source_agent,
        status: (row.status === "quarantined" ||
        row.status === "restored" ||
        row.status === "purged"
          ? row.status
          : "quarantined") as PivotQuarantineStatus,
        quarantinedAt: row.quarantined_at,
        expiresAt: row.expires_at,
        resolvedAt: row.resolved_at,
      } satisfies PivotQuarantineEntry;
    },
  );

  const updateQuarantineStatus = Effect.fn("PivotArtifactLedgerStore.updateQuarantineStatus")(
    function* (input: {
      readonly id: string;
      readonly status: PivotQuarantineStatus;
      readonly resolvedAt: string;
    }) {
      yield* sql`
        UPDATE pivot_cleanup_quarantine
        SET status = ${input.status}, resolved_at = ${input.resolvedAt}
        WHERE id = ${input.id}
      `.pipe(Effect.mapError((cause) => toStoreError("Failed to update quarantine status", cause)));
    },
  );

  const insertCleanupRun = Effect.fn("PivotArtifactLedgerStore.insertCleanupRun")(function* (
    run: PivotCleanupRunSummary,
  ) {
    yield* sql`
      INSERT INTO pivot_cleanup_runs (
        id, trigger, dry_run, tier1_scanned_count, tier1_safe_delete_count,
        tier1_needs_review_count, tier1_quarantined_count, tier1_bytes_freed,
        tier2_cache_count, tier2_reclaimable_bytes, tier3_cache_count,
        tier3_reclaimable_bytes, model_used, started_at, finished_at, error
      ) VALUES (
        ${run.id},
        ${run.trigger},
        ${run.dryRun ? 1 : 0},
        ${run.tier1ScannedCount},
        ${run.tier1SafeDeleteCount},
        ${run.tier1NeedsReviewCount},
        ${run.tier1QuarantinedCount},
        ${run.tier1BytesFreed},
        ${run.tier2CacheCount},
        ${run.tier2ReclaimableBytes},
        ${run.tier3CacheCount},
        ${run.tier3ReclaimableBytes},
        ${run.modelUsed},
        ${run.startedAt},
        ${run.finishedAt},
        ${run.error}
      )
    `.pipe(Effect.mapError((cause) => toStoreError("Failed to save cleanup run", cause)));
  });

  const listRecentRuns = Effect.fn("PivotArtifactLedgerStore.listRecentRuns")(function* (
    limit = 20,
  ) {
    const safeLimit = Math.min(100, Math.max(1, limit));
    const rows = yield* sql<RunDbRow>`
      SELECT * FROM pivot_cleanup_runs
      ORDER BY started_at DESC
      LIMIT ${safeLimit}
    `.pipe(Effect.mapError((cause) => toStoreError("Failed to list cleanup runs", cause)));
    return rows.map(mapRunRow);
  });

  return PivotArtifactLedgerStore.of({
    getConfig,
    updateConfig,
    getArtifactById,
    getArtifactByPathKey,
    upsertArtifact,
    listArtifacts,
    setArtifactLifecycle,
    setArtifactPinned,
    updateArtifactTriage,
    deleteArtifactById,
    listExternalSessions,
    upsertExternalSession,
    countExternalSessions,
    insertQuarantineEntry,
    listQuarantineEntries,
    getQuarantineEntryById,
    updateQuarantineStatus,
    insertCleanupRun,
    listRecentRuns,
  });
});

export const layer = Layer.effect(PivotArtifactLedgerStore, make);
