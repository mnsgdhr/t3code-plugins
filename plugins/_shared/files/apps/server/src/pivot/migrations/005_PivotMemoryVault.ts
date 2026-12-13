import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Expand pivot_memories into a full Dual-Track Memory Vault (dated MD archives,
 * source-agent provenance, summaries/tags, distillation lineage, skill promotion)
 * and upgrade FTS5 index coverage.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`ALTER TABLE pivot_memories ADD COLUMN summary TEXT NOT NULL DEFAULT ''`;
  yield* sql`ALTER TABLE pivot_memories ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'`;
  yield* sql`ALTER TABLE pivot_memories ADD COLUMN project_name TEXT`;
  yield* sql`ALTER TABLE pivot_memories ADD COLUMN source_agent TEXT NOT NULL DEFAULT 'pivot'`;
  yield* sql`ALTER TABLE pivot_memories ADD COLUMN source_path TEXT`;
  yield* sql`ALTER TABLE pivot_memories ADD COLUMN archive_path TEXT`;
  yield* sql`ALTER TABLE pivot_memories ADD COLUMN recorded_at TEXT`;
  yield* sql`ALTER TABLE pivot_memories ADD COLUMN distilled_from_ids_json TEXT NOT NULL DEFAULT '[]'`;
  yield* sql`ALTER TABLE pivot_memories ADD COLUMN promoted_skill_name TEXT`;

  yield* sql`UPDATE pivot_memories SET recorded_at = created_at WHERE recorded_at IS NULL`;

  yield* sql`
    CREATE INDEX pivot_memories_recorded_idx
    ON pivot_memories (recorded_at DESC)
  `;

  yield* sql`
    CREATE INDEX pivot_memories_source_path_idx
    ON pivot_memories (source_path)
  `;

  yield* sql`DROP TABLE IF EXISTS pivot_memories_fts`.pipe(
    Effect.andThen(
      sql`
        CREATE VIRTUAL TABLE IF NOT EXISTS pivot_memories_fts USING fts5(
          memory_id UNINDEXED,
          title,
          summary,
          content,
          tags,
          project_name,
          tokenize = 'unicode61'
        )
      `,
    ),
    Effect.andThen(
      sql`
        INSERT INTO pivot_memories_fts (memory_id, title, summary, content, tags, project_name)
        SELECT
          memory_id,
          title,
          summary,
          content,
          tags_json,
          COALESCE(project_name, '')
        FROM pivot_memories
      `,
    ),
    Effect.catchIf(
      (cause) =>
        Predicate.hasProperty(cause.reason.cause, "errcode") && cause.reason.cause.errcode === 1,
      (cause) =>
        Effect.logWarning("Pivot memory FTS5 index upgrade skipped; falling back to scan.", cause),
    ),
  );
});
