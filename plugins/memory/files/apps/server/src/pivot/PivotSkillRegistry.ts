// @effect-diagnostics nodeBuiltinImport:off -- Uses node:fs/promises for lstat/readlink on skill symlinks.
import * as NodeFSP from "node:fs/promises";

import {
  type PivotManagedSkill,
  PivotMemorySkillError,
  type PivotSkillScope,
  type PivotSkillSyncTarget,
  type ServerProviderSkill,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { type RunningLocalRouterEndpoint } from "./LocalRouterRuntimeService.ts";
import {
  enrichSkillsBatchWithLocalLlm,
  formatSkillDocument,
  inferHeuristicSkillMetadata,
  makeSkillId,
  matchesTargetLocaleScript,
  needsSkillEnrichment,
  parseSkillDocument,
  resolveTargetLanguage,
  sanitizeSkillSlug,
  toError,
} from "./PivotMemorySkillHeuristics.ts";
import {
  type PivotMemorySkillStoreShape,
  type PivotSkillMetaRow,
} from "./PivotMemorySkillStore.ts";
import { type PivotMemorySkillServiceShape } from "./PivotMemorySkillService.ts";

const copyDirectoryRecursive = Effect.fn("PivotMemorySkillService.copyDirectoryRecursive")(
  function* (fs: FileSystem.FileSystem, path: Path.Path, srcDir: string, dstDir: string) {
    const queue: Array<{ readonly src: string; readonly dst: string }> = [
      { src: srcDir, dst: dstDir },
    ];
    while (queue.length > 0) {
      const current = queue.shift()!;
      yield* fs
        .makeDirectory(current.dst, { recursive: true })
        .pipe(Effect.mapError((cause) => toError("Failed to create target skill folder", cause)));
      const entries = yield* fs
        .readDirectory(current.src)
        .pipe(Effect.orElseSucceed(() => [] as Array<string>));
      for (const entry of entries) {
        if (entry === ".git" || entry === "node_modules") continue;
        const srcPath = path.join(current.src, entry);
        const dstPath = path.join(current.dst, entry);
        const stat = yield* fs.stat(srcPath).pipe(Effect.orElseSucceed(() => null));
        if (!stat) continue;
        if (stat.type === "Directory") {
          queue.push({ src: srcPath, dst: dstPath });
        } else if (stat.type === "File") {
          const bytes = yield* fs
            .readFile(srcPath)
            .pipe(Effect.mapError((cause) => toError("Failed to read source skill file", cause)));
          yield* fs
            .writeFile(dstPath, bytes)
            .pipe(Effect.mapError((cause) => toError("Failed to write target skill file", cause)));
        }
      }
    }
  },
);

export interface PivotSkillRegistryDeps {
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly store: PivotMemorySkillStoreShape;
  readonly resolveUserHome: Effect.Effect<string>;
  readonly getGlobalSkillsRoot: Effect.Effect<string>;
  readonly validateAuthorizedProjectCwd: (
    projectCwd: string,
    projectId?: string | null,
  ) => Effect.Effect<string, PivotMemorySkillError>;
  readonly resolveReadyLocalEndpoint: (
    allowColdStart: boolean,
  ) => Effect.Effect<RunningLocalRouterEndpoint | null>;
}

export function makePivotSkillRegistry(deps: PivotSkillRegistryDeps) {
  const {
    fs,
    path,
    store,
    resolveUserHome,
    getGlobalSkillsRoot,
    validateAuthorizedProjectCwd,
    resolveReadyLocalEndpoint,
  } = deps;

  const resolveSkillRoot = Effect.fn("PivotMemorySkillService.resolveSkillRoot")(function* (
    scope: PivotSkillScope,
    projectCwd?: string | null,
    projectId?: string | null,
  ) {
    if (scope === "project") {
      if (!projectCwd || projectCwd.trim().length === 0) {
        return yield* new PivotMemorySkillError({
          message: "Project skill operation requires an active project workspace path.",
        });
      }
      const validated = yield* validateAuthorizedProjectCwd(projectCwd, projectId);
      return path.join(validated, ".t3", "skills");
    }
    return yield* getGlobalSkillsRoot;
  });

  const scanSkillDirectory = Effect.fn("PivotMemorySkillService.scanSkillDirectory")(function* (
    rootDir: string,
    scope: PivotSkillScope,
    projectId: string | null,
    metaById: ReadonlyMap<string, PivotSkillMetaRow>,
  ) {
    const exists = yield* fs.exists(rootDir).pipe(Effect.orElseSucceed(() => false));
    if (!exists) return [] as Array<PivotManagedSkill>;

    const entries = yield* fs
      .readDirectory(rootDir)
      .pipe(Effect.orElseSucceed(() => [] as Array<string>));
    const skills: Array<PivotManagedSkill> = [];

    for (const entry of entries) {
      if (entry.startsWith(".")) continue;
      const skillDir = path.join(rootDir, entry);
      const stat = yield* fs.stat(skillDir).pipe(Effect.orElseSucceed(() => null));
      if (!stat || stat.type !== "Directory") continue;

      const skillFile = path.join(skillDir, "SKILL.md");
      const hasSkillMd = yield* fs.exists(skillFile).pipe(Effect.orElseSucceed(() => false));
      if (!hasSkillMd) continue;

      const raw = yield* fs.readFileString(skillFile).pipe(Effect.orElseSucceed(() => ""));
      const parsed = parseSkillDocument(raw, entry);
      const slug = sanitizeSkillSlug(entry);
      const id = makeSkillId(scope, slug, projectId);
      const meta = metaById.get(id);
      const nowIso = DateTime.formatIso(yield* DateTime.now);
      const mtimeIso = Option.isSome(stat.mtime) ? stat.mtime.value.toISOString() : nowIso;

      skills.push({
        id,
        name: sanitizeSkillSlug(parsed.name || slug),
        description: parsed.description,
        scope,
        projectId,
        path: skillFile,
        directory: skillDir,
        body: parsed.body,
        enabled: meta?.enabled ?? true,
        autoMatch: meta?.autoMatch ?? true,
        tags: meta?.tags && meta.tags.length > 0 ? meta.tags : parsed.tags,
        syncedTargets: meta?.syncedTargets ?? [],
        usageCount: meta?.usageCount ?? 0,
        lastUsedAt: meta?.lastUsedAt ?? null,
        updatedAt: meta?.updatedAt ?? mtimeIso,
      });
    }

    return skills;
  });

  const listSkills: PivotMemorySkillServiceShape["listSkills"] = Effect.fn(
    "PivotMemorySkillService.listSkills",
  )(function* (input) {
    const globalRoot = yield* getGlobalSkillsRoot;
    const metaRows = yield* store.listSkillMeta();
    const metaById = new Map(metaRows.map((row) => [row.skillId, row]));

    const globalSkills = yield* scanSkillDirectory(globalRoot, "global", null, metaById);
    let projectSkills: Array<PivotManagedSkill> = [];
    if (input?.projectCwd && input.projectCwd.trim().length > 0) {
      const projectRoot = path.join(path.resolve(input.projectCwd), ".t3", "skills");
      projectSkills = yield* scanSkillDirectory(
        projectRoot,
        "project",
        input.projectId ?? null,
        metaById,
      );
    }

    return [...projectSkills, ...globalSkills].sort((a, b) => a.name.localeCompare(b.name));
  });

  const listAsServerProviderSkills: PivotMemorySkillServiceShape["listAsServerProviderSkills"] =
    Effect.fn("PivotMemorySkillService.listAsServerProviderSkills")(function* (projectCwd) {
      const skills = yield* listSkills(projectCwd ? { projectCwd } : undefined);
      const seen = new Set<string>();
      const mapped: Array<ServerProviderSkill> = [];
      for (const skill of skills) {
        if (!skill.enabled || seen.has(skill.name)) continue;
        seen.add(skill.name);
        mapped.push({
          name: skill.name,
          path: skill.path,
          description: skill.description || skill.name,
          scope: skill.scope === "project" ? "project" : "personal",
          enabled: true,
          userInvocable: true,
        });
      }
      return mapped;
    });

  const saveSkill: PivotMemorySkillServiceShape["saveSkill"] = Effect.fn(
    "PivotMemorySkillService.saveSkill",
  )(function* (input) {
    const rootDir = yield* resolveSkillRoot(input.scope, input.projectCwd, input.projectId);
    const slug = sanitizeSkillSlug(input.name);
    const projectId = input.scope === "project" ? (input.projectId ?? null) : null;
    const id = makeSkillId(input.scope, slug, projectId);
    const skillDir = path.join(rootDir, slug);
    const skillFile = path.join(skillDir, "SKILL.md");
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const tags = (input.tags ?? []).map((t) => t.trim()).filter(Boolean);

    yield* fs
      .makeDirectory(skillDir, { recursive: true })
      .pipe(Effect.mapError((cause) => toError("Failed to create skill directory", cause)));
    yield* fs
      .writeFileString(
        skillFile,
        formatSkillDocument({
          name: slug,
          description: input.description.trim(),
          tags,
          body: input.body,
        }),
      )
      .pipe(Effect.mapError((cause) => toError("Failed to write SKILL.md", cause)));

    const existingMeta = yield* store.getSkillMeta(id);
    const metaRow: PivotSkillMetaRow = {
      skillId: id,
      name: slug,
      scope: input.scope,
      projectId,
      enabled: input.enabled ?? existingMeta?.enabled ?? true,
      autoMatch: input.autoMatch ?? existingMeta?.autoMatch ?? true,
      tags,
      syncedTargets: existingMeta?.syncedTargets ?? [],
      usageCount: existingMeta?.usageCount ?? 0,
      lastUsedAt: existingMeta?.lastUsedAt ?? null,
      updatedAt: nowIso,
    };
    yield* store.upsertSkillMeta(metaRow);

    return {
      id,
      name: slug,
      description: input.description.trim(),
      scope: input.scope,
      projectId,
      path: skillFile,
      directory: skillDir,
      body: input.body.trim(),
      enabled: metaRow.enabled,
      autoMatch: metaRow.autoMatch,
      tags: metaRow.tags,
      syncedTargets: metaRow.syncedTargets,
      usageCount: metaRow.usageCount,
      lastUsedAt: metaRow.lastUsedAt,
      updatedAt: nowIso,
    };
  });

  const symlinkTargetBaseMap = (
    scope: PivotSkillScope,
    home: string,
    projectCwd?: string | null,
  ): Record<PivotSkillSyncTarget, string> =>
    scope === "project" && projectCwd
      ? {
          claude: path.join(path.resolve(projectCwd), ".claude", "skills"),
          codex: path.join(path.resolve(projectCwd), ".agents", "skills"),
          antigravity: path.join(path.resolve(projectCwd), ".gemini", "skills"),
        }
      : {
          claude: path.join(home, ".claude", "skills"),
          codex: path.join(home, ".codex", "skills"),
          antigravity: path.join(home, ".gemini", "config", "skills"),
        };

  const lstatSafe = (targetPath: string) =>
    Effect.tryPromise({
      try: () => NodeFSP.lstat(targetPath),
      catch: () => null,
    }).pipe(Effect.orElseSucceed(() => null));

  const deleteSkill: PivotMemorySkillServiceShape["deleteSkill"] = Effect.fn(
    "PivotMemorySkillService.deleteSkill",
  )(function* (input) {
    const rootDir = yield* resolveSkillRoot(input.scope, input.projectCwd);
    const skills = yield* listSkills({ projectCwd: input.projectCwd ?? null });
    const target = skills.find((s) => s.id === input.id && s.scope === input.scope);
    if (!target) {
      return { deleted: false, id: input.id };
    }

    const resolvedRoot = path.resolve(rootDir);
    const resolvedDir = path.resolve(target.directory);
    if (!resolvedDir.startsWith(`${resolvedRoot}${path.sep}`)) {
      return yield* new PivotMemorySkillError({
        message: `Refusing to delete skill outside managed root: ${resolvedDir}`,
      });
    }

    const home = yield* resolveUserHome;
    const baseMap = symlinkTargetBaseMap(target.scope, home, input.projectCwd);
    for (const targetKind of ["claude", "codex", "antigravity"] as const) {
      const destLink = path.join(baseMap[targetKind], target.name);
      const lstat = yield* lstatSafe(destLink);
      if (lstat?.isSymbolicLink()) {
        const linkTarget = yield* Effect.tryPromise({
          try: () => NodeFSP.readlink(destLink),
          catch: () => "",
        }).pipe(Effect.orElseSucceed(() => ""));
        const resolvedTarget = linkTarget ? path.resolve(path.dirname(destLink), linkTarget) : "";
        if (resolvedTarget === resolvedDir) {
          yield* fs.remove(destLink, { force: true }).pipe(Effect.orElseSucceed(() => undefined));
        }
      }
    }

    yield* fs
      .remove(resolvedDir, { recursive: true, force: true })
      .pipe(Effect.mapError((cause) => toError("Failed to delete skill directory", cause)));
    yield* store.deleteSkillMeta(target.id);
    return { deleted: true, id: target.id };
  });

  const toggleSkill: PivotMemorySkillServiceShape["toggleSkill"] = Effect.fn(
    "PivotMemorySkillService.toggleSkill",
  )(function* (input) {
    const existing = yield* store.getSkillMeta(input.id);
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const parts = input.id.split(":");
    const scope: PivotSkillScope = parts[0] === "project" ? "project" : "global";
    const name = parts[parts.length - 1] || input.id;
    const projectId =
      scope === "project" && parts.length >= 3 && parts[1] !== "cwd" ? parts[1]! : null;

    const nextRow: PivotSkillMetaRow = {
      skillId: input.id,
      name: existing?.name ?? name,
      scope: existing?.scope ?? scope,
      projectId: existing?.projectId ?? projectId,
      enabled: input.enabled ?? existing?.enabled ?? true,
      autoMatch: input.autoMatch ?? existing?.autoMatch ?? true,
      tags: existing?.tags ?? [],
      syncedTargets: existing?.syncedTargets ?? [],
      usageCount: existing?.usageCount ?? 0,
      lastUsedAt: existing?.lastUsedAt ?? null,
      updatedAt: nowIso,
    };
    yield* store.upsertSkillMeta(nextRow);
    return {
      id: nextRow.skillId,
      enabled: nextRow.enabled,
      autoMatch: nextRow.autoMatch,
    };
  });

  // Directory copies run via module-level copyDirectoryRecursive.

  const enrichSkillCandidates = Effect.fn("PivotMemorySkillService.enrichSkillCandidates")(
    function* (
      candidates: ReadonlyArray<{
        readonly name: string;
        readonly description: string;
        readonly body: string;
        readonly tags: ReadonlyArray<string>;
      }>,
      locale: string | null | undefined,
      allowColdStart: boolean,
    ) {
      const lang = resolveTargetLanguage(locale);
      const enrichedByName = new Map<
        string,
        { readonly description: string; readonly tags: Array<string> }
      >();
      if (candidates.length === 0) {
        return { enrichedByName, engineUsed: "heuristic" as string };
      }

      const endpoint = yield* resolveReadyLocalEndpoint(allowColdStart);
      let engineUsed = "heuristic";
      const llmStartedMs = DateTime.toEpochMillis(yield* DateTime.now);
      const BATCH_SIZE = 10;
      const MAX_LLM_BUDGET_MS = 40_000;

      if (endpoint) {
        for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
          const elapsedMs = DateTime.toEpochMillis(yield* DateTime.now) - llmStartedMs;
          if (elapsedMs > MAX_LLM_BUDGET_MS) break;
          const batch = candidates.slice(i, i + BATCH_SIZE);
          const batchMap = yield* Effect.promise(() =>
            enrichSkillsBatchWithLocalLlm(endpoint, batch, lang),
          );
          if (batchMap.size > 0) {
            engineUsed = `local:${endpoint.preset}`;
            for (const [key, val] of batchMap.entries()) {
              enrichedByName.set(key, val);
            }
          }
        }
      }

      for (const candidate of candidates) {
        const fromLlm = enrichedByName.get(candidate.name);
        const heuristic = inferHeuristicSkillMetadata({
          name: candidate.name,
          description: candidate.description,
          body: candidate.body,
          existingTags: candidate.tags,
          locale,
        });
        if (fromLlm && matchesTargetLocaleScript(fromLlm.description, lang.code)) {
          const mergedTags = [...fromLlm.tags];
          for (const hTag of heuristic.tags) {
            if (mergedTags.length >= 3) break;
            if (!mergedTags.some((t) => t.toLowerCase() === hTag.toLowerCase())) {
              mergedTags.push(hTag);
            }
          }
          enrichedByName.set(candidate.name, {
            description: fromLlm.description,
            tags: mergedTags.slice(0, 3),
          });
        } else {
          enrichedByName.set(candidate.name, heuristic);
        }
      }

      return { enrichedByName, engineUsed };
    },
  );

  const importExternalSkills: PivotMemorySkillServiceShape["importExternalSkills"] = Effect.fn(
    "PivotMemorySkillService.importExternalSkills",
  )(function* (input) {
    const home = yield* resolveUserHome;
    const targetRoot = yield* resolveSkillRoot(input.scope, input.projectCwd);
    yield* fs
      .makeDirectory(targetRoot, { recursive: true })
      .pipe(Effect.mapError((cause) => toError("Failed to create Pivot skills root", cause)));

    const candidateRoots: Array<string> =
      input.scope === "project" && input.projectCwd
        ? [
            path.join(path.resolve(input.projectCwd), ".claude", "skills"),
            path.join(path.resolve(input.projectCwd), ".agents", "skills"),
            path.join(path.resolve(input.projectCwd), ".agent", "skills"),
            path.join(path.resolve(input.projectCwd), ".gemini", "skills"),
          ]
        : [
            path.join(home, ".claude", "skills"),
            path.join(home, ".codex", "skills"),
            path.join(home, ".gemini", "config", "skills"),
            path.join(home, ".gemini", "antigravity-cli", "skills"),
          ];

    const pendingDrafts: Array<{
      readonly slug: string;
      readonly originalDescription: string;
      readonly body: string;
      readonly tags: ReadonlyArray<string>;
    }> = [];
    let skippedCount = 0;
    const sourcesScanned: Array<string> = [];

    for (const sourceRoot of candidateRoots) {
      const exists = yield* fs.exists(sourceRoot).pipe(Effect.orElseSucceed(() => false));
      if (!exists) continue;
      sourcesScanned.push(sourceRoot);

      const entries = yield* fs
        .readDirectory(sourceRoot)
        .pipe(Effect.orElseSucceed(() => [] as Array<string>));
      for (const entry of entries) {
        if (entry.startsWith(".")) continue;
        const srcDir = path.join(sourceRoot, entry);
        const stat = yield* fs.stat(srcDir).pipe(Effect.orElseSucceed(() => null));
        if (!stat || stat.type !== "Directory") continue;
        const srcSkillMd = path.join(srcDir, "SKILL.md");
        const hasSkillMd = yield* fs.exists(srcSkillMd).pipe(Effect.orElseSucceed(() => false));
        if (!hasSkillMd) continue;

        const raw = yield* fs.readFileString(srcSkillMd).pipe(Effect.orElseSucceed(() => ""));
        const parsed = parseSkillDocument(raw, entry);
        const slug = sanitizeSkillSlug(parsed.name || entry);
        const dstDir = path.join(targetRoot, slug);
        const alreadyExists = yield* fs.exists(dstDir).pipe(Effect.orElseSucceed(() => false));
        if (alreadyExists) {
          skippedCount += 1;
          continue;
        }

        yield* copyDirectoryRecursive(fs, path, srcDir, dstDir);
        pendingDrafts.push({
          slug,
          originalDescription: parsed.description,
          body: parsed.body,
          tags: parsed.tags,
        });
      }
    }

    const { enrichedByName, engineUsed } = yield* enrichSkillCandidates(
      pendingDrafts.map((draft) => ({
        name: draft.slug,
        description: draft.originalDescription,
        body: draft.body,
        tags: draft.tags,
      })),
      input.locale,
      true,
    );

    const imported: Array<PivotManagedSkill> = [];
    for (const draft of pendingDrafts) {
      const enriched =
        enrichedByName.get(draft.slug) ??
        inferHeuristicSkillMetadata({
          name: draft.slug,
          description: draft.originalDescription,
          body: draft.body,
          existingTags: draft.tags,
          locale: input.locale,
        });
      const saved = yield* saveSkill({
        name: draft.slug,
        description: enriched.description,
        scope: input.scope,
        projectId: input.scope === "project" ? (input.projectId ?? null) : null,
        projectCwd: input.projectCwd ?? null,
        body: draft.body,
        enabled: true,
        autoMatch: true,
        tags: enriched.tags,
      });
      imported.push(saved);
    }

    return { imported, skippedCount, sourcesScanned, engineUsed };
  });

  const enrichSkills: PivotMemorySkillServiceShape["enrichSkills"] = Effect.fn(
    "PivotMemorySkillService.enrichSkills",
  )(function* (input) {
    const lang = resolveTargetLanguage(input.locale);
    const allSkills = yield* listSkills({
      projectId: input.projectId ?? null,
      projectCwd: input.projectCwd ?? null,
    });
    const scopedSkills = input.scope
      ? allSkills.filter((skill) => skill.scope === input.scope)
      : allSkills;
    const toEnrich = scopedSkills.filter((skill) =>
      needsSkillEnrichment(skill, lang.code, Boolean(input.force)),
    );
    const skippedCount = scopedSkills.length - toEnrich.length;

    let engineUsed = "heuristic";
    if (toEnrich.length > 0) {
      const enrichedResult = yield* enrichSkillCandidates(
        toEnrich.map((skill) => ({
          name: skill.name,
          description: skill.description,
          body: skill.body,
          tags: skill.tags,
        })),
        input.locale,
        true,
      );
      engineUsed = enrichedResult.engineUsed;
      const nowIso = DateTime.formatIso(yield* DateTime.now);

      for (const skill of toEnrich) {
        const enriched =
          enrichedResult.enrichedByName.get(skill.name) ??
          inferHeuristicSkillMetadata({
            name: skill.name,
            description: skill.description,
            body: skill.body,
            existingTags: skill.tags,
            locale: input.locale,
          });
        yield* fs
          .writeFileString(
            skill.path,
            formatSkillDocument({
              name: skill.name,
              description: enriched.description,
              tags: enriched.tags,
              body: skill.body,
            }),
          )
          .pipe(Effect.mapError((cause) => toError("Failed to update SKILL.md", cause)));
        yield* store.upsertSkillMeta({
          skillId: skill.id,
          name: skill.name,
          scope: skill.scope,
          projectId: skill.projectId,
          enabled: skill.enabled,
          autoMatch: skill.autoMatch,
          tags: enriched.tags,
          syncedTargets: [...skill.syncedTargets],
          usageCount: skill.usageCount,
          lastUsedAt: skill.lastUsedAt,
          updatedAt: nowIso,
        });
      }
    }

    const refreshedSkills = yield* listSkills({
      projectId: input.projectId ?? null,
      projectCwd: input.projectCwd ?? null,
    });
    return {
      enrichedCount: toEnrich.length,
      skippedCount,
      engineUsed,
      skills: refreshedSkills,
    };
  });

  const syncSkillSymlinks: PivotMemorySkillServiceShape["syncSkillSymlinks"] = Effect.fn(
    "PivotMemorySkillService.syncSkillSymlinks",
  )(function* (input) {
    const home = yield* resolveUserHome;
    const skills = yield* listSkills({ projectCwd: input.projectCwd ?? null });
    const target = skills.find((s) => s.id === input.id);
    if (!target) {
      return yield* new PivotMemorySkillError({ message: `Skill not found: ${input.id}` });
    }
    if (target.scope === "project" && input.projectCwd) {
      yield* validateAuthorizedProjectCwd(input.projectCwd, target.projectId);
    }

    const targetBaseMap = symlinkTargetBaseMap(target.scope, home, input.projectCwd);

    const desired = new Set<PivotSkillSyncTarget>(input.targets);
    const activeTargets: Array<PivotSkillSyncTarget> = [];

    for (const targetKind of ["claude", "codex", "antigravity"] as const) {
      const destParent = targetBaseMap[targetKind];
      const destLink = path.join(destParent, target.name);
      const linkStat = yield* lstatSafe(destLink);

      if (desired.has(targetKind)) {
        yield* fs
          .makeDirectory(destParent, { recursive: true })
          .pipe(Effect.mapError((cause) => toError("Failed to prepare symlink parent", cause)));
        if (!linkStat) {
          yield* fs
            .symlink(target.directory, destLink)
            .pipe(Effect.mapError((cause) => toError(`Failed to symlink ${targetKind}`, cause)));
          activeTargets.push(targetKind);
        } else if (linkStat.isSymbolicLink()) {
          yield* fs.remove(destLink, { force: true }).pipe(Effect.orElseSucceed(() => undefined));
          yield* fs
            .symlink(target.directory, destLink)
            .pipe(Effect.mapError((cause) => toError(`Failed to relink ${targetKind}`, cause)));
          activeTargets.push(targetKind);
        } else {
          // Preserve existing non-symlink user folders untouched.
          activeTargets.push(targetKind);
        }
      } else if (linkStat?.isSymbolicLink()) {
        yield* fs.remove(destLink, { force: true }).pipe(Effect.orElseSucceed(() => undefined));
      }
    }

    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const nextMeta: PivotSkillMetaRow = {
      skillId: target.id,
      name: target.name,
      scope: target.scope,
      projectId: target.projectId,
      enabled: target.enabled,
      autoMatch: target.autoMatch,
      tags: target.tags,
      syncedTargets: activeTargets,
      usageCount: target.usageCount,
      lastUsedAt: target.lastUsedAt,
      updatedAt: nowIso,
    };
    yield* store.upsertSkillMeta(nextMeta);
    return {
      ...target,
      syncedTargets: activeTargets,
      updatedAt: nowIso,
    };
  });

  return {
    listSkills,
    listAsServerProviderSkills,
    saveSkill,
    deleteSkill,
    toggleSkill,
    importExternalSkills,
    enrichSkills,
    syncSkillSymlinks,
  } as const;
}
