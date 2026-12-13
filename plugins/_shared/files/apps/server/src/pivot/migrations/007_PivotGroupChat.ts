import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Durable isolated storage for Pivot Multi-Agent Group Chat (Consensus Council):
 * - Group chat metadata, configuration, rolling ledger, and final report (`pivot_group_chats`)
 * - Sequenced discussion turns, supervisor verdicts, human interjections, and reports (`pivot_group_chat_messages`)
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS pivot_group_chats (
      chat_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      project_id TEXT,
      source_thread_id TEXT,
      topic TEXT NOT NULL,
      context_snapshot TEXT,
      mode TEXT NOT NULL,
      round1_mode TEXT NOT NULL,
      status TEXT NOT NULL,
      stop_reason TEXT,
      current_round INTEGER NOT NULL,
      max_rounds INTEGER NOT NULL,
      stagnant_rounds INTEGER NOT NULL,
      stagnant_limit INTEGER NOT NULL,
      members_json TEXT NOT NULL,
      supervisor_json TEXT NOT NULL,
      ledger_json TEXT,
      final_report_json TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS pivot_group_chats_updated_idx
    ON pivot_group_chats (updated_at DESC)
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS pivot_group_chat_messages (
      message_id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL,
      sequence INTEGER NOT NULL,
      round INTEGER NOT NULL,
      kind TEXT NOT NULL,
      member_id TEXT,
      sender_label TEXT NOT NULL,
      model_selection_json TEXT,
      content TEXT NOT NULL,
      verdict_json TEXT,
      backing_thread_id TEXT,
      created_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE UNIQUE INDEX IF NOT EXISTS pivot_group_chat_messages_chat_seq
    ON pivot_group_chat_messages (chat_id, sequence)
  `;
});
