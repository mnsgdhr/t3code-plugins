import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  type ChatAttachment,
  ModelSelection,
  PivotGroupChatError,
  type PivotGroupChatMember,
  type PivotGroupChatSnapshot,
  ProviderInstanceId,
} from "@t3tools/contracts";
import {
  decodeJsonReply,
  TranscriptionPostProcessingOutput,
} from "@t3tools/provider-core/server/textGenerationOperations";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { runPivotMigrations } from "./PivotSchemaMigrations.ts";
import {
  buildFallbackFinalReport,
  buildFinalReportPrompt,
  buildFullTranscriptMarkdown,
  buildMemberTurnPrompt,
  buildStatsAuditPrompt,
  buildSupervisorAuditPrompt,
  computeNormalizedMemberStats,
  computeRoundSpeakerOrder,
  evaluateGuardrailDecision,
  parseFinalReport,
  parseStatsAudit,
  parseSupervisorVerdict,
} from "./PivotGroupChatPrompts.ts";
import {
  PivotGroupChatRunner,
  PivotGroupChatRunnerLive,
  type PivotGroupChatRunnerShape,
} from "./PivotGroupChatRunner.ts";
import {
  PivotGroupChatQuotaPollIntervalMs,
  PivotGroupChatService,
  PivotGroupChatServiceLive,
} from "./PivotGroupChatService.ts";
import { PivotGroupChatStore, PivotGroupChatStoreLive } from "./PivotGroupChatStore.ts";
import { detectSoftQuotaReply, parseQuotaResetAtIso } from "./SmartRouterQuotaTracker.ts";

const makeModel = (provider: string, model: string): ModelSelection => ({
  instanceId: ProviderInstanceId.make(provider),
  model,
});

const SAMPLE_MEMBERS_INPUT = [
  {
    displayName: "Codex · 架构",
    rolePrompt: "关注简洁性与可维护性",
    modelSelection: makeModel("codex", "gpt-5.4"),
  },
  {
    displayName: "Claude · 批评者",
    rolePrompt: "专找边界漏洞与竞态",
    modelSelection: makeModel("claudeAgent", "claude-opus-4-6"),
  },
  {
    displayName: "Pi · 性能",
    rolePrompt: "关注性能与内存开销",
    modelSelection: makeModel("pi", "gemini-3-pro"),
  },
];

function makeTestLayer(
  mockRunner: PivotGroupChatRunnerShape,
  options?: { readonly quotaPollIntervalMs?: number },
) {
  const baseDb = SqlitePersistence.layerMemory;
  const fsConfig = ServerConfig.layerTest(process.cwd(), { prefix: "t3-group-chat-test-" }).pipe(
    Layer.provideMerge(NodeServices.layer),
  );
  const migrationSetup = Layer.effectDiscard(
    Effect.gen(function* () {
      yield* runMigrations();
      yield* runPivotMigrations();
    }),
  ).pipe(Layer.provide(baseDb));

  const runnerLayer = Layer.succeed(PivotGroupChatRunner, mockRunner);
  const storeLayer = PivotGroupChatStoreLive.pipe(Layer.provide(baseDb));
  const quotaPollLayer = Layer.succeed(
    PivotGroupChatQuotaPollIntervalMs,
    options?.quotaPollIntervalMs ?? 60_000,
  );
  const serviceLayer = PivotGroupChatServiceLive.pipe(
    Layer.provide(Layer.mergeAll(storeLayer, runnerLayer, fsConfig, quotaPollLayer)),
  );
  return Layer.mergeAll(baseDb, fsConfig, migrationSetup, storeLayer, serviceLayer);
}

describe("PivotGroupChatPrompts helpers", () => {
  it("keeps round 1 parallel order and rotates leads cleanly via shuffled-bag from round 2", () => {
    const members: ReadonlyArray<PivotGroupChatMember> = SAMPLE_MEMBERS_INPUT.map((m, idx) => ({
      id: `m${idx + 1}`,
      displayName: m.displayName,
      rolePrompt: m.rolePrompt,
      modelSelection: m.modelSelection,
      backingThreadId: null,
      colorToken: "sky",
    }));

    assert.deepStrictEqual(
      computeRoundSpeakerOrder(members, 1, "chat-a").map((m) => m.id),
      ["m1", "m2", "m3"],
    );

    // Deterministic per (chatId, round) and each 3-round cycle covers every member as lead once.
    for (const cycleStart of [2, 5, 8]) {
      const cycleLeads: string[] = [];
      for (let r = cycleStart; r < cycleStart + members.length; r += 1) {
        const orderA = computeRoundSpeakerOrder(members, r, "chat-a").map((m) => m.id);
        const orderAgain = computeRoundSpeakerOrder(members, r, "chat-a").map((m) => m.id);
        assert.deepStrictEqual(orderA, orderAgain);
        assert.strictEqual(new Set(orderA).size, 3);
        cycleLeads.push(orderA[0]!);
      }
      assert.strictEqual(new Set(cycleLeads).size, 3);
    }

    // Different chatIds don't all produce the exact same Round 2 lead.
    const distinctR2Leads = new Set(
      ["chat-1", "chat-2", "chat-3", "chat-4", "chat-5", "chat-6"].map(
        (id) => computeRoundSpeakerOrder(members, 2, id)[0]?.id,
      ),
    );
    assert.isTrue(distinctR2Leads.size >= 2);
  });

  it("parses fenced supervisor JSON and falls back cleanly on invalid output", () => {
    const parsed = parseSupervisorVerdict(
      [
        "```json",
        JSON.stringify({
          decision: "continue",
          reason: "第1轮提出两种不同索引方案，存在新论证",
          noveltyAssessment: {
            hasNewArguments: true,
            hasNewEvidence: true,
            hasPositionShift: false,
            summary: "Claude 提供了 lines 40-55 的锁顺序实证",
          },
          consensusPoints: ["需要幂等索引"],
          unresolvedIssues: [
            {
              topic: "锁粒度",
              positions: { "Codex · 架构": "行锁", "Claude · 批评者": "事务锁" },
            },
          ],
          nextRoundFocus: "聚焦行锁与事务锁的死锁风险",
        }),
        "```",
      ].join("\n"),
      null,
    );

    assert.strictEqual(parsed.decision, "continue");
    assert.strictEqual(parsed.noveltyAssessment.hasNewEvidence, true);
    assert.strictEqual(parsed.consensusPoints[0], "需要幂等索引");
    assert.strictEqual(parsed.unresolvedIssues.length, 1);

    const fallback = parseSupervisorVerdict("not json at all", null);
    assert.strictEqual(fallback.decision, "continue");
    assert.strictEqual(fallback.noveltyAssessment.hasNewArguments, true);
  });

  it("enforces deterministic stagnation fuse and maxRounds cap", () => {
    const stagnantVerdict = parseSupervisorVerdict(
      JSON.stringify({
        decision: "continue",
        reason: "双方仍在重复",
        noveltyAssessment: {
          hasNewArguments: false,
          hasNewEvidence: false,
          hasPositionShift: false,
          summary: "无新信息",
        },
        consensusPoints: [],
        unresolvedIssues: [],
        nextRoundFocus: "继续讨论",
      }),
      null,
    );

    const r1 = evaluateGuardrailDecision({
      verdict: stagnantVerdict,
      currentRound: 1,
      maxRounds: 10,
      prevStagnantRounds: 0,
      stagnantLimit: 2,
    });
    assert.deepStrictEqual(r1, { action: "continue", nextStagnantRounds: 1 });

    const r2 = evaluateGuardrailDecision({
      verdict: stagnantVerdict,
      currentRound: 2,
      maxRounds: 10,
      prevStagnantRounds: r1.nextStagnantRounds,
      stagnantLimit: 2,
    });
    assert.deepStrictEqual(r2, { action: "stop_stalled", nextStagnantRounds: 2 });

    const activeVerdict = parseSupervisorVerdict(
      JSON.stringify({
        decision: "continue",
        reason: "仍有新观点",
        noveltyAssessment: {
          hasNewArguments: true,
          hasNewEvidence: false,
          hasPositionShift: false,
          summary: "新观点",
        },
        consensusPoints: [],
        unresolvedIssues: [],
        nextRoundFocus: "继续",
      }),
      null,
    );
    const capped = evaluateGuardrailDecision({
      verdict: activeVerdict,
      currentRound: 5,
      maxRounds: 5,
      prevStagnantRounds: 1,
      stagnantLimit: 2,
    });
    assert.deepStrictEqual(capped, { action: "stop_max_rounds", nextStagnantRounds: 0 });
  });
});

