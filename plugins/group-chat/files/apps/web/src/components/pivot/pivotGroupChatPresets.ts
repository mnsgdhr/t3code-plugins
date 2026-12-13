import type { PivotGroupChatExecutionMode } from "@t3tools/contracts";

export interface PivotGroupChatModelChoice {
  readonly instanceId: string;
  readonly model: string;
}

export interface PivotGroupChatConfigSnapshot {
  readonly members: ReadonlyArray<PivotGroupChatModelChoice>;
  readonly supervisor: PivotGroupChatModelChoice | null;
  readonly mode: PivotGroupChatExecutionMode;
  readonly maxRounds: number;
  readonly stagnantLimit: number;
  readonly includeSourceContext: boolean;
}

export interface PivotGroupChatPreset {
  readonly id: string;
  readonly name: string;
  readonly config: PivotGroupChatConfigSnapshot;
  readonly updatedAt: string;
}

const LAST_CONFIG_KEY = "pivot:group-chat:last-config:v1";
const PRESETS_KEY = "pivot:group-chat:presets:v1";
const MAX_PRESETS = 30;

function defaultStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function parseModelChoice(raw: unknown): PivotGroupChatModelChoice | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const instanceId = typeof rec.instanceId === "string" ? rec.instanceId.trim() : "";
  const model = typeof rec.model === "string" ? rec.model.trim() : "";
  if (!instanceId || !model) return null;
  return { instanceId, model };
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.round(raw)));
}

function parseConfigSnapshot(raw: unknown): PivotGroupChatConfigSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  if (!Array.isArray(rec.members)) return null;
  const members = rec.members
    .map(parseModelChoice)
    .filter((m): m is PivotGroupChatModelChoice => m !== null)
    .slice(0, 6);
  if (members.length < 2) return null;

  const supervisor = parseModelChoice(rec.supervisor);
  const mode: PivotGroupChatExecutionMode = rec.mode === "deep" ? "deep" : "fast";
  const maxRounds = clampInt(rec.maxRounds, 2, 100, 12);
  const stagnantLimit = clampInt(rec.stagnantLimit, 1, 10, 2);
  const includeSourceContext =
    typeof rec.includeSourceContext === "boolean" ? rec.includeSourceContext : true;

  return {
    members,
    supervisor,
    mode,
    maxRounds,
    stagnantLimit,
    includeSourceContext,
  };
}

export function readLastGroupChatConfig(
  storage?: Storage | null,
): PivotGroupChatConfigSnapshot | null {
  const target = storage ?? defaultStorage();
  if (!target) return null;
  try {
    const raw = target.getItem(LAST_CONFIG_KEY);
    if (!raw) return null;
    return parseConfigSnapshot(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeLastGroupChatConfig(
  config: PivotGroupChatConfigSnapshot,
  storage?: Storage | null,
): void {
  const normalized = parseConfigSnapshot(config);
  if (!normalized) return;
  const target = storage ?? defaultStorage();
  if (!target) return;
  try {
    target.setItem(LAST_CONFIG_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

function parsePreset(raw: unknown): PivotGroupChatPreset | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const id = typeof rec.id === "string" ? rec.id.trim() : "";
  const name = typeof rec.name === "string" ? rec.name.trim() : "";
  const config = parseConfigSnapshot(rec.config);
  const updatedAt =
    typeof rec.updatedAt === "string" && rec.updatedAt.trim().length > 0
      ? rec.updatedAt.trim()
      : new Date(0).toISOString();
  if (!id || !name || !config) return null;
  return { id, name, config, updatedAt };
}

export function readGroupChatPresets(
  storage?: Storage | null,
): ReadonlyArray<PivotGroupChatPreset> {
  const target = storage ?? defaultStorage();
  if (!target) return [];
  try {
    const raw = target.getItem(PRESETS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(parsePreset)
      .filter((p): p is PivotGroupChatPreset => p !== null)
      .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch {
    return [];
  }
}

function writeGroupChatPresets(
  presets: ReadonlyArray<PivotGroupChatPreset>,
  storage?: Storage | null,
): void {
  const target = storage ?? defaultStorage();
  if (!target) return;
  try {
    target.setItem(PRESETS_KEY, JSON.stringify(presets.slice(0, MAX_PRESETS)));
  } catch {
    // Ignore storage quota errors.
  }
}

export function saveGroupChatPreset(
  name: string,
  config: PivotGroupChatConfigSnapshot,
  storage?: Storage | null,
): {
  readonly preset: PivotGroupChatPreset;
  readonly presets: ReadonlyArray<PivotGroupChatPreset>;
} | null {
  const trimmedName = name.trim();
  const normalizedConfig = parseConfigSnapshot(config);
  if (!trimmedName || !normalizedConfig) return null;

  const existing = readGroupChatPresets(storage);
  const nameKey = trimmedName.toLowerCase();
  const match = existing.find((p) => p.name.trim().toLowerCase() === nameKey);
  const updatedAt = new Date().toISOString();
  const preset: PivotGroupChatPreset = {
    id: match?.id ?? `preset-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: trimmedName,
    config: normalizedConfig,
    updatedAt,
  };
  const next = [preset, ...existing.filter((p) => p.id !== preset.id)].slice(0, MAX_PRESETS);
  writeGroupChatPresets(next, storage);
  return { preset, presets: next };
}

export function deleteGroupChatPreset(
  id: string,
  storage?: Storage | null,
): ReadonlyArray<PivotGroupChatPreset> {
  const existing = readGroupChatPresets(storage);
  const next = existing.filter((p) => p.id !== id);
  writeGroupChatPresets(next, storage);
  return next;
}
