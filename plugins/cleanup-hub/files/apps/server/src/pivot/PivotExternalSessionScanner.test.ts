// oxlint-disable effecttsgo/node-builtin-import -- Uses node:fs/os/path to build external agent session fixtures.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as PivotArtifactLedgerStore from "./PivotArtifactLedgerStore.ts";
import * as PivotExternalSessionScanner from "./PivotExternalSessionScanner.ts";

const testLayer = PivotExternalSessionScanner.layer.pipe(
  Layer.provideMerge(PivotArtifactLedgerStore.layer),
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provideMerge(NodeServices.layer),
);

describe("PivotExternalSessionScanner", () => {
  it.effect("indexes Codex, Pi, and Antigravity sessions and resolves touched files", () =>
    Effect.gen(function* () {
      const scanner = yield* PivotExternalSessionScanner.PivotExternalSessionScanner;
      const fakeHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "pivot-ext-home-"));
      try {
        const projA = NodePath.join(fakeHome, "proj-a");
        const projB = NodePath.join(fakeHome, "proj-b");
        const projC = NodePath.join(fakeHome, "proj-c");
        const codexFile = NodePath.join(projA, "debug_dump.log");
        const piFile = NodePath.join(projB, "bench_tmp.csv");
        const agyFile = NodePath.join(projC, "scratch_note.txt");

        // Codex fixture
        const codexDir = NodePath.join(fakeHome, ".codex", "sessions", "2026", "12");
        NodeFS.mkdirSync(codexDir, { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(codexDir, "rollout-2026-12-18-abc.jsonl"),
          [
            JSON.stringify({
              type: "session_meta",
              timestamp: "2026-12-18T10:00:00.000Z",
              payload: { id: "codex-sess-1", cwd: projA },
            }),
            JSON.stringify({
              type: "response_item",
              payload: { role: "user", content: "Investigate slow query and dump debug_dump.log" },
            }),
            JSON.stringify({
              type: "response_item",
              payload: {
                role: "assistant",
                content: `Done, wrote temporary trace to ${codexFile}`,
              },
            }),
          ].join("\n"),
        );

        // Pi fixture
        const piDir = NodePath.join(fakeHome, ".pi", "agent", "sessions", "--proj-b--");
        NodeFS.mkdirSync(piDir, { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(piDir, "2026-12-18T11-00-00Z_pi-1.jsonl"),
          [
            JSON.stringify({
              type: "session",
              version: 3,
              id: "pi-sess-1",
              timestamp: "2026-12-18T11:00:00.000Z",
              cwd: projB,
            }),
            JSON.stringify({
              type: "message",
              message: { role: "user", content: "Run latency benchmark" },
            }),
            JSON.stringify({
              type: "message",
              message: { role: "assistant", content: `Saved CSV to ${piFile}` },
            }),
          ].join("\n"),
        );

        // Antigravity fixture
        const agyDir = NodePath.join(
          fakeHome,
          ".gemini",
          "antigravity",
          "brain",
          "conv-agy-1",
          ".system_generated",
          "logs",
        );
        NodeFS.mkdirSync(agyDir, { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(agyDir, "transcript.jsonl"),
          [
            JSON.stringify({
              role: "user",
              timestamp: "2026-12-18T12:00:00.000Z",
              cwd: projC,
              text: "Draft scratch notes",
            }),
            JSON.stringify({
              role: "assistant",
              text: `Wrote ${agyFile}`,
            }),
          ].join("\n"),
        );

        const first = yield* scanner.syncIndex({
          agents: ["codex", "antigravity", "pi"],
          homeDirOverride: fakeHome,
        });
        expect(first.indexedCount).toBe(3);
        expect(first.updatedCount).toBe(3);

        // Second sync should hit incremental cache (0 updates)
        const second = yield* scanner.syncIndex({
          agents: ["codex", "antigravity", "pi"],
          homeDirOverride: fakeHome,
        });
        expect(second.indexedCount).toBe(3);
        expect(second.updatedCount).toBe(0);

        const codexRef = scanner.findSessionRefForPath(codexFile, second.sessions);
        expect(codexRef?.agent).toBe("codex");
        expect(codexRef?.sessionId).toBe("codex-sess-1");

        const piRef = scanner.findSessionRefForPath(piFile, second.sessions);
        expect(piRef?.agent).toBe("pi");
        expect(piRef?.sessionId).toBe("pi-sess-1");

        const agyRef = scanner.findSessionRefForPath(agyFile, second.sessions);
        expect(agyRef?.agent).toBe("antigravity");
        expect(agyRef?.sessionId).toBe("conv-agy-1");
      } finally {
        NodeFS.rmSync(fakeHome, { recursive: true, force: true });
      }
    }).pipe(Effect.provide(testLayer)),
  );
});
