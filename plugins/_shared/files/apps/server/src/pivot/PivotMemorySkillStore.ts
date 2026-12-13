import {
  type PivotCuratorDecisionRecord,
  type PivotCuratorRun,
  type PivotCuratorSelectionMode,
  type PivotCuratorTrigger,
  type PivotMemoryCategory,
  type PivotMemoryItem,
  type PivotMemoryScope,
  PivotMemorySkillError,
  type PivotMemorySourceAgent,
  type PivotMemoryStatus,
  type PivotMemoryTier,
  type PivotSkillScope,
  type PivotSkillSyncTarget,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

export interface PivotCuratorConfigRow {
  readonly configId: string;
  readonly autoCurateEnabled: boolean;
  readonly autoPromoteSkills: boolean;
  readonly selectionMode: PivotCuratorSelectionMode;
  readonly providerInstanceId: string | null;
  readonly modelSlug: string | null;
  readonly updatedAt: string;
}

export interface PivotSkillMetaRow {
  readonly skillId: string;
  readonly name: string;
  readonly scope: PivotSkillScope;
  readonly projectId: string | null;
  readonly enabled: boolean;
  readonly autoMatch: boolean;
  readonly tags: ReadonlyArray<string>;
  readonly syncedTargets: ReadonlyArray<PivotSkillSyncTarget>;
  readonly usageCount: number;
  readonly lastUsedAt: string | null;
  readonly updatedAt: string;
}

export interface PivotMemorySkillStoreShape {
  readonly listMemories: (input?: {
    readonly projectId?: string | null | undefined;
    readonly scope?: PivotMemoryScope | undefined;
    readonly status?: PivotMemoryStatus | undefined;
    readonly includeAllProjects?: boolean | undefined;
  }) => Effect.Effect<ReadonlyArray<PivotMemoryItem>, PivotMemorySkillError>;
  readonly getMemory: (
    memoryId: string,
  ) => Effect.Effect<PivotMemoryItem | null, PivotMemorySkillError>;
  readonly upsertMemory: (item: PivotMemoryItem) => Effect.Effect<void, PivotMemorySkillError>;
  readonly deleteMemory: (memoryId: string) => Effect.Effect<boolean, PivotMemorySkillError>;
  readonly searchMemoriesFts: (
    query: string,
    limit?: number,
  ) => Effect.Effect<ReadonlyArray<string>, PivotMemorySkillError>;
  readonly incrementMemoryHit: (
    memoryIds: ReadonlyArray<string>,
    usedAt: string,
  ) => Effect.Effect<void, PivotMemorySkillError>;

  readonly listSkillMeta: () => Effect.Effect<
    ReadonlyArray<PivotSkillMetaRow>,
    PivotMemorySkillError
  >;
  readonly getSkillMeta: (
    skillId: string,
  ) => Effect.Effect<PivotSkillMetaRow | null, PivotMemorySkillError>;
  readonly upsertSkillMeta: (row: PivotSkillMetaRow) => Effect.Effect<void, PivotMemorySkillError>;
  readonly deleteSkillMeta: (skillId: string) => Effect.Effect<void, PivotMemorySkillError>;
  readonly incrementSkillUsage: (
    skillIds: ReadonlyArray<string>,
    usedAt: string,
  ) => Effect.Effect<void, PivotMemorySkillError>;

  readonly getCuratorConfig: () => Effect.Effect<
    PivotCuratorConfigRow | null,
    PivotMemorySkillError
  >;
  readonly upsertCuratorConfig: (
    row: PivotCuratorConfigRow,
  ) => Effect.Effect<void, PivotMemorySkillError>;
  readonly listCuratorRuns: (
    limit?: number,
  ) => Effect.Effect<ReadonlyArray<PivotCuratorRun>, PivotMemorySkillError>;
  readonly insertCuratorRun: (run: PivotCuratorRun) => Effect.Effect<void, PivotMemorySkillError>;
}

export class PivotMemorySkillStore extends Context.Service<
  PivotMemorySkillStore,
  PivotMemorySkillStoreShape
>()("t3/pivot/PivotMemorySkillStore") {}

function toStoreError(prefix: string, cause: unknown): PivotMemorySkillError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new PivotMemorySkillError({ message: `${prefix}: ${detail}` });
}

