import { type PivotArtifactSessionRef, type PivotExternalAgentKind } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as PivotArtifactLedgerStore from "./PivotArtifactLedgerStore.ts";
import type { PivotExternalSessionIndexRow } from "./PivotArtifactLedgerStore.ts";

const MAX_READ_BYTES_PER_SESSION = 512 * 1024;
const MAX_SESSIONS_PER_AGENT = 250;
const PATH_TOKEN_PATTERN =
  /(?:\/(?:Users|home|var|tmp|opt|srv|mnt|Volumes)\/[^\s"'`<>|;,\])}]+|[A-Za-z]:\\[^\s"'`<>|;,\])}]+)/g;
const RELATIVE_PATH_PATTERN =
  /(?:^|[\s"'`(])([A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+\.[A-Za-z0-9]{1,10})(?=$|[\s"'`),:;])/g;

function normalizePathKey(target: string, isWindows: boolean): string {
  const normalized = target.replace(/[\\/]+$/, "");
  return isWindows ? normalized.toLowerCase() : normalized;
}

function clampText(value: string, maxLength: number): string {
  const collapsed = value.replace(/\s+/g, " ").trim();
  return collapsed.length <= maxLength ? collapsed : `${collapsed.slice(0, maxLength - 1)}…`;
}

function cleanExtractedPath(raw: string): string {
  return raw.replace(/[),.:;'"`]+$/g, "").trim();
}

function collectCandidatePathsFromText(
  text: string,
  cwd: string | null,
  pathApi: Path.Path,
  out: Set<string>,
): void {
  if (!text) return;
  for (const match of text.matchAll(PATH_TOKEN_PATTERN)) {
    const cleaned = cleanExtractedPath(match[0]);
    if (cleaned.length > 3 && cleaned.length < 512) {
      out.add(pathApi.resolve(cleaned));
    }
  }
  if (cwd) {
    for (const match of text.matchAll(RELATIVE_PATH_PATTERN)) {
      const rel = match[1];
      if (!rel || rel.startsWith("http") || rel.includes("://")) continue;
      out.add(pathApi.resolve(cwd, rel));
    }
  }
}

function extractPathsFromObject(
  value: unknown,
  cwd: string | null,
  pathApi: Path.Path,
  out: Set<string>,
  depth = 0,
): void {
  if (depth > 5 || value === null || value === undefined || out.size > 400) return;
  if (typeof value === "string") {
    collectCandidatePathsFromText(value, cwd, pathApi, out);
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < Math.min(value.length, 40); i++) {
      extractPathsFromObject(value[i], cwd, pathApi, out, depth + 1);
    }
    return;
  }
  if (typeof value === "object") {
    const rec = value as Record<string, unknown>;
    for (const key of [
      "path",
      "filePath",
      "file_path",
      "targetPath",
      "TargetFile",
      "Path",
      "cwd",
      "cmd",
      "command",
      "CommandLine",
      "input",
      "arguments",
    ]) {
      const field = rec[key];
      if (typeof field === "string") {
        const trimmed = cleanExtractedPath(field);
        if (
          (key === "path" ||
            key === "filePath" ||
            key === "file_path" ||
            key === "targetPath" ||
            key === "TargetFile" ||
            key === "Path") &&
          trimmed.length > 1 &&
          !trimmed.includes("\n")
        ) {
          out.add(
            pathApi.isAbsolute(trimmed)
              ? pathApi.resolve(trimmed)
              : cwd
                ? pathApi.resolve(cwd, trimmed)
                : trimmed,
          );
        } else {
          collectCandidatePathsFromText(field, cwd, pathApi, out);
        }
      } else if (field && typeof field === "object") {
        extractPathsFromObject(field, cwd, pathApi, out, depth + 1);
      }
    }
  }
}

function isCodexBoilerplatePrompt(text: string): boolean {
  const trimmed = text.trim();
  return (
    trimmed.startsWith("# AGENTS.md instructions") ||
    trimmed.startsWith("<environment_context>") ||
    trimmed.startsWith("<INSTRUCTIONS>") ||
    trimmed.startsWith("<permissions instructions>") ||
    trimmed.startsWith("<collaboration_mode>") ||
    trimmed.startsWith("<in-app-browser-context") ||
    trimmed.startsWith("<system-reminder>") ||
    trimmed.startsWith("<attached_files>") ||
    trimmed.startsWith("<user_info>")
  );
}

function extractCodexUserText(content: unknown): string | null {
  if (typeof content === "string") {
    return !isCodexBoilerplatePrompt(content) && content.trim().length > 0 ? content : null;
  }
  if (Array.isArray(content)) {
    for (const item of content) {
      if (
        item &&
        typeof item === "object" &&
        typeof (item as { text?: unknown }).text === "string"
      ) {
        const text = (item as { text: string }).text;
        if (!isCodexBoilerplatePrompt(text) && text.trim().length > 0) {
          return text;
        }
      }
    }
  }
  return null;
}

function parseCodexRolloutContent(
  rawText: string,
  sourceFile: string,
  pathApi: Path.Path,
): {
  readonly sessionId: string;
  readonly cwd: string | null;
  readonly title: string;
  readonly summary: string;
  readonly status: "active" | "completed" | "abandoned" | "unknown";
  readonly touchedPaths: ReadonlyArray<string>;
  readonly sessionTimestamp: string | null;
} {
  let sessionId = pathApi.basename(sourceFile, ".jsonl");
  let cwd: string | null = null;
  let firstUserText = "";
  let lastUserText = "";
  let hasAssistantReply = false;
  let sessionTimestamp: string | null = null;
  const touched = new Set<string>();

  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (typeof parsed.timestamp === "string" && parsed.timestamp.length > 0) {
      sessionTimestamp = parsed.timestamp;
    }
    const payload =
      parsed.payload && typeof parsed.payload === "object"
        ? (parsed.payload as Record<string, unknown>)
        : parsed;

    if (parsed.type === "session_meta" || typeof payload.cwd === "string") {
      if (typeof payload.id === "string" && payload.id.length > 0) sessionId = payload.id;
      if (typeof payload.cwd === "string" && payload.cwd.length > 0) cwd = payload.cwd;
    }

    const role = typeof payload.role === "string" ? payload.role : null;
    if (role === "user") {
      const candidate = extractCodexUserText(payload.content);
      if (candidate) {
        if (!firstUserText) firstUserText = candidate;
        lastUserText = candidate;
      }
    }
    if (role === "assistant") {
      hasAssistantReply = true;
    }

    extractPathsFromObject(payload, cwd, pathApi, touched);
  }

  const title = clampText(firstUserText || sessionId, 96);
  const summary = clampText(lastUserText || firstUserText || "", 220);
  return {
    sessionId,
    cwd,
    title,
    summary,
    status: hasAssistantReply ? "completed" : "unknown",
    touchedPaths: [...touched].slice(0, 300),
    sessionTimestamp,
  };
}

function parsePiSessionContent(
  rawText: string,
  sourceFile: string,
  pathApi: Path.Path,
): {
  readonly sessionId: string;
  readonly cwd: string | null;
  readonly title: string;
  readonly summary: string;
  readonly status: "active" | "completed" | "abandoned" | "unknown";
  readonly touchedPaths: ReadonlyArray<string>;
  readonly sessionTimestamp: string | null;
} {
  let sessionId = pathApi.basename(sourceFile, ".jsonl");
  let cwd: string | null = null;
  let firstUserText = "";
  let lastUserText = "";
  let hasAssistantReply = false;
  let sessionTimestamp: string | null = null;
  const touched = new Set<string>();

  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (typeof parsed.timestamp === "string" && parsed.timestamp.length > 0) {
      sessionTimestamp = parsed.timestamp;
    }
    if (parsed.type === "session") {
      if (typeof parsed.id === "string" && parsed.id.length > 0) sessionId = parsed.id;
      if (typeof parsed.cwd === "string" && parsed.cwd.length > 0) cwd = parsed.cwd;
    }
    const message =
      parsed.message && typeof parsed.message === "object"
        ? (parsed.message as Record<string, unknown>)
        : parsed;
    const role = typeof message.role === "string" ? message.role : null;
    if (role === "user") {
      const candidate = extractCodexUserText(message.content);
      if (candidate) {
        if (!firstUserText) firstUserText = candidate;
        lastUserText = candidate;
      }
    }
    if (role === "assistant") {
      hasAssistantReply = true;
    }
    extractPathsFromObject(message, cwd, pathApi, touched);
  }

  return {
    sessionId,
    cwd,
    title: clampText(firstUserText || sessionId, 96),
    summary: clampText(lastUserText || firstUserText || "", 220),
    status: hasAssistantReply ? "completed" : "unknown",
    touchedPaths: [...touched].slice(0, 300),
    sessionTimestamp,
  };
}

function parseAntigravityTranscriptContent(
  rawText: string,
  conversationId: string,
  pathApi: Path.Path,
): {
  readonly sessionId: string;
  readonly cwd: string | null;
  readonly title: string;
  readonly summary: string;
  readonly status: "active" | "completed" | "abandoned" | "unknown";
  readonly touchedPaths: ReadonlyArray<string>;
  readonly sessionTimestamp: string | null;
} {
  let cwd: string | null = null;
  let firstUserText = "";
  let lastUserText = "";
  let hasAssistantReply = false;
  let sessionTimestamp: string | null = null;
  const touched = new Set<string>();

  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (typeof parsed.timestamp === "string" && parsed.timestamp.length > 0) {
      sessionTimestamp = parsed.timestamp;
    }
    if (!cwd && typeof parsed.cwd === "string") {
      cwd = parsed.cwd;
    }
    const role = typeof parsed.role === "string" ? parsed.role : null;
    if (
      role === "user" &&
      typeof parsed.text === "string" &&
      !isCodexBoilerplatePrompt(parsed.text)
    ) {
      if (!firstUserText) firstUserText = parsed.text;
      lastUserText = parsed.text;
    }
    if (role === "assistant" && typeof parsed.text === "string") {
      hasAssistantReply = true;
    }
    extractPathsFromObject(parsed, cwd, pathApi, touched);
  }

  return {
    sessionId: conversationId,
    cwd,
    title: clampText(firstUserText || `Antigravity ${conversationId.slice(0, 8)}`, 96),
    summary: clampText(lastUserText || firstUserText || "", 220),
    status: hasAssistantReply ? "completed" : "unknown",
    touchedPaths: [...touched].slice(0, 300),
    sessionTimestamp,
  };
}

export class PivotExternalSessionScanner extends Context.Service<
  PivotExternalSessionScanner,
  {
    readonly syncIndex: (input?: {
      readonly agents?: ReadonlyArray<PivotExternalAgentKind> | undefined;
      readonly homeDirOverride?: string | undefined;
    }) => Effect.Effect<{
      readonly indexedCount: number;
      readonly updatedCount: number;
      readonly sessions: ReadonlyArray<PivotExternalSessionIndexRow>;
    }>;
    readonly findSessionRefForPath: (
      filePath: string,
      sessions: ReadonlyArray<PivotExternalSessionIndexRow>,
      fileMtimeMs?: number,
    ) => PivotArtifactSessionRef | null;
  }
>()("t3/pivot/PivotExternalSessionScanner") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const store = yield* PivotArtifactLedgerStore.PivotArtifactLedgerStore;
  const isWindows = yield* HostProcess.isWindows;
  const defaultHome = yield* HostProcess.HomeDirectory;

  const readPrefix = Effect.fnUntraced(function* (filePath: string) {
    const content = yield* fs.readFileString(filePath).pipe(Effect.orElseSucceed(() => ""));
    return content.length > MAX_READ_BYTES_PER_SESSION
      ? `${content.slice(0, MAX_READ_BYTES_PER_SESSION / 2)}\n${content.slice(-MAX_READ_BYTES_PER_SESSION / 2)}`
      : content;
  });

  const collectJsonlFiles = Effect.fnUntraced(function* (
    rootDir: string,
    maxFiles: number,
    filterName: (name: string) => boolean,
  ) {
    const exists = yield* fs.exists(rootDir).pipe(Effect.orElseSucceed(() => false));
    if (!exists)
      return [] as Array<{
        readonly filePath: string;
        readonly mtimeMs: number;
        readonly size: number;
      }>;
    const found: Array<{
      readonly filePath: string;
      readonly mtimeMs: number;
      readonly size: number;
    }> = [];
    const stack = [rootDir];
    let visited = 0;
    while (stack.length > 0 && visited < 15_000) {
      const dir = stack.pop()!;
      const entries = yield* fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => []));
      for (const name of entries) {
        visited += 1;
        if (visited > 15_000) break;
        const full = path.join(dir, name);
        const stat = yield* fs.lstat(full).pipe(Effect.orElseSucceed(() => null));
        if (!stat || stat.type === "SymbolicLink") continue;
        if (stat.type === "Directory") {
          stack.push(full);
        } else if (stat.type === "File" && filterName(name)) {
          found.push({
            filePath: full,
            mtimeMs: Option.isSome(stat.mtime) ? stat.mtime.value.getTime() : 0,
            size: Number(stat.size),
          });
        }
      }
    }
    found.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return found.slice(0, maxFiles);
  });

  const syncIndex = Effect.fn("PivotExternalSessionScanner.syncIndex")(function* (input?: {
    readonly agents?: ReadonlyArray<PivotExternalAgentKind> | undefined;
    readonly homeDirOverride?: string | undefined;
  }) {
    const enabledAgents = new Set<PivotExternalAgentKind>(
      input?.agents ?? ["codex", "antigravity", "pi"],
    );
    const home = input?.homeDirOverride ?? defaultHome;
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const existingRows = yield* store.listExternalSessions.pipe(Effect.orElseSucceed(() => []));
    const existingByKey = new Map(existingRows.map((row) => [row.sessionKey, row]));
    let updatedCount = 0;

    const needsSummaryRefresh = (cached: PivotExternalSessionIndexRow | undefined): boolean => {
      if (!cached) return true;
      return (
        isCodexBoilerplatePrompt(cached.title) ||
        cached.summary.includes("|---|") ||
        cached.summary.startsWith("## ")
      );
    };

    if (enabledAgents.has("codex")) {
      const codexDirs = [
        path.join(home, ".codex", "sessions"),
        path.join(home, ".codex", "archived_sessions"),
      ];
      for (const dir of codexDirs) {
        const files = yield* collectJsonlFiles(
          dir,
          MAX_SESSIONS_PER_AGENT,
          (name) => name.startsWith("rollout-") && name.endsWith(".jsonl"),
        );
        for (const file of files) {
          const sessionKey = `codex:${file.filePath}`;
          const cached = existingByKey.get(sessionKey);
          if (
            cached &&
            !needsSummaryRefresh(cached) &&
            cached.sourceMtimeMs === Math.trunc(file.mtimeMs) &&
            cached.sourceSize === file.size
          ) {
            continue;
          }
          const raw = yield* readPrefix(file.filePath);
          const parsed = parseCodexRolloutContent(raw, file.filePath, path);
          const row: PivotExternalSessionIndexRow = {
            sessionKey,
            agent: "codex",
            sessionId: parsed.sessionId,
            sourceFile: file.filePath,
            sourceMtimeMs: Math.trunc(file.mtimeMs),
            sourceSize: file.size,
            cwd: parsed.cwd,
            title: parsed.title,
            summary: parsed.summary,
            status: parsed.status,
            touchedPaths: parsed.touchedPaths,
            sessionTimestamp: parsed.sessionTimestamp,
            indexedAt: nowIso,
          };
          yield* store.upsertExternalSession(row).pipe(Effect.ignore);
          existingByKey.set(sessionKey, row);
          updatedCount += 1;
        }
      }
    }

    if (enabledAgents.has("pi")) {
      const piDir = path.join(home, ".pi", "agent", "sessions");
      const files = yield* collectJsonlFiles(piDir, MAX_SESSIONS_PER_AGENT, (name) =>
        name.endsWith(".jsonl"),
      );
      for (const file of files) {
        const sessionKey = `pi:${file.filePath}`;
        const cached = existingByKey.get(sessionKey);
        if (
          cached &&
          cached.sourceMtimeMs === Math.trunc(file.mtimeMs) &&
          cached.sourceSize === file.size
        ) {
          continue;
        }
        const raw = yield* readPrefix(file.filePath);
        const parsed = parsePiSessionContent(raw, file.filePath, path);
        const row: PivotExternalSessionIndexRow = {
          sessionKey,
          agent: "pi",
          sessionId: parsed.sessionId,
          sourceFile: file.filePath,
          sourceMtimeMs: Math.trunc(file.mtimeMs),
          sourceSize: file.size,
          cwd: parsed.cwd,
          title: parsed.title,
          summary: parsed.summary,
          status: parsed.status,
          touchedPaths: parsed.touchedPaths,
          sessionTimestamp: parsed.sessionTimestamp,
          indexedAt: nowIso,
        };
        yield* store.upsertExternalSession(row).pipe(Effect.ignore);
        existingByKey.set(sessionKey, row);
        updatedCount += 1;
      }
    }

    if (enabledAgents.has("antigravity")) {
      const brainDir = path.join(home, ".gemini", "antigravity", "brain");
      const exists = yield* fs.exists(brainDir).pipe(Effect.orElseSucceed(() => false));
      if (exists) {
        const convIds = yield* fs.readDirectory(brainDir).pipe(Effect.orElseSucceed(() => []));
        let inspected = 0;
        for (const convId of convIds) {
          if (inspected >= MAX_SESSIONS_PER_AGENT) break;
          const transcriptFile = path.join(
            brainDir,
            convId,
            ".system_generated",
            "logs",
            "transcript.jsonl",
          );
          const stat = yield* fs.lstat(transcriptFile).pipe(Effect.orElseSucceed(() => null));
          if (!stat || stat.type !== "File") continue;
          inspected += 1;
          const mtimeMs = Option.isSome(stat.mtime) ? stat.mtime.value.getTime() : 0;
          const size = Number(stat.size);
          const sessionKey = `antigravity:${convId}`;
          const cached = existingByKey.get(sessionKey);
          if (
            cached &&
            cached.sourceMtimeMs === Math.trunc(mtimeMs) &&
            cached.sourceSize === size
          ) {
            continue;
          }
          const raw = yield* readPrefix(transcriptFile);
          const parsed = parseAntigravityTranscriptContent(raw, convId, path);
          const row: PivotExternalSessionIndexRow = {
            sessionKey,
            agent: "antigravity",
            sessionId: parsed.sessionId,
            sourceFile: transcriptFile,
            sourceMtimeMs: Math.trunc(mtimeMs),
            sourceSize: size,
            cwd: parsed.cwd,
            title: parsed.title,
            summary: parsed.summary,
            status: parsed.status,
            touchedPaths: parsed.touchedPaths,
            sessionTimestamp: parsed.sessionTimestamp,
            indexedAt: nowIso,
          };
          yield* store.upsertExternalSession(row).pipe(Effect.ignore);
          existingByKey.set(sessionKey, row);
          updatedCount += 1;
        }
      }
    }

    const sessions = [...existingByKey.values()];
    return { indexedCount: sessions.length, updatedCount, sessions };
  });

  const genericCwdKeys = new Set<string>([
    normalizePathKey(path.resolve(path.sep), isWindows),
    normalizePathKey(path.resolve(defaultHome), isWindows),
    normalizePathKey(path.resolve(defaultHome, "Desktop"), isWindows),
    normalizePathKey(path.resolve(defaultHome, "Documents"), isWindows),
    normalizePathKey(path.resolve(defaultHome, "Downloads"), isWindows),
    normalizePathKey(path.resolve("/tmp"), isWindows),
  ]);

  const findSessionRefForPath = (
    filePath: string,
    sessions: ReadonlyArray<PivotExternalSessionIndexRow>,
    fileMtimeMs?: number,
  ): PivotArtifactSessionRef | null => {
    const targetKey = normalizePathKey(path.resolve(filePath), isWindows);
    const SEVEN_DAYS_MS = 7 * 86_400_000;
    let exactMatch: PivotExternalSessionIndexRow | null = null;
    let exactMatchTs = -1;
    let cwdFallback: PivotExternalSessionIndexRow | null = null;
    let cwdFallbackScore = Number.POSITIVE_INFINITY;

    for (const session of sessions) {
      const sessMs = session.sessionTimestamp ? Date.parse(session.sessionTimestamp) : Number.NaN;
      const validSessMs = Number.isFinite(sessMs) ? sessMs : session.sourceMtimeMs;

      for (const touched of session.touchedPaths) {
        if (normalizePathKey(touched, isWindows) === targetKey) {
          if (validSessMs >= exactMatchTs) {
            exactMatch = session;
            exactMatchTs = validSessMs;
          }
          break;
        }
      }

      if (session.cwd) {
        const cwdKey = normalizePathKey(path.resolve(session.cwd), isWindows);
        if (
          !genericCwdKeys.has(cwdKey) &&
          (targetKey.startsWith(`${cwdKey}${path.sep}`) || targetKey === cwdKey)
        ) {
          if (fileMtimeMs && fileMtimeMs > 0 && validSessMs > 0) {
            const delta = Math.abs(validSessMs - fileMtimeMs);
            if (delta <= SEVEN_DAYS_MS && delta < cwdFallbackScore) {
              cwdFallback = session;
              cwdFallbackScore = delta;
            }
          } else if (!cwdFallback) {
            cwdFallback = session;
          }
        }
      }
    }

    const chosen = exactMatch ?? cwdFallback;
    if (chosen) {
      return {
        agent: chosen.agent,
        sessionId: chosen.sessionId,
        title: chosen.title,
        summary: chosen.summary,
        status: chosen.status,
        timestamp: chosen.sessionTimestamp,
      };
    }

    return null;
  };

  return PivotExternalSessionScanner.of({
    syncIndex,
    findSessionRefForPath,
  });
});

export const layer = Layer.effect(PivotExternalSessionScanner, make);
