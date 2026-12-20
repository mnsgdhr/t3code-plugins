import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ProviderSessionManager from "../orchestration-v2/ProviderSessionManager.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";

const HIGH_VALUE_EXTENSIONS = new Set([
  ".pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".ppt",
  ".pptx",
  ".key",
  ".pem",
  ".p12",
  ".pfx",
  ".env",
  ".safetensors",
  ".gguf",
  ".ckpt",
  ".pt",
  ".pth",
  ".onnx",
]);

const PROTECTED_BASENAMES = new Set([
  "AGENTS.md",
  "CLAUDE.md",
  "README.md",
  "LICENSE",
  "package.json",
  "pnpm-lock.yaml",
  "package-lock.json",
  "Cargo.toml",
  "pyproject.toml",
  "tsconfig.json",
  ".gitignore",
  ".env",
  ".env.local",
]);

export interface SafetyEvaluationResult {
  readonly blocked: boolean;
  readonly forceReviewOnly: boolean;
  readonly inGit: boolean;
  readonly gitDirty: boolean;
  readonly blockers: ReadonlyArray<string>;
}

export class PivotArtifactSafetyGuard extends Context.Service<
  PivotArtifactSafetyGuard,
  {
    readonly evaluate: (input: {
      readonly filePath: string;
      readonly projectRoot: string | null;
      readonly pinned: boolean;
      readonly hasExplicitTempSource: boolean;
    }) => Effect.Effect<SafetyEvaluationResult>;
  }
>()("t3/pivot/PivotArtifactSafetyGuard") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const isWindows = yield* HostProcess.isWindows;
  const maybeGit = yield* Effect.serviceOption(GitVcsDriver.GitVcsDriver);
  const maybeTerminals = yield* Effect.serviceOption(TerminalManager.TerminalManager);
  const maybeSessions = yield* Effect.serviceOption(
    ProviderSessionManager.ProviderSessionManagerV2,
  );

  const pathKey = (target: string) => {
    const resolved = path.resolve(target);
    return isWindows ? resolved.toLowerCase() : resolved;
  };

  const isInside = (root: string, target: string) => {
    const rel = path.relative(pathKey(root), pathKey(target));
    return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
  };

  const evaluate = Effect.fn("PivotArtifactSafetyGuard.evaluate")(function* (input: {
    readonly filePath: string;
    readonly projectRoot: string | null;
    readonly pinned: boolean;
    readonly hasExplicitTempSource: boolean;
  }) {
    const blockers: Array<string> = [];
    let forceReviewOnly = false;
    let inGit = false;
    let gitDirty = false;

    const resolvedFile = path.resolve(input.filePath);
    const resolvedRoot = input.projectRoot ? path.resolve(input.projectRoot) : null;

    if (input.pinned) {
      blockers.push("Pinned by user");
    }

    const lstat = yield* fs.lstat(resolvedFile).pipe(Effect.orElseSucceed(() => null));
    if (!lstat) {
      blockers.push("File no longer exists on disk");
      return { blocked: true, forceReviewOnly: false, inGit, gitDirty, blockers };
    }
    if (lstat.type === "SymbolicLink") {
      blockers.push("Target is a symbolic link");
    }

    if (resolvedRoot) {
      const realRoot = yield* fs
        .realPath(resolvedRoot)
        .pipe(Effect.orElseSucceed(() => resolvedRoot));
      const realFile = yield* fs
        .realPath(resolvedFile)
        .pipe(Effect.orElseSucceed(() => resolvedFile));
      if (pathKey(realFile) === pathKey(realRoot) || !isInside(realRoot, realFile)) {
        blockers.push("Path resolves outside project root");
      }
    }

    const baseName = path.basename(resolvedFile);
    if (PROTECTED_BASENAMES.has(baseName)) {
      blockers.push(`Protected project file (${baseName})`);
    }

    const ext = path.extname(baseName).toLowerCase();
    if (HIGH_VALUE_EXTENSIONS.has(ext) && !input.hasExplicitTempSource) {
      forceReviewOnly = true;
      blockers.push(`High-value asset type (${ext}) requires manual confirmation`);
    }

    // Check active terminal occupancy
    if (Option.isSome(maybeTerminals)) {
      const terminals = yield* maybeTerminals.value.listMetadata.pipe(
        Effect.orElseSucceed(() => []),
      );
      for (const terminal of terminals) {
        if (terminal.status !== "starting" && terminal.status !== "running") continue;
        if (
          pathKey(terminal.cwd) === pathKey(resolvedFile) ||
          isInside(resolvedFile, terminal.cwd)
        ) {
          blockers.push("Occupied by an active terminal");
          break;
        }
      }
    }

    // Walk upward from the file's own directory to detect the nearest Git repo,
    // even when a parent multi-project folder is registered as projectRoot.
    const findNearestGitRoot = Effect.fnUntraced(function* (startDir: string) {
      let current = path.resolve(startDir);
      for (let depth = 0; depth < 24; depth += 1) {
        const hasGit = yield* fs
          .exists(path.join(current, ".git"))
          .pipe(Effect.orElseSucceed(() => false));
        if (hasGit) return current;
        const parent = path.dirname(current);
        if (parent === current) break;
        current = parent;
      }
      return null;
    });

    // Check Git tracked & dirty state when inside any Git repository (including nested repos)
    if (Option.isSome(maybeGit)) {
      const git = maybeGit.value;
      const gitRoot = yield* findNearestGitRoot(path.dirname(resolvedFile));
      if (gitRoot) {
        const relPath = path.relative(gitRoot, resolvedFile);
        const trackedRes = yield* git
          .execute({
            operation: "PivotArtifactSafetyGuard.lsFiles",
            cwd: gitRoot,
            args: ["ls-files", "--error-unmatch", "--", relPath],
            allowNonZeroExit: true,
          })
          .pipe(Effect.orElseSucceed(() => null));
        if (trackedRes && trackedRes.exitCode === 0) {
          inGit = true;
          blockers.push("Tracked in Git repository");
        }
        const statusRes = yield* git
          .execute({
            operation: "PivotArtifactSafetyGuard.status",
            cwd: gitRoot,
            args: ["status", "--porcelain=v1", "--", relPath],
            allowNonZeroExit: true,
          })
          .pipe(Effect.orElseSucceed(() => null));
        if (statusRes && statusRes.exitCode === 0 && statusRes.stdout.trim().length > 0) {
          gitDirty = true;
          if (inGit) {
            blockers.push("Has uncommitted Git modifications");
          }
        }
      }
    }

    // Also guard against deleting a directory that currently backs a live provider session.
    if (lstat.type === "Directory" && Option.isSome(maybeSessions)) {
      // Directory deletions only occur for explicit caches via PivotCacheScanner, never arbitrary dirs.
      blockers.push("Direct directory artifact deletion blocked");
    }

    const hardBlockers = blockers.filter(
      (reason) => !reason.includes("requires manual confirmation"),
    );
    return {
      blocked: hardBlockers.length > 0,
      forceReviewOnly,
      inGit,
      gitDirty,
      blockers,
    } satisfies SafetyEvaluationResult;
  });

  return PivotArtifactSafetyGuard.of({ evaluate });
});

export const layer = Layer.effect(PivotArtifactSafetyGuard, make);
