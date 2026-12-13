// @effect-diagnostics nodeBuiltinImport:off -- Uses node:crypto for unique IDs.
import * as NodeCrypto from "node:crypto";
import {
  IsoDateTime,
  ModelSelection,
  PivotAssistantAttachment,
  type PivotGroupChatAggregateModelStats,
  PivotGroupChatDetail,
  PivotGroupChatError,
  PivotGroupChatExecutionMode,
  PivotGroupChatFinalReport,
  PivotGroupChatLedger,
  PivotGroupChatMember,
  PivotGroupChatMessage,
  PivotGroupChatMessageKind,
  PivotGroupChatRound1Mode,
  PivotGroupChatStatus,
  PivotGroupChatStopReason,
  PivotGroupChatSummary,
  PivotGroupChatSupervisorConfig,
  PivotGroupChatSupervisorVerdict,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export interface AppendGroupChatMessageInput {
  readonly chatId: string;
  readonly round: number;
  readonly kind: PivotGroupChatMessageKind;
  readonly memberId: string | null;
  readonly senderLabel: string;
  readonly modelSelection: ModelSelection | null;
  readonly content: string;
  readonly attachments?: ReadonlyArray<PivotAssistantAttachment> | undefined;
  readonly verdict?: PivotGroupChatSupervisorVerdict | null | undefined;
  readonly backingThreadId?: string | null | undefined;
  readonly createdAt?: IsoDateTime | undefined;
}

export interface PivotGroupChatListRows {
  readonly chats: ReadonlyArray<PivotGroupChatSummary>;
  readonly backingThreadIds: ReadonlyArray<string>;
  readonly modelLeaderboard: ReadonlyArray<PivotGroupChatAggregateModelStats>;
}

export interface SourceThreadContextResult {
  readonly threadTitle: string;
  readonly projectId: string | null;
  readonly contextText: string;
}

export interface PivotGroupChatStoreShape {
  readonly listChats: () => Effect.Effect<PivotGroupChatListRows, PivotGroupChatError>;
  readonly getChat: (
    chatId: string,
  ) => Effect.Effect<PivotGroupChatDetail | null, PivotGroupChatError>;
  readonly listMessages: (
    chatId: string,
  ) => Effect.Effect<ReadonlyArray<PivotGroupChatMessage>, PivotGroupChatError>;
  readonly createChat: (chat: PivotGroupChatDetail) => Effect.Effect<void, PivotGroupChatError>;
  readonly updateChat: (chat: PivotGroupChatDetail) => Effect.Effect<void, PivotGroupChatError>;
  readonly renameChat: (
    chatId: string,
    title: string,
    updatedAt: IsoDateTime,
  ) => Effect.Effect<boolean, PivotGroupChatError>;
  readonly deleteChat: (chatId: string) => Effect.Effect<boolean, PivotGroupChatError>;
  readonly appendMessage: (
    input: AppendGroupChatMessageInput,
  ) => Effect.Effect<PivotGroupChatMessage, PivotGroupChatError>;
  readonly recoverInterruptedChats: (
    updatedAt: IsoDateTime,
  ) => Effect.Effect<number, PivotGroupChatError>;
  readonly readSourceThreadContext: (
    threadId: string,
  ) => Effect.Effect<SourceThreadContextResult | null, PivotGroupChatError>;
}

export class PivotGroupChatStore extends Context.Service<
  PivotGroupChatStore,
  PivotGroupChatStoreShape
>()("t3/pivot/PivotGroupChatStore") {}

const decodeMembersJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(PivotGroupChatMember)),
);
const encodeMembersJson = Schema.encodeSync(
  Schema.fromJsonString(Schema.Array(PivotGroupChatMember)),
);
const decodeSupervisorJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(PivotGroupChatSupervisorConfig),
);
const encodeSupervisorJson = Schema.encodeSync(
  Schema.fromJsonString(PivotGroupChatSupervisorConfig),
);
const decodeLedgerJson = Schema.decodeUnknownSync(Schema.fromJsonString(PivotGroupChatLedger));
const encodeLedgerJson = Schema.encodeSync(Schema.fromJsonString(PivotGroupChatLedger));
const decodeFinalReportJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(PivotGroupChatFinalReport),
);
const encodeFinalReportJson = Schema.encodeSync(Schema.fromJsonString(PivotGroupChatFinalReport));
const decodeModelSelectionJson = Schema.decodeUnknownSync(Schema.fromJsonString(ModelSelection));
const encodeModelSelectionJson = Schema.encodeSync(Schema.fromJsonString(ModelSelection));
const decodeVerdictJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(PivotGroupChatSupervisorVerdict),
);
const encodeVerdictJson = Schema.encodeSync(Schema.fromJsonString(PivotGroupChatSupervisorVerdict));
const decodeAttachmentsJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(PivotAssistantAttachment)),
);
const encodeAttachmentsJson = Schema.encodeSync(
  Schema.fromJsonString(Schema.Array(PivotAssistantAttachment)),
);

