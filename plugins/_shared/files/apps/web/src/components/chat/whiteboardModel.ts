export type WhiteboardTool = "pen" | "arrow" | "rect" | "ellipse" | "line" | "text" | "eraser";

export interface WhiteboardPoint {
  readonly x: number;
  readonly y: number;
}

export interface WhiteboardStrokeElement {
  readonly id: string;
  readonly kind: "stroke";
  readonly points: ReadonlyArray<WhiteboardPoint>;
  readonly color: string;
  readonly width: number;
  readonly isEraser: boolean;
}

export interface WhiteboardShapeElement {
  readonly id: string;
  readonly kind: "arrow" | "rect" | "ellipse" | "line";
  readonly start: WhiteboardPoint;
  readonly end: WhiteboardPoint;
  readonly color: string;
  readonly width: number;
}

export interface WhiteboardTextElement {
  readonly id: string;
  readonly kind: "text";
  readonly position: WhiteboardPoint;
  readonly text: string;
  readonly color: string;
  readonly fontSize: number;
}

export type WhiteboardElement =
  | WhiteboardStrokeElement
  | WhiteboardShapeElement
  | WhiteboardTextElement;

export interface WhiteboardHistoryState {
  readonly elements: ReadonlyArray<WhiteboardElement>;
  readonly redoStack: ReadonlyArray<ReadonlyArray<WhiteboardElement>>;
}

const WHITEBOARD_BACKGROUND = "#ffffff";
const WHITEBOARD_GRID_DOT = "#cbd5e1";

export const WHITEBOARD_COLORS = [
  { id: "ink", value: "#0f172a" },
  { id: "blue", value: "#2563eb" },
  { id: "red", value: "#dc2626" },
  { id: "green", value: "#16a34a" },
  { id: "amber", value: "#d97706" },
  { id: "purple", value: "#7c3aed" },
] as const;

export const WHITEBOARD_STROKE_WIDTHS = [2, 4, 7] as const;

export function createEmptyWhiteboardHistory(): WhiteboardHistoryState {
  return {
    elements: [],
    redoStack: [],
  };
}

export function pushWhiteboardElement(
  history: WhiteboardHistoryState,
  element: WhiteboardElement,
): WhiteboardHistoryState {
  return {
    elements: [...history.elements, element],
    redoStack: [],
  };
}

export function undoWhiteboardHistory(history: WhiteboardHistoryState): WhiteboardHistoryState {
  if (history.elements.length === 0) return history;
  return {
    elements: history.elements.slice(0, -1),
    redoStack: [history.elements, ...history.redoStack],
  };
}

export function redoWhiteboardHistory(history: WhiteboardHistoryState): WhiteboardHistoryState {
  const next = history.redoStack[0];
  if (!next) return history;
  return {
    elements: next,
    redoStack: history.redoStack.slice(1),
  };
}

export function clearWhiteboardHistory(history: WhiteboardHistoryState): WhiteboardHistoryState {
  if (history.elements.length === 0) return history;
  return {
    elements: [],
    redoStack: [history.elements, ...history.redoStack],
  };
}

export function formatWhiteboardFilename(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `whiteboard-${stamp}.png`;
}

