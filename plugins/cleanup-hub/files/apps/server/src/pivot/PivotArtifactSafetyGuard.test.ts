// oxlint-disable effecttsgo/node-builtin-import -- Uses node:fs/os/path to build temporary test fixtures on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as PivotArtifactSafetyGuard from "./PivotArtifactSafetyGuard.ts";

const testLayer = PivotArtifactSafetyGuard.layer.pipe(Layer.provideMerge(NodeServices.layer));

describe("PivotArtifactSafetyGuard", () => {
  it.effect("blocks pinned files, protected basenames, symlinks, and outside paths", () =>
    Effect.gen(function* () {
      const guard = yield* PivotArtifactSafetyGuard.PivotArtifactSafetyGuard;
      const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "pivot-guard-"));
      try {
        const readme = NodePath.join(root, "README.md");
        const normalTmp = NodePath.join(root, "debug_output.log");
        const pdfDoc = NodePath.join(root, "contract.pdf");
        const linkPath = NodePath.join(root, "link.log");
        NodeFS.writeFileSync(readme, "# readme");
        NodeFS.writeFileSync(normalTmp, "hello");
        NodeFS.writeFileSync(pdfDoc, "%PDF");
        NodeFS.symlinkSync(normalTmp, linkPath);

        const readmeRes = yield* guard.evaluate({
          filePath: readme,
          projectRoot: root,
          pinned: false,
          hasExplicitTempSource: false,
        });
        expect(readmeRes.blocked).toBe(true);

        const pinnedRes = yield* guard.evaluate({
          filePath: normalTmp,
          projectRoot: root,
          pinned: true,
          hasExplicitTempSource: true,
        });
        expect(pinnedRes.blocked).toBe(true);

        const symlinkRes = yield* guard.evaluate({
          filePath: linkPath,
          projectRoot: root,
          pinned: false,
          hasExplicitTempSource: true,
        });
        expect(symlinkRes.blocked).toBe(true);

        const pdfRes = yield* guard.evaluate({
          filePath: pdfDoc,
          projectRoot: root,
          pinned: false,
          hasExplicitTempSource: false,
        });
        expect(pdfRes.blocked).toBe(false);
        expect(pdfRes.forceReviewOnly).toBe(true);

        const safeRes = yield* guard.evaluate({
          filePath: normalTmp,
          projectRoot: root,
          pinned: false,
          hasExplicitTempSource: true,
        });
        expect(safeRes.blocked).toBe(false);
        expect(safeRes.forceReviewOnly).toBe(false);
      } finally {
        NodeFS.rmSync(root, { recursive: true, force: true });
      }
    }).pipe(Effect.provide(testLayer)),
  );
});