const isTerminalStatus = (status: PivotGroupChatSnapshot["chat"]["status"]) =>
  status === "completed" || status === "stopped" || status === "paused" || status === "error";

const waitForTerminalStatus = Effect.fn("waitForTerminalStatus")(function* (
  service: PivotGroupChatService["Service"],
  chatId: string,
) {
  const result = yield* service.subscribeChat({ chatId }).pipe(
    Stream.filter((snap) => isTerminalStatus(snap.chat.status)),
    Stream.runHead,
  );
  if (Option.isSome(result)) {
    return result.value;
  }
  throw new Error(`Stream ended before group chat ${chatId} reached terminal status`);
});

describe("PivotGroupChatService", () => {
  it.live("runs blind round 1 then sequential round 2 until supervisor consensus", () => {
    const speakersOrder: string[] = [];
    let auditCalls = 0;

    const mockRunner: PivotGroupChatRunnerShape = {
      validateModels: () => Effect.void,
      runMemberTurn: ({ member, round }) =>
        Effect.sync(() => {
          speakersOrder.push(`r${round}:${member.displayName}`);
          return {
            content:
              round === 1
                ? `${member.displayName} 初始主张（第1轮）`
                : `${member.displayName} 同意采纳统一方案（第2轮）`,
            backingThreadId: `thread-${member.id}`,
          };
        }),
      runSupervisorAudit: ({ chat }) =>
        Effect.sync(() => {
          auditCalls += 1;
          if (chat.currentRound === 1) {
            return JSON.stringify({
              decision: "continue",
              reason: "第1轮提出多维分析，存在分歧，进入第2轮对质",
              noveltyAssessment: {
                hasNewArguments: true,
                hasNewEvidence: true,
                hasPositionShift: false,
                summary: "首轮亮明三种维度",
              },
              consensusPoints: ["优先保证隔离迁移"],
              unresolvedIssues: [
                {
                  topic: "缓存策略",
                  positions: {
                    "Codex · 架构": "内存 Map",
                    "Claude · 批评者": "SQLite 持久化",
                  },
                },
              ],
              nextRoundFocus: "聚焦缓存一致性",
            });
          }
          return JSON.stringify({
            decision: "consensus",
            reason: "三方在第2轮全部同意采用 SQLite + 内存缓存方案",
            noveltyAssessment: {
              hasNewArguments: false,
              hasNewEvidence: false,
              hasPositionShift: true,
              summary: "全员达成一致",
            },
            consensusPoints: ["优先保证隔离迁移", "采用 SQLite + 内存热读"],
            unresolvedIssues: [],
            nextRoundFocus: null,
          });
        }),
      runReportSynthesis: () =>
        Effect.succeed(
          JSON.stringify({
            title: "最终共识方案",
            summary: "经过 2 轮讨论，3 个 Agent 全部达成一致。",
            consensusPoints: ["优先保证隔离迁移", "采用 SQLite + 内存热读"],
            unresolvedIssues: [],
            memberPositions: SAMPLE_MEMBERS_INPUT.map((m, idx) => ({
              memberId: `mem-${idx + 1}`,
              displayName: m.displayName,
              stance: "赞成最终方案",
              keyEvidence: ["方案已对齐"],
            })),
            humanDecisionQuestions: [],
            recommendedPlanMarkdown: "## 最终共识方案\n1. 执行隔离迁移\n2. 落库 + 订阅推流",
          }),
        ),
    };

    const layer = makeTestLayer(mockRunner);
    return Effect.gen(function* () {
      const service = yield* PivotGroupChatService;
      const created = yield* service.createChat({
        title: "状态同步架构讨论",
        topic: "群聊实时状态同步如何设计？",
        mode: "deep",
        round1Mode: "blind",
        members: SAMPLE_MEMBERS_INPUT,
        supervisor: { modelSelection: makeModel("claudeAgent", "claude-sonnet-4-6"), maxRounds: 8 },
      });

      const snap = yield* waitForTerminalStatus(service, created.chat.chatId);

      assert.strictEqual(snap.chat.status, "completed");
      assert.strictEqual(snap.chat.stopReason, "consensus");
      assert.strictEqual(snap.chat.currentRound, 2);
      assert.strictEqual(auditCalls, 2);
      assert.strictEqual(snap.chat.finalReport?.outcome, "consensus");
      assert.isTrue(snap.chat.members.every((m) => m.backingThreadId?.startsWith("thread-")));
      assert.deepStrictEqual(
        speakersOrder.slice(3),
        computeRoundSpeakerOrder(snap.chat.members, 2, snap.chat.chatId).map(
          (m) => `r2:${m.displayName}`,
        ),
      );
    }).pipe(Effect.provide(layer), Effect.scoped);
  });

  it.live(
    "stops via deterministic stagnation fuse when consecutive rounds add no new arguments or evidence",
    () => {
      let roundsSeen = 0;

      const mockRunner: PivotGroupChatRunnerShape = {
        validateModels: () => Effect.void,
        runMemberTurn: ({ member, round }) =>
          Effect.succeed({
            content: `${member.displayName} 坚持原观点（第${round}轮）`,
            backingThreadId: null,
          }),
        runSupervisorAudit: ({ chat }) =>
          Effect.sync(() => {
            roundsSeen = chat.currentRound;
            return JSON.stringify({
              decision: "continue",
              reason: "仍在各执一词",
              noveltyAssessment: {
                hasNewArguments: false,
                hasNewEvidence: false,
                hasPositionShift: false,
                summary: "无新观点或实证",
              },
              consensusPoints: ["需要支持异步取消"],
              unresolvedIssues: [
                {
                  topic: "首轮是否盲答",
                  positions: {
                    "Codex · 架构": "盲答防从众",
                    "Claude · 批评者": "轮流更连贯",
                  },
                },
              ],
              nextRoundFocus: "请拿出新实证",
            });
          }),
        runReportSynthesis: () =>
          Effect.succeed(
            JSON.stringify({
              title: "多方分歧决策报告",
              summary: "连续 2 轮无新增观点与实证，监督员已叫停并整理双方观点。",
              consensusPoints: ["需要支持异步取消"],
              unresolvedIssues: [
                {
                  topic: "首轮是否盲答",
                  positions: {
                    "Codex · 架构": "盲答防从众",
                    "Claude · 批评者": "轮流更连贯",
                  },
                },
              ],
              memberPositions: [
                {
                  memberId: "m1",
                  displayName: "Codex · 架构",
                  stance: "支持盲答",
                  keyEvidence: [],
                },
                {
                  memberId: "m2",
                  displayName: "Claude · 批评者",
                  stance: "支持顺序轮流",
                  keyEvidence: [],
                },
              ],
              humanDecisionQuestions: ["首轮默认采用盲答还是严格轮流？"],
              recommendedPlanMarkdown: "## 分歧报告\n请人类拍板首轮策略",
            }),
          ),
      };

      const layer = makeTestLayer(mockRunner);
      return Effect.gen(function* () {
        const service = yield* PivotGroupChatService;
        const created = yield* service.createChat({
          topic: "讨论首轮发言方式",
          mode: "fast",
          round1Mode: "sequential",
          members: SAMPLE_MEMBERS_INPUT,
          supervisor: {
            modelSelection: makeModel("codex", "gpt-5.4"),
            maxRounds: 20,
            stagnantLimit: 2,
          },
        });

        const snap = yield* waitForTerminalStatus(service, created.chat.chatId);
        assert.strictEqual(roundsSeen, 2);
        assert.strictEqual(snap.chat.status, "stopped");
        assert.strictEqual(snap.chat.stopReason, "stalled");
        assert.strictEqual(snap.chat.stagnantRounds, 2);
        assert.strictEqual(snap.chat.finalReport?.outcome, "diverged");
        assert.strictEqual(snap.chat.finalReport?.consensusPoints[0], "需要支持异步取消");
        assert.strictEqual(snap.chat.finalReport?.unresolvedIssues.length, 1);

        yield* service.renameChat({ chatId: created.chat.chatId, title: "已重命名群聊" });
        const renamed = yield* service.getChat({ chatId: created.chat.chatId });
        assert.strictEqual(renamed.chat.title, "已重命名群聊");

        const delRes = yield* service.deleteChat({ chatId: created.chat.chatId });
        assert.strictEqual(delRes.deleted, true);
      }).pipe(Effect.provide(layer), Effect.scoped);
    },
  );

  it.live(
    "stops at maxRounds and supports human interjection resuming to consensus plus crash recovery",
    () =>
      Effect.gen(function* () {
        const phaseRef = yield* Ref.make<"initial" | "resumed">("initial");

        const mockRunner: PivotGroupChatRunnerShape = {
          validateModels: () => Effect.void,
          runMemberTurn: ({ member, round }) =>
            Effect.succeed({
              content: `${member.displayName} 发言 R${round}`,
              backingThreadId: null,
            }),
          runSupervisorAudit: () =>
            Effect.gen(function* () {
              const phase = yield* Ref.get(phaseRef);
              if (phase === "initial") {
                return JSON.stringify({
                  decision: "continue",
                  reason: "提出了新细节但仍未一致",
                  noveltyAssessment: {
                    hasNewArguments: true,
                    hasNewEvidence: false,
                    hasPositionShift: false,
                    summary: "有新维度补充",
                  },
                  consensusPoints: ["共性目标确认"],
                  unresolvedIssues: [{ topic: "细节实现", positions: { A: "方案1", B: "方案2" } }],
                  nextRoundFocus: "细化方案1 vs 方案2",
                });
              }
              return JSON.stringify({
                decision: "consensus",
                reason: "收到人类拍板后全员达成一致",
                noveltyAssessment: {
                  hasNewArguments: false,
                  hasNewEvidence: false,
                  hasPositionShift: true,
                  summary: "全员采纳人类约束",
                },
                consensusPoints: ["采纳方案1"],
                unresolvedIssues: [],
                nextRoundFocus: null,
              });
            }),
          runReportSynthesis: ({ chat }) =>
            Effect.succeed(
              JSON.stringify({
                title: `${chat.title} 报告`,
                summary: "已汇总",
                consensusPoints: chat.ledger?.consensusPoints ?? [],
                unresolvedIssues: chat.ledger?.unresolvedIssues ?? [],
                memberPositions: [],
                humanDecisionQuestions: [],
                recommendedPlanMarkdown: "# 汇总正文",
              }),
            ),
        };

        const layer = makeTestLayer(mockRunner);
        yield* Effect.gen(function* () {
          const service = yield* PivotGroupChatService;
          const store = yield* PivotGroupChatStore;
          const sql = yield* SqlClient.SqlClient;

          const created = yield* service.createChat({
            topic: "测试最大轮次与插话恢复",
            mode: "fast",
            members: SAMPLE_MEMBERS_INPUT.slice(0, 2),
            supervisor: {
              modelSelection: makeModel("codex", "gpt-5.4"),
              maxRounds: 2,
              stagnantLimit: 2,
            },
          });

          const cappedSnap = yield* waitForTerminalStatus(service, created.chat.chatId);
          assert.strictEqual(cappedSnap.chat.status, "stopped");
          assert.strictEqual(cappedSnap.chat.stopReason, "max_rounds");
          assert.strictEqual(cappedSnap.chat.currentRound, 2);

          yield* Ref.set(phaseRef, "resumed");
          yield* service.interject({
            chatId: created.chat.chatId,
            text: "拍板采用方案1，请各位在此基础上确认细节。",
            resumeDiscussion: true,
          });
          const resumedSnap = yield* waitForTerminalStatus(service, created.chat.chatId);
          assert.strictEqual(resumedSnap.chat.status, "completed");
          assert.strictEqual(resumedSnap.chat.stopReason, "consensus");
          assert.strictEqual(resumedSnap.chat.currentRound, 3);

          yield* sql`
            UPDATE pivot_group_chats
            SET status = 'running'
            WHERE chat_id = ${created.chat.chatId}
          `;
          const recoveredCount = yield* store.recoverInterruptedChats("2026-12-08T00:00:00Z");
          assert.strictEqual(recoveredCount, 1);
          const recovered = yield* service.getChat({ chatId: created.chat.chatId });
          assert.strictEqual(recovered.chat.status, "paused");
        }).pipe(Effect.provide(layer), Effect.scoped);
      }),
  );

  it.effect("decodeJsonReply unwraps generateTranscriptionPostProcessing fallback safely", () =>
    Effect.gen(function* () {
      const wrapped = yield* decodeJsonReply(
        {
          operation: "generateTranscriptionPostProcessing",
          outputSchema: TranscriptionPostProcessingOutput,
        },
        "Antigravity",
        '{"transcription":"hello"}',
      );
      assert.strictEqual(wrapped.transcription, "hello");

      const markdown = "### 核心立场\n方案 A";
      const unwrappedMd = yield* decodeJsonReply(
        {
          operation: "generateTranscriptionPostProcessing",
          outputSchema: TranscriptionPostProcessingOutput,
        },
        "Pi",
        markdown,
      );
      assert.strictEqual(unwrappedMd.transcription, markdown);

      const supervisorJson = '{"decision":"continue","reason":"ok"}';
      const unwrappedJson = yield* decodeJsonReply(
        {
          operation: "generateTranscriptionPostProcessing",
          outputSchema: TranscriptionPostProcessingOutput,
        },
        "Antigravity",
        supervisorJson,
      );
      assert.strictEqual(unwrappedJson.transcription, supervisorJson);

      const badTitle = yield* decodeJsonReply(
        {
          operation: "generateThreadTitle",
          outputSchema: Schema.Struct({ title: Schema.String }),
        },
        "Pi",
        "not json at all",
      ).pipe(Effect.result);
      assert.strictEqual(badTitle._tag, "Failure");
    }),
  );

  it("includes objective non-sycophantic principles and concise table/Mermaid instructions in prompts", () => {
    const members: ReadonlyArray<PivotGroupChatMember> = SAMPLE_MEMBERS_INPUT.slice(0, 2).map(
      (m, idx) => ({
        id: `m${idx + 1}`,
        displayName: m.displayName,
        rolePrompt: null,
        modelSelection: m.modelSelection,
        backingThreadId: null,
        colorToken: "sky",
      }),
    );
    const chat = {
      chatId: "chat-prompt-test",
      title: "新群聊",
      topic: "选型对比",
      projectId: null,
      sourceThreadId: null,
      contextSnapshot: null,
      mode: "fast" as const,
      round1Mode: "blind" as const,
      status: "running" as const,
      stopReason: null,
      currentRound: 1,
      maxRounds: 8,
      stagnantRounds: 0,
      stagnantLimit: 2,
      activeSpeakerMemberIds: [],
      members,
      supervisor: {
        modelSelection: makeModel("codex", "gpt-5.4"),
        maxRounds: 8,
        stagnantLimit: 2,
      },
      ledger: null,
      finalReport: null,
      lastError: null,
      createdAt: "2026-12-08T00:00:00Z",
      updatedAt: "2026-12-08T00:00:00Z",
    };

    const memberPrompt = buildMemberTurnPrompt({
      chat,
      member: members[0]!,
      round: 1,
      isIncrementalThreadTurn: false,
      currentRoundPriorMessages: [],
      allMessages: [],
      nextRoundFocus: null,
    });
    assert.include(memberPrompt, "不刻意逢迎");
    assert.include(memberPrompt, "不刻意刁难");
    assert.include(memberPrompt, "赞同前再想一步");

    const auditPrompt = buildSupervisorAuditPrompt({
      chat,
      round: 1,
      roundMessages: [],
      humanInterjections: [],
    });
    assert.include(auditPrompt, "言简意赅");

    const reportPrompt = buildFinalReportPrompt({
      chat,
      allMessages: [],
      outcome: "diverged",
      stopReason: "stalled",
    });
    assert.include(reportPrompt, "Markdown 表格");
    assert.include(reportPrompt, "Mermaid");
  });

  it.live(
    "creates idle room without topic and starts multimodal discussion on first interject",
    () => {
      const seenAttachments: Array<ReadonlyArray<ChatAttachment>> = [];

      const mockRunner: PivotGroupChatRunnerShape = {
        validateModels: () => Effect.void,
        runMemberTurn: ({ member, attachments }) =>
          Effect.sync(() => {
            if (attachments) seenAttachments.push(attachments);
            return {
              content: `${member.displayName} 基于截图与文档给出客观评估。`,
              backingThreadId: null,
            };
          }),
        runSupervisorAudit: () =>
          Effect.succeed(
            JSON.stringify({
              decision: "consensus",
              reason: "双方一致认同方案 A",
              noveltyAssessment: {
                hasNewArguments: true,
                hasNewEvidence: true,
                hasPositionShift: false,
                summary: "基于附件事实达成一致",
              },
              consensusPoints: ["采纳方案 A"],
              unresolvedIssues: [],
              nextRoundFocus: null,
            }),
          ),
        runReportSynthesis: () =>
          Effect.succeed(
            JSON.stringify({
              title: "图表评估结论",
              summary: "各方一致通过方案 A。",
              consensusPoints: ["采纳方案 A"],
              unresolvedIssues: [],
              memberPositions: [
                {
                  memberId: "m1",
                  displayName: "Codex",
                  stance: "赞成 A",
                  keyEvidence: ["截图指标"],
                },
              ],
              humanDecisionQuestions: [],
              recommendedPlanMarkdown: "| 维度 | 结论 |\n| --- | --- |\n| 方案 | A |",
            }),
          ),
      };

      const layer = makeTestLayer(mockRunner);
      const tinyPngBase64 = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").toString(
        "base64",
      );
      const notesBase64 = Buffer.from("# 设计约束\n延迟必须 < 50ms", "utf8").toString("base64");

      return Effect.gen(function* () {
        const service = yield* PivotGroupChatService;
        const created = yield* service.createChat({
          mode: "fast",
          members: [
            {
              displayName: "Codex",
              rolePrompt: null,
              modelSelection: makeModel("codex", "gpt-5.4"),
            },
            {
              displayName: "Claude",
              rolePrompt: null,
              modelSelection: makeModel("claudeAgent", "claude-opus-4-6"),
            },
          ],
          supervisor: { modelSelection: makeModel("codex", "gpt-5.4"), maxRounds: 6 },
        });

        assert.strictEqual(created.chat.status, "idle");
        assert.strictEqual(created.chat.title, "新群聊");
        assert.strictEqual(created.chat.topic, "");
        assert.strictEqual(created.messages.length, 0);

        yield* service.interject({
          chatId: created.chat.chatId,
          text: "请对比截图里的两条技术路线",
          attachments: [
            {
              name: "whiteboard.png",
              mimeType: "image/png",
              dataBase64: tinyPngBase64,
              sizeBytes: Buffer.from(tinyPngBase64, "base64").length,
            },
            {
              name: "constraints.md",
              mimeType: "text/markdown",
              dataBase64: notesBase64,
              sizeBytes: Buffer.from(notesBase64, "base64").length,
            },
          ],
          resumeDiscussion: true,
        });

        const snap = yield* waitForTerminalStatus(service, created.chat.chatId);
        assert.strictEqual(snap.chat.status, "completed");
        assert.strictEqual(snap.chat.topic, "请对比截图里的两条技术路线");
        assert.notStrictEqual(snap.chat.title, "新群聊");

        const firstUserMsg = snap.messages.find((m) => m.kind === "user");
        assert.isDefined(firstUserMsg);
        assert.strictEqual(firstUserMsg?.attachments?.length, 2);
        assert.strictEqual(firstUserMsg?.attachments?.[0]?.kind, "image");
        assert.include(
          firstUserMsg?.attachments?.[0]?.url ?? "",
          "/api/pivot/assistant/attachments/",
        );
        assert.include(firstUserMsg?.attachments?.[1]?.textPreview ?? "", "延迟必须 < 50ms");

        assert.isTrue(seenAttachments.length >= 2);
        assert.strictEqual(seenAttachments[0]?.[0]?.type, "image");
        assert.include(snap.chat.finalReport?.transcriptMarkdown ?? "", "whiteboard.png");
        assert.include(
          snap.chat.finalReport?.transcriptMarkdown ?? "",
          "基于截图与文档给出客观评估",
        );
        assert.strictEqual(snap.chat.finalReport?.memberStats?.length, 2);

        const listRes = yield* service.listChats();
        assert.isTrue((listRes.modelLeaderboard?.length ?? 0) >= 2);
      }).pipe(Effect.provide(layer), Effect.scoped);
    },
  );

  it.live("blocks discussion entry points on model verification and allows a clean retry", () =>
    Effect.gen(function* () {
      let available = false;
      const checked: string[] = [];
      const runner = yield* PivotGroupChatRunner.pipe(
        Effect.provide(
          PivotGroupChatRunnerLive.pipe(
            Layer.provide([
              Layer.mock(ThreadLaunch.ThreadLaunchService)({}),
              Layer.mock(ThreadManagement.ThreadManagementService)({}),
              Layer.mock(ProjectService.ProjectService)({}),
              Layer.mock(TextGeneration.TextGeneration)({
                generateTranscriptionPostProcessing: generateProbe,
              }),
            ]),
          ),
        ),
      );
      const members = SAMPLE_MEMBERS_INPUT.slice(0, 2);
      const supervisor = makeModel("antigravity", "gemini-4-neon");
      const serviceLayer = makeTestLayer(runner);
      yield* Effect.gen(function* () {
        const service = yield* PivotGroupChatService;
        const config = {
          mode: "fast" as const,
          members,
          supervisor: { modelSelection: supervisor },
        };
        const created = yield* service.createChat(config);
        const chatId = created.chat.chatId;

        const assertBlocked = (effect: ReturnType<typeof service.startChat>) =>
          Effect.gen(function* () {
            const error = yield* Effect.flip(effect);
            assert.include(error.message, "Model verification failed.");
            assert.include(error.message, "claude-opus-4-6");
            assert.include(error.message, "gemini-4-neon");
            assert.include(error.message, "Verification Required");
          });

        yield* assertBlocked(service.createChat({ ...config, topic: "Discuss this" }));
        yield* assertBlocked(service.startChat({ chatId }));
        yield* assertBlocked(service.resumeChat({ chatId }));
        yield* assertBlocked(service.interject({ chatId, text: "Discuss this" }));
        assert.lengthOf(checked, 12);

        const unchanged = yield* service.getChat({ chatId });
        assert.strictEqual(unchanged.chat.status, "idle");
        assert.strictEqual(unchanged.chat.currentRound, 0);
        assert.strictEqual(unchanged.chat.topic, "");
        assert.isEmpty(unchanged.messages);
        assert.lengthOf((yield* service.listChats()).chats, 1);

        available = true;
        const started = yield* service.interject({ chatId, text: "Discuss this" });
        assert.strictEqual(started.chat.status, "running");
        assert.strictEqual(started.messages.filter((message) => message.kind === "user").length, 1);
      }).pipe(Effect.provide(serviceLayer));

      function generateProbe(input: TextGeneration.TranscriptionPostProcessingInput) {
        return Effect.sync(() => {
          const token = input.prompt.match(/PIVOT-[0-9a-f]+/)?.[0];
          if (!token) return { transcription: "Test discussion reply" };
          assert.notInclude(input.prompt, "Discuss this");
          checked.push(input.modelSelection.model);
          return {
            transcription:
              available || input.modelSelection.model === "gpt-5.4"
                ? input.modelSelection.model === "gemini-4-neon"
                  ? `\`${token}\`.`
                  : token
                : "Verification Required",
          };
        });
      }
    }),
  );

  it("computes co-proposal attribution >= 100% adoption rate and builds full transcript markdown", () => {
    const members: ReadonlyArray<PivotGroupChatMember> = [
      {
        id: "m1",
        displayName: "Codex",
        rolePrompt: null,
        modelSelection: makeModel("codex", "gpt-5.4"),
        backingThreadId: null,
        colorToken: "sky",
      },
      {
        id: "m2",
        displayName: "Claude",
        rolePrompt: null,
        modelSelection: makeModel("claudeAgent", "claude-opus-4-6"),
        backingThreadId: null,
        colorToken: "violet",
      },
      {
        id: "m3",
        displayName: "Pi",
        rolePrompt: null,
        modelSelection: makeModel("pi", "gemini-3-pro"),
        backingThreadId: null,
        colorToken: "amber",
      },
    ];
    const chat = {
      chatId: "chat-stats-test",
      title: "方案评审",
      topic: "架构选型",
      projectId: null,
      sourceThreadId: null,
      contextSnapshot: null,
      mode: "fast" as const,
      round1Mode: "blind" as const,
      status: "completed" as const,
      stopReason: "consensus" as const,
      currentRound: 2,
      maxRounds: 8,
      stagnantRounds: 0,
      stagnantLimit: 2,
      activeSpeakerMemberIds: [],
      members,
      supervisor: {
        modelSelection: makeModel("codex", "gpt-5.4"),
        maxRounds: 8,
        stagnantLimit: 2,
      },
      ledger: null,
      finalReport: null,
      lastError: null,
      createdAt: "2026-12-08T00:00:00Z",
      updatedAt: "2026-12-08T00:02:00Z",
    };

    const messages = [
      {
        id: "u1",
        chatId: chat.chatId,
        sequence: 1,
        round: 0,
        kind: "user" as const,
        memberId: null,
        senderLabel: "发起人",
        modelSelection: null,
        content: "选型评审",
        backingThreadId: null,
        createdAt: "2026-12-08T00:00:01Z",
      },
      {
        id: "a1",
        chatId: chat.chatId,
        sequence: 2,
        round: 1,
        kind: "agent_turn" as const,
        memberId: "m1",
        senderLabel: "Codex",
        modelSelection: makeModel("codex", "gpt-5.4"),
        content: "提议采用方案 1 与方案 2",
        backingThreadId: null,
        createdAt: "2026-12-08T00:00:10Z",
      },
      {
        id: "a2",
        chatId: chat.chatId,
        sequence: 3,
        round: 1,
        kind: "agent_turn" as const,
        memberId: "m2",
        senderLabel: "Claude",
        modelSelection: makeModel("claudeAgent", "claude-opus-4-6"),
        content: "首轮独立提出方案 2 优化细节",
        backingThreadId: null,
        createdAt: "2026-12-08T00:00:20Z",
      },
      {
        id: "a3",
        chatId: chat.chatId,
        sequence: 4,
        round: 2,
        kind: "agent_turn" as const,
        memberId: "m3",
        senderLabel: "Pi",
        modelSelection: makeModel("pi", "gemini-3-pro"),
        content: "修改自己原方案，同意 Codex 与 Claude 的方案",
        backingThreadId: null,
        createdAt: "2026-12-08T00:01:00Z",
      },
    ];

    const transcript = buildFullTranscriptMarkdown(chat, messages);
    assert.include(transcript, "# 群聊完整讨论记录：方案评审");
    assert.include(transcript, "第 1 轮 · Codex [codex / gpt-5.4]");
    assert.include(transcript, "第 2 轮 · Pi [pi / gemini-3-pro]");

    const parsed = parseFinalReport(
      JSON.stringify({
        title: "最终共识方案",
        summary: "已达成一致",
        consensusPoints: ["采用统一网关", "增加幂等校验"],
        unresolvedIssues: [],
        memberPositions: [],
        humanDecisionQuestions: [],
        finalPlanItems: [
          { item: "采用统一网关", firstProposerMemberIds: ["m1"], stage: "initial" },
          { item: "增加幂等校验", firstProposerMemberIds: ["m1", "m2"], stage: "followup" },
        ],
        memberStats: [
          {
            memberId: "m1",
            firstProposalAdoptedCount: 1,
            followUpSuggestionsAdoptedCount: 1,
            proposalsRejectedCount: 1,
            heldPreviousPositionCount: 2,
            concededToOtherCount: 0,
          },
          {
            memberId: "m2",
            firstProposalAdoptedCount: 0,
            followUpSuggestionsAdoptedCount: 1,
            proposalsRejectedCount: 0,
            heldPreviousPositionCount: 1,
            concededToOtherCount: 0,
          },
          {
            memberId: "m3",
            firstProposalAdoptedCount: 0,
            followUpSuggestionsAdoptedCount: 0,
            proposalsRejectedCount: 2,
            heldPreviousPositionCount: 0,
            concededToOtherCount: 1,
          },
        ],
        recommendedPlanMarkdown: "| 条目 | 说明 |\n| --- | --- |\n| 网关 | 统一入口 |",
      }),
      {
        chat,
        outcome: "consensus",
        stopReason: "consensus",
        allMessages: messages,
        generatedAt: "2026-12-08T00:02:00Z",
      },
    );

    const statsByMember = new Map((parsed.memberStats ?? []).map((s) => [s.memberId, s] as const));
    assert.strictEqual(statsByMember.get("m1")?.adoptionRatePercent, 100);
    assert.strictEqual(statsByMember.get("m2")?.adoptionRatePercent, 50);
    assert.strictEqual(statsByMember.get("m3")?.adoptionRatePercent, 0);
    assert.strictEqual(statsByMember.get("m3")?.zeroAdoptedCount, 1);
    assert.strictEqual(statsByMember.get("m3")?.concededToOtherCount, 1);
    const rateSum = (parsed.memberStats ?? []).reduce((sum, s) => sum + s.adoptionRatePercent, 0);
    assert.strictEqual(rateSum, 150);

    // Fallback without LLM stats uses chronological lexical attribution (credits actual originators, not member #1 monopoly or flat 100% each)
    const fallbackComputed = computeNormalizedMemberStats({
      chat,
      allMessages: messages,
      consensusPoints: ["采用方案 1 框架", "方案 2 优化细节落地"],
    });
    const fallbackSum = fallbackComputed.memberStats.reduce(
      (sum, s) => sum + s.adoptionRatePercent,
      0,
    );
    assert.isTrue(fallbackSum >= 100);
    const fallbackById = new Map(fallbackComputed.memberStats.map((s) => [s.memberId, s] as const));
    assert.isTrue((fallbackById.get("m2")?.adoptionRatePercent ?? 0) > 0);
    assert.strictEqual(fallbackById.get("m3")?.adoptionRatePercent, 0);
    assert.strictEqual(fallbackById.get("m3")?.concededToOtherCount, 1);

    // Compact prompt omits redundant recommendedPlanMarkdown when finalConsensusPoints is present and shrinks turns
    const fullAuditPrompt = buildStatsAuditPrompt({
      chat,
      allMessages: messages,
      finalConsensusPoints: ["采用方案 2 优化细节"],
      recommendedPlanMarkdown: "## SHOULD_NOT_APPEAR_WHEN_CONSENSUS_NONEMPTY",
    });
    assert.notInclude(fullAuditPrompt, "SHOULD_NOT_APPEAR_WHEN_CONSENSUS_NONEMPTY");
    assert.include(fullAuditPrompt, "严禁机械“全员首提”敷衍归因");
    const compactAuditPrompt = buildStatsAuditPrompt({
      chat,
      allMessages: [
        ...messages,
        {
          id: "a4",
          chatId: chat.chatId,
          sequence: 5,
          round: 2,
          kind: "agent_turn" as const,
          memberId: "m1",
          senderLabel: "Codex",
          modelSelection: makeModel("codex", "gpt-5.4"),
          content: "x".repeat(1200),
          backingThreadId: null,
          createdAt: "2026-12-08T00:01:30Z",
        },
      ],
      finalConsensusPoints: ["采用方案 2 优化细节"],
      recommendedPlanMarkdown: "",
      compact: true,
    });
    assert.isTrue(compactAuditPrompt.length < 7000);

    // Rubber-stamp guard rejects multi-round LLM JSON attributing every item to all members as R1 initial
    const rubberStamped = parseStatsAudit(
      JSON.stringify({
        finalPlanItems: [
          {
            item: "采用方案 1 框架",
            firstProposerMemberIds: ["m1", "m2", "m3"],
            stage: "initial",
            introducedRound: 1,
          },
          {
            item: "方案 2 优化细节落地",
            firstProposerMemberIds: ["m1", "m2", "m3"],
            stage: "initial",
            introducedRound: 1,
          },
        ],
        memberStats: [],
      }),
      {
        chat,
        allMessages: messages,
        consensusPoints: ["采用方案 1 框架", "方案 2 优化细节落地"],
      },
    );
    assert.isTrue(rubberStamped.usedFallback);
    const nonRubberById = new Map(rubberStamped.memberStats.map((s) => [s.memberId, s] as const));
    assert.strictEqual(nonRubberById.get("m3")?.adoptionRatePercent, 0);

    // Chronological fallback detects Round 2 followup items and credits only the Round 2 originator
    const multiRoundMessages = [
      ...messages,
      {
        id: "a4-r2",
        chatId: chat.chatId,
        sequence: 5,
        round: 2,
        kind: "agent_turn" as const,
        memberId: "m3",
        senderLabel: "Pi",
        modelSelection: makeModel("pi", "gemini-3-pro"),
        content: "补充现金缺口硬约束与贴水熔断参数",
        backingThreadId: null,
        createdAt: "2026-12-08T00:01:20Z",
      },
    ];
    const multiRoundFallback = computeNormalizedMemberStats({
      chat,
      allMessages: multiRoundMessages,
      consensusPoints: ["方案 2 优化细节", "现金缺口硬约束与贴水熔断参数"],
    });
    const r2Item = multiRoundFallback.finalPlanItems[1];
    assert.strictEqual(r2Item?.stage, "followup");
    assert.strictEqual(r2Item?.introducedRound, 2);
    assert.deepStrictEqual(r2Item?.firstProposerMemberIds, ["m3"]);

    // Dedicated Pass 2 stats audit preserves introducedRound & evidence, and credits originator over later consolidator
    const statsPrompt = buildStatsAuditPrompt({
      chat,
      allMessages: messages,
      finalConsensusPoints: ["采用方案 2 优化细节"],
      recommendedPlanMarkdown: "## 推荐方案\n- 采用方案 2 优化细节",
    });
    assert.include(statsPrompt, "禁止把后期整合/归纳者当成首次提出者");
    const parsedStats = parseStatsAudit(
      JSON.stringify({
        finalPlanItems: [
          {
            item: "采用方案 2 优化细节",
            firstProposerMemberIds: ["m2"],
            stage: "initial",
            introducedRound: 1,
            evidence: "第1轮 Claude 独立提出方案 2 优化细节；第2轮 Pi 表示同意",
          },
        ],
        memberStats: [
          {
            memberId: "m1",
            firstProposalAdoptedCount: 0,
            followUpSuggestionsAdoptedCount: 0,
            proposalsRejectedCount: 0,
            heldPreviousPositionCount: 1,
            concededToOtherCount: 1,
          },
          {
            memberId: "m2",
            firstProposalAdoptedCount: 1,
            followUpSuggestionsAdoptedCount: 0,
            proposalsRejectedCount: 0,
            heldPreviousPositionCount: 1,
            concededToOtherCount: 0,
          },
          {
            memberId: "m3",
            firstProposalAdoptedCount: 0,
            followUpSuggestionsAdoptedCount: 0,
            proposalsRejectedCount: 0,
            heldPreviousPositionCount: 0,
            concededToOtherCount: 1,
          },
        ],
      }),
      {
        chat,
        allMessages: messages,
        consensusPoints: ["采用方案 2 优化细节"],
      },
    );
    assert.strictEqual(parsedStats.finalPlanItems[0]?.introducedRound, 1);
    assert.include(parsedStats.finalPlanItems[0]?.evidence ?? "", "Claude");
    const auditByMember = new Map(parsedStats.memberStats.map((s) => [s.memberId, s] as const));
    assert.strictEqual(auditByMember.get("m2")?.adoptionRatePercent, 100);
    assert.strictEqual(auditByMember.get("m1")?.adoptionRatePercent, 0);

    // Truncated raw JSON must never leak into recommendedPlanMarkdown fallback
    const rawTruncatedFallback = buildFallbackFinalReport({
      chat,
      outcome: "consensus",
      stopReason: "consensus",
      allMessages: messages,
      generatedAt: "2026-12-08T00:02:00Z",
      rawText: '{"title":"最终方案","summary":"未闭合截断...',
    });
    assert.isFalse(rawTruncatedFallback.recommendedPlanMarkdown.trim().startsWith("{"));
  });

  it("detects soft quota warning replies and parses relative reset durations", () => {
    const nowMs = Date.UTC(2026, 11, 8, 10, 0, 0);
    const antigravityQuotaMsg =
      "⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 1h7m48s.";
    assert.isTrue(detectSoftQuotaReply(antigravityQuotaMsg));
    const parsedIso = parseQuotaResetAtIso(antigravityQuotaMsg, nowMs);
    assert.isDefined(parsedIso);
    assert.strictEqual(Date.parse(parsedIso!), nowMs + (1 * 3600 + 7 * 60 + 48) * 1000);

    const longTechnicalDiscussion = `${"关于配额调度器 (quota scheduler) 与限流算法的架构分析，".repeat(30)}综上建议采用令牌桶。`;
    assert.isFalse(detectSoftQuotaReply(longTechnicalDiscussion));
  });

  it.live(
    "pauses on quota exhaustion, polls quota interval, and auto-resumes mid-round without losing completed turns",
    () => {
      const round2CallsByMember = new Map<string, number>();
      let round2Attempts = 0;
      const round2Speakers: string[] = [];

      const mockRunner: PivotGroupChatRunnerShape = {
        validateModels: () => Effect.void,
        runMemberTurn: ({ member, round }) =>
          Effect.gen(function* () {
            if (round === 2) {
              round2Attempts += 1;
              round2CallsByMember.set(member.id, (round2CallsByMember.get(member.id) ?? 0) + 1);
              if (round2Attempts === 1 || round2Attempts === 2) {
                round2Speakers.push(member.id);
              }
              if (round2Attempts === 2) {
                return yield* new PivotGroupChatError({
                  message:
                    "⚠ Individual quota reached. Please upgrade your subscription to increase your limits.",
                  code: "quota_exhausted",
                  providerInstanceId: member.modelSelection.instanceId,
                  model: member.modelSelection.model,
                });
              }
            }
            return {
              content: `${member.displayName} 第 ${round} 轮分析完成`,
              backingThreadId: `thread-${member.id}`,
            };
          }),
        runSupervisorAudit: ({ chat }) =>
          Effect.succeed(
            chat.currentRound === 1
              ? JSON.stringify({
                  decision: "continue",
                  reason: "进入第2轮验证中场额度恢复",
                  noveltyAssessment: {
                    hasNewArguments: true,
                    hasNewEvidence: false,
                    hasPositionShift: false,
                    summary: "需要继续对质",
                  },
                  consensusPoints: [],
                  unresolvedIssues: [],
                  nextRoundFocus: "聚焦实现",
                })
              : JSON.stringify({
                  decision: "consensus",
                  reason: "恢复后已完成第2轮共识",
                  noveltyAssessment: {
                    hasNewArguments: false,
                    hasNewEvidence: false,
                    hasPositionShift: true,
                    summary: "全员对齐",
                  },
                  consensusPoints: ["恢复后达成一致"],
                  unresolvedIssues: [],
                  nextRoundFocus: null,
                }),
          ),
        runReportSynthesis: () =>
          Effect.succeed(
            JSON.stringify({
              title: "自动恢复后共识结论",
              summary: "额度恢复后自动续聊完成。",
              consensusPoints: ["恢复后达成一致"],
              unresolvedIssues: [],
              memberPositions: [],
              humanDecisionQuestions: [],
              recommendedPlanMarkdown: "## 结论\n- 额度恢复后自动续聊完成",
            }),
          ),
      };

      const layer = makeTestLayer(mockRunner, { quotaPollIntervalMs: 25 });
      return Effect.gen(function* () {
        const service = yield* PivotGroupChatService;
        const created = yield* service.createChat({
          title: "额度暂停与恢复测试",
          topic: "验证中场额度耗尽暂停与自动恢复",
          mode: "fast",
          round1Mode: "blind",
          members: SAMPLE_MEMBERS_INPUT,
          supervisor: {
            modelSelection: makeModel("codex", "gpt-5.4"),
            maxRounds: 4,
            stagnantLimit: 2,
          },
          autoStart: true,
        });

        const snapshots = yield* service.subscribeChat({ chatId: created.chat.chatId }).pipe(
          Stream.takeUntil((snap) => snap.chat.status === "completed"),
          Stream.runCollect,
        );
        const snapArray = Array.from(snapshots);
        const finalSnap = snapArray.at(-1);
        assert.isDefined(finalSnap);
        assert.strictEqual(finalSnap?.chat.status, "completed");

        const sawPausedForQuota = snapArray.some(
          (snap) =>
            snap.chat.status === "paused" && (snap.chat.lastError?.includes("额度") ?? false),
        );
        assert.isTrue(sawPausedForQuota);

        const systemNotices =
          finalSnap?.messages.filter((m) => m.kind === "system").map((m) => m.content) ?? [];
        assert.isTrue(systemNotices.some((c) => c.includes("已自动暂停")));

        const [firstRound2SpeakerId, pausedMemberId] = round2Speakers;
        assert.isDefined(firstRound2SpeakerId);
        assert.isDefined(pausedMemberId);
        // 1st speaker of Round 2 already persisted before 2nd speaker failed, so resume skips it
        assert.strictEqual(round2CallsByMember.get(firstRound2SpeakerId!), 1);
        // 2nd speaker failed once on quota exhaustion, then succeeded after auto-resume
        assert.strictEqual(round2CallsByMember.get(pausedMemberId!), 2);
      }).pipe(Effect.provide(layer), Effect.scoped);
    },
  );

  it.live(
    "retries Pass 2 stats audit with a participant model when the supervisor audit times out",
    () => {
      const reportCalls: Array<{ readonly model: string | undefined }> = [];

      const mockRunner: PivotGroupChatRunnerShape = {
        validateModels: () => Effect.void,
        runMemberTurn: ({ member, round }) =>
          Effect.succeed({
            content:
              round === 1
                ? member.displayName.startsWith("Codex")
                  ? "提议采用内生结构信号替代固定止损"
                  : "赞成进一步验证样本边界"
                : member.displayName.startsWith("Claude")
                  ? "补充建议增加保证金现金缺口硬约束"
                  : "同意以上补充",
            backingThreadId: null,
          }),
        runSupervisorAudit: ({ chat }) =>
          Effect.succeed(
            chat.currentRound === 1
              ? JSON.stringify({
                  decision: "continue",
                  reason: "进入第2轮补齐约束",
                  noveltyAssessment: {
                    hasNewArguments: true,
                    hasNewEvidence: false,
                    hasPositionShift: false,
                    summary: "继续讨论",
                  },
                  consensusPoints: ["内生结构信号替代固定止损"],
                  unresolvedIssues: [],
                  nextRoundFocus: "风控与保证金约束",
                })
              : JSON.stringify({
                  decision: "consensus",
                  reason: "已达成一致",
                  noveltyAssessment: {
                    hasNewArguments: false,
                    hasNewEvidence: true,
                    hasPositionShift: true,
                    summary: "补充现金缺口约束后达成一致",
                  },
                  consensusPoints: ["内生结构信号替代固定止损", "保证金现金缺口硬约束"],
                  unresolvedIssues: [],
                  nextRoundFocus: null,
                }),
          ),
        runReportSynthesis: ({ modelSelectionOverride }) =>
          Effect.gen(function* () {
            reportCalls.push({ model: modelSelectionOverride?.model });
            // Call 1: Pass 1 report synthesis succeeds
            if (reportCalls.length === 1) {
              return JSON.stringify({
                title: "风控方案共识",
                summary: "两轮讨论后确定风控核心与资金约束。",
                consensusPoints: ["内生结构信号替代固定止损", "保证金现金缺口硬约束"],
                unresolvedIssues: [],
                memberPositions: [],
                humanDecisionQuestions: [],
                recommendedPlanMarkdown:
                  "## 方案\n- 内生结构信号替代固定止损\n- 保证金现金缺口硬约束",
              });
            }
            // Call 2: Pass 2 stats audit on supervisor fails with timeout
            if (reportCalls.length === 2) {
              return yield* new PivotGroupChatError({
                message: "报告整理员超时（超过 120 seconds）。",
                code: "timeout",
              });
            }
            // Call 3: Compact retry with fallback participant model succeeds with differentiated stats
            return JSON.stringify({
              finalPlanItems: [
                {
                  item: "内生结构信号替代固定止损",
                  firstProposerMemberIds: ["Codex · 架构"],
                  stage: "initial",
                  introducedRound: 1,
                  evidence: "R1 Codex 最先提出内生结构信号",
                },
                {
                  item: "保证金现金缺口硬约束",
                  firstProposerMemberIds: ["Claude · 批评者"],
                  stage: "followup",
                  introducedRound: 2,
                  evidence: "R2 Claude 补充现金缺口约束",
                },
              ],
              memberStats: [
                {
                  memberId: "Codex · 架构",
                  firstProposalAdoptedCount: 1,
                  followUpSuggestionsAdoptedCount: 0,
                  proposalsRejectedCount: 0,
                  heldPreviousPositionCount: 1,
                  concededToOtherCount: 1,
                },
                {
                  memberId: "Claude · 批评者",
                  firstProposalAdoptedCount: 0,
                  followUpSuggestionsAdoptedCount: 1,
                  proposalsRejectedCount: 0,
                  heldPreviousPositionCount: 0,
                  concededToOtherCount: 0,
                },
              ],
            });
          }),
      };

      const layer = makeTestLayer(mockRunner);
      return Effect.gen(function* () {
        const service = yield* PivotGroupChatService;
        const created = yield* service.createChat({
          title: "超时重试归因测试",
          topic: "验证 Pass 2 超时时切换参与者模型并保留精确统计",
          mode: "fast",
          round1Mode: "blind",
          members: SAMPLE_MEMBERS_INPUT,
          supervisor: {
            modelSelection: makeModel("antigravity", "gemini-4-hydrogen"),
            maxRounds: 4,
            stagnantLimit: 2,
          },
          autoStart: true,
        });

        const snap = yield* waitForTerminalStatus(service, created.chat.chatId);
        assert.strictEqual(snap.chat.status, "completed");
        assert.strictEqual(reportCalls.length, 3);
        assert.isUndefined(reportCalls[0]?.model);
        assert.isUndefined(reportCalls[1]?.model);
        assert.strictEqual(reportCalls[2]?.model, "gpt-5.4");

        const statsByName = new Map(
          (snap.chat.finalReport?.memberStats ?? []).map((s) => [s.displayName, s] as const),
        );
        assert.strictEqual(statsByName.get("Codex · 架构")?.adoptionRatePercent, 50);
        assert.strictEqual(statsByName.get("Claude · 批评者")?.adoptionRatePercent, 50);
        assert.strictEqual(statsByName.get("Pi · 性能")?.adoptionRatePercent, 0);
        assert.strictEqual(statsByName.get("Claude · 批评者")?.followUpSuggestionsAdoptedCount, 1);
      }).pipe(Effect.provide(layer), Effect.scoped);
    },
  );
});
