// @effect-diagnostics nodeBuiltinImport:off -- Uses node:crypto for deterministic fair shuffled-bag speaker ordering.
import * as NodeCrypto from "node:crypto";
import type {
  IsoDateTime,
  PivotGroupChatAdoptedItemAttribution,
  PivotGroupChatDetail,
  PivotGroupChatFinalReport,
  PivotGroupChatLedger,
  PivotGroupChatMember,
  PivotGroupChatMemberPosition,
  PivotGroupChatMemberStats,
  PivotGroupChatMessage,
  PivotGroupChatSupervisorVerdict,
  PivotGroupChatUnresolvedIssue,
} from "@t3tools/contracts";

function deterministicShuffleIndices(count: number, seed: string): number[] {
  const indices = Array.from({ length: count }, (_, idx) => idx);
  for (let i = count - 1; i > 0; i--) {
    const digest = NodeCrypto.createHash("sha256").update(`${seed}:${i}`).digest();
    const rand = digest.readUInt32BE(0);
    const j = rand % (i + 1);
    const tmp = indices[i]!;
    indices[i] = indices[j]!;
    indices[j] = tmp;
  }
  return indices;
}

/**
 * Computes speaker order for each round:
 * - Round 1: initial member list (always run blind-parallel).
 * - Round 2+: shuffled-bag rotation ("随机N + 随机(N-1) + ... + 1" per N-round cycle),
 *   seeded by `(chatId, cycleIndex)` so every participant leads once per cycle without fixed-first bias.
 */
export function computeRoundSpeakerOrder(
  members: ReadonlyArray<PivotGroupChatMember>,
  round: number,
  chatId?: string,
): ReadonlyArray<PivotGroupChatMember> {
  const n = members.length;
  if (n <= 1 || round <= 1) return members;
  const cycleIndex = Math.floor((round - 2) / n);
  const posInCycle = (round - 2) % n;
  const seedBase = chatId ?? "default";
  const leadBag = deterministicShuffleIndices(n, `${seedBase}:bag:${cycleIndex}`);
  const leadIndex = leadBag[posInCycle]!;
  const restIndices = members.map((_, idx) => idx).filter((idx) => idx !== leadIndex);
  const restOrder = deterministicShuffleIndices(restIndices.length, `${seedBase}:rest:${round}`);
  return [members[leadIndex]!, ...restOrder.map((pos) => members[restIndices[pos]!]!)];
}

