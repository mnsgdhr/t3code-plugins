import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";

const MAX_RETAINED_SCREENSHOTS = 100;
const MAX_SCREENSHOT_AGE_MS = 24 * 60 * 60 * 1_000;

export const measureScreenshotsDir = Effect.fn("PivotScreenshots.measure")(function* (input: {
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly screenshotsDir: string;
}) {
  const { fs, path, screenshotsDir } = input;
  const entries = yield* fs
    .readDirectory(screenshotsDir)
    .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
  let totalBytes = 0;
  let fileCount = 0;
  for (const name of entries) {
    if (!name.endsWith(".png")) continue;
    const stat = yield* fs
      .stat(path.join(screenshotsDir, name))
      .pipe(Effect.orElseSucceed(() => null));
    if (!stat || stat.type !== "File") continue;
    fileCount += 1;
    totalBytes += Number(stat.size);
  }
  return { fileCount, totalBytes };
});

/** Prunes old PNG screenshots in `screenshotsDir` to prevent unbounded disk growth. */
export const pruneOldScreenshots = Effect.fn("PivotScreenshots.prune")(function* (input: {
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly screenshotsDir: string;
  readonly maxAgeMs?: number | undefined;
  readonly maxRetained?: number | undefined;
}) {
  const { fs, path, screenshotsDir } = input;
  const maxAgeMs = input.maxAgeMs ?? MAX_SCREENSHOT_AGE_MS;
  const maxRetained = input.maxRetained ?? MAX_RETAINED_SCREENSHOTS;
  const entries = yield* fs
    .readDirectory(screenshotsDir)
    .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
  const pngs = entries.filter((name) => name.endsWith(".png"));
  if (pngs.length === 0) return { removedCount: 0, bytesFreed: 0 };

  const nowMs = yield* Clock.currentTimeMillis;
  const stats: Array<{
    readonly filePath: string;
    readonly mtimeMs: number;
    readonly sizeBytes: number;
  }> = [];
  let removedCount = 0;
  let bytesFreed = 0;
  for (const name of pngs) {
    const filePath = path.join(screenshotsDir, name);
    const stat = yield* fs.stat(filePath).pipe(Effect.orElseSucceed(() => null));
    if (!stat || stat.type !== "File") continue;
    const mtimeMs = Option.isSome(stat.mtime) ? stat.mtime.value.getTime() : nowMs;
    const sizeBytes = Number(stat.size);
    if (nowMs - mtimeMs > maxAgeMs) {
      yield* fs.remove(filePath, { force: true }).pipe(Effect.ignore);
      removedCount += 1;
      bytesFreed += sizeBytes;
      continue;
    }
    stats.push({ filePath, mtimeMs, sizeBytes });
  }
  if (stats.length <= maxRetained) return { removedCount, bytesFreed };
  stats.sort((a, b) => a.mtimeMs - b.mtimeMs);
  const toDelete = stats.slice(0, stats.length - maxRetained);
  for (const item of toDelete) {
    yield* fs.remove(item.filePath, { force: true }).pipe(Effect.ignore);
    removedCount += 1;
    bytesFreed += item.sizeBytes;
  }
  return { removedCount, bytesFreed };
});
