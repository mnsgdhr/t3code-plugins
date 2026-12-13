import type { ServerProvider } from "@t3tools/contracts";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";

const DEFAULT_QUOTA_COOLDOWN_MS = 15 * 60 * 1000;
const MAX_COOLDOWN_ENTRIES = 500;

interface QuotaCooldownEntry {
  readonly resetAtMs: number;
  readonly resetAtIso: string;
}

const quotaCooldowns = new Map<string, QuotaCooldownEntry>();

function exactTargetKey(providerInstanceId: string, model: string): string {
  return `${providerInstanceId}::${model}`;
}

function antigravityFamilyKey(
  providerInstanceId: string,
  driver: string | null | undefined,
  model: string,
): string | null {
  if (driver !== "antigravity") return null;
  const family = model.match(/^(gemini|claude|gpt)-/i)?.[1]?.toLowerCase();
  return family ? `${providerInstanceId}::family:${family}` : null;
}

function setBoundedEntry(key: string, value: QuotaCooldownEntry): void {
  if (quotaCooldowns.has(key)) {
    quotaCooldowns.delete(key);
  }
  quotaCooldowns.set(key, value);
  while (quotaCooldowns.size > MAX_COOLDOWN_ENTRIES) {
    const oldestKey = quotaCooldowns.keys().next().value;
    if (oldestKey === undefined) break;
    quotaCooldowns.delete(oldestKey);
  }
}

function readValidCooldown(key: string, nowMs: number): QuotaCooldownEntry | null {
  const entry = quotaCooldowns.get(key);
  if (!entry) return null;
  if (entry.resetAtMs <= nowMs) {
    quotaCooldowns.delete(key);
    return null;
  }
  return entry;
}

/**
 * Records a temporary runtime quota cooldown after a model hits usage_limit / rate_limit / 429.
 * For Antigravity, also cools down the shared model family (`gemini` / `claude` / `gpt`).
 */
export function recordSmartRouterQuotaExhausted(input: {
  readonly providerInstanceId: string;
  readonly driver?: string | null;
  readonly model: string;
  readonly resetAt?: string | null;
  readonly nowMs?: number;
}): void {
  const now = input.nowMs ?? DateTime.toEpochMillis(DateTime.nowUnsafe());
  const parsedReset = input.resetAt ? Date.parse(input.resetAt) : Number.NaN;
  const resetAtMs =
    Number.isFinite(parsedReset) && parsedReset > now
      ? parsedReset
      : now + DEFAULT_QUOTA_COOLDOWN_MS;
  const resetAtIso = DateTime.formatIso(DateTime.makeUnsafe(resetAtMs));
  const entry: QuotaCooldownEntry = { resetAtMs, resetAtIso };

  setBoundedEntry(exactTargetKey(input.providerInstanceId, input.model), entry);
  const familyKey = antigravityFamilyKey(input.providerInstanceId, input.driver, input.model);
  if (familyKey) {
    setBoundedEntry(familyKey, entry);
  }
}

/**
 * Clears runtime quota cooldown when a model completes a run cleanly.
 */
export function clearSmartRouterQuotaExhausted(
  providerInstanceId: string,
  model: string,
  driver?: string | null,
): void {
  quotaCooldowns.delete(exactTargetKey(providerInstanceId, model));
  const familyKey = antigravityFamilyKey(providerInstanceId, driver, model);
  if (familyKey) {
    quotaCooldowns.delete(familyKey);
  }
}

/**
 * Checks whether a provider + model is currently quota-exhausted either via provider usage windows
 * or runtime cooldown recorded from a recent `usage_limit` failure.
 */
export function getSmartRouterQuotaCooldown(
  provider: ServerProvider | null | undefined,
  model: string | null | undefined,
  nowMs = DateTime.toEpochMillis(DateTime.nowUnsafe()),
): {
  readonly exhausted: boolean;
  readonly resetAt: string | null;
  readonly source: "usage_window" | "runtime_cooldown" | null;
} {
  if (!provider || !model) {
    return { exhausted: false, resetAt: null, source: null };
  }
  const exhaustedWindow = exhaustedUsageWindow(provider, nowMs, model);
  if (exhaustedWindow) {
    return {
      exhausted: true,
      resetAt: exhaustedWindow.resetsAt ?? null,
      source: "usage_window",
    };
  }
  const instanceId = String(provider.instanceId);
  const exact = readValidCooldown(exactTargetKey(instanceId, model), nowMs);
  if (exact) {
    return {
      exhausted: true,
      resetAt: exact.resetAtIso,
      source: "runtime_cooldown",
    };
  }
  const familyKey = antigravityFamilyKey(instanceId, String(provider.driver), model);
  if (familyKey) {
    const familyEntry = readValidCooldown(familyKey, nowMs);
    if (familyEntry) {
      return {
        exhausted: true,
        resetAt: familyEntry.resetAtIso,
        source: "runtime_cooldown",
      };
    }
  }
  return { exhausted: false, resetAt: null, source: null };
}

export function isUsageLimitErrorMessage(message: string | null | undefined): boolean {
  if (!message) return false;
  return /usage.?limit|individual quota|quota reached|quota exceeded|resource_exhausted|rate.?limit|too many requests|credits exhausted|额度用尽|配额已用完|\b429\b/i.test(
    message,
  );
}

/**
 * Detects short assistant/CLI replies that are actually provider quota notices rather than real discussion content.
 */
export function detectSoftQuotaReply(text: string | null | undefined): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > 600) return false;
  if (/resets in \d+/i.test(trimmed) && /quota|limit|upgrade/i.test(trimmed)) {
    return true;
  }
  return /^(?:⚠\s*)?(?:individual quota reached|quota reached|quota exceeded|usage limit reached|rate limit exceeded|resource_exhausted|credits exhausted|当前模型额度已用尽|配额已用完)/i.test(
    trimmed,
  );
}

/**
 * Parses a quota reset timestamp from provider error messages or notices such as
 * `"Resets in 1h7m48s"` or ISO-8601 strings.
 */
export function parseQuotaResetAtIso(
  text: string | null | undefined,
  nowMs = DateTime.toEpochMillis(DateTime.nowUnsafe()),
): string | null {
  if (!text) return null;
  const isoMatch = text.match(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\b/);
  if (isoMatch?.[0]) {
    const parsed = Date.parse(isoMatch[0]);
    if (Number.isFinite(parsed) && parsed > nowMs) {
      return DateTime.formatIso(DateTime.makeUnsafe(parsed));
    }
  }
  const durMatch = text.match(
    /(?:resets?\s+in|try\s+again\s+in|wait\s+)\s*(?:(\d+)\s*d(?:ays?)?)?\s*(?:(\d+)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:ute)?s?)?)?\s*(?:(\d+)\s*s(?:ec(?:ond)?s?)?)?/i,
  );
  if (durMatch && (durMatch[1] || durMatch[2] || durMatch[3] || durMatch[4])) {
    const days = Number(durMatch[1] ?? 0);
    const hours = Number(durMatch[2] ?? 0);
    const mins = Number(durMatch[3] ?? 0);
    const secs = Number(durMatch[4] ?? 0);
    const deltaMs = (((days * 24 + hours) * 60 + mins) * 60 + secs) * 1000;
    if (Number.isFinite(deltaMs) && deltaMs > 0) {
      return DateTime.formatIso(DateTime.makeUnsafe(nowMs + deltaMs));
    }
  }
  return null;
}

export function resetSmartRouterQuotaTrackerForTests(): void {
  quotaCooldowns.clear();
}