interface RawMemoryRow {
  readonly memory_id: string;
  readonly scope: string;
  readonly project_id: string | null;
  readonly project_name: string | null;
  readonly tier: string;
  readonly category: string;
  readonly title: string;
  readonly summary: string;
  readonly content: string;
  readonly tags_json: string;
  readonly status: string;
  readonly pinned: number;
  readonly confidence: number;
  readonly source_agent: string;
  readonly source_path: string | null;
  readonly archive_path: string | null;
  readonly source_thread_id: string | null;
  readonly source_message_id: string | null;
  readonly distilled_from_ids_json: string;
  readonly promoted_skill_name: string | null;
  readonly hit_count: number;
  readonly last_used_at: string | null;
  readonly recorded_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

interface RawSkillMetaRow {
  readonly skill_id: string;
  readonly name: string;
  readonly scope: string;
  readonly project_id: string | null;
  readonly enabled: number;
  readonly auto_match: number;
  readonly tags_json: string;
  readonly synced_targets_json: string;
  readonly usage_count: number;
  readonly last_used_at: string | null;
  readonly updated_at: string;
}

function decodeJsonArray<T extends string>(raw: string): ReadonlyArray<T> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is T => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function encodeStringArray(items: ReadonlyArray<string>): string {
  return JSON.stringify(items);
}

function encodeCuratorDecisions(items: ReadonlyArray<PivotCuratorDecisionRecord>): string {
  return JSON.stringify(items);
}

function decodeCuratorDecisions(raw: string): ReadonlyArray<PivotCuratorDecisionRecord> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const results: Array<PivotCuratorDecisionRecord> = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      const action =
        rec.action === "adopt" ||
        rec.action === "merge" ||
        rec.action === "promote_skill" ||
        rec.action === "defer" ||
        rec.action === "reject"
          ? rec.action
          : "reject";
      const category =
        rec.category === "preference" ||
        rec.category === "constraint" ||
        rec.category === "decision" ||
        rec.category === "pitfall" ||
        rec.category === "fact"
          ? rec.category
          : "fact";
      results.push({
        action,
        title: typeof rec.title === "string" ? rec.title : "",
        category,
        reason: typeof rec.reason === "string" ? rec.reason : "",
        confidence:
          typeof rec.confidence === "number" && Number.isFinite(rec.confidence)
            ? rec.confidence
            : 0.8,
        targetMemoryId: typeof rec.targetMemoryId === "string" ? rec.targetMemoryId : null,
        skillName: typeof rec.skillName === "string" ? rec.skillName : null,
        sourceMemoryIds: Array.isArray(rec.sourceMemoryIds)
          ? rec.sourceMemoryIds.filter((s): s is string => typeof s === "string")
          : [],
      });
    }
    return results;
  } catch {
    return [];
  }
}

function decodeSourceAgent(raw: string): PivotMemorySourceAgent {
  if (raw === "codex" || raw === "claude" || raw === "antigravity" || raw === "project_file") {
    return raw;
  }
  return "pivot";
}

