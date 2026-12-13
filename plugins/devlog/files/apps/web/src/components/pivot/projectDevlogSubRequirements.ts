import type {
  PivotDevlogEntry,
  PivotDevlogIteration,
  PivotDevlogSubRequirement,
} from "@t3tools/contracts";

export interface ResolvedDevlogSubRequirement {
  readonly id: string;
  readonly ordinal: number;
  readonly title: string;
  readonly summary: string;
  readonly iterations: ReadonlyArray<PivotDevlogIteration>;
  readonly createdAt: string;
  readonly lastUpdatedAt: string;
}

function stripContextArtifacts(raw: string): string {
  return raw
    .replace(/!\[[^\]]*\]\(t3-context:\/\/[^)]+\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function compactText(raw: string, maxLen: number): string {
  const cleaned = stripContextArtifacts(raw);
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1)}…`;
}

function fallbackTitleFromIteration(iter: PivotDevlogIteration): string {
  const changeClause =
    stripContextArtifacts(iter.changeSummary)
      .split(/[。！？!?，,\n；;]/)[0]
      ?.trim() ?? "";
  if (changeClause.length >= 4 && !changeClause.startsWith("正在推进：")) {
    return compactText(changeClause, 22);
  }
  const cleaned = stripContextArtifacts(iter.userPrompt)
    .replace(
      /^(?:呃+|嗯+|哦+|那个|这个|就是|然后|另外|还有|现在|我看|我想|我希望|我要|请帮我|帮我|给我|麻烦|请|把)\s*[，,、。]?\s*/g,
      "",
    )
    .trim();
  const clause = cleaned.split(/[。！？!?，,\n；;]/)[0]?.trim() ?? "";
  if (clause.length >= 4) {
    return compactText(clause, 22);
  }
  return compactText(changeClause || cleaned || "需求调整", 22);
}

function fallbackSummaryFromIteration(iter: PivotDevlogIteration): string {
  const change = compactText(iter.changeSummary, 72);
  if (change.length >= 6) return change;
  return compactText(iter.userPrompt, 72);
}

function buildResolvedSub(
  sub: PivotDevlogSubRequirement,
  ordinal: number,
  iterationsById: ReadonlyMap<string, PivotDevlogIteration>,
): ResolvedDevlogSubRequirement {
  const iterations: Array<PivotDevlogIteration> = [];
  for (const iterId of sub.iterationIds) {
    const found = iterationsById.get(iterId);
    if (found) iterations.push(found);
  }
  return {
    id: sub.id,
    ordinal,
    title: sub.title,
    summary: sub.summary,
    iterations,
    createdAt: sub.createdAt,
    lastUpdatedAt: sub.lastUpdatedAt,
  };
}

function normalizeForSubDedup(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .trim();
}

function charBigrams(text: string): ReadonlySet<string> {
  const grams = new Set<string>();
  const norm = normalizeForSubDedup(text);
  for (let i = 0; i < norm.length - 1; i += 1) {
    grams.add(norm.slice(i, i + 2));
  }
  return grams;
}

function bigramOverlap(a: string, b: string): number {
  const gramsA = charBigrams(a);
  const gramsB = charBigrams(b);
  if (gramsA.size === 0 || gramsB.size === 0) return 0;
  let shared = 0;
  for (const g of gramsA) {
    if (gramsB.has(g)) shared += 1;
  }
  const union = gramsA.size + gramsB.size - shared;
  return union === 0 ? 0 : shared / union;
}

function extractDistinguishingTokens(text: string): string {
  return (text.toLowerCase().match(/[0-9]+|[a-z][a-z0-9_-]{1,}/g) ?? []).join("|");
}

function areResolvedSubsDuplicate(
  a: ResolvedDevlogSubRequirement,
  b: ResolvedDevlogSubRequirement,
): boolean {
  const normA = normalizeForSubDedup(a.title);
  const normB = normalizeForSubDedup(b.title);
  if (normA.length >= 2 && normA === normB) return true;
  if (extractDistinguishingTokens(a.title) !== extractDistinguishingTokens(b.title)) {
    return false;
  }
  if (
    normA.length >= 5 &&
    normA.length === normB.length &&
    Array.from(normA).sort().join("") === Array.from(normB).sort().join("")
  ) {
    return true;
  }
  if (normA.length >= 4 && normB.length >= 4) {
    const [shorter, longer] = normA.length <= normB.length ? [normA, normB] : [normB, normA];
    if (shorter.length >= 6 && longer.includes(shorter) && shorter.length / longer.length >= 0.8) {
      return true;
    }
    const normSumA = normalizeForSubDedup(a.summary);
    const normSumB = normalizeForSubDedup(b.summary);
    if (
      normSumA.length >= 8 &&
      normSumA === normSumB &&
      (longer.includes(shorter) || bigramOverlap(a.title, b.title) >= 0.45)
    ) {
      return true;
    }
  }
  return false;
}

function mergeResolvedSummary(targetSummary: string, sourceSummary: string): string {
  const cleanTarget = targetSummary.trim();
  const cleanSource = sourceSummary.trim();
  if (!cleanSource) return cleanTarget;
  if (!cleanTarget) return cleanSource;
  const normTarget = normalizeForSubDedup(cleanTarget);
  const normSource = normalizeForSubDedup(cleanSource);
  if (!normSource || normTarget.includes(normSource)) return cleanTarget;
  if (normSource.includes(normTarget)) return cleanSource;
  const clauses = cleanTarget.split("；").filter((part) => part.trim().length > 0);
  if (
    bigramOverlap(cleanTarget, cleanSource) < 0.65 &&
    clauses.length < 2 &&
    cleanTarget.length + cleanSource.length + 1 <= 96
  ) {
    return `${cleanTarget}；${cleanSource}`;
  }
  return cleanTarget.length >= cleanSource.length ? cleanTarget : cleanSource;
}

function consolidateResolvedSubRequirements(
  items: ReadonlyArray<ResolvedDevlogSubRequirement>,
): ReadonlyArray<ResolvedDevlogSubRequirement> {
  const merged: Array<ResolvedDevlogSubRequirement> = [];

  for (const item of items) {
    const dupIdx = merged.findIndex(
      (existing) => existing.id === item.id || areResolvedSubsDuplicate(existing, item),
    );
    if (dupIdx === -1) {
      merged.push(item);
      continue;
    }
    const existing = merged[dupIdx]!;
    const seenIterIds = new Set<string>();
    const combinedIterations = [...existing.iterations, ...item.iterations]
      .filter((iter) => {
        if (seenIterIds.has(iter.id)) return false;
        seenIterIds.add(iter.id);
        return true;
      })
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    merged[dupIdx] = {
      ...existing,
      title: existing.title.trim() ? existing.title : item.title,
      summary: mergeResolvedSummary(existing.summary, item.summary),
      iterations: combinedIterations,
      createdAt: item.createdAt < existing.createdAt ? item.createdAt : existing.createdAt,
      lastUpdatedAt:
        item.lastUpdatedAt > existing.lastUpdatedAt ? item.lastUpdatedAt : existing.lastUpdatedAt,
    };
  }

  return merged.map((sub, idx) => ({ ...sub, ordinal: idx + 1 }));
}

/**
 * Resolves an entry's structured sub-requirement summaries together with their linked
 * conversation iterations. Falls back cleanly for legacy entries that predate `subRequirements`.
 */
export function resolveEntrySubRequirements(
  entry: PivotDevlogEntry,
): ReadonlyArray<ResolvedDevlogSubRequirement> {
  const iterationsById = new Map<string, PivotDevlogIteration>(
    entry.iterations.map((iter) => [iter.id, iter]),
  );

  const rawSubs = entry.subRequirements;
  if (rawSubs && rawSubs.length > 0) {
    const coveredIterationIds = new Set<string>();
    const resolved: Array<ResolvedDevlogSubRequirement> = rawSubs.map((sub, idx) => {
      for (const iterId of sub.iterationIds) {
        coveredIterationIds.add(iterId);
      }
      return buildResolvedSub(sub, idx + 1, iterationsById);
    });

    // Ensure no iteration is ever hidden if a legacy manual edit left it ungrouped.
    for (const iter of entry.iterations) {
      if (coveredIterationIds.has(iter.id)) continue;
      resolved.push({
        id: `sub-orphan-${iter.id}`,
        ordinal: resolved.length + 1,
        title: fallbackTitleFromIteration(iter),
        summary: fallbackSummaryFromIteration(iter),
        iterations: [iter],
        createdAt: iter.createdAt,
        lastUpdatedAt: iter.createdAt,
      });
    }
    return consolidateResolvedSubRequirements(resolved);
  }

  return consolidateResolvedSubRequirements(
    entry.iterations.map((iter, idx) => ({
      id: `sub-${iter.id}`,
      ordinal: idx + 1,
      title: fallbackTitleFromIteration(iter),
      summary: fallbackSummaryFromIteration(iter),
      iterations: [iter],
      createdAt: iter.createdAt,
      lastUpdatedAt: iter.createdAt,
    })),
  );
}
