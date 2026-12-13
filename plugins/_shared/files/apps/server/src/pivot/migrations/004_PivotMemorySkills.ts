import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Durable unified 3-tier memory store + FTS5 index + central skill metadata table.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE pivot_memories (
      memory_id TEXT PRIMARY KEY,
      scope TEXT NOT NULL,
      project_id TEXT,
      tier TEXT NOT NULL,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      status TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0,
      confidence REAL NOT NULL DEFAULT 1.0,
      source_thread_id TEXT,
      source_message_id TEXT,
      hit_count INTEGER NOT NULL DEFAULT 0,
      last_used_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX pivot_memories_scope_proj_status_idx
    ON pivot_memories (scope, project_id, status)
  `;

  yield* sql`
    CREATE INDEX pivot_memories_updated_idx
    ON pivot_memories (updated_at DESC)
  `;

  yield* sql`
    CREATE VIRTUAL TABLE IF NOT EXISTS pivot_memories_fts USING fts5(
      memory_id UNINDEXED,
      title,
      content,
      tokenize = 'unicode61'
    )
  `.pipe(
    Effect.catchIf(
      (cause) =>
        Predicate.hasProperty(cause.reason.cause, "errcode") && cause.reason.cause.errcode === 1,
      (cause) =>
        Effect.logWarning("Pivot memory FTS5 index unavailable; falling back to scan.", cause),
    ),
  );

  yield* sql`
    CREATE TABLE pivot_skill_meta (
      skill_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      scope TEXT NOT NULL,
      project_id TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      auto_match INTEGER NOT NULL DEFAULT 1,
      tags_json TEXT NOT NULL DEFAULT '[]',
      synced_targets_json TEXT NOT NULL DEFAULT '[]',
      usage_count INTEGER NOT NULL DEFAULT 0,
      last_used_at TEXT,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX pivot_skill_meta_name_scope_idx
    ON pivot_skill_meta (name, scope, project_id)
  `;
});
