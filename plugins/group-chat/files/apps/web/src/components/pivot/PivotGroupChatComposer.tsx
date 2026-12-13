import type { PivotAssistantAttachmentInput } from "@t3tools/contracts";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { T, useGT, useMessages } from "gt-react";
import { ArrowUpIcon, FileTextIcon, XIcon } from "lucide-react";
import {
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn, randomUUID } from "~/lib/utils";
import { ComposerAttachButton } from "../chat/ComposerAttachmentStrip";
import { composerMainSurfaceClassName, ComposerSurface } from "../chat/ComposerSurface";
import { ComposerWhiteboardDialog } from "../chat/ComposerWhiteboardDialog";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

const MAX_GROUP_CHAT_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const MAX_GROUP_CHAT_ATTACHMENTS = 6;

interface PendingGroupChatAttachment {
  readonly id: string;
  readonly file: File;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly kind: "image" | "file";
  readonly previewUrl: string | null;
}

export interface PivotGroupChatComposerProps {
  readonly disabled: boolean;
  readonly isSending: boolean;
  readonly placeholder: string;
  readonly compact?: boolean;
  readonly onSend: (input: {
    readonly text: string;
    readonly attachments: readonly PivotAssistantAttachmentInput[];
  }) => Promise<boolean | void>;
}

