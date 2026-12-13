// @effect-diagnostics nodeBuiltinImport:off -- Uses node:fs, node:os, node:path in test harness to verify disk-materialized project logs.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { PivotRouterRuntimeStatus } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { LocalRouterRuntimeService } from "./LocalRouterRuntimeService.ts";
import {
  PivotMemorySkillService,
  makePivotMemorySkillServiceLayer,
} from "./PivotMemorySkillService.ts";
import { PivotMemorySkillStoreLive } from "./PivotMemorySkillStore.ts";
import {
  applyDecisionToEntries,
  deriveRequirementTitle,
  normalizeTitleForDedup,
  parseLlmClusteringJson,
  ProjectDevlogService,
  ProjectDevlogServiceLive,
  stripThinkingTags,
} from "./ProjectDevlogService.ts";
import { ProjectDevlogStoreLive } from "./ProjectDevlogStore.ts";

const testLayer = ProjectDevlogServiceLive.pipe(
  Layer.provide(ProjectDevlogStoreLive),
  Layer.provideMerge(SqlitePersistence.layerMemory),
);

function seedProjectThread(
  sql: SqlClient.SqlClient,
  opts: {
    readonly projectId: string;
    readonly projectTitle: string;
    readonly threadId: string;
    readonly threadTitle: string;
    readonly createdAt: string;
    readonly isRunning?: boolean;
    readonly messages: ReadonlyArray<{
      readonly id: string;
      readonly role: "user" | "assistant";
      readonly text: string;
      readonly createdAt: string;
    }>;
  },
) {
  return Effect.gen(function* () {
    yield* sql`
      INSERT OR IGNORE INTO projection_projects (
        project_id, title, workspace_root, scripts_json, created_at, updated_at
      ) VALUES (
        ${opts.projectId}, ${opts.projectTitle}, '/tmp/proj', '[]', ${opts.createdAt}, ${opts.createdAt}
      )
    `;

    const threadPayload = JSON.stringify({
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: opts.threadId },
    });
    yield* sql`
      INSERT OR REPLACE INTO orchestration_v2_projection_threads (
        thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
        created_at, updated_at, payload_json
      ) VALUES (
        ${opts.threadId}, ${opts.projectId}, ${opts.threadTitle}, 'codex', 'full-access', 'default',
        ${opts.createdAt}, ${opts.createdAt}, ${threadPayload}
      )
    `;

    if (opts.isRunning) {
      yield* sql`
        INSERT OR REPLACE INTO orchestration_v2_projection_runs (
          run_id, thread_id, ordinal, provider, status, requested_at, payload_json
        ) VALUES (
          ${`run-${opts.threadId}`}, ${opts.threadId}, 1, 'codex', 'running', ${opts.createdAt}, '{}'
        )
      `;
    }

    for (const msg of opts.messages) {
      const payload = JSON.stringify({
        createdBy: msg.role === "user" ? "user" : "agent",
        text: msg.text,
      });
      yield* sql`
        INSERT OR REPLACE INTO orchestration_v2_projection_messages (
          message_id, thread_id, role, streaming, created_at, updated_at, payload_json
        ) VALUES (
          ${msg.id}, ${opts.threadId}, ${msg.role}, 0, ${msg.createdAt}, ${msg.createdAt}, ${payload}
        )
      `;
    }
  });
}

