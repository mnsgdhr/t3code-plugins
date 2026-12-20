import { type PivotRebuildableCacheItem, type PivotRebuildableCacheKind } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Hash from "effect/Hash";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { parse as parseYaml } from "yaml";

class CacheManifestParseError extends Schema.TaggedError<CacheManifestParseError>()(
  "CacheManifestParseError",
  { cause: Schema.Defect() },
) {}

const DAY_MS = 86_400_000;
const MAX_ENTRIES_PER_CACHE_MEASURE = 300_000;

interface CacheDescriptor {
  readonly kind: PivotRebuildableCacheKind;
  readonly rebuildCommand: string;
  readonly requiresSibling?: ReadonlyArray<string> | undefined;
}

const KNOWN_CACHE_DIRS: Readonly<Record<string, CacheDescriptor>> = {
  node_modules: {
    kind: "node_modules",
    rebuildCommand: "pnpm install (or npm install)",
    requiresSibling: ["package.json"],
  },
  ".venv": {
    kind: "python_venv",
    rebuildCommand: "uv sync (or python -m venv .venv && pip install -r requirements.txt)",
  },
  venv: {
    kind: "python_venv",
    rebuildCommand: "python -m venv venv && pip install -r requirements.txt",
    requiresSibling: ["pyproject.toml", "requirements.txt", "setup.py"],
  },
  dist: {
    kind: "build_output",
    rebuildCommand: "pnpm build (or npm run build)",
    requiresSibling: ["package.json", "tsconfig.json", "pyproject.toml"],
  },
  build: {
    kind: "build_output",
    rebuildCommand: "npm run build",
    requiresSibling: ["package.json", "pyproject.toml", "CMakeLists.txt"],
  },
  ".next": {
    kind: "build_output",
    rebuildCommand: "next build",
    requiresSibling: ["package.json"],
  },
  ".nuxt": {
    kind: "build_output",
    rebuildCommand: "nuxt prepare && nuxt build",
    requiresSibling: ["package.json"],
  },
  ".vite": {
    kind: "tool_cache",
    rebuildCommand: "vite",
  },
  ".turbo": {
    kind: "tool_cache",
    rebuildCommand: "turbo run build",
  },
  ".parcel-cache": {
    kind: "tool_cache",
    rebuildCommand: "parcel build",
  },
  ".cache": {
    kind: "tool_cache",
    rebuildCommand: "Rebuilt automatically on next run",
  },
  target: {
    kind: "rust_target",
    rebuildCommand: "cargo build",
    requiresSibling: ["Cargo.toml"],
  },
  __pycache__: {
    kind: "python_cache",
    rebuildCommand: "Rebuilt automatically by Python",
  },
  ".pytest_cache": {
    kind: "python_cache",
    rebuildCommand: "pytest",
  },
  ".mypy_cache": {
    kind: "python_cache",
    rebuildCommand: "mypy",
  },
  ".ruff_cache": {
    kind: "python_cache",
    rebuildCommand: "ruff check",
  },
};

export interface CacheScanProjectInput {
  readonly projectId: string | null;
  readonly projectName: string;
  readonly projectRoot: string;
  readonly hasActiveThread: boolean;
  readonly latestActivityMs?: number | undefined;
}

export class PivotCacheScanner extends Context.Service<
  PivotCacheScanner,
  {
    readonly scanProjects: (input: {
      readonly projects: ReadonlyArray<CacheScanProjectInput>;
      readonly staleProjectDays: number;
    }) => Effect.Effect<ReadonlyArray<PivotRebuildableCacheItem>>;
  }