function clipText(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, maxChars)}\n…(已截断，原长 ${trimmed.length} 字符)`;
}

function formatLedgerSummary(ledger: PivotGroupChatLedger | null): string {
  if (!ledger) return "（尚无共识账本，当前为初始讨论）";
  const consensusBlock =
    ledger.consensusPoints.length > 0
      ? ledger.consensusPoints.map((p, i) => `  ${i + 1}. ${p}`).join("\n")
      : "  （暂无已达成一致的要点）";
  const unresolvedBlock =
    ledger.unresolvedIssues.length > 0
      ? ledger.unresolvedIssues
          .map((issue, i) => {
            const posLines = Object.entries(issue.positions)
              .map(([who, pos]) => `     - ${who}: ${pos}`)
              .join("\n");
            return `  ${i + 1}. 分歧点「${issue.topic}」:\n${posLines}`;
          })
          .join("\n")
      : "  （暂无未决分歧）";
  const evidenceBlock =
    ledger.evidenceIndex.length > 0
      ? ledger.evidenceIndex.map((e) => `  - ${e}`).join("\n")
      : "  （暂无实证索引）";
  return [
    `截至第 ${ledger.round} 轮的滚动账本：`,
    `【已达成一致】\n${consensusBlock}`,
    `【尚存分歧及各方立场】\n${unresolvedBlock}`,
    `【关键实证索引】\n${evidenceBlock}`,
  ].join("\n\n");
}

function formatMessagesForPrompt(
  messages: ReadonlyArray<PivotGroupChatMessage>,
  maxPerMessageChars = 1800,
): string {
  if (messages.length === 0) return "（无）";
  return messages
    .map((msg) => {
      const roundTag = msg.round > 0 ? `第${msg.round}轮` : "初始";
      const header = `[${roundTag} · ${msg.senderLabel}]`;
      const attLines =
        msg.attachments && msg.attachments.length > 0
          ? msg.attachments
              .map((att) => {
                const base = `- 附件「${att.name}」(${att.kind === "image" ? "图片/画板" : "文件"}, ${att.mimeType})`;
                return att.textPreview
                  ? `${base}\n  内容摘录:\n${clipText(att.textPreview, 1600)}`
                  : base;
              })
              .join("\n")
          : "";
      return [header, clipText(msg.content, maxPerMessageChars), attLines]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n---\n\n");
}

export interface BuildMemberTurnPromptInput {
  readonly chat: PivotGroupChatDetail;
  readonly member: PivotGroupChatMember;
  readonly round: number;
  readonly isIncrementalThreadTurn: boolean;
  readonly currentRoundPriorMessages: ReadonlyArray<PivotGroupChatMessage>;
  readonly allMessages: ReadonlyArray<PivotGroupChatMessage>;
  readonly nextRoundFocus: string | null;
}

const discussionLanguage =
  "Use the language requested in the original discussion topic, otherwise the language of that topic. Apply it to every user-facing field including the title, summary, evidence and Markdown. Keep JSON keys, enum values and IDs unchanged.";

export function buildMemberTurnPrompt(input: BuildMemberTurnPromptInput): string {
  const { chat, member, round, isIncrementalThreadTurn, currentRoundPriorMessages, allMessages } =
    input;
  const peerList = chat.members
    .map(
      (m) => `- ${m.displayName} (id=${m.id}${m.rolePrompt ? `, 补充说明=${m.rolePrompt}` : ""})`,
    )
    .join("\n");

  const readOnlyGuard =
    chat.mode === "deep"
      ? [
          "【执行模式：深度代码实证（只读 Plan 模式）】",
          "- 如需核实代码或配置，只读查看相关文件、日志或 git 历史，并给出具体路径/行号作为依据。",
          "- 严禁修改、创建或删除任何文件，严禁执行有副作用的命令。",
        ].join("\n")
      : [
          "【执行模式：快速逻辑推演】",
          "- 基于问题、附件/图片及各方观点做严密客观推理，不讲空泛套话。",
        ].join("\n");

  const discussionPrinciples = [
    "【讨论准则（必须遵守）】",
    "1. 实事求是：既不刻意逢迎他人，也不刻意刁难抬杠；全部以事实、代码/附件证据与严谨逻辑为依据，给出最理性、客观的分析。",
    "2. 有理则赞，有误直指：别人说的有道理就坦诚认同；如果发现问题、前提漏洞、边界遗漏或成本隐患，直接指出并给出证据。",
    "3. 赞同前再想一步：即使准备赞同某方案或认为即将达成一致，也必须先认真复盘一次：是否还有更好的替代方案、更简洁的实现路径或可继续优化的空间；确认已是最优或无明显改进空间时再明确表态同意。",
    "4. 实在各执己见时不要反复兜圈：直接摆清你的核心假设、依据和取舍代价，交由监督员记录整理并由人类最终判断。",
    "5. 言简意赅：尽量使用紧凑要点、对比表格或 Mermaid 图表达清楚核心结论，避免冗长重复。",
  ].join("\n");

  const roleHeader = [
    discussionLanguage,
    `你正在参与多 Agent 群聊讨论「${chat.title}」。`,
    `你是 ${member.displayName} (memberId=${member.id})。不预先限定立场或性格，请独立、理性、客观地参与讨论。`,
    member.rolePrompt ? `补充说明：${member.rolePrompt}` : null,
    `群内成员：\n${peerList}`,
    discussionPrinciples,
    readOnlyGuard,
  ]
    .filter(Boolean)
    .join("\n\n");

  const recentHumanInterjections = allMessages.filter(
    (m) => m.kind === "user" && m.round >= Math.max(0, round - 1) && m.sequence > 1,
  );
  const humanBlock =
    recentHumanInterjections.length > 0
      ? `\n\n【人类最新消息 / 补充资料】\n${formatMessagesForPrompt(recentHumanInterjections, 1400)}`
      : "";

  const outputFormatGuide = [
    "【本轮发言要求】",
    "1. 控制篇幅直击要点（约 150~500 字为宜，多用列表或表格），不要复述大家都已认同的背景。",
    "2. 若为第 2 轮及以后：明确指出你认同谁的哪一点、不同意哪一点及原因；若准备通过某方案，先检查是否还有更好选择或优化空间再表态。",
    "3. 优先提供新的判断维度、事实/代码/图片实证或具体优化点；确认为最优或等价且无明显缺陷时，明确声明「同意采用某方案」。",
  ].join("\n");

  if (round === 1 && chat.round1Mode === "blind") {
    return [
      roleHeader,
      `【待讨论问题】\n${chat.topic}`,
      chat.contextSnapshot ? `【来源主会话上下文】\n${clipText(chat.contextSnapshot, 4500)}` : null,
      allMessages.some((m) => m.kind === "user" && m.attachments && m.attachments.length > 0)
        ? `【用户消息与附件】\n${formatMessagesForPrompt(
            allMessages.filter((m) => m.kind === "user"),
            1800,
          )}`
        : null,
      "【第 1 轮 · 独立首轮陈述】\n本轮各成员独立陈述。请给出你的客观分析、核心方案/判断、关键权衡以及需要核实或值得优化的地方。",
      outputFormatGuide,
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  if (isIncrementalThreadTurn) {
    // Persistent deep thread already remembers round <= round - 1 own context; feed delta since its last turn.
    const prevRound = round - 1;
    const prevRoundPeerMessages = allMessages.filter(
      (m) => m.kind === "agent_turn" && m.round === prevRound && m.memberId !== member.id,
    );
    return [
      `现在进入第 ${round} 轮讨论（你的身份仍是 ${member.displayName}${member.rolePrompt ? ` · ${member.rolePrompt}` : ""}）。`,
      input.nextRoundFocus ? `【中立监督员指定的本轮讨论焦点】\n${input.nextRoundFocus}` : null,
      chat.ledger ? formatLedgerSummary(chat.ledger) : null,
      prevRoundPeerMessages.length > 0
        ? `【第 ${prevRound} 轮其他成员发言】\n${formatMessagesForPrompt(prevRoundPeerMessages, 1600)}`
        : null,
      currentRoundPriorMessages.length > 0
        ? `【第 ${round} 轮此前已发言成员】\n${formatMessagesForPrompt(currentRoundPriorMessages, 1600)}`
        : null,
      humanBlock || null,
      outputFormatGuide,
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  // Fast mode / first turn on thread: bounded O(1) sliding window + latest rolling ledger.
  const recentWindowFloor = Math.max(1, round - 2);
  const recentAgentMessages = allMessages.filter(
    (m) => m.kind === "agent_turn" && m.round >= recentWindowFloor && m.round < round,
  );
  return [
    roleHeader,
    `【待讨论核心问题】\n${chat.topic}`,
    chat.contextSnapshot ? `【来源主会话上下文】\n${clipText(chat.contextSnapshot, 3500)}` : null,
    `现在是第 ${round} 轮讨论。`,
    input.nextRoundFocus ? `【中立监督员指定的本轮讨论焦点】\n${input.nextRoundFocus}` : null,
    chat.ledger ? formatLedgerSummary(chat.ledger) : null,
    recentAgentMessages.length > 0
      ? `【近期轮次发言摘录（第 ${recentWindowFloor}~${round - 1} 轮）】\n${formatMessagesForPrompt(recentAgentMessages, 1500)}`
      : null,
    currentRoundPriorMessages.length > 0
      ? `【第 ${round} 轮此前已发言成员】\n${formatMessagesForPrompt(currentRoundPriorMessages, 1500)}`
      : null,
    humanBlock || null,
    outputFormatGuide,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export interface BuildSupervisorAuditPromptInput {
  readonly chat: PivotGroupChatDetail;
  readonly round: number;
  readonly roundMessages: ReadonlyArray<PivotGroupChatMessage>;
  readonly humanInterjections: ReadonlyArray<PivotGroupChatMessage>;
}

export function buildSupervisorAuditPrompt(input: BuildSupervisorAuditPromptInput): string {
  const { chat, round, roundMessages, humanInterjections } = input;
  const memberDirectory = chat.members
    .map(
      (m) =>
        `- memberId="${m.id}" | 名称="${m.displayName}"${m.rolePrompt ? ` | 视角="${m.rolePrompt}"` : ""}`,
    )
    .join("\n");

  return [
    "你是 Pivot 群聊的中立监督员（Neutral Process Supervisor）。",
    "【你的核心准则】",
    "1. 严禁参与辩论、严禁站队或评判对错、严禁自己提方案。",
    "2. 只做两件事：(a) 记录已达成一致与仍存在的分歧；(b) 判断本轮是否仍在产生有效推进（新论点/新实证/立场修正，或者针对方案提出了实质性优化改进）。",
    '3. 若各方已只是重复相同观点、各执己见且无新增实证或立场松动，将 noveltyAssessment 三个布尔值设为 false，并在连续停滞或明确僵局时判定 decision="stop_stalled" 交由人类判断。',
    '4. 只有当成员在核心结论、实施路径与优化检查上都确认无实质分歧时，才判定 decision="consensus"。',
    "5. 所有文字字段必须言简意赅、高度浓缩（每条不超过一两句话），只保留干货信息。",
    "",
    `【议题】\n${chat.topic}`,
    `【成员目录】\n${memberDirectory}`,
    `【上一轮滚动账本】\n${formatLedgerSummary(chat.ledger)}`,
    humanInterjections.length > 0
      ? `【本轮期间人类消息】\n${formatMessagesForPrompt(humanInterjections, 1000)}`
      : null,
    `【第 ${round} 轮全体成员发言】\n${formatMessagesForPrompt(roundMessages, 2200)}`,
    "",
    "请**仅输出严格合法的 JSON 对象**（不要额外解释），格式如下：",
    `{
  "decision": "consensus" | "continue" | "stop_stalled",
  "reason": "1 句话极简说明结论（为何共识 / 下轮聚焦何处 / 卡在何处需人类判断）",
  "noveltyAssessment": {
    "hasNewArguments": boolean,
    "hasNewEvidence": boolean,
    "hasPositionShift": boolean,
    "summary": "15~30字高度浓缩本轮增量"
  },
  "consensusPoints": ["极简共识条目1", "..."],
  "unresolvedIssues": [
    {
      "topic": "分歧点短标题",
      "positions": {
        "<成员displayName或memberId>": "极简核心观点与关键依据"
      }
    }
  ],
  "nextRoundFocus": "若 decision=continue，1 句话指明下轮只需解决哪 1~2 个关键卡点或优化空间；否则为 null"
}`,
    discussionLanguage,
    "Schema examples illustrate structure only. For an English topic, write reason, summary, consensus points, positions and next steps in English unless requested otherwise.",
  ]
    .filter(Boolean)
    .join("\n");
}

function extractFirstJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.replace(/^\uFEFF/, "").trim();
  const tryParse = (candidate: string): Record<string, unknown> | null => {
    const cleaned = candidate.replace(/^\uFEFF/, "").trim();
    const candidates = [cleaned, cleaned.replace(/,\s*([}\]])/g, "$1")];
    for (const attempt of candidates) {
      try {
        const parsed: unknown = JSON.parse(attempt);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        // try next candidate
      }
    }
    return null;
  };

  const direct = tryParse(trimmed);
  if (direct) return direct;

  for (const match of trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    const inner = match[1]?.trim();
    if (!inner) continue;
    const parsedFence = tryParse(inner);
    if (parsedFence) return parsedFence;
  }

  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) {
    return tryParse(trimmed.slice(start, end + 1));
  }
  return null;
}

function looksLikeRawJson(text: string): boolean {
  const trimmed = text.trim();
  return /^\{[\s\S]*"(?:title|summary|consensusPoints|recommendedPlanMarkdown|finalPlanItems|memberStats)"/.test(
    trimmed,
  );
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter((item) => item.length > 0);
}

function asUnresolvedIssues(value: unknown): PivotGroupChatUnresolvedIssue[] {
  if (!Array.isArray(value)) return [];
  const issues: PivotGroupChatUnresolvedIssue[] = [];
  for (const rawItem of value) {
    if (!rawItem || typeof rawItem !== "object") continue;
    const item = rawItem as Record<string, unknown>;
    const topic = typeof item.topic === "string" ? item.topic.trim() : "";
    if (!topic) continue;
    const rawPositions =
      item.positions && typeof item.positions === "object" && !Array.isArray(item.positions)
        ? (item.positions as Record<string, unknown>)
        : {};
    const positions: Record<string, string> = {};
    for (const [key, val] of Object.entries(rawPositions)) {
      if (typeof val === "string" && val.trim().length > 0) {
        positions[key] = val.trim();
      }
    }
    issues.push({ topic, positions });
  }
  return issues;
}

export function parseSupervisorVerdict(
  rawText: string,
  previousLedger: PivotGroupChatLedger | null,
): PivotGroupChatSupervisorVerdict {
  const obj = extractFirstJsonObject(rawText);
  if (!obj) {
    return {
      decision: "continue",
      reason: "监督员输出未能解析为结构化 JSON，默认继续观察下一轮讨论增量。",
      noveltyAssessment: {
        hasNewArguments: true,
        hasNewEvidence: false,
        hasPositionShift: false,
        summary: clipText(rawText, 240) || "未返回结构化摘要",
      },
      consensusPoints: [...(previousLedger?.consensusPoints ?? [])],
      unresolvedIssues: [...(previousLedger?.unresolvedIssues ?? [])],
      nextRoundFocus: "请各位成员直接回应分歧点，并给出明确立场与具体依据。",
    };
  }

  const rawDecision = obj.decision;
  const decision: PivotGroupChatSupervisorVerdict["decision"] =
    rawDecision === "consensus" || rawDecision === "stop_stalled" || rawDecision === "continue"
      ? rawDecision
      : "continue";

  const rawNovelty =
    obj.noveltyAssessment && typeof obj.noveltyAssessment === "object"
      ? (obj.noveltyAssessment as Record<string, unknown>)
      : {};
  const hasNewArguments =
    typeof rawNovelty.hasNewArguments === "boolean"
      ? rawNovelty.hasNewArguments
      : decision === "continue";
  const hasNewEvidence =
    typeof rawNovelty.hasNewEvidence === "boolean" ? rawNovelty.hasNewEvidence : false;
  const hasPositionShift =
    typeof rawNovelty.hasPositionShift === "boolean" ? rawNovelty.hasPositionShift : false;
  const noveltySummary =
    typeof rawNovelty.summary === "string" && rawNovelty.summary.trim().length > 0
      ? rawNovelty.summary.trim()
      : "已完成本轮增量评估";

  const reason =
    typeof obj.reason === "string" && obj.reason.trim().length > 0
      ? obj.reason.trim()
      : decision === "consensus"
        ? "各方成员已就核心方案达成一致。"
        : decision === "stop_stalled"
          ? "连续讨论未产生足够新观点或新实证，监督员建议停止讨论并汇总报告。"
          : "本轮仍有未决分歧且存在有效探讨空间，继续下一轮。";

  const nextRoundFocus =
    typeof obj.nextRoundFocus === "string" && obj.nextRoundFocus.trim().length > 0
      ? obj.nextRoundFocus.trim()
      : null;

  return {
    decision,
    reason,
    noveltyAssessment: {
      hasNewArguments,
      hasNewEvidence,
      hasPositionShift,
      summary: noveltySummary,
    },
    consensusPoints: asStringArray(obj.consensusPoints),
    unresolvedIssues: asUnresolvedIssues(obj.unresolvedIssues),
    nextRoundFocus: decision === "continue" ? nextRoundFocus : null,
  };
}

export type GuardrailAction = "consensus" | "continue" | "stop_stalled" | "stop_max_rounds";

export function evaluateGuardrailDecision(input: {
  readonly verdict: PivotGroupChatSupervisorVerdict;
  readonly currentRound: number;
  readonly maxRounds: number;
  readonly prevStagnantRounds: number;
  readonly stagnantLimit: number;
}): {
  readonly action: GuardrailAction;
  readonly nextStagnantRounds: number;
} {
  const { verdict, currentRound, maxRounds, prevStagnantRounds, stagnantLimit } = input;
  if (verdict.decision === "consensus") {
    return { action: "consensus", nextStagnantRounds: 0 };
  }

  const hasProgress =
    verdict.noveltyAssessment.hasNewArguments ||
    verdict.noveltyAssessment.hasNewEvidence ||
    verdict.noveltyAssessment.hasPositionShift;
  const nextStagnantRounds = hasProgress ? 0 : prevStagnantRounds + 1;

  if (verdict.decision === "stop_stalled" || nextStagnantRounds >= stagnantLimit) {
    return { action: "stop_stalled", nextStagnantRounds };
  }

  if (currentRound >= maxRounds) {
    return { action: "stop_max_rounds", nextStagnantRounds };
  }

  return { action: "continue", nextStagnantRounds };
}

export function buildFullTranscriptMarkdown(
  chat: PivotGroupChatDetail,
  allMessages: ReadonlyArray<PivotGroupChatMessage>,
): string {
  const memberLines = chat.members.map(
    (m, idx) =>
      `- 成员 #${idx + 1}: ${m.displayName} (id=${m.id}, provider=${String(m.modelSelection.instanceId)}, model=${m.modelSelection.model})`,
  );
  const header = [
    `# 群聊完整讨论记录：${chat.title}`,
    "",
    `- 议题：${chat.topic || "（未指定）"}`,
    `- 状态：${chat.status}${chat.stopReason ? ` (${chat.stopReason})` : ""} · 共 ${chat.currentRound}/${chat.maxRounds} 轮 · 模式=${chat.mode} / 首轮=${chat.round1Mode}`,
    `- 中立监督员：${String(chat.supervisor.modelSelection.instanceId)} / ${chat.supervisor.modelSelection.model}`,
    `- 创建时间：${chat.createdAt}`,
    "",
    "## 参与成员与模型",
    ...memberLines,
  ];
  if (chat.contextSnapshot) {
    header.push("", "## 附带主会话上下文快照", "", chat.contextSnapshot);
  }
  header.push("", "## 完整群聊过程记录");

  const body: string[] = [];
  for (const msg of allMessages) {
    if (msg.kind === "final_report") continue;
    const modelTag = msg.modelSelection
      ? ` [${String(msg.modelSelection.instanceId)} / ${msg.modelSelection.model}]`
      : "";
    if (msg.kind === "supervisor_verdict" && msg.verdict) {
      const v = msg.verdict;
      body.push(
        `### 第 ${msg.round} 轮 · 中立监督员审计 (${msg.createdAt})`,
        `- 裁决：\`${v.decision}\` | 新观点=${v.noveltyAssessment.hasNewArguments ? "是" : "否"} | 新实证=${v.noveltyAssessment.hasNewEvidence ? "是" : "否"} | 立场变化=${v.noveltyAssessment.hasPositionShift ? "是" : "否"}`,
        `- 审计说明：${v.reason}`,
        ...(v.nextRoundFocus ? [`- 下轮焦点：${v.nextRoundFocus}`] : []),
      );
      continue;
    }

    const kindLabel =
      msg.kind === "user"
        ? msg.round === 0
          ? "发起人提问"
          : `第 ${msg.round} 轮 · 人类插话`
        : msg.kind === "system"
          ? `第 ${msg.round} 轮 · 系统记录`
          : `第 ${msg.round} 轮 · ${msg.senderLabel}${modelTag}`;

    const attLines =
      msg.attachments && msg.attachments.length > 0
        ? [
            "",
            "附件：",
            ...msg.attachments.map(
              (att) =>
                `- [${att.kind}] ${att.name} (${att.mimeType}, ${att.sizeBytes} B)${att.textPreview ? `\n  预览：\n${att.textPreview}` : ""}`,
            ),
          ]
        : [];

    body.push(
      `### ${kindLabel} (${msg.createdAt})`,
      "",
      msg.content || "（无正文，仅附件）",
      ...attLines,
    );
  }

  if (body.length === 0) {
    body.push("（暂无讨论消息记录）");
  }

  return [...header, "", ...body].join("\n");
}