describe("ProjectDevlogService (Project-wide requirement timeline & merging)", () => {
  it.effect(
    "aggregates multi-thread project history, captures initial requirement, and merges iterative refinements into single entries",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const service = yield* ProjectDevlogService;

        // Thread 1: Initial requirement + iterative refinement inside the same thread
        yield* seedProjectThread(sql, {
          projectId: "proj-trading",
          projectTitle: "pivot",
          threadId: "t-1",
          threadTitle: "规划本地 TradingView 看盘工具",
          createdAt: "2026-11-27T01:00:00.000Z",
          messages: [
            {
              id: "m-1",
              role: "user",
              text: "我想做一个本地运行的 TradingView 看盘工具，支持实时 K 线与自定义指标",
              createdAt: "2026-11-27T01:00:01.000Z",
            },
            {
              id: "m-2",
              role: "assistant",
              text: "已完成本地看盘工具整体架构与 K 线图表渲染模块初版。",
              createdAt: "2026-11-27T01:02:00.000Z",
            },
            {
              id: "m-3",
              role: "user",
              text: "改一下 K 线配色，阳线用绿色，阴线用红色，刚才缩放有点卡",
              createdAt: "2026-11-27T01:05:00.000Z",
            },
            {
              id: "m-4",
              role: "assistant",
              text: "已调整红绿配色并优化了 K 线缩放帧率。",
              createdAt: "2026-11-27T01:07:00.000Z",
            },
          ],
        });

        // Thread 2: Brand-new distinct requirement (Whiteboard) + bugfix follow-up
        yield* seedProjectThread(sql, {
          projectId: "proj-trading",
          projectTitle: "pivot",
          threadId: "t-2",
          threadTitle: "对话框增加白板画图功能",
          createdAt: "2026-11-27T02:00:00.000Z",
          isRunning: true,
          messages: [
            {
              id: "m-5",
              role: "user",
              text: "在对话框左下角添加一个白板功能，画完示意图后自动插入对话框发给 AI",
              createdAt: "2026-11-27T02:00:01.000Z",
            },
            {
              id: "m-6",
              role: "assistant",
              text: "已实现悬浮白板组件，支持画笔、箭头、矩形和高清 PNG 导出。",
              createdAt: "2026-11-27T02:04:00.000Z",
            },
            {
              id: "m-7",
              role: "user",
              text: "修一下刚才的菜单，点击加号打不开白板选项",
              createdAt: "2026-11-27T02:06:00.000Z",
            },
            {
              id: "m-8",
              role: "assistant",
              text: "已移除阻止弹出的 pointerdown 拦截，菜单点击正常展开。",
              createdAt: "2026-11-27T02:07:00.000Z",
            },
          ],
        });

        const devlog = yield* service.getDevlog("proj-trading");

        expect(devlog.schemaVersion).toBe(3);
        expect(devlog.projectName).toBe("pivot");
        expect(devlog.initialRequirement).toContain("TradingView");
        expect(devlog.initialRequirementTitle).toBeTruthy();
        expect(devlog.totalThreadCount).toBe(2);
        // Turn 1 anchors the root node; subsequent turns (m-3, m-5+m-7) expand onto the timeline (#1, #2).
        expect(devlog.entries).toHaveLength(2);

        const req1 = devlog.entries[0]!;
        const req2 = devlog.entries[1]!;
        expect(req1.ordinal).toBe(1);
        expect(req1.status).toBe("completed");
        expect(req1.iterations.map((it) => it.id)).toEqual(["iter-m-3"]);
        expect(req1.threadIds).toEqual(["t-1"]);

        expect(req2.ordinal).toBe(2);
        expect(req2.status).toBe("in_progress");
        expect(req2.iterations).toHaveLength(2);
        expect(req2.subRequirements).toHaveLength(2);
        expect(req2.subRequirements!.flatMap((sub) => sub.iterationIds)).toEqual([
          "iter-m-5",
          "iter-m-7",
        ]);
        expect(req2.threadIds).toEqual(["t-2"]);

        // Manual edit, split, and merge round-trip
        const renamed = yield* service.updateEntry({
          projectId: "proj-trading",
          entryId: req2.id,
          title: "白板示意图绘制工具",
        });
        expect(renamed.entries[1]?.title).toBe("白板示意图绘制工具");
        expect(renamed.entries[1]?.userEdited).toBe(true);

        const split = yield* service.splitIteration({
          projectId: "proj-trading",
          entryId: req2.id,
          iterationId: req2.iterations[1]!.id,
          newTitle: "修复白板菜单弹出",
        });
        expect(split.entries).toHaveLength(3);

        const merged = yield* service.mergeEntries({
          projectId: "proj-trading",
          sourceEntryId: split.entries[2]!.id,
          targetEntryId: split.entries[1]!.id,
        });
        expect(merged.entries).toHaveLength(2);
        expect(merged.entries[1]?.iterations).toHaveLength(2);
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "expands single-thread multi-feature iterations onto distinct timeline nodes while merging tight rework",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const service = yield* ProjectDevlogService;

        yield* seedProjectThread(sql, {
          projectId: "proj-pivot-real",
          projectTitle: "pivot",
          threadId: "t-main",
          threadTitle: "规划本地 TradingView 看盘工具",
          createdAt: "2026-11-27T01:00:00.000Z",
          messages: [
            {
              id: "m-root",
              role: "user",
              text: "我想在本地复刻一个tradingview，具备它k线看盘和用代码添加指标在图上，并把策略可视化在图表上的功能",
              createdAt: "2026-11-27T01:00:01.000Z",
            },
            {
              id: "m-root-a",
              role: "assistant",
              text: "已输出本地复刻 TradingView 的规划文档。",
              createdAt: "2026-11-27T01:02:00.000Z",
            },
            {
              id: "m-f1",
              role: "user",
              text: "我看很多按钮都不能点，都是空的，而且数据是不是也是假数据啊，没有接入真正行情",
              createdAt: "2026-11-27T01:10:00.000Z",
            },
            {
              id: "m-f1-a",
              role: "assistant",
              text: "已修复空按钮并接入真实市场行情源。",
              createdAt: "2026-11-27T01:12:00.000Z",
            },
            {
              id: "m-f2",
              role: "user",
              text: "现在这个框架可以，把数据给补全吧，接入币安、OK、Bybit、Hyperliquid 还有美股港股A股行情",
              createdAt: "2026-11-27T01:20:00.000Z",
            },
            {
              id: "m-f2-a",
              role: "assistant",
              text: "已补全加密货币与美股港股A股多市场行情数据源。",
              createdAt: "2026-11-27T01:25:00.000Z",
            },
            {
              id: "m-f3",
              role: "user",
              text: "做成和 TradingView 一样的，可以直接全局搜索所有币种，然后币种后面带数据源标注",
              createdAt: "2026-11-27T01:30:00.000Z",
            },
            {
              id: "m-f3-a",
              role: "assistant",
              text: "已实现跨市场币种搜索及数据源标签展示。",
              createdAt: "2026-11-27T01:35:00.000Z",
            },
            {
              id: "m-f4",
              role: "user",
              text: "这些所有指标都应该能够编辑，动态调整他们的参数",
              createdAt: "2026-11-27T01:40:00.000Z",
            },
            {
              id: "m-f4-a",
              role: "assistant",
              text: "已支持所有内置指标参数的动态编辑。",
              createdAt: "2026-11-27T01:45:00.000Z",
            },
            {
              id: "m-f5",
              role: "user",
              text: "这里我把某个指标后面的圆圈点掉，图上应该不显示才对，增加指标显示开关控制",
              createdAt: "2026-11-27T01:50:00.000Z",
            },
            {
              id: "m-f5-a",
              role: "assistant",
              text: "已接入指标显示/隐藏状态控制。",
              createdAt: "2026-11-27T01:55:00.000Z",
            },
            {
              id: "m-f5-fix",
              role: "user",
              text: "把圆圈换成眼睛，然后那个设置小图标特征再明显些",
              createdAt: "2026-11-27T02:00:00.000Z",
            },
            {
              id: "m-f5-fix-a",
              role: "assistant",
              text: "已将圆圈替换为睁眼/闭眼开关图标并强化设置图标。",
              createdAt: "2026-11-27T02:02:00.000Z",
            },
            {
              id: "m-f6",
              role: "user",
              text: "把做好的行情工作台并入 DEMO，在左边导航栏下面新增技术分析一级菜单",
              createdAt: "2026-11-27T02:10:00.000Z",
            },
            {
              id: "m-f6-a",
              role: "assistant",
              text: "已将行情工作台并入 DEMO 并在左侧导航新增技术分析菜单。",
              createdAt: "2026-11-27T02:15:00.000Z",
            },
            {
              id: "m-f6-fix",
              role: "user",
              text: "在demoapp中，显示不正常",
              createdAt: "2026-11-27T02:20:00.000Z",
            },
            {
              id: "m-f6-fix-a",
              role: "assistant",
              text: "已修复 DEMO iframe 嵌套高度截断问题。",
              createdAt: "2026-11-27T02:25:00.000Z",
            },
          ],
        });

        const devlog = yield* service.getDevlog("proj-pivot-real");

        expect(devlog.schemaVersion).toBe(3);
        expect(devlog.initialRequirement).toContain("复刻一个tradingview");
        expect(devlog.initialRequirementTitle).toBeTruthy();
        expect(devlog.entries.length).toBeGreaterThanOrEqual(4);

        // Tight icon tweak should merge into the indicator toggle node rather than creating clutter.
        const toggleEntry = devlog.entries.find((e) =>
          e.iterations.some((it) => it.messageId === "m-f5"),
        );
        expect(toggleEntry).toBeDefined();
        expect(toggleEntry!.iterations.some((it) => it.messageId === "m-f5-fix")).toBe(true);

        // Tight DEMO bugfix should merge into the DEMO integration node.
        const demoappEntry = devlog.entries.find((e) =>
          e.iterations.some((it) => it.messageId === "m-f6"),
        );
        expect(demoappEntry).toBeDefined();
        expect(demoappEntry!.iterations.some((it) => it.messageId === "m-f6-fix")).toBe(true);
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "automatically upgrades legacy schemaVersion=1 devlog payloads to schemaVersion=3",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const service = yield* ProjectDevlogService;

        yield* seedProjectThread(sql, {
          projectId: "proj-v1-upgrade",
          projectTitle: "pivot",
          threadId: "t-v1",
          threadTitle: "本地看盘工作台",
          createdAt: "2026-11-27T01:00:00.000Z",
          messages: [
            {
              id: "v1-m1",
              role: "user",
              text: "搭建本地 TradingView 看盘工作台，支持多指标和回测",
              createdAt: "2026-11-27T01:00:01.000Z",
            },
            {
              id: "v1-m2",
              role: "user",
              text: "在工具栏做成可全局搜索币种并标注交易所数据源",
              createdAt: "2026-11-27T01:10:00.000Z",
            },
          ],
        });

        // Simulate an old schema v1 devlog row where both turns were collapsed into entry #1
        const legacyPayload = JSON.stringify({
          projectId: "proj-v1-upgrade",
          projectName: "pivot",
          initialRequirement: "搭建本地 TradingView 看盘工作台，支持多指标和回测",
          initialThreadId: "t-v1",
          projectStartedAt: "2026-11-27T01:00:00.000Z",
          entries: [
            {
              id: "legacy-1",
              ordinal: 1,
              title: "本地看盘工作台",
              summary: "包含所有需求",
              status: "completed",
              changes: ["搭建并加搜索"],
              threadIds: ["t-v1"],
              iterations: [
                {
                  id: "iter-v1-m1",
                  threadId: "t-v1",
                  threadTitle: "本地看盘工作台",
                  messageId: "v1-m1",
                  userPrompt: "搭建本地 TradingView 看盘工作台，支持多指标和回测",
                  changeSummary: "搭建工作台",
                  createdAt: "2026-11-27T01:00:01.000Z",
                },
                {
                  id: "iter-v1-m2",
                  threadId: "t-v1",
                  threadTitle: "本地看盘工作台",
                  messageId: "v1-m2",
                  userPrompt: "在工具栏做成可全局搜索币种并标注交易所数据源",
                  changeSummary: "全局搜索",
                  createdAt: "2026-11-27T01:10:00.000Z",
                },
              ],
              firstRequestedAt: "2026-11-27T01:00:01.000Z",
              lastUpdatedAt: "2026-11-27T01:10:00.000Z",
              userEdited: false,
            },
          ],
          processedMessageIds: ["v1-m1", "v1-m2"],
          totalThreadCount: 1,
          engineUsed: "heuristic",
          updatedAt: "2026-11-27T01:15:00.000Z",
        });

        yield* sql`
          INSERT INTO pivot_project_devlogs (project_id, project_name, payload_json, updated_at)
          VALUES ('proj-v1-upgrade', 'pivot', ${legacyPayload}, '2026-11-27T01:15:00.000Z')
        `;

        const upgraded = yield* service.getDevlog("proj-v1-upgrade");
        expect(upgraded.schemaVersion).toBe(3);
        expect(upgraded.initialRequirementTitle).toBeTruthy();
        // Root turn v1-m1 stays at root; v1-m2 expands cleanly onto the timeline as #1
        expect(upgraded.entries).toHaveLength(1);
        expect(upgraded.entries[0]?.iterations.map((it) => it.messageId)).toEqual(["v1-m2"]);
      }).pipe(Effect.provide(testLayer)),
  );

  it("strips <think> blocks before parsing LLM clustering JSON", () => {
    const turn = {
      messageId: "m-think",
      threadId: "t-think",
      threadTitle: "修复 DEMO 技术分析页面显示异常",
      threadCreatedAt: "2026-11-28T10:00:00.000Z",
      threadIsActive: false,
      userPrompt: "在demoapp中，显示不正常",
      rawUserPrompt: "在demoapp中，显示不正常",
      assistantSummary: "已修复 DEMO iframe 嵌套高度截断问题。",
      createdAt: "2026-11-28T10:00:00.000Z",
    };

    const parsed = parseLlmClusteringJson(
      `<think>用户在 DEMO 里反馈显示不正常，应该输出简洁标题。</think>\n\`\`\`json\n{"action":"new","targetOrdinal":null,"title":"修复 DEMO 技术分析页面显示异常","summary":"修复工作台嵌入 DEMO 后的高度显示异常","subRequirementAction":"new","targetSubIndex":null,"subTitle":"修复页面高度截断","subSummary":"解决 iframe 嵌套显示异常","changeSummary":"修复 DEMO iframe 高度"}\n\`\`\``,
      [],
      turn,
    );

    expect(parsed).not.toBeNull();
    expect(parsed?.action).toBe("new");
    expect(parsed?.title).toBe("修复 DEMO 技术分析页面显示异常");
    expect(parsed?.subTitle).toBe("修复页面高度截断");

    expect(stripThinkingTags("<think>unclosed reasoning")).toBe("");
  });

  it("rejects fragmentary location clauses and shortens file paths in fallback titles", () => {
    expect(
      deriveRequirementTitle("在demoapp中，显示不正常", "修复 DEMO 技术分析页面显示异常"),
    ).toBe("修复 DEMO 技术分析页面显示异常");

    expect(
      deriveRequirementTitle("从截图来看 在demoapp中，还是不行", "修复 DEMO 技术分析页面显示异常"),
    ).toBe("修复 DEMO 技术分析页面显示异常");

    expect(
      deriveRequirementTitle(
        "/Users/demo/projects/Example-Weather-Dashboard 这个项目里接入行情工作台",
        "接入行情工作台",
      ),
    ).toBe("接入行情工作台");
  });

  it.effect(
    "prefers qwen3-8b when downloaded and sends non-thinking chat_template_kwargs, falling back to qwen3-4b-instruct otherwise",
    () =>
      Effect.gen(function* () {
        const requests: Array<{
          readonly messages?: ReadonlyArray<{ readonly role?: string; readonly content?: string }>;
          readonly chat_template_kwargs?: { readonly enable_thinking?: boolean };
        }> = [];
        let callIndex = 0;

        const server = NodeHttp.createServer((req, res) => {
          const chunks: Array<Buffer> = [];
          req.on("data", (chunk) =>
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)),
          );
          req.on("end", () => {
            const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
              readonly messages?: ReadonlyArray<{
                readonly role?: string;
                readonly content?: string;
              }>;
              readonly chat_template_kwargs?: { readonly enable_thinking?: boolean };
            };
            requests.push(body);
            callIndex += 1;
            const content =
              callIndex % 2 === 1
                ? `<think>summarizing root</think>{"title":"本地复刻 TradingView 看盘工具"}`
                : `<think>summarizing turn</think>{"action":"new","targetOrdinal":null,"title":"修复 DEMO 技术分析页面显示异常","summary":"修复工作台嵌入 DEMO 后的高度显示异常","subRequirementAction":"new","targetSubIndex":null,"subTitle":"修复页面高度截断","subSummary":"修复嵌套高度与滚轮问题","changeSummary":"修复 DEMO 嵌套高度"}`;
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ choices: [{ message: { content } }] }));
          });
        });

        yield* Effect.promise(
          () =>
            new Promise<void>((resolve) => {
              server.listen(0, "127.0.0.1", () => resolve());
            }),
        );

        try {
          const address = server.address();
          const port = typeof address === "object" && address !== null ? address.port : 0;
          const ensuredPresets: Array<string> = [];

          const stubRuntimeStatus: PivotRouterRuntimeStatus = {
            state: "ready",
            activePreset: null,
            activeLoraVersion: null,
            llamaServerPath: "/usr/local/bin/llama-server",
            llamaServerAvailable: true,
            port: null,
            mlxAvailable: false,
            lastUsedAt: null,
            lastError: null,
            models: [],
          };

          const makeRuntimeLayer = (downloadedPresets: ReadonlySet<string>) =>
            Layer.succeed(
              LocalRouterRuntimeService,
              LocalRouterRuntimeService.of({
                getModelsDir: () => "/tmp/models",
                getStatus: () => Effect.succeed(stubRuntimeStatus),
                isModelDownloaded: (preset) => downloadedPresets.has(preset),
                getModelPath: (preset) => `/tmp/models/${preset}.gguf`,
                downloadModel: () => Effect.succeed(stubRuntimeStatus),
                ensureRunning: (options) => {
                  ensuredPresets.push(options.preset);
                  if (!downloadedPresets.has(options.preset)) return Effect.succeed(null);
                  return Effect.succeed({
                    endpointUrl: `http://127.0.0.1:${String(port)}`,
                    port,
                    preset: options.preset,
                    loraVersion: null,
                  });
                },
                getActiveEndpointIfReady: () => null,
                touchUsage: () => {},
                stop: () => Effect.succeed(stubRuntimeStatus),
                isMlxAvailable: () => Effect.succeed(false),
              }),
            );

          const layer8b = ProjectDevlogServiceLive.pipe(
            Layer.provide(ProjectDevlogStoreLive),
            Layer.provide(makeRuntimeLayer(new Set(["qwen3-8b", "qwen3-4b-instruct"]))),
            Layer.provideMerge(SqlitePersistence.layerMemory),
          );

          yield* Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const service = yield* ProjectDevlogService;
            yield* seedProjectThread(sql, {
              projectId: "proj-8b",
              projectTitle: "pivot",
              threadId: "t-8b",
              threadTitle: "修复 DEMO 技术分析页面显示异常",
              createdAt: "2026-11-28T01:00:00.000Z",
              messages: [
                {
                  id: "m8-root",
                  role: "user",
                  text: "我想在本地复刻一个 TradingView 看盘工具",
                  createdAt: "2026-11-28T01:00:01.000Z",
                },
                {
                  id: "m8-2",
                  role: "user",
                  text: "在demoapp中，显示不正常",
                  createdAt: "2026-11-28T01:05:00.000Z",
                },
              ],
            });

            const devlog = yield* service.getDevlog("proj-8b");
            expect(devlog.engineUsed).toBe("local:qwen3-8b");
            expect(devlog.entries[0]?.title).toBe("修复 DEMO 技术分析页面显示异常");
          }).pipe(Effect.provide(layer8b));

          expect(ensuredPresets[0]).toBe("qwen3-8b");
          expect(requests[0]?.chat_template_kwargs?.enable_thinking).toBe(false);
          expect(requests[0]?.messages?.[0]?.content?.startsWith("/no_think")).toBe(true);

          const layer4bFallback = ProjectDevlogServiceLive.pipe(
            Layer.provide(ProjectDevlogStoreLive),
            Layer.provide(makeRuntimeLayer(new Set(["qwen3-4b-instruct"]))),
            Layer.provideMerge(SqlitePersistence.layerMemory),
          );

          yield* Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const service = yield* ProjectDevlogService;
            yield* seedProjectThread(sql, {
              projectId: "proj-4b",
              projectTitle: "pivot",
              threadId: "t-4b",
              threadTitle: "修复 DEMO 技术分析页面显示异常",
              createdAt: "2026-11-28T01:00:00.000Z",
              messages: [
                {
                  id: "m4-root",
                  role: "user",
                  text: "我想在本地复刻一个 TradingView 看盘工具",
                  createdAt: "2026-11-28T01:00:01.000Z",
                },
                {
                  id: "m4-2",
                  role: "user",
                  text: "在demoapp中，显示不正常",
                  createdAt: "2026-11-28T01:05:00.000Z",
                },
              ],
            });

            const devlog = yield* service.getDevlog("proj-4b");
            expect(devlog.engineUsed).toBe("local:qwen3-4b-instruct");
          }).pipe(Effect.provide(layer4bFallback));
        } finally {
          server.close();
        }
      }),
  );

  it.effect(
    "materializes progressive-disclosure docs/project-log/ files with file changes, pitfalls, full paths, and preserves user notes",
    () => {
      const tempHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "pivot-devlog-home-"));
      const tempProj = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "pivot-devlog-proj-"));
      const notesDir = NodePath.join(tempProj, "docs", "project-log");
      const reqDir = NodePath.join(notesDir, "requirements");
      NodeFS.mkdirSync(reqDir, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(notesDir, "NOTES.md"), "# 人工保留笔记\n不要删除我。\n");
      NodeFS.writeFileSync(
        NodePath.join(reqDir, "REQ-999.md"),
        "<!-- pivot-devlog:managed -->\n# Stale\n",
      );

      const baseStores = Layer.mergeAll(
        PivotMemorySkillStoreLive,
        ProjectDevlogStoreLive,
        NodeServices.layer,
      ).pipe(Layer.provideMerge(SqlitePersistence.layerMemory));

      const layer = Layer.mergeAll(
        ProjectDevlogServiceLive,
        makePivotMemorySkillServiceLayer({ userHome: tempHome }),
      ).pipe(Layer.provideMerge(baseStores));

      return Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const devlogService = yield* ProjectDevlogService;
        const memoryService = yield* PivotMemorySkillService;

        yield* sql`
          INSERT INTO projection_projects (
            project_id, title, workspace_root, scripts_json, created_at, updated_at
          ) VALUES (
            'proj-disk', 'pivot', ${tempProj}, '[]', '2026-11-28T01:00:00.000Z', '2026-11-28T01:00:00.000Z'
          )
        `;

        // Seed linked repo fact + pitfall memory
        yield* memoryService.saveMemory({
          scope: "project",
          projectId: "proj-disk",
          projectName: "pivot",
          tier: "L2_project",
          category: "fact",
          title: "关联路径：demoapp",
          content: "demoapp 宿主项目路径在 /Users/dev/projects/demoapp，负责 iframe 嵌入 pivot",
          pinned: true,
        });
        yield* memoryService.saveMemory({
          scope: "project",
          projectId: "proj-disk",
          projectName: "pivot",
          tier: "L3_episodic",
          category: "pitfall",
          title: "iframe 默认高度被截断",
          content:
            "宿主 iframe 未设置 flex:1 / height 导致只显示 150px，需在 demoapp 外层容器设置高度。",
        });

        const thread1Payload = JSON.stringify({
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: "td-1" },
        });
        const thread2Payload = JSON.stringify({
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: "td-2" },
        });
        yield* sql`
          INSERT INTO orchestration_v2_projection_threads (
            thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
            created_at, updated_at, payload_json
          ) VALUES
            ('td-1', 'proj-disk', 'K线工作台初始化', 'codex', 'full-access', 'default', '2026-11-28T01:00:00.000Z', '2026-11-28T01:10:00.000Z', ${thread1Payload}),
            ('td-2', 'proj-disk', '修复 demoapp 嵌入高度截断', 'codex', 'full-access', 'default', '2026-11-28T02:00:00.000Z', '2026-11-28T02:10:00.000Z', ${thread2Payload})
        `;

        const messages: ReadonlyArray<{
          id: string;
          tid: string;
          role: string;
          text: string;
          at: string;
        }> = [
          {
            id: "md-1",
            tid: "td-1",
            role: "user",
            text: "我想做一个本地 TradingView 行情工作台",
            at: "2026-11-28T01:00:01.000Z",
          },
          {
            id: "md-2",
            tid: "td-1",
            role: "assistant",
            text: "已完成行情工作台基础页面搭建。",
            at: "2026-11-28T01:02:00.000Z",
          },
          {
            id: "md-3",
            tid: "td-2",
            role: "user",
            text: "demoapp 路径在 /Users/dev/projects/demoapp，帮我排查为什么嵌入显示不正常报错截断",
            at: "2026-11-28T02:00:01.000Z",
          },
          {
            id: "md-4",
            tid: "td-2",
            role: "assistant",
            text: "根因是宿主 iframe 高度未撑开导致 150px 截断，已修复容器样式。",
            at: "2026-11-28T02:05:00.000Z",
          },
        ];
        for (const msg of messages) {
          const payload = JSON.stringify({
            createdBy: msg.role === "user" ? "user" : "agent",
            text: msg.text,
          });
          yield* sql`
            INSERT INTO orchestration_v2_projection_messages (
              message_id, thread_id, role, streaming, created_at, updated_at, payload_json
            ) VALUES (
              ${msg.id}, ${msg.tid}, ${msg.role}, 0, ${msg.at}, ${msg.at}, ${payload}
            )
          `;
        }

        const fileChangePayload = JSON.stringify({
          type: "file_change",
          fileName: "apps/agent-ui/public/style.css",
          additions: 12,
          deletions: 4,
        });
        yield* sql`
          INSERT INTO orchestration_v2_projection_turn_items (
            turn_item_id, thread_id, run_id, node_id, provider_thread_id, provider_turn_id,
            parent_item_id, ordinal, type, status, updated_at, payload_json
          ) VALUES (
            'fc-1', 'td-2', 'run-2', 'node-2', 'pt-2', 'pturn-2',
            NULL, 1, 'file_change', 'completed', '2026-11-28T02:04:00.000Z', ${fileChangePayload}
          )
        `;

        const devlog = yield* devlogService.getDevlog("proj-disk");
        expect(devlog.workspaceRoot).toBe(tempProj);
        expect(devlog.fileChanges).toHaveLength(1);
        expect(devlog.pitfalls?.length ?? 0).toBeGreaterThanOrEqual(1);
        expect(devlog.docsExport?.indexPath).toBe(NodePath.join(notesDir, "INDEX.md"));

        // L0 INDEX.md
        const indexMd = NodeFS.readFileSync(NodePath.join(notesDir, "INDEX.md"), "utf8");
        expect(indexMd).toContain("/Users/dev/projects/demoapp");
        expect(indexMd).toContain("PROGRESS.md");
        expect(indexMd).toContain("CHANGES.md");
        expect(indexMd).toContain("PITFALLS.md");
        expect(indexMd).toContain("NOTES.md");

        // L1 docs
        const changesMd = NodeFS.readFileSync(NodePath.join(notesDir, "CHANGES.md"), "utf8");
        expect(changesMd).toContain("apps/agent-ui/public/style.css");
        expect(changesMd).toContain("+12 / -4");

        const pitfallsMd = NodeFS.readFileSync(NodePath.join(notesDir, "PITFALLS.md"), "utf8");
        expect(pitfallsMd).toContain("iframe 默认高度被截断");

        const decisionsMd = NodeFS.readFileSync(NodePath.join(notesDir, "DECISIONS.md"), "utf8");
        expect(decisionsMd).toContain("/Users/dev/projects/demoapp");

        // L2 requirement doc keeps full path in rawUserPrompt and lists modified file
        const req1Md = NodeFS.readFileSync(NodePath.join(reqDir, "REQ-001.md"), "utf8");
        expect(req1Md).toContain("/Users/dev/projects/demoapp");
        expect(req1Md).toContain("apps/agent-ui/public/style.css");

        // Stale managed REQ-999.md cleaned up; user NOTES.md preserved
        expect(NodeFS.existsSync(NodePath.join(reqDir, "REQ-999.md"))).toBe(false);
        expect(NodeFS.existsSync(NodePath.join(notesDir, "NOTES.md"))).toBe(true);

        const notesPath = NodePath.join(notesDir, "NOTES.md");
        const readRequirement = () => NodeFS.readFileSync(NodePath.join(reqDir, "REQ-001.md"), "utf8");
        NodeFS.writeFileSync(notesPath, "Keep this note 原文");
        yield* devlogService.getDevlog("proj-disk", "en");
        expect(readRequirement()).toContain("## Overview");
        expect(readRequirement()).toContain("/Users/dev/projects/demoapp");
        yield* devlogService.getDevlog("proj-disk", "zh-CN");
        expect(readRequirement()).toContain("## 需求概述");
        expect(readRequirement()).not.toContain("## Overview");
        expect(NodeFS.readFileSync(notesPath, "utf8")).toBe("Keep this note 原文");

        // AGENTS.md & CLAUDE.md synced
        const agentsMd = NodeFS.readFileSync(NodePath.join(tempProj, "AGENTS.md"), "utf8");
        expect(agentsMd).toContain("/Users/dev/projects/demoapp");
        expect(agentsMd).toContain("docs/project-log/INDEX.md");
        expect(NodeFS.existsSync(NodePath.join(tempProj, "CLAUDE.md"))).toBe(true);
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
    "consolidates long multi-turn threads whose fallback title matches threadTitle into one card with sub-requirements",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const service = yield* ProjectDevlogService;

        yield* seedProjectThread(sql, {
          projectId: "proj-demo-agent",
          projectTitle: "SampleNotes",
          threadId: "t-init",
          threadTitle: "项目初始化与 GTO 布局整理",
          createdAt: "2026-11-04T01:00:00.000Z",
          messages: [
            {
              id: "pa-init-1",
              role: "user",
              text: "搭建 SampleNotes 德州扑克求解器后端与前端训练工作台",
              createdAt: "2026-11-04T01:00:01.000Z",
            },
          ],
        });

        const researchPrompts = [
          "针对六人桌多人底池翻前范围抽象与筹码深度敏感度做首轮采样验证",
          "把前位开源与跟注频率矩阵拆出来分析一下边界场景与误差分布结果",
          "对三人底池与四人底池的翻前树剪枝策略重新跑一遍 Monte Carlo 采样基准",
          "检查 BTN 和 CO 在面对 3bet 时的多人冷跟注范围与混合策略收敛表现",
          "对比不同尺度下注抽象对翻前多人 EV 损失与策略复杂度的影响评估报告",
          "重新检查 SB 与 BB 在前位加注后的多人底池防守门槛及赔率修正系数",
          "把刚才那批样本里的短筹码全下树分支补全到多人翻前solver配置里测试",
          "再核对一遍百个大盲深度下各位置紧凶范围交叉后的纳什均衡残差",
          "继续把多路底池翻前查表压缩方案和缓存索引写入求解器加载模块",
          "最后跑一次完整的多人翻前策略回归测试并汇总胜率变化统计结果",
        ];

        yield* seedProjectThread(sql, {
          projectId: "proj-demo-agent",
          projectTitle: "SampleNotes",
          threadId: "t-preflop",
          threadTitle: "多人和翻前算法研究",
          createdAt: "2026-11-12T02:12:00.000Z",
          messages: researchPrompts.flatMap((text, idx) => [
            {
              id: `pa-u-${idx}`,
              role: "user" as const,
              text,
              createdAt: `2026-11-12T02:${String(12 + idx * 4).padStart(2, "0")}:00.000Z`,
            },
            {
              id: `pa-a-${idx}`,
              role: "assistant" as const,
              text: `已完成第 ${idx + 1} 轮多人翻前算法实验与指标核对。`,
              createdAt: `2026-11-12T02:${String(13 + idx * 4).padStart(2, "0")}:00.000Z`,
            },
          ]),
        });

        const devlog = yield* service.getDevlog("proj-demo-agent");
        expect(devlog.schemaVersion).toBe(3);

        const preflopEntries = devlog.entries.filter(
          (entry) =>
            normalizeTitleForDedup(entry.title) === normalizeTitleForDedup("多人和翻前算法研究"),
        );
        expect(preflopEntries).toHaveLength(1);
        expect(preflopEntries[0]!.iterations).toHaveLength(researchPrompts.length);
        expect(preflopEntries[0]!.subRequirements!.length).toBeGreaterThanOrEqual(5);
        expect(preflopEntries[0]!.subRequirements!.flatMap((sub) => sub.iterationIds)).toHaveLength(
          researchPrompts.length,
        );

        const normalizedTitles = devlog.entries.map((entry) => normalizeTitleForDedup(entry.title));
        expect(new Set(normalizedTitles).size).toBe(normalizedTitles.length);
      }).pipe(Effect.provide(testLayer)),
  );

  it("prevents duplicate-title timeline entries even if an LLM returns action='new' with the same title", () => {
    const baseTurn = {
      threadId: "t-llm-dup",
      threadTitle: "多人和翻前算法研究",
      threadCreatedAt: "2026-11-12T02:00:00.000Z",
      threadIsActive: false,
      rawUserPrompt: "",
      assistantSummary: "",
    };

    let entries = applyDecisionToEntries(
      [],
      {
        ...baseTurn,
        messageId: "m-dup-1",
        userPrompt: "第一阶段构建六人桌翻前多人博弈树抽象模型",
        rawUserPrompt: "第一阶段构建六人桌翻前多人博弈树抽象模型",
        assistantSummary: "已完成六人桌翻前多人博弈树建模。",
        createdAt: "2026-11-12T02:10:00.000Z",
      },
      {
        action: "new",
        targetOrdinal: null,
        title: "多人和翻前算法研究",
        summary: "推进多人翻前算法建模与验证",
        subRequirementAction: "new",
        targetSubIndex: null,
        subTitle: "构建多人翻前博弈树",
        subSummary: "建立六人桌多人博弈树抽象",
        changeSummary: "完成多人翻前博弈树初版",
      },
    );

    entries = applyDecisionToEntries(
      entries,
      {
        ...baseTurn,
        messageId: "m-dup-2",
        userPrompt: "第二阶段调整多人 3bet 池收敛阈值并验证误差",
        rawUserPrompt: "第二阶段调整多人 3bet 池收敛阈值并验证误差",
        assistantSummary: "已完成阈值调整与回归误差验证。",
        createdAt: "2026-11-12T02:20:00.000Z",
      },
      {
        action: "new",
        targetOrdinal: null,
        title: "多人和翻前算法研究",
        summary: "调整多人 3bet 池收敛阈值",
        subRequirementAction: "new",
        targetSubIndex: null,
        subTitle: "调整 3bet 收敛阈值",
        subSummary: "调整阈值并验证策略误差",
        changeSummary: "优化 3bet 池收敛阈值",
      },
    );

    expect(entries).toHaveLength(1);
    expect(entries[0]!.iterations).toHaveLength(2);
    expect(entries[0]!.subRequirements!.map((s) => s.title)).toEqual([
      "构建多人翻前博弈树",
      "调整 3bet 收敛阈值",
    ]);
  });

  it.effect(
    "rebuilds legacy schemaVersion=2 devlog rows containing duplicate-title cards on getDevlog",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const service = yield* ProjectDevlogService;

        yield* seedProjectThread(sql, {
          projectId: "proj-v2-dup-upgrade",
          projectTitle: "SampleNotes",
          threadId: "t-v2-root",
          threadTitle: "初始化项目",
          createdAt: "2026-11-10T01:00:00.000Z",
          messages: [
            {
              id: "v2-r1",
              role: "user",
              text: "初始化项目结构与 solver 核心目录",
              createdAt: "2026-11-10T01:00:01.000Z",
            },
          ],
        });

        yield* seedProjectThread(sql, {
          projectId: "proj-v2-dup-upgrade",
          projectTitle: "SampleNotes",
          threadId: "t-v2-algo",
          threadTitle: "多人和翻前算法研究",
          createdAt: "2026-11-12T01:00:00.000Z",
          messages: [
            {
              id: "v2-m1",
              role: "user",
              text: "第一轮验证六人桌多人底池翻前范围抽象参数与抽样收敛误差",
              createdAt: "2026-11-12T01:05:00.000Z",
            },
            {
              id: "v2-m2",
              role: "user",
              text: "第二轮补全短筹码全下分支并在多路底池里重新统计结果",
              createdAt: "2026-11-12T01:15:00.000Z",
            },
          ],
        });

        const makeLegacyEntry = (ordinal: number, msgId: string, prompt: string, at: string) => ({
          id: `req-legacy-${ordinal}`,
          ordinal,
          title: "多人和翻前算法研究",
          summary: prompt,
          status: "completed",
          changes: [prompt],
          threadIds: ["t-v2-algo"],
          iterations: [
            {
              id: `iter-${msgId}`,
              threadId: "t-v2-algo",
              threadTitle: "多人和翻前算法研究",
              messageId: msgId,
              userPrompt: prompt,
              changeSummary: prompt,
              createdAt: at,
            },
          ],
          firstRequestedAt: at,
          lastUpdatedAt: at,
          userEdited: false,
        });

        const legacyV2Payload = JSON.stringify({
          schemaVersion: 2,
          projectId: "proj-v2-dup-upgrade",
          projectName: "SampleNotes",
          initialRequirement: "初始化项目结构与 solver 核心目录",
          initialRequirementTitle: "初始化 solver 项目",
          initialThreadId: "t-v2-root",
          projectStartedAt: "2026-11-10T01:00:00.000Z",
          entries: [
            makeLegacyEntry(
              1,
              "v2-m1",
              "第一轮验证六人桌多人翻前范围抽象参数与抽样误差",
              "2026-11-12T01:05:00.000Z",
            ),
            makeLegacyEntry(
              2,
              "v2-m2",
              "第二轮补全短筹码全下分支并在多路底池里重新统计结果",
              "2026-11-12T01:15:00.000Z",
            ),
          ],
          processedMessageIds: ["v2-r1", "v2-m1", "v2-m2"],
          totalThreadCount: 2,
          engineUsed: "heuristic",
          updatedAt: "2026-11-12T01:20:00.000Z",
        });

        yield* sql`
          INSERT INTO pivot_project_devlogs (project_id, project_name, payload_json, updated_at)
          VALUES ('proj-v2-dup-upgrade', 'SampleNotes', ${legacyV2Payload}, '2026-11-12T01:20:00.000Z')
        `;

        const upgraded = yield* service.getDevlog("proj-v2-dup-upgrade");
        expect(upgraded.schemaVersion).toBe(3);
        expect(upgraded.entries).toHaveLength(1);
        expect(upgraded.entries[0]!.title).toBe("多人和翻前算法研究");
        expect(upgraded.entries[0]!.iterations.map((it) => it.messageId)).toEqual([
          "v2-m1",
          "v2-m2",
        ]);
      }).pipe(Effect.provide(testLayer)),
  );

  it("consolidates duplicate-title sub-requirements inside an entry without over-merging distinct entities", () => {
    const baseTurn = {
      threadId: "t-stress",
      threadTitle: "模拟服务器压力测试",
      threadCreatedAt: "2026-12-02T12:00:00.000Z",
      threadIsActive: false,
      rawUserPrompt: "",
      assistantSummary: "",
    };

    const turns = [
      {
        id: "m-st-1",
        summary: "验证服务器压力测试是否会触发风控",
        at: "2026-12-02T12:08:00.000Z",
      },
      {
        id: "m-st-2",
        summary: "验证服务器压力测试是否会触发风控",
        at: "2026-12-02T12:18:00.000Z",
      },
      {
        id: "m-st-3",
        summary: "验证服务器压力测试是否会触发风控",
        at: "2026-12-02T12:20:00.000Z",
      },
      {
        id: "m-st-4",
        summary: "模拟单并发压力测试",
        at: "2026-12-02T12:21:00.000Z",
      },
      {
        id: "m-st-5",
        summary: "验证服务器压力测试是否会触发风控",
        at: "2026-12-02T12:49:00.000Z",
      },
      {
        id: "m-st-6",
        summary: "验证压力测试触发风控机制",
        at: "2026-12-02T12:55:00.000Z",
      },
    ];

    let entries: ReturnType<typeof applyDecisionToEntries> = [];
    for (const [idx, item] of turns.entries()) {
      entries = applyDecisionToEntries(
        entries,
        {
          ...baseTurn,
          messageId: item.id,
          userPrompt: item.summary,
          rawUserPrompt: item.summary,
          assistantSummary: item.summary,
          createdAt: item.at,
        },
        {
          action: idx === 0 ? "new" : "merge",
          targetOrdinal: idx === 0 ? null : 1,
          title: "模拟服务器压力测试",
          summary: "模拟服务器压力测试以验证风控机制",
          subRequirementAction: "new",
          targetSubIndex: null,
          subTitle: "触发风控机制验证",
          subSummary: item.summary,
          changeSummary: item.summary,
        },
      );
    }

    // Distinct entity sub-requirements inside the same entry must NOT merge.
    entries = applyDecisionToEntries(
      entries,
      {
        ...baseTurn,
        messageId: "m-binance",
        userPrompt: "接入币安行情数据源",
        rawUserPrompt: "接入币安行情数据源",
        assistantSummary: "完成币安数据源接入",
        createdAt: "2026-12-02T13:00:00.000Z",
      },
      {
        action: "merge",
        targetOrdinal: 1,
        title: "模拟服务器压力测试",
        summary: "模拟服务器压力测试以验证风控机制",
        subRequirementAction: "new",
        targetSubIndex: null,
        subTitle: "接入币安行情数据源",
        subSummary: "对接币安行情数据源用于回测压测",
        changeSummary: "接入币安行情数据源",
      },
    );
    entries = applyDecisionToEntries(
      entries,
      {
        ...baseTurn,
        messageId: "m-okx",
        userPrompt: "接入OKX行情数据源",
        rawUserPrompt: "接入OKX行情数据源",
        assistantSummary: "完成 OKX 数据源接入",
        createdAt: "2026-12-02T13:05:00.000Z",
      },
      {
        action: "merge",
        targetOrdinal: 1,
        title: "模拟服务器压力测试",
        summary: "模拟服务器压力测试以验证风控机制",
        subRequirementAction: "new",
        targetSubIndex: null,
        subTitle: "接入OKX行情数据源",
        subSummary: "对接 OKX 行情数据源用于回测压测",
        changeSummary: "接入 OKX 行情数据源",
      },
    );

    expect(entries).toHaveLength(1);
    const entry = entries[0]!;
    expect(entry.iterations).toHaveLength(8);
    expect(entry.subRequirements).toHaveLength(3);
    expect(entry.subRequirements![0]!.title).toBe("触发风控机制验证");
    expect(entry.subRequirements![0]!.iterationIds).toEqual([
      "iter-m-st-1",
      "iter-m-st-2",
      "iter-m-st-3",
      "iter-m-st-4",
      "iter-m-st-5",
      "iter-m-st-6",
    ]);
    expect(entry.subRequirements![0]!.summary).toContain("模拟单并发压力测试");
    expect(entry.subRequirements![1]!.title).toBe("接入币安行情数据源");
    expect(entry.subRequirements![2]!.title).toBe("接入OKX行情数据源");
  });

  it.effect("consolidates already-persisted duplicate subRequirements on getDevlog", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const service = yield* ProjectDevlogService;

      yield* seedProjectThread(sql, {
        projectId: "proj-sub-dup-persisted",
        projectTitle: "BuildServer",
        threadId: "t-sub-dup-root",
        threadTitle: "模拟服务器压力测试",
        createdAt: "2026-12-02T12:00:00.000Z",
        messages: [
          {
            id: "sd-r1",
            role: "user",
            text: "模拟服务器压力测试以验证风控机制",
            createdAt: "2026-12-02T12:00:01.000Z",
          },
          {
            id: "sd-m1",
            role: "user",
            text: "第 1 次验证风控触发",
            createdAt: "2026-12-02T12:08:00.000Z",
          },
          {
            id: "sd-m2",
            role: "user",
            text: "第 2 次模拟单并发压力测试",
            createdAt: "2026-12-02T12:21:00.000Z",
          },
        ],
      });

      const persistedPayload = JSON.stringify({
        schemaVersion: 3,
        projectId: "proj-sub-dup-persisted",
        projectName: "BuildServer",
        initialRequirement: "模拟服务器压力测试以验证风控机制",
        initialRequirementTitle: "模拟服务器压力测试",
        initialThreadId: "t-sub-dup-root",
        projectStartedAt: "2026-12-02T12:00:00.000Z",
        entries: [
          {
            id: "req-15",
            ordinal: 1,
            title: "模拟服务器压力测试",
            summary: "模拟服务器压力测试以验证风控机制",
            status: "completed",
            changes: ["第 1 次验证风控触发", "第 2 次模拟单并发压力测试"],
            threadIds: ["t-sub-dup-root"],
            iterations: [
              {
                id: "iter-sd-m1",
                threadId: "t-sub-dup-root",
                threadTitle: "模拟服务器压力测试",
                messageId: "sd-m1",
                userPrompt: "第 1 次验证风控触发",
                changeSummary: "验证风控触发",
                createdAt: "2026-12-02T12:08:00.000Z",
              },
              {
                id: "iter-sd-m2",
                threadId: "t-sub-dup-root",
                threadTitle: "模拟服务器压力测试",
                messageId: "sd-m2",
                userPrompt: "第 2 次模拟单并发压力测试",
                changeSummary: "模拟单并发压力测试",
                createdAt: "2026-12-02T12:21:00.000Z",
              },
            ],
            subRequirements: [
              {
                id: "sub-iter-sd-m1",
                title: "触发风控机制验证",
                summary: "验证服务器压力测试是否会触发风控",
                iterationIds: ["iter-sd-m1"],
                createdAt: "2026-12-02T12:08:00.000Z",
                lastUpdatedAt: "2026-12-02T12:08:00.000Z",
              },
              {
                id: "sub-iter-sd-m2",
                title: "触发风控机制验证",
                summary: "模拟单并发压力测试",
                iterationIds: ["iter-sd-m2"],
                createdAt: "2026-12-02T12:21:00.000Z",
                lastUpdatedAt: "2026-12-02T12:21:00.000Z",
              },
            ],
            firstRequestedAt: "2026-12-02T12:08:00.000Z",
            lastUpdatedAt: "2026-12-02T12:21:00.000Z",
            userEdited: false,
          },
        ],
        processedMessageIds: ["sd-r1", "sd-m1", "sd-m2"],
        totalThreadCount: 1,
        engineUsed: "heuristic",
        updatedAt: "2026-12-02T12:25:00.000Z",
      });

      yield* sql`
        INSERT INTO pivot_project_devlogs (project_id, project_name, payload_json, updated_at)
        VALUES ('proj-sub-dup-persisted', 'BuildServer', ${persistedPayload}, '2026-12-02T12:25:00.000Z')
      `;

      const fetched = yield* service.getDevlog("proj-sub-dup-persisted");
      expect(fetched.entries).toHaveLength(1);
      expect(fetched.entries[0]!.subRequirements).toHaveLength(1);
      expect(fetched.entries[0]!.subRequirements![0]!.iterationIds).toEqual([
        "iter-sd-m1",
        "iter-sd-m2",
      ]);
      expect(fetched.entries[0]!.subRequirements![0]!.summary).toContain("模拟单并发压力测试");
    }).pipe(Effect.provide(testLayer)),
  );
});
