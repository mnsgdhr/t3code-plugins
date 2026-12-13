// @effect-diagnostics nodeBuiltinImport:off -- Uses node:os for default ~/.t3 paths.
import * as NodeOS from "node:os";

import {
  type PivotCuratorConfig,
  type PivotCuratorGetStatusInput,
  type PivotCuratorRunInput,
  type PivotCuratorRunResult,
  type PivotCuratorStatus,
  type PivotCuratorUpdateConfigInput,
  type PivotManagedSkill,
  type PivotMemoryCategory,
  type PivotMemoryDeleteInput,
  type PivotMemoryDeleteResult,
  type PivotMemoryDistillInput,
  type PivotMemoryDistillResult,
  type PivotMemoryExternalSourceStat,
  type PivotMemoryExtractProjectInput,
  type PivotMemoryExtractProjectResult,
  type PivotMemoryImportExternalInput,
  type PivotMemoryImportExternalResult,
  type PivotMemoryItem,
  type PivotMemoryListInput,
  type PivotMemoryProjectRulesInput,
  type PivotMemoryProjectRulesResult,
  type PivotMemoryPromoteToSkillInput,
  type PivotMemoryPromoteToSkillResult,
  type PivotMemoryRecallPreviewInput,
  type PivotMemoryRecallPreviewResult,
  type PivotMemoryRuleFile,
  type PivotMemorySaveInput,
  type PivotMemoryScanExternalInput,
  type PivotMemoryScanExternalResult,
  type PivotMemoryScope,
  PivotMemorySkillError,
  type PivotMemorySourceAgent,
  type PivotMemorySyncProjectRulesInput,
  type PivotMemorySyncProjectRulesResult,
  type PivotMemoryTier,
  type PivotMemoryUpdateStatusInput,
  type PivotSkillDeleteInput,
  type PivotSkillDeleteResult,
  type PivotSkillEnrichInput,
  type PivotSkillEnrichResult,
  type PivotSkillImportInput,
  type PivotSkillImportResult,
  type PivotSkillListInput,
  type PivotSkillSaveInput,
  type PivotSkillScope,
  type PivotSkillSyncSymlinksInput,
  type PivotSkillToggleInput,
  type PivotSkillToggleResult,
  type ServerProviderSkill,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { LocalRouterRuntimeService } from "./LocalRouterRuntimeService.ts";
import {
  buildSkillDraftFromMemory,
  type CandidateMemoryDraft,
  clampChars,
  classifyMemoryCategoryFromText,
  detectHeuristicCandidateMemories,
  type DistilledExperienceDraft,
  distillHeuristicMemoryDrafts,
  distillMemoriesBatchWithLocalLlm,
  enrichMemorySummariesBatchWithLocalLlm,
  extractMemoriesWithLocalLlm,
  formatMemoryArchiveDocument,
  inferHeuristicMemoryMetadata,
  matchesTargetLocaleScript,
  parseCodexMemorySummaryMarkdown,
  parseRolloutSummaryMetadata,
  parseSkillDocument,
  resolveTargetLanguage,
  sanitizeMemoryFileSlug,
  sanitizeSkillSlug,
  scoreCuratorModelStrength,
  toError,
} from "./PivotMemorySkillHeuristics.ts";
import { PivotMemorySkillStore } from "./PivotMemorySkillStore.ts";
import { ProjectDevlogStore } from "./ProjectDevlogStore.ts";
import {
  MANAGED_RULES_END,
  MANAGED_RULES_START,
  syncWorkspaceAgentsAndClaudeMd,
} from "./ProjectLogMaterializer.ts";
import { makePivotMemoryCurator } from "./PivotMemoryCurator.ts";
import { makePivotSkillRegistry } from "./PivotSkillRegistry.ts";
import { makePivotTurnContextInjector } from "./PivotTurnContextInjector.ts";
import { extractBigrams, jaccardSimilarity } from "./textSimilarity.ts";

export { scoreCuratorModelStrength };

export interface PivotTurnInjectionResult {
  readonly prefix: string;
  readonly recalledMemoryIds: ReadonlyArray<string>;
  readonly injectedSkillNames: ReadonlyArray<string>;
}

export interface PivotMemorySkillServiceConfig {
  readonly userHome?: string | undefined;
  readonly globalSkillsDir?: string | undefined;
  readonly globalMemoriesDir?: string | undefined;
}

export interface PivotMemorySkillServiceShape {
  readonly listSkills: (
    input?: PivotSkillListInput,
  ) => Effect.Effect<ReadonlyArray<PivotManagedSkill>, PivotMemorySkillError>;
  readonly listAsServerProviderSkills: (
    projectCwd?: string | null,
  ) => Effect.Effect<ReadonlyArray<ServerProviderSkill>, PivotMemorySkillError>;
  readonly saveSkill: (
    input: PivotSkillSaveInput,
  ) => Effect.Effect<PivotManagedSkill, PivotMemorySkillError>;
  readonly deleteSkill: (
    input: PivotSkillDeleteInput,
  ) => Effect.Effect<PivotSkillDeleteResult, PivotMemorySkillError>;
  readonly toggleSkill: (
    input: PivotSkillToggleInput,
  ) => Effect.Effect<PivotSkillToggleResult, PivotMemorySkillError>;
  readonly importExternalSkills: (
    input: PivotSkillImportInput,
  ) => Effect.Effect<PivotSkillImportResult, PivotMemorySkillError>;
  readonly enrichSkills: (
    input: PivotSkillEnrichInput,
  ) => Effect.Effect<PivotSkillEnrichResult, PivotMemorySkillError>;
  readonly syncSkillSymlinks: (
    input: PivotSkillSyncSymlinksInput,
  ) => Effect.Effect<PivotManagedSkill, PivotMemorySkillError>;

  readonly listMemories: (
    input?: PivotMemoryListInput,
  ) => Effect.Effect<ReadonlyArray<PivotMemoryItem>, PivotMemorySkillError>;
  readonly saveMemory: (
    input: PivotMemorySaveInput,
  ) => Effect.Effect<PivotMemoryItem, PivotMemorySkillError>;
  readonly updateMemoryStatus: (
    input: PivotMemoryUpdateStatusInput,
  ) => Effect.Effect<PivotMemoryItem, PivotMemorySkillError>;
  readonly deleteMemory: (
    input: PivotMemoryDeleteInput,
  ) => Effect.Effect<PivotMemoryDeleteResult, PivotMemorySkillError>;
  readonly extractProjectMemories: (
    input: PivotMemoryExtractProjectInput,
  ) => Effect.Effect<PivotMemoryExtractProjectResult, PivotMemorySkillError>;
  readonly getProjectRules: (
    input: PivotMemoryProjectRulesInput,
  ) => Effect.Effect<PivotMemoryProjectRulesResult, PivotMemorySkillError>;
  readonly syncProjectRules: (
    input: PivotMemorySyncProjectRulesInput,
  ) => Effect.Effect<PivotMemorySyncProjectRulesResult, PivotMemorySkillError>;
  readonly scanExternalMemories: (
    input?: PivotMemoryScanExternalInput,
  ) => Effect.Effect<PivotMemoryScanExternalResult, PivotMemorySkillError>;
  readonly importExternalMemories: (
    input: PivotMemoryImportExternalInput,
  ) => Effect.Effect<PivotMemoryImportExternalResult, PivotMemorySkillError>;
  readonly distillMemories: (
    input: PivotMemoryDistillInput,
  ) => Effect.Effect<PivotMemoryDistillResult, PivotMemorySkillError>;
  readonly promoteMemoryToSkill: (
    input: PivotMemoryPromoteToSkillInput,
  ) => Effect.Effect<PivotMemoryPromoteToSkillResult, PivotMemorySkillError>;
  readonly recallPreview: (
    input: PivotMemoryRecallPreviewInput,
  ) => Effect.Effect<PivotMemoryRecallPreviewResult, PivotMemorySkillError>;
  readonly getCuratorStatus: (
    input?: PivotCuratorGetStatusInput,
  ) => Effect.Effect<PivotCuratorStatus, PivotMemorySkillError>;
  readonly updateCuratorConfig: (
    input: PivotCuratorUpdateConfigInput,
  ) => Effect.Effect<PivotCuratorConfig, PivotMemorySkillError>;
  readonly runExperienceCurator: (
    input: PivotCuratorRunInput,
  ) => Effect.Effect<PivotCuratorRunResult, PivotMemorySkillError>;

  readonly buildTurnInjection: (input: {
    readonly projectId: string | null | undefined;
    readonly projectCwd: string | null | undefined;
    readonly threadId: string;
    readonly userMessageText: string;
    readonly isFirstTurnInProviderThread: boolean;
  }) => Effect.Effect<PivotTurnInjectionResult, PivotMemorySkillError>;
  readonly extractMemoriesFromTurn: (input: {
    readonly projectId: string | null | undefined;
    readonly threadId: string;
    readonly messageId: string | null;
    readonly userPrompt: string;
    readonly assistantReply: string;
  }) => Effect.Effect<
    { readonly addedCount: number; readonly updatedCount: number },
    PivotMemorySkillError
  >;
  readonly extractMemoriesFromRun: (
    threadId: string,
    runId: string,
  ) => Effect.Effect<string | null, PivotMemorySkillError>;
}

export class PivotMemorySkillService extends Context.Service<
  PivotMemorySkillService,
  PivotMemorySkillServiceShape
>()("t3/pivot/PivotMemorySkillService") {}

const makePivotMemorySkillServiceWithConfig = Effect.fn("PivotMemorySkillService.make")(function* (
  config?: PivotMemorySkillServiceConfig,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const store = yield* PivotMemorySkillStore;
  const devlogStore = yield* ProjectDevlogStore;
  const maybeLocalRuntime = yield* Effect.serviceOption(LocalRouterRuntimeService);
  const maybeTextGeneration = yield* Effect.serviceOption(TextGeneration.TextGeneration);
  const maybeProviderInstances = yield* Effect.serviceOption(
    ProviderInstanceRegistry.ProviderInstanceRegistry,
  );
  const maybeServerSettings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const curationSemaphore = yield* Semaphore.make(1);

  const resolveUserHome = Effect.sync(() => config?.userHome || NodeOS.homedir());

  const getGlobalSkillsRoot = resolveUserHome.pipe(
    Effect.map((home) => config?.globalSkillsDir ?? path.join(home, ".t3", "skills")),
  );

  const getGlobalMemoriesRoot = resolveUserHome.pipe(
    Effect.map((home) => config?.globalMemoriesDir ?? path.join(home, ".t3", "memories")),
  );

  const syncWorkspaceRulesIfPresent = Effect.fn(
    "PivotMemorySkillService.syncWorkspaceRulesIfPresent",
  )(function* (projectId: string | null | undefined) {
    if (!projectId) return;
    const meta = yield* devlogStore
      .getProjectMetadata(projectId)
      .pipe(Effect.orElseSucceed(() => null));
    if (!meta?.workspaceRoot) return;
    const resolvedRoot = path.resolve(meta.workspaceRoot);
    const indexPath = path.join(resolvedRoot, "docs", "project-log", "INDEX.md");
    const hasProjectLogIndex = yield* fs.exists(indexPath).pipe(Effect.orElseSucceed(() => false));
    const allProjectMemories = yield* store
      .listMemories({
        projectId,
        scope: "project",
        status: "active",
      })
      .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<PivotMemoryItem>));
    const projectRules = allProjectMemories.filter((m) => m.tier === "L2_project");
    yield* syncWorkspaceAgentsAndClaudeMd({
      fs,
      path,
      workspaceRoot: resolvedRoot,
      projectRules,
      hasProjectLogIndex,
    }).pipe(Effect.orElseSucceed(() => null));
  });

  const writeMemoryArchiveFile = Effect.fn("PivotMemorySkillService.writeMemoryArchiveFile")(
    function* (item: PivotMemoryItem) {
      const root = yield* getGlobalMemoriesRoot;
      const folder = sanitizeMemoryFileSlug(
        item.projectName || (item.scope === "global" ? "global" : "project"),
      );
      const datePrefix = item.recordedAt.slice(0, 10) || item.createdAt.slice(0, 10);
      const slug = sanitizeMemoryFileSlug(item.title);
      const shortId = item.id.replace(/[^a-zA-Z0-9]+/g, "").slice(-8) || "mem";
      const resolvedRoot = path.resolve(root);
      const existingInsideRoot =
        item.archivePath && path.resolve(item.archivePath).startsWith(`${resolvedRoot}${path.sep}`)
          ? item.archivePath
          : null;
      const targetPath =
        existingInsideRoot ?? path.join(root, folder, `${datePrefix}_${slug}_${shortId}.md`);
      const dir = path.dirname(targetPath);
      yield* fs
        .makeDirectory(dir, { recursive: true })
        .pipe(
          Effect.mapError((cause) => toError("Failed to create memory archive directory", cause)),
        );
      yield* fs
        .writeFileString(targetPath, formatMemoryArchiveDocument(item))
        .pipe(
          Effect.mapError((cause) => toError("Failed to write memory archive markdown", cause)),
        );
      return targetPath;
    },
  );

  const removeMemoryArchiveIfManaged = Effect.fn(
    "PivotMemorySkillService.removeMemoryArchiveIfManaged",
  )(function* (archivePath: string | null) {
    if (!archivePath) return;
    const root = path.resolve(yield* getGlobalMemoriesRoot);
    const resolved = path.resolve(archivePath);
    if (!resolved.startsWith(`${root}${path.sep}`)) return;
    yield* fs.remove(resolved, { force: true }).pipe(Effect.orElseSucceed(() => undefined));
  });

  const validateAuthorizedProjectCwd = Effect.fn(
    "PivotMemorySkillService.validateAuthorizedProjectCwd",
  )(function* (projectCwd: string, projectId?: string | null) {
    const resolvedCwd = path.resolve(projectCwd);
    if (projectId) {
      const meta = yield* devlogStore
        .getProjectMetadata(projectId)
        .pipe(Effect.orElseSucceed(() => null));
      if (meta?.workspaceRoot) {
        const resolvedMetaRoot = path.resolve(meta.workspaceRoot);
        if (
          resolvedCwd !== resolvedMetaRoot &&
          !resolvedCwd.startsWith(`${resolvedMetaRoot}${path.sep}`)
        ) {
          return yield* new PivotMemorySkillError({
            message: `Refusing project path outside registered workspace root for ${projectId}.`,
          });
        }
        return resolvedCwd;
      }
    }
    const registeredRoots = yield* sql<{ readonly workspace_root: string | null }>`
        SELECT workspace_root FROM projection_projects
        WHERE deleted_at IS NULL AND workspace_root IS NOT NULL
      `.pipe(
      Effect.orElseSucceed(() => [] as ReadonlyArray<{ readonly workspace_root: string | null }>),
    );
    if (registeredRoots.length > 0) {
      const worktrees = yield* sql<{ readonly worktree_path: string | null }>`
          SELECT DISTINCT json_extract(payload_json, '$.worktreePath') AS worktree_path
          FROM orchestration_v2_projection_threads
          WHERE deleted_at IS NULL AND json_extract(payload_json, '$.worktreePath') IS NOT NULL
        `.pipe(
        Effect.orElseSucceed(() => [] as ReadonlyArray<{ readonly worktree_path: string | null }>),
      );
      const allowed = [
        ...registeredRoots.map((r) => r.workspace_root),
        ...worktrees.map((w) => w.worktree_path),
      ]
        .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
        .map((p) => path.resolve(p));
      const isAllowed = allowed.some(
        (root) => resolvedCwd === root || resolvedCwd.startsWith(`${root}${path.sep}`),
      );
      if (!isAllowed) {
        return yield* new PivotMemorySkillError({
          message: `Refusing unregistered project workspace path: ${resolvedCwd}`,
        });
      }
    }
    return resolvedCwd;
  });

  const resolveReadyLocalEndpoint = Effect.fn("PivotMemorySkillService.resolveReadyLocalEndpoint")(
    function* (allowColdStart: boolean) {
      if (Option.isNone(maybeLocalRuntime)) return null;
      const runtime = maybeLocalRuntime.value;
      const ready = runtime.getActiveEndpointIfReady("qwen3-4b-instruct");
      if (ready) {
        runtime.touchUsage();
        return ready;
      }
      if (!allowColdStart || !runtime.isModelDownloaded("qwen3-4b-instruct")) {
        return null;
      }
      const started = yield* runtime
        .ensureRunning({ preset: "qwen3-4b-instruct", allowColdStart: true })
        .pipe(Effect.orElseSucceed(() => null));
      if (started) runtime.touchUsage();
      return started;
    },
  );

  const skillRegistry = makePivotSkillRegistry({
    fs,
    path,
    store,
    resolveUserHome,
    getGlobalSkillsRoot,
    validateAuthorizedProjectCwd,
    resolveReadyLocalEndpoint,
  });

  const {
    listSkills,
    listAsServerProviderSkills,
    saveSkill,
    deleteSkill,
    toggleSkill,
    importExternalSkills,
    enrichSkills,
    syncSkillSymlinks,
  } = skillRegistry;

  const listMemories: PivotMemorySkillServiceShape["listMemories"] = Effect.fn(
    "PivotMemorySkillService.listMemories",
  )(function* (input) {
    const all = yield* store.listMemories({
      ...(input?.projectId !== undefined ? { projectId: input.projectId } : {}),
      ...(input?.scope !== undefined ? { scope: input.scope } : {}),
      ...(input?.status !== undefined ? { status: input.status } : {}),
      ...(input?.includeAllProjects !== undefined
        ? { includeAllProjects: input.includeAllProjects }
        : {}),
    });
    const q = input?.query?.trim().toLowerCase() ?? "";
    if (!q) return all;

    const ftsIds = new Set(yield* store.searchMemoriesFts(q, 48));
    return all.filter(
      (item) =>
        ftsIds.has(item.id) ||
        item.title.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.content.toLowerCase().includes(q) ||
        (item.projectName?.toLowerCase().includes(q) ?? false) ||
        item.tags.some((t) => t.toLowerCase().includes(q)),
    );
  });

  const saveMemory: PivotMemorySkillServiceShape["saveMemory"] = Effect.fn(
    "PivotMemorySkillService.saveMemory",
  )(function* (input) {
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const existing = input.id ? yield* store.getMemory(input.id) : null;
    const scope: PivotMemoryScope = input.scope;
    const projectId = scope === "project" ? (input.projectId ?? null) : null;
    const projectName =
      input.projectName !== undefined
        ? input.projectName?.trim() || null
        : (existing?.projectName ?? null);
    const heuristicMeta = inferHeuristicMemoryMetadata({
      title: input.title.trim(),
      content: input.content.trim(),
      projectName,
      category: input.category,
      existingTags: input.tags ?? existing?.tags,
    });
    const tags =
      input.tags && input.tags.length > 0
        ? input.tags.map((t) => t.trim()).filter(Boolean)
        : existing?.tags && existing.tags.length > 0
          ? existing.tags
          : heuristicMeta.tags;
    const summary =
      input.summary && input.summary.trim().length > 0
        ? input.summary.trim()
        : existing?.summary && existing.summary.length > 0
          ? existing.summary
          : heuristicMeta.summary;

    const draft: PivotMemoryItem = {
      id: existing?.id ?? input.id ?? `mem-${yield* random.uuidV4()}`,
      scope,
      projectId,
      projectName,
      tier: input.tier,
      category: input.category,
      title: input.title.trim(),
      summary,
      content: input.content.trim(),
      tags,
      status: input.status ?? existing?.status ?? "active",
      pinned: input.pinned ?? existing?.pinned ?? false,
      confidence: existing?.confidence ?? 1.0,
      sourceAgent: existing?.sourceAgent ?? "pivot",
      sourcePath: existing?.sourcePath ?? null,
      archivePath: existing?.archivePath ?? null,
      sourceThreadId: existing?.sourceThreadId ?? null,
      sourceMessageId: existing?.sourceMessageId ?? null,
      distilledFromIds: existing?.distilledFromIds ?? [],
      promotedSkillName: existing?.promotedSkillName ?? null,
      hitCount: existing?.hitCount ?? 0,
      lastUsedAt: existing?.lastUsedAt ?? null,
      recordedAt: input.recordedAt ?? existing?.recordedAt ?? nowIso,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
    };
    const archivePath = yield* writeMemoryArchiveFile(draft);
    const item: PivotMemoryItem = { ...draft, archivePath };
    yield* store.upsertMemory(item);
    if (item.scope === "project" && item.projectId) {
      yield* syncWorkspaceRulesIfPresent(item.projectId);
    }
    return item;
  });

  const updateMemoryStatus: PivotMemorySkillServiceShape["updateMemoryStatus"] = Effect.fn(
    "PivotMemorySkillService.updateMemoryStatus",
  )(function* (input) {
    const existing = yield* store.getMemory(input.id);
    if (!existing) {
      return yield* new PivotMemorySkillError({ message: `Memory not found: ${input.id}` });
    }
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const draft: PivotMemoryItem = {
      ...existing,
      status: input.status ?? existing.status,
      pinned: input.pinned ?? existing.pinned,
      updatedAt: nowIso,
    };
    const archivePath = yield* writeMemoryArchiveFile(draft);
    const updated: PivotMemoryItem = { ...draft, archivePath };
    yield* store.upsertMemory(updated);
    if (updated.scope === "project" && updated.projectId) {
      yield* syncWorkspaceRulesIfPresent(updated.projectId);
    }
    return updated;
  });

  const deleteMemory: PivotMemorySkillServiceShape["deleteMemory"] = Effect.fn(
    "PivotMemorySkillService.deleteMemory",
  )(function* (input) {
    const existing = yield* store.getMemory(input.id);
    const deleted = yield* store.deleteMemory(input.id);
    if (deleted && existing?.archivePath) {
      yield* removeMemoryArchiveIfManaged(existing.archivePath);
    }
    if (deleted && existing?.scope === "project" && existing.projectId) {
      yield* syncWorkspaceRulesIfPresent(existing.projectId);
    }
    return { deleted, id: input.id };
  });

  const upsertDistilledCandidates = Effect.fn("PivotMemorySkillService.upsertDistilledCandidates")(
    function* (
      candidates: ReadonlyArray<CandidateMemoryDraft>,
      source: {
        readonly projectId: string | null | undefined;
        readonly threadId: string;
        readonly messageId: string | null;
      },
    ) {
      if (candidates.length === 0) {
        return { addedCount: 0, updatedCount: 0, saved: [] as Array<PivotMemoryItem> };
      }
      const existingList = Array.from(
        yield* store.listMemories(source.projectId ? { projectId: source.projectId } : undefined),
      );
      const nowIso = DateTime.formatIso(yield* DateTime.now);
      let addedCount = 0;
      let updatedCount = 0;
      const saved: Array<PivotMemoryItem> = [];

      for (const candidate of candidates) {
        const candGrams = extractBigrams(`${candidate.title} ${candidate.content}`);
        let duplicate: PivotMemoryItem | null = null;
        let bestSim = 0;
        for (const existing of existingList) {
          if (existing.scope !== candidate.scope) continue;
          if (existing.scope === "project" && existing.projectId !== (source.projectId ?? null)) {
            continue;
          }
          const existingGrams = extractBigrams(`${existing.title} ${existing.content}`);
          const sim = jaccardSimilarity(candGrams, existingGrams);
          if (sim > bestSim) {
            bestSim = sim;
            duplicate = existing;
          }
        }

        const heuristicMeta = inferHeuristicMemoryMetadata({
          title: candidate.title,
          content: candidate.content,
          projectName: duplicate?.projectName ?? null,
          category: candidate.category,
          existingTags: duplicate?.tags,
        });

        if (duplicate && bestSim >= 0.45) {
          const draft: PivotMemoryItem = {
            ...duplicate,
            title: candidate.title,
            summary: duplicate.summary || heuristicMeta.summary,
            content: candidate.content,
            tags: duplicate.tags.length > 0 ? duplicate.tags : heuristicMeta.tags,
            confidence: Math.max(duplicate.confidence, candidate.confidence),
            status:
              duplicate.status === "disabled"
                ? "disabled"
                : candidate.status === "active"
                  ? "active"
                  : duplicate.status,
            sourceThreadId: source.threadId,
            sourceMessageId: source.messageId,
            updatedAt: nowIso,
          };
          const archivePath = yield* writeMemoryArchiveFile(draft);
          const nextItem: PivotMemoryItem = { ...draft, archivePath };
          yield* store.upsertMemory(nextItem);
          updatedCount += 1;
          saved.push(nextItem);
        } else {
          const draft: PivotMemoryItem = {
            id: `mem-${yield* random.uuidV4()}`,
            scope: candidate.scope,
            projectId: candidate.scope === "project" ? (source.projectId ?? null) : null,
            projectName: null,
            tier: candidate.tier,
            category: candidate.category,
            title: candidate.title,
            summary: heuristicMeta.summary,
            content: candidate.content,
            tags: heuristicMeta.tags,
            status: candidate.status,
            pinned: candidate.pinned,
            confidence: candidate.confidence,
            sourceAgent: "pivot",
            sourcePath: null,
            archivePath: null,
            sourceThreadId: source.threadId,
            sourceMessageId: source.messageId,
            distilledFromIds: [],
            promotedSkillName: null,
            hitCount: 0,
            lastUsedAt: null,
            recordedAt: nowIso,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          const archivePath = yield* writeMemoryArchiveFile(draft);
          const nextItem: PivotMemoryItem = { ...draft, archivePath };
          yield* store.upsertMemory(nextItem);
          existingList.push(nextItem);
          addedCount += 1;
          saved.push(nextItem);
        }
      }

      if (
        source.projectId &&
        saved.some((item) => item.tier === "L2_project" && item.status === "active")
      ) {
        yield* syncWorkspaceRulesIfPresent(source.projectId);
      }

      return { addedCount, updatedCount, saved };
    },
  );

  const extractMemoriesFromTurn: PivotMemorySkillServiceShape["extractMemoriesFromTurn"] =
    Effect.fn("PivotMemorySkillService.extractMemoriesFromTurn")(function* (input) {
      const heuristicCandidates = detectHeuristicCandidateMemories(input);
      const endpoint = yield* resolveReadyLocalEndpoint(false);
      let llmCandidates: Array<CandidateMemoryDraft> | null = null;
      if (endpoint) {
        llmCandidates = yield* Effect.promise(() => extractMemoriesWithLocalLlm(endpoint, input));
      }

      const combined = [...heuristicCandidates, ...(llmCandidates ?? [])];
      // Deduplicate between heuristic and LLM output in the same turn.
      const uniqueCandidates: Array<CandidateMemoryDraft> = [];
      for (const candidate of combined) {
        const grams = extractBigrams(`${candidate.title} ${candidate.content}`);
        const already = uniqueCandidates.some(
          (item) =>
            jaccardSimilarity(grams, extractBigrams(`${item.title} ${item.content}`)) >= 0.45,
        );
        if (!already) uniqueCandidates.push(candidate);
      }

      const res = yield* upsertDistilledCandidates(uniqueCandidates, {
        projectId: input.projectId,
        threadId: input.threadId,
        messageId: input.messageId,
      });
      return { addedCount: res.addedCount, updatedCount: res.updatedCount };
    });

  const extractProjectMemories: PivotMemorySkillServiceShape["extractProjectMemories"] = Effect.fn(
    "PivotMemorySkillService.extractProjectMemories",
  )(function* (input) {
    const rows = yield* devlogStore
      .listProjectThreadMessages(input.projectId)
      .pipe(Effect.mapError((cause) => toError("Failed to read project turns", cause)));

    const pairs: Array<{
      readonly threadId: string;
      readonly messageId: string;
      readonly userPrompt: string;
      readonly assistantReply: string;
    }> = [];
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i]!;
      if (row.role !== "user" || row.createdBy !== "user") continue;
      let reply = "";
      for (let j = i + 1; j < rows.length; j += 1) {
        const next = rows[j]!;
        if (next.threadId !== row.threadId || (next.role === "user" && next.createdBy === "user")) {
          break;
        }
        if (next.role === "assistant") {
          reply = next.text;
        }
      }
      pairs.push({
        threadId: row.threadId,
        messageId: row.messageId,
        userPrompt: row.text,
        assistantReply: reply,
      });
    }

    const recentPairs = pairs.slice(-16);
    const endpoint = yield* resolveReadyLocalEndpoint(true);
    let engineUsed = "heuristic";
    let addedCount = 0;
    let updatedCount = 0;

    for (const pair of recentPairs) {
      const heuristicCandidates = detectHeuristicCandidateMemories({
        projectId: input.projectId,
        userPrompt: pair.userPrompt,
        assistantReply: pair.assistantReply,
      });
      let llmCandidates: Array<CandidateMemoryDraft> | null = null;
      if (endpoint) {
        llmCandidates = yield* Effect.promise(() =>
          extractMemoriesWithLocalLlm(endpoint, {
            projectId: input.projectId,
            userPrompt: pair.userPrompt,
            assistantReply: pair.assistantReply,
          }),
        );
        if (llmCandidates !== null) {
          engineUsed = `local:${endpoint.preset}`;
        }
      }
      const combined = [...heuristicCandidates, ...(llmCandidates ?? [])];
      const res = yield* upsertDistilledCandidates(combined, {
        projectId: input.projectId,
        threadId: pair.threadId,
        messageId: pair.messageId,
      });
      addedCount += res.addedCount;
      updatedCount += res.updatedCount;
    }

    const items = yield* listMemories({ projectId: input.projectId });
    return { addedCount, updatedCount, items, engineUsed };
  });

  const extractMemoriesFromRun: PivotMemorySkillServiceShape["extractMemoriesFromRun"] = Effect.fn(
    "PivotMemorySkillService.extractMemoriesFromRun",
  )(function* (threadId, runId) {
    const threads = yield* sql<{ readonly project_id: string }>`
          SELECT project_id
          FROM orchestration_v2_projection_threads
          WHERE thread_id = ${threadId}
          LIMIT 1
        `.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<{ readonly project_id: string }>));
    const projectId = threads[0]?.project_id ?? null;

    const msgs = yield* sql<{
      readonly message_id: string;
      readonly role: string;
      readonly message_text: string | null;
      readonly created_by: string | null;
    }>`
          SELECT
            message_id,
            role,
            json_extract(payload_json, '$.text') AS message_text,
            COALESCE(json_extract(payload_json, '$.createdBy'), 'user') AS created_by
          FROM orchestration_v2_projection_messages
          WHERE thread_id = ${threadId}
            AND run_id = ${runId}
          ORDER BY created_at ASC
        `.pipe(Effect.orElseSucceed(() => []));

    const userMsg = msgs.find(
      (m) => m.role === "user" && m.created_by === "user" && typeof m.message_text === "string",
    );
    if (!userMsg?.message_text) return projectId;
    const assistantMsgs = msgs.filter(
      (m) => m.role === "assistant" && typeof m.message_text === "string",
    );
    const lastAssistant = assistantMsgs[assistantMsgs.length - 1]?.message_text ?? "";

    yield* extractMemoriesFromTurn({
      projectId,
      threadId,
      messageId: userMsg.message_id,
      userPrompt: userMsg.message_text,
      assistantReply: lastAssistant,
    }).pipe(Effect.orElseSucceed(() => ({ addedCount: 0, updatedCount: 0 })));
    return projectId;
  });

  const getProjectRules: PivotMemorySkillServiceShape["getProjectRules"] = Effect.fn(
    "PivotMemorySkillService.getProjectRules",
  )(function* (input) {
    const root = yield* validateAuthorizedProjectCwd(input.projectCwd, input.projectId);
    const filenames = ["AGENTS.md", "CLAUDE.md"] as const;
    const files: Array<PivotMemoryRuleFile> = [];
    for (const filename of filenames) {
      const filePath = path.join(root, filename);
      const exists = yield* fs.exists(filePath).pipe(Effect.orElseSucceed(() => false));
      const content = exists
        ? yield* fs.readFileString(filePath).pipe(Effect.orElseSucceed(() => ""))
        : "";
      files.push({ filename, path: filePath, exists, content });
    }
    return { files };
  });

  const syncProjectRules: PivotMemorySkillServiceShape["syncProjectRules"] = Effect.fn(
    "PivotMemorySkillService.syncProjectRules",
  )(function* (input) {
    const root = yield* validateAuthorizedProjectCwd(input.projectCwd, input.projectId);
    if (input.direction === "import_from_agents_md") {
      const { files } = yield* getProjectRules({
        projectId: input.projectId,
        projectCwd: input.projectCwd,
      });
      const candidates: Array<CandidateMemoryDraft> = [];
      for (const file of files) {
        if (!file.exists || !file.content.trim()) continue;
        // Ignore managed export section to avoid self-reimporting.
        const cleaned = file.content.replace(
          new RegExp(`${MANAGED_RULES_START}[\\s\\S]*?${MANAGED_RULES_END}`, "g"),
          "",
        );
        for (const line of cleaned.split(/\r?\n/)) {
          const bullet = line.match(/^\s*[-*]\s+(.+)$/);
          const text = bullet?.[1]?.trim() ?? "";
          if (text.length < 10 || text.length > 260) continue;
          candidates.push({
            scope: "project",
            tier: "L2_project",
            category: "constraint",
            title: clampChars(text.replace(/^\*\*([^*]+)\*\*[：:\s]*/, "$1 "), 36),
            content: text,
            confidence: 0.95,
            status: "active",
            pinned: true,
          });
          if (candidates.length >= 12) break;
        }
      }
      const res = yield* upsertDistilledCandidates(candidates, {
        projectId: input.projectId,
        threadId: `rules:${input.projectId}`,
        messageId: null,
      });
      return {
        importedCount: res.addedCount + res.updatedCount,
        exportedPath: null,
      };
    }

    // export_to_agents_md: write active L2_project memories + progressive log pointer into AGENTS.md & CLAUDE.md
    const memories = yield* store.listMemories({
      projectId: input.projectId,
      scope: "project",
      status: "active",
    });
    const projectRules = memories.filter((m) => m.tier === "L2_project");
    const indexPath = path.join(root, "docs", "project-log", "INDEX.md");
    const hasProjectLogIndex = yield* fs.exists(indexPath).pipe(Effect.orElseSucceed(() => false));
    const synced = yield* syncWorkspaceAgentsAndClaudeMd({
      fs,
      path,
      workspaceRoot: root,
      projectRules,
      hasProjectLogIndex,
    }).pipe(Effect.mapError((cause) => toError("Failed to write AGENTS.md", cause)));
    return {
      importedCount: 0,
      exportedPath: synced?.agentsPath ?? path.join(root, "AGENTS.md"),
    };
  });

  interface DiscoveredExternalMemoryDraft {
    readonly sourceAgent: PivotMemorySourceAgent;
    readonly sourceLabel: string;
    readonly sourceDir: string;
    readonly sourcePath: string;
    readonly dedupeKey: string;
    readonly scope: PivotMemoryScope;
    readonly tier: PivotMemoryTier;
    readonly category: PivotMemoryCategory;
    readonly projectName: string | null;
    readonly title: string;
    readonly content: string;
    readonly recordedAt: string;
    readonly pinned: boolean;
  }

  const collectExternalMemoryCandidates = Effect.fn(
    "PivotMemorySkillService.collectExternalMemoryCandidates",
  )(function* (projectCwd?: string | null) {
    const home = yield* resolveUserHome;
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const existingAll = yield* store.listMemories({ includeAllProjects: true });
    const existingSourcePaths = new Set(
      existingAll.map((m) => m.sourcePath).filter((p): p is string => Boolean(p)),
    );

    const drafts: Array<DiscoveredExternalMemoryDraft> = [];
    const seenDedupeKeys = new Set<string>();
    const sourceCounts = new Map<string, PivotMemoryExternalSourceStat>();
    const existingCheckPool = existingAll.map((item) => ({
      title: item.title.toLowerCase(),
      grams: extractBigrams(`${item.title} ${item.content.slice(0, 600)}`),
    }));
    const isAlreadyImportedInDb = (title: string, content: string): boolean => {
      const lowerTitle = title.toLowerCase();
      const candGrams = extractBigrams(`${title} ${content.slice(0, 600)}`);
      return existingCheckPool.some(
        (ex) => ex.title === lowerTitle || jaccardSimilarity(ex.grams, candGrams) >= 0.78,
      );
    };

    const bumpSourceStat = (agent: PivotMemorySourceAgent, label: string, dirPath: string) => {
      const key = `${agent}:${dirPath}`;
      const prev = sourceCounts.get(key);
      sourceCounts.set(key, {
        agent,
        label,
        path: dirPath,
        fileCount: (prev?.fileCount ?? 0) + 1,
      });
    };

    const readFileMtimeIso = (filePath: string) =>
      fs.stat(filePath).pipe(
        Effect.map((stat) =>
          Option.match(stat.mtime, {
            onNone: () => nowIso,
            onSome: (d) =>
              Option.match(DateTime.make(d), {
                onNone: () => nowIso,
                onSome: (dt) => DateTime.formatIso(dt),
              }),
          }),
        ),
        Effect.orElseSucceed(() => nowIso),
      );

    // 1. Codex rollout summaries (memories_v2 preferred over memories v1, deduplicated)
    const codexRolloutDirs: ReadonlyArray<{ readonly dir: string; readonly label: string }> = [
      {
        dir: path.join(home, ".codex", "memories_v2", "rollout_summaries"),
        label: "Codex v2 工作记忆",
      },
      {
        dir: path.join(home, ".codex", "memories", "rollout_summaries"),
        label: "Codex v1 工作记忆",
      },
    ];

    for (const source of codexRolloutDirs) {
      const exists = yield* fs.exists(source.dir).pipe(Effect.orElseSucceed(() => false));
      if (!exists) continue;
      const entries = yield* fs
        .readDirectory(source.dir)
        .pipe(Effect.orElseSucceed(() => [] as Array<string>));
      for (const entry of entries) {
        if (entry.startsWith(".") || !entry.toLowerCase().endsWith(".md")) continue;
        const filePath = path.join(source.dir, entry);
        if (existingSourcePaths.has(filePath)) continue;
        const raw = yield* fs.readFileString(filePath).pipe(Effect.orElseSucceed(() => ""));
        if (!raw.trim()) continue;
        const mtimeIso = yield* readFileMtimeIso(filePath);
        const parsed = parseRolloutSummaryMetadata(raw, entry, mtimeIso);
        if (seenDedupeKeys.has(parsed.dedupeKey)) continue;
        seenDedupeKeys.add(parsed.dedupeKey);
        bumpSourceStat("codex", source.label, source.dir);
        drafts.push({
          sourceAgent: "codex",
          sourceLabel: source.label,
          sourceDir: source.dir,
          sourcePath: filePath,
          dedupeKey: parsed.dedupeKey,
          scope: "global",
          tier: "L3_episodic",
          category: parsed.category,
          projectName: parsed.projectName,
          title: parsed.title,
          content: parsed.body,
          recordedAt: parsed.recordedAt,
          pinned: false,
        });
      }
    }

    // 2. Codex global preference & tips summary (memory_summary.md)
    const codexSummaryFiles = [
      path.join(home, ".codex", "memories", "memory_summary.md"),
      path.join(home, ".codex", "memories_v2", "memory_summary.md"),
    ];
    for (const summaryPath of codexSummaryFiles) {
      const exists = yield* fs.exists(summaryPath).pipe(Effect.orElseSucceed(() => false));
      if (!exists) continue;
      const raw = yield* fs.readFileString(summaryPath).pipe(Effect.orElseSucceed(() => ""));
      if (!raw.trim()) continue;
      const mtimeIso = yield* readFileMtimeIso(summaryPath);
      const items = parseCodexMemorySummaryMarkdown(raw, summaryPath, mtimeIso);
      for (const item of items) {
        const dedupeKey = `codex-tip:${item.content.toLowerCase().slice(0, 96)}`;
        if (existingSourcePaths.has(item.sourcePath) || seenDedupeKeys.has(dedupeKey)) continue;
        seenDedupeKeys.add(dedupeKey);
        bumpSourceStat("codex", "Codex 个人偏好与准则", summaryPath);
        drafts.push({
          sourceAgent: "codex",
          sourceLabel: "Codex 个人偏好与准则",
          sourceDir: summaryPath,
          sourcePath: item.sourcePath,
          dedupeKey,
          scope: "global",
          tier: "L1_global",
          category: item.category,
          projectName: null,
          title: item.title,
          content: item.content,
          recordedAt: item.recordedAt,
          pinned: item.category === "constraint",
        });
      }
    }

    // 3. Claude global & per-project memory MD files (~/.claude/CLAUDE.md, ~/.claude/projects/*/memory/*.md)
    const claudeMemoryCandidates: Array<{
      readonly filePath: string;
      readonly label: string;
      readonly dirPath: string;
      readonly projectName: string | null;
    }> = [];
    const globalClaudeMd = path.join(home, ".claude", "CLAUDE.md");
    if (yield* fs.exists(globalClaudeMd).pipe(Effect.orElseSucceed(() => false))) {
      claudeMemoryCandidates.push({
        filePath: globalClaudeMd,
        label: "Claude 全局指令",
        dirPath: globalClaudeMd,
        projectName: null,
      });
    }
    const claudeProjectsDir = path.join(home, ".claude", "projects");
    if (yield* fs.exists(claudeProjectsDir).pipe(Effect.orElseSucceed(() => false))) {
      const projDirs = yield* fs
        .readDirectory(claudeProjectsDir)
        .pipe(Effect.orElseSucceed(() => [] as Array<string>));
      for (const projDirName of projDirs) {
        if (projDirName.startsWith(".")) continue;
        const memDir = path.join(claudeProjectsDir, projDirName, "memory");
        if (!(yield* fs.exists(memDir).pipe(Effect.orElseSucceed(() => false)))) continue;
        const memFiles = yield* fs
          .readDirectory(memDir)
          .pipe(Effect.orElseSucceed(() => [] as Array<string>));
        const inferredProj = projDirName.split(/[-_]+/).filter(Boolean).pop() ?? projDirName;
        for (const f of memFiles) {
          if (f.startsWith(".") || !f.toLowerCase().endsWith(".md")) continue;
          claudeMemoryCandidates.push({
            filePath: path.join(memDir, f),
            label: "Claude 项目记忆",
            dirPath: memDir,
            projectName: inferredProj,
          });
        }
      }
    }
    for (const cand of claudeMemoryCandidates) {
      if (existingSourcePaths.has(cand.filePath)) continue;
      const raw = yield* fs.readFileString(cand.filePath).pipe(Effect.orElseSucceed(() => ""));
      if (!raw.trim()) continue;
      const mtimeIso = yield* readFileMtimeIso(cand.filePath);
      const baseName = path.basename(cand.filePath, ".md");
      const parsedDoc = parseSkillDocument(raw, baseName);
      const body = parsedDoc.body || raw.trim();
      const title = clampChars(parsedDoc.name || baseName.replace(/[_-]+/g, " "), 64);
      const dedupeKey = `claude:${cand.filePath}`;
      seenDedupeKeys.add(dedupeKey);
      bumpSourceStat("claude", cand.label, cand.dirPath);
      drafts.push({
        sourceAgent: "claude",
        sourceLabel: cand.label,
        sourceDir: cand.dirPath,
        sourcePath: cand.filePath,
        dedupeKey,
        scope: "global",
        tier: cand.projectName ? "L3_episodic" : "L1_global",
        category: classifyMemoryCategoryFromText(title, body),
        projectName: cand.projectName,
        title,
        content: clampChars(body, 16_000),
        recordedAt: mtimeIso,
        pinned: false,
      });
    }

    // 4. Antigravity / Gemini memories (~/.gemini/GEMINI.md, ~/.gemini/config/memories/*.md)
    const antigravityDirs = [
      { dir: path.join(home, ".gemini", "config", "memories"), label: "Antigravity 记忆" },
    ];
    const geminiMdPath = path.join(home, ".gemini", "GEMINI.md");
    if (
      !existingSourcePaths.has(geminiMdPath) &&
      (yield* fs.exists(geminiMdPath).pipe(Effect.orElseSucceed(() => false)))
    ) {
      const raw = yield* fs.readFileString(geminiMdPath).pipe(Effect.orElseSucceed(() => ""));
      if (raw.trim()) {
        const mtimeIso = yield* readFileMtimeIso(geminiMdPath);
        bumpSourceStat("antigravity", "Gemini 全局指令", geminiMdPath);
        drafts.push({
          sourceAgent: "antigravity",
          sourceLabel: "Gemini 全局指令",
          sourceDir: geminiMdPath,
          sourcePath: geminiMdPath,
          dedupeKey: `antigravity:${geminiMdPath}`,
          scope: "global",
          tier: "L1_global",
          category: "constraint",
          projectName: null,
          title: "Gemini 全局规则 (GEMINI.md)",
          content: clampChars(raw.trim(), 16_000),
          recordedAt: mtimeIso,
          pinned: true,
        });
      }
    }
    for (const agDir of antigravityDirs) {
      if (!(yield* fs.exists(agDir.dir).pipe(Effect.orElseSucceed(() => false)))) continue;
      const files = yield* fs
        .readDirectory(agDir.dir)
        .pipe(Effect.orElseSucceed(() => [] as Array<string>));
      for (const f of files) {
        if (f.startsWith(".") || !f.toLowerCase().endsWith(".md")) continue;
        const filePath = path.join(agDir.dir, f);
        if (existingSourcePaths.has(filePath)) continue;
        const raw = yield* fs.readFileString(filePath).pipe(Effect.orElseSucceed(() => ""));
        if (!raw.trim()) continue;
        const mtimeIso = yield* readFileMtimeIso(filePath);
        const parsedDoc = parseSkillDocument(raw, path.basename(f, ".md"));
        const body = parsedDoc.body || raw.trim();
        bumpSourceStat("antigravity", agDir.label, agDir.dir);
        drafts.push({
          sourceAgent: "antigravity",
          sourceLabel: agDir.label,
          sourceDir: agDir.dir,
          sourcePath: filePath,
          dedupeKey: `antigravity:${filePath}`,
          scope: "global",
          tier: "L3_episodic",
          category: classifyMemoryCategoryFromText(parsedDoc.name, body),
          projectName: null,
          title: clampChars(parsedDoc.name, 64),
          content: clampChars(body, 16_000),
          recordedAt: mtimeIso,
          pinned: false,
        });
      }
    }

    // 5. Optional active workspace memory folder (.claude/memory/*.md)
    if (projectCwd && projectCwd.trim().length > 0) {
      const resolvedProj = path.resolve(projectCwd);
      const projName = path.basename(resolvedProj);
      const wsMemDir = path.join(resolvedProj, ".claude", "memory");
      if (yield* fs.exists(wsMemDir).pipe(Effect.orElseSucceed(() => false))) {
        const files = yield* fs
          .readDirectory(wsMemDir)
          .pipe(Effect.orElseSucceed(() => [] as Array<string>));
        for (const f of files) {
          if (f.startsWith(".") || !f.toLowerCase().endsWith(".md")) continue;
          const filePath = path.join(wsMemDir, f);
          if (existingSourcePaths.has(filePath)) continue;
          const raw = yield* fs.readFileString(filePath).pipe(Effect.orElseSucceed(() => ""));
          if (!raw.trim()) continue;
          const mtimeIso = yield* readFileMtimeIso(filePath);
          const parsedDoc = parseSkillDocument(raw, path.basename(f, ".md"));
          const body = parsedDoc.body || raw.trim();
          bumpSourceStat("project_file", "项目目录记忆 (.claude/memory)", wsMemDir);
          drafts.push({
            sourceAgent: "project_file",
            sourceLabel: "项目目录记忆 (.claude/memory)",
            sourceDir: wsMemDir,
            sourcePath: filePath,
            dedupeKey: `project_file:${filePath}`,
            scope: "project",
            tier: "L3_episodic",
            category: classifyMemoryCategoryFromText(parsedDoc.name, body),
            projectName: projName,
            title: clampChars(parsedDoc.name, 64),
            content: clampChars(body, 16_000),
            recordedAt: mtimeIso,
            pinned: false,
          });
        }
      }
    }

    const finalDrafts = drafts.filter((d) => !isAlreadyImportedInDb(d.title, d.content));
    const dedupedSources = new Map<string, PivotMemoryExternalSourceStat>();
    for (const d of finalDrafts) {
      const key = `${d.sourceAgent}:${d.sourceDir}`;
      const prev = dedupedSources.get(key);
      dedupedSources.set(key, {
        agent: d.sourceAgent,
        label: d.sourceLabel,
        path: d.sourceDir,
        fileCount: (prev?.fileCount ?? 0) + 1,
      });
    }
    void sourceCounts;

    return {
      drafts: finalDrafts,
      alreadyImportedCount: existingSourcePaths.size,
      sources: Array.from(dedupedSources.values()),
    };
  });

  const scanExternalMemories: PivotMemorySkillServiceShape["scanExternalMemories"] = Effect.fn(
    "PivotMemorySkillService.scanExternalMemories",
  )(function* (input) {
    const scan = yield* collectExternalMemoryCandidates(input?.projectCwd ?? null);
    return {
      availableCount: scan.drafts.length,
      alreadyImportedCount: scan.alreadyImportedCount,
      sources: scan.sources,
    };
  });

  const importExternalMemories: PivotMemorySkillServiceShape["importExternalMemories"] = Effect.fn(
    "PivotMemorySkillService.importExternalMemories",
  )(function* (input) {
    const lang = resolveTargetLanguage(input.locale);
    const scan = yield* collectExternalMemoryCandidates(input.projectCwd ?? null);
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const existingAll = yield* store.listMemories({ includeAllProjects: true });

    // Fast enrichment: warm Qwen3-4B up to 3 batches (24 newest entries) + heuristic fallback for bulk MD docs
    const enrichedByKey = new Map<
      string,
      { readonly summary: string; readonly tags: Array<string> }
    >();
    let engineUsed = "heuristic";
    const allowColdStart = scan.drafts.length <= 25;
    const endpoint = yield* resolveReadyLocalEndpoint(allowColdStart);
    if (endpoint && scan.drafts.length > 0) {
      const llmStarted = DateTime.toEpochMillis(yield* DateTime.now);
      const MAX_IMPORT_LLM_MS = 22_000;
      const LLM_BATCH_SIZE = 8;
      const maxLlmDocs = Math.min(scan.drafts.length, 24);
      for (let i = 0; i < maxLlmDocs; i += LLM_BATCH_SIZE) {
        if (DateTime.toEpochMillis(yield* DateTime.now) - llmStarted > MAX_IMPORT_LLM_MS) break;
        const batch = scan.drafts.slice(i, i + LLM_BATCH_SIZE);
        const batchMap = yield* Effect.promise(() =>
          enrichMemorySummariesBatchWithLocalLlm(
            endpoint,
            batch.map((d) => ({
              key: d.dedupeKey,
              title: d.title,
              projectName: d.projectName,
              content: d.content,
            })),
            lang,
          ),
        );
        if (batchMap.size > 0) {
          engineUsed = `local:${endpoint.preset}`;
          for (const [k, v] of batchMap.entries()) {
            enrichedByKey.set(k, v);
          }
        }
      }
    }

    const existingContentGrams = existingAll.map((item) => ({
      title: item.title.toLowerCase(),
      grams: extractBigrams(`${item.title} ${item.content.slice(0, 600)}`),
    }));

    let importedCount = 0;
    let skippedCount = 0;
    const agentCounts = new Map<PivotMemorySourceAgent, number>();
    const sourcesScanned = Array.from(new Set(scan.sources.map((s) => s.path)));

    for (const draft of scan.drafts) {
      const candGrams = extractBigrams(`${draft.title} ${draft.content.slice(0, 600)}`);
      const isDup = existingContentGrams.some(
        (ex) =>
          ex.title === draft.title.toLowerCase() || jaccardSimilarity(ex.grams, candGrams) >= 0.78,
      );
      if (isDup) {
        skippedCount += 1;
        continue;
      }

      const heuristicMeta = inferHeuristicMemoryMetadata({
        title: draft.title,
        content: draft.content,
        projectName: draft.projectName,
        category: draft.category,
        locale: input.locale,
      });
      const fromLlm = enrichedByKey.get(draft.dedupeKey);
      const summary =
        fromLlm && matchesTargetLocaleScript(fromLlm.summary, lang.code)
          ? fromLlm.summary
          : heuristicMeta.summary;
      const mergedTags = Array.from(
        new Set([
          ...(draft.projectName ? [draft.projectName] : []),
          ...(fromLlm?.tags ?? []),
          ...heuristicMeta.tags,
        ]),
      ).slice(0, 4);

      const memoryDraft: PivotMemoryItem = {
        id: `mem-${yield* random.uuidV4()}`,
        scope: draft.scope,
        projectId: draft.scope === "project" ? (input.projectId ?? null) : null,
        projectName: draft.projectName,
        tier: draft.tier,
        category: draft.category,
        title: draft.title,
        summary,
        content: draft.content,
        tags: mergedTags,
        status: "active",
        pinned: draft.pinned,
        confidence: 0.92,
        sourceAgent: draft.sourceAgent,
        sourcePath: draft.sourcePath,
        archivePath: null,
        sourceThreadId: null,
        sourceMessageId: null,
        distilledFromIds: [],
        promotedSkillName: null,
        hitCount: 0,
        lastUsedAt: null,
        recordedAt: draft.recordedAt,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const archivePath = yield* writeMemoryArchiveFile(memoryDraft);
      const savedItem: PivotMemoryItem = { ...memoryDraft, archivePath };
      yield* store.upsertMemory(savedItem);

      existingContentGrams.push({ title: draft.title.toLowerCase(), grams: candGrams });
      importedCount += 1;
      agentCounts.set(draft.sourceAgent, (agentCounts.get(draft.sourceAgent) ?? 0) + 1);
    }

    return {
      importedCount,
      skippedCount,
      sourcesScanned,
      engineUsed,
      bySourceAgent: Array.from(agentCounts.entries()).map(([agent, count]) => ({
        agent,
        count,
      })),
    };
  });

  const distillMemories: PivotMemorySkillServiceShape["distillMemories"] = Effect.fn(
    "PivotMemorySkillService.distillMemories",
  )(function* (input) {
    const lang = resolveTargetLanguage(input.locale);
    const allMemories = yield* store.listMemories({ includeAllProjects: true });
    const alreadyDistilledIds = new Set<string>();
    for (const m of allMemories) {
      for (const srcId of m.distilledFromIds) {
        alreadyDistilledIds.add(srcId);
      }
    }

    const sourcePool = allMemories
      .filter(
        (m) =>
          m.status === "active" &&
          !alreadyDistilledIds.has(m.id) &&
          (m.category === "fact" || m.category === "pitfall" || m.category === "decision") &&
          (!input.projectId || m.projectId === input.projectId || m.projectId === null),
      )
      .slice(0, input.limit ?? 24);

    if (sourcePool.length === 0) {
      return {
        createdCount: 0,
        updatedCount: 0,
        analyzedCount: 0,
        engineUsed: "heuristic",
        items: allMemories,
      };
    }

    const endpoint = yield* resolveReadyLocalEndpoint(true);
    let engineUsed = "heuristic";
    let drafts: Array<DistilledExperienceDraft> = [];
    if (endpoint) {
      const llmDrafts = yield* Effect.promise(() =>
        distillMemoriesBatchWithLocalLlm(endpoint, sourcePool, lang),
      );
      if (llmDrafts && llmDrafts.length > 0) {
        engineUsed = `local:${endpoint.preset}`;
        drafts = llmDrafts;
      }
    }
    if (drafts.length === 0) {
      drafts = distillHeuristicMemoryDrafts(sourcePool, input.locale);
    }

    const nowIso = DateTime.formatIso(yield* DateTime.now);
    let createdCount = 0;
    let updatedCount = 0;

    for (const draft of drafts) {
      const candGrams = extractBigrams(`${draft.title} ${draft.content}`);
      const duplicate = allMemories.find(
        (ex) => jaccardSimilarity(candGrams, extractBigrams(`${ex.title} ${ex.content}`)) >= 0.55,
      );
      if (duplicate) {
        const mergedFrom = Array.from(
          new Set([...duplicate.distilledFromIds, ...draft.distilledFromIds]),
        );
        const updatedDraft: PivotMemoryItem = {
          ...duplicate,
          summary: draft.summary || duplicate.summary,
          tags: Array.from(new Set([...duplicate.tags, ...draft.tags])).slice(0, 4),
          distilledFromIds: mergedFrom,
          updatedAt: nowIso,
        };
        const archivePath = yield* writeMemoryArchiveFile(updatedDraft);
        yield* store.upsertMemory({ ...updatedDraft, archivePath });
        updatedCount += 1;
      } else {
        const memDraft: PivotMemoryItem = {
          id: `mem-${yield* random.uuidV4()}`,
          scope: draft.scope,
          projectId: draft.projectId,
          projectName: draft.projectName,
          tier: draft.tier,
          category: draft.category,
          title: draft.title,
          summary: draft.summary,
          content: draft.content,
          tags: draft.tags,
          status: "pending",
          pinned: false,
          confidence: 0.86,
          sourceAgent: "pivot",
          sourcePath: null,
          archivePath: null,
          sourceThreadId: null,
          sourceMessageId: null,
          distilledFromIds: draft.distilledFromIds,
          promotedSkillName: null,
          hitCount: 0,
          lastUsedAt: null,
          recordedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        const archivePath = yield* writeMemoryArchiveFile(memDraft);
        const savedItem: PivotMemoryItem = { ...memDraft, archivePath };
        yield* store.upsertMemory(savedItem);
        createdCount += 1;
      }
    }

    const refreshed = yield* listMemories({
      projectId: input.projectId ?? null,
      includeAllProjects: true,
    });
    return {
      createdCount,
      updatedCount,
      analyzedCount: sourcePool.length,
      engineUsed,
      items: refreshed,
    };
  });

  const promoteMemoryToSkill: PivotMemorySkillServiceShape["promoteMemoryToSkill"] = Effect.fn(
    "PivotMemorySkillService.promoteMemoryToSkill",
  )(function* (input) {
    const memory = yield* store.getMemory(input.memoryId);
    if (!memory) {
      return yield* new PivotMemorySkillError({
        message: `Memory not found: ${input.memoryId}`,
      });
    }

    const draft = buildSkillDraftFromMemory(memory, input.skillName, input.locale);
    const effectiveScope: PivotSkillScope =
      input.scope ?? (memory.scope === "project" && input.projectCwd ? "project" : "global");

    const savedSkill = yield* skillRegistry.saveSkill({
      name: draft.name,
      description: draft.description,
      scope: effectiveScope,
      projectId: effectiveScope === "project" ? (input.projectId ?? memory.projectId) : null,
      projectCwd: effectiveScope === "project" ? (input.projectCwd ?? null) : null,
      body: draft.body,
      enabled: true,
      autoMatch: true,
      tags: draft.tags,
    });

    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const updatedDraft: PivotMemoryItem = {
      ...memory,
      promotedSkillName: savedSkill.name,
      updatedAt: nowIso,
    };
    const archivePath = yield* writeMemoryArchiveFile(updatedDraft);
    const updatedMemory: PivotMemoryItem = { ...updatedDraft, archivePath };
    yield* store.upsertMemory(updatedMemory);

    return {
      skill: savedSkill,
      memory: updatedMemory,
      engineUsed: "heuristic",
    };
  });

  const { buildTurnInjection, recallPreview } = makePivotTurnContextInjector({
    fs,
    path,
    sql,
    store,
    devlogStore,
    listSkills,
    resolveReadyLocalEndpoint,
  });

  const { getCuratorStatus, updateCuratorConfig, runExperienceCurator } = makePivotMemoryCurator({
    random,
    store,
    curationSemaphore,
    maybeLocalRuntime,
    maybeTextGeneration,
    maybeProviderInstances,
    maybeServerSettings,
    resolveUserHome,
    resolveReadyLocalEndpoint,
    listSkills,
    saveSkill,
    listMemories,
    writeMemoryArchiveFile,
  });

  return PivotMemorySkillService.of({
    listSkills,
    listAsServerProviderSkills,
    saveSkill,
    deleteSkill,
    toggleSkill,
    importExternalSkills,
    enrichSkills,
    syncSkillSymlinks,
    listMemories,
    saveMemory,
    updateMemoryStatus,
    deleteMemory,
    extractProjectMemories,
    getProjectRules,
    syncProjectRules,
    scanExternalMemories,
    importExternalMemories,
    distillMemories,
    promoteMemoryToSkill,
    recallPreview,
    getCuratorStatus,
    updateCuratorConfig,
    runExperienceCurator,
    buildTurnInjection,
    extractMemoriesFromTurn,
    extractMemoriesFromRun,
  });
});

