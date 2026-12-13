import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Durable storage for Pivot Smart Router evaluation, shadow A/B comparisons,
 * mistake-book few-shot exemplars, and gated LoRA training versions.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE pivot_router_decisions (
      id TEXT PRIMARY KEY,
      thread_id TEXT,
      turn_id TEXT,
      project_id TEXT,
      node_id TEXT,
      source TEXT NOT NULL,
      prompt_sanitized TEXT NOT NULL,
      prompt_chars INTEGER NOT NULL,
      attachment_count INTEGER NOT NULL DEFAULT 0,
      has_code_block INTEGER NOT NULL DEFAULT 0,
      turn_index INTEGER NOT NULL DEFAULT 0,
      router_engine TEXT NOT NULL,
      router_model TEXT,
      lora_version TEXT,
      predicted_tier TEXT NOT NULL,
      predicted_effort TEXT,
      confidence REAL,
      router_latency_ms INTEGER NOT NULL DEFAULT 0,
      fallback_used INTEGER NOT NULL DEFAULT 0,
      reason TEXT NOT NULL DEFAULT '',
      resolved_provider_id TEXT,
      resolved_model TEXT,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      reasoning_tokens INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      relative_cost_weight REAL NOT NULL DEFAULT 5,
      turn_duration_ms INTEGER NOT NULL DEFAULT 0,
      tool_error_count INTEGER NOT NULL DEFAULT 0,
      interrupted INTEGER NOT NULL DEFAULT 0,
      rework_triggered INTEGER NOT NULL DEFAULT 0,
      manual_override_to TEXT,
      inferred_outcome TEXT NOT NULL DEFAULT 'unknown',
      gold_tier TEXT,
      label_source TEXT,
      is_mistake_exemplar INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX pivot_router_decisions_created_idx
    ON pivot_router_decisions (created_at DESC)
  `;

  yield* sql`
    CREATE INDEX pivot_router_decisions_thread_idx
    ON pivot_router_decisions (thread_id, created_at DESC)
  `;

  yield* sql`
    CREATE INDEX pivot_router_decisions_mistake_idx
    ON pivot_router_decisions (is_mistake_exemplar, updated_at DESC)
  `;

  yield* sql`
    CREATE TABLE pivot_router_eval_runs (
      run_id TEXT PRIMARY KEY,
      sample_count INTEGER NOT NULL,
      utility_preference TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX pivot_router_eval_runs_created_idx
    ON pivot_router_eval_runs (created_at DESC)
  `;

  yield* sql`
    CREATE TABLE pivot_router_lora_versions (
      version_id TEXT PRIMARY KEY,
      base_preset TEXT NOT NULL,
      sample_count INTEGER NOT NULL,
      holdout_count INTEGER NOT NULL,
      status TEXT NOT NULL,
      holdout_utility REAL NOT NULL,
      baseline_utility REAL NOT NULL,
      holdout_under_route_rate REAL NOT NULL,
      baseline_under_route_rate REAL NOT NULL,
      active INTEGER NOT NULL DEFAULT 0,
      file_path TEXT,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX pivot_router_lora_versions_created_idx
    ON pivot_router_lora_versions (created_at DESC)
  `;
});
