// @effect-diagnostics nodeBuiltinImport:off -- Uses node:fs and node:path in test harness to scaffold temporary external skill directories.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { TextGenerationError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import {
  PivotMemorySkillService,
  makePivotMemorySkillServiceLayer,
  scoreCuratorModelStrength,
} from "./PivotMemorySkillService.ts";
import { PivotMemorySkillStoreLive } from "./PivotMemorySkillStore.ts";
import { ProjectDevlogStore, ProjectDevlogStoreLive } from "./ProjectDevlogStore.ts";

describe("PivotMemorySkillService (Unified Memory & Central Skill Hub)", () => {
  it.effect(
    "manages central skills, imports external skills cleanly, recalls 3-tier memories + devlog digest, and syncs AGENTS.md",
    () => {
      const tempHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "pivot-ms-home-"));
      const tempProj = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "pivot-ms-proj-"));

      const claudeSkillDir = NodePath.join(tempHome, ".claude", "skills", "kline-qa");
      NodeFS.mkdirSync(claudeSkillDir, { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(claudeSkillDir, "SKILL.md"),
        "---\nname: kline-qa\ndescription: Verify K-line chart rendering\ntags:\n  - tradingview\n---\n\nAlways verify candle colors and timeframe switchers.\n",
      );

      const codexSkillDir = NodePath.join(tempHome, ".codex", "skills", "kline-qa");
      NodeFS.mkdirSync(codexSkillDir, { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(codexSkillDir, "SKILL.md"),
        "---\nname: kline-qa\ndescription: Duplicate external skill\n---\n\nDuplicate.\n",
      );

      NodeFS.writeFileSync(
        NodePath.join(tempProj, "AGENTS.md"),
        "# Project Rules\n\n- Always run vp lint with 0 warnings on modified files.\n",
      );

      const layer = makePivotMemorySkillServiceLayer({ userHome: tempHome }).pipe(
        Layer.provideMerge(
          Layer.mergeAll(PivotMemorySkillStoreLive, ProjectDevlogStoreLive, NodeServices.layer),
        ),
        Layer.provideMerge(SqlitePersistence.layerMemory),
      );

      return Effect.gen(function* () {
        const service = yield* PivotMemorySkillService;
        const devlogStore = yield* ProjectDevlogStore;
        const sql = yield* SqlClient.SqlClient;

        // Seed project + devlog milestone so buildTurnInjection includes timeline context
        yield* sql`
          INSERT INTO projection_projects (project_id, title, workspace_root, scripts_json, created_at, updated_at)
          VALUES ('proj-1', 'pivot', ${tempProj}, '[]', '2026-11-27T01:00:00.000Z', '2026-11-27T01:00:00.000Z')
        `;
        yield* devlogStore.saveDevlog({
          projectId: "proj-1",
          projectName: "pivot",
          initialRequirement: "Build a local TradingView charting workspace",
          initialThreadId: "thread-1",
          projectStartedAt: "2026-11-27T01:00:00.000Z",
          entries: [
            {
              id: "req-1",
              ordinal: 1,
              title: "K线图与指标框架",
              summary: "实现基础K线和指标",
              status: "completed",
              changes: ["搭建K线视图"],
              threadIds: ["thread-1"],
              iterations: [],
              subRequirements: [],
              firstRequestedAt: "2026-11-27T01:00:00.000Z",
              lastUpdatedAt: "2026-11-27T01:10:00.000Z",
              userEdited: false,
            },
          ],
          processedMessageIds: [],
          totalThreadCount: 1,
          engineUsed: "heuristic",
          updatedAt: "2026-11-27T01:10:00.000Z",
        });

        // 1. Save a custom Pivot central skill + import external skills (with deduplication)
        const savedSkill = yield* service.saveSkill({
          name: "api-guard",
          description: "Check Binance and OKX market adapters",
          scope: "project",
          projectId: "proj-1",
          projectCwd: tempProj,
          body: "Inspect market adapter normalization before editing endpoints.",
          tags: ["market", "api"],
        });
        expect(savedSkill.name).toBe("api-guard");
        expect(savedSkill.scope).toBe("project");

        const imported = yield* service.importExternalSkills({ scope: "global", locale: "zh-CN" });
        expect(imported.imported).toHaveLength(1);
        expect(imported.imported[0]?.name).toBe("kline-qa");
        expect(imported.imported[0]?.tags).toContain("量化交易");
        expect(imported.imported[0]?.tags).not.toContain("imported");
        expect(imported.imported[0]?.description).toMatch(/[\u4e00-\u9fff]{4,}/);
        expect(imported.skippedCount).toBe(1);

        const providerSkills = yield* service.listAsServerProviderSkills(tempProj);
        expect(providerSkills.map((s) => s.name)).toEqual(["api-guard", "kline-qa"]);

        // 2. Save L1, L2, L3 memories + test FTS/bigram recall & punctuation safety
        const l1 = yield* service.saveMemory({
          scope: "global",
          tier: "L1_global",
          category: "preference",
          title: "中文回复偏好",
          content: "回答保持简洁并使用中文，给出可点击文件路径",
          pinned: true,
        });
        const l2 = yield* service.saveMemory({
          scope: "project",
          projectId: "proj-1",
          tier: "L2_project",
          category: "constraint",
          title: "禁止修改 Pivot 原目录",
          content: "所有开发仅在 Pivot-T3 中进行，严禁改动原 Pivot 目录",
          pinned: true,
        });
        const l3 = yield* service.saveMemory({
          scope: "project",
          projectId: "proj-1",
          tier: "L3_episodic",
          category: "pitfall",
          title: "SVG 水平渐变必须带 userSpaceOnUse",
          content: "水平直线的 linearGradient 若不设置 gradientUnits=userSpaceOnUse 会整条透明消失",
          pinned: false,
        });

        const searched = yield* service.listMemories({
          projectId: "proj-1",
          query: "userSpaceOnUse 渐变?!",
        });
        expect(searched.some((m) => m.id === l3.id)).toBe(true);

        // 3. Build runtime turn injection with explicit $kline-qa + L1 + L2 + Devlog + L3 recall
        const injection = yield* service.buildTurnInjection({
          projectId: "proj-1",
          projectCwd: tempProj,
          threadId: "thread-2",
          userMessageText: "请用 $kline-qa 排查水平渐变线的 linearGradient userSpaceOnUse 问题",
          isFirstTurnInProviderThread: true,
        });

        expect(injection.injectedSkillNames).toContain("kline-qa");
        expect(injection.recalledMemoryIds).toEqual(expect.arrayContaining([l1.id, l2.id, l3.id]));
        expect(injection.prefix).toContain('<pivot_memory priority="authoritative">');
        expect(injection.prefix).toContain("中文回复偏好");
        expect(injection.prefix).toContain("禁止修改 Pivot 原目录");
        expect(injection.prefix).toContain("K线图与指标框架");
        expect(injection.prefix).toContain('<active_skill name="kline-qa"');
        expect(injection.prefix).toContain("<available_pivot_skills");

        // 4. Heuristic extraction + duplicate merge + AGENTS.md bidirectional sync
        const extracted1 = yield* service.extractMemoriesFromTurn({
          projectId: "proj-1",
          threadId: "thread-2",
          messageId: "msg-100",
          userPrompt: "记住：以后不要在图表里使用假数据，所有行情必须走真实接口",
          assistantReply: "好的，已记录规则。",
        });
        expect(extracted1.addedCount).toBe(1);

        const extracted2 = yield* service.extractMemoriesFromTurn({
          projectId: "proj-1",
          threadId: "thread-2",
          messageId: "msg-101",
          userPrompt: "记住：以后不要在图表里使用假数据，所有行情必须走真实接口",
          assistantReply: "再次确认。",
        });
        expect(extracted2.updatedCount).toBe(1);
        expect(extracted2.addedCount).toBe(0);

        const importedRules = yield* service.syncProjectRules({
          projectId: "proj-1",
          projectCwd: tempProj,
          direction: "import_from_agents_md",
        });
        expect(importedRules.importedCount).toBeGreaterThanOrEqual(1);

        const exportedRules = yield* service.syncProjectRules({
          projectId: "proj-1",
          projectCwd: tempProj,
          direction: "export_to_agents_md",
        });
        expect(exportedRules.exportedPath).toBe(NodePath.join(tempProj, "AGENTS.md"));
      }).pipe(
        Effect.provide(layer),
        Effect.ensuring(
          Effect.sync(() => {
            NodeFS.rmSync(tempHome, { recursive: true, force: true });
            NodeFS.rmSync(tempProj, { recursive: true, force: true });
          }),
        ),
      );
    },
  );

  it.effect(
    "auto-tags and summarizes imported and pre-existing skills according to user locale without losing SKILL.md body",
    () => {
      const tempHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "pivot-ms-enrich-"));

      const claudeUiDir = NodePath.join(tempHome, ".claude", "skills", "glassmorphism-ui");
      NodeFS.mkdirSync(claudeUiDir, { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(claudeUiDir, "SKILL.md"),
        "---\nname: glassmorphism-ui\ndescription: Frosted glass visual style guidelines\n---\n\nUse translucent blur panels carefully.\n",
      );

      const legacyDir = NodePath.join(tempHome, ".t3", "skills", "legacy-browser-qa");
      NodeFS.mkdirSync(legacyDir, { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(legacyDir, "SKILL.md"),
        "---\nname: legacy-browser-qa\ndescription: Run Playwright e2e screenshots\ntags:\n  - imported\n---\n\nAlways capture desktop and mobile views.\n",
      );

      const layer = makePivotMemorySkillServiceLayer({ userHome: tempHome }).pipe(
        Layer.provideMerge(
          Layer.mergeAll(PivotMemorySkillStoreLive, ProjectDevlogStoreLive, NodeServices.layer),
        ),
        Layer.provideMerge(SqlitePersistence.layerMemory),
      );

      return Effect.gen(function* () {
        const service = yield* PivotMemorySkillService;

        // Import in English locale -> English semantic tags + concise English description
        const enImport = yield* service.importExternalSkills({ scope: "global", locale: "en-US" });
        expect(enImport.imported).toHaveLength(1);
        expect(enImport.imported[0]?.tags).toContain("UI Design");
        expect(enImport.imported[0]?.tags).not.toContain("imported");
        expect(enImport.imported[0]?.description).not.toMatch(/[\u4e00-\u9fff]/);

        // Enrich all skills into Chinese locale -> both legacy + English skill become Chinese tags & descriptions
        const zhEnrich = yield* service.enrichSkills({ locale: "zh-CN" });
        expect(zhEnrich.enrichedCount).toBe(2);
        expect(zhEnrich.skippedCount).toBe(0);

        const legacyAfter = zhEnrich.skills.find((s) => s.name === "legacy-browser-qa");
        expect(legacyAfter?.tags).toContain("浏览器测试");
        expect(legacyAfter?.tags).not.toContain("imported");
        expect(legacyAfter?.description).toMatch(/[\u4e00-\u9fff]{4,}/);
        expect(legacyAfter?.body).toContain("Always capture desktop and mobile views.");

        // Re-running with force: false skips already-localized skills
        const secondPass = yield* service.enrichSkills({ locale: "zh-CN", force: false });
        expect(secondPass.enrichedCount).toBe(0);
        expect(secondPass.skippedCount).toBe(2);
      }).pipe(
        Effect.provide(layer),
        Effect.ensuring(
          Effect.sync(() => {
            NodeFS.rmSync(tempHome, { recursive: true, force: true });
          }),
        ),
      );
    },
  );

  it.effect(
    "imports external Codex/Claude MD memories into dated MD archive + SQLite vault, distills lessons, promotes to Skill, and runs cross-project recall preview",
    () => {
      const tempHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "pivot-ms-vault-"));

      const codexV2Dir = NodePath.join(tempHome, ".codex", "memories_v2", "rollout_summaries");
      const codexV1Dir = NodePath.join(tempHome, ".codex", "memories", "rollout_summaries");
      NodeFS.mkdirSync(codexV2Dir, { recursive: true });
      NodeFS.mkdirSync(codexV1Dir, { recursive: true });

      const rolloutContent = [
        "thread_id: 01a1c45d-455e-7ce3-abd7-bd6820c0d854",
        "updated_at: 2026-11-10T09:05:44+00:00",
        "cwd: /Users/test/projects/demoportal",
        "",
        "Stripe wallet checkout previously dropped Alipay when hardcoded wechat_pay failed validation.",
        "Fixed checkout to omit explicit payment-method list so Stripe Dashboard dynamic methods enable Alipay.",
      ].join("\n");

      NodeFS.writeFileSync(
        NodePath.join(codexV2Dir, "2026-11-10T07-30-09-bGrG-demoportal_stripe_alipay_checkout.md"),
        rolloutContent,
      );
      // Duplicate thread_id in v1 directory should be deduplicated automatically
      NodeFS.writeFileSync(
        NodePath.join(codexV1Dir, "2026-11-10T07-30-09-bGrG-demoportal_stripe_alipay_checkout.md"),
        rolloutContent,
      );

      NodeFS.writeFileSync(
        NodePath.join(tempHome, ".codex", "memories", "memory_summary.md"),
        [
          "v1",
          "",
          "## User preferences",
          "- Respect exact release authority boundaries and keep verification concise.",
          "",
          "## General Tips",
          "- Always verify actual database rows instead of relying solely on UI appearance.",
        ].join("\n"),
      );

      const claudeMemDir = NodePath.join(
        tempHome,
        ".claude",
        "projects",
        "work-newssite",
        "memory",
      );
      NodeFS.mkdirSync(claudeMemDir, { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(claudeMemDir, "seo_soft404_fix.md"),
        "---\nname: seo-soft404-fix\n---\n\nFixed Google Search Console soft404 issue by returning HTTP 410 on removed archive URLs.\n",
      );

      const layer = makePivotMemorySkillServiceLayer({ userHome: tempHome }).pipe(
        Layer.provideMerge(
          Layer.mergeAll(PivotMemorySkillStoreLive, ProjectDevlogStoreLive, NodeServices.layer),
        ),
        Layer.provideMerge(SqlitePersistence.layerMemory),
      );

      return Effect.gen(function* () {
        const service = yield* PivotMemorySkillService;
        const devlogStore = yield* ProjectDevlogStore;
        const sql = yield* SqlClient.SqlClient;

        yield* sql`
          INSERT INTO projection_projects (project_id, title, workspace_root, scripts_json, created_at, updated_at)
          VALUES ('proj-demoportal', 'demoportal', '/tmp/demoportal', '[]', '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z')
        `;
        yield* devlogStore.saveDevlog({
          projectId: "proj-demoportal",
          projectName: "demoportal",
          initialRequirement: "Fix wallet checkout",
          initialThreadId: "t-1",
          projectStartedAt: "2026-11-10T00:00:00.000Z",
          entries: [
            {
              id: "e-1",
              ordinal: 1,
              title: "Stripe 钱包与支付宝结账适配",
              summary: "改用 Stripe Dashboard 动态支付方式恢复支付宝结账",
              status: "completed",
              changes: ["移除硬编码 wechat_pay"],
              threadIds: ["t-1"],
              iterations: [],
              subRequirements: [],
              firstRequestedAt: "2026-11-10T00:00:00.000Z",
              lastUpdatedAt: "2026-11-10T09:05:44.000Z",
              userEdited: false,
            },
          ],
          processedMessageIds: [],
          totalThreadCount: 1,
          engineUsed: "heuristic",
          updatedAt: "2026-11-10T09:05:44.000Z",
        });

        // 1. Scan external sources (should dedupe v1+v2 rollout summary)
        const scanned = yield* service.scanExternalMemories({});
        expect(scanned.availableCount).toBe(4); // 1 rollout + 2 memory_summary bullets + 1 claude memory

        // 2. Import external memories into Pivot MD Archive + SQLite Vault
        const imported = yield* service.importExternalMemories({ locale: "zh-CN" });
        expect(imported.importedCount).toBe(4);
        expect(imported.bySourceAgent.find((b) => b.agent === "codex")?.count).toBe(3);
        expect(imported.bySourceAgent.find((b) => b.agent === "claude")?.count).toBe(1);

        const allMemories = yield* service.listMemories({ includeAllProjects: true });
        const demoportalMem = allMemories.find((m) => m.projectName === "demoportal");
        expect(demoportalMem).toBeDefined();
        expect(demoportalMem?.recordedAt.startsWith("2026-11-10")).toBe(true);
        expect(demoportalMem?.archivePath).toBeTruthy();
        expect(NodeFS.existsSync(demoportalMem!.archivePath!)).toBe(true);
        expect(demoportalMem?.summary).toMatch(/[\u4e00-\u9fff]{4,}/);
        expect(demoportalMem?.content).toContain("Alipay");

        // Second scan must report 0 remaining external memories
        const secondScan = yield* service.scanExternalMemories({});
        expect(secondScan.availableCount).toBe(0);

        // 3. Distill reusable experience from imported memories
        const distilled = yield* service.distillMemories({ locale: "zh-CN" });
        expect(distilled.createdCount).toBeGreaterThanOrEqual(1);
        const distilledItem = distilled.items.find((m) => m.distilledFromIds.length > 0);
        expect(distilledItem).toBeDefined();

        // 4. Promote a specific memory to a central Skill
        const promoted = yield* service.promoteMemoryToSkill({
          memoryId: demoportalMem!.id,
          skillName: "stripe-alipay-fix",
          scope: "global",
          locale: "zh-CN",
        });
        expect(promoted.skill.name).toBe("stripe-alipay-fix");
        expect(promoted.memory.promotedSkillName).toBe("stripe-alipay-fix");
        expect(NodeFS.existsSync(promoted.skill.path)).toBe(true);

        // 5. Cross-project recall & dispatch preview
        const preview = yield* service.recallPreview({
          query: "以前 demoportal 的 Alipay stripe 结账是怎么修的",
          includeAllProjects: true,
          locale: "zh-CN",
        });
        expect(preview.hits.some((h) => h.memory.id === demoportalMem!.id)).toBe(true);
        expect(preview.devlogHits.some((d) => d.projectName === "demoportal")).toBe(true);
        expect(preview.totalEstimatedTokens).toBeGreaterThan(0);
        expect(preview.renderedInjectionPreview).toContain("<pivot_memory");
      }).pipe(
        Effect.provide(layer),
        Effect.ensuring(
          Effect.sync(() => {
            NodeFS.rmSync(tempHome, { recursive: true, force: true });
          }),
        ),
      );
    },
  );

  it.effect(
    "selects the strongest configured Agent as Experience Curator, evaluates candidates against all skills and memories, and auto-adopts/merges/promotes/rejects",
    () => {
      expect(scoreCuratorModelStrength("claude-opus-4-6")).toBeGreaterThan(
        scoreCuratorModelStrength("gpt-5.4"),
      );
      expect(scoreCuratorModelStrength("gpt-5.4")).toBeGreaterThan(
        scoreCuratorModelStrength("claude-sonnet-4-6"),
      );
      expect(scoreCuratorModelStrength("claude-sonnet-4-6")).toBeGreaterThan(
        scoreCuratorModelStrength("gpt-5-mini"),
      );

      const tempHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "pivot-ms-curator-"));
      let capturedPrompt = "";
      let capturedModelSlug = "";

      const mockRegistryLayer = Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
        listInstances: Effect.succeed([
          {
            snapshot: {
              getSnapshot: Effect.succeed({
                instanceId: "codex-default",
                driver: "codex",
                displayName: "Codex",
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated" },
                capabilities: { supportsTextGeneration: true },
                models: [
                  { slug: "gpt-5-mini", name: "GPT-5 Mini", supportsTextGeneration: true },
                  { slug: "gpt-5.4", name: "GPT-5.4", supportsTextGeneration: true },
                ],
              }),
            },
          },
          {
            snapshot: {
              getSnapshot: Effect.succeed({
                instanceId: "claude-default",
                driver: "claudeAgent",
                displayName: "Claude",
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated" },
                capabilities: { supportsTextGeneration: true },
                models: [
                  {
                    slug: "claude-opus-4-6",
                    name: "Claude Opus 4.6",
                    supportsTextGeneration: true,
                  },
                ],
              }),
            },
          },
        ]),
      } as unknown as ProviderInstanceRegistry.ProviderInstanceRegistry["Service"]);

      const mockTextGenLayer = Layer.succeed(TextGeneration.TextGeneration, {
        generateTranscriptionPostProcessing: ({
          prompt,
          modelSelection,
        }: {
          readonly prompt: string;
          readonly modelSelection: { readonly model: string };
        }) => {
          capturedPrompt = prompt;
          capturedModelSlug = modelSelection.model;
          const idMatches = Array.from(prompt.matchAll(/"id":"(mem-[^"]+)"/g)).map((m) => m[1]!);
          const pendingSkillDupId = idMatches[0] ?? "cand-1";
          const novelPitfallId = idMatches[1] ?? "cand-2";
          const checklistId = idMatches[2] ?? "cand-3";
          const mergeCandidateId = idMatches[3] ?? "cand-4";
          const mergeTargetMatch = prompt.match(/id=(mem-[^\s]+)\s+\[L2_project/);
          const mergeTargetId = mergeTargetMatch?.[1] ?? null;

          return Effect.succeed({
            transcription: JSON.stringify({
              runSummary: "Claude Opus 4.6 已自动结合现有技能与记忆完成 4 项经验评估与裁决。",
              decisions: [
                {
                  action: "reject",
                  sourceMemoryIds: [pendingSkillDupId],
                  mergeTargetId: null,
                  category: "fact",
                  tier: "L3_episodic",
                  title: "K线验收重叠项",
                  summary: "已被现有 $kline-qa 覆盖",
                  content: "Duplicate",
                  tags: ["量化"],
                  skillName: "kline-qa",
                  confidence: 0.95,
                  reason: "现有统一技能 $kline-qa 已覆盖 K 线图验收规范，自动驳回。",
                },
                {
                  action: "adopt",
                  sourceMemoryIds: [novelPitfallId],
                  mergeTargetId: null,
                  category: "pitfall",
                  tier: "L2_project",
                  title: "Stripe 钱包禁止硬编码 wechat_pay",
                  summary: "省略显式 payment_method_types 让 Dashboard 生效",
                  content: "新增订单时不要写死 wechat_pay，否则 Stripe 校验失败后仅回退为 card。",
                  tags: ["支付与计费", "Stripe"],
                  skillName: null,
                  confidence: 0.92,
                  reason: "现有技能与记忆库均无此 Stripe 排坑经验，自动采纳为生效规则。",
                },
                {
                  action: "promote_skill",
                  sourceMemoryIds: [checklistId],
                  mergeTargetId: null,
                  category: "constraint",
                  tier: "L1_global",
                  title: "发布前真实数据库校验流程",
                  summary: "上线前逐项核对数据库落表与健康检查",
                  content: "1. 检查 sqlite 迁移版本\n2. 核对真实写入行\n3. 验证健康探针",
                  tags: ["部署运维"],
                  skillName: "release-db-check",
                  confidence: 0.91,
                  reason: "可重复执行的上线检查清单且技能库空缺，自动升格为统一技能。",
                },
                {
                  action: "merge",
                  sourceMemoryIds: [mergeCandidateId],
                  mergeTargetId,
                  category: "constraint",
                  tier: "L2_project",
                  title: "禁止使用假行情数据",
                  summary: "补充回测阶段也必须走真实源接口",
                  content: "所有行情与回测均禁止假数据，必须核验实时与历史接口。",
                  tags: ["量化与行情"],
                  skillName: null,
                  confidence: 0.89,
                  reason: "与已有 L2 核心约束高度相关，已自动融合补充。",
                },
              ],
            }),
          });
        },
      } as unknown as TextGeneration.TextGeneration["Service"]);

      const layer = makePivotMemorySkillServiceLayer({ userHome: tempHome }).pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            PivotMemorySkillStoreLive,
            ProjectDevlogStoreLive,
            mockRegistryLayer,
            mockTextGenLayer,
            NodeServices.layer,
          ),
        ),
        Layer.provideMerge(SqlitePersistence.layerMemory),
      );

      return Effect.gen(function* () {
        const service = yield* PivotMemorySkillService;

        // Seed an existing Skill and an existing L2 core memory
        yield* service.saveSkill({
          name: "kline-qa",
          description: "Verify K-line candle rendering and timeframes",
          scope: "global",
          body: "Inspect candlesticks and timeframe buttons.",
          tags: ["量化交易"],
        });
        const coreMem = yield* service.saveMemory({
          scope: "global",
          tier: "L2_project",
          category: "constraint",
          title: "禁止使用假行情数据",
          content: "图表组件不得使用 mock K线假数据。",
          status: "active",
          pinned: true,
        });

        // Seed 4 candidates: 1 pending covered by kline-qa + 3 active uncurated
        const pendingDup = yield* service.saveMemory({
          scope: "global",
          tier: "L3_episodic",
          category: "fact",
          title: "Check candle chart via kline-qa",
          content: "Verify candle timeframe buttons.",
          status: "pending",
        });
        yield* service.saveMemory({
          scope: "global",
          tier: "L3_episodic",
          category: "pitfall",
          title: "Stripe wallet dropped Alipay",
          content: "Hardcoding wechat_pay broke Stripe wallet checkout for Alipay.",
          status: "active",
        });
        yield* service.saveMemory({
          scope: "global",
          tier: "L3_episodic",
          category: "fact",
          title: "Release DB verification workflow",
          content: "Always check DB migration rows and health endpoints on release.",
          status: "active",
        });
        yield* service.saveMemory({
          scope: "global",
          tier: "L3_episodic",
          category: "constraint",
          title: "Real data in backtest too",
          content: "Backtest adapters must also fetch real market data.",
          status: "active",
        });

        const initStatus = yield* service.getCuratorStatus({ limit: 5 });
        expect(initStatus.config.resolvedAgentLabel).toContain("Claude Opus 4.6");

        const updatedConfig = yield* service.updateCuratorConfig({
          autoPromoteSkills: true,
        });
        expect(updatedConfig.autoPromoteSkills).toBe(true);

        const result = yield* service.runExperienceCurator({
          locale: "zh-CN",
          trigger: "manual",
        });

        expect(capturedModelSlug).toBe("claude-opus-4-6");
        expect(capturedPrompt).toContain("$kline-qa");
        expect(capturedPrompt).toContain("禁止使用假行情数据");
        expect(capturedPrompt).toContain("transcription");
        expect(capturedPrompt).toContain("SKEPTICAL");

        expect(result.run.adoptedCount).toBe(1);
        expect(result.run.mergedCount).toBe(1);
        expect(result.run.promotedSkillCount).toBe(1);
        expect(result.run.rejectedCount).toBe(1);

        // Pending duplicate was auto-rejected & cleared
        const rejectedMem = result.items.find((m) => m.id === pendingDup.id);
        expect(rejectedMem?.status).toBe("disabled");

        // Novel pitfall was auto-adopted directly as active (no pending review)
        const adoptedMem = result.items.find((m) => m.title === "Stripe 钱包禁止硬编码 wechat_pay");
        expect(adoptedMem?.status).toBe("active");

        // Core memory was enriched via merge
        const mergedMem = result.items.find((m) => m.id === coreMem.id);
        expect(mergedMem?.content).toContain("回测");

        // Repeatable checklist was auto-promoted to a central Skill
        const skillsAfter = yield* service.listSkills({});
        expect(skillsAfter.some((s) => s.name === "release-db-check")).toBe(true);

        const postStatus = yield* service.getCuratorStatus({ limit: 5 });
        expect(postStatus.recentRuns).toHaveLength(1);
        expect(postStatus.recentRuns[0]?.decisions).toHaveLength(4);
      }).pipe(
        Effect.provide(layer),
        Effect.ensuring(
          Effect.sync(() => {
            NodeFS.rmSync(tempHome, { recursive: true, force: true });
          }),
        ),
      );
    },
  );

  it.effect(
    "defaults Experience Curator to the user's configured Smart Routing models and skips luna / quota-exhausted models",
    () => {
      const tempHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "pivot-curator-sr-"));
      let astraExhausted = false;

      expect(scoreCuratorModelStrength("gpt-6.2-astra", "Codex")).toBeGreaterThan(
        scoreCuratorModelStrength("demoportal/gpt-5.6-luna", "Pi"),
      );

      const mockRegistryLayer = Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
        listInstances: Effect.succeed([
          {
            snapshot: {
              getSnapshot: Effect.sync(() => ({
                instanceId: "pi",
                driver: "pi",
                displayName: "Pi",
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated" },
                capabilities: { supportsTextGeneration: true },
                models: [
                  {
                    slug: "demoportal/gpt-5.6-luna",
                    name: "GPT-5.6 Luna",
                    supportsTextGeneration: true,
                  },
                  {
                    slug: "demoportal/claude-opus-5-5",
                    name: "Claude Opus 5.5",
                    supportsTextGeneration: true,
                  },
                ],
              })),
            },
          },
          {
            snapshot: {
              getSnapshot: Effect.sync(() => ({
                instanceId: "codex",
                driver: "codex",
                displayName: "Codex",
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated" },
                capabilities: { supportsTextGeneration: true },
                usageLimits: astraExhausted
                  ? {
                      checkedAt: "2026-11-27T11:50:00.000Z",
                      windows: [
                        {
                          id: "primary",
                          usedPercent: 100,
                          resetsAt: "2099-01-01T00:00:00.000Z",
                          modelIds: ["gpt-6.2-astra"],
                        },
                      ],
                    }
                  : undefined,
                models: [
                  { slug: "gpt-6.2-astra", name: "GPT-6.2-Astra", supportsTextGeneration: true },
                  { slug: "gpt-6.2-sol", name: "GPT-6.2-Sol", supportsTextGeneration: true },
                ],
              })),
            },
          },
        ]),
      } as unknown as ProviderInstanceRegistry.ProviderInstanceRegistry["Service"]);

      const mockSettingsLayer = Layer.mock(ServerSettings.ServerSettingsService)({
        getSettings: Effect.succeed({
          providerInstances: {
            smartRouter: {
              driver: "smartRouter",
              enabled: true,
              config: {
                routingPolicy: {
                  enabled: true,
                  autoEscalateOnRework: true,
                  preferAuxiliaryCooperation: true,
                  tiers: {
                    hard: {
                      primary: {
                        providerInstanceId: "codex",
                        model: "gpt-6.2-astra",
                        reasoningEffort: "xhigh",
                      },
                      auxiliary: null,
                    },
                    standard: {
                      primary: {
                        providerInstanceId: "codex",
                        model: "gpt-6.2-sol",
                        reasoningEffort: "medium",
                      },
                      auxiliary: null,
                    },
                    fast: {
                      primary: {
                        providerInstanceId: "codex",
                        model: "gpt-6.2-sol",
                        reasoningEffort: "low",
                      },
                      auxiliary: null,
                    },
                    cheap: {
                      primary: {
                        providerInstanceId: "codex",
                        model: "gpt-6.2-sol",
                        reasoningEffort: "low",
                      },
                      auxiliary: null,
                    },
                  },
                },
              },
            },
          },
        } as never),
      });

      const layer = makePivotMemorySkillServiceLayer({ userHome: tempHome }).pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            PivotMemorySkillStoreLive,
            ProjectDevlogStoreLive,
            mockRegistryLayer,
            mockSettingsLayer,
            NodeServices.layer,
          ),
        ),
        Layer.provideMerge(SqlitePersistence.layerMemory),
      );

      return Effect.gen(function* () {
        const service = yield* PivotMemorySkillService;
        const firstStatus = yield* service.getCuratorStatus({ limit: 5 });
        expect(firstStatus.config.resolvedAgentLabel).toBe("Codex · GPT-6.2-Astra");

        astraExhausted = true;
        const failoverStatus = yield* service.getCuratorStatus({ limit: 5 });
        expect(failoverStatus.config.resolvedAgentLabel).toBe("Codex · GPT-6.2-Sol");
      }).pipe(
        Effect.provide(layer),
        Effect.ensuring(
          Effect.sync(() => {
            NodeFS.rmSync(tempHome, { recursive: true, force: true });
          }),
        ),
      );
    },
  );

  it.effect(
    "uses conservative defer fallback when LLM fails, rejects ephemeral noise, and re-evaluates deferred items when LLM recovers with a wrapped transcription envelope",
    () => {
      const tempHome = NodeFS.mkdtempSync(
        NodePath.join(NodeOS.tmpdir(), "pivot-curator-fallback-"),
      );
      let failLlm = true;

      const mockRegistryLayer = Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
        listInstances: Effect.succeed([
          {
            snapshot: {
              getSnapshot: Effect.succeed({
                instanceId: "codex-default",
                driver: "codex",
                displayName: "Codex",
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated" },
                capabilities: { supportsTextGeneration: true },
                models: [
                  { slug: "gpt-6.2-astra", name: "GPT-6.2-Astra", supportsTextGeneration: true },
                ],
              }),
            },
          },
        ]),
      } as unknown as ProviderInstanceRegistry.ProviderInstanceRegistry["Service"]);

      const mockTextGenLayer = Layer.succeed(TextGeneration.TextGeneration, {
        generateTranscriptionPostProcessing: ({ prompt }: { readonly prompt: string }) =>
          Effect.suspend(() => {
            if (failLlm) {
              return Effect.fail(
                new TextGenerationError({
                  operation: "generateTranscriptionPostProcessing",
                  detail: "429 upstream rate limit",
                }),
              );
            }
            const candSection = prompt.split("[Candidates to Audit")[1] ?? "";
            const candLine = candSection.split("\n")[1] ?? "[]";
            const candidates = JSON.parse(candLine) as Array<{ id: string; title: string }>;
            const novelCand = candidates.find((c) => c.title.includes("GSC sync timeout"));
            const innerPayload = {
              runSummary: "大模型已深度重审暂留经验并采纳核心修复规范。",
              decisions: novelCand
                ? [
                    {
                      action: "adopt",
                      sourceMemoryIds: [novelCand.id],
                      mergeTargetId: null,
                      category: "pitfall",
                      tier: "L2_project",
                      projectName: "newssite",
                      title:
                        "[newssite] 避坑经验: [newssite] 避坑经验: GSC sync timeout 需分批拉取",
                      summary: "GSC sync 大站点必须按日分批防超时",
                      content:
                        "GSC API 超过 25000 行会超时，务必按日期窗口分批拉取并做幂等 upsert。",
                      tags: ["newssite", "SEO与内容"],
                      skillName: null,
                      confidence: 0.92,
                      reason: "含明确根因与解决方案，现有技能库无覆盖。",
                    },
                  ]
                : [],
            };
            // Double-wrapped envelope just like real TextGeneration schema returns when model mirrors {"transcription": "..."}
            return Effect.succeed({
              transcription: JSON.stringify({ transcription: JSON.stringify(innerPayload) }),
            });
          }),
      } as unknown as TextGeneration.TextGeneration["Service"]);

      const layer = makePivotMemorySkillServiceLayer({ userHome: tempHome }).pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            PivotMemorySkillStoreLive,
            ProjectDevlogStoreLive,
            mockRegistryLayer,
            mockTextGenLayer,
            NodeServices.layer,
          ),
        ),
        Layer.provideMerge(SqlitePersistence.layerMemory),
      );

      return Effect.gen(function* () {
        const service = yield* PivotMemorySkillService;

        const noiseMem = yield* service.saveMemory({
          scope: "project",
          projectId: "proj-demo",
          projectName: "newssite",
          tier: "L3_episodic",
          category: "fact",
          title: "状态同步",
          content: "好的收到，正在检查",
          status: "pending",
        });

        const novelMem = yield* service.saveMemory({
          scope: "project",
          projectId: "proj-demo",
          projectName: "newssite",
          tier: "L3_episodic",
          category: "pitfall",
          title: "[newssite] 避坑经验: [newssite] 避坑经验: GSC sync timeout 排查",
          content:
            "根因：GSC sync 一次性拉取全量 25000+ URL 导致请求超时失败，修复方案为按天拆分窗口并确保幂等写入。",
          status: "pending",
        });

        // 1. Run while LLM fails -> conservative fallback: noise rejected, novel deferred (NOT auto-adopted)
        const fallbackRes = yield* service.runExperienceCurator({
          locale: "zh-CN",
          trigger: "manual",
        });
        expect(fallbackRes.run.agentLabel).toContain("降级保守模式");
        expect(fallbackRes.run.summary).toContain("429 upstream rate limit");
        expect(fallbackRes.run.adoptedCount).toBe(0);
        expect(fallbackRes.run.rejectedCount).toBe(1);
        expect(fallbackRes.run.decisions.some((d) => d.action === "defer")).toBe(true);

        const noiseAfterFallback = fallbackRes.items.find((m) => m.id === noiseMem.id);
        const novelAfterFallback = fallbackRes.items.find((m) => m.id === novelMem.id);
        expect(noiseAfterFallback?.status).toBe("disabled");
        expect(novelAfterFallback?.status).toBe("pending");

        // 2. Recover LLM -> previously deferred pending memory IS picked up and cleanly adopted
        failLlm = false;
        const recoveredRes = yield* service.runExperienceCurator({
          locale: "zh-CN",
          trigger: "manual",
        });
        expect(recoveredRes.run.agentLabel).toBe("Codex · GPT-6.2-Astra");
        expect(recoveredRes.run.adoptedCount).toBe(1);
        const novelAfterRecovery = recoveredRes.items.find((m) => m.id === novelMem.id);
        expect(novelAfterRecovery?.status).toBe("active");
        expect(novelAfterRecovery?.title).toBe("GSC sync timeout 需分批拉取");
      }).pipe(
        Effect.provide(layer),
        Effect.ensuring(
          Effect.sync(() => {
            NodeFS.rmSync(tempHome, { recursive: true, force: true });
          }),
        ),
      );
    },
  );

  it.effect(
    "extracts linked repository path facts automatically, syncs AGENTS.md & CLAUDE.md, and injects L0 progressive log pointer into new threads",
    () => {
      const tempHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "pivot-ms-path-home-"));
      const tempProj = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "pivot-ms-path-proj-"));
      NodeFS.writeFileSync(
        NodePath.join(tempProj, "AGENTS.md"),
        "# Custom Rules\n\n- Keep trading charts responsive.\n",
      );
      NodeFS.mkdirSync(NodePath.join(tempProj, "docs", "project-log"), { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(tempProj, "docs", "project-log", "INDEX.md"),
        "# L0 Index\n",
      );

      const layer = makePivotMemorySkillServiceLayer({ userHome: tempHome }).pipe(
        Layer.provideMerge(
          Layer.mergeAll(PivotMemorySkillStoreLive, ProjectDevlogStoreLive, NodeServices.layer),
        ),
        Layer.provideMerge(SqlitePersistence.layerMemory),
      );

      return Effect.gen(function* () {
        const service = yield* PivotMemorySkillService;
        const sql = yield* SqlClient.SqlClient;

        yield* sql`
          INSERT INTO projection_projects (project_id, title, workspace_root, scripts_json, created_at, updated_at)
          VALUES ('proj-demoapp', 'pivot', ${tempProj}, '[]', '2026-11-28T01:00:00.000Z', '2026-11-28T01:00:00.000Z')
        `;

        const extracted = yield* service.extractMemoriesFromTurn({
          projectId: "proj-demoapp",
          threadId: "thread-old",
          messageId: "msg-demoapp-1",
          userPrompt:
            "demoapp 的本地代码路径在 /Users/dev/projects/demoapp，负责用 iframe 嵌入 pivot 行情工作台",
          assistantReply: "好的，已定位 demoapp 宿主页的 iframe 样式。",
        });
        expect(extracted.addedCount).toBe(1);

        const memories = yield* service.listMemories({
          projectId: "proj-demoapp",
          status: "active",
        });
        const pathFact = memories.find((m) => m.content.includes("/Users/dev/projects/demoapp"));
        expect(pathFact).toBeDefined();
        expect(pathFact?.tier).toBe("L2_project");
        expect(pathFact?.category).toBe("fact");
        expect(pathFact?.pinned).toBe(true);

        // Auto-sync wrote AGENTS.md managed block (preserving custom rules) & CLAUDE.md
        const agentsContent = NodeFS.readFileSync(NodePath.join(tempProj, "AGENTS.md"), "utf8");
        expect(agentsContent).toContain("Keep trading charts responsive.");
        expect(agentsContent).toContain("/Users/dev/projects/demoapp");
        expect(agentsContent).toContain("docs/project-log/INDEX.md");

        const claudeContent = NodeFS.readFileSync(NodePath.join(tempProj, "CLAUDE.md"), "utf8");
        expect(claudeContent).toContain("@AGENTS.md");

        // Brand-new thread receives both the demoapp path AND the L0 progressive disclosure pointer
        const injection = yield* service.buildTurnInjection({
          projectId: "proj-demoapp",
          projectCwd: tempProj,
          threadId: "thread-brand-new",
          userMessageText: "为什么在 demoapp 里嵌入还是被截断了？",
          isFirstTurnInProviderThread: true,
        });
        expect(injection.recalledMemoryIds).toContain(pathFact!.id);
        expect(injection.prefix).toContain("/Users/dev/projects/demoapp");
        expect(injection.prefix).toContain("docs/project-log/INDEX.md");
        expect(injection.prefix).toContain("Progressive Disclosure");
      }).pipe(
        Effect.provide(layer),
        Effect.ensuring(
          Effect.sync(() => {
            NodeFS.rmSync(tempHome, { recursive: true, force: true });
            NodeFS.rmSync(tempProj, { recursive: true, force: true });
          }),
        ),
      );
    },
  );
});
