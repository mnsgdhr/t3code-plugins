import * as NodeServices from "@effect/platform-node/NodeServices";
import { afterEach, describe, expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as PreviewBrowser from "../preview/PreviewBrowser.ts";
import {
  makePivotBrowserControlServiceWithConfig,
  parseEgoScriptResult,
  PIVOT_EGO_RESULT_MARKER,
  PivotBrowserControlService,
  toEgoSelector,
} from "./PivotBrowserControlService.ts";

describe("PivotBrowserControlService (ego lite primary + Chromium fallback)", () => {
  const prevBackend = process.env.PIVOT_BROWSER_BACKEND;

  afterEach(() => {
    if (prevBackend === undefined) {
      delete process.env.PIVOT_BROWSER_BACKEND;
    } else {
      process.env.PIVOT_BROWSER_BACKEND = prevBackend;
    }
  });

  it("maps selectors to ego-browser locators cleanly", () => {
    expect(toEgoSelector("@42")).toBe("@42");
    expect(toEgoSelector("loc=role:button[name='Save']")).toBe("loc=role:button[name='Save']");
    expect(toEgoSelector("  button[data-testid='submit']  ")).toBe(
      "loc=css:button[data-testid='submit']",
    );
  });

  it("parses ego script JSON output after the sentinel marker", () => {
    const parsed = parseEgoScriptResult(
      `noise log\n${PIVOT_EGO_RESULT_MARKER}${JSON.stringify({
        spaceId: 44,
        summary: "ok",
        snapshot: {
          url: "https://example.com",
          title: "Example",
          textExcerpt: "Hello",
          elements: [],
          screenshotSaved: false,
        },
      })}\n`,
    );
    expect(parsed?.spaceId).toBe(44);
    expect(parsed?.snapshot.title).toBe("Example");
    expect(parseEgoScriptResult("no marker here")).toBeNull();
  });

  it.effect(
    "prefers ego-lite backend, caches TaskSpace id, and supports PIVOT_BROWSER_BACKEND=chromium",
    () => {
      const scripts: string[] = [];
      const mockPreviewLayer = Layer.succeed(PreviewBrowser.PreviewBrowser, {
        installed: Effect.succeedSome("/tmp/mock-chrome-headless-shell"),
        executable: Effect.succeed("/tmp/mock-chrome-headless-shell"),
      });
      const svcLayer = Layer.effect(
        PivotBrowserControlService,
        makePivotBrowserControlServiceWithConfig({
          egoExecutableOverride: "/mock/ego-browser",
          egoRunner: async ({ script }) => {
            scripts.push(script);
            const payload = `${PIVOT_EGO_RESULT_MARKER}${JSON.stringify({
              spaceId: 88,
              summary: "已通过 ego lite 点击",
              snapshot: {
                url: "https://example.com/dashboard",
                title: "Dashboard",
                textExcerpt: "Logged in view",
                elements: [{ tag: "button", text: "Export", selector: "#export" }],
                screenshotSaved: true,
              },
            })}\n`;
            // ego-browser nodejs emits script console.log output on stderr in real runs, stdout in some shells
            return scripts.length === 1
              ? { exitCode: 0, stderr: payload, stdout: "" }
              : { exitCode: 0, stderr: "", stdout: payload };
          },
        }),
      ).pipe(
        Layer.provide(mockPreviewLayer),
        Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-browser-ctl-test-" })),
        Layer.provide(Layer.succeed(HostProcess.Platform, "darwin")),
        Layer.provide(NodeServices.layer),
      );

      return Effect.gen(function* () {
        const browser = yield* PivotBrowserControlService;
        expect(yield* browser.getBackend).toBe("ego-lite");

        const snap = yield* browser.openAndRead({
          url: "https://example.com/dashboard",
          takeScreenshot: true,
        });
        expect(snap.engine).toBe("ego-lite");
        expect(snap.title).toBe("Dashboard");
        expect(snap.screenshotUrl).toMatch(/^\/api\/pivot\/assistant\/screenshots\/browser-/);

        const acted = yield* browser.act({
          action: "click",
          selector: "#export",
        });
        expect(acted.snapshot.engine).toBe("ego-lite");
        expect(scripts).toHaveLength(2);
        expect(scripts[1]).toContain('"spaceId":88');
        expect(scripts[1]).toContain('"selector":"loc=css:#export"');

        // @effect-diagnostics-next-line processEnvInEffect:off -- Exercise backend override env toggle inside this unit test.
        process.env.PIVOT_BROWSER_BACKEND = "chromium";
        expect(yield* browser.getBackend).toBe("chromium");
      }).pipe(Effect.provide(svcLayer));
    },
  );

  it.effect("falls back to built-in Chromium path when ego-browser fails", () => {
    let egoCalls = 0;
    const mockPreviewLayer = Layer.succeed(PreviewBrowser.PreviewBrowser, {
      installed: Effect.succeedSome("/nonexistent/mock-chrome-headless-shell"),
      executable: Effect.succeed("/nonexistent/mock-chrome-headless-shell"),
    });
    const svcLayer = Layer.effect(
      PivotBrowserControlService,
      makePivotBrowserControlServiceWithConfig({
        egoExecutableOverride: "/mock/ego-browser",
        egoRunner: async () => {
          egoCalls++;
          return { exitCode: 1, stderr: "ego daemon unavailable", stdout: "" };
        },
      }),
    ).pipe(
      Layer.provide(mockPreviewLayer),
      Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-browser-fallback-test-" })),
      Layer.provide(Layer.succeed(HostProcess.Platform, "darwin")),
      Layer.provide(NodeServices.layer),
    );

    return Effect.gen(function* () {
      const browser = yield* PivotBrowserControlService;
      const result = yield* browser
        .openAndRead({ url: "https://example.com", takeScreenshot: false })
        .pipe(Effect.result);
      expect(egoCalls).toBe(1);
      // Fails at launching the nonexistent Chromium binary after cleanly falling back from ego-browser.
      expect(result._tag).toBe("Failure");
      if (result._tag === "Failure") {
        expect(result.failure.message).toContain("启动无头浏览器失败");
      }
    }).pipe(Effect.provide(svcLayer));
  });
});
