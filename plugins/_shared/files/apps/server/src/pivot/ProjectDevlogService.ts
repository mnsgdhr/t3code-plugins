import {
  type PivotDevlogEntry,
  type PivotDevlogEntryStatus,
  PivotDevlogError,
  type PivotDevlogFileChange,
  type PivotDevlogIteration,
  type PivotDevlogMergeEntriesInput,
  type PivotDevlogPitfall,
  type PivotDevlogSplitIterationInput,
  type PivotDevlogSubRequirement,
  type PivotDevlogSyncInput,
  type PivotDevlogUpdateEntryInput,
  type PivotLocalRouterModelPreset,
  type PivotMemoryItem,
  type PivotProjectDevlog,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import { postLocalChatCompletion } from "./LocalLlmClient.ts";
import {
  LocalRouterRuntimeService,
  type RunningLocalRouterEndpoint,
} from "./LocalRouterRuntimeService.ts";
import { PivotMemorySkillStore } from "./PivotMemorySkillStore.ts";
import { ProjectDevlogStore, type ProjectThreadMessageRow } from "./ProjectDevlogStore.ts";
import {
  materializeProjectLogDocs,
  syncWorkspaceAgentsAndClaudeMd,
} from "./ProjectLogMaterializer.ts";
import { extractBigrams, jaccardSimilarity } from "./textSimilarity.ts";

export interface ExtractedTurnUnit {
  readonly messageId: string;
  readonly threadId: string;
  readonly threadTitle: string;
  readonly threadCreatedAt: string;
  readonly threadIsActive: boolean;
  readonly userPrompt: string;
  readonly rawUserPrompt: string;
  readonly assistantSummary: string;
  readonly createdAt: string;
}

interface ClusteringDecision {
  readonly action: "merge" | "new";
  readonly targetOrdinal: number | null;
  readonly title: string;
  readonly summary: string;
  readonly subRequirementAction: "merge" | "new";
  readonly targetSubIndex: number | null;
  readonly subTitle: string;
  readonly subSummary: string;
  readonly changeSummary: string;
}

export interface ProjectDevlogServiceShape {
  readonly getDevlog: (projectId: string, locale?: string) => Effect.Effect<PivotProjectDevlog, PivotDevlogError>;
  readonly syncDevlog: (
    input: PivotDevlogSyncInput & { readonly materializeToWorkspace?: boolean | undefined },
  ) => Effect.Effect<PivotProjectDevlog, PivotDevlogError>;
  readonly updateEntry: (
    input: PivotDevlogUpdateEntryInput,
  ) => Effect.Effect<PivotProjectDevlog, PivotDevlogError>;
  readonly mergeEntries: (
    input: PivotDevlogMergeEntriesInput,
  ) => Effect.Effect<PivotProjectDevlog, PivotDevlogError>;
  readonly splitIteration: (
    input: PivotDevlogSplitIterationInput,
  ) => Effect.Effect<PivotProjectDevlog, PivotDevlogError>;
}

export class ProjectDevlogService extends Context.Service<
  ProjectDevlogService,
  ProjectDevlogServiceShape
>()("t3/pivot/ProjectDevlogService") {}

const DEVLOG_SCHEMA_VERSION = 3;
const DEVLOG_PREFERRED_PRESETS: ReadonlyArray<PivotLocalRouterModelPreset> = [
  "qwen3-8b",
  "qwen3-4b-instruct",
];
const GENERIC_THREAD_TITLES = new Set(["new thread", "新对话"]);

const ATTACHMENT_PLACEHOLDER_TEXT =
  "[User attached one or more files without additional text. Respond using the conversation context and the attached files.]";

const REFINEMENT_PATTERNS: ReadonlyArray<RegExp> = [
  /^(?:改一下|修改一下|再改|再调|调整一下|优化一下|修复|修一下|帮我修|不对|不行|还是不行|没生效|报错|错了|有问题|怎么还是|为什么|这里|这个|上面|刚才|那个|继续|按你说的做|可以|好的|行|同意|再加一个|补充一下|换一下|换成|把.*换成)/,
  /(?:还是不行|没生效|不满意|重新改|再改改|太丑|偏了|错位|重叠|打不开|报错|闪退|卡死|不显示|没有显示|显示不正常)/,
  /^(?:fix|adjust|tweak|update|polish|change|still|actually|wait|looks good|ok|yes|proceed|do it)/i,
];

const TINY_CONFIRM_OR_STATUS_PATTERN =
  /^(?:可以|好的|行|同意|按你说的做|按这个推进|继续|ok|yes|proceed|do it|现在是个什么情况|这是什么意思|进度怎么样|怎么回事)/i;

const NEW_REQUIREMENT_PIVOT_PATTERNS: ReadonlyArray<RegExp> = [
  /(?:另外|顺便|接下来|现在我想|接下来帮我|新需求|新增一个|加一个新功能|我们再做一个|我想做个|我希望.*换成|在.*添加一个)/,
  /(?:把.*补全|做成和.*一样|并入|作为.*的一个|应该能够编辑|新增一个.*导航|新增.*菜单)/,
];

function cleanRawUserText(raw: string): string {
  let text = raw.trim();
  if (/^ultrathink:\s*/i.test(text)) {
    text = text.replace(/^ultrathink:\s*/i, "").trim();
  }
  if (/^\/(?:goal|plan|boost)\s+/i.test(text)) {
    text = text.replace(/^\/(?:goal|plan|boost)\s+/i, "").trim();
  }
  text = text.replace(/!\[[^\]]*\]\(t3-context:\/\/[^)]+\)/g, " ");
  return text.replace(/\s+/g, " ").trim();
}

function cleanUserText(raw: string): string {
  let text = cleanRawUserText(raw);
  // Shorten long macOS/Unix filesystem paths to their final directory or file basename for visual cards.
  text = text.replace(/(?:~|\/Users|\/home|\/var|\/tmp)\/[^\s，,。！？!?"'()]+/g, (fullPath) => {
    const cleanPath = fullPath.replace(/\/+$/, "");
    const parts = cleanPath.split("/").filter(Boolean);
    return parts[parts.length - 1] ?? cleanPath;
  });
  return text.replace(/\s+/g, " ").trim();
}

function stripConversationalLead(raw: string): string {
  let text = raw.trim();
  for (let pass = 0; pass < 4; pass += 1) {
    const next = text
      .replace(
        /^(?:呃+|嗯+|哦+|哎+|那个|这个|就是|然后|另外|顺便|还有|现在|其实|我看|我看到|我说的|我觉得|从截图来看|从截图看|我想|我希望|我要|请帮我|帮我|给我|麻烦|请|把|先)\s*[，,、。]?\s*/g,
        "",
      )
      .trim();
    if (next === text) break;
    text = next;
  }
  return text;
}

export function stripThinkingTags(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<think>[\s\S]*$/gi, "")
    .trim();
}

function compactText(raw: string, maxLen: number): string {
  const normalized = raw.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen - 1)}…`;
}

function extractFirstSentence(raw: string, maxLen = 88): string {
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[#>*`]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  const sentenceMatch = cleaned.match(/^[^。！？!?\n]{4,120}[。！？!?]?/);
  const picked = sentenceMatch ? sentenceMatch[0] : cleaned;
  return compactText(picked, maxLen);
}

function isFragmentaryTitleCandidate(candidate: string): boolean {
  const trimmed = candidate.trim();
  if (trimmed.length < 6) return true;
  if (/^在\s*[^\s，,。！？!?]{1,12}\s*[中里上下内]$/.test(trimmed)) return true;
  if (/^(?:下面|上面|这里|那里|这个|那个|这样|那样|之前|刚才)(?:是|的|就|都|也)/.test(trimmed)) {
    return true;
  }
  return false;
}

export function normalizeTitleForDedup(title: string): string {
  return title
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .trim();
}

function findDuplicateTitleEntry(
  entries: ReadonlyArray<PivotDevlogEntry>,
  candidateTitle: string,
  threadId: string,
): PivotDevlogEntry | null {
  const norm = normalizeTitleForDedup(candidateTitle);
  if (norm.length < 2) return null;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i]!;
    if (entry.threadIds.includes(threadId) && normalizeTitleForDedup(entry.title) === norm) {
      return entry;
    }
  }
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    if (normalizeTitleForDedup(entry.title) === norm) {
      return entry;
    }
  }
  return null;
}

