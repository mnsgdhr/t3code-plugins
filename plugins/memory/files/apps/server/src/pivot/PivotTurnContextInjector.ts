import {
  type PivotManagedSkill,
  type PivotMemoryDevlogRecallHit,
  type PivotMemoryItem,
  type PivotMemoryMatchedSkillPreview,
  type PivotMemoryRecallHit,
} from "@t3tools/contracts";
import { matchInlineSkills } from "@t3tools/shared/inlineSkills";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { postLocalChatCompletion } from "./LocalLlmClient.ts";
import { type RunningLocalRouterEndpoint } from "./LocalRouterRuntimeService.ts";
import {
  clampChars,
  estimateTokens,
  MAX_DEVLOG_TOKENS,
  MAX_INDEX_TOKENS,
  MAX_L1_TOKENS,
  MAX_L2_TOKENS,
  MAX_L3_TOKENS,
  MAX_TURN_MEMORY_TOKENS,
  resolveTargetLanguage,
} from "./PivotMemorySkillHeuristics.ts";
import { type PivotMemorySkillServiceShape } from "./PivotMemorySkillService.ts";
import { type PivotMemorySkillStoreShape } from "./PivotMemorySkillStore.ts";
import { type ProjectDevlogStoreShape } from "./ProjectDevlogStore.ts";
import { formatReqCode } from "./ProjectLogMaterializer.ts";
// @kit cleanup-hub
import * as PivotSessionScratch from "./PivotSessionScratch.ts";
// @kit *
import { extractBigrams, jaccardSimilarity } from "./textSimilarity.ts";

export interface PivotTurnContextInjectorDeps {
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly sql: SqlClient.SqlClient;
  readonly store: PivotMemorySkillStoreShape;
  readonly devlogStore: ProjectDevlogStoreShape;
  readonly listSkills: PivotMemorySkillServiceShape["listSkills"];
  readonly resolveReadyLocalEndpoint: (
    allowColdStart: boolean,
  ) => Effect.Effect<RunningLocalRouterEndpoint | null>;
}

