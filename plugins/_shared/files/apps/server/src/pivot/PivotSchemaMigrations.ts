import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import Migration001PivotWarRoom from "./migrations/001_PivotWarRoom.ts";
import Migration002PivotRouterEval from "./migrations/002_PivotRouterEval.ts";
import Migration003PivotDevlog from "./migrations/003_PivotDevlog.ts";
import Migration004PivotMemorySkills from "./migrations/004_PivotMemorySkills.ts";
import Migration005PivotMemoryVault from "./migrations/005_PivotMemoryVault.ts";
import Migration006PivotMemoryCurator from "./migrations/006_PivotMemoryCurator.ts";
import Migration007PivotGroupChat from "./migrations/007_PivotGroupChat.ts";
import Migration008PivotGroupChatAttachments from "./migrations/008_PivotGroupChatAttachments.ts";
// @kit cleanup-hub
import Migration009PivotArtifactCleanup from "./migrations/009_PivotArtifactCleanup.ts";
// @kit *

const pivotMigrationEntries = [
  [1, "PivotWarRoom", Migration001PivotWarRoom],
  [2, "PivotRouterEval", Migration002PivotRouterEval],
  [3, "PivotDevlog", Migration003PivotDevlog],
  [4, "PivotMemorySkills", Migration004PivotMemorySkills],
  [5, "PivotMemoryVault", Migration005PivotMemoryVault],
  [6, "PivotMemoryCurator", Migration006PivotMemoryCurator],
  [7, "PivotGroupChat", Migration007PivotGroupChat],
  [8, "PivotGroupChatAttachments", Migration008PivotGroupChatAttachments],
// @kit cleanup-hub
  [9, "PivotArtifactCleanup", Migration009PivotArtifactCleanup],
// @kit *
] as const;

export const pivotMigrationManifest = pivotMigrationEntries.map(
  ([id, name]) => [id, name] as const,
);

const LEGACY_PIVOT_ID_BY_NAME = new Map<string, number>(
  pivotMigrationEntries.map(([id, name]) => [name, id]),
);

const LEGACY_PIVOT_NAMES = [
  "PivotWarRoom",
  "PivotRouterEval",
  "PivotDevlog",
  "PivotMemorySkills",
  "PivotMemoryVault",
  "PivotMemoryCurator",
] as const;

const tableExists = (sql: SqlClient.SqlClient, tableName: string) =>
  sql<{ readonly name: string }>`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${tableName}
  `.pipe(Effect.map((rows) => rows.length > 0));

/**
 * Pure read-only check so CLI commands can verify whether Pivot schema setup
 * needs a write lock without mutating the database.
 */
export const hasPendingPivotMigrations = Effect.fn("hasPendingPivotMigrations")(function* () {
  const sql = yield* SqlClient.SqlClient;

  if (yield* tableExists(sql, "effect_sql_migrations")) {
    const legacyRows = yield* sql<{ readonly name: string }>`
      SELECT name FROM effect_sql_migrations
      WHERE name IN (
        'PivotWarRoom',
        'PivotRouterEval',
        'PivotDevlog',
        'PivotMemorySkills',
        'PivotMemoryVault',
        'PivotMemoryCurator'
      )
      LIMIT 1
    `;
    if (legacyRows.length > 0) return true;
  }

  if (!(yield* tableExists(sql, "pivot_schema_migrations"))) {
    return true;
  }

  const recorded = yield* sql<{ readonly migration_id: number }>`
    SELECT migration_id FROM pivot_schema_migrations
  `;
  const recordedIds = new Set(recorded.map((row) => row.migration_id));
  return pivotMigrationEntries.some(([id]) => !recordedIds.has(id));
});

/**
 * Moves legacy Pivot rows (formerly 119–124 in upstream `effect_sql_migrations`)
 * into `pivot_schema_migrations` BEFORE upstream `runMigrations()` runs,
 * preventing ID collisions when upstream T3 Code adds migrations >= 119.
 */
export const migrateLegacyPivotMigrationIds = Effect.fn("migrateLegacyPivotMigrationIds")(
  function* () {
    const sql = yield* SqlClient.SqlClient;
    if (!(yield* tableExists(sql, "effect_sql_migrations"))) return;

    const legacyRows = yield* sql<{
      readonly migration_id: number;
      readonly name: string;
      readonly created_at: string;
    }>`
      SELECT migration_id, name, created_at
      FROM effect_sql_migrations
      WHERE name IN (
        'PivotWarRoom',
        'PivotRouterEval',
        'PivotDevlog',
        'PivotMemorySkills',
        'PivotMemoryVault',
        'PivotMemoryCurator'
      )
      ORDER BY migration_id ASC
    `;
    if (legacyRows.length === 0) return;

    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`
          CREATE TABLE IF NOT EXISTS pivot_schema_migrations (
            migration_id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            created_at TEXT NOT NULL
          )
        `;
        for (const row of legacyRows) {
          if (!LEGACY_PIVOT_NAMES.includes(row.name as (typeof LEGACY_PIVOT_NAMES)[number])) {
            continue;
          }
          const pivotId = LEGACY_PIVOT_ID_BY_NAME.get(row.name);
          if (pivotId === undefined) continue;
          yield* sql`
            INSERT OR IGNORE INTO pivot_schema_migrations (migration_id, name, created_at)
            VALUES (${pivotId}, ${row.name}, ${row.created_at})
          `;
        }
        yield* sql`
          DELETE FROM effect_sql_migrations
          WHERE name IN (
            'PivotWarRoom',
            'PivotRouterEval',
            'PivotDevlog',
            'PivotMemorySkills',
            'PivotMemoryVault',
            'PivotMemoryCurator'
          )
        `;
      }),
    );
  },
);

/**
 * Runs any unapplied Pivot-specific SQLite migrations against `pivot_schema_migrations`.
 */
export const runPivotMigrations = Effect.fn("runPivotMigrations")(function* () {
  if (!(yield* hasPendingPivotMigrations())) {
    return [] as ReadonlyArray<readonly [id: number, name: string]>;
  }

  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS pivot_schema_migrations (
      migration_id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;

  const recorded = yield* sql<{ readonly migration_id: number }>`
    SELECT migration_id FROM pivot_schema_migrations
  `;
  const recordedIds = new Set(recorded.map((row) => row.migration_id));
  const executed: Array<readonly [id: number, name: string]> = [];

  for (const [id, name, migration] of pivotMigrationEntries) {
    if (recordedIds.has(id)) continue;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* migration;
        yield* sql`
          INSERT INTO pivot_schema_migrations (migration_id, name, created_at)
          VALUES (${id}, ${name}, datetime('now'))
        `;
      }),
    );
    executed.push([id, name] as const);
  }

  return executed;
});
