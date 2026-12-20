// oxlint-disable effecttsgo/node-builtin-import -- Uses node:fs/os/path to build temporary project cache fixtures.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as PivotCacheScanner from "./PivotCacheScanner.ts";

const testLayer = PivotCacheScanner.layer.pipe(Layer.provideMerge(NodeServices.layer));

describe("PivotCacheScanner", () => {
  it.live("separates Tier 2 stale project caches from Tier 3 active project caches", () =>
    Effect.gen(function* () {
      const scanner = yield* PivotCacheScanner.PivotCacheScanner;
      const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "pivot-cache-scan-"));
      try {
        const staleProj = NodePath.join(root, "old-app");
        const activeProj = NodePath.join(root, "active-app");
        NodeFS.mkdirSync(NodePath.join(staleProj, "node_modules", "pkg"), { recursive: true });
        NodeFS.writeFileSync(NodePath.join(staleProj, "package.json"), "{}");
        NodeFS.writeFileSync(
          NodePath.join(staleProj, "node_modules", "pkg", "bundle.js"),
          "x".repeat(120_000),
        );

        // Set old mtime (30 days ago) on stale project
        const nowMs = yield* Clock.currentTimeMillis;
        const oldSec = Math.floor((nowMs - 30 * 86_400_000) / 1000);
        NodeFS.utimesSync(NodePath.join(staleProj, "package.json"), oldSec, oldSec);
        NodeFS.utimesSync(staleProj, oldSec, oldSec);

        NodeFS.mkdirSync(NodePath.join(activeProj, "dist"), { recursive: true });
        NodeFS.writeFileSync(NodePath.join(activeProj, "package.json"), "{}");
        NodeFS.writeFileSync(NodePath.join(activeProj, "dist", "app.js"), "y".repeat(120_000));

        // Directory named "target" without Cargo.toml must NOT be flagged as Rust cache.
        NodeFS.mkdirSync(NodePath.join(activeProj, "target"), { recursive: true });
        NodeFS.writeFileSync(NodePath.join(activeProj, "target", "data.bin"), "z".repeat(120_000));

        const items = yield* scanner.scanProjects({
          projects: [
            {
              projectId: "p-stale",
              projectName: "old-app",
              projectRoot: staleProj,
              hasActiveThread: false,
            },
            {
              projectId: "p-active",
              projectName: "active-app",
              projectRoot: activeProj,
              hasActiveThread: true,
            },
          ],
          staleProjectDays: 14,
        });

        const staleItem = items.find((i) => i.projectName === "old-app");
        const activeDist = items.find(
          (i) => i.projectName === "active-app" && i.relativePath === "dist",
        );
        const falseRustTarget = items.find(
          (i) => i.projectName === "active-app" && i.relativePath === "target",
        );

        expect(staleItem?.tier).toBe("tier2_stale_cache");
        expect(staleItem?.cacheKind).toBe("node_modules");
        expect(activeDist?.tier).toBe("tier3_active_cache");
        expect(activeDist?.cacheKind).toBe("build_output");
        expect(falseRustTarget).toBeUndefined();
      } finally {
        NodeFS.rmSync(root, { recursive: true, force: true });
      }
    }).pipe(Effect.provide(testLayer)),
  );
});