function clampNonNegativeInt(value: unknown, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.round(value));
}

function resolveAttributedMemberIds(
  rawIds: unknown,
  members: ReadonlyArray<PivotGroupChatMember>,
): string[] {
  if (!Array.isArray(rawIds)) return [];
  const byId = new Set(members.map((m) => m.id));
  const byName = new Map(members.map((m) => [m.displayName.toLowerCase(), m.id] as const));
  const resolved: string[] = [];
  const seen = new Set<string>();
  for (const entry of rawIds) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const mapped = byId.has(trimmed) ? trimmed : byName.get(trimmed.toLowerCase());
    if (mapped && !seen.has(mapped)) {
      seen.add(mapped);
      resolved.push(mapped);
    }
  }
  return resolved;
}

const BOILERPLATE_ZH_STOPWORDS = new Set([
  "采用",
  "进行",
  "方案",
  "建议",
  "使用",
  "统一",
  "明确",
  "需要",
  "以及",
  "作为",
  "可以",
  "应该",
  "通过",
  "讨论",
  "结论",
  "系统",
  "问题",
  "方式",
  "机制",
  "策略",
  "规则",
  "指标",
  "保留",
  "仅作",
  "取消",
  "更新",
  "控制",
  "评估",
  "执行",
  "约束",
]);

