import type { PivotDevlogEntry } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  clampDevlogFontScale,
  computeDevlogTimelineLayout,
  fitDevlogCamera,
  stepDevlogZoomScale,
  zoomDevlogCameraAtPoint,
} from "./projectDevlogLayout";

const NOW = "2026-11-27T02:00:00.000Z";

function makeEntry(ordinal: number): PivotDevlogEntry {
  return {
    id: `req-${ordinal}`,
    ordinal,
    title: `需求 ${ordinal}`,
    summary: `概要 ${ordinal}`,
    status: ordinal === 4 ? "in_progress" : "completed",
    changes: [`改动 ${ordinal}`],
    threadIds: [`t-${ordinal}`],
    iterations: [
      {
        id: `iter-${ordinal}`,
        threadId: `t-${ordinal}`,
        threadTitle: `对话 ${ordinal}`,
        messageId: `m-${ordinal}`,
        userPrompt: `提示 ${ordinal}`,
        changeSummary: `改动 ${ordinal}`,
        createdAt: NOW,
      },
    ],
    firstRequestedAt: NOW,
    lastUpdatedAt: NOW,
    userEdited: false,
  };
}

describe("projectDevlogLayout", () => {
  it("staggers vertical requirement branches into near/far tiers above and below the spine with zero overlap", () => {
    const layout = computeDevlogTimelineLayout([
      makeEntry(1),
      makeEntry(2),
      makeEntry(3),
      makeEntry(4),
      makeEntry(5),
      makeEntry(6),
    ]);

    expect(layout.entries).toHaveLength(6);
    expect(layout.entries.map((item) => [item.side, item.tier])).toEqual([
      ["top", "near"],
      ["bottom", "near"],
      ["top", "far"],
      ["bottom", "far"],
      ["top", "near"],
      ["bottom", "near"],
    ]);

    // Odd cards sit above the spine; even cards sit below the spine.
    expect(layout.entries[0]!.card.y + layout.entries[0]!.card.height).toBeLessThan(layout.spineY);
    expect(layout.entries[1]!.card.y).toBeGreaterThan(layout.spineY);

    // Far-tier cards sit farther from the spine than near-tier cards on both sides.
    expect(layout.entries[2]!.card.y + layout.entries[2]!.card.height).toBeLessThan(
      layout.entries[0]!.card.y,
    );
    expect(layout.entries[3]!.card.y).toBeGreaterThan(
      layout.entries[1]!.card.y + layout.entries[1]!.card.height,
    );

    // #3's stem passes cleanly between #1 and #5 without intersecting either near-tier card.
    const topNear1 = layout.entries[0]!.card;
    const topFar3StemX = layout.entries[2]!.stemX;
    const topNear5 = layout.entries[4]!.card;
    expect(topFar3StemX - (topNear1.x + topNear1.width)).toBeGreaterThan(20);
    expect(topNear5.x - topFar3StemX).toBeGreaterThan(20);

    // Zero 2D bounding-box overlap between all boxes (root + cards).
    const allRects = [layout.projectBox, ...layout.entries.map((item) => item.card)];
    for (let i = 0; i < allRects.length; i += 1) {
      for (let j = i + 1; j < allRects.length; j += 1) {
        const a = allRects[i]!;
        const b = allRects[j]!;
        const overlapsX = a.x < b.x + b.width && a.x + a.width > b.x;
        const overlapsY = a.y < b.y + b.height && a.y + a.height > b.y;
        expect(overlapsX && overlapsY).toBe(false);
      }
    }
  });

  it("fits empty and populated timelines into the viewport with readable scale and zooms cleanly", () => {
    const emptyLayout = computeDevlogTimelineLayout([]);
    expect(emptyLayout.spineEndX).toBeGreaterThan(emptyLayout.spineStartX);

    const cam = fitDevlogCamera({ width: 1200, height: 640 }, emptyLayout);
    expect(cam.scale).toBeGreaterThanOrEqual(0.72);
    expect(cam.scale).toBeLessThanOrEqual(1);

    const populatedCam = fitDevlogCamera(
      { width: 1200, height: 720 },
      computeDevlogTimelineLayout(Array.from({ length: 8 }, (_, idx) => makeEntry(idx + 1))),
    );
    expect(populatedCam.scale).toBeGreaterThanOrEqual(0.72);

    const zoomed = zoomDevlogCameraAtPoint(cam, cam.scale * 1.25, { x: 600, y: 320 });
    expect(zoomed.scale).toBeGreaterThan(cam.scale);
  });

  it("steps view zoom cleanly in 5% increments and supports font-scale layout expansion without overlap", () => {
    expect(stepDevlogZoomScale(0.72, 1)).toBe(0.75);
    expect(stepDevlogZoomScale(0.75, 1)).toBe(0.8);
    expect(stepDevlogZoomScale(0.72, -1)).toBe(0.7);
    expect(stepDevlogZoomScale(0.7, -1)).toBe(0.65);
    expect(stepDevlogZoomScale(0.35, -1)).toBe(0.35);
    expect(stepDevlogZoomScale(1.75, 1)).toBe(1.75);

    expect(clampDevlogFontScale(0.5)).toBe(0.8);
    expect(clampDevlogFontScale(2.2)).toBe(1.6);
    expect(clampDevlogFontScale(1.24)).toBe(1.2);

    const enlargedLayout = computeDevlogTimelineLayout(
      [makeEntry(1), makeEntry(2), makeEntry(3), makeEntry(4), makeEntry(5), makeEntry(6)],
      1.4,
    );
    expect(enlargedLayout.entries[0]!.card.width).toBeGreaterThan(248);
    const allRects = [
      enlargedLayout.projectBox,
      ...enlargedLayout.entries.map((item) => item.card),
    ];
    for (let i = 0; i < allRects.length; i += 1) {
      for (let j = i + 1; j < allRects.length; j += 1) {
        const a = allRects[i]!;
        const b = allRects[j]!;
        const overlapsX = a.x < b.x + b.width && a.x + a.width > b.x;
        const overlapsY = a.y < b.y + b.height && a.y + a.height > b.y;
        expect(overlapsX && overlapsY).toBe(false);
      }
    }
  });
});
