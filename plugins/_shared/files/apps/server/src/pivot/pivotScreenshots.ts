import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";

const MAX_RETAINED_SCREENSHOTS = 100;
const MAX_SCREENSHOT_AGE_MS = 24 * 60 * 60 * 1_000;

/** Prunes old PNG screenshots in `screenshotsDir` to prevent unbounded disk growth. */
export const pruneOldScreenshots = Effect.fn("PivotScreenshots.prune")(function* (input: {
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly screenshotsDir: string;
}) {
  const { fs, path, screenshotsDir } = input;
  const entries = yield* fs
    .readDirectory(screenshotsDir)
    .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
  const pngs = entries.filter((name) => name.endsWith(".png"));
  if (pngs.length === 0) return;

  const nowMs = yield* Clock.currentTimeMillis;
  const stats: Array<{ readonly filePath: string; readonly mtimeMs: number }> = [];
  for (const name of pngs) {
    const filePath = path.join(screenshotsDir, name);
    const stat = yield* fs.stat(filePath).pipe(Effect.orElseSucceed(() => null));
    if (!stat || stat.type !== "File") continue;
    const mtimeMs = Option.isSome(stat.mtime) ? stat.mtime.value.getTime() : nowMs;
    if (nowMs - mtimeMs > MAX_SCREENSHOT_AGE_MS) {
      yield* fs.remove(filePath, { force: true }).pipe(Effect.ignore);
      continue;
    }
    stats.push({ filePath, mtimeMs });
  }
  if (stats.length <= MAX_RETAINED_SCREENSHOTS) return;
  stats.sort((a, b) => a.mtimeMs - b.mtimeMs);
  const toDelete = stats.slice(0, stats.length - MAX_RETAINED_SCREENSHOTS);
  for (const item of toDelete) {
    yield* fs.remove(item.filePath, { force: true }).pipe(Effect.ignore);
  }
});