function nowIso(): IsoDateTime {
  return DateTime.formatIso(DateTime.nowUnsafe()) as IsoDateTime;
}

function toStoreError(prefix: string, cause: unknown): PivotGroupChatError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new PivotGroupChatError({ message: `${prefix}: ${detail}` });
}

interface ChatRow {
  readonly chat_id: string;
  readonly title: string;
  readonly project_id: string | null;
  readonly source_thread_id: string | null;
  readonly topic: string;
  readonly context_snapshot: string | null;
  readonly mode: string;
  readonly round1_mode: string;
  readonly status: string;
  readonly stop_reason: string | null;
  readonly current_round: number;
  readonly max_rounds: number;
  readonly stagnant_rounds: number;
  readonly stagnant_limit: number;
  readonly members_json: string;
  readonly supervisor_json: string;
  readonly ledger_json: string | null;
  readonly final_report_json: string | null;
  readonly last_error: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

interface MessageRow {
  readonly message_id: string;
  readonly chat_id: string;
  readonly sequence: number;
  readonly round: number;
  readonly kind: string;
  readonly member_id: string | null;
  readonly sender_label: string;
  readonly model_selection_json: string | null;
  readonly content: string;
  readonly attachments_json: string | null;
  readonly verdict_json: string | null;
  readonly backing_thread_id: string | null;
  readonly created_at: string;
}

function decodeChatRow(row: ChatRow): PivotGroupChatDetail {
  const members = decodeMembersJson(row.members_json);
  const supervisor = decodeSupervisorJson(row.supervisor_json);
  const ledger = row.ledger_json ? decodeLedgerJson(row.ledger_json) : null;
  const finalReport = row.final_report_json ? decodeFinalReportJson(row.final_report_json) : null;
  return {
    chatId: row.chat_id,
    title: row.title,
    projectId: row.project_id ?? null,
    sourceThreadId: row.source_thread_id ?? null,
    topic: row.topic,
    contextSnapshot: row.context_snapshot ?? null,
    mode: row.mode as PivotGroupChatExecutionMode,
    round1Mode: row.round1_mode as PivotGroupChatRound1Mode,
    status: row.status as PivotGroupChatStatus,
    stopReason: (row.stop_reason ?? null) as PivotGroupChatStopReason | null,
    currentRound: Number(row.current_round),
    maxRounds: Number(row.max_rounds),
    stagnantRounds: Number(row.stagnant_rounds),
    stagnantLimit: Number(row.stagnant_limit),
    members,
    supervisor,
    ledger,
    finalReport,
    lastError: row.last_error ?? null,
    activeSpeakerMemberIds: [],
    createdAt: row.created_at as IsoDateTime,
    updatedAt: row.updated_at as IsoDateTime,
  };
}

function decodeMessageRow(row: MessageRow): PivotGroupChatMessage {
  const attachments = row.attachments_json
    ? decodeAttachmentsJson(row.attachments_json)
    : undefined;
  return {
    id: row.message_id,
    chatId: row.chat_id,
    sequence: Number(row.sequence),
    round: Number(row.round),
    kind: row.kind as PivotGroupChatMessageKind,
    memberId: row.member_id ?? null,
    senderLabel: row.sender_label,
    modelSelection: row.model_selection_json
      ? decodeModelSelectionJson(row.model_selection_json)
      : null,
    content: row.content,
    ...(attachments && attachments.length > 0 ? { attachments } : {}),
    verdict: row.verdict_json ? decodeVerdictJson(row.verdict_json) : null,
    backingThreadId: row.backing_thread_id ?? null,
    createdAt: row.created_at as IsoDateTime,
  };
}

const MAX_SOURCE_CONTEXT_CHARS = 8_000;

const makePivotGroupChatStore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const listChats: PivotGroupChatStoreShape["listChats"] = () =>
    sql<ChatRow>`
      SELECT *
      FROM pivot_group_chats
      ORDER BY updated_at DESC, chat_id DESC
    `.pipe(
      Effect.mapError((cause) => toStoreError("Failed to list group chats", cause)),
      Effect.flatMap((rows) =>
        Effect.try({
          try: () => {
            const backingSet = new Set<string>();
            const chats: Array<PivotGroupChatSummary> = [];
            const leaderboardAcc = new Map<
              string,
              {
                providerInstanceId: string;
                model: string;
                displayLabel: string;
                chatCount: number;
                firstProposalAdoptedCount: number;
                followUpSuggestionsAdoptedCount: number;
                proposalsRejectedCount: number;
                heldPreviousPositionCount: number;
                concededToOtherCount: number;
                zeroAdoptedCount: number;
                adoptionRateSum: number;
                adoptionRateSamples: number;
              }
            >();

            for (const row of rows) {
              const members = decodeMembersJson(row.members_json);
              for (const member of members) {
                if (member.backingThreadId) {
                  backingSet.add(member.backingThreadId);
                }
              }
              if (row.final_report_json) {
                try {
                  const report = decodeFinalReportJson(row.final_report_json);
                  for (const stat of report.memberStats ?? []) {
                    const key = `${stat.providerInstanceId}::${stat.model}`;
                    const existing = leaderboardAcc.get(key) ?? {
                      providerInstanceId: stat.providerInstanceId,
                      model: stat.model,
                      displayLabel: `${stat.providerInstanceId} / ${stat.model}`,
                      chatCount: 0,
                      firstProposalAdoptedCount: 0,
                      followUpSuggestionsAdoptedCount: 0,
                      proposalsRejectedCount: 0,
                      heldPreviousPositionCount: 0,
                      concededToOtherCount: 0,
                      zeroAdoptedCount: 0,
                      adoptionRateSum: 0,
                      adoptionRateSamples: 0,
                    };
                    existing.chatCount += 1;
                    existing.firstProposalAdoptedCount += stat.firstProposalAdoptedCount;
                    existing.followUpSuggestionsAdoptedCount +=
                      stat.followUpSuggestionsAdoptedCount;
                    existing.proposalsRejectedCount += stat.proposalsRejectedCount;
                    existing.heldPreviousPositionCount += stat.heldPreviousPositionCount;
                    existing.concededToOtherCount += stat.concededToOtherCount;
                    existing.zeroAdoptedCount += stat.zeroAdoptedCount;
                    if (stat.totalFinalPlanItems > 0) {
                      existing.adoptionRateSum += stat.adoptionRatePercent;
                      existing.adoptionRateSamples += 1;
                    }
                    leaderboardAcc.set(key, existing);
                  }
                } catch {
                  // Ignore malformed legacy final_report_json while listing chats.
                }
              }
              chats.push({
                chatId: row.chat_id,
                title: row.title,
                projectId: row.project_id ?? null,
                sourceThreadId: row.source_thread_id ?? null,
                topic: row.topic,
                mode: row.mode as PivotGroupChatExecutionMode,
                round1Mode: row.round1_mode as PivotGroupChatRound1Mode,
                status: row.status as PivotGroupChatStatus,
                stopReason: (row.stop_reason ?? null) as PivotGroupChatStopReason | null,
                currentRound: Number(row.current_round),
                maxRounds: Number(row.max_rounds),
                stagnantRounds: Number(row.stagnant_rounds),
                memberCount: members.length,
                activeSpeakerMemberIds: [],
                createdAt: row.created_at as IsoDateTime,
                updatedAt: row.updated_at as IsoDateTime,
              });
            }

            const modelLeaderboard: PivotGroupChatAggregateModelStats[] = [
              ...leaderboardAcc.values(),
            ]
              .map((entry) => ({
                providerInstanceId: entry.providerInstanceId,
                model: entry.model,
                displayLabel: entry.displayLabel,
                chatCount: entry.chatCount,
                firstProposalAdoptedCount: entry.firstProposalAdoptedCount,
                followUpSuggestionsAdoptedCount: entry.followUpSuggestionsAdoptedCount,
                proposalsRejectedCount: entry.proposalsRejectedCount,
                heldPreviousPositionCount: entry.heldPreviousPositionCount,
                concededToOtherCount: entry.concededToOtherCount,
                zeroAdoptedCount: entry.zeroAdoptedCount,
                averageAdoptionRatePercent:
                  entry.adoptionRateSamples > 0
                    ? Math.round((entry.adoptionRateSum / entry.adoptionRateSamples) * 10) / 10
                    : 0,
              }))
              .sort(
                (a, b) =>
                  b.averageAdoptionRatePercent - a.averageAdoptionRatePercent ||
                  b.chatCount - a.chatCount ||
                  a.displayLabel.localeCompare(b.displayLabel),
              );

            return {
              chats,
              backingThreadIds: [...backingSet],
              modelLeaderboard,
            };
          },
          catch: (cause) => toStoreError("Failed to decode group chat rows", cause),
        }),
      ),
    );

