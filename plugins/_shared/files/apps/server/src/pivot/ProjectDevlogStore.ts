import {
  PivotDevlogError,
  type PivotDevlogFileChange,
  PivotProjectDevlog,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export interface ProjectThreadMessageRow {
  readonly threadId: string;
  readonly threadTitle: string;
  readonly threadCreatedAt: string;
  readonly threadUpdatedAt: string;
  readonly threadIsActive: boolean;
  readonly messageId: string;
  readonly role: string;
  readonly text: string;
  readonly createdBy: string;
  readonly createdAt: string;
}

export interface ProjectMetadataRow {
  readonly projectId: string;
  readonly title: string;
  readonly workspaceRoot: string | null;
  readonly createdAt: string;
}

export interface ProjectDevlogStoreShape {
  readonly loadDevlog: (
    projectId: string,
  ) => Effect.Effect<PivotProjectDevlog | null, PivotDevlogError>;
  readonly saveDevlog: (devlog: PivotProjectDevlog) => Effect.Effect<void, PivotDevlogError>;
  readonly getProjectMetadata: (
    projectId: string,
  ) => Effect.Effect<ProjectMetadataRow | null, PivotDevlogError>;
  readonly listProjectThreadMessages: (
    projectId: string,
  ) => Effect.Effect<ReadonlyArray<ProjectThreadMessageRow>, PivotDevlogError>;
  readonly listProjectFileChanges: (
    projectId: string,
  ) => Effect.Effect<ReadonlyArray<PivotDevlogFileChange>, PivotDevlogError>;
  readonly countProjectThreads: (projectId: string) => Effect.Effect<number, PivotDevlogError>;
}

export class ProjectDevlogStore extends Context.Service<
  ProjectDevlogStore,
  ProjectDevlogStoreShape
>()("t3/pivot/ProjectDevlogStore") {}

const decodeDevlogJson = Schema.decodeUnknownSync(Schema.fromJsonString(PivotProjectDevlog));
const encodeDevlogJson = Schema.encodeSync(Schema.fromJsonString(PivotProjectDevlog));

function toDevlogError(prefix: string, cause: unknown): PivotDevlogError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new PivotDevlogError({ message: `${prefix}: ${detail}` });
}

