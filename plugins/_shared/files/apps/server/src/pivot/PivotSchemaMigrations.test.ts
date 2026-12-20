import { assert, describe, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { migrationManifest, runMigrations } from "../persistence/Migrations.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import {
  hasPendingPivotMigrations,
  migrateLegacyPivotMigrationIds,
  pivotMigrationManifest,
  runPivotMigrations,
} from "./PivotSchemaMigrations.ts";

describe("PivotSchemaMigrations (Isolated from upstream Migrations.ts)", () => {
  it.effect(
    "initializes fresh databases with pure upstream migrations plus isolated pivot_schema_migrations",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        const upstreamRows = yield* sql<{ readonly migration_id: number; readonly name: string }>`
        SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id
      `;
        assert.deepStrictEqual(
          upstreamRows.map((row) => [row.migration_id, row.name] as const),
          migrationManifest,
        );
        const latestUpstreamId = migrationManifest.at(-1)![0];
        assert.strictEqual(Math.max(...upstreamRows.map((r) => r.migration_id)), latestUpstreamId);

        const pivotRows = yield* sql<{ readonly migration_id: number; readonly name: string }>`
        SELECT migration_id, name FROM pivot_schema_migrations ORDER BY migration_id
      `;
        assert.deepStrictEqual(
          pivotRows.map((row) => [row.migration_id, row.name] as const),
          pivotMigrationManifest,
        );

        const tables = yield* sql<{ readonly name: string }>`
        SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'pivot_%'
      `;
        const tableNames = new Set(tables.map((t) => t.name));
        for (const expected of [
          "pivot_project_plans",
          "pivot_plan_versions",
          "pivot_group_messages",
          "pivot_plan_revisions",
          "pivot_router_decisions",
          "pivot_project_devlogs",
          "pivot_memories",
          "pivot_skill_meta",
          "pivot_memory_curator_config",
          "pivot_memory_curator_runs",
          "pivot_group_chats",
          "pivot_group_chat_messages",
          "pivot_schema_migrations",
        ]) {
          assert.isTrue(tableNames.has(expected), `Expected table ${expected} to exist`);
        }

        assert.isFalse(yield* hasPendingPivotMigrations());
      }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
  );

  it.effect(
    "migrates legacy 119–124 Pivot entries out of effect_sql_migrations while preserving all Pivot data",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        // 1. Simulate a pre-isolation database: upstream 1..118 + Pivot tables created and recorded as 119..124.
        yield* runMigrations({ toMigrationInclusive: 118 });
        const firstRun = yield* runPivotMigrations();
// @kit !cleanup-hub
        assert.strictEqual(firstRun.length, 8);
// @kit *
// @kit cleanup-hub
        assert.strictEqual(firstRun.length, 9);
// @kit *

        yield* sql`
        INSERT INTO pivot_memories (
          memory_id, scope, project_id, tier, category, title, content, status, created_at, updated_at
        ) VALUES (
          'mem-legacy-1', 'project', 'proj-1', 'L2_project', 'fact', 'uqt path', '/Users/dev/uqt', 'active', '2026-11-28T00:00:00Z', '2026-11-28T00:00:00Z'
        )
      `;
        yield* sql`DROP TABLE pivot_group_chat_messages`;
        yield* sql`DROP TABLE pivot_group_chats`;
// @kit cleanup-hub
        yield* sql`DROP TABLE pivot_cleanup_runs`;
        yield* sql`DROP TABLE pivot_cleanup_quarantine`;
        yield* sql`DROP TABLE pivot_external_sessions_index`;
        yield* sql`DROP TABLE pivot_artifact_ledger`;
        yield* sql`DROP TABLE pivot_artifact_cleanup_config`;
// @kit *
        yield* sql`DROP TABLE pivot_schema_migrations`;
        yield* sql`
        INSERT INTO effect_sql_migrations (migration_id, name, created_at) VALUES
          (119, 'PivotWarRoom', '2026-11-26 01:30:32'),
          (120, 'PivotRouterEval', '2026-11-26 15:06:11'),
          (121, 'PivotDevlog', '2026-11-27 03:19:41'),
          (122, 'PivotMemorySkills', '2026-11-27 07:58:26'),
          (123, 'PivotMemoryVault', '2026-11-27 09:09:06'),
          (124, 'PivotMemoryCurator', '2026-11-27 11:17:10')
      `;

        assert.isTrue(yield* hasPendingPivotMigrations());

        // 2. Run the startup sequence: legacy migration IDs move cleanly out of effect_sql_migrations
        //    so upstream migrations 119+ run cleanly alongside isolated Pivot 1..6 and new 7+.
        yield* migrateLegacyPivotMigrationIds();
        yield* runMigrations();
        const secondRun = yield* runPivotMigrations();
        assert.deepStrictEqual(secondRun, [
          [7, "PivotGroupChat"],
          [8, "PivotGroupChatAttachments"],
// @kit cleanup-hub
          [9, "PivotArtifactCleanup"],
// @kit *
        ]);
        assert.isFalse(yield* hasPendingPivotMigrations());

        const upstreamRows = yield* sql<{ readonly migration_id: number; readonly name: string }>`
        SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id
      `;
        assert.deepStrictEqual(
          upstreamRows.map((row) => [row.migration_id, row.name] as const),
          migrationManifest,
        );

        const pivotRows = yield* sql<{ readonly migration_id: number; readonly name: string }>`
        SELECT migration_id, name FROM pivot_schema_migrations ORDER BY migration_id
      `;
        assert.deepStrictEqual(
          pivotRows.map((row) => [row.migration_id, row.name] as const),
          pivotMigrationManifest,
        );

        // Existing data untouched
        const memories = yield* sql<{ readonly memory_id: string; readonly content: string }>`
        SELECT memory_id, content FROM pivot_memories WHERE memory_id = 'mem-legacy-1'
      `;
        assert.deepStrictEqual(memories, [
          { memory_id: "mem-legacy-1", content: "/Users/dev/uqt" },
        ]);

        // Read-only CLI check must succeed without attempting writes
        yield* sql`PRAGMA query_only = ON`;
        assert.isFalse(yield* hasPendingPivotMigrations());
        assert.deepStrictEqual(yield* runPivotMigrations(), []);
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );
});