  const getChat: PivotGroupChatStoreShape["getChat"] = (chatId) =>
    sql<ChatRow>`
      SELECT *
      FROM pivot_group_chats
      WHERE chat_id = ${chatId}
      LIMIT 1
    `.pipe(
      Effect.mapError((cause) => toStoreError("Failed to load group chat", cause)),
      Effect.flatMap((rows) => {
        const row = rows[0];
        if (!row) return Effect.succeed(null);
        return Effect.try({
          try: () => decodeChatRow(row),
          catch: (cause) => toStoreError("Failed to decode group chat JSON", cause),
        });
      }),
    );

  const listMessages: PivotGroupChatStoreShape["listMessages"] = (chatId) =>
    sql<MessageRow>`
      SELECT *
      FROM pivot_group_chat_messages
      WHERE chat_id = ${chatId}
      ORDER BY sequence ASC
    `.pipe(
      Effect.mapError((cause) => toStoreError("Failed to list group chat messages", cause)),
      Effect.flatMap((rows) =>
        Effect.try({
          try: () => rows.map(decodeMessageRow),
          catch: (cause) => toStoreError("Failed to decode group chat messages JSON", cause),
        }),
      ),
    );

  const createChat: PivotGroupChatStoreShape["createChat"] = (chat) =>
    Effect.try({
      try: () => ({
        membersJson: encodeMembersJson(chat.members),
        supervisorJson: encodeSupervisorJson(chat.supervisor),
        ledgerJson: chat.ledger ? encodeLedgerJson(chat.ledger) : null,
        finalReportJson: chat.finalReport ? encodeFinalReportJson(chat.finalReport) : null,
      }),
      catch: (cause) => toStoreError("Failed to encode group chat JSON", cause),
    }).pipe(
      Effect.flatMap((encoded) =>
        sql`
          INSERT INTO pivot_group_chats (
            chat_id,
            title,
            project_id,
            source_thread_id,
            topic,
            context_snapshot,
            mode,
            round1_mode,
            status,
            stop_reason,
            current_round,
            max_rounds,
            stagnant_rounds,
            stagnant_limit,
            members_json,
            supervisor_json,
            ledger_json,
            final_report_json,
            last_error,
            created_at,
            updated_at
          ) VALUES (
            ${chat.chatId},
            ${chat.title},
            ${chat.projectId},
            ${chat.sourceThreadId},
            ${chat.topic},
            ${chat.contextSnapshot},
            ${chat.mode},
            ${chat.round1Mode},
            ${chat.status},
            ${chat.stopReason},
            ${chat.currentRound},
            ${chat.maxRounds},
            ${chat.stagnantRounds},
            ${chat.stagnantLimit},
            ${encoded.membersJson},
            ${encoded.supervisorJson},
            ${encoded.ledgerJson},
            ${encoded.finalReportJson},
            ${chat.lastError},
            ${chat.createdAt},
            ${chat.updatedAt}
          )
        `.pipe(
          Effect.asVoid,
          Effect.mapError((cause) => toStoreError("Failed to insert group chat", cause)),
        ),
      ),
    );