function extractDistinctiveTerms(text: string): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  const pushTerm = (raw: string) => {
    const t = raw.trim().toLowerCase();
    if (t.length < 2 || BOILERPLATE_ZH_STOPWORDS.has(t) || seen.has(t)) return;
    seen.add(t);
    terms.push(t);
  };

  for (const match of text.matchAll(/[a-z0-9][a-z0-9_.-]{1,}/gi)) {
    pushTerm(match[0]);
  }
  for (const match of text.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const seg = match[0];
    if (seg.length <= 3) {
      pushTerm(seg);
      continue;
    }
    for (let i = 0; i <= seg.length - 2; i++) {
      pushTerm(seg.slice(i, i + 2));
      if (i <= seg.length - 3) {
        pushTerm(seg.slice(i, i + 3));
      }
    }
  }
  return terms;
}

function inferFallbackPlanItemsFromTranscript(
  chat: PivotGroupChatDetail,
  allMessages: ReadonlyArray<PivotGroupChatMessage>,
  consensusPoints: ReadonlyArray<string>,
): PivotGroupChatAdoptedItemAttribution[] {
  if (consensusPoints.length === 0) return [];
  const agentTurns = allMessages.filter(
    (m): m is PivotGroupChatMessage & { readonly memberId: string } =>
      m.kind === "agent_turn" &&
      typeof m.memberId === "string" &&
      m.memberId.length > 0 &&
      m.round >= 1,
  );
  if (agentTurns.length === 0) {
    const firstId = chat.members[0]?.id;
    return firstId
      ? consensusPoints.map((point) => ({
          item: point,
          firstProposerMemberIds: [firstId],
          stage: "initial" as const,
          introducedRound: 1,
          evidence: "无成员发言记录，默认归属首位参与者（兜底）",
        }))
      : [];
  }

  const normalizedTurnTexts = agentTurns.map((t) => ({
    round: t.round,
    memberId: t.memberId,
    textLower: t.content.toLowerCase(),
  }));
  const sortedRounds = Array.from(new Set(normalizedTurnTexts.map((t) => t.round))).toSorted(
    (a, b) => a - b,
  );

  return consensusPoints.map((point) => {
    const terms = extractDistinctiveTerms(point);
    const termWeights = new Map<string, number>();
    for (const term of terms) {
      const df = normalizedTurnTexts.reduce(
        (cnt, turn) => cnt + (turn.textLower.includes(term) ? 1 : 0),
        0,
      );
      if (df > 0) {
        termWeights.set(term, 1 / df);
      }
    }

    const activeTerms = Array.from(termWeights.keys());
    const roundScores = new Map<
      number,
      Map<string, { matchedCount: number; weightedScore: number }>
    >();
    let globalMaxScore = 0;

    for (const round of sortedRounds) {
      const byMember = new Map<string, { matchedCount: number; weightedScore: number }>();
      for (const turn of normalizedTurnTexts) {
        if (turn.round !== round) continue;
        let matchedCount = 0;
        let weightedScore = 0;
        for (const term of activeTerms) {
          if (turn.textLower.includes(term)) {
            matchedCount += 1;
            weightedScore += termWeights.get(term) ?? 0;
          }
        }
        const prev = byMember.get(turn.memberId);
        if (!prev || weightedScore > prev.weightedScore) {
          byMember.set(turn.memberId, { matchedCount, weightedScore });
        }
        if (weightedScore > globalMaxScore) {
          globalMaxScore = weightedScore;
        }
      }
      roundScores.set(round, byMember);
    }

    if (globalMaxScore <= 0) {
      const earliestTurn = normalizedTurnTexts[0]!;
      return {
        item: point,
        firstProposerMemberIds: [earliestTurn.memberId],
        stage: earliestTurn.round <= 1 ? ("initial" as const) : ("followup" as const),
        introducedRound: earliestTurn.round,
        evidence: `R${earliestTurn.round} 未命中显著词项，按最早发言归属（兜底）`,
      };
    }

    let chosenRound: number | undefined;
    for (const round of sortedRounds) {
      const byMember = roundScores.get(round);
      if (!byMember) continue;
      for (const score of byMember.values()) {
        if (score.matchedCount >= 2) {
          chosenRound = round;
          break;
        }
      }
      if (chosenRound !== undefined) break;
    }

    if (chosenRound === undefined) {
      for (const round of sortedRounds) {
        const byMember = roundScores.get(round);
        if (!byMember) continue;
        for (const score of byMember.values()) {
          if (score.weightedScore >= globalMaxScore * 0.99) {
            chosenRound = round;
            break;
          }
        }
        if (chosenRound !== undefined) break;
      }
    }

    const roundMap = roundScores.get(chosenRound ?? sortedRounds[0]!)!;
    const ranked = Array.from(roundMap.entries())
      .filter(([, s]) => s.weightedScore > 0)
      .toSorted((a, b) => b[1].weightedScore - a[1].weightedScore);
    const top = ranked[0]!;
    const minMatched = Math.min(2, top[1].matchedCount);
    const attributed = ranked
      .filter(
        ([, s]) => s.weightedScore >= top[1].weightedScore * 0.85 && s.matchedCount >= minMatched,
      )
      .map(([memberId]) => memberId);
    const r = chosenRound ?? sortedRounds[0]!;
    return {
      item: point,
      firstProposerMemberIds: attributed.length > 0 ? attributed : [top[0]],
      stage: r <= 1 ? ("initial" as const) : ("followup" as const),
      introducedRound: r,
      evidence: `R${r} 词项溯源（监督统计兜底）`,
    };
  });
}

