import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Durable storage for Pivot Studio Project War Room:
 * - Versioned project plan graphs (`pivot_project_plans`, `pivot_plan_versions`)
 * - Sequenced project group chat messages with request-id idempotency (`pivot_group_messages`)
 * - Coordinator global impact assessments & cascading revisions (`pivot_plan_revisions`)
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE pivot_project_plans (
      project_id TEXT PRIMARY KEY,
      project_name TEXT NOT NULL,
      goal TEXT NOT NULL,
      plan_version INTEGER NOT NULL,
      coordinator_agent_json TEXT NOT NULL,
      coordinator_thread_id TEXT,
      snapshot_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE TABLE pivot_plan_versions (
      project_id TEXT NOT NULL,
      plan_version INTEGER NOT NULL,
      snapshot_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (project_id, plan_version)
    )
  `;

  yield* sql`
    CREATE TABLE pivot_group_messages (
      message_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      sequence INTEGER NOT NULL,
      request_id TEXT,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE UNIQUE INDEX pivot_group_messages_project_seq
    ON pivot_group_messages (project_id, sequence)
  `;

  yield* sql`
    CREATE UNIQUE INDEX pivot_group_messages_request_id
    ON pivot_group_messages (project_id, request_id)
    WHERE request_id IS NOT NULL
  `;

  yield* sql`
    CREATE TABLE pivot_plan_revisions (
      revision_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      request_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE UNIQUE INDEX pivot_plan_revisions_request_id
    ON pivot_plan_revisions (project_id, request_id)
  `;

  yield* sql`
    CREATE INDEX pivot_plan_revisions_project_updated
    ON pivot_plan_revisions (project_id, updated_at)
  `;
});