function mergeEntryPair(
  target: PivotDevlogEntry,
  source: PivotDevlogEntry,
  preserveUserEdited = false,
): PivotDevlogEntry {
  const mergedThreadIds = Array.from(new Set([...target.threadIds, ...source.threadIds]));
  const iterSeen = new Set<string>();
  const mergedIterations = [...target.iterations, ...source.iterations]
    .filter((it) => {
      if (iterSeen.has(it.id)) return false;
      iterSeen.add(it.id);
      return true;
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const mergedSubRequirements = consolidateDuplicateSubRequirements(
    [...backfillEntrySubRequirements(target), ...backfillEntrySubRequirements(source)],
    mergedIterations,
  );
  const mergedChanges = Array.from(new Set([...target.changes, ...source.changes])).slice(-12);
  const mergedFiles = Array.from(
    new Set([...(target.touchedFiles ?? []), ...(source.touchedFiles ?? [])]),
  );

  return {
    ...target,
    status:
      target.status === "in_progress" || source.status === "in_progress"
        ? "in_progress"
        : target.status,
    threadIds: mergedThreadIds,
    iterations: mergedIterations,
    subRequirements: mergedSubRequirements,
    changes: mergedChanges,
    ...(mergedFiles.length > 0 ? { touchedFiles: mergedFiles } : {}),
    firstRequestedAt:
      source.firstRequestedAt < target.firstRequestedAt
        ? source.firstRequestedAt
        : target.firstRequestedAt,
    lastUpdatedAt:
      source.lastUpdatedAt > target.lastUpdatedAt ? source.lastUpdatedAt : target.lastUpdatedAt,
    userEdited: preserveUserEdited ? Boolean(target.userEdited || source.userEdited) : true,
  };
}

const extractSemanticBigrams = (text: string): ReadonlySet<string> =>
  extractBigrams(text, { minTokenLength: 3, includeWholeCjkToken: false });

function sortedChars(text: string): string {
  return Array.from(text).sort().join("");
}

function extractDistinguishingTokens(text: string): string {
  return (text.toLowerCase().match(/[0-9]+|[a-z][a-z0-9_-]{1,}/g) ?? []).join("|");
}

function areSubRequirementsDuplicate(
  a: PivotDevlogSubRequirement,
  b: PivotDevlogSubRequirement,
): boolean {
  const normTitleA = normalizeTitleForDedup(a.title);
  const normTitleB = normalizeTitleForDedup(b.title);
  if (normTitleA.length >= 2 && normTitleA === normTitleB) {
    return true;
  }
  if (extractDistinguishingTokens(a.title) !== extractDistinguishingTokens(b.title)) {
    return false;
  }
  if (
    normTitleA.length >= 5 &&
    normTitleA.length === normTitleB.length &&
    sortedChars(normTitleA) === sortedChars(normTitleB)
  ) {
    return true;
  }

  if (normTitleA.length >= 4 && normTitleB.length >= 4) {
    const [shorter, longer] =
      normTitleA.length <= normTitleB.length ? [normTitleA, normTitleB] : [normTitleB, normTitleA];
    if (shorter.length >= 6 && longer.includes(shorter) && shorter.length / longer.length >= 0.8) {
      return true;
    }

    const gramsA = extractSemanticBigrams(a.title);
    const gramsB = extractSemanticBigrams(b.title);
    const titleJaccard = jaccardSimilarity(gramsA, gramsB);
    const normSumA = normalizeTitleForDedup(a.summary);
    const normSumB = normalizeTitleForDedup(b.summary);
    if (
      normSumA.length >= 8 &&
      normSumA === normSumB &&
      (titleJaccard >= 0.45 || longer.includes(shorter))
    ) {
      return true;
    }
  }

  return false;
}

function mergeSubSummary(targetSummary: string, sourceSummary: string): string {
  const cleanTarget = targetSummary.trim();
  const cleanSource = sourceSummary.trim();
  if (!cleanSource) return cleanTarget;
  if (!cleanTarget) return cleanSource;

  const normTarget = normalizeTitleForDedup(cleanTarget);
  const normSource = normalizeTitleForDedup(cleanSource);
  if (!normSource || normTarget.includes(normSource)) {
    return cleanTarget;
  }
  if (normSource.includes(normTarget)) {
    return cleanSource;
  }

  const sim = jaccardSimilarity(
    extractSemanticBigrams(cleanTarget),
    extractSemanticBigrams(cleanSource),
  );
  const clauses = cleanTarget.split("；").filter((part) => part.trim().length > 0);
  if (sim < 0.65 && clauses.length < 2 && cleanTarget.length + cleanSource.length + 1 <= 96) {
    return `${cleanTarget}；${cleanSource}`;
  }
  return cleanTarget.length >= cleanSource.length ? cleanTarget : cleanSource;
}

function mergeSubRequirementPair(
  target: PivotDevlogSubRequirement,
  source: PivotDevlogSubRequirement,
  iterationsById: ReadonlyMap<string, PivotDevlogIteration>,
): PivotDevlogSubRequirement {
  const mergedIterationIds = Array.from(new Set([...target.iterationIds, ...source.iterationIds]));
  mergedIterationIds.sort((idA, idB) => {
    const timeA = iterationsById.get(idA)?.createdAt ?? "";
    const timeB = iterationsById.get(idB)?.createdAt ?? "";
    if (timeA && timeB && timeA !== timeB) {
      return timeA.localeCompare(timeB);
    }
    return 0;
  });

  return {
    ...target,
    title: target.title.trim() ? target.title : source.title,
    summary: mergeSubSummary(target.summary, source.summary),
    iterationIds: mergedIterationIds,
    createdAt: source.createdAt < target.createdAt ? source.createdAt : target.createdAt,
    lastUpdatedAt:
      source.lastUpdatedAt > target.lastUpdatedAt ? source.lastUpdatedAt : target.lastUpdatedAt,
  };
}

/**
 * Consolidates duplicate or near-duplicate sub-requirements within the same devlog entry
 * while merging and chronologically ordering their linked conversation iterations.
 */
function consolidateDuplicateSubRequirements(
  subRequirements: ReadonlyArray<PivotDevlogSubRequirement>,
  iterations: ReadonlyArray<PivotDevlogIteration>,
): Array<PivotDevlogSubRequirement> {
  const iterationsById = new Map<string, PivotDevlogIteration>(
    iterations.map((iter) => [iter.id, iter]),
  );
  const result: Array<PivotDevlogSubRequirement> = [];

  for (const sub of subRequirements) {
    const dupIdx = result.findIndex(
      (existing) => existing.id === sub.id || areSubRequirementsDuplicate(existing, sub),
    );
    if (dupIdx !== -1) {
      result[dupIdx] = mergeSubRequirementPair(result[dupIdx]!, sub, iterationsById);
      continue;
    }
    const dedupedIds = Array.from(new Set(sub.iterationIds));
    dedupedIds.sort((idA, idB) => {
      const timeA = iterationsById.get(idA)?.createdAt ?? "";
      const timeB = iterationsById.get(idB)?.createdAt ?? "";
      if (timeA && timeB && timeA !== timeB) {
        return timeA.localeCompare(timeB);
      }
      return 0;
    });
    result.push(
      dedupedIds.length === sub.iterationIds.length ? sub : { ...sub, iterationIds: dedupedIds },
    );
  }

  return result.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function consolidateDuplicateEntries(
  entries: ReadonlyArray<PivotDevlogEntry>,
): Array<PivotDevlogEntry> {
  const result: Array<PivotDevlogEntry> = [];
  const indexByNormalizedTitle = new Map<string, number>();

  for (const entry of entries) {
    const norm = normalizeTitleForDedup(entry.title);
    if (norm.length >= 2 && !entry.userEdited) {
      const existingIdx = indexByNormalizedTitle.get(norm);
      if (existingIdx !== undefined) {
        const existing = result[existingIdx]!;
        if (!existing.userEdited) {
          result[existingIdx] = mergeEntryPair(existing, entry, true);
          continue;
        }
      } else {
        indexByNormalizedTitle.set(norm, result.length);
      }
    }
    result.push(entry);
  }
  return result;
}

export function deriveRequirementTitle(userPrompt: string, threadTitle: string): string {
  const cleanedPrompt = stripConversationalLead(cleanUserText(userPrompt));
  const firstClause = cleanedPrompt.split(/[。！？!?，,\n]/)[0]?.trim() ?? "";
  const firstSentence = cleanedPrompt.split(/[。！？!?\n]/)[0]?.trim() ?? "";

  if (firstClause && !isFragmentaryTitleCandidate(firstClause) && firstClause.length <= 24) {
    return firstClause;
  }

  const normalizedThreadTitle = threadTitle.trim();
  if (
    normalizedThreadTitle.length >= 4 &&
    !GENERIC_THREAD_TITLES.has(normalizedThreadTitle.toLowerCase())
  ) {
    return compactText(normalizedThreadTitle, 24);
  }

  if (firstSentence && !isFragmentaryTitleCandidate(firstSentence)) {
    return compactText(firstSentence, 24);
  }

  return compactText(
    (!isFragmentaryTitleCandidate(firstClause) ? firstClause : firstSentence) ||
      cleanedPrompt ||
      "项目需求更新",
    24,
  );
}

function deriveInitialRequirementTitle(turn: ExtractedTurnUnit): string {
  return deriveRequirementTitle(turn.userPrompt, turn.threadTitle);
}

function deriveSubRequirementTitle(userPrompt: string, changeSummary: string): string {
  const fromChange =
    stripConversationalLead(extractFirstSentence(changeSummary, 48))
      .split(/[。！？!?，,\n；;]/)[0]
      ?.trim() ?? "";
  if (fromChange.length >= 4 && !fromChange.startsWith("正在推进：")) {
    return compactText(fromChange, 22);
  }
  const lead = stripConversationalLead(cleanUserText(userPrompt));
  const firstClause = lead.split(/[。！？!?，,\n；;]/)[0]?.trim() ?? "";
  if (firstClause.length >= 4) {
    return compactText(firstClause, 22);
  }
  return compactText(lead || changeSummary || "需求细化与调整", 22);
}

function deriveSubRequirementSummary(userPrompt: string, changeSummary: string): string {
  const cleanedChange = extractFirstSentence(changeSummary, 72);
  if (cleanedChange.length >= 6) {
    return cleanedChange;
  }
  const cleanedPrompt = extractFirstSentence(
    stripConversationalLead(cleanUserText(userPrompt)),
    72,
  );
  return cleanedPrompt || compactText(cleanUserText(userPrompt), 72) || "推进当前子需求实现";
}

function backfillEntrySubRequirements(
  entry: PivotDevlogEntry,
): ReadonlyArray<PivotDevlogSubRequirement> {
  if (entry.subRequirements && entry.subRequirements.length > 0) {
    return entry.subRequirements;
  }
  return entry.iterations.map((iter) => ({
    id: `sub-${iter.id}`,
    title: deriveSubRequirementTitle(iter.userPrompt, iter.changeSummary),
    summary: deriveSubRequirementSummary(iter.userPrompt, iter.changeSummary),
    iterationIds: [iter.id],
    createdAt: iter.createdAt,
    lastUpdatedAt: iter.createdAt,
  }));
}

function extractProjectTurnUnits(
  rows: ReadonlyArray<ProjectThreadMessageRow>,
): Array<ExtractedTurnUnit> {
  const byThread = new Map<string, Array<ProjectThreadMessageRow>>();
  for (const row of rows) {
    const list = byThread.get(row.threadId) ?? [];
    list.push(row);
    byThread.set(row.threadId, list);
  }

  const units: Array<ExtractedTurnUnit> = [];

  for (const threadRows of byThread.values()) {
    for (let i = 0; i < threadRows.length; i += 1) {
      const row = threadRows[i]!;
      if (row.role !== "user") continue;
      if (row.createdBy !== "user") continue;

      const cleaned = cleanUserText(row.text);
      if (!cleaned) continue;
      if (cleaned === ATTACHMENT_PLACEHOLDER_TEXT) continue;
      if (
        cleaned === "/compact" ||
        cleaned === "/clear" ||
        /^\/goal\s+(?:clear|pause|resume)$/i.test(row.text.trim())
      ) {
        continue;
      }

      // Collect assistant messages following this user turn until the next user turn.
      const assistantReplies: Array<string> = [];
      for (let j = i + 1; j < threadRows.length; j += 1) {
        const next = threadRows[j]!;
        if (next.role === "user" && next.createdBy === "user") break;
        if (next.role === "assistant") {
          assistantReplies.push(next.text);
        }
      }

      const lastAssistant = assistantReplies[assistantReplies.length - 1] ?? "";
      units.push({
        messageId: row.messageId,
        threadId: row.threadId,
        threadTitle: row.threadTitle,
        threadCreatedAt: row.threadCreatedAt,
        threadIsActive: row.threadIsActive,
        userPrompt: cleaned,
        rawUserPrompt: cleanRawUserText(row.text),
        assistantSummary: extractFirstSentence(lastAssistant, 120),
        createdAt: row.createdAt,
      });
    }
  }

  units.sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.messageId.localeCompare(b.messageId),
  );
  return units;
}

function decideHeuristicSubRequirement(
  target: PivotDevlogEntry,
  turn: ExtractedTurnUnit,
  fallbackChange: string,
): {
  readonly subRequirementAction: "merge" | "new";
  readonly targetSubIndex: number | null;
  readonly subTitle: string;
  readonly subSummary: string;
} {
  const subTitle = deriveSubRequirementTitle(turn.userPrompt, fallbackChange);
  const subSummary = deriveSubRequirementSummary(turn.userPrompt, fallbackChange);
  const existingSubs = backfillEntrySubRequirements(target);
  if (existingSubs.length === 0) {
    return {
      subRequirementAction: "new",
      targetSubIndex: null,
      subTitle,
      subSummary,
    };
  }

  // Merge into an existing sub-requirement only when it is a very short confirmation/tweak
  // or closely overlaps the same sub-topic; otherwise keep it as a distinct sub-requirement.
  const isTinyConfirm = /^(?:可以|好的|行|同意|按你说的做|继续|ok|yes|proceed|do it)/i.test(
    turn.userPrompt.trim(),
  );
  if (isTinyConfirm) {
    const lastSub = existingSubs[existingSubs.length - 1]!;
    return {
      subRequirementAction: "merge",
      targetSubIndex: existingSubs.length,
      subTitle: lastSub.title,
      subSummary: lastSub.summary || subSummary,
    };
  }

  const turnGrams = extractSemanticBigrams(turn.userPrompt);
  let bestSubIndex = -1;
  let bestSim = 0;
  for (let i = 0; i < existingSubs.length; i += 1) {
    const sub = existingSubs[i]!;
    const subGrams = extractSemanticBigrams(`${sub.title} ${sub.summary}`);
    const sim = jaccardSimilarity(turnGrams, subGrams);
    if (sim > bestSim) {
      bestSim = sim;
      bestSubIndex = i;
    }
  }

  if (bestSubIndex >= 0 && bestSim >= 0.34) {
    const matched = existingSubs[bestSubIndex]!;
    return {
      subRequirementAction: "merge",
      targetSubIndex: bestSubIndex + 1,
      subTitle: matched.title,
      subSummary,
    };
  }

  return {
    subRequirementAction: "new",
    targetSubIndex: null,
    subTitle,
    subSummary,
  };
}

function heuristicClusterTurn(
  existingEntries: ReadonlyArray<PivotDevlogEntry>,
  turn: ExtractedTurnUnit,
): ClusteringDecision {
  const fallbackTitle = deriveRequirementTitle(turn.userPrompt, turn.threadTitle);
  const fallbackSummary = extractFirstSentence(turn.userPrompt, 96) || fallbackTitle;
  const fallbackChange =
    turn.assistantSummary ||
    (turn.threadIsActive ? `正在推进：${compactText(turn.userPrompt, 68)}` : fallbackSummary);
  const defaultSubTitle = deriveSubRequirementTitle(turn.userPrompt, fallbackChange);
  const defaultSubSummary = deriveSubRequirementSummary(turn.userPrompt, fallbackChange);

  if (existingEntries.length === 0) {
    return {
      action: "new",
      targetOrdinal: null,
      title: fallbackTitle,
      summary: fallbackSummary,
      subRequirementAction: "new",
      targetSubIndex: null,
      subTitle: defaultSubTitle,
      subSummary: defaultSubSummary,
      changeSummary: fallbackChange,
    };
  }

  const isExplicitNewPivot = NEW_REQUIREMENT_PIVOT_PATTERNS.some((re) => re.test(turn.userPrompt));
  const isTinyConfirmOrStatus =
    turn.userPrompt.trim().length <= 68 &&
    TINY_CONFIRM_OR_STATUS_PATTERN.test(turn.userPrompt.trim());
  const isExplicitRefinement = REFINEMENT_PATTERNS.some((re) => re.test(turn.userPrompt));
  const isTightRework =
    !isExplicitNewPivot && isExplicitRefinement && turn.userPrompt.trim().length <= 32;

  const sameThreadEntry = [...existingEntries]
    .reverse()
    .find((entry) => entry.threadIds.includes(turn.threadId));

  // Merge same-thread turns for thread-title fallbacks, confirmations/status checks, tight rework/fixes, or strong overlap with that specific node.
  if (sameThreadEntry && !isExplicitNewPivot) {
    const latestIter = sameThreadEntry.iterations[sameThreadEntry.iterations.length - 1];
    const turnGrams = extractSemanticBigrams(turn.userPrompt);
    const entryGrams = extractSemanticBigrams(
      `${sameThreadEntry.title} ${sameThreadEntry.summary} ${latestIter?.userPrompt ?? ""}`,
    );
    const sim = jaccardSimilarity(turnGrams, entryGrams);
    const normalizedFallback = normalizeTitleForDedup(fallbackTitle);
    const normalizedThreadTitle = normalizeTitleForDedup(turn.threadTitle);
    const fellBackToThreadTitle =
      normalizedFallback.length >= 2 && normalizedFallback === normalizedThreadTitle;
    if (
      fellBackToThreadTitle ||
      isTinyConfirmOrStatus ||
      isTightRework ||
      (isExplicitRefinement && sim >= 0.14) ||
      sim >= 0.3
    ) {
      const subDecision = decideHeuristicSubRequirement(sameThreadEntry, turn, fallbackChange);
      return {
        action: "merge",
        targetOrdinal: sameThreadEntry.ordinal,
        title: sameThreadEntry.title,
        summary: sameThreadEntry.summary,
        ...subDecision,
        changeSummary: fallbackChange,
      };
    }
  }

  // Cross-thread semantic similarity: merge if closely working on the exact same feature.
  const turnGrams = extractSemanticBigrams(`${turn.threadTitle} ${turn.userPrompt}`);
  let bestMatch: PivotDevlogEntry | null = null;
  let bestSim = 0;
  for (const entry of existingEntries) {
    const entryGrams = extractSemanticBigrams(
      `${entry.title} ${entry.summary} ${entry.changes.join(" ")}`,
    );
    const sim = jaccardSimilarity(turnGrams, entryGrams);
    if (sim > bestSim) {
      bestSim = sim;
      bestMatch = entry;
    }
  }

  if (bestMatch && bestSim >= 0.34 && !isExplicitNewPivot) {
    const subDecision = decideHeuristicSubRequirement(bestMatch, turn, fallbackChange);
    return {
      action: "merge",
      targetOrdinal: bestMatch.ordinal,
      title: bestMatch.title,
      summary: bestMatch.summary,
      ...subDecision,
      changeSummary: fallbackChange,
    };
  }

  const duplicateTitleEntry = findDuplicateTitleEntry(
    existingEntries,
    fallbackTitle,
    turn.threadId,
  );
  if (duplicateTitleEntry) {
    const subDecision = decideHeuristicSubRequirement(duplicateTitleEntry, turn, fallbackChange);
    return {
      action: "merge",
      targetOrdinal: duplicateTitleEntry.ordinal,
      title: duplicateTitleEntry.title,
      summary: duplicateTitleEntry.summary,
      ...subDecision,
      changeSummary: fallbackChange,
    };
  }

  return {
    action: "new",
    targetOrdinal: null,
    title: fallbackTitle,
    summary: fallbackSummary,
    subRequirementAction: "new",
    targetSubIndex: null,
    subTitle: defaultSubTitle,
    subSummary: defaultSubSummary,
    changeSummary: fallbackChange,
  };
}

export function parseLlmClusteringJson(
  raw: string,
  existingEntries: ReadonlyArray<PivotDevlogEntry>,
  turn: ExtractedTurnUnit,
): ClusteringDecision | null {
  const cleanedRaw = stripThinkingTags(raw);
  const jsonMatch = cleanedRaw.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return null;
  try {
    const obj = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
    const action = obj.action === "merge" ? "merge" : obj.action === "new" ? "new" : null;
    if (!action) return null;

    const targetOrdinal =
      typeof obj.targetOrdinal === "number" && Number.isInteger(obj.targetOrdinal)
        ? obj.targetOrdinal
        : null;

    const parsedChangeSummary =
      typeof obj.changeSummary === "string" && obj.changeSummary.trim().length > 0
        ? compactText(obj.changeSummary, 110)
        : "";
    const parsedSubTitle =
      typeof obj.subTitle === "string" && obj.subTitle.trim().length > 0
        ? compactText(obj.subTitle, 24)
        : deriveSubRequirementTitle(turn.userPrompt, parsedChangeSummary || turn.assistantSummary);
    const parsedSubSummary =
      typeof obj.subSummary === "string" && obj.subSummary.trim().length > 0
        ? compactText(obj.subSummary, 88)
        : deriveSubRequirementSummary(
            turn.userPrompt,
            parsedChangeSummary || turn.assistantSummary,
          );

    if (action === "merge") {
      const target = existingEntries.find((entry) => entry.ordinal === targetOrdinal);
      if (!target) return null;
      const existingSubs = backfillEntrySubRequirements(target);
      const rawSubAction =
        obj.subRequirementAction === "merge"
          ? "merge"
          : obj.subRequirementAction === "new"
            ? "new"
            : "new";
      const rawSubIndex =
        typeof obj.targetSubIndex === "number" &&
        Number.isInteger(obj.targetSubIndex) &&
        obj.targetSubIndex >= 1 &&
        obj.targetSubIndex <= existingSubs.length
          ? obj.targetSubIndex
          : null;
      const subRequirementAction =
        rawSubAction === "merge" && rawSubIndex !== null ? "merge" : "new";

      return {
        action: "merge",
        targetOrdinal: target.ordinal,
        title:
          typeof obj.title === "string" && obj.title.trim().length > 0
            ? compactText(obj.title, 26)
            : target.title,
        summary:
          typeof obj.summary === "string" && obj.summary.trim().length > 0
            ? compactText(obj.summary, 110)
            : target.summary,
        subRequirementAction,
        targetSubIndex: subRequirementAction === "merge" ? rawSubIndex : null,
        subTitle: parsedSubTitle,
        subSummary: parsedSubSummary,
        changeSummary: parsedChangeSummary,
      };
    }

    const title = typeof obj.title === "string" ? compactText(obj.title, 26) : "";
    if (!title) return null;
    const summary =
      typeof obj.summary === "string" && obj.summary.trim().length > 0
        ? compactText(obj.summary, 110)
        : title;
    const changeSummary = parsedChangeSummary || summary;

    return {
      action: "new",
      targetOrdinal: null,
      title,
      summary,
      subRequirementAction: "new",
      targetSubIndex: null,
      subTitle: parsedSubTitle || title,
      subSummary: parsedSubSummary || summary,
      changeSummary,
    };
  } catch {
    return null;
  }
}

async function summarizeInitialRequirementWithLocalLlm(
  endpoint: RunningLocalRouterEndpoint,
  turn: ExtractedTurnUnit,
): Promise<string | null> {
  const systemPrompt = [
    "/no_think",
    "你是项目需求总结助手。请将用户在该项目下的第一条初始总需求浓缩为一句精炼中文标题（8到20字），用于时间线最左侧总需求卡片的正文展示。",
    "要求：准确提炼核心产品目标或能力定位，去掉“我想/帮我/规划一下/保存为md文档”等口语和过程词。",
    '严格只输出一个 JSON 对象：{"title":"简短总需求标题"}',
  ].join("\n");

  const userContent = [
    turn.threadTitle ? `初始会话标题：${compactText(turn.threadTitle, 50)}` : "",
    `初始总需求原文：${compactText(turn.userPrompt, 360)}`,
    turn.assistantSummary ? `AI 响应摘要：${compactText(turn.assistantSummary, 160)}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const content = await postLocalChatCompletion(
    endpoint.port,
    {
      temperature: 0.1,
      max_tokens: 120,
      chat_template_kwargs: { enable_thinking: false },
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userContent },
      ],
    },
    12_000,
  );
  if (!content) return null;
  const cleaned = stripThinkingTags(content);
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return null;
  try {
    const obj = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
    if (typeof obj.title === "string" && obj.title.trim().length > 0) {
      return compactText(obj.title.trim(), 24);
    }
  } catch {
    return null;
  }
  return null;
}

async function classifyTurnWithLocalLlm(
  endpoint: RunningLocalRouterEndpoint,
  initialContext: { readonly title: string; readonly requirement: string },
  existingEntries: ReadonlyArray<PivotDevlogEntry>,
  turn: ExtractedTurnUnit,
): Promise<ClusteringDecision | null> {
  const earlierIndex =
    existingEntries.length > 12
      ? `更早节点索引：${existingEntries
          .slice(0, -12)
          .map((e) => `#${e.ordinal} [${e.title}]`)
          .join("，")}\n`
      : "";
  const recentSummary =
    existingEntries.length === 0
      ? "（目前暂无后续需求节点）"
      : existingEntries
          .slice(-12)
          .map((e) => {
            const subs = backfillEntrySubRequirements(e);
            const startIdx = Math.max(0, subs.length - 3);
            const subLines = subs
              .slice(startIdx)
              .map(
                (sub, offset) =>
                  `  - ${e.ordinal}.${startIdx + offset + 1} ${sub.title}：${compactText(sub.summary, 28)}`,
              )
              .join("\n");
            return [
              `#${e.ordinal} [${e.title}] (${e.threadIds.includes(turn.threadId) ? "同一会话" : "其他会话"})：${compactText(e.summary, 46)}`,
              subLines,
            ]
              .filter(Boolean)
              .join("\n");
          })
          .join("\n");
  const existingSummary = `${earlierIndex}${recentSummary}`;

  const systemPrompt = [
    "/no_think",
    "你是项目开发日志归并助手。项目最左侧已经固定展示「项目初始总需求」，你的任务是将后续每一轮用户消息归纳为时间线上具体展开的功能里程碑节点（#1、#2、#3…）。",
    "关键判断规则：",
    "1. 不要因为同一会话或同属一个大项目就把不相关的需求塞进 #1！只有当用户确实提出了独立的新功能模块、新数据源/市场接入、或全新阶段任务时，才返回 action='new'。",
    "2. 严禁创建与已有节点标题相同或高度重复的新节点！如果用户仍在推进同一个专题、算法研究、功能迭代或问题排查（例如连续多轮推导、实验验证、参数调整、补充说明、修Bug或确认进度），必须返回 action='merge' 和对应 targetOrdinal。",
    "3. 归并到节点 #k 时必须避免生成重复或近义的子需求标题！若本轮仍在验证、调试、返工或确认某已有子需求 #k.m，优先返回 subRequirementAction='merge' 和 targetSubIndex=m；只有明确提出不同于已有子需求的新试验点/新调整项时，才返回 subRequirementAction='new'，且 subTitle 必须与已有子需求标题明显区分。",
    "4. title / subTitle 必须用6到18字精炼中文工程标题：严禁照抄本地文件路径（如 /Users/...）、口语片段（如「在demoapp中」「我说的下面是...」），也严禁把项目泛称或重复已有标题当成新节点标题。",
    "5. 若用户消息很短、口语化或提到截图报错（如「在demoapp中，显示不正常」），请结合「当前会话标题」「AI 响应摘要」和已有节点上下文，优先归并到对应的已有功能节点（如 DEMO 并入），或输出完整清晰的工程标题（如「修复 DEMO 技术分析页面显示异常」）。",
    "6. 严格只输出一个 JSON 对象，不要输出解释文字或思考过程：",
    '{"action":"merge"|"new","targetOrdinal":number|null,"title":"功能节点短标题","summary":"一句话概括该节点","subRequirementAction":"merge"|"new","targetSubIndex":number|null,"subTitle":"精炼子需求标题","subSummary":"一句话总结子需求","changeSummary":"一句话概括本轮具体改动"}',
  ].join("\n");

  const userContent = [
    `项目初始总需求（已作为左端根节点，不重复建卡片）：${initialContext.title}：${compactText(initialContext.requirement, 140)}`,
    "时间线上已有的后续功能节点：",
    existingSummary,
    "",
    `当前会话标题：${compactText(turn.threadTitle, 50)}`,
    `用户新消息：${compactText(turn.userPrompt, 320)}`,
    turn.assistantSummary ? `AI 响应摘要：${compactText(turn.assistantSummary, 220)}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const content = await postLocalChatCompletion(
    endpoint.port,
    {
      temperature: 0.1,
      max_tokens: 360,
      chat_template_kwargs: { enable_thinking: false },
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userContent },
      ],
    },
    20_000,
  );

  if (!content) return null;
  return parseLlmClusteringJson(content, existingEntries, turn);
}

function renumberEntries(entries: ReadonlyArray<PivotDevlogEntry>): Array<PivotDevlogEntry> {
  return [...entries]
    .sort((a, b) => a.firstRequestedAt.localeCompare(b.firstRequestedAt) || a.ordinal - b.ordinal)
    .map((entry, idx) => ({
      ...entry,
      ordinal: idx + 1,
    }));
}

const PITFALL_SYMPTOM_REGEX =
  /(?:报错|踩坑|根因|截断|失败|修复|问题出在|异常|打不开|不生效|没生效|不显示|bug|workaround|root cause|fixed|not found|failed)/i;
const PITFALL_RESOLUTION_REGEX =
  /(?:已修复|已解决|根因|原因是|问题出在|通过|改成|改为|移除|增加|fixed|resolved|root cause|workaround)/i;

function extractConversationPitfalls(
  turns: ReadonlyArray<ExtractedTurnUnit>,
  fileChanges: ReadonlyArray<PivotDevlogFileChange>,
): Array<PivotDevlogPitfall> {
  const filesByThread = new Map<string, Set<string>>();
  for (const fc of fileChanges) {
    const set = filesByThread.get(fc.threadId) ?? new Set<string>();
    set.add(fc.fileName);
    filesByThread.set(fc.threadId, set);
  }

  const pitfalls: Array<PivotDevlogPitfall> = [];
  for (const turn of turns) {
    if (!turn.assistantSummary || turn.assistantSummary.length < 12) continue;
    const hasSymptom =
      PITFALL_SYMPTOM_REGEX.test(turn.rawUserPrompt) ||
      PITFALL_SYMPTOM_REGEX.test(turn.assistantSummary);
    const hasResolution = PITFALL_RESOLUTION_REGEX.test(turn.assistantSummary);
    if (!hasSymptom || !hasResolution) continue;

    pitfalls.push({
      id: `conv-${turn.messageId.slice(0, 12)}`,
      title: deriveRequirementTitle(turn.userPrompt, turn.threadTitle),
      symptom: compactText(turn.rawUserPrompt, 180),
      resolution: compactText(turn.assistantSummary, 220),
      files: Array.from(filesByThread.get(turn.threadId) ?? []).slice(0, 8),
      recordedAt: turn.createdAt,
      source: "conversation",
      threadId: turn.threadId,
    });
  }
  return pitfalls;
}

function attachTouchedFilesToEntries(
  entries: ReadonlyArray<PivotDevlogEntry>,
  fileChanges: ReadonlyArray<PivotDevlogFileChange>,
): Array<PivotDevlogEntry> {
  const filesByThread = new Map<string, Array<string>>();
  for (const fc of fileChanges) {
    const list = filesByThread.get(fc.threadId) ?? [];
    if (!list.includes(fc.fileName)) {
      list.push(fc.fileName);
    }
    filesByThread.set(fc.threadId, list);
  }
  return entries.map((entry) => {
    const touched = new Set<string>(entry.touchedFiles ?? []);
    for (const tid of entry.threadIds) {
      for (const fileName of filesByThread.get(tid) ?? []) {
        touched.add(fileName);
      }
    }
    return {
      ...entry,
      touchedFiles: Array.from(touched),
    };
  });
}

function mergeTurnIntoEntry(
  entries: ReadonlyArray<PivotDevlogEntry>,
  idx: number,
  turn: ExtractedTurnUnit,
  decision: ClusteringDecision,
  iteration: PivotDevlogIteration,
  fallbackSubTitle?: string,
): Array<PivotDevlogEntry> {
  const target = entries[idx]!;
  const nextThreadIds = target.threadIds.includes(turn.threadId)
    ? target.threadIds
    : [...target.threadIds, turn.threadId];
  const nextChanges =
    iteration.changeSummary && !target.changes.includes(iteration.changeSummary)
      ? [...target.changes, iteration.changeSummary].slice(-8)
      : target.changes;

  const nextIterations = [...target.iterations, iteration];
  const existingSubs = [...backfillEntrySubRequirements(target)];
  const mergeSubIdx =
    decision.subRequirementAction === "merge" && decision.targetSubIndex !== null
      ? decision.targetSubIndex - 1
      : -1;
  let nextSubRequirements: Array<PivotDevlogSubRequirement>;
  if (mergeSubIdx >= 0 && mergeSubIdx < existingSubs.length) {
    const targetSub = existingSubs[mergeSubIdx]!;
    const updatedSub: PivotDevlogSubRequirement = {
      ...targetSub,
      title: targetSub.title || decision.subTitle,
      summary: mergeSubSummary(targetSub.summary, decision.subSummary),
      iterationIds: targetSub.iterationIds.includes(iteration.id)
        ? targetSub.iterationIds
        : [...targetSub.iterationIds, iteration.id],
      lastUpdatedAt:
        turn.createdAt > targetSub.lastUpdatedAt ? turn.createdAt : targetSub.lastUpdatedAt,
    };
    nextSubRequirements = consolidateDuplicateSubRequirements(
      existingSubs.map((sub, subIdx) => (subIdx === mergeSubIdx ? updatedSub : sub)),
      nextIterations,
    );
  } else {
    const candidateSub: PivotDevlogSubRequirement = {
      id: `sub-${iteration.id}`,
      title:
        fallbackSubTitle ||
        decision.subTitle ||
        deriveSubRequirementTitle(turn.userPrompt, iteration.changeSummary),
      summary:
        decision.subSummary ||
        deriveSubRequirementSummary(turn.userPrompt, iteration.changeSummary),
      iterationIds: [iteration.id],
      createdAt: turn.createdAt,
      lastUpdatedAt: turn.createdAt,
    };
    nextSubRequirements = consolidateDuplicateSubRequirements(
      [...existingSubs, candidateSub],
      nextIterations,
    );
  }

  const updated: PivotDevlogEntry = {
    ...target,
    title: target.title,
    summary: target.userEdited ? target.summary : target.summary || decision.summary,
    status: turn.threadIsActive ? "in_progress" : target.status,
    changes: nextChanges,
    threadIds: nextThreadIds,
    iterations: nextIterations,
    subRequirements: nextSubRequirements,
    lastUpdatedAt: turn.createdAt > target.lastUpdatedAt ? turn.createdAt : target.lastUpdatedAt,
  };
  return entries.map((item, i) => (i === idx ? updated : item));
}

export function applyDecisionToEntries(
  entries: ReadonlyArray<PivotDevlogEntry>,
  turn: ExtractedTurnUnit,
  decision: ClusteringDecision,
): Array<PivotDevlogEntry> {
  const iteration: PivotDevlogIteration = {
    id: `iter-${turn.messageId}`,
    threadId: turn.threadId,
    threadTitle: turn.threadTitle,
    messageId: turn.messageId,
    userPrompt: compactText(turn.userPrompt, 260),
    rawUserPrompt: compactText(turn.rawUserPrompt, 600),
    changeSummary:
      decision.changeSummary || turn.assistantSummary || compactText(turn.userPrompt, 120),
    createdAt: turn.createdAt,
  };

  if (decision.action === "merge" && decision.targetOrdinal !== null) {
    const idx = entries.findIndex((entry) => entry.ordinal === decision.targetOrdinal);
    if (idx !== -1) {
      return mergeTurnIntoEntry(entries, idx, turn, decision, iteration);
    }
  }

  const entryTitle = decision.title || deriveRequirementTitle(turn.userPrompt, turn.threadTitle);
  const duplicateTarget = findDuplicateTitleEntry(entries, entryTitle, turn.threadId);
  if (duplicateTarget) {
    const dupIdx = entries.findIndex((entry) => entry.id === duplicateTarget.id);
    if (dupIdx !== -1) {
      const derivedSubTitle = deriveSubRequirementTitle(turn.userPrompt, iteration.changeSummary);
      const effectiveSubTitle =
        normalizeTitleForDedup(decision.subTitle) === normalizeTitleForDedup(entryTitle)
          ? derivedSubTitle
          : decision.subTitle || derivedSubTitle;
      return mergeTurnIntoEntry(
        entries,
        dupIdx,
        turn,
        {
          ...decision,
          action: "merge",
          targetOrdinal: duplicateTarget.ordinal,
          subRequirementAction: "new",
          targetSubIndex: null,
        },
        iteration,
        effectiveSubTitle,
      );
    }
  }

  const nextOrdinal = entries.length + 1;
  const entrySummary = decision.summary || extractFirstSentence(turn.userPrompt, 110);
  const created: PivotDevlogEntry = {
    id: `req-${turn.messageId.slice(0, 12)}-${nextOrdinal}`,
    ordinal: nextOrdinal,
    title: entryTitle,
    summary: entrySummary,
    status: turn.threadIsActive ? "in_progress" : "completed",
    changes: iteration.changeSummary ? [iteration.changeSummary] : [],
    threadIds: [turn.threadId],
    iterations: [iteration],
    subRequirements: [
      {
        id: `sub-${iteration.id}`,
        title:
          decision.subTitle || deriveSubRequirementTitle(turn.userPrompt, iteration.changeSummary),
        summary:
          decision.subSummary ||
          deriveSubRequirementSummary(turn.userPrompt, iteration.changeSummary),
        iterationIds: [iteration.id],
        createdAt: turn.createdAt,
        lastUpdatedAt: turn.createdAt,
      },
    ],
    firstRequestedAt: turn.createdAt,
    lastUpdatedAt: turn.createdAt,
    userEdited: false,
  };

  return [...entries, created];
}

const makeProjectDevlogService = Effect.gen(function* () {
  const store = yield* ProjectDevlogStore;
  const maybeLocalRuntime = yield* Effect.serviceOption(LocalRouterRuntimeService);
  const maybeMemoryStore = yield* Effect.serviceOption(PivotMemorySkillStore);
  const maybeFs = yield* Effect.serviceOption(FileSystem.FileSystem);
  const maybePath = yield* Effect.serviceOption(Path.Path);
  const projectLocks = new Map<string, Semaphore.Semaphore>();

  const withProjectLock = <A, E>(
    projectId: string,
    effect: Effect.Effect<A, E>,
  ): Effect.Effect<A, E> => {
    let gate = projectLocks.get(projectId);
    if (!gate) {
      gate = Semaphore.makeUnsafe(1);
      projectLocks.set(projectId, gate);
    }
    return gate.withPermits(1)(effect);
  };

  const resolveLocalEndpoint = Effect.fn("ProjectDevlogService.resolveLocalEndpoint")(function* () {
    if (Option.isNone(maybeLocalRuntime)) return null;
    const runtime = maybeLocalRuntime.value;
    for (const preset of DEVLOG_PREFERRED_PRESETS) {
      const ready = runtime.getActiveEndpointIfReady(preset);
      if (ready) {
        runtime.touchUsage();
        return ready;
      }
      if (!runtime.isModelDownloaded(preset)) {
        continue;
      }
      const started = yield* runtime
        .ensureRunning({
          preset,
          allowColdStart: true,
        })
        .pipe(Effect.orElseSucceed(() => null));
      if (started) {
        runtime.touchUsage();
        return started;
      }
    }
    return null;
  });

  const persistAndMaterialize = Effect.fn("ProjectDevlogService.persistAndMaterialize")(function* (
    baseDevlog: PivotProjectDevlog,
    workspaceRoot: string | null,
    fileChanges: ReadonlyArray<PivotDevlogFileChange>,
    conversationPitfalls: ReadonlyArray<PivotDevlogPitfall>,
    materializeToWorkspace = true,
    locale?: string,
  ) {
    const projectMemories: ReadonlyArray<PivotMemoryItem> = Option.isSome(maybeMemoryStore)
      ? yield* maybeMemoryStore.value
          .listMemories({
            projectId: baseDevlog.projectId,
            scope: "project",
            includeAllProjects: false,
          })
          .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<PivotMemoryItem>))
      : [];

    const memoryPitfalls: Array<PivotDevlogPitfall> = projectMemories
      .filter((m) => m.category === "pitfall" && m.status !== "disabled")
      .map((m) => ({
        id: `mem-${m.id}`,
        title: m.title,
        symptom: m.summary || m.title,
        resolution: m.content,
        files: [],
        recordedAt: m.recordedAt,
        source: "memory" as const,
        threadId: m.sourceThreadId,
      }));
    const combinedPitfalls: Array<PivotDevlogPitfall> = [...memoryPitfalls];
    const seenPitfallKeys = new Set(
      memoryPitfalls.map(
        (p) => `${p.title.toLowerCase()}::${p.resolution.slice(0, 60).toLowerCase()}`,
      ),
    );
    for (const conv of conversationPitfalls) {
      const key = `${conv.title.toLowerCase()}::${conv.resolution.slice(0, 60).toLowerCase()}`;
      if (seenPitfallKeys.has(key)) continue;
      seenPitfallKeys.add(key);
      combinedPitfalls.push(conv);
    }
    combinedPitfalls.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));

    const enrichedEntries = attachTouchedFilesToEntries(baseDevlog.entries, fileChanges);
    const enrichedDevlog: PivotProjectDevlog = {
      ...baseDevlog,
      workspaceRoot,
      entries: enrichedEntries,
      fileChanges,
      pitfalls: combinedPitfalls,
    };

    let docsExport = enrichedDevlog.docsExport ?? null;
    if (
      materializeToWorkspace &&
      workspaceRoot &&
      Option.isSome(maybeFs) &&
      Option.isSome(maybePath)
    ) {
      docsExport = yield* materializeProjectLogDocs({
        locale,
        fs: maybeFs.value,
        path: maybePath.value,
        workspaceRoot,
        devlog: enrichedDevlog,
        projectMemories,
      }).pipe(Effect.orElseSucceed(() => null));

      yield* syncWorkspaceAgentsAndClaudeMd({
        fs: maybeFs.value,
        path: maybePath.value,
        workspaceRoot,
        projectRules: projectMemories.filter(
          (m) => m.tier === "L2_project" && m.status === "active",
        ),
        hasProjectLogIndex: docsExport !== null,
      }).pipe(Effect.orElseSucceed(() => null));
    }

    const finalDevlog: PivotProjectDevlog = {
      ...enrichedDevlog,
      docsExport,
    };
    yield* store.saveDevlog(finalDevlog);
    return finalDevlog;
  });

  const syncDevlogUnlocked = Effect.fn("ProjectDevlogService.syncDevlogUnlocked")(function* (
    input: PivotDevlogSyncInput & { readonly materializeToWorkspace?: boolean | undefined },
  ) {
    const projectMeta = yield* store.getProjectMetadata(input.projectId);
    const projectName = projectMeta?.title ?? input.projectId;
    const workspaceRoot = projectMeta?.workspaceRoot ?? null;
    const stored = input.forceRebuild ? null : yield* store.loadDevlog(input.projectId);
    // Legacy v1 devlogs put Turn 0 into entries[0] as a catch-all card; rebuild cleanly once to v2 hierarchy.
    const existing = stored && (stored.schemaVersion ?? 1) >= DEVLOG_SCHEMA_VERSION ? stored : null;
    const rows = yield* store.listProjectThreadMessages(input.projectId);
    const fileChanges = yield* store.listProjectFileChanges(input.projectId);
    const totalThreadCount = yield* store.countProjectThreads(input.projectId);
    const turns = extractProjectTurnUnits(rows);
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const conversationPitfalls = extractConversationPitfalls(turns, fileChanges);

    if (turns.length === 0) {
      const emptyDevlog: PivotProjectDevlog = {
        schemaVersion: DEVLOG_SCHEMA_VERSION,
        projectId: input.projectId,
        projectName,
        workspaceRoot,
        initialRequirement: existing?.initialRequirement ?? "",
        initialRequirementTitle: existing?.initialRequirementTitle ?? "",
        initialThreadId: existing?.initialThreadId ?? null,
        projectStartedAt: projectMeta?.createdAt ?? existing?.projectStartedAt ?? null,
        entries: existing?.entries ?? [],
        processedMessageIds: existing?.processedMessageIds ?? [],
        totalThreadCount,
        engineUsed: existing?.engineUsed ?? "heuristic",
        updatedAt: nowIso,
      };
      return yield* persistAndMaterialize(
        emptyDevlog,
        workspaceRoot,
        fileChanges,
        conversationPitfalls,
        input.materializeToWorkspace !== false,
        input.locale,
      );
    }

    const firstTurn = turns[0]!;
    const timelineTurns = turns.slice(1);
    const activeThreadIds = new Set<string>(
      turns.filter((turn) => turn.threadIsActive).map((turn) => turn.threadId),
    );
    const processedSet = new Set<string>(existing?.processedMessageIds ?? []);
    // The project's very first requirement anchors the root box; never duplicate it as timeline card #1.
    processedSet.add(firstTurn.messageId);

    const newTurns = timelineTurns.filter((turn) => !processedSet.has(turn.messageId));
    const initialRequirement =
      existing?.initialRequirement && !input.forceRebuild
        ? existing.initialRequirement
        : compactText(firstTurn.rawUserPrompt || firstTurn.userPrompt, 600);

    let initialRequirementTitle =
      existing?.initialRequirementTitle &&
      existing.initialRequirementTitle.trim().length > 0 &&
      !input.forceRebuild
        ? existing.initialRequirementTitle
        : "";

    let entries: Array<PivotDevlogEntry> = [...(existing?.entries ?? [])];
    let engineUsed = existing?.engineUsed ?? "heuristic";

    if (newTurns.length > 0 || !initialRequirementTitle) {
      const endpoint = yield* resolveLocalEndpoint();
      let llmSucceededCount = 0;

      if (!initialRequirementTitle) {
        if (endpoint) {
          const llmTitle = yield* Effect.promise(() =>
            summarizeInitialRequirementWithLocalLlm(endpoint, firstTurn),
          );
          if (llmTitle) {
            initialRequirementTitle = llmTitle;
            llmSucceededCount += 1;
          }
        }
        if (!initialRequirementTitle) {
          initialRequirementTitle = deriveInitialRequirementTitle(firstTurn);
        }
      }

      for (const turn of newTurns) {
        let decision: ClusteringDecision | null = null;
        if (endpoint) {
          decision = yield* Effect.promise(() =>
            classifyTurnWithLocalLlm(
              endpoint,
              { title: initialRequirementTitle, requirement: initialRequirement },
              entries,
              turn,
            ),
          );
          if (decision) {
            llmSucceededCount += 1;
          }
        }
        if (!decision) {
          decision = heuristicClusterTurn(entries, turn);
        }
        entries = applyDecisionToEntries(entries, turn, decision);
        processedSet.add(turn.messageId);
      }

      if (llmSucceededCount > 0 && endpoint) {
        engineUsed = `local:${endpoint.preset}`;
      }
    }

    // Refresh live in_progress/completed status, consolidate any duplicate-title cards,
    // and guarantee every entry has sub-requirement summaries.
    const syncedEntries = renumberEntries(
      consolidateDuplicateEntries(entries).map((entry) => {
        const hasActiveThread = entry.threadIds.some((id) => activeThreadIds.has(id));
        const nextStatus: PivotDevlogEntryStatus = hasActiveThread
          ? "in_progress"
          : entry.userEdited
            ? entry.status
            : "completed";
        return {
          ...entry,
          status: nextStatus,
          subRequirements: consolidateDuplicateSubRequirements(
            backfillEntrySubRequirements(entry),
            entry.iterations,
          ),
        };
      }),
    );

    const devlog: PivotProjectDevlog = {
      schemaVersion: DEVLOG_SCHEMA_VERSION,
      projectId: input.projectId,
      projectName,
      workspaceRoot,
      initialRequirement,
      initialRequirementTitle,
      initialThreadId: firstTurn.threadId,
      projectStartedAt: firstTurn.threadCreatedAt || projectMeta?.createdAt || nowIso,
      entries: syncedEntries,
      processedMessageIds: Array.from(processedSet),
      totalThreadCount,
      engineUsed,
      updatedAt: nowIso,
    };

    return yield* persistAndMaterialize(
      devlog,
      workspaceRoot,
      fileChanges,
      conversationPitfalls,
      input.materializeToWorkspace !== false,
      input.locale,
    );
  });

  const syncDevlog: ProjectDevlogServiceShape["syncDevlog"] = Effect.fn(
    "ProjectDevlogService.syncDevlog",
  )((input) => withProjectLock(input.projectId, syncDevlogUnlocked(input)));

  const getDevlog: ProjectDevlogServiceShape["getDevlog"] = Effect.fn(
    "ProjectDevlogService.getDevlog",
  )((projectId, locale) =>
    withProjectLock(projectId, syncDevlogUnlocked({ projectId, locale, forceRebuild: false })),
  );

  const updateEntry: ProjectDevlogServiceShape["updateEntry"] = Effect.fn(
    "ProjectDevlogService.updateEntry",
  )((input) =>
    withProjectLock(
      input.projectId,
      Effect.gen(function* () {
        const current = yield* syncDevlogUnlocked({
          projectId: input.projectId,
          locale: input.locale,
          forceRebuild: false,
        });
        const exists = current.entries.some((entry) => entry.id === input.entryId);
        if (!exists) {
          return yield* new PivotDevlogError({
            message: `Devlog entry not found: ${input.entryId}`,
          });
        }
        const nowIso = DateTime.formatIso(yield* DateTime.now);
        const next: PivotProjectDevlog = {
          ...current,
          entries: current.entries.map((entry) =>
            entry.id === input.entryId
              ? {
                  ...entry,
                  title: input.title ?? entry.title,
                  summary: input.summary ?? entry.summary,
                  status: input.status ?? entry.status,
                  userEdited: true,
                  lastUpdatedAt: nowIso,
                }
              : entry,
          ),
          updatedAt: nowIso,
        };
        return yield* persistAndMaterialize(
          next,
          current.workspaceRoot ?? null,
          current.fileChanges ?? [],
          current.pitfalls?.filter((p) => p.source === "conversation") ?? [],
          true,
          input.locale,
        );
      }),
    ),
  );

  const mergeEntries: ProjectDevlogServiceShape["mergeEntries"] = Effect.fn(
    "ProjectDevlogService.mergeEntries",
  )((input) =>
    withProjectLock(
      input.projectId,
      Effect.gen(function* () {
        if (input.sourceEntryId === input.targetEntryId) {
          return yield* syncDevlogUnlocked({ projectId: input.projectId, locale: input.locale, forceRebuild: false });
        }
        const current = yield* syncDevlogUnlocked({
          projectId: input.projectId,
          locale: input.locale,
          forceRebuild: false,
        });
        const source = current.entries.find((e) => e.id === input.sourceEntryId);
        const target = current.entries.find((e) => e.id === input.targetEntryId);
        if (!source || !target) {
          return yield* new PivotDevlogError({
            message: "Cannot merge: source or target entry not found",
          });
        }

        const nowIso = DateTime.formatIso(yield* DateTime.now);
        const mergedTarget = mergeEntryPair(target, source, false);

        const nextEntries = renumberEntries(
          current.entries
            .filter((e) => e.id !== source.id)
            .map((e) => (e.id === target.id ? mergedTarget : e)),
        );

        const next: PivotProjectDevlog = {
          ...current,
          entries: nextEntries,
          updatedAt: nowIso,
        };
        return yield* persistAndMaterialize(
          next,
          current.workspaceRoot ?? null,
          current.fileChanges ?? [],
          current.pitfalls?.filter((p) => p.source === "conversation") ?? [],
          true,
          input.locale,
        );
      }),
    ),
  );

  const splitIteration: ProjectDevlogServiceShape["splitIteration"] = Effect.fn(
    "ProjectDevlogService.splitIteration",
  )((input) =>
    withProjectLock(
      input.projectId,
      Effect.gen(function* () {
        const current = yield* syncDevlogUnlocked({
          projectId: input.projectId,
          locale: input.locale,
          forceRebuild: false,
        });
        const parent = current.entries.find((e) => e.id === input.entryId);
        if (!parent) {
          return yield* new PivotDevlogError({
            message: `Devlog entry not found: ${input.entryId}`,
          });
        }
        const targetIter = parent.iterations.find((it) => it.id === input.iterationId);
        if (!targetIter || parent.iterations.length <= 1) {
          return yield* new PivotDevlogError({
            message: "Cannot split: entry must have at least 2 iterations",
          });
        }

        const remainingIters = parent.iterations.filter((it) => it.id !== targetIter.id);
        const remainingSubRequirements = backfillEntrySubRequirements(parent)
          .map((sub) => ({
            ...sub,
            iterationIds: sub.iterationIds.filter((id) => id !== targetIter.id),
          }))
          .filter((sub) => sub.iterationIds.length > 0);
        const updatedParent: PivotDevlogEntry = {
          ...parent,
          iterations: remainingIters,
          subRequirements: remainingSubRequirements,
          threadIds: Array.from(new Set(remainingIters.map((it) => it.threadId))),
          firstRequestedAt: remainingIters[0]!.createdAt,
          lastUpdatedAt: remainingIters[remainingIters.length - 1]!.createdAt,
          userEdited: true,
        };

        const splitTitle =
          input.newTitle ?? deriveRequirementTitle(targetIter.userPrompt, targetIter.threadTitle);
        const splitSummary =
          extractFirstSentence(targetIter.userPrompt, 110) || targetIter.changeSummary;
        const newEntry: PivotDevlogEntry = {
          id: `req-split-${targetIter.id}`,
          ordinal: current.entries.length + 1,
          title: splitTitle,
          summary: splitSummary,
          status: "completed",
          changes: targetIter.changeSummary ? [targetIter.changeSummary] : [],
          threadIds: [targetIter.threadId],
          iterations: [targetIter],
          subRequirements: [
            {
              id: `sub-${targetIter.id}`,
              title:
                input.newTitle ??
                deriveSubRequirementTitle(targetIter.userPrompt, targetIter.changeSummary),
              summary: deriveSubRequirementSummary(targetIter.userPrompt, targetIter.changeSummary),
              iterationIds: [targetIter.id],
              createdAt: targetIter.createdAt,
              lastUpdatedAt: targetIter.createdAt,
            },
          ],
          firstRequestedAt: targetIter.createdAt,
          lastUpdatedAt: targetIter.createdAt,
          userEdited: true,
        };

        const nowIso = DateTime.formatIso(yield* DateTime.now);
        const next: PivotProjectDevlog = {
          ...current,
          entries: renumberEntries([
            ...current.entries.map((e) => (e.id === parent.id ? updatedParent : e)),
            newEntry,
          ]),
          updatedAt: nowIso,
        };
        return yield* persistAndMaterialize(
          next,
          current.workspaceRoot ?? null,
          current.fileChanges ?? [],
          current.pitfalls?.filter((p) => p.source === "conversation") ?? [],
          true,
          input.locale,
        );
      }),
    ),
  );

  return ProjectDevlogService.of({
    getDevlog,
    syncDevlog,
    updateEntry,
    mergeEntries,
    splitIteration,
  });
});

export const ProjectDevlogServiceLive = Layer.effect(
  ProjectDevlogService,
  makeProjectDevlogService,
);