function inferFallbackInteractionsFromTranscript(
  chat: PivotGroupChatDetail,
  allMessages: ReadonlyArray<PivotGroupChatMessage>,
): ReadonlyMap<string, { conceded: number; held: number; rejected: number }> {
  const result = new Map<string, { conceded: number; held: number; rejected: number }>();
  for (const m of chat.members) {
    result.set(m.id, { conceded: 0, held: 0, rejected: 0 });
  }
  const agentTurns = allMessages.filter(
    (m): m is PivotGroupChatMessage & { readonly memberId: string } =>
      m.kind === "agent_turn" && typeof m.memberId === "string" && m.round >= 2,
  );
  const concedePattern =
    /同意|采纳|认可|赞同|接受.{0,12}(?:方案|建议|观点|意见|提议)|修正.{0,8}(?:原|此前|之前)|放弃.{0,8}(?:原|此前|自己)/;
  const holdPattern =
    /坚持|维持.{0,8}(?:原|此前|上一轮|己见)|仍认为|依然建议|还是倾向|保留.{0,8}意见/;
  const critiquePattern = /反对|质疑|不建议|问题在于|风险在于|否定|不可行|不成立/;

  for (const turn of agentTurns) {
    const bucket = result.get(turn.memberId);
    if (bucket) {
      if (concedePattern.test(turn.content)) bucket.conceded += 1;
      if (holdPattern.test(turn.content)) bucket.held += 1;
    }
    if (critiquePattern.test(turn.content)) {
      for (const peer of chat.members) {
        if (peer.id === turn.memberId) continue;
        if (turn.content.includes(peer.displayName)) {
          const peerBucket = result.get(peer.id);
          if (peerBucket) peerBucket.rejected += 1;
        }
      }
    }
  }
  return result;
}

function isRubberStampedAttribution(
  parsedItems: ReadonlyArray<PivotGroupChatAdoptedItemAttribution>,
  chat: PivotGroupChatDetail,
): boolean {
  if (chat.currentRound < 2 || chat.members.length < 2 || parsedItems.length < 2) {
    return false;
  }
  return parsedItems.every(
    (item) => item.stage === "initial" && item.firstProposerMemberIds.length >= chat.members.length,
  );
}