function drawStroke(ctx: CanvasRenderingContext2D, element: WhiteboardStrokeElement): void {
  if (element.points.length === 0) return;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = element.isEraser ? WHITEBOARD_BACKGROUND : element.color;
  ctx.fillStyle = element.isEraser ? WHITEBOARD_BACKGROUND : element.color;
  ctx.lineWidth = element.isEraser ? element.width * 4.5 : element.width;

  const first = element.points[0]!;
  if (element.points.length === 1) {
    ctx.beginPath();
    ctx.arc(first.x, first.y, Math.max(1.5, ctx.lineWidth / 2), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (let i = 1; i < element.points.length - 1; i += 1) {
    const current = element.points[i]!;
    const next = element.points[i + 1]!;
    const midX = (current.x + next.x) / 2;
    const midY = (current.y + next.y) / 2;
    ctx.quadraticCurveTo(current.x, current.y, midX, midY);
  }
  const last = element.points[element.points.length - 1]!;
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
  ctx.restore();
}

function drawArrow(ctx: CanvasRenderingContext2D, element: WhiteboardShapeElement): void {
  const { start, end } = element;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  if (length < 2) return;

  const angle = Math.atan2(dy, dx);
  const headLength = Math.min(22, Math.max(11, element.width * 3.4));
  const headSpread = Math.PI / 6.5;

  ctx.save();
  ctx.strokeStyle = element.color;
  ctx.fillStyle = element.color;
  ctx.lineWidth = element.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  ctx.lineTo(end.x, end.y);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(end.x, end.y);
  ctx.lineTo(
    end.x - headLength * Math.cos(angle - headSpread),
    end.y - headLength * Math.sin(angle - headSpread),
  );
  ctx.moveTo(end.x, end.y);
  ctx.lineTo(
    end.x - headLength * Math.cos(angle + headSpread),
    end.y - headLength * Math.sin(angle + headSpread),
  );
  ctx.stroke();
  ctx.restore();
}

function drawShape(ctx: CanvasRenderingContext2D, element: WhiteboardShapeElement): void {
  if (element.kind === "arrow") {
    drawArrow(ctx, element);
    return;
  }

  ctx.save();
  ctx.strokeStyle = element.color;
  ctx.lineWidth = element.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const { start, end } = element;
  if (element.kind === "line") {
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
  } else if (element.kind === "rect") {
    const x = Math.min(start.x, end.x);
    const y = Math.min(start.y, end.y);
    const w = Math.abs(end.x - start.x);
    const h = Math.abs(end.y - start.y);
    if (w >= 1 || h >= 1) {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, Math.min(8, w / 4, h / 4));
      ctx.stroke();
    }
  } else if (element.kind === "ellipse") {
    const cx = (start.x + end.x) / 2;
    const cy = (start.y + end.y) / 2;
    const rx = Math.abs(end.x - start.x) / 2;
    const ry = Math.abs(end.y - start.y) / 2;
    if (rx >= 1 || ry >= 1) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawText(ctx: CanvasRenderingContext2D, element: WhiteboardTextElement): void {
  const lines = element.text.split(/\r?\n/);
  if (lines.length === 0) return;

  ctx.save();
  ctx.fillStyle = element.color;
  ctx.font = `600 ${element.fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif`;
  ctx.textBaseline = "top";
  const lineHeight = Math.round(element.fontSize * 1.35);
  lines.forEach((line, index) => {
    ctx.fillText(line, element.position.x, element.position.y + index * lineHeight);
  });
  ctx.restore();
}

export function renderWhiteboardToContext(
  ctx: CanvasRenderingContext2D,
  elements: ReadonlyArray<WhiteboardElement>,
  draftElement: WhiteboardElement | null,
  width: number,
  height: number,
  options: { readonly showGrid: boolean },
): void {
  ctx.save();
  ctx.fillStyle = WHITEBOARD_BACKGROUND;
  ctx.fillRect(0, 0, width, height);

  if (options.showGrid) {
    ctx.fillStyle = WHITEBOARD_GRID_DOT;
    const step = 24;
    for (let y = step; y < height; y += step) {
      for (let x = step; x < width; x += step) {
        ctx.fillRect(x, y, 1.5, 1.5);
      }
    }
  }

  for (const element of elements) {
    if (element.kind === "stroke") drawStroke(ctx, element);
    else if (element.kind === "text") drawText(ctx, element);
    else drawShape(ctx, element);
  }

  if (draftElement) {
    if (draftElement.kind === "stroke") drawStroke(ctx, draftElement);
    else if (draftElement.kind === "text") drawText(ctx, draftElement);
    else drawShape(ctx, draftElement);
  }

  ctx.restore();
}

export async function exportWhiteboardToPngFile(
  elements: ReadonlyArray<WhiteboardElement>,
  width: number,
  height: number,
  now: Date = new Date(),
): Promise<File> {
  const exportWidth = Math.max(320, Math.round(width));
  const exportHeight = Math.max(240, Math.round(height));
  const scale = 2;

  const canvas = document.createElement("canvas");
  canvas.width = exportWidth * scale;
  canvas.height = exportHeight * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context is unavailable");
  }

  ctx.scale(scale, scale);
  renderWhiteboardToContext(ctx, elements, null, exportWidth, exportHeight, { showGrid: false });

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error("Failed to encode whiteboard PNG"));
    }, "image/png");
  });

  return new File([blob], formatWhiteboardFilename(now), {
    type: "image/png",
    lastModified: now.getTime(),
  });
}
