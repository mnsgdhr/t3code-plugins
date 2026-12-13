import { T, useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  CircleIcon,
  EraserIcon,
  MinusIcon,
  PencilIcon,
  PenToolIcon,
  Redo2Icon,
  SquareIcon,
  Trash2Icon,
  TypeIcon,
  Undo2Icon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { observeResize } from "~/lib/observeResize";
import { cn, randomUUID } from "~/lib/utils";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { composerFloatingLayerProps } from "./composerEventScope";
import {
  WHITEBOARD_COLORS,
  WHITEBOARD_STROKE_WIDTHS,
  clearWhiteboardHistory,
  createEmptyWhiteboardHistory,
  exportWhiteboardToPngFile,
  pushWhiteboardElement,
  redoWhiteboardHistory,
  renderWhiteboardToContext,
  undoWhiteboardHistory,
  type WhiteboardElement,
  type WhiteboardHistoryState,
  type WhiteboardPoint,
  type WhiteboardTool,
} from "./whiteboardModel";

interface PendingTextInput {
  readonly position: WhiteboardPoint;
  readonly value: string;
}

export function ComposerWhiteboardDialog({
  open,
  onOpenChange,
  onInsertSketch,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onInsertSketch: (file: File) => void;
}) {
  const gt = useGT();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const openRef = useRef(open);
  const suppressBlurCommitRef = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mount lifetime and dialog open state so async PNG export and input blur skip updates after close/unmount
  useEffect(() => {
    mountedRef.current = true;
    openRef.current = open;
    return () => {
      mountedRef.current = false;
    };
  }, [open]);

  const [tool, setTool] = useState<WhiteboardTool>("pen");
  const [color, setColor] = useState<string>(WHITEBOARD_COLORS[0].value);
  const [strokeWidth, setStrokeWidth] = useState<number>(WHITEBOARD_STROKE_WIDTHS[1]);
  const [history, setHistory] = useState<WhiteboardHistoryState>(createEmptyWhiteboardHistory);
  const [draftElement, setDraftElement] = useState<WhiteboardElement | null>(null);
  const [pendingText, setPendingText] = useState<PendingTextInput | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 820, height: 460 });
  const [isExporting, setIsExporting] = useState(false);

  const observeCanvasContainer = (node: HTMLDivElement | null) => {
    if (!node) return;
    const syncSize = (width: number, height: number) => {
      const nextW = Math.max(320, Math.round(width));
      const nextH = Math.max(240, Math.round(height));
      setCanvasSize((prev) =>
        prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH },
      );
    };
    syncSize(node.clientWidth || 820, node.clientHeight || 460);
    return observeResize(node, ([entry]) => {
      if (!entry) return;
      syncSize(entry.contentRect.width, entry.contentRect.height);
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- paints the external HTML canvas 2D bitmap whenever vector elements or canvas dimensions change
  useLayoutEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    const pixelWidth = Math.round(canvasSize.width * dpr);
    const pixelHeight = Math.round(canvasSize.height * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderWhiteboardToContext(
      ctx,
      history.elements,
      draftElement,
      canvasSize.width,
      canvasSize.height,
      {
        showGrid: true,
      },
    );
  }, [open, history.elements, draftElement, canvasSize.width, canvasSize.height]);

  const resetCanvasState = () => {
    setHistory(createEmptyWhiteboardHistory());
    setDraftElement(null);
    setPendingText(null);
    activePointerIdRef.current = null;
    setIsExporting(false);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      suppressBlurCommitRef.current = true;
      setDraftElement(null);
      setPendingText(null);
      activePointerIdRef.current = null;
      setIsExporting(false);
    }
    onOpenChange(nextOpen);
  };

  const commitPendingText = (
    currentHistory: WhiteboardHistoryState,
    currentPending: PendingTextInput | null,
  ): WhiteboardHistoryState => {
    if (!currentPending) return currentHistory;
    const trimmed = currentPending.value.trim();
    if (trimmed.length === 0) return currentHistory;
    return pushWhiteboardElement(currentHistory, {
      id: randomUUID(),
      kind: "text",
      position: currentPending.position,
      text: trimmed,
      color,
      fontSize: strokeWidth >= 7 ? 22 : strokeWidth >= 4 ? 17 : 14,
    });
  };

  const getRelativePoint = (event: React.PointerEvent<HTMLCanvasElement>): WhiteboardPoint => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(rect.width, event.clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, event.clientY - rect.top)),
    };
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();

    if (pendingText !== null) {
      setHistory((prev) => commitPendingText(prev, pendingText));
      setPendingText(null);
    }

    const point = getRelativePoint(event);

    if (tool === "text") {
      setPendingText({ position: point, value: "" });
      requestAnimationFrame(() => textInputRef.current?.focus());
      return;
    }

    activePointerIdRef.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);

    if (tool === "pen" || tool === "eraser") {
      setDraftElement({
        id: randomUUID(),
        kind: "stroke",
        points: [point],
        color,
        width: strokeWidth,
        isEraser: tool === "eraser",
      });
      return;
    }

    setDraftElement({
      id: randomUUID(),
      kind: tool,
      start: point,
      end: point,
      color,
      width: strokeWidth,
    });
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    const point = getRelativePoint(event);
    setDraftElement((prev) => {
      if (!prev) return null;
      if (prev.kind === "stroke") {
        const last = prev.points[prev.points.length - 1];
        if (last && Math.hypot(point.x - last.x, point.y - last.y) < 1.5) {
          return prev;
        }
        return { ...prev, points: [...prev.points, point] };
      }
      if (prev.kind === "text") return prev;
      return { ...prev, end: point };
    });
  };

  const finalizeDraftStroke = (pointerId: number) => {
    if (activePointerIdRef.current !== pointerId) return;
    activePointerIdRef.current = null;
    if (draftElement) {
      setHistory((prev) => pushWhiteboardElement(prev, draftElement));
      setDraftElement(null);
    }
  };

  const handleFinish = () => {
    if (isExporting) return;
    const nextHistory = commitPendingText(history, pendingText);
    setPendingText(null);
    if (nextHistory.elements.length === 0) return;

    setIsExporting(true);
    void exportWhiteboardToPngFile(nextHistory.elements, canvasSize.width, canvasSize.height)
      .then((file) => {
        if (!mountedRef.current || !openRef.current) return;
        onInsertSketch(file);
        resetCanvasState();
        onOpenChange(false);
      })
      .catch(() => {
        if (mountedRef.current) {
          setIsExporting(false);
        }
      });
  };

  const canSubmit =
    !isExporting &&
    (history.elements.length > 0 || (pendingText !== null && pendingText.value.trim().length > 0));

  const toolItems: ReadonlyArray<{
    readonly id: WhiteboardTool;
    readonly label: string;
    readonly icon: React.ReactNode;
  }> = [
    { id: "pen", label: gt`Pen`, icon: <PencilIcon className="size-3.5" /> },
    { id: "arrow", label: gt`Arrow`, icon: <ArrowUpRightIcon className="size-3.5" /> },
    { id: "rect", label: gt`Rectangle`, icon: <SquareIcon className="size-3.5" /> },
    { id: "ellipse", label: gt`Circle`, icon: <CircleIcon className="size-3.5" /> },
    { id: "line", label: gt`Line`, icon: <MinusIcon className="size-3.5" /> },
    { id: "text", label: gt`Text`, icon: <TypeIcon className="size-3.5" /> },
    { id: "eraser", label: gt`Eraser`, icon: <EraserIcon className="size-3.5" /> },
  ];

  const colorLabels: Readonly<Record<string, string>> = {
    ink: gt`Black`,
    blue: gt`Blue`,
    red: gt`Red`,
    green: gt`Green`,
    amber: gt`Orange`,
    purple: gt`Purple`,
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogPopup
        {...composerFloatingLayerProps}
        data-testid="composer-whiteboard-dialog"
        className="w-full max-w-4xl overflow-hidden"
        showCloseButton
        onKeyDown={(event) => {
          if (pendingText !== null) return;
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
            event.preventDefault();
            if (event.shiftKey) {
              setHistory(redoWhiteboardHistory);
            } else {
              setHistory(undoWhiteboardHistory);
            }
          }
        }}
      >
        {/* Top Header */}
        <div className="flex items-center justify-between gap-3 border-b border-border/80 bg-card px-5 py-3.5 pr-12">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary">
              <PenToolIcon className="size-4" />
            </span>
            <div>
              <DialogTitle>
                <T>Whiteboard</T>
              </DialogTitle>
              <p className="mt-0.5 text-2xs text-muted-foreground">
                <T>Sketch a layout, flow or diagram and attach it to your message.</T>
              </p>
            </div>
          </div>
        </div>

        {/* Drawing Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-muted/40 px-4 py-2">
          {/* Shape & Drawing Tools */}
          <div className="flex flex-wrap items-center gap-1">
            {toolItems.map((item) => (
              <button
                key={item.id}
                type="button"
                data-testid={`whiteboard-tool-${item.id}`}
                aria-pressed={tool === item.id}
                onClick={() => {
                  if (pendingText !== null) {
                    setHistory((prev) => commitPendingText(prev, pendingText));
                    setPendingText(null);
                  }
                  setTool(item.id);
                }}
                className={cn(
                  "inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border px-2 text-xs font-medium transition",
                  tool === item.id
                    ? "border-primary/45 bg-primary/14 text-primary shadow-2xs"
                    : "border-transparent bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          {/* Colors + Stroke Width + History */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Colors */}
            <div className="flex items-center gap-1.5" role="group" aria-label={gt`Pen color`}>
              {WHITEBOARD_COLORS.map((swatch) => (
                <button
                  key={swatch.id}
                  type="button"
                  aria-label={colorLabels[swatch.id] ?? swatch.id}
                  aria-pressed={color === swatch.value}
                  onClick={() => {
                    setColor(swatch.value);
                    if (tool === "eraser") setTool("pen");
                  }}
                  style={{ backgroundColor: swatch.value }}
                  className={cn(
                    "size-5 cursor-pointer rounded-full transition-transform",
                    color === swatch.value
                      ? "scale-110 ring-2 ring-primary ring-offset-2 ring-offset-background"
                      : "opacity-80 hover:scale-105 hover:opacity-100",
                  )}
                />
              ))}
            </div>

            <span className="h-4 w-px bg-border" aria-hidden="true" />

            {/* Stroke Width */}
            <div className="flex items-center gap-1" role="group" aria-label={gt`Line width`}>
              {WHITEBOARD_STROKE_WIDTHS.map((width) => (
                <button
                  key={width}
                  type="button"
                  aria-label={gt`Width ${{ px: width }}px`}
                  aria-pressed={strokeWidth === width}
                  onClick={() => setStrokeWidth(width)}
                  className={cn(
                    "inline-flex size-7 cursor-pointer items-center justify-center rounded-lg border transition",
                    strokeWidth === width
                      ? "border-primary/45 bg-primary/12 text-foreground"
                      : "border-transparent text-muted-foreground hover:bg-accent",
                  )}
                >
                  <span
                    style={{
                      width: `${width + 4}px`,
                      height: `${width + 4}px`,
                    }}
                    className="rounded-full bg-current"
                  />
                </button>
              ))}
            </div>

            <span className="h-4 w-px bg-border" aria-hidden="true" />

            {/* Undo / Redo / Clear */}
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={history.elements.length === 0}
                aria-label={gt`Undo`}
                onClick={() => setHistory(undoWhiteboardHistory)}
              >
                <Undo2Icon className="size-3.5" />
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={history.redoStack.length === 0}
                aria-label={gt`Redo`}
                onClick={() => setHistory(redoWhiteboardHistory)}
              >
                <Redo2Icon className="size-3.5" />
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={history.elements.length === 0 && pendingText === null}
                onClick={() => {
                  setPendingText(null);
                  setDraftElement(null);
                  setHistory(clearWhiteboardHistory);
                }}
              >
                <Trash2Icon className="size-3.5" />
                <T>Clear</T>
              </Button>
            </div>
          </div>
        </div>

        {/* Drawing Canvas Stage */}
        <div className="bg-muted/25 p-3">
          <div
            ref={observeCanvasContainer}
            className="relative h-96 w-full overflow-hidden rounded-xl border border-border/90 bg-white shadow-inner sm:h-112"
          >
            <canvas
              ref={canvasRef}
              data-testid="composer-whiteboard-canvas"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={(event) => finalizeDraftStroke(event.pointerId)}
              onPointerCancel={(event) => finalizeDraftStroke(event.pointerId)}
              className={cn(
                "block size-full touch-none",
                tool === "text" ? "cursor-text" : "cursor-crosshair",
              )}
            />

            {pendingText !== null ? (
              <input
                ref={textInputRef}
                type="text"
                data-testid="composer-whiteboard-text-input"
                value={pendingText.value}
                placeholder={gt`Type and press Enter`}
                style={{
                  left: `${Math.min(pendingText.position.x, Math.max(0, canvasSize.width - 210))}px`,
                  top: `${Math.min(pendingText.position.y, Math.max(0, canvasSize.height - 36))}px`,
                  color,
                }}
                onChange={(event) =>
                  setPendingText((prev) => (prev ? { ...prev, value: event.target.value } : null))
                }
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.key === "Enter") {
                    event.preventDefault();
                    setHistory((prev) => commitPendingText(prev, pendingText));
                    setPendingText(null);
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    suppressBlurCommitRef.current = true;
                    setPendingText(null);
                  }
                }}
                onBlur={() => {
                  if (!mountedRef.current || !openRef.current || suppressBlurCommitRef.current) {
                    suppressBlurCommitRef.current = false;
                    return;
                  }
                  setHistory((prev) => commitPendingText(prev, pendingText));
                  setPendingText(null);
                }}
                className="absolute z-10 w-52 rounded-md border border-primary bg-white/95 px-2 py-1 text-sm font-semibold shadow-md outline-none"
              />
            ) : null}

            {history.elements.length === 0 && draftElement === null && pendingText === null ? (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <span className="rounded-full border border-border bg-card/90 px-3.5 py-1.5 text-xs font-medium text-muted-foreground shadow-2xs">
                  <T>Drag to draw here</T>
                </span>
              </div>
            ) : null}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/80 bg-card px-5 py-3">
          <span className="text-2xs text-muted-foreground">
            <T>Add the high-resolution image to your draft, then type a message before sending.</T>
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={isExporting}
              onMouseDown={() => {
                suppressBlurCommitRef.current = true;
              }}
              onClick={() => handleOpenChange(false)}
            >
              <T>Cancel</T>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="default"
              data-testid="composer-whiteboard-done"
              disabled={!canSubmit}
              onClick={handleFinish}
            >
              <CheckIcon className="size-3.5" />
              {isExporting ? <T>Creating image…</T> : <T>Add to chat</T>}
            </Button>
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
