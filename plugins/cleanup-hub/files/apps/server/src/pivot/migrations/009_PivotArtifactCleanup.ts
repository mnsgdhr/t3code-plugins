import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Durable tables for Pivot three-tier artifact lifecycle governance,
 * external agent session indexing, quarantine trash, and cleanup runs.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE pivot_artifact_cleanup_config (
      config_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 1,
      dry_run_only INTEGER NOT NULL DEFAULT 1,
      tier1_auto_schedule_hours INTEGER NOT NULL DEFAULT 6,
      quarantine_retention_days INTEGER NOT NULL DEFAULT 7,
      tier2_stale_project_days INTEGER NOT NULL DEFAULT 14,
      model_mode TEXT NOT NULL DEFAULT 'hybrid_local_then_strong',
      provider_instance_id TEXT,
      model_slug TEXT,
      local_model_preset TEXT NOT NULL DEFAULT 'qwen3-8b',
      confidence_threshold REAL NOT NULL DEFAULT 0.9,
      scan_roots_json TEXT NOT NULL DEFAULT '[]',
      external_agents_json TEXT NOT NULL DEFAULT '["codex","antigravity","pi"]',
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE TABLE pivot_artifact_ledger (
      id TEXT PRIMARY KEY,
      path_key TEXT NOT NULL UNIQUE,
      file_path TEXT NOT NULL,
      project_id TEXT,
      project_root TEXT,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      in_git INTEGER NOT NULL DEFAULT 0,
      git_dirty INTEGER NOT NULL DEFAULT 0,
      source_kind TEXT NOT NULL DEFAULT 'workspace_scan',
      source_agent TEXT NOT NULL DEFAULT 'unknown',
      thread_id TEXT,
      external_session_id TEXT,
      iteration_id TEXT,
      session_ref_json TEXT,
      lifecycle TEXT NOT NULL DEFAULT 'L2_milestone',
      verdict TEXT NOT NULL DEFAULT 'needs_review',
      confidence REAL NOT NULL DEFAULT 0.5,
      reason TEXT NOT NULL DEFAULT '',
      safety_blockers_json TEXT NOT NULL DEFAULT '[]',
      triage_model_used TEXT,
      reference_count INTEGER NOT NULL DEFAULT 1,
      pinned INTEGER NOT NULL DEFAULT 0,
      first_seen_at TEXT NOT NULL,
      last_used_at TEXT NOT NULL,
      last_triaged_at TEXT,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX pivot_artifact_ledger_verdict_idx
    ON pivot_artifact_ledger (verdict, size_bytes DESC)
  `;

  yield* sql`
    CREATE INDEX pivot_artifact_ledger_project_idx
    ON pivot_artifact_ledger (project_root, lifecycle)
  `;

  yield* sql`
    CREATE TABLE pivot_external_sessions_index (
      session_key TEXT PRIMARY KEY,
      agent TEXT NOT NULL,
      session_id TEXT NOT NULL,
      source_file TEXT NOT NULL,
      source_mtime_ms INTEGER NOT NULL,
      source_size INTEGER NOT NULL,
      cwd TEXT,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'unknown',
      touched_paths_json TEXT NOT NULL DEFAULT '[]',
      session_timestamp TEXT,
      indexed_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX pivot_external_sessions_agent_idx
    ON pivot_external_sessions_index (agent, session_timestamp DESC)
  `;

  yield* sql`
    CREATE TABLE pivot_cleanup_quarantine (
      id TEXT PRIMARY KEY,
      original_path TEXT NOT NULL,
      quarantine_path TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      reason TEXT NOT NULL DEFAULT '',
      source_agent TEXT NOT NULL DEFAULT 'unknown',
      status TEXT NOT NULL DEFAULT 'quarantined',
      quarantined_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      resolved_at TEXT
    )
  `;

  yield* sql`
    CREATE INDEX pivot_cleanup_quarantine_status_idx
    ON pivot_cleanup_quarantine (status, expires_at ASC)
  `;

  yield* sql`
    CREATE TABLE pivot_cleanup_runs (
      id TEXT PRIMARY KEY,
      trigger TEXT NOT NULL,
      dry_run INTEGER NOT NULL DEFAULT 1,
      tier1_scanned_count INTEGER NOT NULL DEFAULT 0,
      tier1_safe_delete_count INTEGER NOT NULL DEFAULT 0,
      tier1_needs_review_count INTEGER NOT NULL DEFAULT 0,
      tier1_quarantined_count INTEGER NOT NULL DEFAULT 0,
      tier1_bytes_freed INTEGER NOT NULL DEFAULT 0,
      tier2_cache_count INTEGER NOT NULL DEFAULT 0,
      tier2_reclaimable_bytes INTEGER NOT NULL DEFAULT 0,
      tier3_cache_count INTEGER NOT NULL DEFAULT 0,
      tier3_reclaimable_bytes INTEGER NOT NULL DEFAULT 0,
      model_used TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT NOT NULL,
      error TEXT
    )
  `;

  yield* sql`
    CREATE INDEX pivot_cleanup_runs_started_idx
    ON pivot_cleanup_runs (started_at DESC)
  `;
});
