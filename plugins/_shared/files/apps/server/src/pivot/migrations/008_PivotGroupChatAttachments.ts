import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Adds `attachments_json` column to `pivot_group_chat_messages` so user messages
 * inside Group Chat can persist files, images, and whiteboard sketches.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const cols = yield* sql<{ readonly name: string }>`
    PRAGMA table_info(pivot_group_chat_messages)
  `;
  const hasAttachmentsCol = cols.some((col) => col.name === "attachments_json");
  if (!hasAttachmentsCol) {
    yield* sql`
      ALTER TABLE pivot_group_chat_messages
      ADD COLUMN attachments_json TEXT
    `;
  }
});
