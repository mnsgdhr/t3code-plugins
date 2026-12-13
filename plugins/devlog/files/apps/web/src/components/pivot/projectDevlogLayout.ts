import type { PivotDevlogEntry } from "@t3tools/contracts";

export interface DevlogBoxRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PositionedDevlogEntry {
  readonly entry: PivotDevlogEntry;
  readonly side: "top" | "bottom";
  readonly tier: "near" | "far";
  readonly stemX: number;
  readonly stemStartY: number;
  readonly stemEndY: number;
  readonly card: DevlogBoxRect;
}

export interface DevlogTimelineLayout {
  readonly projectBox: DevlogBoxRect;
  readonly spineStartX: number;
  readonly spineEndX: number;
  readonly spineTailEndX: number;
  readonly spineY: number;
  readonly entries: ReadonlyArray<PositionedDevlogEntry>;
  readonly width: number;
  readonly height: number;
}

export interface DevlogCamera {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

const DEVLOG_PROJECT_WIDTH = 244;
const DEVLOG_PROJECT_HEIGHT = 152;
const DEVLOG_CARD_WIDTH = 248;
const DEVLOG_CARD_HEIGHT = 152;
export const DEVLOG_FONT_SCALE_MIN = 0.8;
export const DEVLOG_FONT_SCALE_MAX = 1.6;
export const DEVLOG_FONT_SCALE_STEP = 0.1;
export const DEVLOG_ZOOM_MIN = 0.35;
export const DEVLOG_ZOOM_MAX = 1.75;
export const DEVLOG_ZOOM_STEP = 0.05;
const DEVLOG_NEAR_STEM_LENGTH = 40;
const DEVLOG_TIER_GAP_Y = 24;
const DEVLOG_STEP_X = 94;
const DEVLOG_FIRST_OFFSET_X = 156;
const DEVLOG_TAIL_LENGTH = 112;
const DEVLOG_PADDING_X = 32;
const DEVLOG_PADDING_Y = 28;

export function clampDevlogFontScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  const snapped = Math.round(scale / DEVLOG_FONT_SCALE_STEP) * DEVLOG_FONT_SCALE_STEP;
  const clamped = Math.max(DEVLOG_FONT_SCALE_MIN, Math.min(DEVLOG_FONT_SCALE_MAX, snapped));
  return Math.round(clamped * 10) / 10;
}

export function stepDevlogZoomScale(
  currentScale: number,
  direction: 1 | -1,
  step = DEVLOG_ZOOM_STEP,
): number {
  if (direction === 1) {
    const next = Math.floor(currentScale / step + 1e-6) * step + step;
    return Math.min(DEVLOG_ZOOM_MAX, Math.round(next * 100) / 100);
  }
  const next = Math.ceil(currentScale / step - 1e-6) * step - step;
  return Math.max(DEVLOG_ZOOM_MIN, Math.round(next * 100) / 100);
}

export function computeDevlogTimelineLayout(
  entries: ReadonlyArray<PivotDevlogEntry>,
  fontScale = 1,
): DevlogTimelineLayout {
  const safeFontScale = clampDevlogFontScale(fontScale);
  const boxFactor = safeFontScale <= 1 ? 1 : 1 + (safeFontScale - 1) * 0.55;
  const projectWidth = Math.round(DEVLOG_PROJECT_WIDTH * boxFactor);
  const projectHeight = Math.round(DEVLOG_PROJECT_HEIGHT * boxFactor);
  const cardWidth = Math.round(DEVLOG_CARD_WIDTH * boxFactor);
  const cardHeight = Math.round(DEVLOG_CARD_HEIGHT * boxFactor);
  const nearStemLength = DEVLOG_NEAR_STEM_LENGTH;
  const farStemLength = nearStemLength + cardHeight + DEVLOG_TIER_GAP_Y;
  const stepX = Math.round(DEVLOG_STEP_X * boxFactor);
  const firstOffsetX = Math.round(DEVLOG_FIRST_OFFSET_X * boxFactor);

  const hasFarTier = entries.length > 2;
  const maxStemLength = hasFarTier ? farStemLength : nearStemLength + 20;
  const spineY = DEVLOG_PADDING_Y + cardHeight + maxStemLength;
  const projectBox: DevlogBoxRect = {
    x: DEVLOG_PADDING_X,
    y: spineY - projectHeight / 2,
    width: projectWidth,
    height: projectHeight,
  };

  const spineStartX = projectBox.x + projectBox.width;
  const positioned: Array<PositionedDevlogEntry> = [];

  entries.forEach((entry, index) => {
    const side: "top" | "bottom" = index % 2 === 0 ? "top" : "bottom";
    const tier: "near" | "far" = Math.floor(index / 2) % 2 === 0 ? "near" : "far";
    const stemLength = tier === "near" ? nearStemLength : farStemLength;
    const stemX = spineStartX + firstOffsetX + index * stepX;
    const stemStartY = spineY;
    const stemEndY = side === "top" ? spineY - stemLength : spineY + stemLength;
    const cardY = side === "top" ? stemEndY - cardHeight : stemEndY;

    positioned.push({
      entry,
      side,
      tier,
      stemX,
      stemStartY,
      stemEndY,
      card: {
        x: stemX - cardWidth / 2,
        y: cardY,
        width: cardWidth,
        height: cardHeight,
      },
    });
  });

  const lastCardRightX =
    positioned.length > 0
      ? positioned[positioned.length - 1]!.card.x + cardWidth
      : spineStartX + 260;

  const spineEndX = Math.max(spineStartX + 260, lastCardRightX + 32);
  const spineTailEndX = spineEndX + DEVLOG_TAIL_LENGTH;
  const width = spineTailEndX + DEVLOG_PADDING_X;
  const height = spineY + maxStemLength + cardHeight + DEVLOG_PADDING_Y;

  return {
    projectBox,
    spineStartX,
    spineEndX,
    spineTailEndX,
    spineY,
    entries: positioned,
    width,
    height,
  };
}

export function fitDevlogCamera(
  viewport: { readonly width: number; readonly height: number },
  layout: { readonly width: number; readonly height: number; readonly spineY: number },
  padding = 36,
): DevlogCamera {
  if (viewport.width <= 0 || viewport.height <= 0) {
    return { x: 0, y: 0, scale: 1 };
  }
  const availW = Math.max(200, viewport.width - padding * 2);
  const availH = Math.max(200, viewport.height - padding * 2);
  const scale = Math.max(0.72, Math.min(1.0, availW / layout.width, availH / layout.height));
  const scaledW = layout.width * scale;
  const x = scaledW < viewport.width ? (viewport.width - scaledW) / 2 : padding;
  const y = viewport.height / 2 - layout.spineY * scale;
  return { x, y, scale };
}

export function zoomDevlogCameraAtPoint(
  camera: DevlogCamera,
  nextScale: number,
  anchor: { readonly x: number; readonly y: number },
): DevlogCamera {
  const clamped = Math.max(0.35, Math.min(1.75, nextScale));
  const worldX = (anchor.x - camera.x) / camera.scale;
  const worldY = (anchor.y - camera.y) / camera.scale;
  return {
    x: anchor.x - worldX * clamped,
    y: anchor.y - worldY * clamped,
    scale: clamped,
  };
}
