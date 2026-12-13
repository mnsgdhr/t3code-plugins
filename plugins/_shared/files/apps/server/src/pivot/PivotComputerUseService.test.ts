// @effect-diagnostics nodeBuiltinImport:off -- Uses node:fs/promises in test cleanup.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { afterEach, describe, expect, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
// @kit desktop-mcp
import { McpSchema, McpServer } from "effect/ai";
// @kit *

import * as ServerConfig from "../config.ts";
// @kit desktop-mcp
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccessTestkit from "../mcp/McpToolAccess.testkit.ts";
// @kit *
import {
  makePivotComputerUseServiceWithConfig,
  PivotComputerUseService,
} from "./PivotComputerUseService.ts";

describe("PivotComputerUseService & ComputerUseToolkit", () => {
  const createdTempDirs: string[] = [];

  afterEach(async () => {
    const fs = await import("node:fs/promises");
    for (const dir of createdTempDirs.splice(0, createdTempDirs.length)) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  function makeMockComputerLayer() {
    const acts: Array<{ action: string; app?: string | undefined; text?: string | undefined }> = [];
    const mockServiceLayer = Layer.effect(
      PivotComputerUseService,
      makePivotComputerUseServiceWithConfig({
        driver: {
          getStatus: async () => ({
            supported: true,
            accessibilityGranted: true,
            screenRecordingGranted: true,
          }),
          listWindows: async (appFilter) =>
            [
              {
                windowId: 101,
                app: "Calculator",
                title: "Calculator",
                pid: 4201,
                isFrontmost: true,
                bounds: { x: 100, y: 120, width: 320, height: 420 },
              },
              {
                windowId: 102,
                app: "Finder",
                title: "Desktop",
                pid: 4202,
                isFrontmost: false,
                bounds: { x: 0, y: 25, width: 900, height: 600 },
              },
            ].filter((w) => !appFilter || w.app.toLowerCase().includes(appFilter.toLowerCase())),
          snapshot: async ({ app }) => ({
            activeApp: app ?? "Calculator",
            accessibilityGranted: true,
            screenRecordingGranted: true,
            elements: [
              { role: "AXButton", title: "AC", x: 120, y: 210, width: 50, height: 40 },
              { role: "AXButton", title: "=", x: 260, y: 460, width: 50, height: 40 },
            ],
          }),
          screenshot: async ({ app, outputPath }) => {
            const fs = await import("node:fs/promises");
            await fs.writeFile(
              outputPath,
              Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            );
            return {
              app: app ?? "Calculator",
              windowTitle: "Calculator",
              width: 320,
              height: 420,
            };
          },
          act: async (input) => {
            acts.push({ action: input.action, app: input.app, text: input.text });
            return { ok: true, summary: `Executed ${input.action}` };
          },
        },
      }),
    ).pipe(
      Layer.provideMerge(
        ServerConfig.layerTest(process.cwd(), { prefix: "t3-computer-use-test-" }),
      ),
      Layer.provideMerge(NodeServices.layer),
    );
    return { mockServiceLayer, acts };
  }

  it.effect("lists windows, captures screenshots, inspects UI, and runs desktop actions", () => {
    const { mockServiceLayer, acts } = makeMockComputerLayer();
    return Effect.gen(function* () {
      const cfg = yield* ServerConfig.ServerConfig;
      createdTempDirs.push(cfg.baseDir);
      const computer = yield* PivotComputerUseService;

      const windows = yield* computer.listWindows();
      expect(windows).toHaveLength(2);
      expect(windows[0]!.app).toBe("Calculator");

      const snap = yield* computer.snapshot({ app: "Calculator" });
      expect(snap.activeApp).toBe("Calculator");
      expect(snap.elements).toHaveLength(2);

      const shot = yield* computer.screenshot({ app: "Calculator" });
      expect(shot.imageUrl).toMatch(/^\/api\/pivot\/assistant\/screenshots\/computer-.*\.png$/);
      expect(shot.width).toBe(320);

      const res = yield* computer.act({ action: "open_app", app: "Calculator" });
      expect(res.ok).toBe(true);
      expect(acts).toEqual([{ action: "open_app", app: "Calculator", text: undefined }]);
    }).pipe(Effect.provide(mockServiceLayer));
  });

// @kit desktop-mcp
  it.effect("exposes computer_* tools cleanly on McpHttpServer.layerComputerToolkit", () => {
    const { mockServiceLayer } = makeMockComputerLayer();
    const mcpLayer = McpHttpServer.layerComputerToolkit.pipe(
      Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
      Layer.provideMerge(McpToolAccessTestkit.liveThreadsLayer),
      Layer.provideMerge(mockServiceLayer),
    );
    return Effect.gen(function* () {
      const cfg = yield* ServerConfig.ServerConfig;
      createdTempDirs.push(cfg.baseDir);
      const mcp = yield* McpServer.McpServer;
      const names = mcp.tools.map((t) => t.tool.name);
      expect(names).toEqual([
        "computer_list_windows",
        "computer_snapshot",
        "computer_screenshot",
        "computer_act",
      ]);

      const client = McpSchema.McpServerClient.of({
        clientId: 1,
        clientCapabilities: {},
        clientInfo: { name: "mcp-test", version: "1.0.0" },
        protocolVersion: "2025-06-18",
        initializePayload: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "mcp-test", version: "1.0.0" },
        },
        getClient: Effect.die("unused"),
      });
      const winResult = yield* mcp
        .callTool({ name: "computer_list_windows", arguments: { app: "Calc" } })
        .pipe(
          Effect.provideService(McpSchema.McpServerClient, client),
          Effect.provideService(McpInvocationContext.McpInvocationContext, {
            environmentId: EnvironmentId.make("env-test"),
            capabilities: new Set(["preview"] as const),
            issuedAt: 1_700_000_000_000,
            requestNamespace: "test",
            thread: {
              threadId: ThreadId.make("thread-test"),
              providerSessionId: "session-test",
              providerInstanceId: ProviderInstanceId.make("codex"),
            },
            client: undefined,
          }),
        );
      expect(JSON.stringify(winResult)).toContain("Calculator");
    }).pipe(Effect.provide(mcpLayer));
  });
// @kit *
});
