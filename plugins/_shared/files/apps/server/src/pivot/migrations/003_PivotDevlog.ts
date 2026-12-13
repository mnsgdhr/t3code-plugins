import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Durable project-level development timeline log (summarized & clustered across all threads).
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE pivot_project_devlogs (
      project_id TEXT PRIMARY KEY,
      project_name TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX pivot_project_devlogs_updated_idx
    ON pivot_project_devlogs (updated_at DESC)
  `;
});