export function computeNormalizedMemberStats(input: {
  readonly chat: PivotGroupChatDetail;
  readonly allMessages: ReadonlyArray<PivotGroupChatMessage>;
  readonly consensusPoints: ReadonlyArray<string>;
  readonly rawFinalPlanItems?: unknown;
  readonly rawMemberStats?: unknown;
}): {
  readonly finalPlanItems: ReadonlyArray<PivotGroupChatAdoptedItemAttribution>;
  readonly memberStats: ReadonlyArray<PivotGroupChatMemberStats>;
  readonly usedFallback: boolean;
} {
  const { chat, allMessages, consensusPoints, rawFinalPlanItems, rawMemberStats } = input;

  const parsedItems: PivotGroupChatAdoptedItemAttribution[] = [];
  if (Array.isArray(rawFinalPlanItems)) {
    for (const raw of rawFinalPlanItems) {
      if (!raw || typeof raw !== "object") continue;
      const rec = raw as Record<string, unknown>;
      const itemText = typeof rec.item === "string" ? rec.item.trim() : "";
      if (!itemText) continue;
      const stage: "initial" | "followup" = rec.stage === "followup" ? "followup" : "initial";
      const introducedRound =
        typeof rec.introducedRound === "number" && Number.isFinite(rec.introducedRound)
          ? Math.max(1, Math.round(rec.introducedRound))
          : undefined;
      const evidence =
        typeof rec.evidence === "string" && rec.evidence.trim().length > 0
          ? rec.evidence.trim()
          : undefined;
      const resolvedProposers = resolveAttributedMemberIds(
        rec.firstProposerMemberIds,
        chat.members,
      );
      if (resolvedProposers.length === 0) continue;
      parsedItems.push({
        item: itemText,
        firstProposerMemberIds: resolvedProposers,
        stage,
        ...(introducedRound !== undefined ? { introducedRound } : {}),
        ...(evidence ? { evidence } : {}),
      });
    }
  }

  const rubberStamped = isRubberStampedAttribution(parsedItems, chat);
  const usedFallback = parsedItems.length === 0 || rubberStamped;
  const normalizedItems = usedFallback
    ? inferFallbackPlanItemsFromTranscript(chat, allMessages, consensusPoints)
    : parsedItems;

  const rawStatsByMember = new Map<string, Record<string, unknown>>();
  if (!rubberStamped && Array.isArray(rawMemberStats)) {
    for (const raw of rawMemberStats) {
      if (!raw || typeof raw !== "object") continue;
      const rec = raw as Record<string, unknown>;
      const matched = resolveAttributedMemberIds(
        [rec.memberId, rec.displayName].filter((v) => typeof v === "string"),
        chat.members,
      )[0];
      if (matched) rawStatsByMember.set(matched, rec);
    }
  }
  const fallbackInteractions =
    rawStatsByMember.size === 0 ? inferFallbackInteractionsFromTranscript(chat, allMessages) : null;

  const spokenMemberIds = new Set(
    allMessages.filter((m) => m.kind === "agent_turn" && m.memberId).map((m) => m.memberId!),
  );
  const totalFinalPlanItems = normalizedItems.length;

  const memberStats: PivotGroupChatMemberStats[] = chat.members.map((member) => {
    const raw = rawStatsByMember.get(member.id);
    const inferred = fallbackInteractions?.get(member.id);
    const ownedItems = normalizedItems.filter((item) =>
      item.firstProposerMemberIds.includes(member.id),
    );
    const adoptedOriginCount = ownedItems.length;
    const initialFromItems = ownedItems.filter((item) => item.stage === "initial").length;
    const followupFromItems = ownedItems.filter((item) => item.stage === "followup").length;

    const firstProposalAdoptedCount =
      totalFinalPlanItems > 0
        ? initialFromItems
        : clampNonNegativeInt(raw?.firstProposalAdoptedCount, 0);
    const followUpSuggestionsAdoptedCount =
      totalFinalPlanItems > 0
        ? followupFromItems
        : clampNonNegativeInt(raw?.followUpSuggestionsAdoptedCount, 0);
    const proposalsRejectedCount = raw
      ? clampNonNegativeInt(raw.proposalsRejectedCount, 0)
      : (inferred?.rejected ?? 0);
    const heldPreviousPositionCount = raw
      ? clampNonNegativeInt(raw.heldPreviousPositionCount, 0)
      : (inferred?.held ?? 0);
    const concededToOtherCount = raw
      ? clampNonNegativeInt(raw.concededToOtherCount, 0)
      : (inferred?.conceded ?? 0);

    const hasAnyAdopted =
      adoptedOriginCount > 0 ||
      firstProposalAdoptedCount > 0 ||
      followUpSuggestionsAdoptedCount > 0;
    const zeroAdoptedCount = spokenMemberIds.has(member.id) && !hasAnyAdopted ? 1 : 0;
    const adoptionRatePercent =
      totalFinalPlanItems > 0
        ? Math.round((adoptedOriginCount / totalFinalPlanItems) * 1000) / 10
        : 0;

    return {
      memberId: member.id,
      displayName: member.displayName,
      providerInstanceId: String(member.modelSelection.instanceId),
      model: member.modelSelection.model,
      firstProposalAdoptedCount,
      followUpSuggestionsAdoptedCount,
      proposalsRejectedCount,
      heldPreviousPositionCount,
      concededToOtherCount,
      zeroAdoptedCount,
      adoptedOriginCount,
      totalFinalPlanItems,
      adoptionRatePercent,
    };
  });

  return {
    finalPlanItems: normalizedItems,
    memberStats,
    usedFallback,
  };
}

export interface BuildFinalReportPromptInput {
  readonly chat: PivotGroupChatDetail;
  readonly outcome: "consensus" | "diverged";
  readonly stopReason: "consensus" | "stalled" | "max_rounds" | "user_stopped";
  readonly allMessages: ReadonlyArray<PivotGroupChatMessage>;
}

