import {
  type PivotLocalRouterModelPreset,
  type PivotModelTier,
  type PivotRouterDecisionRecord,
  type PivotRouterLabelSource,
  type PivotRouterLoraVersion,
  PivotRouterError,
  type PivotRouterOutcome,
  PivotRouterShadowEvalRun as PivotRouterShadowEvalRunSchema,
  type PivotRouterShadowEvalRun,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const isPivotRouterError = Schema.is(PivotRouterError);
const ShadowEvalRunJson = Schema.fromJsonString(PivotRouterShadowEvalRunSchema);
const encodeShadowEvalRunJson = Schema.encodeSync(ShadowEvalRunJson);
const decodeShadowEvalRunJsonOption = Schema.decodeUnknownOption(ShadowEvalRunJson);

interface DecisionRow {
  readonly id: string;
  readonly thread_id: string | null;
  readonly turn_id: string | null;
  readonly project_id: string | null;
  readonly node_id: string | null;
  readonly source: string;
  readonly prompt_sanitized: string;
  readonly prompt_chars: number;
  readonly attachment_count: number;
  readonly has_code_block: number;
  readonly turn_index: number;
  readonly router_engine: string;
  readonly router_model: string | null;
  readonly lora_version: string | null;
  readonly predicted_tier: string;
  readonly predicted_effort: string | null;
  readonly confidence: number | null;
  readonly router_latency_ms: number;
  readonly fallback_used: number;
  readonly reason: string;
  readonly resolved_provider_id: string | null;
  readonly resolved_model: string | null;
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly reasoning_tokens: number;
  readonly estimated_cost_usd: number;
  readonly relative_cost_weight: number;
  readonly turn_duration_ms: number;
  readonly tool_error_count: number;
  readonly interrupted: number;
  readonly rework_triggered: number;
  readonly manual_override_to: string | null;
  readonly inferred_outcome: string;
  readonly gold_tier: string | null;
  readonly label_source: string | null;
  readonly is_mistake_exemplar: number;
  readonly created_at: string;
  readonly updated_at: string;
}

interface LoraRow {
  readonly version_id: string;
  readonly base_preset: string;
  readonly sample_count: number;
  readonly holdout_count: number;
  readonly status: string;
  readonly holdout_utility: number;
  readonly baseline_utility: number;
  readonly holdout_under_route_rate: number;
  readonly baseline_under_route_rate: number;
  readonly active: number;
  readonly file_path: string | null;
  readonly notes: string;
  readonly created_at: string;
}

function rowToDecision(row: DecisionRow): PivotRouterDecisionRecord {
  return {
    id: row.id,
    threadId: row.thread_id,
    turnId: row.turn_id,
    projectId: row.project_id,
    nodeId: row.node_id,
    source:
      row.source === "war_room" || row.source === "test" || row.source === "assistant"
        ? row.source
        : "chat",
    promptSanitized: row.prompt_sanitized,
    promptChars: row.prompt_chars,
    attachmentCount: row.attachment_count,
    hasCodeBlock: row.has_code_block === 1,
    turnIndex: row.turn_index,
    routerEngine: row.router_engine,
    routerModel: row.router_model,
    loraVersion: row.lora_version,
    predictedTier: row.predicted_tier as PivotModelTier,
    predictedEffort: row.predicted_effort,
    confidence: row.confidence,
    routerLatencyMs: row.router_latency_ms,
    fallbackUsed: row.fallback_used === 1,
    reason: row.reason,
    resolvedProviderId: row.resolved_provider_id,
    resolvedModel: row.resolved_model,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    reasoningTokens: row.reasoning_tokens,
    estimatedCostUsd: row.estimated_cost_usd,
    relativeCostWeight: row.relative_cost_weight,
    turnDurationMs: row.turn_duration_ms,
    toolErrorCount: row.tool_error_count,
    interrupted: row.interrupted === 1,
    reworkTriggered: row.rework_triggered === 1,
    manualOverrideTo: row.manual_override_to,
    inferredOutcome: row.inferred_outcome as PivotRouterOutcome,
    goldTier: (row.gold_tier as PivotModelTier | null) ?? null,
    labelSource: (row.label_source as PivotRouterLabelSource | null) ?? null,
    isMistakeExemplar: row.is_mistake_exemplar === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToLoraVersion(row: LoraRow): PivotRouterLoraVersion {
  return {
    versionId: row.version_id,
    basePreset: row.base_preset as PivotLocalRouterModelPreset,
    sampleCount: row.sample_count,
    holdoutCount: row.holdout_count,
    status: row.status as PivotRouterLoraVersion["status"],
    holdoutUtility: row.holdout_utility,
    baselineUtility: row.baseline_utility,
    holdoutUnderRouteRate: row.holdout_under_route_rate,
    baselineUnderRouteRate: row.baseline_under_route_rate,
    active: row.active === 1,
    filePath: row.file_path,
    notes: row.notes,
    createdAt: row.created_at,
  };
}

export interface DecisionOutcomePatch {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly reasoningTokens?: number;
  readonly estimatedCostUsd?: number;
  readonly turnDurationMs?: number;
  readonly toolErrorCount?: number;
  readonly interrupted?: boolean;
  readonly reworkTriggered?: boolean;
  readonly manualOverrideTo?: string | null;
  readonly inferredOutcome?: PivotRouterOutcome;
  readonly goldTier?: PivotModelTier | null;
  readonly labelSource?: PivotRouterLabelSource | null;
  readonly isMistakeExemplar?: boolean;
  readonly updatedAt: string;
}

export interface RouterEvalStoreShape {
  readonly insertDecision: (record: PivotRouterDecisionRecord) => Effect.Effect<void>;
  readonly getDecisionById: (id: string) => Effect.Effect<PivotRouterDecisionRecord | null>;
  readonly getLatestDecisionForThread: (
    threadId: string,
  ) => Effect.Effect<PivotRouterDecisionRecord | null>;
  readonly updateDecision: (
    id: string,
    patch: DecisionOutcomePatch,
  ) => Effect.Effect<PivotRouterDecisionRecord | null>;
  readonly listRecentDecisions: (
    limit: number,
  ) => Effect.Effect<ReadonlyArray<PivotRouterDecisionRecord>>;
  readonly listLabeledDecisions: (
    limit: number,
  ) => Effect.Effect<ReadonlyArray<PivotRouterDecisionRecord>>;
  readonly listMistakeExemplars: (
    limit: number,
  ) => Effect.Effect<ReadonlyArray<PivotRouterDecisionRecord>>;
  readonly countSummary: () => Effect.Effect<{
    readonly total: number;
    readonly labeled: number;
    readonly mistakes: number;
  }>;
  readonly insertShadowEvalRun: (run: PivotRouterShadowEvalRun) => Effect.Effect<void>;
  readonly getLatestShadowEvalRun: () => Effect.Effect<PivotRouterShadowEvalRun | null>;
  readonly insertLoraVersion: (version: PivotRouterLoraVersion) => Effect.Effect<void>;
  readonly listLoraVersions: () => Effect.Effect<ReadonlyArray<PivotRouterLoraVersion>>;
  readonly getActiveLoraVersion: () => Effect.Effect<PivotRouterLoraVersion | null>;
  readonly setActiveLoraVersion: (
    versionId: string | null,
  ) => Effect.Effect<void, PivotRouterError>;
}

export class RouterEvalStore extends Context.Service<RouterEvalStore, RouterEvalStoreShape>()(
  "t3/pivot/RouterEvalStore",
) {}

const makeRouterEvalStore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const getDecisionById = Effect.fn("RouterEvalStore.getDecisionById")(function* (id: string) {
    const rows = yield* sql<DecisionRow>`
      SELECT * FROM pivot_router_decisions WHERE id = ${id} LIMIT 1
    `.pipe(Effect.orDie);
    const first = rows[0];
    return first ? rowToDecision(first) : null;
  });

  return RouterEvalStore.of({
    insertDecision: Effect.fn("RouterEvalStore.insertDecision")(function* (record) {
      yield* sql`
        INSERT OR REPLACE INTO pivot_router_decisions (
          id, thread_id, turn_id, project_id, node_id, source,
          prompt_sanitized, prompt_chars, attachment_count, has_code_block, turn_index,
          router_engine, router_model, lora_version,
          predicted_tier, predicted_effort, confidence, router_latency_ms, fallback_used, reason,
          resolved_provider_id, resolved_model,
          input_tokens, output_tokens, reasoning_tokens, estimated_cost_usd, relative_cost_weight,
          turn_duration_ms, tool_error_count, interrupted, rework_triggered, manual_override_to,
          inferred_outcome, gold_tier, label_source, is_mistake_exemplar,
          created_at, updated_at
        ) VALUES (
          ${record.id}, ${record.threadId}, ${record.turnId}, ${record.projectId}, ${record.nodeId}, ${record.source},
          ${record.promptSanitized}, ${record.promptChars}, ${record.attachmentCount}, ${record.hasCodeBlock ? 1 : 0}, ${record.turnIndex},
          ${record.routerEngine}, ${record.routerModel}, ${record.loraVersion},
          ${record.predictedTier}, ${record.predictedEffort}, ${record.confidence}, ${record.routerLatencyMs}, ${record.fallbackUsed ? 1 : 0}, ${record.reason},
          ${record.resolvedProviderId}, ${record.resolvedModel},
          ${record.inputTokens}, ${record.outputTokens}, ${record.reasoningTokens}, ${record.estimatedCostUsd}, ${record.relativeCostWeight},
          ${record.turnDurationMs}, ${record.toolErrorCount}, ${record.interrupted ? 1 : 0}, ${record.reworkTriggered ? 1 : 0}, ${record.manualOverrideTo},
          ${record.inferredOutcome}, ${record.goldTier}, ${record.labelSource}, ${record.isMistakeExemplar ? 1 : 0},
          ${record.createdAt}, ${record.updatedAt}
        )
      `.pipe(Effect.orDie);
    }),
    getDecisionById,
    getLatestDecisionForThread: Effect.fn("RouterEvalStore.getLatestDecisionForThread")(function* (
      threadId: string,
    ) {
      const rows = yield* sql<DecisionRow>`
        SELECT * FROM pivot_router_decisions
        WHERE thread_id = ${threadId}
        ORDER BY created_at DESC
        LIMIT 1
      `.pipe(Effect.orDie);
      const first = rows[0];
      return first ? rowToDecision(first) : null;
    }),
    updateDecision: Effect.fn("RouterEvalStore.updateDecision")(function* (id, patch) {
      return yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const rows = yield* sql<DecisionRow>`
              SELECT * FROM pivot_router_decisions WHERE id = ${id} LIMIT 1
            `;
            const existingRow = rows[0];
            if (!existingRow) return null;
            const existing = rowToDecision(existingRow);
            const merged: PivotRouterDecisionRecord = {
              ...existing,
              ...(patch.inputTokens !== undefined ? { inputTokens: patch.inputTokens } : {}),
              ...(patch.outputTokens !== undefined ? { outputTokens: patch.outputTokens } : {}),
              ...(patch.reasoningTokens !== undefined
                ? { reasoningTokens: patch.reasoningTokens }
                : {}),
              ...(patch.estimatedCostUsd !== undefined
                ? { estimatedCostUsd: patch.estimatedCostUsd }
                : {}),
              ...(patch.turnDurationMs !== undefined
                ? { turnDurationMs: patch.turnDurationMs }
                : {}),
              ...(patch.toolErrorCount !== undefined
                ? { toolErrorCount: patch.toolErrorCount }
                : {}),
              ...(patch.interrupted !== undefined ? { interrupted: patch.interrupted } : {}),
              ...(patch.reworkTriggered !== undefined
                ? { reworkTriggered: patch.reworkTriggered }
                : {}),
              ...(patch.manualOverrideTo !== undefined
                ? { manualOverrideTo: patch.manualOverrideTo }
                : {}),
              ...(patch.inferredOutcome !== undefined
                ? { inferredOutcome: patch.inferredOutcome }
                : {}),
              ...(patch.goldTier !== undefined ? { goldTier: patch.goldTier } : {}),
              ...(patch.labelSource !== undefined ? { labelSource: patch.labelSource } : {}),
              ...(patch.isMistakeExemplar !== undefined
                ? { isMistakeExemplar: patch.isMistakeExemplar }
                : {}),
              updatedAt: patch.updatedAt,
            };
            yield* sql`
              UPDATE pivot_router_decisions
              SET
                input_tokens = ${merged.inputTokens},
                output_tokens = ${merged.outputTokens},
                reasoning_tokens = ${merged.reasoningTokens},
                estimated_cost_usd = ${merged.estimatedCostUsd},
                turn_duration_ms = ${merged.turnDurationMs},
                tool_error_count = ${merged.toolErrorCount},
                interrupted = ${merged.interrupted ? 1 : 0},
                rework_triggered = ${merged.reworkTriggered ? 1 : 0},
                manual_override_to = ${merged.manualOverrideTo},
                inferred_outcome = ${merged.inferredOutcome},
                gold_tier = ${merged.goldTier},
                label_source = ${merged.labelSource},
                is_mistake_exemplar = ${merged.isMistakeExemplar ? 1 : 0},
                updated_at = ${merged.updatedAt}
              WHERE id = ${id}
            `;
            return merged;
          }),
        )
        .pipe(Effect.orDie);
    }),
    listRecentDecisions: Effect.fn("RouterEvalStore.listRecentDecisions")(function* (
      limit: number,
    ) {
      const safeLimit = Math.max(1, Math.min(500, limit));
      const rows = yield* sql<DecisionRow>`
        SELECT * FROM pivot_router_decisions
        ORDER BY created_at DESC
        LIMIT ${safeLimit}
      `.pipe(Effect.orDie);
      return rows.map(rowToDecision);
    }),
    listLabeledDecisions: Effect.fn("RouterEvalStore.listLabeledDecisions")(function* (
      limit: number,
    ) {
      const safeLimit = Math.max(1, Math.min(2000, limit));
      const rows = yield* sql<DecisionRow>`
        SELECT * FROM pivot_router_decisions
        WHERE gold_tier IS NOT NULL
        ORDER BY created_at DESC
        LIMIT ${safeLimit}
      `.pipe(Effect.orDie);
      return rows.map(rowToDecision);
    }),
    listMistakeExemplars: Effect.fn("RouterEvalStore.listMistakeExemplars")(function* (
      limit: number,
    ) {
      const safeLimit = Math.max(1, Math.min(200, limit));
      const rows = yield* sql<DecisionRow>`
        SELECT * FROM pivot_router_decisions
        WHERE is_mistake_exemplar = 1 AND gold_tier IS NOT NULL
        ORDER BY updated_at DESC
        LIMIT ${safeLimit}
      `.pipe(Effect.orDie);
      return rows.map(rowToDecision);
    }),
    countSummary: Effect.fn("RouterEvalStore.countSummary")(function* () {
      const rows = yield* sql<{
        readonly total: number;
        readonly labeled: number;
        readonly mistakes: number;
      }>`
        SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN gold_tier IS NOT NULL THEN 1 ELSE 0 END) AS labeled,
          SUM(CASE WHEN is_mistake_exemplar = 1 AND gold_tier IS NOT NULL THEN 1 ELSE 0 END) AS mistakes
        FROM pivot_router_decisions
      `.pipe(Effect.orDie);
      const first = rows[0];
      return {
        total: Number(first?.total ?? 0),
        labeled: Number(first?.labeled ?? 0),
        mistakes: Number(first?.mistakes ?? 0),
      };
    }),
    insertShadowEvalRun: Effect.fn("RouterEvalStore.insertShadowEvalRun")(function* (run) {
      const encoded = encodeShadowEvalRunJson(run);
      yield* sql`
        INSERT OR REPLACE INTO pivot_router_eval_runs (
          run_id, sample_count, utility_preference, payload_json, created_at
        ) VALUES (
          ${run.runId}, ${run.sampleCount}, ${run.utilityPreference}, ${encoded}, ${run.createdAt}
        )
      `.pipe(Effect.orDie);
    }),
    getLatestShadowEvalRun: Effect.fn("RouterEvalStore.getLatestShadowEvalRun")(function* () {
      const rows = yield* sql<{ readonly payload_json: string }>`
        SELECT payload_json FROM pivot_router_eval_runs
        ORDER BY created_at DESC
        LIMIT 1
      `.pipe(Effect.orDie);
      const first = rows[0];
      if (!first) return null;
      return Option.getOrNull(decodeShadowEvalRunJsonOption(first.payload_json));
    }),
    insertLoraVersion: Effect.fn("RouterEvalStore.insertLoraVersion")(function* (version) {
      yield* sql`
        INSERT OR REPLACE INTO pivot_router_lora_versions (
          version_id, base_preset, sample_count, holdout_count, status,
          holdout_utility, baseline_utility, holdout_under_route_rate, baseline_under_route_rate,
          active, file_path, notes, created_at
        ) VALUES (
          ${version.versionId}, ${version.basePreset}, ${version.sampleCount}, ${version.holdoutCount}, ${version.status},
          ${version.holdoutUtility}, ${version.baselineUtility}, ${version.holdoutUnderRouteRate}, ${version.baselineUnderRouteRate},
          ${version.active ? 1 : 0}, ${version.filePath}, ${version.notes}, ${version.createdAt}
        )
      `.pipe(Effect.orDie);
    }),
    listLoraVersions: Effect.fn("RouterEvalStore.listLoraVersions")(function* () {
      const rows = yield* sql<LoraRow>`
        SELECT * FROM pivot_router_lora_versions
        ORDER BY created_at DESC
        LIMIT 30
      `.pipe(Effect.orDie);
      return rows.map(rowToLoraVersion);
    }),
    getActiveLoraVersion: Effect.fn("RouterEvalStore.getActiveLoraVersion")(function* () {
      const rows = yield* sql<LoraRow>`
        SELECT * FROM pivot_router_lora_versions
        WHERE active = 1
        ORDER BY created_at DESC
        LIMIT 1
      `.pipe(Effect.orDie);
      const first = rows[0];
      return first ? rowToLoraVersion(first) : null;
    }),
    setActiveLoraVersion: Effect.fn("RouterEvalStore.setActiveLoraVersion")(
      function* (versionId: string | null) {
        yield* sql.withTransaction(
          Effect.gen(function* () {
            if (versionId) {
              const target = yield* sql<{ readonly version_id: string }>`
                SELECT version_id FROM pivot_router_lora_versions
                WHERE version_id = ${versionId}
                LIMIT 1
              `;
              if (target.length === 0) {
                return yield* new PivotRouterError({
                  code: "not_found",
                  message: `未找到指定的 LoRA 版本：${versionId}`,
                });
              }
            }
            yield* sql`
              UPDATE pivot_router_lora_versions
              SET active = 0, status = CASE WHEN status = 'active' THEN 'archived' ELSE status END
              WHERE active = 1
            `;
            if (versionId) {
              yield* sql`
                UPDATE pivot_router_lora_versions
                SET active = 1, status = 'active'
                WHERE version_id = ${versionId}
              `;
            }
          }),
        );
      },
      Effect.catchIf(
        (cause) => isPivotRouterError(cause),
        (err) => Effect.fail(err),
      ),
      Effect.orDie,
    ),
  });
});

export const RouterEvalStoreLive = Layer.effect(RouterEvalStore, makeRouterEvalStore);