  const updateChat: PivotGroupChatStoreShape["updateChat"] = (chat) =>
    Effect.try({
      try: () => ({
        membersJson: encodeMembersJson(chat.members),
        supervisorJson: encodeSupervisorJson(chat.supervisor),
        ledgerJson: chat.ledger ? encodeLedgerJson(chat.ledger) : null,
        finalReportJson: chat.finalReport ? encodeFinalReportJson(chat.finalReport) : null,
      }),
      catch: (cause) => toStoreError("Failed to encode group chat update JSON", cause),
    }).pipe(
      Effect.flatMap((encoded) =>
        sql`
          UPDATE pivot_group_chats
          SET
            title = ${chat.title},
            topic = ${chat.topic},
            status = ${chat.status},
            stop_reason = ${chat.stopReason},
            current_round = ${chat.currentRound},
            max_rounds = ${chat.maxRounds},
            stagnant_rounds = ${chat.stagnantRounds},
            stagnant_limit = ${chat.stagnantLimit},
            members_json = ${encoded.membersJson},
            supervisor_json = ${encoded.supervisorJson},
            ledger_json = ${encoded.ledgerJson},
            final_report_json = ${encoded.finalReportJson},
            last_error = ${chat.lastError},
            updated_at = ${chat.updatedAt}
          WHERE chat_id = ${chat.chatId}
        `.pipe(
          Effect.asVoid,
          Effect.mapError((cause) => toStoreError("Failed to update group chat", cause)),
        ),
      ),
    );

