import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";

import * as ServerConfig from "../config.ts";

const DEFAULT_STALE_SCRATCH_MAX_AGE_MS = 24 * 60 * 60 * 1_000;

function sanitizeSessionSegment(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return cleaned.length > 0 ? cleaned.slice(0, 96) : "session";
}

const measureDirectoryBytes = Effect.fnUntraced(function* (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  rootDir: string,
) {
  let total = 0;
  const stack = [rootDir];
  let visited = 0;
  while (stack.length > 0 && visited < 50_000) {
    const current = stack.pop()!;
    const entries = yield* fs.readDirectory(current).pipe(Effect.orElseSucceed(() => []));
    for (const name of entries) {
      visited += 1;
      if (visited > 50_000) break;
      const full = path.join(current, name);
      const stat = yield* fs.lstat(full).pipe(Effect.orElseSucceed(() => null));
      if (!stat || stat.type === "SymbolicLink") continue;
      if (stat.type === "Directory") {
        stack.push(full);
      } else if (stat.type === "File") {
        total += Number(stat.size);
      }
    }
  }
  return total;
});

export class PivotSessionScratch extends Context.Service<
  PivotSessionScratch,
  {
    readonly rootDir: string;
    readonly allocateForSession: (
      providerSessionId: string,
    ) => Effect.Effect<string, never, Scope.Scope>;
    readonly getSessionScratchDir: (providerSessionId: string) => Effect.Effect<string | null>;
    readonly getTotalBytes: Effect.Effect<number>;
    readonly sweepStale: (maxAgeMs?: number) => Effect.Effect<{
      readonly removedDirs: number;
      readonly bytesFreed: number;
    }>;
  }
>()("t3/pivot/PivotSessionScratch") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const rootDir = path.join(config.stateDir, "pivot-scratch");
  const activeDirs = new Map<string, string>();

  const allocateForSession = Effect.fn("PivotSessionScratch.allocateForSession")(function* (
    providerSessionId: string,
  ) {
    const dirName = sanitizeSessionSegment(providerSessionId);
    const scratchPath = path.join(rootDir, dirName);
    yield* fs.makeDirectory(scratchPath, { recursive: true }).pipe(Effect.ignore);
    activeDirs.set(providerSessionId, scratchPath);

    yield* Scope.addFinalizer(
      yield* Scope.Scope,
      Effect.gen(function* () {
        activeDirs.delete(providerSessionId);
        yield* fs.remove(scratchPath, { recursive: true, force: true }).pipe(Effect.ignore);
      }),
    );

    return scratchPath;
  });

  const getSessionScratchDir = Effect.fn("PivotSessionScratch.getSessionScratchDir")(
    (providerSessionId: string) => Effect.sync(() => activeDirs.get(providerSessionId) ?? null),
  );

  const getTotalBytes = Effect.gen(function* () {
    const exists = yield* fs.exists(rootDir).pipe(Effect.orElseSucceed(() => false));
    if (!exists) return 0;
    return yield* measureDirectoryBytes(fs, path, rootDir);
  }).pipe(Effect.withSpan("PivotSessionScratch.getTotalBytes"));

  const sweepStale = Effect.fn("PivotSessionScratch.sweepStale")(function* (
    maxAgeMs = DEFAULT_STALE_SCRATCH_MAX_AGE_MS,
  ) {
    const exists = yield* fs.exists(rootDir).pipe(Effect.orElseSucceed(() => false));
    if (!exists) return { removedDirs: 0, bytesFreed: 0 };

    const nowMs = yield* Clock.currentTimeMillis;
    const activeSet = new Set(activeDirs.values());
    const entries = yield* fs.readDirectory(rootDir).pipe(Effect.orElseSucceed(() => []));
    let removedDirs = 0;
    let bytesFreed = 0;

    for (const name of entries) {
      const target = path.join(rootDir, name);
      if (activeSet.has(target)) continue;
      const stat = yield* fs.lstat(target).pipe(Effect.orElseSucceed(() => null));
      if (!stat || stat.type !== "Directory") continue;
      const mtimeMs = Option.isSome(stat.mtime) ? stat.mtime.value.getTime() : 0;
      if (nowMs - mtimeMs < maxAgeMs) continue;
      const bytes = yield* measureDirectoryBytes(fs, path, target);
      yield* fs.remove(target, { recursive: true, force: true }).pipe(Effect.ignore);
      removedDirs += 1;
      bytesFreed += bytes;
    }

    return { removedDirs, bytesFreed };
  });

  return PivotSessionScratch.of({
    rootDir,
    allocateForSession,
    getSessionScratchDir,
    getTotalBytes,
    sweepStale,
  });
});

export const layer = Layer.effect(PivotSessionScratch, make);