export function makePivotTurnContextInjector(deps: PivotTurnContextInjectorDeps) {
  const { fs, path, sql, store, devlogStore, listSkills, resolveReadyLocalEndpoint } = deps;

  const computeRecallAndDispatch = Effect.fn("PivotMemorySkillService.computeRecallAndDispatch")(
    function* (input: {
      readonly projectId: string | null | undefined;
      readonly projectCwd: string | null | undefined;
      readonly query: string;
      readonly includeAllProjects: boolean;
      readonly isFirstTurnInProviderThread: boolean;
      readonly incrementUsage: boolean;
      readonly locale?: string | null | undefined;
    }) {
      const nowIso = DateTime.formatIso(yield* DateTime.now);
      const lang = resolveTargetLanguage(input.locale);
      const allActive = yield* store.listMemories({
        status: "active",
        includeAllProjects: true,
      });

      const hits: Array<PivotMemoryRecallHit> = [];
      const matchedMemoryIds = new Set<string>();
      const memorySections: Array<string> = [];
      let remainingMemoryTokens = MAX_TURN_MEMORY_TOKENS;

      const addMemorySection = (
        label: string,
        candidates: ReadonlyArray<{
          readonly item: PivotMemoryItem;
          readonly mode: "always_global" | "always_project" | "recalled_on_demand";
          readonly reason: string;
          readonly score: number;
        }>,
        tierBudget: number,
      ) => {
        if (candidates.length === 0 || remainingMemoryTokens <= 20) return;
        let used = 0;
        const lines: Array<string> = [];
        for (const cand of candidates) {
          if (matchedMemoryIds.has(cand.item.id)) continue;
          const dateTag = cand.item.recordedAt.slice(0, 10);
          const projTag = cand.item.projectName ? `/${cand.item.projectName}` : "";
          const snippet = clampChars(
            cand.item.summary && cand.item.content.length > 360
              ? `${cand.item.summary}: ${cand.item.content}`
              : cand.item.content,
            340,
          );
          const line = `- [${cand.item.category}${projTag} @ ${dateTag}] ${cand.item.title}: ${snippet}`;
          const cost = estimateTokens(line);
          if (used + cost > tierBudget || used + cost > remainingMemoryTokens) {
            if (lines.length === 0) {
              const clampedLine = clampChars(line, Math.min(tierBudget, remainingMemoryTokens) * 3);
              const clampedCost = estimateTokens(clampedLine);
              lines.push(clampedLine);
              used += clampedCost;
              matchedMemoryIds.add(cand.item.id);
              hits.push({
                memory: cand.item,
                injectionMode: cand.mode,
                matchReason: cand.reason,
                score: cand.score,
                estimatedTokens: clampedCost,
              });
            }
            break;
          }
          lines.push(line);
          used += cost;
          matchedMemoryIds.add(cand.item.id);
          hits.push({
            memory: cand.item,
            injectionMode: cand.mode,
            matchReason: cand.reason,
            score: cand.score,
            estimatedTokens: cost,
          });
        }
        if (lines.length > 0) {
          remainingMemoryTokens = Math.max(0, remainingMemoryTokens - used);
          memorySections.push(`[${label}]\n${lines.join("\n")}`);
        }
      };

      const l1Items = allActive.filter((m) => m.tier === "L1_global");
      addMemorySection(
        "L1 Global Preferences & Redlines",
        l1Items.map((item) => ({
          item,
          mode: "always_global" as const,
          reason: lang.code === "en" ? "Global always-on rule" : "全局常驻（全项目生效）",
          score: 1.0,
        })),
        MAX_L1_TOKENS,
      );

      const l2Items = allActive.filter(
        (m) => m.tier === "L2_project" && input.projectId && m.projectId === input.projectId,
      );
      addMemorySection(
        "L2 Project Core Constraints & Decisions",
        l2Items.map((item) => ({
          item,
          mode: "always_project" as const,
          reason: lang.code === "en" ? "Active project core rule" : "当前项目核心常驻",
          score: 0.95,
        })),
        MAX_L2_TOKENS,
      );

      if (input.isFirstTurnInProviderThread && input.projectId && remainingMemoryTokens > 60) {
        const devlog = yield* devlogStore
          .loadDevlog(input.projectId)
          .pipe(Effect.orElseSucceed(() => null));
        const effectiveRoot = input.projectCwd || devlog?.workspaceRoot || null;
        const hasIndex = effectiveRoot
          ? yield* fs
              .exists(path.join(path.resolve(effectiveRoot), "docs", "project-log", "INDEX.md"))
              .pipe(Effect.orElseSucceed(() => false))
          : false;

        if ((devlog && devlog.entries.length > 0) || hasIndex) {
          const digestParts: Array<string> = [];
          if (devlog?.initialRequirement) {
            digestParts.push(`Initial Goal: ${clampChars(devlog.initialRequirement, 140)}`);
          }
          if (devlog && devlog.entries.length > 0) {
            const recentEntries = devlog.entries
              .slice(-5)
              .map(
                (e) =>
                  `${formatReqCode(e.ordinal)} ${e.title} (${e.status === "completed" ? "done" : "active"})`,
              );
            digestParts.push(
              `Recent Milestones (${devlog.entries.length} reqs, ${devlog.fileChanges?.length ?? 0} file changes, ${devlog.pitfalls?.length ?? 0} pitfalls): ${recentEntries.join(" | ")}`,
            );
          }
          if (hasIndex) {
            digestParts.push(
              "Structured Project Log (L0): docs/project-log/INDEX.md (read INDEX.md first, then open only needed files on demand: PROGRESS.md, REQUIREMENTS.md, CHANGES.md, PITFALLS.md, DECISIONS.md, requirements/REQ-NNN.md).",
            );
          }
          const digest = digestParts.join("\n");
          if (digest) {
            const cost = Math.min(MAX_DEVLOG_TOKENS, estimateTokens(digest));
            remainingMemoryTokens = Math.max(0, remainingMemoryTokens - cost);
            const labelName = devlog?.projectName ?? input.projectId;
            memorySections.push(
              `[Project Log: Progressive Disclosure (L0: ${labelName})]\n${clampChars(digest, MAX_DEVLOG_TOKENS * 3)}`,
            );
          }
        }
      }

      // Score L3 episodic & archived MD memories (including cross-project matches!)
      const ftsIds = new Set(yield* store.searchMemoriesFts(input.query, 24));
      const queryLower = input.query.toLowerCase();
      const userGrams = extractBigrams(input.query);
      const episodicPool = allActive.filter((m) => {
        if (matchedMemoryIds.has(m.id)) return false;
        if (input.includeAllProjects) return true;
        if (m.scope === "global" || (input.projectId && m.projectId === input.projectId)) {
          return true;
        }
        return (
          (m.projectName && queryLower.includes(m.projectName.toLowerCase())) || ftsIds.has(m.id)
        );
      });

      const scoredPool = episodicPool
        .map((item) => {
          const ftsHit = ftsIds.has(item.id);
          const projectHit =
            Boolean(item.projectName) && queryLower.includes(item.projectName!.toLowerCase());
          const tagHit = item.tags.some((t) => queryLower.includes(t.toLowerCase()));
          const corpusGrams = extractBigrams(
            `${item.title} ${item.summary} ${item.tags.join(" ")} ${item.projectName ?? ""} ${item.content.slice(0, 1400)}`,
          );
          const sim = jaccardSimilarity(userGrams, corpusGrams);
          const ftsBoost = ftsHit ? 0.52 : 0;
          const projectBoost = projectHit ? 0.65 : 0;
          const tagBoost = tagHit ? 0.28 : 0;
          const pinBoost = item.pinned ? 0.25 : 0;
          const totalScore = Number(
            (ftsBoost + projectBoost + tagBoost + sim + pinBoost).toFixed(3),
          );

          const reasons: Array<string> = [];
          if (projectHit && item.projectName) {
            reasons.push(
              lang.code === "en"
                ? `Project match (${item.projectName})`
                : `匹配项目「${item.projectName}」`,
            );
          }
          if (ftsHit) reasons.push(lang.code === "en" ? "FTS5 full-text hit" : "全文索引命中");
          if (tagHit) reasons.push(lang.code === "en" ? "Tag match" : "标签命中");
          if (sim >= 0.08) reasons.push(lang.code === "en" ? "Semantic similarity" : "语义相似");
          if (reasons.length === 0 && item.pinned) {
            reasons.push(lang.code === "en" ? "Pinned" : "置顶记忆");
          }

          return {
            item,
            mode: "recalled_on_demand" as const,
            reason: reasons.join(" · ") || (lang.code === "en" ? "On-demand recall" : "按需召回"),
            score: totalScore,
            isCrossProject:
              item.scope === "project" && item.projectId !== (input.projectId ?? null),
          };
        })
        .filter((entry) => {
          const threshold = input.includeAllProjects ? 0.08 : entry.isCrossProject ? 0.35 : 0.14;
          return entry.score >= threshold || entry.item.pinned;
        })
        .sort((a, b) => b.score - a.score || b.item.recordedAt.localeCompare(a.item.recordedAt))
        .slice(0, input.includeAllProjects ? 8 : 5);

      addMemorySection(
        "L3 Relevant Historical & Episodic Memory",
        scoredPool,
        input.includeAllProjects ? 650 : MAX_L3_TOKENS,
      );

      // Search across all Project Devlogs too for timeline recall
      const devlogHits: Array<PivotMemoryDevlogRecallHit> = [];
      const devlogRows = yield* sql<{
        readonly project_id: string;
        readonly project_name: string;
        readonly payload_json: string;
      }>`
        SELECT project_id, project_name, payload_json
        FROM pivot_project_devlogs
        ORDER BY updated_at DESC
        LIMIT 20
      `.pipe(Effect.orElseSucceed(() => []));

      const DevlogPayloadSchema = Schema.Struct({
        entries: Schema.optional(
          Schema.Array(
            Schema.Struct({
              title: Schema.optional(Schema.String),
              summary: Schema.optional(Schema.String),
              lastUpdatedAt: Schema.optional(Schema.String),
              firstRequestedAt: Schema.optional(Schema.String),
            }),
          ),
        ),
      });
      const decodeDevlogPayload = Schema.decodeUnknownOption(
        Schema.fromJsonString(DevlogPayloadSchema),
      );
      for (const row of devlogRows) {
        const parsedOpt = decodeDevlogPayload(row.payload_json);
        if (Option.isNone(parsedOpt)) continue;
        for (const entry of parsedOpt.value.entries ?? []) {
          if (!entry.title) continue;
          const hay = `${row.project_name} ${entry.title} ${entry.summary ?? ""}`.toLowerCase();
          const sim = jaccardSimilarity(userGrams, extractBigrams(hay));
          const nameHit =
            hay.includes(queryLower) || queryLower.includes(row.project_name.toLowerCase());
          if (sim >= 0.12 || nameHit) {
            devlogHits.push({
              projectId: row.project_id,
              projectName: row.project_name,
              entryTitle: entry.title,
              summary: entry.summary ?? "",
              date: entry.lastUpdatedAt ?? entry.firstRequestedAt ?? nowIso,
            });
          }
        }
      }

      // 2. Central Skills (explicit $skill full body -> auto-matched skill -> directory index)
      const allSkills = yield* listSkills({
        projectId: input.projectId ?? null,
        projectCwd: input.projectCwd ?? null,
      }).pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<PivotManagedSkill>));
      const enabledSkills = allSkills.filter((s) => s.enabled);

      const injectedSkillIds: Array<string> = [];
      const injectedSkillNames: Array<string> = [];
      const matchedSkills: Array<PivotMemoryMatchedSkillPreview> = [];
      const skillBlocks: Array<string> = [];

      if (enabledSkills.length > 0) {
        const explicitMatches = [...matchInlineSkills(input.query, enabledSkills)];
        const matchedNames = new Set<string>();
        for (const m of explicitMatches) {
          if (matchedNames.has(m.skill.name)) continue;
          matchedNames.add(m.skill.name);
          injectedSkillIds.push(m.skill.id);
          injectedSkillNames.push(m.skill.name);
          matchedSkills.push({
            name: m.skill.name,
            description: m.skill.description,
            matchMode: "explicit",
          });
          const bodySnippet = clampChars(m.skill.body || m.skill.description, 3_600);
          skillBlocks.push(
            `<active_skill name="${m.skill.name}" path="${m.skill.path}">\n${bodySnippet}\n</active_skill>`,
          );
        }

        if (matchedNames.size === 0) {
          let bestSkill: PivotManagedSkill | null = null;
          let bestScore = 0;
          for (const skill of enabledSkills) {
            if (!skill.autoMatch) continue;
            const skillText = `${skill.name.replaceAll("-", " ")} ${skill.description} ${skill.tags.join(" ")}`;
            const sim = jaccardSimilarity(userGrams, extractBigrams(skillText));
            const directNameHit = queryLower.includes(skill.name.toLowerCase()) ? 0.45 : 0;
            const score = sim + directNameHit;
            if (score > bestScore) {
              bestScore = score;
              bestSkill = skill;
            }
          }
          if (bestSkill && bestScore >= 0.22) {
            matchedNames.add(bestSkill.name);
            injectedSkillIds.push(bestSkill.id);
            injectedSkillNames.push(bestSkill.name);
            matchedSkills.push({
              name: bestSkill.name,
              description: bestSkill.description,
              matchMode: "auto_match",
            });
            const bodySnippet =
              bestSkill.body.length <= 1_800
                ? bestSkill.body
                : `${clampChars(bestSkill.description, 200)}\nRead full instructions at: ${bestSkill.path}`;
            skillBlocks.push(
              `<recommended_skill name="${bestSkill.name}" path="${bestSkill.path}">\n${bodySnippet}\n</recommended_skill>`,
            );
          }
        }

        if (input.isFirstTurnInProviderThread) {
          const remaining = enabledSkills.filter((s) => !matchedNames.has(s.name));
          if (remaining.length > 0) {
            let indexTokens = 0;
            const indexLines: Array<string> = [];
            for (const skill of remaining) {
              const line = `- ${skill.name}: ${clampChars(skill.description || skill.name, 72)} (${skill.path})`;
              const cost = estimateTokens(line);
              if (indexTokens + cost > MAX_INDEX_TOKENS) break;
              indexTokens += cost;
              indexLines.push(line);
            }
            if (indexLines.length > 0) {
              skillBlocks.push(
                `<available_pivot_skills note="Read the SKILL.md path when needed">\n${indexLines.join("\n")}\n</available_pivot_skills>`,
              );
            }
          }
        }
      }

      const recalledMemoryIds = hits.map((h) => h.memory.id);
      if (input.incrementUsage) {
        if (recalledMemoryIds.length > 0) {
          yield* store.incrementMemoryHit(recalledMemoryIds, nowIso);
        }
        if (injectedSkillIds.length > 0) {
          yield* store.incrementSkillUsage(injectedSkillIds, nowIso);
        }
      }

      const blocks: Array<string> = [];
      if (memorySections.length > 0) {
        blocks.push(
          [
            `<pivot_memory priority="authoritative">`,
            "The preferences, project rules, and facts below are managed centrally by Pivot-T3 and take precedence over conflicting legacy agent habits.",
            ...memorySections,
            "</pivot_memory>",
          ].join("\n"),
        );
      }
      if (skillBlocks.length > 0) {
        blocks.push(`<pivot_skills>\n${skillBlocks.join("\n")}\n</pivot_skills>`);
      }
// @kit cleanup-hub
      if (input.isFirstTurnInProviderThread) {
        const maybeScratch = yield* Effect.serviceOption(PivotSessionScratch.PivotSessionScratch);
        if (Option.isSome(maybeScratch)) {
          blocks.push(
            `<pivot_scratch_policy>\nWrite throwaway test scripts, temporary dumps, captures, and intermediate exports under ${maybeScratch.value.rootDir} (or $TMPDIR) so Pivot can auto-reclaim them after the session without cluttering the project repository.\n</pivot_scratch_policy>`,
          );
        }
      }
// @kit *

      const prefix = blocks.join("\n\n");
      const totalEstimatedTokens = hits.reduce((sum, h) => sum + h.estimatedTokens, 0);
      return {
        prefix,
        recalledMemoryIds,
        injectedSkillNames,
        hits,
        devlogHits: devlogHits.slice(0, 6),
        matchedSkills,
        totalEstimatedTokens,
      };
    },
  );

  const buildTurnInjection: PivotMemorySkillServiceShape["buildTurnInjection"] = Effect.fn(
    "PivotMemorySkillService.buildTurnInjection",
  )(function* (input) {
    const dispatch = yield* computeRecallAndDispatch({
      projectId: input.projectId,
      projectCwd: input.projectCwd,
      query: input.userMessageText,
      includeAllProjects: false,
      isFirstTurnInProviderThread: input.isFirstTurnInProviderThread,
      incrementUsage: true,
    });
    return {
      prefix: dispatch.prefix,
      recalledMemoryIds: dispatch.recalledMemoryIds,
      injectedSkillNames: dispatch.injectedSkillNames,
    };
  });

  const recallPreview: PivotMemorySkillServiceShape["recallPreview"] = Effect.fn(
    "PivotMemorySkillService.recallPreview",
  )(function* (input) {
    const lang = resolveTargetLanguage(input.locale);
    const dispatch = yield* computeRecallAndDispatch({
      projectId: input.projectId,
      projectCwd: input.projectCwd,
      query: input.query,
      includeAllProjects: input.includeAllProjects ?? true,
      isFirstTurnInProviderThread: true,
      incrementUsage: false,
      locale: input.locale,
    });

    const onDemandHits = dispatch.hits.filter((h) => h.injectionMode === "recalled_on_demand");
    const projectsMatched = Array.from(
      new Set(onDemandHits.map((h) => h.memory.projectName).filter((p): p is string => Boolean(p))),
    );
    let recallSummary =
      onDemandHits.length > 0
        ? lang.code === "en"
          ? `Recalled ${onDemandHits.length} relevant memory document(s)${projectsMatched.length > 0 ? ` across [${projectsMatched.join(", ")}]` : ""}: top match "${onDemandHits[0]!.memory.title}" (${onDemandHits[0]!.memory.recordedAt.slice(0, 10)}).`
          : `共按需召回 ${onDemandHits.length} 份相关记忆文档${projectsMatched.length > 0 ? `（涉及项目：${projectsMatched.join("、")}）` : ""}：最相关为「${onDemandHits[0]!.memory.title}」（${onDemandHits[0]!.memory.recordedAt.slice(0, 10)}）。`
        : lang.code === "en"
          ? `Included ${dispatch.hits.length} always-on rule(s); no additional episodic document matched closely.`
          : `本次共有 ${dispatch.hits.length} 条常驻规则生效，未额外命中高相关历史文档；可尝试换个项目名或关键词检索。`;

    let engineUsed = "heuristic";
    const endpoint = yield* resolveReadyLocalEndpoint(false);
    if (endpoint && onDemandHits.length > 0) {
      const prompt = [
        `Answer in concise ${lang.label} (1-2 sentences): based ONLY on the recalled memories below, summarize how the past project handled the user's question "${input.query}". /no_think`,
      ].join("\n");
      const evidence = onDemandHits
        .slice(0, 4)
        .map(
          (h) =>
            `- [${h.memory.recordedAt.slice(0, 10)} ${h.memory.projectName ?? "general"}] ${h.memory.title}: ${clampChars(h.memory.summary || h.memory.content, 240)}`,
        )
        .join("\n");
      const llmAns = yield* Effect.promise(() =>
        postLocalChatCompletion(
          endpoint.port,
          {
            temperature: 0.1,
            max_tokens: 180,
            messages: [
              { role: "system", content: prompt },
              { role: "user", content: evidence },
            ],
          },
          7_000,
        ),
      );
      if (llmAns && llmAns.trim().length >= 8) {
        recallSummary = llmAns.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
        engineUsed = `local:${endpoint.preset}`;
      }
    }

    return {
      query: input.query,
      recallSummary,
      engineUsed,
      totalEstimatedTokens: dispatch.totalEstimatedTokens,
      tokenBudget: MAX_TURN_MEMORY_TOKENS,
      hits: dispatch.hits,
      devlogHits: dispatch.devlogHits,
      matchedSkills: dispatch.matchedSkills,
      renderedInjectionPreview: dispatch.prefix,
    };
  });

  return {
    buildTurnInjection,
    recallPreview,
  } as const;
}
