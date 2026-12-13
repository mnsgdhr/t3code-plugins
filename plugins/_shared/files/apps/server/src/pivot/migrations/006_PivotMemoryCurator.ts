import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Durable configuration and audit history for the autonomous Experience Curator Agent.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE pivot_memory_curator_config (
      config_id TEXT PRIMARY KEY,
      auto_curate_enabled INTEGER NOT NULL DEFAULT 1,
      auto_promote_skills INTEGER NOT NULL DEFAULT 0,
      selection_mode TEXT NOT NULL DEFAULT 'auto_strongest',
      provider_instance_id TEXT,
      model_slug TEXT,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE TABLE pivot_memory_curator_runs (
      run_id TEXT PRIMARY KEY,
      trigger TEXT NOT NULL,
      agent_label TEXT NOT NULL,
      analyzed_count INTEGER NOT NULL DEFAULT 0,
      adopted_count INTEGER NOT NULL DEFAULT 0,
      merged_count INTEGER NOT NULL DEFAULT 0,
      rejected_count INTEGER NOT NULL DEFAULT 0,
      promoted_skill_count INTEGER NOT NULL DEFAULT 0,
      summary TEXT NOT NULL,
      decisions_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX pivot_memory_curator_runs_created_idx
    ON pivot_memory_curator_runs (created_at DESC)
  `;
});