export function buildFinalReportPrompt(input: BuildFinalReportPromptInput): string {
  const { chat, outcome, stopReason, allMessages } = input;
  const agentTurns = allMessages.filter((m) => m.kind === "agent_turn");
  const latestTurnByMember = new Map<string, PivotGroupChatMessage>();
  for (const turn of agentTurns) {
    if (turn.memberId) latestTurnByMember.set(turn.memberId, turn);
  }
  const latestPositionsBlock = chat.members
    .map((member) => {
      const last = latestTurnByMember.get(member.id);
      return `### ${member.displayName} (memberId=${member.id}${member.rolePrompt ? `, 视角=${member.rolePrompt}` : ""})\n${
        last ? clipText(last.content, 2000) : "（尚未发言）"
      }`;
    })
    .join("\n\n");

  const recentRoundsFloor = Math.max(1, chat.currentRound - 3);
  const recentMessages = allMessages.filter(
    (m) =>
      (m.kind === "agent_turn" || m.kind === "supervisor_verdict" || m.kind === "user") &&
      (m.round <= 1 || m.round >= recentRoundsFloor),
  );

  return [
    "你是 Pivot 群聊的中立监督汇总员。你的目标：**用最少的时间和最精简的篇幅，让人类一眼看懂讨论了什么、卡在哪里、各方观点是什么、最终怎么选**。",
    "【硬性排版要求】",
    "- 言简意赅：在不损失任何关键事实、代码路径或权衡数据的前提下，能删的套话全删，禁止长段落重复说理。",
    '- 表格与画图优先：能用 **Markdown 表格** 和 **Mermaid 图（如 `flowchart TD` / `flowchart LR`）** 说清楚的结构对比、卡点与步骤，绝不用大段纯文字堆砌！（Mermaid 节点若含括号或冒号请用双引号包裹，例如 `A["方案A (低风险)"]`）。',
    `【报告类型】outcome="${outcome}"（停止原因：${stopReason}，累计轮次：${chat.currentRound}/${chat.maxRounds}）`,
    outcome === "consensus"
      ? "结论状态：全员已达成一致（且已复核无更优解）。请输出精炼可执行的《最终共识方案》（1句核心结论 + Markdown 方案要点/步骤表 + 必要时 1 张 Mermaid 流程/架构图）。"
      : "结论状态：各方存在分歧或达到上限，交由人类判断。你**必须保持完全中立**：用表格清晰列出已达成共识、卡住的分歧点、各方观点与实证对比、各选项利弊及建议人类拍板的问题。",
    "",
    `【核心议题】\n${chat.topic}`,
    `【最新滚动账本】\n${formatLedgerSummary(chat.ledger)}`,
    `【各成员最新表态】\n${latestPositionsBlock}`,
    historyMessagesBlock(recentMessages),
    "",
    "请**仅输出严格合法的 JSON 对象**（确保字符串内换行用 \\n 转义，不要输出未闭合的截断 JSON），格式如下：",
    `{
  "title": "Concise title in the requested language",
  "summary": "1~2 句话高度浓缩结论（讨论了什么 + 最终结论或卡点）",
  "consensusPoints": ["极简共识1", "..."],
  "unresolvedIssues": [
    {
      "topic": "分歧卡点",
      "positions": {
        "<成员displayName>": "极简核心立场与依据"
      }
    }
  ],
  "memberPositions": [
    {
      "memberId": "成员id",
      "displayName": "成员显示名",
      "stance": "1 句话概括该成员最终观点",
      "keyEvidence": ["核心依据/路径1", "..."]
    }
  ],
  "humanDecisionQuestions": ["需要人类直接拍板的选择题（若已共识则为空数组）"],
  "recommendedPlanMarkdown": "用极其精简的 Markdown 写成：\\n1. 1~2 行【一句话总览】；\\n2. 【Markdown 表格】对比共识点 / 卡点分歧与各 Agent 观点 / 可行方案利弊；\\n3. 如有流程、架构或分支对比，附 1 个简洁的 \`\`\`mermaid 代码块可视化；\\n4. 如已共识给精简执行清单，如有分歧给人类拍板选项表。"
}`,
    discussionLanguage,
    "Schema examples illustrate structure only. For an English topic, write reason, summary, consensus points, positions and next steps in English unless requested otherwise.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

function historyMessagesBlock(messages: ReadonlyArray<PivotGroupChatMessage>): string | null {
  if (messages.length === 0) return null;
  const budget = messages.length <= 16 ? 1200 : messages.length <= 32 ? 750 : 450;
  return `【关键轮次讨论与审计记录】\n${formatMessagesForPrompt(messages, budget)}`;
}

export interface BuildStatsAuditPromptInput {
  readonly chat: PivotGroupChatDetail;
  readonly allMessages: ReadonlyArray<PivotGroupChatMessage>;
  readonly finalConsensusPoints: ReadonlyArray<string>;
  readonly recommendedPlanMarkdown: string;
  readonly compact?: boolean | undefined;
}

export function buildStatsAuditPrompt(input: BuildStatsAuditPromptInput): string {
  const { chat, allMessages, finalConsensusPoints, recommendedPlanMarkdown, compact } = input;
  const memberDirectory = chat.members
    .map(
      (m) =>
        `- memberId="${m.id}" | 名称="${m.displayName}" | 模型="${String(m.modelSelection.instanceId)} / ${m.modelSelection.model}"`,
    )
    .join("\n");

  const discussionTurns = allMessages.filter((m) => m.kind === "agent_turn" || m.kind === "user");
  const totalBudget = compact ? 4200 : 8000;
  const perTurnBudget = Math.max(
    180,
    Math.min(480, Math.floor(totalBudget / Math.max(1, discussionTurns.length))),
  );
  const chronologicalLog = discussionTurns
    .map((m) => {
      if (m.kind === "user") {
        return `[R${m.round} | 用户 (${m.senderLabel})]\n${clipText(m.content, Math.min(350, perTurnBudget))}`;
      }
      const modelTag = m.modelSelection
        ? `${String(m.modelSelection.instanceId)}/${m.modelSelection.model}`
        : "";
      return `[R${m.round} | memberId=${m.memberId ?? "?"} | ${m.senderLabel} (${modelTag})]\n${clipText(m.content, perTurnBudget)}`;
    })
    .join("\n\n---\n\n");

  const consensusList =
    finalConsensusPoints.length > 0
      ? finalConsensusPoints.map((pt, idx) => `${idx + 1}. ${pt}`).join("\n")
      : "（见下方终稿内容）";

  const sections = [
    "你是 Pivot 群聊的中立统计审计员。你的唯一任务是：**按时间先后客观追溯最终方案每一条的真正首次提出者，并准确统计每个成员在整场讨论中的交互行为次数**。",
    "【防偏差铁律（务必严格遵守）】",
    "1. **禁止把后期整合/归纳者当成首次提出者**：例如成员 B 在第 4 轮最早提出规则 X，成员 A 在第 10 轮表示“同意采用 B 的规则 X 并汇总进最终文本”，那么规则 X 的 `firstProposerMemberIds` 只能填 **成员 B 的 memberId**，绝对不能因为最后是成员 A 总结发言就归功给 A！",
    '2. **同轮独立并发/同轮首次提出均计入，后来附议不计**：如果在同一轮（尤其是第 1 轮盲答）多个成员独立提出了同一条款的核心内容，则把他们全部列入 `firstProposerMemberIds`；如果某人只是在之后同意或补充修饰别人已经提出的方案，**不要**把他列入 `firstProposerMemberIds`（若是全新的独立补丁/约束条款，应单独拆成一条 `stage="followup"` 并归属提出该补丁的成员）。',
    "3. **先追溯证据再填归属**：每条 `finalPlanItems` 都必须填写 `introducedRound`（整数轮次）和简短 `evidence`（不超过 25 字，说明哪一轮由谁首次提出核心意思）。",
    '4. **严禁机械“全员首提”敷衍归因**：多轮讨论（round >= 2）才达成的共识，绝不可能所有条款都在第 1 轮被全部成员同时首提。禁止偷懒把所有成员都填进 `firstProposerMemberIds`；必须逐条对照下方记录定位核心机制/具体约束最早由谁在哪一轮提出。第 2 轮及以后才补齐的约束、边界或校准规则，`stage` 必须填 `"followup"` 且 `introducedRound >= 2`；凡有被驳回、坚持原观点或修改妥协的轮次，对应的 `proposalsRejectedCount`、`heldPreviousPositionCount`、`concededToOtherCount` 必须如实计数，不能全填 0。',
    "",
    `【成员目录】\n${memberDirectory}`,
    `【最终方案核心共识清单】\n${consensusList}`,
    ...(finalConsensusPoints.length === 0
      ? [`【最终方案正文参考】\n${clipText(recommendedPlanMarkdown, compact ? 500 : 900)}`]
      : []),
    `【按时间先后排列的全程发言记录】\n${chronologicalLog}`,
    "",
    "请**仅输出严格合法的 JSON 对象**（不要加额外文字），格式如下：",
    `{
  "finalPlanItems": [
    {
      "item": "最终采纳的具体方案条目",
      "firstProposerMemberIds": ["最先提出该条目的 memberId"],
      "stage": "initial",
      "introducedRound": 1,
      "evidence": "R1 由 xxx 最先提出核心规则"
    }
  ],
  "memberStats": [
    {
      "memberId": "成员id",
      "firstProposalAdoptedCount": 0,
      "followUpSuggestionsAdoptedCount": 0,
      "proposalsRejectedCount": 0,
      "heldPreviousPositionCount": 0,
      "concededToOtherCount": 0
    }
  ]
}`,
  ];

  return sections.join("\n\n");
}

export function parseStatsAudit(
  rawText: string,
  input: {
    readonly chat: PivotGroupChatDetail;
    readonly allMessages: ReadonlyArray<PivotGroupChatMessage>;
    readonly consensusPoints: ReadonlyArray<string>;
  },
): {
  readonly finalPlanItems: ReadonlyArray<PivotGroupChatAdoptedItemAttribution>;
  readonly memberStats: ReadonlyArray<PivotGroupChatMemberStats>;
  readonly usedFallback: boolean;
} {
  const obj = extractFirstJsonObject(rawText);
  return computeNormalizedMemberStats({
    chat: input.chat,
    allMessages: input.allMessages,
    consensusPoints: input.consensusPoints,
    rawFinalPlanItems: obj?.finalPlanItems,
    rawMemberStats: obj?.memberStats,
  });
}

export function buildFallbackFinalReport(input: {
  readonly chat: PivotGroupChatDetail;
  readonly outcome: "consensus" | "diverged";
  readonly stopReason: "consensus" | "stalled" | "max_rounds" | "user_stopped";
  readonly allMessages: ReadonlyArray<PivotGroupChatMessage>;
  readonly generatedAt: IsoDateTime;
  readonly rawText?: string | undefined;
}): PivotGroupChatFinalReport {
  const { chat, outcome, stopReason, allMessages, generatedAt, rawText } = input;
  const consensusPoints = [...(chat.ledger?.consensusPoints ?? [])];
  const unresolvedIssues = [...(chat.ledger?.unresolvedIssues ?? [])];
  const latestByMember = new Map<string, PivotGroupChatMessage>();
  for (const msg of allMessages) {
    if (msg.kind === "agent_turn" && msg.memberId) {
      latestByMember.set(msg.memberId, msg);
    }
  }
  const memberPositions: PivotGroupChatMemberPosition[] = chat.members.map((member) => {
    const last = latestByMember.get(member.id);
    return {
      memberId: member.id,
      displayName: member.displayName,
      stance: last ? clipText(last.content, 500) : "尚未发表意见",
      keyEvidence: [],
    };
  });

  const title =
    outcome === "consensus" ? `《${chat.title}》最终共识方案` : `《${chat.title}》多方分歧决策报告`;
  const stopDesc =
    stopReason === "consensus"
      ? "各方已在讨论中达成一致。"
      : stopReason === "stalled"
        ? "监督员检测到连续讨论无新增有效观点/实证，已自动叫停。"
        : stopReason === "max_rounds"
          ? `已达到最大讨论轮次上限（${chat.maxRounds} 轮），自动收口生成报告。`
          : "已由人工叫停并汇总当前结论。";

  const safeRawSnippet =
    rawText?.trim() && !looksLikeRawJson(rawText) ? clipText(rawText, 2400) : null;
  const sections: string[] = [
    `## ${title}`,
    "",
    safeRawSnippet ?? stopDesc,
    "",
    "| 共识条目 |",
    "| --- |",
    ...(consensusPoints.length > 0
      ? consensusPoints.map((p) => `| ${p.replace(/\|/g, "\\|")} |`)
      : ["| 暂无明确共识 |"]),
    "",
  ];
  if (outcome === "diverged") {
    if (unresolvedIssues.length > 0) {
      sections.push("### 分歧对照", "", "| 分歧点 | 各方立场 |", "| --- | --- |");
      for (const issue of unresolvedIssues) {
        const merged = Object.entries(issue.positions)
          .map(([who, pos]) => `**${who}**：${pos.replace(/\|/g, "\\|")}`)
          .join("<br/>");
        sections.push(`| ${issue.topic.replace(/\|/g, "\\|")} | ${merged || "-"} |`);
      }
      sections.push("");
    }
    sections.push("### 成员最终观点", "", "| 成员 | 核心立场 |", "| --- | --- |");
    for (const pos of memberPositions) {
      sections.push(
        `| ${pos.displayName.replace(/\|/g, "\\|")} | ${pos.stance.replace(/\r?\n+/g, " ").replace(/\|/g, "\\|")} |`,
      );
    }
  }

  const computed = computeNormalizedMemberStats({
    chat,
    allMessages,
    consensusPoints,
  });
  const transcriptMarkdown = buildFullTranscriptMarkdown(chat, allMessages);

  return {
    outcome,
    title,
    summary: `共进行 ${chat.currentRound} 轮讨论。${stopDesc}`,
    consensusPoints,
    unresolvedIssues,
    memberPositions,
    humanDecisionQuestions:
      outcome === "diverged"
        ? unresolvedIssues.map((issue) => `请裁决分歧「${issue.topic}」应采用哪一方方案？`)
        : [],
    recommendedPlanMarkdown: sections.join("\n"),
    finalPlanItems: [...computed.finalPlanItems],
    memberStats: [...computed.memberStats],
    transcriptMarkdown,
    generatedAt,
  };
}

export function parseFinalReport(
  rawText: string,
  fallbackInput: {
    readonly chat: PivotGroupChatDetail;
    readonly outcome: "consensus" | "diverged";
    readonly stopReason: "consensus" | "stalled" | "max_rounds" | "user_stopped";
    readonly allMessages: ReadonlyArray<PivotGroupChatMessage>;
    readonly generatedAt: IsoDateTime;
  },
): PivotGroupChatFinalReport {
  const obj = extractFirstJsonObject(rawText);
  if (!obj) {
    return buildFallbackFinalReport({ ...fallbackInput, rawText });
  }

  const fallback = buildFallbackFinalReport(fallbackInput);
  const title =
    typeof obj.title === "string" && obj.title.trim().length > 0
      ? obj.title.trim()
      : fallback.title;
  const summary =
    typeof obj.summary === "string" && obj.summary.trim().length > 0
      ? obj.summary.trim()
      : fallback.summary;
  const consensusPoints = asStringArray(obj.consensusPoints);
  const unresolvedIssues = asUnresolvedIssues(obj.unresolvedIssues);
  const humanDecisionQuestions = asStringArray(obj.humanDecisionQuestions);
  const recommendedPlanMarkdown =
    typeof obj.recommendedPlanMarkdown === "string" && obj.recommendedPlanMarkdown.trim().length > 0
      ? obj.recommendedPlanMarkdown.trim()
      : fallback.recommendedPlanMarkdown;

  const memberPositions: ReadonlyArray<PivotGroupChatMemberPosition> = Array.isArray(
    obj.memberPositions,
  )
    ? obj.memberPositions
        .map((raw): PivotGroupChatMemberPosition | null => {
          if (!raw || typeof raw !== "object") return null;
          const rec = raw as Record<string, unknown>;
          const displayName = typeof rec.displayName === "string" ? rec.displayName.trim() : "";
          const stance = typeof rec.stance === "string" ? rec.stance.trim() : "";
          if (!displayName || !stance) return null;
          return {
            memberId:
              typeof rec.memberId === "string" && rec.memberId.trim().length > 0
                ? rec.memberId.trim()
                : displayName,
            displayName,
            stance,
            keyEvidence: asStringArray(rec.keyEvidence),
          };
        })
        .filter((item): item is PivotGroupChatMemberPosition => item !== null)
    : fallback.memberPositions;

  const finalConsensusPoints =
    consensusPoints.length > 0 ? consensusPoints : fallback.consensusPoints;
  const computed = computeNormalizedMemberStats({
    chat: fallbackInput.chat,
    allMessages: fallbackInput.allMessages,
    consensusPoints: finalConsensusPoints,
    rawFinalPlanItems: obj.finalPlanItems,
    rawMemberStats: obj.memberStats,
  });
  const transcriptMarkdown = buildFullTranscriptMarkdown(
    fallbackInput.chat,
    fallbackInput.allMessages,
  );

  return {
    outcome: fallbackInput.outcome,
    title,
    summary,
    consensusPoints: finalConsensusPoints,
    unresolvedIssues: unresolvedIssues.length > 0 ? unresolvedIssues : fallback.unresolvedIssues,
    memberPositions: memberPositions.length > 0 ? memberPositions : fallback.memberPositions,
    humanDecisionQuestions,
    recommendedPlanMarkdown,
    finalPlanItems: [...computed.finalPlanItems],
    memberStats: [...computed.memberStats],
    transcriptMarkdown,
    generatedAt: fallbackInput.generatedAt,
  };
}