const makeProjectDevlogStore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const loadDevlog: ProjectDevlogStoreShape["loadDevlog"] = (projectId) =>
    sql<{ readonly payload_json: string }>`
      SELECT payload_json
      FROM pivot_project_devlogs
      WHERE project_id = ${projectId}
      LIMIT 1
    `.pipe(
      Effect.mapError((cause) => toDevlogError("Failed to load project devlog", cause)),
      Effect.flatMap((rows) => {
        const row = rows[0];
        if (!row) return Effect.succeed(null);
        return Effect.try({
          try: () => decodeDevlogJson(row.payload_json),
          catch: (cause) => toDevlogError("Failed to decode project devlog JSON", cause),
        });
      }),
    );

  const saveDevlog: ProjectDevlogStoreShape["saveDevlog"] = (devlog) =>
    Effect.try({
      try: () => encodeDevlogJson(devlog),
      catch: (cause) => toDevlogError("Failed to encode project devlog JSON", cause),
    }).pipe(
      Effect.flatMap((payloadJson) =>
        sql`
          INSERT INTO pivot_project_devlogs (
            project_id,
            project_name,
            payload_json,
            updated_at
          ) VALUES (
            ${devlog.projectId},
            ${devlog.projectName},
            ${payloadJson},
            ${devlog.updatedAt}
          )
          ON CONFLICT(project_id) DO UPDATE SET
            project_name = excluded.project_name,
            payload_json = excluded.payload_json,
            updated_at = excluded.updated_at
        `.pipe(
          Effect.asVoid,
          Effect.mapError((cause) => toDevlogError("Failed to save project devlog", cause)),
        ),
      ),
    );

  const getProjectMetadata: ProjectDevlogStoreShape["getProjectMetadata"] = (projectId) =>
    sql<{
      readonly project_id: string;
      readonly title: string;
      readonly workspace_root: string | null;
      readonly created_at: string;
    }>`
      SELECT project_id, title, workspace_root, created_at
      FROM projection_projects
      WHERE project_id = ${projectId}
        AND deleted_at IS NULL
      LIMIT 1
    `.pipe(
      Effect.mapError((cause) => toDevlogError("Failed to load project metadata", cause)),
      Effect.map((rows) => {
        const row = rows[0];
        if (!row) return null;
        return {
          projectId: row.project_id,
          title: row.title,
          workspaceRoot: row.workspace_root ?? null,
          createdAt: row.created_at,
        };
      }),
    );

  const listProjectFileChanges: ProjectDevlogStoreShape["listProjectFileChanges"] = (projectId) =>
    sql<{
      readonly thread_id: string;
      readonly updated_at: string;
      readonly payload_json: string;
    }>`
      SELECT
        ti.thread_id AS thread_id,
        ti.updated_at AS updated_at,
        ti.payload_json AS payload_json
      FROM orchestration_v2_projection_turn_items ti
      INNER JOIN orchestration_v2_projection_threads t
        ON t.thread_id = ti.thread_id
      WHERE t.project_id = ${projectId}
        AND t.deleted_at IS NULL
        AND t.archived_at IS NULL
        AND ti.type = 'file_change'
      ORDER BY ti.updated_at ASC, ti.ordinal ASC
    `.pipe(
      Effect.mapError((cause) => toDevlogError("Failed to query project file changes", cause)),
      Effect.map((rows) => {
        const results: Array<PivotDevlogFileChange> = [];
        for (const row of rows) {
          try {
            const payload = JSON.parse(row.payload_json) as Record<string, unknown>;
            const additions =
              typeof payload.additions === "number" &&
              Number.isFinite(payload.additions) &&
              payload.additions >= 0
                ? Math.floor(payload.additions)
                : 0;
            const deletions =
              typeof payload.deletions === "number" &&
              Number.isFinite(payload.deletions) &&
              payload.deletions >= 0
                ? Math.floor(payload.deletions)
                : 0;
            if (typeof payload.fileName === "string" && payload.fileName.trim().length > 0) {
              results.push({
                fileName: payload.fileName.trim(),
                additions,
                deletions,
                threadId: row.thread_id,
                updatedAt: row.updated_at,
              });
              continue;
            }
            if (Array.isArray(payload.changes)) {
              const changes = payload.changes;
              const singleChange = changes.length === 1;
              for (const change of changes) {
                if (!change || typeof change !== "object") continue;
                const rec = change as Record<string, unknown>;
                const candidate =
                  typeof rec.path === "string"
                    ? rec.path
                    : typeof rec.fileName === "string"
                      ? rec.fileName
                      : "";
                if (!candidate.trim()) continue;
                const entryAdditions =
                  typeof rec.additions === "number" &&
                  Number.isFinite(rec.additions) &&
                  rec.additions >= 0
                    ? Math.floor(rec.additions)
                    : singleChange
                      ? additions
                      : 0;
                const entryDeletions =
                  typeof rec.deletions === "number" &&
                  Number.isFinite(rec.deletions) &&
                  rec.deletions >= 0
                    ? Math.floor(rec.deletions)
                    : singleChange
                      ? deletions
                      : 0;
                results.push({
                  fileName: candidate.trim(),
                  additions: entryAdditions,
                  deletions: entryDeletions,
                  threadId: row.thread_id,
                  updatedAt: row.updated_at,
                });
              }
            }
          } catch {
            // Skip malformed payload rows without failing devlog sync.
          }
        }
        return results;
      }),
    );

  const listProjectThreadMessages: ProjectDevlogStoreShape["listProjectThreadMessages"] = (
    projectId,
  ) =>
    sql<{
      readonly thread_id: string;
      readonly thread_title: string;
      readonly thread_created_at: string;
      readonly thread_updated_at: string;
      readonly active_run_count: number;
      readonly message_id: string;
      readonly role: string;
      readonly message_text: string | null;
      readonly created_by: string | null;
      readonly created_at: string;
    }>`
      SELECT
        t.thread_id AS thread_id,
        t.title AS thread_title,
        t.created_at AS thread_created_at,
        t.updated_at AS thread_updated_at,
        (
          SELECT COUNT(*)
          FROM orchestration_v2_projection_runs r
          WHERE r.thread_id = t.thread_id
            AND r.status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
        ) AS active_run_count,
        m.message_id AS message_id,
        m.role AS role,
        json_extract(m.payload_json, '$.text') AS message_text,
        COALESCE(json_extract(m.payload_json, '$.createdBy'), 'user') AS created_by,
        m.created_at AS created_at
      FROM orchestration_v2_projection_threads t
      INNER JOIN orchestration_v2_projection_messages m
        ON m.thread_id = t.thread_id
      WHERE t.project_id = ${projectId}
        AND t.deleted_at IS NULL
        AND t.archived_at IS NULL
        AND COALESCE(json_extract(t.payload_json, '$.lineage.relationshipToParent'), '') <> 'subagent'
        AND COALESCE(json_extract(t.payload_json, '$.lineage.sideChat'), 0) = 0
        AND COALESCE(json_extract(t.payload_json, '$.lineage.sideChat'), 0) = 0
        AND m.role IN ('user', 'assistant')
      ORDER BY t.created_at ASC, m.created_at ASC, m.message_id ASC
    `.pipe(
      Effect.mapError((cause) => toDevlogError("Failed to query project messages", cause)),
      Effect.map((rows) =>
        rows
          .filter(
            (row) => typeof row.message_text === "string" && row.message_text.trim().length > 0,
          )
          .map((row) => ({
            threadId: row.thread_id,
            threadTitle: row.thread_title,
            threadCreatedAt: row.thread_created_at,
            threadUpdatedAt: row.thread_updated_at,
            threadIsActive: Number(row.active_run_count) > 0,
            messageId: row.message_id,
            role: row.role,
            text: row.message_text ?? "",
            createdBy: row.created_by ?? "user",
            createdAt: row.created_at,
          })),
      ),
    );

  const countProjectThreads: ProjectDevlogStoreShape["countProjectThreads"] = (projectId) =>
    sql<{ readonly cnt: number }>`
      SELECT COUNT(DISTINCT t.thread_id) AS cnt
      FROM orchestration_v2_projection_threads t
      INNER JOIN orchestration_v2_projection_messages m
        ON m.thread_id = t.thread_id
      WHERE t.project_id = ${projectId}
        AND t.deleted_at IS NULL
        AND t.archived_at IS NULL
        AND COALESCE(json_extract(t.payload_json, '$.lineage.relationshipToParent'), '') <> 'subagent'
        AND COALESCE(json_extract(t.payload_json, '$.lineage.sideChat'), 0) = 0
    `.pipe(
      Effect.mapError((cause) => toDevlogError("Failed to count project threads", cause)),
      Effect.map((rows) => Number(rows[0]?.cnt ?? 0)),
    );

  return ProjectDevlogStore.of({
    loadDevlog,
    saveDevlog,
    getProjectMetadata,
    listProjectThreadMessages,
    listProjectFileChanges,
    countProjectThreads,
  });
});

export const ProjectDevlogStoreLive = Layer.effect(ProjectDevlogStore, makeProjectDevlogStore);