  const renameChat: PivotGroupChatStoreShape["renameChat"] = (chatId, title, updatedAt) =>
    sql`
      UPDATE pivot_group_chats
      SET title = ${title}, updated_at = ${updatedAt}
      WHERE chat_id = ${chatId}
      RETURNING chat_id
    `.pipe(
      Effect.map((rows) => rows.length > 0),
      Effect.mapError((cause) => toStoreError("Failed to rename group chat", cause)),
    );

  const deleteChat: PivotGroupChatStoreShape["deleteChat"] = (chatId) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          yield* sql`
          DELETE FROM pivot_group_chat_messages
          WHERE chat_id = ${chatId}
        `;
          const deleted = yield* sql<{ readonly chat_id: string }>`
          DELETE FROM pivot_group_chats
          WHERE chat_id = ${chatId}
          RETURNING chat_id
        `;
          return deleted.length > 0;
        }),
      )
      .pipe(Effect.mapError((cause) => toStoreError("Failed to delete group chat", cause)));

  const appendMessage: PivotGroupChatStoreShape["appendMessage"] = (input) =>
    Effect.try({
      try: () => ({
        messageId: `gmsg-${NodeCrypto.randomBytes(8).toString("hex")}`,
        createdAt: input.createdAt ?? nowIso(),
        modelSelectionJson: input.modelSelection
          ? encodeModelSelectionJson(input.modelSelection)
          : null,
        attachmentsJson:
          input.attachments && input.attachments.length > 0
            ? encodeAttachmentsJson(input.attachments)
            : null,
        verdictJson: input.verdict ? encodeVerdictJson(input.verdict) : null,
      }),
      catch: (cause) => toStoreError("Failed to encode group chat message JSON", cause),
    }).pipe(
      Effect.flatMap((prepared) =>
        sql.withTransaction(
          Effect.gen(function* () {
            const seqRows = yield* sql<{ readonly next_seq: number }>`
              SELECT COALESCE(MAX(sequence), 0) + 1 AS next_seq
              FROM pivot_group_chat_messages
              WHERE chat_id = ${input.chatId}
            `;
            const sequence = Number(seqRows[0]?.next_seq ?? 1);
            yield* sql`
              INSERT INTO pivot_group_chat_messages (
                message_id,
                chat_id,
                sequence,
                round,
                kind,
                member_id,
                sender_label,
                model_selection_json,
                content,
                attachments_json,
                verdict_json,
                backing_thread_id,
                created_at
              ) VALUES (
                ${prepared.messageId},
                ${input.chatId},
                ${sequence},
                ${input.round},
                ${input.kind},
                ${input.memberId},
                ${input.senderLabel},
                ${prepared.modelSelectionJson},
                ${input.content},
                ${prepared.attachmentsJson},
                ${prepared.verdictJson},
                ${input.backingThreadId ?? null},
                ${prepared.createdAt}
              )
            `;
            return {
              id: prepared.messageId,
              chatId: input.chatId,
              sequence,
              round: input.round,
              kind: input.kind,
              memberId: input.memberId,
              senderLabel: input.senderLabel,
              modelSelection: input.modelSelection,
              content: input.content,
              ...(input.attachments && input.attachments.length > 0
                ? { attachments: input.attachments }
                : {}),
              verdict: input.verdict ?? null,
              backingThreadId: input.backingThreadId ?? null,
              createdAt: prepared.createdAt,
            } satisfies PivotGroupChatMessage;
          }),
        ),
      ),
      Effect.mapError((cause) => toStoreError("Failed to append group chat message", cause)),
    );

  const recoverInterruptedChats: PivotGroupChatStoreShape["recoverInterruptedChats"] = (
    updatedAt,
  ) =>
    sql<{ readonly chat_id: string }>`
      UPDATE pivot_group_chats
      SET
        status = 'paused',
        last_error = COALESCE(last_error, 'Server restarted while discussion was active.'),
        updated_at = ${updatedAt}
      WHERE status IN ('running', 'synthesizing')
      RETURNING chat_id
    `.pipe(
      Effect.map((rows) => rows.length),
      Effect.mapError((cause) => toStoreError("Failed to recover interrupted group chats", cause)),
    );

  const readSourceThreadContext: PivotGroupChatStoreShape["readSourceThreadContext"] = Effect.fn(
    "PivotGroupChatStore.readSourceThreadContext",
  )(
    function* (threadId) {
      const threadRows = yield* sql<{
        readonly title: string;
        readonly project_id: string | null;
      }>`
        SELECT title, project_id
        FROM orchestration_v2_projection_threads
        WHERE thread_id = ${threadId}
          AND deleted_at IS NULL
        LIMIT 1
      `;
      const thread = threadRows[0];
      if (!thread) return null;

      const messageRows = yield* sql<{
        readonly role: string;
        readonly message_text: string | null;
        readonly created_at: string;
      }>`
        SELECT
          role,
          json_extract(payload_json, '$.text') AS message_text,
          created_at
        FROM orchestration_v2_projection_messages
        WHERE thread_id = ${threadId}
          AND role IN ('user', 'assistant')
        ORDER BY created_at DESC, message_id DESC
        LIMIT 14
      `;

      const lines = [...messageRows]
        .reverse()
        .filter((row) => typeof row.message_text === "string" && row.message_text.trim().length > 0)
        .map((row) => {
          const speaker = row.role === "user" ? "User" : "Assistant";
          const trimmed = row.message_text!.trim();
          const clipped = trimmed.length > 1400 ? `${trimmed.slice(0, 1400)}…` : trimmed;
          return `[${speaker}]: ${clipped}`;
        });

      let contextText = [`Source Thread: ${thread.title}`, ...lines].join("\n\n");
      if (contextText.length > MAX_SOURCE_CONTEXT_CHARS) {
        contextText = contextText.slice(contextText.length - MAX_SOURCE_CONTEXT_CHARS);
      }
      return {
        threadTitle: thread.title,
        projectId: thread.project_id ?? null,
        contextText,
      };
    },
    Effect.mapError((cause) => toStoreError("Failed to read source thread context", cause)),
  );

  return PivotGroupChatStore.of({
    listChats,
    getChat,
    listMessages,
    createChat,
    updateChat,
    renameChat,
    deleteChat,
    appendMessage,
    recoverInterruptedChats,
    readSourceThreadContext,
  });
});

export const PivotGroupChatStoreLive = Layer.effect(PivotGroupChatStore, makePivotGroupChatStore);