>()("t3/pivot/PivotCacheScanner") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const isWindows = yield* HostProcess.isWindows;

  const sharedPnpmVirtualStore = Effect.fnUntraced(function* (nodeModulesDir: string) {
    const manifestPath = path.join(nodeModulesDir, ".modules.yaml");
    const raw = yield* fs.readFileString(manifestPath).pipe(Effect.orElseSucceed(() => null));
    if (!raw) return null;
    const parsed = yield* Effect.try({
      try: () => parseYaml(raw) as { storeDir?: unknown; virtualStoreDir?: unknown } | null,
      catch: (cause) => new CacheManifestParseError({ cause }),
    }).pipe(Effect.orElseSucceed(() => null));
    if (!parsed || typeof parsed.storeDir !== "string") return null;
    const virtualStore = path.resolve(
      nodeModulesDir,
      typeof parsed.virtualStoreDir === "string" ? parsed.virtualStoreDir : ".pnpm",
    );
    const [storeStat, virtualStat] = yield* Effect.all([
      fs.stat(parsed.storeDir).pipe(Effect.orElseSucceed(() => null)),
      fs.stat(virtualStore).pipe(Effect.orElseSucceed(() => null)),
    ]);
    if (storeStat && virtualStat && storeStat.dev === virtualStat.dev) {
      return isWindows ? virtualStore.toLowerCase() : virtualStore;
    }
    return null;
  });

  const measureCacheDirBytes = Effect.fnUntraced(function* (
    cacheDir: string,
    kind: PivotRebuildableCacheKind,
  ) {
    const skippedPrefix = kind === "node_modules" ? yield* sharedPnpmVirtualStore(cacheDir) : null;
    const seenInodes = new Set<string>();
    const stack = [cacheDir];
    let bytes = 0;
    let visited = 0;

    while (stack.length > 0 && visited < MAX_ENTRIES_PER_CACHE_MEASURE) {
      const dir = stack.pop()!;
      const dirKey = isWindows ? dir.toLowerCase() : dir;
      if (
        skippedPrefix &&
        (dirKey === skippedPrefix || dirKey.startsWith(`${skippedPrefix}${path.sep}`))
      ) {
        continue;
      }
      const entries = yield* fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => []));
      for (const name of entries) {
        visited += 1;
        if (visited > MAX_ENTRIES_PER_CACHE_MEASURE) break;
        const full = path.join(dir, name);
        const stat = yield* fs.lstat(full).pipe(Effect.orElseSucceed(() => null));
        if (!stat || stat.type === "SymbolicLink") continue;
        if (stat.type === "Directory") {
          stack.push(full);
          continue;
        }
        if (stat.type !== "File") continue;
        const nlink = Option.getOrElse(stat.nlink, () => 1n);
        if (nlink > 1n) {
          const inoKey = `${String(stat.dev)}:${String(Option.getOrElse(stat.ino, () => 0n))}`;
          if (seenInodes.has(inoKey)) continue;
          seenInodes.add(inoKey);
        }
        const allocated = Option.match(stat.blocks, {
          onNone: () => Number(stat.size),
          onSome: (blocks) => Number(blocks * 512n),
        });
        bytes += allocated;
      }
    }
    return bytes;
  });

  const estimateProjectLastActiveMs = Effect.fnUntraced(function* (
    projectRoot: string,
    hintMs?: number,
  ) {
    let latest = hintMs ?? 0;
    const rootStat = yield* fs.stat(projectRoot).pipe(Effect.orElseSucceed(() => null));
    if (rootStat && Option.isSome(rootStat.mtime)) {
      latest = Math.max(latest, rootStat.mtime.value.getTime());
    }
    const gitHead = yield* fs
      .stat(path.join(projectRoot, ".git", "index"))
      .pipe(Effect.orElseSucceed(() => null));
    if (gitHead && Option.isSome(gitHead.mtime)) {
      latest = Math.max(latest, gitHead.mtime.value.getTime());
    }
    const topEntries = yield* fs.readDirectory(projectRoot).pipe(Effect.orElseSucceed(() => []));
    for (const name of topEntries.slice(0, 40)) {
      if (name === ".git" || name in KNOWN_CACHE_DIRS) continue;
      const stat = yield* fs
        .lstat(path.join(projectRoot, name))
        .pipe(Effect.orElseSucceed(() => null));
      if (stat && Option.isSome(stat.mtime)) {
        latest = Math.max(latest, stat.mtime.value.getTime());
      }
    }
    return latest > 0 ? latest : yield* Clock.currentTimeMillis;
  });

  const scanProjects = Effect.fn("PivotCacheScanner.scanProjects")(function* (input: {
    readonly projects: ReadonlyArray<CacheScanProjectInput>;
    readonly staleProjectDays: number;
  }) {
    const nowMs = yield* Clock.currentTimeMillis;
    const staleThresholdMs = Math.max(1, input.staleProjectDays) * DAY_MS;
    const results: Array<PivotRebuildableCacheItem> = [];
    const seenCachePaths = new Set<string>();

    for (const project of input.projects) {
      const resolvedRoot = path.resolve(project.projectRoot);
      const exists = yield* fs.exists(resolvedRoot).pipe(Effect.orElseSucceed(() => false));
      if (!exists) continue;

      const lastActiveMs = yield* estimateProjectLastActiveMs(
        resolvedRoot,
        project.latestActivityMs,
      );
      const inactiveMs = Math.max(0, nowMs - lastActiveMs);
      const inactiveDays = Math.floor(inactiveMs / DAY_MS);
      const projectActive = project.hasActiveThread || inactiveMs < staleThresholdMs;
      const tier: "tier2_stale_cache" | "tier3_active_cache" = projectActive
        ? "tier3_active_cache"
        : "tier2_stale_cache";
      const lastActiveIso = DateTime.formatIso(DateTime.makeUnsafe(lastActiveMs));

      // Walk up to depth 2 inside each project (supports monorepos like apps/*/node_modules).
      const queue: Array<{ readonly dir: string; readonly depth: number }> = [
        { dir: resolvedRoot, depth: 0 },
      ];
      while (queue.length > 0) {
        const current = queue.shift()!;
        const entries = yield* fs.readDirectory(current.dir).pipe(Effect.orElseSucceed(() => []));
        const entrySet = new Set(entries);

        for (const name of entries) {
          if (name === ".git") continue;
          const full = path.join(current.dir, name);
          const stat = yield* fs.lstat(full).pipe(Effect.orElseSucceed(() => null));
          if (!stat || stat.type !== "Directory") continue;

          const descriptor = KNOWN_CACHE_DIRS[name];
          if (descriptor) {
            if (
              descriptor.requiresSibling &&
              !descriptor.requiresSibling.some((sibling) => entrySet.has(sibling))
            ) {
              continue;
            }
            const cacheKey = isWindows ? full.toLowerCase() : full;
            if (seenCachePaths.has(cacheKey)) continue;
            seenCachePaths.add(cacheKey);

            const sizeBytes = yield* measureCacheDirBytes(full, descriptor.kind);
            // Ignore tiny empty cache folders (< 64 KB) to keep the UI actionable.
            if (sizeBytes < 64 * 1024) continue;

            const id = `cache_${Math.abs(Hash.string(cacheKey)).toString(36)}`;
            results.push({
              id,
              projectId: project.projectId,
              projectName: project.projectName,
              projectRoot: resolvedRoot,
              cachePath: full,
              relativePath: path.relative(resolvedRoot, full) || name,
              cacheKind: descriptor.kind,
              tier,
              sizeBytes,
              rebuildCommand: descriptor.rebuildCommand,
              projectLastActiveAt: lastActiveIso,
              projectInactiveDays: inactiveDays,
              projectActive,
            });
            continue;
          }

          if (current.depth < 2 && !name.startsWith(".")) {
            queue.push({ dir: full, depth: current.depth + 1 });
          }
        }
      }
    }

    results.sort((a, b) => b.sizeBytes - a.sizeBytes);
    return results;
  });

  return PivotCacheScanner.of({ scanProjects });
});

export const layer = Layer.effect(PivotCacheScanner, make);