async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function PivotGroupChatComposer(props: PivotGroupChatComposerProps) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<readonly PendingGroupChatAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isWhiteboardOpen, setIsWhiteboardOpen] = useState(false);
  const [previewAttachmentId, setPreviewAttachmentId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- revokes pending object URLs created via URL.createObjectURL when the composer unmounts
  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
      urls.clear();
    };
  }, []);

  const addFiles = useStableCallback(async (files: File[]): Promise<boolean> => {
    if (files.length === 0) return false;
    const oversized = files.filter((file) => file.size > MAX_GROUP_CHAT_ATTACHMENT_BYTES);
    const validFiles = files.filter((file) => file.size <= MAX_GROUP_CHAT_ATTACHMENT_BYTES);
    if (oversized.length > 0) {
      setAttachmentError(
        gt`Skipped ${{ name: oversized[0]?.name || "attachment" }} because it exceeds 8 MB.`,
      );
    } else {
      setAttachmentError(null);
    }
    if (validFiles.length === 0) return false;
    setAttachments((prev) => {
      const remainingSlots = Math.max(0, MAX_GROUP_CHAT_ATTACHMENTS - prev.length);
      if (remainingSlots === 0) {
        setAttachmentError(gt`Attach up to six files per message.`);
        return prev;
      }
      const additions: PendingGroupChatAttachment[] = validFiles
        .slice(0, remainingSlots)
        .map((file) => {
          const isImg =
            file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(file.name);
          const previewUrl = isImg ? URL.createObjectURL(file) : null;
          if (previewUrl) objectUrlsRef.current.add(previewUrl);
          return {
            id: randomUUID(),
            file,
            name: file.name || (isImg ? "pasted-image.png" : "attachment"),
            mimeType: file.type || (isImg ? "image/png" : "application/octet-stream"),
            sizeBytes: file.size,
            kind: isImg ? "image" : "file",
            previewUrl,
          };
        });
      return [...prev, ...additions];
    });
    return true;
  });

  const removeAttachment = useStableCallback((id: string) => {
    setAttachments((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
        objectUrlsRef.current.delete(target.previewUrl);
      }
      return prev.filter((item) => item.id !== id);
    });
    setPreviewAttachmentId((prevId) => (prevId === id ? null : prevId));
  });

  const handleSend = useStableCallback(async () => {
    if (props.disabled || props.isSending) return;
    const trimmed = text.trim();
    if (!trimmed && attachments.length === 0) return;

    const encodedAttachments: PivotAssistantAttachmentInput[] = [];
    for (const att of attachments) {
      const dataBase64 = await fileToBase64(att.file);
      encodedAttachments.push({
        name: att.name,
        mimeType: att.mimeType,
        dataBase64,
        sizeBytes: att.sizeBytes,
      });
    }

    const result = await props.onSend({
      text: trimmed,
      attachments: encodedAttachments,
    });
    if (result === false) return;

    for (const item of attachments) {
      if (item.previewUrl) {
        URL.revokeObjectURL(item.previewUrl);
        objectUrlsRef.current.delete(item.previewUrl);
      }
    }
    setAttachments([]);
    setPreviewAttachmentId(null);
    setAttachmentError(null);
    setText("");
  });

  const handlePaste = useStableCallback((event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pastedFiles = Array.from(event.clipboardData?.files ?? []);
    if (pastedFiles.length > 0) {
      event.preventDefault();
      void addFiles(pastedFiles);
    }
  });

  const handleDrop = useStableCallback((event: DragEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsDragOver(false);
    const dropped = Array.from(event.dataTransfer?.files ?? []);
    if (dropped.length > 0) {
      void addFiles(dropped);
    }
  });

  const handleKeyDown = useStableCallback((event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.key !== "Enter" || event.shiftKey) {
      return;
    }
    event.preventDefault();
    void handleSend();
  });

  const previewAttachment = attachments.find((att) => att.id === previewAttachmentId) ?? null;
  const hasSendableContent = text.trim().length > 0 || attachments.length > 0;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void handleSend();
      }}
      onDragOver={(e) => {
        if (e.dataTransfer?.types.includes("Files")) {
          e.preventDefault();
          if (!isDragOver) setIsDragOver(true);
        }
      }}
      onDragLeave={() => {
        if (isDragOver) setIsDragOver(false);
      }}
      onDrop={handleDrop}
      className={cn("w-full min-w-0", props.compact ? "" : "mx-auto max-w-4xl")}
      data-testid="group-chat-composer-form"
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (files.length > 0) {
            void addFiles(files).then(() => textareaRef.current?.focus());
          }
        }}
      />
      <ComposerWhiteboardDialog
        open={isWhiteboardOpen}
        onOpenChange={setIsWhiteboardOpen}
        onInsertSketch={(file) => {
          void addFiles([file]).then(() => textareaRef.current?.focus());
        }}
      />

      <Dialog
        open={previewAttachment !== null}
        onOpenChange={(open) => {
          if (!open) setPreviewAttachmentId(null);
        }}
      >
        {previewAttachment?.previewUrl ? (
          <DialogPopup className="max-w-3xl">
            <DialogHeader>
              <DialogTitle>{previewAttachment.name}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <img
                src={previewAttachment.previewUrl}
                alt={previewAttachment.name}
                className="max-h-[70vh] w-full rounded-lg object-contain"
              />
            </DialogPanel>
          </DialogPopup>
        ) : null}
      </Dialog>

      <ComposerSurface.Shell>
        <ComposerSurface.Host>
          <div
            className={composerMainSurfaceClassName(
              isDragOver ? "ring-2 ring-pivot-accent/60" : undefined,
            )}
          >
            <div className="flex flex-col rounded-2xl transition-colors">
              {attachmentError ? (
                <div className="mx-3 mt-2 flex items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1 text-2xs text-destructive">
                  <span>{attachmentError}</span>
                  <button
                    type="button"
                    onClick={() => setAttachmentError(null)}
                    className="cursor-pointer font-medium hover:underline"
                  >
                    <T>Close</T>
                  </button>
                </div>
              ) : null}

              {attachments.length > 0 ? (
                <div
                  data-testid="group-chat-composer-attachments"
                  className="flex flex-wrap gap-2 px-3 pt-2.5"
                >
                  {attachments.map((att) =>
                    att.kind === "image" && att.previewUrl ? (
                      <div
                        key={att.id}
                        className="group/att relative size-14 overflow-hidden rounded-xl border border-border bg-muted/40"
                      >
                        <button
                          type="button"
                          onClick={() => setPreviewAttachmentId(att.id)}
                          aria-label={att.name}
                          className="block size-full cursor-pointer"
                        >
                          <img
                            src={att.previewUrl}
                            alt={att.name}
                            className="size-full object-cover"
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeAttachment(att.id)}
                          aria-label={gt`Remove ${{ name: att.name }}`}
                          className="absolute top-1 right-1 flex size-4 cursor-pointer items-center justify-center rounded-full bg-background/85 text-foreground shadow-xs hover:bg-background"
                        >
                          <XIcon className="size-3" />
                        </button>
                      </div>
                    ) : (
                      <div
                        key={att.id}
                        className="flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2 py-1 text-2xs text-foreground"
                      >
                        <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="max-w-36 truncate">{att.name}</span>
                        <span className="text-3xs text-muted-foreground">
                          {formatAttachmentSize(att.sizeBytes, messages, locale)}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeAttachment(att.id)}
                          aria-label={gt`Remove ${{ name: att.name }}`}
                          className="cursor-pointer text-muted-foreground hover:text-foreground"
                        >
                          <XIcon className="size-3" />
                        </button>
                      </div>
                    ),
                  )}
                </div>
              ) : null}

              <div className="px-3 pt-2.5 pb-1">
                <textarea
                  ref={textareaRef}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={handleKeyDown}
                  onPaste={handlePaste}
                  rows={props.compact ? 2 : 3}
                  disabled={props.disabled || props.isSending}
                  placeholder={props.placeholder}
                  className={cn(
                    "w-full resize-none bg-transparent text-xs leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-hidden disabled:cursor-not-allowed disabled:opacity-60",
                    props.compact ? "min-h-11 max-h-36" : "min-h-14 max-h-48",
                  )}
                />
              </div>

              <div className="flex min-w-0 items-center justify-between gap-2 px-2 pb-2">
                <div className="flex items-center gap-1">
                  <ComposerAttachButton
                    onOpenPicker={() => fileInputRef.current?.click()}
                    onOpenWhiteboard={() => setIsWhiteboardOpen(true)}
                  />
                  <span className="hidden text-3xs text-muted-foreground sm:inline">
                    <T>Drop, paste or upload files and images, or sketch on the whiteboard</T>
                  </span>
                </div>

                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="submit"
                        size="icon-sm-pill"
                        data-testid="group-chat-composer-send"
                        aria-label={props.isSending ? gt`Sending` : gt`Send to group`}
                        disabled={props.disabled || props.isSending || !hasSendableContent}
                      />
                    }
                  >
                    {props.isSending ? (
                      <Spinner aria-hidden className="size-4" />
                    ) : (
                      <ArrowUpIcon className="size-4" />
                    )}
                  </TooltipTrigger>
                  <TooltipPopup side="top">
                    {props.isSending ? <T>Sending…</T> : <T>Send (Enter)</T>}
                  </TooltipPopup>
                </Tooltip>
              </div>
            </div>
          </div>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
    </form>
  );
}