export const listGlobalServerProviderSkillsFallback = Effect.fn(
  "PivotMemorySkillService.listGlobalServerProviderSkillsFallback",
)(function* (input: {
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly homeDir: string;
}) {
  const globalRoot = input.path.join(input.homeDir, ".t3", "skills");
  const exists = yield* input.fs.exists(globalRoot).pipe(Effect.orElseSucceed(() => false));
  if (!exists) return [] as Array<ServerProviderSkill>;
  const entries = yield* input.fs
    .readDirectory(globalRoot)
    .pipe(Effect.orElseSucceed(() => [] as Array<string>));
  const seen = new Set<string>();
  const skills: Array<ServerProviderSkill> = [];
  for (const entry of entries) {
    if (entry.startsWith(".")) continue;
    const skillDir = input.path.join(globalRoot, entry);
    const stat = yield* input.fs.stat(skillDir).pipe(Effect.orElseSucceed(() => null));
    if (!stat || stat.type !== "Directory") continue;
    const skillFile = input.path.join(skillDir, "SKILL.md");
    const hasSkillMd = yield* input.fs.exists(skillFile).pipe(Effect.orElseSucceed(() => false));
    if (!hasSkillMd) continue;
    const raw = yield* input.fs.readFileString(skillFile).pipe(Effect.orElseSucceed(() => ""));
    const parsed = parseSkillDocument(raw, entry);
    const name = sanitizeSkillSlug(parsed.name || entry);
    if (seen.has(name)) continue;
    seen.add(name);
    skills.push({
      name,
      path: skillFile,
      description: parsed.description || name,
      scope: "personal",
      enabled: true,
      userInvocable: true,
    });
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
});

const makePivotMemorySkillService = makePivotMemorySkillServiceWithConfig();

export const PivotMemorySkillServiceLive = Layer.effect(
  PivotMemorySkillService,
  makePivotMemorySkillService,
).pipe(Layer.provide(SecureRandom.layerWebCrypto));

export const makePivotMemorySkillServiceLayer = (config?: PivotMemorySkillServiceConfig) =>
  Layer.effect(PivotMemorySkillService, makePivotMemorySkillServiceWithConfig(config)).pipe(
    Layer.provide(SecureRandom.layerWebCrypto),
  );
