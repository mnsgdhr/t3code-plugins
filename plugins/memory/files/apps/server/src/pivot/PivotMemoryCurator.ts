import {
  isProviderAvailable,
  isProviderTextGenerationCapable,
  type ModelSelection,
  type PivotCuratorDecisionRecord,
  type PivotCuratorRun,
  type PivotCuratorSelectionMode,
  type PivotCuratorTrigger,
  type PivotMemoryItem,
  type PivotMemoryScope,
  PivotMemorySkillError,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Semaphore from "effect/Semaphore";

import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { postLocalChatCompletion } from "./LocalLlmClient.ts";
import {
  type LocalRouterRuntimeServiceShape,
  type RunningLocalRouterEndpoint,
} from "./LocalRouterRuntimeService.ts";
import {
  buildCuratorEvaluationPrompt,
  buildSkillDraftFromMemory,
  clampChars,
  type CuratorEvaluationOutput,
  evaluateCandidatesHeuristicCurator,
  parseCuratorLlmOutput,
  resolveTargetLanguage,
  scoreCuratorModelStrength,
} from "./PivotMemorySkillHeuristics.ts";
import { type PivotMemorySkillServiceShape } from "./PivotMemorySkillService.ts";
import {
  type PivotCuratorConfigRow,
  type PivotMemorySkillStoreShape,
} from "./PivotMemorySkillStore.ts";
import {
  getSmartRouterQuotaCooldown,
  isUsageLimitErrorMessage,
  recordSmartRouterQuotaExhausted,
} from "./SmartRouterQuotaTracker.ts";
import { extractGlobalSmartRouterPolicy } from "./SmartRouterResolver.ts";

export interface PivotMemoryCuratorDeps {
  readonly random: SecureRandom.SecureRandom["Service"];
  readonly store: PivotMemorySkillStoreShape;
  readonly curationSemaphore: Semaphore.Semaphore;
  readonly maybeLocalRuntime: Option.Option<LocalRouterRuntimeServiceShape>;
  readonly maybeTextGeneration: Option.Option<TextGeneration.TextGeneration["Service"]>;
  readonly maybeProviderInstances: Option.Option<
    ProviderInstanceRegistry.ProviderInstanceRegistry["Service"]
  >;
  readonly maybeServerSettings: Option.Option<ServerSettings.ServerSettingsService["Service"]>;
  readonly resolveUserHome: Effect.Effect<string>;
  readonly resolveReadyLocalEndpoint: (
    allowColdStart: boolean,
  ) => Effect.Effect<RunningLocalRouterEndpoint | null>;
  readonly listSkills: PivotMemorySkillServiceShape["listSkills"];
  readonly saveSkill: PivotMemorySkillServiceShape["saveSkill"];
  readonly listMemories: PivotMemorySkillServiceShape["listMemories"];
  readonly writeMemoryArchiveFile: (
    item: PivotMemoryItem,
  ) => Effect.Effect<string, PivotMemorySkillError>;
}

export function makePivotMemoryCurator(deps: PivotMemoryCuratorDeps) {
  const {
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
  } = deps;

  const readCuratorConfigRow = Effect.fn("PivotMemorySkillService.readCuratorConfigRow")(
    function* () {
      const stored = yield* store.getCuratorConfig();
      if (stored) return stored;
      const nowIso = DateTime.formatIso(yield* DateTime.now);
      return {
        configId: "default",
        autoCurateEnabled: true,
        autoPromoteSkills: false,
        selectionMode: "auto_strongest" as const,
        providerInstanceId: null,
        modelSlug: null,
        updatedAt: nowIso,
      } satisfies PivotCuratorConfigRow;
    },
  );

  interface CuratorCandidate {
    readonly modelSelection: ModelSelection;
    readonly agentLabel: string;
    readonly providerId: string;
    readonly driver: string;
    readonly modelSlug: string;
    readonly exhausted: boolean;
  }

  const resolveCuratorCandidates = Effect.fn("PivotMemorySkillService.resolveCuratorCandidates")(
    function* (configRow: PivotCuratorConfigRow) {
      if (Option.isSome(maybeProviderInstances)) {
        const instances = yield* maybeProviderInstances.value.listInstances;
        const snapshots = yield* Effect.forEach(
          instances,
          (instance) => instance.snapshot.getSnapshot,
          { concurrency: "unbounded" },
        );
        const readyProviders = snapshots.filter(
          (snap) =>
            snap.enabled &&
            snap.installed &&
            snap.auth.status !== "unauthenticated" &&
            snap.status !== "error" &&
            isProviderAvailable(snap) &&
            isProviderTextGenerationCapable(snap) &&
            snap.models.some((m) => m.supportsTextGeneration !== false),
        );
        const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
        const serverSettings = Option.isSome(maybeServerSettings)
          ? yield* maybeServerSettings.value.getSettings.pipe(Effect.orElseSucceed(() => null))
          : null;
        const routingPolicy = extractGlobalSmartRouterPolicy(serverSettings);

        const toCandidate = (
          provider: (typeof readyProviders)[number],
          model: (typeof readyProviders)[number]["models"][number],
        ): CuratorCandidate => {
          const providerName = provider.displayName || String(provider.driver);
          const quota = getSmartRouterQuotaCooldown(provider, model.slug, nowMs);
          return {
            modelSelection: {
              instanceId: provider.instanceId,
              model: model.slug,
            } satisfies ModelSelection,
            agentLabel: `${providerName} · ${model.name || model.slug}`,
            providerId: String(provider.instanceId),
            driver: String(provider.driver),
            modelSlug: model.slug,
            exhausted: quota.exhausted,
          };
        };

        const smartRouterPool: Array<CuratorCandidate> = [];
        const smartSeen = new Set<string>();
        if (routingPolicy?.enabled) {
          const prioritizedTargets = [
            routingPolicy.tiers.hard.primary,
            routingPolicy.tiers.hard.auxiliary,
            routingPolicy.tiers.standard.primary,
            routingPolicy.tiers.standard.auxiliary,
            routingPolicy.tiers.fast.primary,
            routingPolicy.tiers.fast.auxiliary,
            routingPolicy.tiers.cheap.primary,
            routingPolicy.tiers.cheap.auxiliary,
          ];
          for (const target of prioritizedTargets) {
            if (!target) continue;
            const provider = readyProviders.find(
              (p) => String(p.instanceId) === target.providerInstanceId,
            );
            if (!provider) continue;
            const model = target.model
              ? provider.models.find(
                  (m) => m.slug === target.model && m.supportsTextGeneration !== false,
                )
              : provider.models.find((m) => m.supportsTextGeneration !== false);
            if (!model) continue;
            const key = `${String(provider.instanceId)}::${model.slug}`;
            if (smartSeen.has(key)) continue;
            smartSeen.add(key);
            smartRouterPool.push(toCandidate(provider, model));
          }
        }
        const orderedSmartRouterPool = [
          ...smartRouterPool.filter((c) => !c.exhausted),
          ...smartRouterPool.filter((c) => c.exhausted),
        ];

        const scoredFallbackPool = readyProviders
          .flatMap((provider) =>
            provider.models
              .filter((model) => model.supportsTextGeneration !== false)
              .map((model) => ({
                candidate: toCandidate(provider, model),
                score: scoreCuratorModelStrength(
                  model.slug,
                  provider.displayName || String(provider.driver),
                ),
              })),
          )
          .toSorted((a, b) => {
            if (a.candidate.exhausted !== b.candidate.exhausted) {
              return a.candidate.exhausted ? 1 : -1;
            }
            return b.score - a.score;
          })
          .map((entry) => entry.candidate);

        const orderedCandidates: Array<CuratorCandidate> = [];
        const finalSeen = new Set<string>();
        const pushUnique = (cand: CuratorCandidate) => {
          const key = `${cand.providerId}::${cand.modelSlug}`;
          if (finalSeen.has(key)) return;
          finalSeen.add(key);
          orderedCandidates.push(cand);
        };

        if (
          configRow.selectionMode === "custom" &&
          configRow.providerInstanceId &&
          configRow.modelSlug
        ) {
          const customProvider = readyProviders.find(
            (p) => String(p.instanceId) === configRow.providerInstanceId,
          );
          const customModel = customProvider?.models.find(
            (m) => m.slug === configRow.modelSlug && m.supportsTextGeneration !== false,
          );
          if (customProvider && customModel) {
            pushUnique(toCandidate(customProvider, customModel));
          }
        }

        for (const cand of orderedSmartRouterPool) {
          pushUnique(cand);
        }
        for (const cand of scoredFallbackPool) {
          pushUnique(cand);
        }

        const primary = orderedCandidates[0];
        if (primary) {
          return {
            modelSelection: primary.modelSelection,
            agentLabel: primary.agentLabel,
            candidates: orderedCandidates as ReadonlyArray<CuratorCandidate>,
          };
        }
      }

      if (Option.isSome(maybeLocalRuntime)) {
        const runtime = maybeLocalRuntime.value;
        if (
          runtime.getActiveEndpointIfReady("qwen3-4b-instruct") ||
          runtime.isModelDownloaded("qwen3-4b-instruct")
        ) {
          return {
            modelSelection: null,
            agentLabel: "本地强模型 · qwen3-4b-instruct",
            candidates: [] as ReadonlyArray<CuratorCandidate>,
          };
        }
      }

      return {
        modelSelection: null,
        agentLabel: "规则感知评估引擎 (离线兜底)",
        candidates: [] as ReadonlyArray<CuratorCandidate>,
      };
    },
  );

  const resolveStrongestCuratorModel = Effect.fn(
    "PivotMemorySkillService.resolveStrongestCuratorModel",
  )(function* (configRow: PivotCuratorConfigRow) {
    return yield* resolveCuratorCandidates(configRow);
  });

  const getCuratorStatus: PivotMemorySkillServiceShape["getCuratorStatus"] = Effect.fn(
    "PivotMemorySkillService.getCuratorStatus",
  )(function* (input) {
    const configRow = yield* readCuratorConfigRow();
    const resolved = yield* resolveStrongestCuratorModel(configRow);
    const recentRuns = yield* store.listCuratorRuns(input?.limit ?? 8);
    return {
      config: {
        autoCurateEnabled: configRow.autoCurateEnabled,
        autoPromoteSkills: configRow.autoPromoteSkills,
        selectionMode: configRow.selectionMode,
        providerInstanceId: configRow.providerInstanceId,
        modelSlug: configRow.modelSlug,
        resolvedAgentLabel: resolved.agentLabel,
        updatedAt: configRow.updatedAt,
      },
      recentRuns,
    };
  });

  const updateCuratorConfig: PivotMemorySkillServiceShape["updateCuratorConfig"] = Effect.fn(
    "PivotMemorySkillService.updateCuratorConfig",
  )(function* (input) {
    const existing = yield* readCuratorConfigRow();
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const nextMode: PivotCuratorSelectionMode = input.selectionMode ?? existing.selectionMode;
    const nextRow: PivotCuratorConfigRow = {
      configId: "default",
      autoCurateEnabled: input.autoCurateEnabled ?? existing.autoCurateEnabled,
      autoPromoteSkills: input.autoPromoteSkills ?? existing.autoPromoteSkills,
      selectionMode: nextMode,
      providerInstanceId:
        nextMode === "auto_strongest"
          ? null
          : input.providerInstanceId !== undefined
            ? input.providerInstanceId
            : existing.providerInstanceId,
      modelSlug:
        nextMode === "auto_strongest"
          ? null
          : input.modelSlug !== undefined
            ? input.modelSlug
            : existing.modelSlug,
      updatedAt: nowIso,
    };
    yield* store.upsertCuratorConfig(nextRow);
    const resolved = yield* resolveStrongestCuratorModel(nextRow);
    return {
      autoCurateEnabled: nextRow.autoCurateEnabled,
      autoPromoteSkills: nextRow.autoPromoteSkills,
      selectionMode: nextRow.selectionMode,
      providerInstanceId: nextRow.providerInstanceId,
      modelSlug: nextRow.modelSlug,
      resolvedAgentLabel: resolved.agentLabel,
      updatedAt: nextRow.updatedAt,
    };
  });

  const runExperienceCurator: PivotMemorySkillServiceShape["runExperienceCurator"] = Effect.fn(
    "PivotMemorySkillService.runExperienceCurator",
  )(function* (input) {
    return yield* curationSemaphore.withPermits(1)(
      Effect.gen(function* () {
        const home = yield* resolveUserHome;
        const lang = resolveTargetLanguage(input.locale);
        const nowIso = DateTime.formatIso(yield* DateTime.now);
        const trigger: PivotCuratorTrigger = input.trigger ?? "manual";
        const configRow = yield* readCuratorConfigRow();
        const resolved = yield* resolveStrongestCuratorModel(configRow);

        const [existingSkills, allMemories, previousRuns] = yield* Effect.all([
          listSkills({
            projectId: input.projectId ?? null,
            projectCwd: input.projectCwd ?? null,
          }),
          store.listMemories({ includeAllProjects: true }),
          store.listCuratorRuns(20),
        ]);

        const alreadyAuditedSourceIds = new Set<string>();
        for (const mem of allMemories) {
          for (const srcId of mem.distilledFromIds) {
            alreadyAuditedSourceIds.add(srcId);
          }
        }
        for (const run of previousRuns) {
          for (const dec of run.decisions) {
            if (dec.action === "defer") continue;
            for (const srcId of dec.sourceMemoryIds) {
              alreadyAuditedSourceIds.add(srcId);
            }
          }
        }

        const pendingCandidates = allMemories.filter((m) => m.status === "pending");
        const maxRaw = input.limit ?? 8;
        const uncuratedActiveCandidates = allMemories
          .filter(
            (m) =>
              m.status === "active" &&
              !alreadyAuditedSourceIds.has(m.id) &&
              m.distilledFromIds.length === 0 &&
              (m.category === "fact" || m.category === "pitfall" || m.category === "decision") &&
              (!input.projectId || m.projectId === input.projectId || m.projectId === null),
          )
          .slice(0, maxRaw);

        const batchCap = Math.max(maxRaw, 12);
        const candidates: Array<PivotMemoryItem> = [];
        const candidateSeen = new Set<string>();
        for (const c of [...pendingCandidates, ...uncuratedActiveCandidates]) {
          if (candidateSeen.has(c.id)) continue;
          candidateSeen.add(c.id);
          candidates.push(c);
          if (candidates.length >= batchCap) break;
        }

        if (candidates.length === 0) {
          const emptyRun: PivotCuratorRun = {
            runId: `cur-${yield* random.uuidV4()}`,
            trigger,
            agentLabel: resolved.agentLabel,
            analyzedCount: 0,
            adoptedCount: 0,
            mergedCount: 0,
            rejectedCount: 0,
            promotedSkillCount: 0,
            summary:
              lang.code === "en"
                ? "No new pending or un-audited memories to evaluate right now."
                : "当前所有候选与历史记忆均已由经验审阅官评估完毕，暂无待裁决项。",
            decisions: [],
            createdAt: nowIso,
          };
          yield* store.insertCuratorRun(emptyRun);
          return { run: emptyRun, items: allMemories };
        }

        const existingActiveCore = allMemories.filter(
          (m) =>
            m.status === "active" &&
            !candidateSeen.has(m.id) &&
            (m.tier === "L1_global" || m.tier === "L2_project" || m.distilledFromIds.length > 0),
        );

        const cloudPrompt = buildCuratorEvaluationPrompt({
          lang,
          existingSkills,
          existingMemories: existingActiveCore,
          candidates,
          autoPromoteSkills: configRow.autoPromoteSkills,
          wrapInTranscriptionEnvelope: true,
        });
        const localPrompt = buildCuratorEvaluationPrompt({
          lang,
          existingSkills,
          existingMemories: existingActiveCore,
          candidates,
          autoPromoteSkills: configRow.autoPromoteSkills,
          wrapInTranscriptionEnvelope: false,
        });

        let evaluated: CuratorEvaluationOutput | null = null;
        let actualAgentLabel = resolved.agentLabel;
        const attemptErrors: Array<string> = [];

        // 1. Primary: Try Smart-Router preferred / strong configured Agents via TextGeneration with failover
        if (Option.isSome(maybeTextGeneration)) {
          const orderedToTry = resolved.candidates
            .filter((c) => !c.exhausted)
            .concat(resolved.candidates.filter((c) => c.exhausted))
            .slice(0, 3);
          const fallbackList =
            orderedToTry.length > 0
              ? orderedToTry
              : resolved.modelSelection
                ? [
                    {
                      modelSelection: resolved.modelSelection,
                      agentLabel: resolved.agentLabel,
                      providerId: String(resolved.modelSelection.instanceId),
                      driver: String(resolved.modelSelection.instanceId),
                      modelSlug: resolved.modelSelection.model,
                      exhausted: false,
                    },
                  ]
                : [];

          for (const candidate of fallbackList) {
            const llmOutcome = yield* maybeTextGeneration.value
              .generateTranscriptionPostProcessing({
                cwd: input.projectCwd || home,
                prompt: cloudPrompt,
                modelSelection: candidate.modelSelection,
              })
              .pipe(Effect.timeoutOption("75 seconds"), Effect.result);

            if (llmOutcome._tag === "Failure") {
              const errMsg =
                llmOutcome.failure instanceof Error
                  ? llmOutcome.failure.message
                  : String(llmOutcome.failure);
              attemptErrors.push(`${candidate.agentLabel}: ${clampChars(errMsg, 120)}`);
              if (isUsageLimitErrorMessage(errMsg)) {
                recordSmartRouterQuotaExhausted({
                  providerInstanceId: candidate.providerId,
                  driver: candidate.driver,
                  model: candidate.modelSlug,
                });
              }
              continue;
            }

            const llmReplyOpt = llmOutcome.success;
            if (Option.isNone(llmReplyOpt)) {
              attemptErrors.push(`${candidate.agentLabel}: 请求超时 (>75s)`);
              continue;
            }

            const rawTranscription = llmReplyOpt.value.transcription;
            if (rawTranscription) {
              const parsed = parseCuratorLlmOutput(rawTranscription, candidates, lang);
              if (parsed) {
                evaluated = parsed;
                actualAgentLabel = candidate.agentLabel;
                break;
              }
              attemptErrors.push(`${candidate.agentLabel}: 返回内容非合法裁决 JSON`);
            } else {
              attemptErrors.push(`${candidate.agentLabel}: 模型返回空响应`);
            }
          }
        } else {
          attemptErrors.push("TextGeneration 服务未就绪");
        }

        // 2. Secondary: Local Qwen3-4B if primary was unavailable or failed
        if (!evaluated) {
          const localEndpoint = yield* resolveReadyLocalEndpoint(false);
          if (localEndpoint) {
            const localRaw = yield* Effect.promise(() =>
              postLocalChatCompletion(
                localEndpoint.port,
                {
                  temperature: 0.1,
                  max_tokens: 1200,
                  messages: [
                    {
                      role: "system",
                      content: "Output STRICT JSON only matching the requested schema. /no_think",
                    },
                    { role: "user", content: localPrompt },
                  ],
                },
                20_000,
              ),
            );
            if (localRaw) {
              evaluated = parseCuratorLlmOutput(localRaw, candidates, lang);
              if (evaluated) {
                actualAgentLabel = `本地模型 · ${localEndpoint.preset}`;
              } else {
                attemptErrors.push(`本地模型 (${localEndpoint.preset}): 返回内容非合法裁决 JSON`);
              }
            } else {
              attemptErrors.push(`本地模型 (${localEndpoint.preset}): 无响应或超时`);
            }
          }
        }

        // 3. Conservative deterministic fallback (does not blindly auto-adopt new candidates)
        if (!evaluated) {
          yield* Effect.logWarning(
            "PivotMemorySkillService.runExperienceCurator fell back to conservative heuristic mode",
            { attemptErrors },
          );
          evaluated = evaluateCandidatesHeuristicCurator({
            existingSkills,
            existingMemories: existingActiveCore,
            candidates,
            autoPromoteSkills: configRow.autoPromoteSkills,
            locale: input.locale,
            fallbackReasons: attemptErrors,
          });
          actualAgentLabel = `${resolved.agentLabel} · 降级保守模式`;
        }

        // Apply autonomous decisions
        const candidateById = new Map(candidates.map((c) => [c.id, c]));
        const allMemoryById = new Map(allMemories.map((m) => [m.id, m]));
        let adoptedCount = 0;
        let mergedCount = 0;
        let rejectedCount = 0;
        let promotedSkillCount = 0;
        const recordedDecisions: Array<PivotCuratorDecisionRecord> = [];

        for (const decision of evaluated.decisions) {
          const primarySrc =
            decision.sourceMemoryIds.length > 0
              ? candidateById.get(decision.sourceMemoryIds[0]!)
              : undefined;

          if (decision.action === "defer") {
            recordedDecisions.push({
              action: "defer",
              title: decision.title,
              category: decision.category,
              reason: decision.reason,
              confidence: decision.confidence,
              targetMemoryId: decision.mergeTargetId,
              skillName: decision.skillName,
              sourceMemoryIds: decision.sourceMemoryIds,
            });
            continue;
          }

          if (decision.action === "reject") {
            rejectedCount += 1;
            for (const srcId of decision.sourceMemoryIds) {
              const src = candidateById.get(srcId);
              if (src && src.status === "pending") {
                const disabledDraft: PivotMemoryItem = {
                  ...src,
                  status: "disabled",
                  updatedAt: nowIso,
                };
                const archivePath = yield* writeMemoryArchiveFile(disabledDraft);
                yield* store.upsertMemory({ ...disabledDraft, archivePath });
              }
            }
            recordedDecisions.push({
              action: "reject",
              title: decision.title,
              category: decision.category,
              reason: decision.reason,
              confidence: decision.confidence,
              targetMemoryId: decision.mergeTargetId,
              skillName: decision.skillName,
              sourceMemoryIds: decision.sourceMemoryIds,
            });
            continue;
          }

          if (decision.action === "merge" && decision.mergeTargetId) {
            const target = allMemoryById.get(decision.mergeTargetId);
            if (target) {
              const mergedDraft: PivotMemoryItem = {
                ...target,
                summary: decision.summary || target.summary,
                content: decision.content || target.content,
                tags: Array.from(new Set([...target.tags, ...decision.tags])).slice(0, 4),
                distilledFromIds: Array.from(
                  new Set([...target.distilledFromIds, ...decision.sourceMemoryIds]),
                ),
                status: "active",
                updatedAt: nowIso,
              };
              const archivePath = yield* writeMemoryArchiveFile(mergedDraft);
              const savedMerged: PivotMemoryItem = { ...mergedDraft, archivePath };
              yield* store.upsertMemory(savedMerged);
              allMemoryById.set(savedMerged.id, savedMerged);
              mergedCount += 1;

              for (const srcId of decision.sourceMemoryIds) {
                if (srcId === target.id) continue;
                const src = candidateById.get(srcId);
                if (src && src.status === "pending") {
                  const archivedSrc: PivotMemoryItem = {
                    ...src,
                    status: "disabled",
                    updatedAt: nowIso,
                  };
                  const srcArchive = yield* writeMemoryArchiveFile(archivedSrc);
                  yield* store.upsertMemory({ ...archivedSrc, archivePath: srcArchive });
                }
              }

              recordedDecisions.push({
                action: "merge",
                title: decision.title,
                category: decision.category,
                reason: decision.reason,
                confidence: decision.confidence,
                targetMemoryId: savedMerged.id,
                skillName: null,
                sourceMemoryIds: decision.sourceMemoryIds,
              });
              continue;
            }
          }

          // Adopt or Promote to Skill
          let promotedName: string | null = null;
          const willCreateSkill =
            decision.action === "promote_skill" && configRow.autoPromoteSkills;

          let savedMem: PivotMemoryItem;
          if (primarySrc && primarySrc.status === "pending") {
            const upgradedDraft: PivotMemoryItem = {
              ...primarySrc,
              category: decision.category,
              tier: decision.tier,
              title: decision.title,
              summary: decision.summary,
              content: decision.content,
              tags: decision.tags,
              status: "active",
              confidence: decision.confidence,
              updatedAt: nowIso,
            };
            const archivePath = yield* writeMemoryArchiveFile(upgradedDraft);
            savedMem = { ...upgradedDraft, archivePath };
            yield* store.upsertMemory(savedMem);
          } else {
            const effectiveProjId = primarySrc?.projectId ?? input.projectId ?? null;
            const effectiveScope: PivotMemoryScope =
              decision.tier === "L1_global" || !effectiveProjId ? "global" : "project";
            const memDraft: PivotMemoryItem = {
              id: `mem-${yield* random.uuidV4()}`,
              scope: effectiveScope,
              projectId: effectiveScope === "project" ? effectiveProjId : null,
              projectName: decision.projectName ?? primarySrc?.projectName ?? null,
              tier: decision.tier,
              category: decision.category,
              title: decision.title,
              summary: decision.summary,
              content: decision.content,
              tags: decision.tags,
              status: "active",
              pinned: decision.category === "constraint" && decision.confidence >= 0.9,
              confidence: decision.confidence,
              sourceAgent: "pivot",
              sourcePath: null,
              archivePath: null,
              sourceThreadId: primarySrc?.sourceThreadId ?? null,
              sourceMessageId: primarySrc?.sourceMessageId ?? null,
              distilledFromIds: decision.sourceMemoryIds,
              promotedSkillName: null,
              hitCount: 0,
              lastUsedAt: null,
              recordedAt: nowIso,
              createdAt: nowIso,
              updatedAt: nowIso,
            };
            const archivePath = yield* writeMemoryArchiveFile(memDraft);
            savedMem = { ...memDraft, archivePath };
            yield* store.upsertMemory(savedMem);
          }

          if (willCreateSkill) {
            const skillDraft = buildSkillDraftFromMemory(
              savedMem,
              decision.skillName ?? savedMem.title,
              input.locale,
            );
            const savedSkill = yield* saveSkill({
              name: skillDraft.name,
              description: skillDraft.description,
              scope: "global",
              body: skillDraft.body,
              enabled: true,
              autoMatch: true,
              tags: skillDraft.tags,
            });
            promotedName = savedSkill.name;
            const linkedDraft: PivotMemoryItem = {
              ...savedMem,
              promotedSkillName: promotedName,
              updatedAt: nowIso,
            };
            const linkedArchive = yield* writeMemoryArchiveFile(linkedDraft);
            savedMem = { ...linkedDraft, archivePath: linkedArchive };
            yield* store.upsertMemory(savedMem);
            promotedSkillCount += 1;
          } else {
            adoptedCount += 1;
          }

          recordedDecisions.push({
            action: willCreateSkill ? "promote_skill" : "adopt",
            title: savedMem.title,
            category: savedMem.category,
            reason: decision.reason,
            confidence: decision.confidence,
            targetMemoryId: savedMem.id,
            skillName: promotedName,
            sourceMemoryIds: decision.sourceMemoryIds,
          });
        }

        const run: PivotCuratorRun = {
          runId: `cur-${yield* random.uuidV4()}`,
          trigger,
          agentLabel: actualAgentLabel,
          analyzedCount: candidates.length,
          adoptedCount,
          mergedCount,
          rejectedCount,
          promotedSkillCount,
          summary: evaluated.runSummary,
          decisions: recordedDecisions,
          createdAt: nowIso,
        };
        yield* store.insertCuratorRun(run);

        const refreshedItems = yield* listMemories({
          projectId: input.projectId ?? null,
          includeAllProjects: true,
        });
        return { run, items: refreshedItems };
      }),
    );
  });

  return {
    getCuratorStatus,
    updateCuratorConfig,
    runExperienceCurator,
  } as const;
}
