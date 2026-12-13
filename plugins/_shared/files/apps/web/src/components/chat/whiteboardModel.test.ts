import { describe, expect, it, vi } from "vite-plus/test";

import {
  clearWhiteboardHistory,
  createEmptyWhiteboardHistory,
  formatWhiteboardFilename,
  pushWhiteboardElement,
  redoWhiteboardHistory,
  renderWhiteboardToContext,
  undoWhiteboardHistory,
  type WhiteboardElement,
} from "./whiteboardModel";

const sampleStroke: WhiteboardElement = {
  id: "s1",
  kind: "stroke",
  points: [
    { x: 10, y: 12 },
    { x: 40, y: 36 },
    { x: 80, y: 52 },
  ],
  color: "#0f172a",
  width: 4,
  isEraser: false,
};

const sampleArrow: WhiteboardElement = {
  id: "a1",
  kind: "arrow",
  start: { x: 20, y: 20 },
  end: { x: 140, y: 90 },
  color: "#2563eb",
  width: 4,
};

const sampleText: WhiteboardElement = {
  id: "t1",
  kind: "text",
  position: { x: 32, y: 48 },
  text: "API Gateway\n→ Service B",
  color: "#dc2626",
  fontSize: 16,
};

describe("whiteboardModel", () => {
  it("supports push, undo, redo, and clear history transitions cleanly", () => {
    let history = createEmptyWhiteboardHistory();
    history = pushWhiteboardElement(history, sampleStroke);
    history = pushWhiteboardElement(history, sampleArrow);
    expect(history.elements).toHaveLength(2);

    history = undoWhiteboardHistory(history);
    expect(history.elements).toHaveLength(1);
    expect(history.redoStack).toHaveLength(1);

    history = redoWhiteboardHistory(history);
    expect(history.elements).toHaveLength(2);
    expect(history.redoStack).toHaveLength(0);

    history = clearWhiteboardHistory(history);
    expect(history.elements).toHaveLength(0);
    expect(history.redoStack).toHaveLength(1);

    history = redoWhiteboardHistory(history);
    expect(history.elements).toHaveLength(2);
  });

  it("formats deterministic PNG filenames for whiteboard sketches", () => {
    const fixed = new Date(2026, 10, 27, 9, 5, 3);
    expect(formatWhiteboardFilename(fixed)).toBe("whiteboard-20261127-090503.png");
  });

  it("renders strokes, shapes, and multiline text onto a 2D canvas context", () => {
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      arc: vi.fn(),
      roundRect: vi.fn(),
      ellipse: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      fillText: vi.fn(),
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      lineCap: "butt",
      lineJoin: "miter",
      font: "",
      textBaseline: "alphabetic",
    } as unknown as CanvasRenderingContext2D;

    renderWhiteboardToContext(
      ctx,
      [
        sampleStroke,
        sampleArrow,
        {
          id: "r1",
          kind: "rect",
          start: { x: 10, y: 10 },
          end: { x: 100, y: 80 },
          color: "#16a34a",
          width: 2,
        },
        {
          id: "e1",
          kind: "ellipse",
          start: { x: 120, y: 20 },
          end: { x: 200, y: 90 },
          color: "#7c3aed",
          width: 2,
        },
        sampleText,
      ],
      null,
      640,
      400,
      { showGrid: false },
    );

    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 640, 400);
    expect(ctx.quadraticCurveTo).toHaveBeenCalled();
    expect(ctx.roundRect).toHaveBeenCalled();
    expect(ctx.ellipse).toHaveBeenCalled();
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
  });
});
