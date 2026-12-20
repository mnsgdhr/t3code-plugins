// oxlint-disable effecttsgo/node-builtin-import -- Uses node:fs/os/path to exercise quarantine and restore on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as PivotArtifactCleanupService from "./PivotArtifactCleanupService.ts";
import * as PivotArtifactLedgerStore from "./PivotArtifactLedgerStore.ts";
import * as PivotArtifactSafetyGuard from "./PivotArtifactSafetyGuard.ts";
import * as PivotArtifactTriageService from "./PivotArtifactTriageService.ts";
import * as PivotCacheScanner from "./PivotCacheScanner.ts";
import * as PivotExternalSessionScanner from "./PivotExternalSessionScanner.ts";
import * as PivotSessionScratch from "./PivotSessionScratch.ts";

function makeTestLayer(stateDir: string) {
  const configLayer = ServerConfig.ServerConfig.layerTest(stateDir, { prefix: "pivot-cleanup-" });
  const deps = Layer.mergeAll(
    PivotArtifactTriageService.layer,
    PivotArtifactSafetyGuard.layer,
    PivotCacheScanner.layer,
    PivotExternalSessionScanner.layer,
    PivotSessionScratch.layer,
  ).pipe(Layer.provideMerge(PivotArtifactLedgerStore.layer));

  return PivotArtifactCleanupService.layer.pipe(
    Layer.provideMerge(deps),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(configLayer),
    Layer.provideMerge(NodeServices.layer),
  );
}

describe("PivotArtifactCleanupService", () => {
  it.live("runs dry-run by default, quarantines on live run, and restores to original path", () =>
    Effect.gen(function* () {
      const tempBase = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "pivot-cleanup-e2e-"));
      const stateDir = NodePath.join(tempBase, "state");
      const projectDir = NodePath.join(tempBase, "demo-project");
      NodeFS.mkdirSync(stateDir, { recursive: true });
      NodeFS.mkdirSync(projectDir, { recursive: true });

      try {
        const tmpFile = NodePath.join(projectDir, "debug_trace.tmp");
        NodeFS.writeFileSync(tmpFile, "ephemeral trace content");
        const nowMs = yield* Clock.currentTimeMillis;
        const oldSec = Math.floor((nowMs - 2 * 86_400_000) / 1000);
        NodeFS.utimesSync(tmpFile, oldSec, oldSec);

        yield* Effect.gen(function* () {
          const service = yield* PivotArtifactCleanupService.PivotArtifactCleanupService;
          const scratch = yield* PivotSessionScratch.PivotSessionScratch;

          // Verify session scratch allocates and auto-deletes on scope close
          const scratchPath = yield* Effect.scoped(
            Effect.gen(function* () {
              const dir = yield* scratch.allocateForSession("sess-test-1");
              NodeFS.writeFileSync(NodePath.join(dir, "throwaway.txt"), "temp");
              expect(NodeFS.existsSync(dir)).toBe(true);
              return dir;
            }),
          );
          expect(NodeFS.existsSync(scratchPath)).toBe(false);

          // Scan project (default dryRunOnly = true)
          const scanSummary = yield* service.scanNow({
            projectRoots: [projectDir],
            includeExternalSessions: false,
            includeCaches: false,
            runTriage: true,
          });
          expect(scanSummary.dryRun).toBe(true);
          expect(scanSummary.tier1ScannedCount).toBeGreaterThanOrEqual(1);
          expect(NodeFS.existsSync(tmpFile)).toBe(true);

          // Dry-run Tier 1 keeps file on disk
          const dryRun = yield* service.runTier1({ dryRun: true });
          expect(dryRun.tier1QuarantinedCount).toBe(0);
          expect(NodeFS.existsSync(tmpFile)).toBe(true);

          // Live Tier 1 moves file into quarantine
          const liveRun = yield* service.runTier1({ dryRun: false });
          expect(liveRun.tier1QuarantinedCount).toBe(1);
          expect(NodeFS.existsSync(tmpFile)).toBe(false);

          const quarantined = yield* service.listQuarantine;
          expect(quarantined.length).toBe(1);
          expect(quarantined[0]?.status).toBe("quarantined");

          // Restore brings the file back intact
          const restored = yield* service.restoreQuarantine({ ids: [quarantined[0]!.id] });
          expect(restored.processed).toBe(1);
          expect(NodeFS.existsSync(tmpFile)).toBe(true);
          expect(NodeFS.readFileSync(tmpFile, "utf8")).toBe("ephemeral trace content");

          // A new file can occupy the original path while the old copy is quarantined.
          yield* service.scanNow({
            projectRoots: [projectDir],
            includeExternalSessions: false,
            includeCaches: false,
            runTriage: true,
          });
          expect((yield* service.runTier1({ dryRun: false })).tier1QuarantinedCount).toBe(1);
          const copy = (yield* service.listQuarantine).find((entry) => entry.status === "quarantined");
          NodeFS.writeFileSync(tmpFile, "new trace");
          yield* service.restoreQuarantine({ ids: [copy!.id] });
          expect(NodeFS.readFileSync(tmpFile, "utf8")).toBe("new trace");
          const fallback = NodeFS.readdirSync(projectDir).find((name) =>
            name.startsWith("debug_trace.tmp.restored-"),
          );
          expect(NodeFS.readFileSync(NodePath.join(projectDir, fallback!), "utf8")).toBe(
            "ephemeral trace content",
          );

          const cachePath = NodePath.join(projectDir, "node_modules");
          NodeFS.mkdirSync(cachePath);
          NodeFS.writeFileSync(NodePath.join(projectDir, "package.json"), "{}");
          NodeFS.writeFileSync(NodePath.join(cachePath, "sample"), "x".repeat(150_000));
          const clearCache = () =>
            service.applyActions({
              actions: [{ kind: "delete_cache", projectRoot: projectDir, cachePath }],
            });
          expect((yield* clearCache()).failed).toBe(1);
          expect(NodeFS.existsSync(cachePath)).toBe(true);
          yield* service.scanNow({
            projectRoots: [projectDir],
            includeCaches: true,
            includeExternalSessions: false,
            runTriage: false,
          });
          expect((yield* clearCache()).succeeded).toBe(1);
          expect(NodeFS.existsSync(cachePath)).toBe(false);
          expect((yield* service.listQuarantine).filter((e) => e.status === "quarantined")).toHaveLength(0);
          expect(NodeFS.existsSync(tmpFile)).toBe(true);

          // Model A/B benchmark runs cleanly without deleting anything
          yield* service.scanNow({
            projectRoots: [projectDir],
            includeExternalSessions: false,
            includeCaches: false,
            runTriage: false,
          });
          const bench = yield* service.benchmarkModels({ limit: 5 });
          expect(bench.sampleCount).toBeGreaterThanOrEqual(1);
          expect(bench.verdictAgreementRate).toBeGreaterThanOrEqual(0);
        }).pipe(Effect.provide(makeTestLayer(stateDir)));
      } finally {
        NodeFS.rmSync(tempBase, { recursive: true, force: true });
      }
    }),
  );
});
