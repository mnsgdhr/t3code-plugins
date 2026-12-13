import type {
  EnvironmentId,
  PivotAssistantActionProposal,
  PivotAssistantCard,
  PivotAssistantDeviceSummary,
  PivotAssistantMessage,
  PivotComposioAppSlug,
  PivotConnectorCatalogItem,
  PivotGoogleEnabledServices,
  PivotGoogleSaveConfigInput,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { T, useGT, useMessages, Var } from "gt-react";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import {
  BotIcon,
  CalendarIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  FileTextIcon,
  FolderGit2Icon,
  GlobeIcon,
  LaptopIcon,
  MailIcon,
  MonitorIcon,
  ShieldAlertIcon,
  Trash2Icon,
  XCircleIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import ChatMarkdown from "../ChatMarkdown";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { type AssistantSendPayload, PivotAssistantComposer } from "./PivotAssistantComposer";
// @kit smart-router
import { InlineRouterFeedbackBar } from "./InlineRouterFeedbackBar";
// @kit *
import { PivotAssistantSetupWizardCard } from "./PivotAssistantSetupWizardCard";

interface PivotAssistantChatTabProps {
  readonly environmentId: EnvironmentId | null;
  readonly messages: readonly PivotAssistantMessage[];
  readonly devices: readonly PivotAssistantDeviceSummary[];
  readonly connectors: readonly PivotConnectorCatalogItem[];
  readonly defaultAgentLabel: string | null;
  readonly capabilities?:
    | {
        readonly browserReady: boolean;
        readonly browserBackend?: "ego-lite" | "chromium" | null | undefined;
        readonly computerUseReady: boolean;
        readonly accessibilityGranted: boolean;
        readonly screenRecordingGranted: boolean;
      }
    | undefined;
  readonly isBusy: boolean;
  readonly onSendMessage: (payload: string | AssistantSendPayload) => void;
  readonly onResolveAction: (
    messageId: string,
    actionId: string,
    decision: "approve" | "reject",
  ) => void;
  readonly onClearMessages: () => void;
  readonly onOpenConnectorsTab: () => void;
  readonly onOpenProviderSetup?: (instanceId: ProviderInstanceId) => void;
  readonly onSaveGoogleConfig: (input: PivotGoogleSaveConfigInput) => void;
  readonly onStartGoogleOAuth: (pendingConfig?: PivotGoogleSaveConfigInput) => void;
  readonly onConnectGoogleToken: (
    accessToken: string,
    enabledServices: PivotGoogleEnabledServices,
  ) => void;
  readonly onSaveComposioKey: (apiKey: string) => void;
  readonly onStartComposioConnect: (app: PivotComposioAppSlug) => void;
  readonly onSyncComposio: () => void;
  readonly onOpenThread: (environmentId: string, threadId: string) => void;
}

function sanitizeExternalUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/api/pivot/assistant/")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "mailto:"
    ) {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

function renderCardBlock(
  card: PivotAssistantCard,
  index: number,
  props: PivotAssistantChatTabProps,
  onPrefillDraft: (text: string) => void,
) {
  if (card.kind === "emails" && card.emails) {
    return (
      <div
        key={`${card.kind}-${index}`}
        className="rounded-xl border border-border bg-background/70 p-3 text-xs"
      >
        <div className="mb-2 flex items-center gap-1.5 font-medium text-foreground">
          <MailIcon className="size-3.5" />
          <span>{card.title}</span>
        </div>
        {card.emails.length === 0 ? (
          <p className="text-muted-foreground">
            <T>No matching emails.</T>
          </p>
        ) : (
          <div className="space-y-2">
            {card.emails.map((email) => (
              <div key={email.id} className="rounded-lg border border-border/70 bg-card p-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-medium text-foreground">
                      {email.unread ? (
                        <span className="size-1.5 shrink-0 rounded-full bg-pivot-accent" />
                      ) : null}
                      <span className="truncate">{email.subject}</span>
                    </div>
                    <div className="truncate text-2xs text-muted-foreground">
                      {email.from} · {email.date}
                    </div>
                  </div>
                  {sanitizeExternalUrl(email.webUrl) ? (
                    <a
                      href={sanitizeExternalUrl(email.webUrl)!}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 text-muted-foreground hover:text-foreground"
                    >
                      <ExternalLinkIcon className="size-3.5" />
                    </a>
                  ) : null}
                </div>
                {email.snippet ? (
                  <p className="mt-1 line-clamp-2 text-2xs text-muted-foreground">
                    {email.snippet}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (card.kind === "calendar_events" && card.events) {
    return (
      <div
        key={`${card.kind}-${index}`}
        className="rounded-xl border border-border bg-background/70 p-3 text-xs"
      >
        <div className="mb-2 flex items-center gap-1.5 font-medium text-foreground">
          <CalendarIcon className="size-3.5" />
          <span>{card.title}</span>
        </div>
        {card.events.length === 0 ? (
          <p className="text-muted-foreground">
            <T>No events during this period.</T>
          </p>
        ) : (
          <div className="space-y-2">
            {card.events.map((ev) => (
              <div key={ev.id} className="rounded-lg border border-border/70 bg-card p-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-foreground">{ev.summary}</div>
                    <div className="text-2xs text-muted-foreground">
                      {ev.start} → {ev.end}
                    </div>
                    {ev.location ? (
                      <div className="truncate text-2xs text-muted-foreground">{ev.location}</div>
                    ) : null}
                  </div>
                  {sanitizeExternalUrl(ev.htmlLink) ? (
                    <a
                      href={sanitizeExternalUrl(ev.htmlLink)!}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 text-muted-foreground hover:text-foreground"
                    >
                      <ExternalLinkIcon className="size-3.5" />
                    </a>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (card.kind === "drive_files" && card.files) {
    return (
      <div
        key={`${card.kind}-${index}`}
        className="rounded-xl border border-border bg-background/70 p-3 text-xs"
      >
        <div className="mb-2 flex items-center gap-1.5 font-medium text-foreground">
          <FileTextIcon className="size-3.5" />
          <span>{card.title}</span>
        </div>
        {card.files.length === 0 ? (
          <p className="text-muted-foreground">
            <T>No matching Google Drive files.</T>
          </p>
        ) : (
          <div className="space-y-1.5">
            {card.files.map((file) => (
              <div
                key={file.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-card px-2.5 py-2"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium text-foreground">{file.name}</div>
                  <div className="truncate text-2xs text-muted-foreground">
                    {file.modifiedTime ?? file.mimeType}
                  </div>
                </div>
                {sanitizeExternalUrl(file.webViewLink) ? (
                  <a
                    href={sanitizeExternalUrl(file.webViewLink)!}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 text-muted-foreground hover:text-foreground"
                  >
                    <ExternalLinkIcon className="size-3.5" />
                  </a>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (card.kind === "devices_projects" && card.devices) {
    return (
      <div
        key={`${card.kind}-${index}`}
        className="rounded-xl border border-border bg-background/70 p-3 text-xs"
      >
        <div className="mb-2 flex items-center gap-1.5 font-medium text-foreground">
          <LaptopIcon className="size-3.5" />
          <span>{card.title}</span>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {card.devices.map((device) => (
            <div
              key={device.environmentId}
              className="rounded-lg border border-border/70 bg-card p-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-foreground">{device.label}</span>
                <span
                  className={cn(
                    "size-2 rounded-full",
                    device.connected ? "bg-success" : "bg-muted-foreground/50",
                  )}
                />
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {device.projects.length === 0 ? (
                  <span className="text-2xs text-muted-foreground">
                    <T>No linked project</T>
                  </span>
                ) : (
                  device.projects.map((p) => (
                    <span
                      key={p.id}
                      className="rounded border border-border bg-muted/50 px-1.5 py-0.5 text-2xs text-foreground"
                    >
                      {p.title}
                    </span>
                  ))
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (card.kind === "dispatched_task" && card.task) {
    const task = card.task;
    return (
      <div
        key={`${card.kind}-${index}`}
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-success/40 bg-success/10 p-3 text-xs"
      >
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-1.5 font-medium text-foreground">
            <FolderGit2Icon className="size-3.5 text-success" />
            <span>
              {task.environmentLabel} · {task.projectTitle}
            </span>
          </div>
          <div className="truncate text-2xs text-muted-foreground">{task.title}</div>
        </div>
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => props.onOpenThread(task.environmentId, task.threadId)}
        >
          <T>Open thread</T>
        </Button>
      </div>
    );
  }

  if (card.kind === "connector_setup" && card.connectorSetup) {
    return (
      <PivotAssistantSetupWizardCard
        key={`${card.kind}-${index}`}
        setup={card.connectorSetup}
        connectors={props.connectors}
        isBusy={props.isBusy}
        onSaveComposioKey={props.onSaveComposioKey}
        onStartComposioConnect={props.onStartComposioConnect}
        onSyncComposio={props.onSyncComposio}
        onSaveGoogleConfig={props.onSaveGoogleConfig}
        onStartGoogleOAuth={props.onStartGoogleOAuth}
        onConnectGoogleToken={props.onConnectGoogleToken}
        onPrefillDraft={onPrefillDraft}
        onOpenConnectorsTab={props.onOpenConnectorsTab}
      />
    );
  }

  if (card.kind === "browser_snapshot" && card.browserSnapshot) {
    const snap = card.browserSnapshot;
    return (
      <div
        key={`${card.kind}-${index}`}
        data-testid="assistant-browser-snapshot-card"
        className="space-y-2.5 rounded-xl border border-border bg-background/70 p-3 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
            <GlobeIcon className="size-3.5 shrink-0 text-pivot-accent" />
            <span className="truncate">{snap.title}</span>
            {snap.engine ? (
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-3xs font-medium text-muted-foreground">
                {snap.engine === "ego-lite" ? <T>ego lite</T> : <T>Chromium</T>}
              </span>
            ) : null}
          </div>
          {sanitizeExternalUrl(snap.url) ? (
            <a
              href={sanitizeExternalUrl(snap.url)!}
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center gap-1 text-2xs text-pivot-accent hover:underline"
            >
              <T>Open page</T>
              <ExternalLinkIcon className="size-3" />
            </a>
          ) : null}
        </div>
        <div className="truncate text-2xs text-muted-foreground">{snap.url}</div>
        {sanitizeExternalUrl(snap.screenshotUrl) ? (
          <a
            href={sanitizeExternalUrl(snap.screenshotUrl)!}
            target="_blank"
            rel="noreferrer"
            className="block overflow-hidden rounded-lg border border-border/80 bg-card"
          >
            <img
              src={sanitizeExternalUrl(snap.screenshotUrl)!}
              alt={snap.title}
              className="max-h-64 w-full object-contain"
            />
          </a>
        ) : null}
        {snap.textExcerpt ? (
          <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg border border-border/70 bg-card p-2.5 text-2xs leading-relaxed text-muted-foreground">
            {snap.textExcerpt}
          </pre>
        ) : null}
        {snap.elements.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {snap.elements.slice(0, 10).map((el) => (
              <span
                key={`${el.tag}-${el.selector}-${el.text}`}
                className="rounded border border-border bg-card px-2 py-0.5 text-2xs text-foreground"
              >
                {el.tag}: {el.text || el.selector} ({el.selector})
              </span>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  if (card.kind === "computer_snapshot" && card.computerSnapshot) {
    const comp = card.computerSnapshot;
    return (
      <div
        key={`${card.kind}-${index}`}
        data-testid="assistant-computer-snapshot-card"
        className="space-y-2.5 rounded-xl border border-border bg-background/70 p-3 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-medium text-foreground">
            <MonitorIcon className="size-3.5 shrink-0 text-pivot-accent" />
            <span>{card.title}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {comp.activeApp ? <Badge variant="outline">{comp.activeApp}</Badge> : null}
            <Badge variant={comp.accessibilityGranted ? "success" : "outline"}>
              {comp.accessibilityGranted ? <T>Accessibility allowed</T> : <T>Accessibility unavailable</T>}
            </Badge>
            <Badge variant={comp.screenRecordingGranted ? "success" : "outline"}>
              {comp.screenRecordingGranted ? <T>Screen recording allowed</T> : <T>Screen recording unavailable</T>}
            </Badge>
          </div>
        </div>
        {!comp.accessibilityGranted || !comp.screenRecordingGranted ? (
          <div className="rounded-lg border border-warning/40 bg-warning/10 px-2.5 py-1.5 text-2xs text-foreground">
            <T>To interact with controls or capture other apps, allow your terminal or Pivot under Accessibility and Screen Recording in macOS System Settings → Privacy & Security.</T>
          </div>
        ) : null}
        {comp.note ? <p className="text-2xs text-muted-foreground">{comp.note}</p> : null}
        {sanitizeExternalUrl(comp.screenshotUrl) ? (
          <a
            href={sanitizeExternalUrl(comp.screenshotUrl)!}
            target="_blank"
            rel="noreferrer"
            className="block overflow-hidden rounded-lg border border-border/80 bg-card"
          >
            <img
              src={sanitizeExternalUrl(comp.screenshotUrl)!}
              alt={card.title}
              className="max-h-64 w-full object-contain"
            />
          </a>
        ) : null}
        {comp.windows.length > 0 ? (
          <div className="grid gap-1.5 sm:grid-cols-2">
            {comp.windows.slice(0, 12).map((win) => (
              <div
                key={`${win.windowId}-${win.pid}`}
                className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-card px-2.5 py-1.5 text-2xs"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium text-foreground">{win.app}</div>
                  <div className="truncate text-muted-foreground">
                    {win.title || <T>Untitled window</T>}
                  </div>
                </div>
                {win.isFrontmost ? (
                  <Badge variant="outline">
                    <T>Current</T>
                  </Badge>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
        {comp.elements.length > 0 ? (
          <div className="max-h-36 overflow-y-auto rounded-lg border border-border/70 bg-card p-2 text-2xs">
            <div className="mb-1 font-medium text-foreground">
              <T>Desktop controls (<Var>{comp.elements.length}</Var>)</T>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {comp.elements.slice(0, 20).map((el) => (
                <span
                  key={`${el.role}-${el.title}-${el.x}-${el.y}`}
                  className="rounded border border-border bg-muted/50 px-1.5 py-0.5 text-foreground"
                >
                  {el.role.replace(/^AX/, "")}: {el.title} ({Math.round(el.x)},{Math.round(el.y)})
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  return null;
}

function renderActionCard(
  messageId: string,
  action: PivotAssistantActionProposal,
  isBusy: boolean,
  onResolveAction: (messageId: string, actionId: string, decision: "approve" | "reject") => void,
  onOpenThread: (environmentId: string, threadId: string) => void,
) {
  return (
    <div
      key={action.id}
      data-testid="assistant-action-card"
      data-action-status={action.status}
      className="rounded-xl border border-border bg-muted/40 p-3 text-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="flex items-center gap-1.5">
            <ShieldAlertIcon className="size-3.5 text-pivot-accent" />
            <span className="font-semibold text-foreground">{action.title}</span>
            <Badge variant={action.riskLevel === "high" ? "destructive" : "outline"}>
              {action.kind === "device_dispatch_task" ? (
                <T>Send to device</T>
              ) : action.kind === "google_calendar_create_event" ? (
                <T>Google Calendar</T>
              ) : action.kind === "browser_act" ? (
                <T>Browser action</T>
              ) : action.kind === "computer_act" ? (
                <T>Desktop control</T>
              ) : (
                <T>Gmail action</T>
              )}
            </Badge>
          </div>
          <p className="text-muted-foreground">{action.summary}</p>
        </div>

        {action.status === "pending" ? (
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              data-testid="assistant-action-approve"
              disabled={isBusy}
              onClick={() => onResolveAction(messageId, action.id, "approve")}
            >
              <CheckCircle2Icon className="size-3" />
              <T>Confirm action</T>
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              data-testid="assistant-action-reject"
              disabled={isBusy}
              onClick={() => onResolveAction(messageId, action.id, "reject")}
            >
              <XCircleIcon className="size-3" />
              <T>Cancel</T>
            </Button>
          </div>
        ) : (
          <Badge variant={action.status === "executed" ? "outline" : "secondary"}>
            {action.status === "executed" ? (
              <T>Completed</T>
            ) : action.status === "rejected" ? (
              <T>Canceled</T>
            ) : (
              <T>Action failed</T>
            )}
          </Badge>
        )}
      </div>

      {action.resultSummary ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-card px-2.5 py-1.5 text-2xs text-foreground">
          <span>{action.resultSummary}</span>
          <div className="flex items-center gap-2">
            {action.resultEnvironmentId && action.resultThreadId ? (
              <button
                type="button"
                onClick={() => onOpenThread(action.resultEnvironmentId!, action.resultThreadId!)}
                className="cursor-pointer font-medium text-pivot-accent hover:underline"
              >
                <T>Open thread →</T>
              </button>
            ) : null}
            {sanitizeExternalUrl(action.resultUrl) ? (
              <a
                href={sanitizeExternalUrl(action.resultUrl)!}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-medium text-pivot-accent hover:underline"
              >
                <T>Open link</T>
                <ExternalLinkIcon className="size-3" />
              </a>
            ) : null}
          </div>
        </div>
      ) : null}

      {action.error ? (
        <div className="mt-2 rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-2xs text-destructive">
          {action.error}
        </div>
      ) : null}
    </div>
  );
}

export function PivotAssistantChatTab(props: PivotAssistantChatTabProps) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const [prefillRequest, setPrefillRequest] = useState<{
    readonly text: string;
    readonly seq: number;
  } | null>(null);
  const google = props.connectors.find((c) => c.id === "google")?.google;
  const latestMessageId = props.messages.at(-1)?.id ?? "";
  const messageCount = props.messages.length;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls DOM message list to bottom when entering chat or appending messages
  useEffect(() => {
    if (messageCount === 0 && !latestMessageId) return;
    const el = messagesScrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    const frame = requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [latestMessageId, messageCount]);

  const starterPrompts = [
    gt`Open https://example.com, read the page and take a screenshot`,
    gt`List the windows open on this Mac`,
    gt`Check my recent unread Gmail messages`,
    gt`Ask remote device B to check the server project and its endpoints`,
  ];

  const handlePrefillDraft = (text: string) => {
    setPrefillRequest((prev) => ({ text, seq: (prev?.seq ?? 0) + 1 }));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={messagesScrollRef}
        className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both px-6 py-5"
      >
        <div className="mx-auto flex max-w-5xl flex-col gap-4">
          {/* Live device + connector status strip */}
          <div
            data-testid="assistant-context-strip"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-xs"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-muted-foreground">
                <T>Devices</T>
              </span>
              {props.devices.map((device) => (
                <span
                  key={device.environmentId}
                  data-testid="assistant-device-pill"
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/50 px-2.5 py-1 font-medium text-foreground"
                >
                  <span
                    className={cn(
                      "size-1.5 rounded-full",
                      device.connected ? "bg-success" : "bg-muted-foreground/50",
                    )}
                  />
                  <span>{device.label}</span>
                  <span className="text-muted-foreground">({device.projects.length})</span>
                </span>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="assistant-capability-browser"
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium",
                  props.capabilities?.browserReady
                    ? "border-success/40 bg-success/10 text-success"
                    : "border-border bg-muted/60 text-muted-foreground",
                )}
              >
                <GlobeIcon className="size-3" />
                {props.capabilities?.browserReady ? (
                  props.capabilities.browserBackend === "ego-lite" ? (
                    <T>ego lite browser ready</T>
                  ) : props.capabilities.browserBackend === "chromium" ? (
                    <T>Built-in Chromium ready</T>
                  ) : (
                    <T>Browser automation ready</T>
                  )
                ) : (
                  <T>Browser not detected</T>
                )}
              </span>
              <span
                data-testid="assistant-capability-computer"
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium",
                  props.capabilities?.computerUseReady
                    ? "border-success/40 bg-success/10 text-success"
                    : "border-border bg-muted/60 text-muted-foreground",
                )}
              >
                <MonitorIcon className="size-3" />
                {props.capabilities?.computerUseReady ? (
                  <T>Computer Use ready</T>
                ) : (
                  <T>Computer Use unavailable</T>
                )}
              </span>
              <button
                type="button"
                onClick={props.onOpenConnectorsTab}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium transition",
                  google?.connected
                    ? "border-success/40 bg-success/10 text-success"
                    : "border-border bg-muted/60 text-muted-foreground hover:text-foreground",
                )}
              >
                <MailIcon className="size-3" />
                {google?.connected ? (
                  <T>Google connected · <Var>{google.accountEmail ?? "Google"}</Var></T>
                ) : (
                  <T>Connect Google</T>
                )}
              </button>
              {props.messages.length > 0 ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={props.isBusy}
                  onClick={props.onClearMessages}
                >
                  <Trash2Icon className="size-3" />
                  <T>Clear conversation</T>
                </Button>
              ) : null}
            </div>
          </div>

          {/* Chat transcript or welcome starters */}
          <div className="space-y-4">
            {props.messages.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border bg-card/60 p-6">
                <div className="flex items-center gap-2.5">
                  <div className="flex size-9 items-center justify-center rounded-xl bg-pivot-accent/15 text-pivot-accent">
                    <BotIcon className="size-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-foreground">
                      <T>Pivot Assistant</T>
                    </h2>
                    <p className="text-xs text-muted-foreground">
                      <T>Send coding tasks to connected devices and work with Gmail, Calendar and Drive from one conversation.</T>
                    </p>
                  </div>
                </div>

                <div className="mt-4 grid gap-2 sm:grid-cols-2">
                  {starterPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={props.isBusy}
                      onClick={() => props.onSendMessage(prompt)}
                      className="cursor-pointer rounded-xl border border-border bg-background/70 px-3.5 py-2.5 text-left text-xs text-foreground transition hover:border-pivot-accent/60 hover:bg-card"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              props.messages.map((msg) => (
                <div
                  key={msg.id}
                  className={cn(
                    "flex flex-col gap-2 rounded-2xl border p-4 text-sm",
                    msg.role === "user"
                      ? "ml-auto max-w-2xl border-pivot-accent/30 bg-pivot-accent/10 text-foreground"
                      : "border-border bg-card text-foreground",
                  )}
                >
                  <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
                    <span className="font-medium">
                      {msg.role === "user" ? <T>You</T> : (msg.agentLabel ?? <T>Pivot Assistant</T>)}
                    </span>
                    <span>{msg.createdAt.slice(11, 19)}</span>
                  </div>
                  {msg.attachments && msg.attachments.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {msg.attachments.map((att) => {
                        const safeUrl = sanitizeExternalUrl(att.url);
                        return att.kind === "image" && safeUrl ? (
                          <a
                            key={att.id}
                            href={safeUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="block overflow-hidden rounded-xl border border-border bg-card"
                          >
                            <img
                              src={safeUrl}
                              alt={att.name}
                              className="max-h-36 max-w-52 object-contain"
                            />
                          </a>
                        ) : safeUrl ? (
                          <a
                            key={att.id}
                            href={safeUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 text-2xs text-foreground hover:border-pivot-accent/60"
                          >
                            <FileTextIcon className="size-3.5 text-muted-foreground" />
                            <span className="max-w-44 truncate font-medium">{att.name}</span>
                            <span className="text-muted-foreground">
                              {formatAttachmentSize(att.sizeBytes, m, locale)}
                            </span>
                          </a>
                        ) : (
                          <span
                            key={att.id}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 text-2xs text-foreground"
                          >
                            <FileTextIcon className="size-3.5 text-muted-foreground" />
                            <span className="max-w-44 truncate font-medium">{att.name}</span>
                            <span className="text-muted-foreground">
                              {formatAttachmentSize(att.sizeBytes, m, locale)}
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  ) : null}
                  {msg.role === "assistant" ? (
                    <ChatMarkdown
                      text={msg.content}
                      cwd={undefined}
                      environmentId={props.environmentId ?? undefined}
                      isStreaming={false}
                      className="text-xs leading-relaxed"
                    />
                  ) : (
                    <div className="whitespace-pre-wrap text-xs leading-relaxed text-foreground">
                      {msg.content}
                    </div>
                  )}
                  {msg.cards.length > 0 ? (
                    <div className="mt-1 space-y-2">
                      {msg.cards.map((card, idx) =>
                        renderCardBlock(card, idx, props, handlePrefillDraft),
                      )}
                    </div>
                  ) : null}
                  {msg.actions.length > 0 ? (
                    <div className="mt-1 space-y-2">
                      {msg.actions.map((action) =>
                        renderActionCard(
                          msg.id,
                          action,
                          props.isBusy,
                          props.onResolveAction,
                          props.onOpenThread,
                        ),
                      )}
                    </div>
                  ) : null}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Full-featured T3Code Composer */}
      <div className="shrink-0 px-4 pt-2 pb-3 sm:px-6">
// @kit smart-router
        <InlineRouterFeedbackBar
          environmentId={props.environmentId}
          threadId="pivot-assistant"
          isWorking={props.isBusy}
          refreshKey={props.messages.length}
        />
// @kit *
        <PivotAssistantComposer
          environmentId={props.environmentId}
          devices={props.devices}
          connectors={props.connectors}
          isBusy={props.isBusy}
          prefillRequest={prefillRequest}
          onSendMessage={props.onSendMessage}
          onClearMessages={props.onClearMessages}
          onOpenConnectorsTab={props.onOpenConnectorsTab}
          {...(props.onOpenProviderSetup ? { onOpenProviderSetup: props.onOpenProviderSetup } : {})}
        />
      </div>
    </div>
  );
}