function mapMemoryRow(row: RawMemoryRow): PivotMemoryItem {
  return {
    id: row.memory_id,
    scope: (row.scope === "global" ? "global" : "project") satisfies PivotMemoryScope,
    projectId: row.project_id,
    projectName: row.project_name ?? null,
    tier: (row.tier === "L1_global" || row.tier === "L2_project" || row.tier === "L3_episodic"
      ? row.tier
      : "L3_episodic") satisfies PivotMemoryTier,
    category: (row.category === "preference" ||
    row.category === "constraint" ||
    row.category === "decision" ||
    row.category === "pitfall" ||
    row.category === "fact"
      ? row.category
      : "fact") satisfies PivotMemoryCategory,
    title: row.title,
    summary: row.summary ?? "",
    content: row.content,
    tags: decodeJsonArray<string>(row.tags_json ?? "[]"),
    status: (row.status === "active" || row.status === "pending" || row.status === "disabled"
      ? row.status
      : "active") satisfies PivotMemoryStatus,
    pinned: Number(row.pinned) === 1,
    confidence: Number(row.confidence ?? 1),
    sourceAgent: decodeSourceAgent(row.source_agent ?? "pivot"),
    sourcePath: row.source_path ?? null,
    archivePath: row.archive_path ?? null,
    sourceThreadId: row.source_thread_id,
    sourceMessageId: row.source_message_id,
    distilledFromIds: decodeJsonArray<string>(row.distilled_from_ids_json ?? "[]"),
    promotedSkillName: row.promoted_skill_name ?? null,
    hitCount: Number(row.hit_count ?? 0),
    lastUsedAt: row.last_used_at,
    recordedAt: row.recorded_at ?? row.created_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSkillMetaRow(row: RawSkillMetaRow): PivotSkillMetaRow {
  const syncedTargets = decodeJsonArray<PivotSkillSyncTarget>(row.synced_targets_json).filter(
    (t): t is PivotSkillSyncTarget => t === "claude" || t === "codex" || t === "antigravity",
  );
  return {
    skillId: row.skill_id,
    name: row.name,
    scope: row.scope === "project" ? "project" : "global",
    projectId: row.project_id,
    enabled: Number(row.enabled) !== 0,
    autoMatch: Number(row.auto_match) !== 0,
    tags: decodeJsonArray<string>(row.tags_json),
    syncedTargets,
    usageCount: Number(row.usage_count ?? 0),
    lastUsedAt: row.last_used_at,
    updatedAt: row.updated_at,
  };
}

/** Sanitizes arbitrary user text into safe FTS5 OR-joined prefix tokens. */
function buildSafeFtsQuery(raw: string): string | null {
  const tokens = raw
    .replace(/[^\p{L}\p{N}_]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter((token) => token.length >= 2)
    .slice(0, 10)
    .map((token) => `"${token.replaceAll('"', "")}"*`);
  if (tokens.length === 0) return null;
  return tokens.join(" OR ");
}

const makePivotMemorySkillStore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const listMemories: PivotMemorySkillStoreShape["listMemories"] = (input) => {
    const scopeFilter = input?.scope ?? null;
    const statusFilter = input?.status ?? null;
    const filterProject = !input?.includeAllProjects && input?.projectId !== undefined ? 1 : 0;
    const targetProjectId = input?.projectId ?? null;
    return sql<RawMemoryRow>`
      SELECT
        memory_id,
        scope,
        project_id,
        project_name,
        tier,
        category,
        title,
        summary,
        content,
        tags_json,
        status,
        pinned,
        confidence,
        source_agent,
        source_path,
        archive_path,
        source_thread_id,
        source_message_id,
        distilled_from_ids_json,
        promoted_skill_name,
        hit_count,
        last_used_at,
        recorded_at,
        created_at,
        updated_at
      FROM pivot_memories
      WHERE (${scopeFilter} IS NULL OR scope = ${scopeFilter})
        AND (${statusFilter} IS NULL OR status = ${statusFilter})
        AND (
          ${filterProject} = 0
          OR scope <> 'project'
          OR (${targetProjectId} IS NULL AND project_id IS NULL)
          OR project_id = ${targetProjectId}
        )
      ORDER BY pinned DESC, COALESCE(recorded_at, updated_at) DESC
    `.pipe(
      Effect.mapError((cause) => toStoreError("Failed to list pivot memories", cause)),
      Effect.map((rows) => rows.map(mapMemoryRow)),
    );
  };

  const getMemory: PivotMemorySkillStoreShape["getMemory"] = (memoryId) =>
    sql<RawMemoryRow>`
      SELECT
        memory_id,
        scope,
        project_id,
        project_name,
        tier,
        category,
        title,
        summary,
        content,
        tags_json,
        status,
        pinned,
        confidence,
        source_agent,
        source_path,
        archive_path,
        source_thread_id,
        source_message_id,
        distilled_from_ids_json,
        promoted_skill_name,
        hit_count,
        last_used_at,
        recorded_at,
        created_at,
        updated_at
      FROM pivot_memories
      WHERE memory_id = ${memoryId}
      LIMIT 1
    `.pipe(
      Effect.mapError((cause) => toStoreError("Failed to get pivot memory", cause)),
      Effect.map((rows) => (rows[0] ? mapMemoryRow(rows[0]) : null)),
    );

  const upsertMemory: PivotMemorySkillStoreShape["upsertMemory"] = Effect.fn(
    "PivotMemorySkillStore.upsertMemory",
  )(function* (item) {
    yield* sql`
            INSERT INTO pivot_memories (
              memory_id,
              scope,
              project_id,
              project_name,
              tier,
              category,
              title,
              summary,
              content,
              tags_json,
              status,
              pinned,
              confidence,
              source_agent,
              source_path,
              archive_path,
              source_thread_id,
              source_message_id,
              distilled_from_ids_json,
              promoted_skill_name,
              hit_count,
              last_used_at,
              recorded_at,
              created_at,
              updated_at
            ) VALUES (
              ${item.id},
              ${item.scope},
              ${item.projectId},
              ${item.projectName},
              ${item.tier},
              ${item.category},
              ${item.title},
              ${item.summary},
              ${item.content},
              ${encodeStringArray(item.tags)},
              ${item.status},
              ${item.pinned ? 1 : 0},
              ${item.confidence},
              ${item.sourceAgent},
              ${item.sourcePath},
              ${item.archivePath},
              ${item.sourceThreadId},
              ${item.sourceMessageId},
              ${encodeStringArray(item.distilledFromIds)},
              ${item.promotedSkillName},
              ${item.hitCount},
              ${item.lastUsedAt},
              ${item.recordedAt},
              ${item.createdAt},
              ${item.updatedAt}
            )
            ON CONFLICT(memory_id) DO UPDATE SET
              scope = excluded.scope,
              project_id = excluded.project_id,
              project_name = excluded.project_name,
              tier = excluded.tier,
              category = excluded.category,
              title = excluded.title,
              summary = excluded.summary,
              content = excluded.content,
              tags_json = excluded.tags_json,
              status = excluded.status,
              pinned = excluded.pinned,
              confidence = excluded.confidence,
              source_agent = excluded.source_agent,
              source_path = excluded.source_path,
              archive_path = excluded.archive_path,
              source_thread_id = excluded.source_thread_id,
              source_message_id = excluded.source_message_id,
              distilled_from_ids_json = excluded.distilled_from_ids_json,
              promoted_skill_name = excluded.promoted_skill_name,
              recorded_at = excluded.recorded_at,
              updated_at = excluded.updated_at
          `.pipe(Effect.mapError((cause) => toStoreError("Failed to save pivot memory", cause)));

    // Best-effort sync to FTS5 index outside primary transaction so missing FTS5 never rolls back primary writes.
    const ftsTags = item.tags.join(" ");
    const ftsProject = item.projectName ?? "";
    yield* sql`DELETE FROM pivot_memories_fts WHERE memory_id = ${item.id}`.pipe(
      Effect.andThen(
        sql`
          INSERT INTO pivot_memories_fts (memory_id, title, summary, content, tags, project_name)
          VALUES (${item.id}, ${item.title}, ${item.summary}, ${item.content}, ${ftsTags}, ${ftsProject})
        `,
      ),
      Effect.orElseSucceed(() => undefined),
    );
  });

  const deleteMemory: PivotMemorySkillStoreShape["deleteMemory"] = Effect.fn(
    "PivotMemorySkillStore.deleteMemory",
  )(function* (memoryId) {
    const deleted = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const rows = yield* sql<{ readonly memory_id: string }>`
            SELECT memory_id FROM pivot_memories WHERE memory_id = ${memoryId} LIMIT 1
          `;
          if (rows.length === 0) return false;
          yield* sql`DELETE FROM pivot_memories WHERE memory_id = ${memoryId}`;
          return true;
        }),
      )
      .pipe(Effect.mapError((cause) => toStoreError("Failed to delete pivot memory", cause)));
    if (!deleted) return false;
    yield* sql`DELETE FROM pivot_memories_fts WHERE memory_id = ${memoryId}`.pipe(
      Effect.orElseSucceed(() => undefined),
    );
    return true;
  });

  const searchMemoriesFts: PivotMemorySkillStoreShape["searchMemoriesFts"] = (
    query,
    limit = 16,
  ) => {
    const ftsQuery = buildSafeFtsQuery(query);
    if (!ftsQuery) return Effect.succeed([]);
    return sql<{ readonly memory_id: string }>`
      SELECT memory_id
      FROM pivot_memories_fts
      WHERE pivot_memories_fts MATCH ${ftsQuery}
      ORDER BY rank
      LIMIT ${limit}
    `.pipe(
      Effect.map((rows) => rows.map((row) => row.memory_id)),
      Effect.orElseSucceed(() => [] as ReadonlyArray<string>),
    );
  };

  const incrementMemoryHit: PivotMemorySkillStoreShape["incrementMemoryHit"] = (
    memoryIds,
    usedAt,
  ) => {
    if (memoryIds.length === 0) return Effect.void;
    return Effect.forEach(
      memoryIds,
      (id) =>
        sql`
          UPDATE pivot_memories
          SET hit_count = hit_count + 1,
              last_used_at = ${usedAt}
          WHERE memory_id = ${id}
        `.pipe(Effect.orElseSucceed(() => undefined)),
      { concurrency: 4 },
    ).pipe(Effect.asVoid);
  };

  const listSkillMeta: PivotMemorySkillStoreShape["listSkillMeta"] = () =>
    sql<RawSkillMetaRow>`
      SELECT
        skill_id,
        name,
        scope,
        project_id,
        enabled,
        auto_match,
        tags_json,
        synced_targets_json,
        usage_count,
        last_used_at,
        updated_at
      FROM pivot_skill_meta
      ORDER BY name ASC
    `.pipe(
      Effect.mapError((cause) => toStoreError("Failed to list pivot skill metadata", cause)),
      Effect.map((rows) => rows.map(mapSkillMetaRow)),
    );

  const getSkillMeta: PivotMemorySkillStoreShape["getSkillMeta"] = (skillId) =>
    sql<RawSkillMetaRow>`
      SELECT
        skill_id,
        name,
        scope,
        project_id,
        enabled,
        auto_match,
        tags_json,
        synced_targets_json,
        usage_count,
        last_used_at,
        updated_at
      FROM pivot_skill_meta
      WHERE skill_id = ${skillId}
      LIMIT 1
    `.pipe(
      Effect.mapError((cause) => toStoreError("Failed to get pivot skill metadata", cause)),
      Effect.map((rows) => (rows[0] ? mapSkillMetaRow(rows[0]) : null)),
    );

  const upsertSkillMeta: PivotMemorySkillStoreShape["upsertSkillMeta"] = (row) =>
    sql`
      INSERT INTO pivot_skill_meta (
        skill_id,
        name,
        scope,
        project_id,
        enabled,
        auto_match,
        tags_json,
        synced_targets_json,
        usage_count,
        last_used_at,
        updated_at
      ) VALUES (
        ${row.skillId},
        ${row.name},
        ${row.scope},
        ${row.projectId},
        ${row.enabled ? 1 : 0},
        ${row.autoMatch ? 1 : 0},
        ${JSON.stringify(row.tags)},
        ${JSON.stringify(row.syncedTargets)},
        ${row.usageCount},
        ${row.lastUsedAt},
        ${row.updatedAt}
      )
      ON CONFLICT(skill_id) DO UPDATE SET
        name = excluded.name,
        scope = excluded.scope,
        project_id = excluded.project_id,
        enabled = excluded.enabled,
        auto_match = excluded.auto_match,
        tags_json = excluded.tags_json,
        synced_targets_json = excluded.synced_targets_json,
        updated_at = excluded.updated_at
    `.pipe(
      Effect.asVoid,
      Effect.mapError((cause) => toStoreError("Failed to upsert pivot skill metadata", cause)),
    );

  const deleteSkillMeta: PivotMemorySkillStoreShape["deleteSkillMeta"] = (skillId) =>
    sql`DELETE FROM pivot_skill_meta WHERE skill_id = ${skillId}`.pipe(
      Effect.asVoid,
      Effect.mapError((cause) => toStoreError("Failed to delete pivot skill metadata", cause)),
    );

  const incrementSkillUsage: PivotMemorySkillStoreShape["incrementSkillUsage"] = (
    skillIds,
    usedAt,
  ) => {
    if (skillIds.length === 0) return Effect.void;
    return Effect.forEach(
      skillIds,
      (id) =>
        sql`
          UPDATE pivot_skill_meta
          SET usage_count = usage_count + 1,
              last_used_at = ${usedAt}
          WHERE skill_id = ${id}
        `.pipe(Effect.orElseSucceed(() => undefined)),
      { concurrency: 4 },
    ).pipe(Effect.asVoid);
  };

  const getCuratorConfig: PivotMemorySkillStoreShape["getCuratorConfig"] = () =>
    sql<{
      readonly config_id: string;
      readonly auto_curate_enabled: number;
      readonly auto_promote_skills: number;
      readonly selection_mode: string;
      readonly provider_instance_id: string | null;
      readonly model_slug: string | null;
      readonly updated_at: string;
    }>`
      SELECT
        config_id,
        auto_curate_enabled,
        auto_promote_skills,
        selection_mode,
        provider_instance_id,
        model_slug,
        updated_at
      FROM pivot_memory_curator_config
      WHERE config_id = 'default'
      LIMIT 1
    `.pipe(
      Effect.mapError((cause) => toStoreError("Failed to read curator config", cause)),
      Effect.map((rows) => {
        const row = rows[0];
        if (!row) return null;
        return {
          configId: row.config_id,
          autoCurateEnabled: Number(row.auto_curate_enabled) !== 0,
          autoPromoteSkills: Number(row.auto_promote_skills) !== 0,
          selectionMode:
            row.selection_mode === "custom"
              ? "custom"
              : ("auto_strongest" as PivotCuratorSelectionMode),
          providerInstanceId: row.provider_instance_id,
          modelSlug: row.model_slug,
          updatedAt: row.updated_at,
        };
      }),
    );

  const upsertCuratorConfig: PivotMemorySkillStoreShape["upsertCuratorConfig"] = (row) =>
    sql`
      INSERT INTO pivot_memory_curator_config (
        config_id,
        auto_curate_enabled,
        auto_promote_skills,
        selection_mode,
        provider_instance_id,
        model_slug,
        updated_at
      ) VALUES (
        ${row.configId},
        ${row.autoCurateEnabled ? 1 : 0},
        ${row.autoPromoteSkills ? 1 : 0},
        ${row.selectionMode},
        ${row.providerInstanceId},
        ${row.modelSlug},
        ${row.updatedAt}
      )
      ON CONFLICT(config_id) DO UPDATE SET
        auto_curate_enabled = excluded.auto_curate_enabled,
        auto_promote_skills = excluded.auto_promote_skills,
        selection_mode = excluded.selection_mode,
        provider_instance_id = excluded.provider_instance_id,
        model_slug = excluded.model_slug,
        updated_at = excluded.updated_at
    `.pipe(
      Effect.asVoid,
      Effect.mapError((cause) => toStoreError("Failed to save curator config", cause)),
    );

  const listCuratorRuns: PivotMemorySkillStoreShape["listCuratorRuns"] = (limit = 12) =>
    sql<{
      readonly run_id: string;
      readonly trigger: string;
      readonly agent_label: string;
      readonly analyzed_count: number;
      readonly adopted_count: number;
      readonly merged_count: number;
      readonly rejected_count: number;
      readonly promoted_skill_count: number;
      readonly summary: string;
      readonly decisions_json: string;
      readonly created_at: string;
    }>`
      SELECT
        run_id,
        trigger,
        agent_label,
        analyzed_count,
        adopted_count,
        merged_count,
        rejected_count,
        promoted_skill_count,
        summary,
        decisions_json,
        created_at
      FROM pivot_memory_curator_runs
      ORDER BY created_at DESC
      LIMIT ${limit}
    `.pipe(
      Effect.mapError((cause) => toStoreError("Failed to list curator runs", cause)),
      Effect.map((rows) =>
        rows.map((row) => ({
          runId: row.run_id,
          trigger: (row.trigger === "auto_post_run" || row.trigger === "auto_post_import"
            ? row.trigger
            : "manual") satisfies PivotCuratorTrigger,
          agentLabel: row.agent_label,
          analyzedCount: Number(row.analyzed_count ?? 0),
          adoptedCount: Number(row.adopted_count ?? 0),
          mergedCount: Number(row.merged_count ?? 0),
          rejectedCount: Number(row.rejected_count ?? 0),
          promotedSkillCount: Number(row.promoted_skill_count ?? 0),
          summary: row.summary,
          decisions: decodeCuratorDecisions(row.decisions_json),
          createdAt: row.created_at,
        })),
      ),
    );

  const insertCuratorRun: PivotMemorySkillStoreShape["insertCuratorRun"] = (run) =>
    sql`
      INSERT INTO pivot_memory_curator_runs (
        run_id,
        trigger,
        agent_label,
        analyzed_count,
        adopted_count,
        merged_count,
        rejected_count,
        promoted_skill_count,
        summary,
        decisions_json,
        created_at
      ) VALUES (
        ${run.runId},
        ${run.trigger},
        ${run.agentLabel},
        ${run.analyzedCount},
        ${run.adoptedCount},
        ${run.mergedCount},
        ${run.rejectedCount},
        ${run.promotedSkillCount},
        ${run.summary},
        ${encodeCuratorDecisions(run.decisions)},
        ${run.createdAt}
      )
    `.pipe(
      Effect.asVoid,
      Effect.mapError((cause) => toStoreError("Failed to insert curator run", cause)),
    );

  return PivotMemorySkillStore.of({
    listMemories,
    getMemory,
    upsertMemory,
    deleteMemory,
    searchMemoriesFts,
    incrementMemoryHit,
    listSkillMeta,
    getSkillMeta,
    upsertSkillMeta,
    deleteSkillMeta,
    incrementSkillUsage,
    getCuratorConfig,
    upsertCuratorConfig,
    listCuratorRuns,
    insertCuratorRun,
  });
});

export const PivotMemorySkillStoreLive = Layer.effect(
  PivotMemorySkillStore,
  makePivotMemorySkillStore,
);
