export interface BigramOptions {
  readonly minTokenLength?: number;
  readonly includeWholeCjkToken?: boolean;
}

/** Extracts word/character-bigram sets for zero-dependency semantic similarity matching. */
export function extractBigrams(text: string, options?: BigramOptions): ReadonlySet<string> {
  const minTokenLength = options?.minTokenLength ?? 2;
  const includeWholeCjkToken = options?.includeWholeCjkToken ?? true;
  const normalized = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\u4e00-\u9fff]+/gu, " ")
    .trim();
  const grams = new Set<string>();
  for (const token of normalized.split(/\s+/)) {
    if (!token) continue;
    if (/^[\u4e00-\u9fff]+$/.test(token)) {
      for (let i = 0; i < token.length - 1; i += 1) {
        grams.add(token.slice(i, i + 2));
      }
      if (includeWholeCjkToken && token.length >= 2) {
        grams.add(token);
      }
    } else if (token.length >= minTokenLength) {
      grams.add(token);
    }
  }
  return grams;
}

/** Extracts overlapping 2-char shingles + alphanumeric/CJK tokens for exemplar lookup. */
export function buildTrigramSet(text: string): ReadonlySet<string> {
  const normalized = text.toLowerCase().replace(/\s+/g, " ").trim();
  const grams = new Set<string>();
  for (let i = 0; i < normalized.length - 1; i++) {
    grams.add(normalized.slice(i, i + 2));
  }
  for (const token of normalized.split(/[^a-z0-9\u4e00-\u9fa5]+/)) {
    if (token.length >= 2) grams.add(token);
  }
  return grams;
}

export function jaccardSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}
