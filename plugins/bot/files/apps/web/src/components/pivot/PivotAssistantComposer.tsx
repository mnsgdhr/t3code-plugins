import {
  EnvironmentId,
  type ModelSelection,
  type PivotAssistantAttachmentInput,
  type PivotAssistantDeviceSummary,
  type PivotConnectorCatalogItem,
  ProviderDriverKind,
  type ProviderInstanceId,
  type RuntimeMode,
  type ServerProvider,
  type ServerProviderSkill,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { createModelSelection, normalizeModelSlug } from "@t3tools/shared/model";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { T, useGT, useMessages } from "gt-react";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import {
  ArrowUpIcon,
  BotIcon,
  FileTextIcon,
  GlobeIcon,
  LaptopIcon,
  MailIcon,
  MonitorIcon,
  PlugZapIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import {
  type ClipboardEvent,
  type DragEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import {
  deriveEffectiveComposerModelState,
  DraftId,
  getLastUsedModelSelection,
  useComposerDraftModelState,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { collapseExpandedComposerCursor, expandCollapsedComposerCursor } from "~/composer-logic";
import { useClientSettings, useEnvironmentSettings } from "~/hooks/useSettings";
import { useStableCallback } from "~/hooks/useStableCallback";
import { shortcutLabelForCommand } from "~/keybindings";
import { cn, isMacPlatform, randomUUID } from "~/lib/utils";
import { type AppModelOption, getAppModelOptionsForInstance } from "~/modelSelection";
import {
  getDefaultProviderInstanceModel,
  NO_PROVIDER_MODEL_SELECTION,
  providerInstanceEntriesFor,
} from "~/providerInstances";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { useEnvironmentProviders } from "~/state/environments";
import { useEnvironmentSpeechInput } from "~/speech/useEnvironmentSpeechInput";
import type { ComposerDraftContextRecords } from "../composerContextPresentation";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "../ComposerPromptEditorTiptap";
import { ComposerAttachButton } from "../chat/ComposerAttachmentStrip";
import { ComposerFooterModeControls, ComposerModelPicker } from "../chat/ComposerFooterControls";
import {
  ComposerEffortColumn,
  ComposerPickerFooter,
  describeComposerEffort,
} from "../chat/ComposerModelEffort";
import { ComposerSpeechButton, ComposerSpeechRecordingPill } from "../chat/ComposerSpeechButton";
import { composerMainSurfaceClassName, ComposerSurface } from "../chat/ComposerSurface";
import { readPromptUltrathink } from "../chat/TraitsPicker";
import { VoiceInputSetup } from "../chat/VoiceInputSetup";
import { resolveComposerTraitsInput } from "../chat/composerProviderState";
import { resolveCompatibleRuntimeMode, resolveRuntimeModeOptions } from "../chat/runtimeModeConfig";
import { ComposerWhiteboardDialog } from "../chat/ComposerWhiteboardDialog";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
// @kit memory
import { useMergedPivotProviderSkills } from "./usePivotCentralSkills";
// @kit *

const BOT_DRAFT_ID = DraftId.make("pivot-assistant-bot");
const STORAGE_MODEL_KEY = "pivot.assistant.modelSelection.v1";
const STORAGE_MODE_KEY = "pivot.assistant.runtimeMode.v1";
const MAX_ASSISTANT_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const EMPTY_CONTEXT_RECORDS: ComposerDraftContextRecords = new Map();
const EMPTY_PROVIDERS: ReadonlyArray<ServerProvider> = [];
const EMPTY_SKILLS: ReadonlyArray<ServerProviderSkill> = [];
const MAX_LOCAL_ATTACHMENTS = 6;

export interface PendingAssistantAttachment {
  readonly id: string;
  readonly file: File;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly kind: "image" | "file";
  readonly previewUrl: string | null;
}

export interface AssistantSendPayload {
  readonly text: string;
  readonly attachments?: readonly PivotAssistantAttachmentInput[];
  readonly modelSelection?: ModelSelection;
  readonly runtimeMode?: RuntimeMode;
}

interface CommandMenuEntry {
  readonly id: string;
  readonly kind: "slash" | "mention" | "skill";
  readonly label: string;
  readonly description: string;
  readonly insertText: string;
  readonly immediateAction?: "clear" | "connectors";
  readonly icon: ReactNode;
}

interface ActiveTrigger {
  readonly kind: "slash" | "mention" | "skill";
  readonly query: string;
  readonly start: number;
  readonly end: number;
}

function detectActiveTrigger(text: string, cursor: number): ActiveTrigger | null {
  const safeCursor = Math.max(0, Math.min(cursor, text.length));
  const before = text.slice(0, safeCursor);
  const slashMatch = /(?:^|\s)\/([a-zA-Z0-9_-]*)$/.exec(before);
  if (slashMatch) {
    const query = slashMatch[1] ?? "";
    const start = safeCursor - query.length - 1;
    return { kind: "slash", query: query.toLowerCase(), start, end: safeCursor };
  }
  const mentionMatch = /(?:^|\s)@([^\s@]*)$/.exec(before);
  if (mentionMatch) {
    const query = mentionMatch[1] ?? "";
    const start = safeCursor - query.length - 1;
    return { kind: "mention", query: query.toLowerCase(), start, end: safeCursor };
  }
  const skillMatch = /(?:^|\s)\$([a-zA-Z0-9_.:-]*)$/.exec(before);
  if (skillMatch) {
    const query = skillMatch[1] ?? "";
    const start = safeCursor - query.length - 1;
    return { kind: "skill", query: query.toLowerCase(), start, end: safeCursor };
  }
  return null;
}

function readStoredModelSelection(): ModelSelection | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_MODEL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ModelSelection>;
    if (typeof parsed.instanceId === "string" && typeof parsed.model === "string") {
      return {
        instanceId: parsed.instanceId as ProviderInstanceId,
        model: parsed.model,
        ...(Array.isArray(parsed.options) ? { options: parsed.options } : {}),
      };
    }
  } catch {
    // ignore invalid localStorage payload
  }
  return null;
}

function readStoredRuntimeMode(): RuntimeMode | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_MODE_KEY);
    if (
      raw === "approval-required" ||
      raw === "auto-accept-edits" ||
      raw === "auto" ||
      raw === "full-access"
    ) {
      return raw;
    }
  } catch {
    // ignore invalid localStorage payload
  }
  return null;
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

export function PivotAssistantComposer(props: {
  readonly environmentId: EnvironmentId | null;
  readonly devices: readonly PivotAssistantDeviceSummary[];
  readonly connectors: readonly PivotConnectorCatalogItem[];
  readonly isBusy: boolean;
  readonly prefillRequest?: { readonly text: string; readonly seq: number } | null;
  readonly onSendMessage: (payload: AssistantSendPayload) => void;
  readonly onClearMessages: () => void;
  readonly onOpenConnectorsTab: () => void;
  readonly onOpenProviderSetup?: (instanceId: ProviderInstanceId) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const clientSettings = useClientSettings();
  const environmentId = props.environmentId;
  const effectiveEnvironmentId = environmentId ?? EnvironmentId.make("primary");
  const envSettings = useEnvironmentSettings(effectiveEnvironmentId);
  const providersByEnvironment = useEnvironmentProviders();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom) ?? DEFAULT_RESOLVED_KEYBINDINGS;

  const [prompt, setPrompt] = useState("");
  const [cursor, setCursor] = useState(0);
  const [attachments, setAttachments] = useState<PendingAssistantAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [previewAttachmentId, setPreviewAttachmentId] = useState<string | null>(null);
  const [isWhiteboardOpen, setIsWhiteboardOpen] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isModelPickerOpen, setIsModelPickerOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [dismissedTriggerKey, setDismissedTriggerKey] = useState<string | null>(null);
  const [lastPrefillSeq, setLastPrefillSeq] = useState<number | null>(null);

  const [persistedModelSelection, setPersistedModelSelection] = useState<ModelSelection | null>(
    () => readStoredModelSelection(),
  );
  const [storedRuntimeMode, setStoredRuntimeMode] = useState<RuntimeMode>(
    () => readStoredRuntimeMode() ?? "approval-required",
  );

  const editorRef = useRef<ComposerPromptEditorHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const suggestionListId = useId();

  // Clean up object URLs on unmount only
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- revokes browser blob object URLs on unmount
  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  // Apply external prefill requests (e.g. clicking connector example prompt)
  if (props.prefillRequest && lastPrefillSeq !== props.prefillRequest.seq) {
    setLastPrefillSeq(props.prefillRequest.seq);
    const nextText = props.prefillRequest.text;
    setPrompt(nextText);
    setCursor(nextText.length);
  }

  // Provider / Model resolution matching ChatComposer
  const providerStatuses =
    (environmentId ? providersByEnvironment.get(environmentId) : undefined) ?? EMPTY_PROVIDERS;
  const providerInstanceEntries = providerInstanceEntriesFor(providerStatuses, envSettings, null);
  const draftModelState = useComposerDraftModelState(BOT_DRAFT_ID);
  const lastUsedModelSelection = useComposerDraftStore(getLastUsedModelSelection);
  const preferredModelSelection = lastUsedModelSelection ?? persistedModelSelection;

  const preferredInstanceId =
    preferredModelSelection &&
    providerInstanceEntries.some(
      (entry) =>
        entry.instanceId === preferredModelSelection.instanceId &&
        entry.enabled &&
        entry.isAvailable,
    )
      ? preferredModelSelection.instanceId
      : null;

  const activeEntry =
    providerInstanceEntries.find(
      (entry) =>
        entry.instanceId === draftModelState?.activeProvider && entry.enabled && entry.isAvailable,
    ) ??
    (preferredInstanceId
      ? providerInstanceEntries.find((entry) => entry.instanceId === preferredInstanceId)
      : undefined) ??
    providerInstanceEntries.find(
      (entry) => entry.driverKind === "smartRouter" && entry.enabled && entry.isAvailable,
    ) ??
    providerInstanceEntries.find((entry) => entry.enabled && entry.isAvailable) ??
    providerInstanceEntries.find((entry) => entry.snapshot.enabled && entry.snapshot.installed) ??
    providerInstanceEntries[0] ??
    null;

  const selectedInstanceId: ProviderInstanceId =
    activeEntry?.instanceId ?? NO_PROVIDER_MODEL_SELECTION.instanceId;
  const selectedProvider: ProviderDriverKind =
    activeEntry?.driverKind ?? ProviderDriverKind.make("codex");
  const selectedProviderModels = activeEntry?.models ?? [];

  const fallbackSmartRouterSelection: ModelSelection | null =
    activeEntry?.driverKind === "smartRouter"
      ? {
          instanceId: activeEntry.instanceId,
          model:
            getDefaultProviderInstanceModel(providerStatuses, activeEntry.instanceId) ??
            "smart-auto",
        }
      : null;
  const effectiveThreadModelSelection =
    preferredModelSelection && activeEntry?.instanceId === preferredModelSelection.instanceId
      ? preferredModelSelection
      : fallbackSmartRouterSelection;

  const modelState = deriveEffectiveComposerModelState({
    draft: draftModelState,
    threadStarted: false,
    providers: providerStatuses,
    selectedProvider,
    selectedInstanceId,
    requestedInstanceId: selectedInstanceId,
    threadModelSelection: effectiveThreadModelSelection,
    projectModelSelection: null,
    settings: envSettings,
  });
  const rawSelectedModel = modelState.selectedModel;

  const modelOptionsByInstance = new Map<ProviderInstanceId, ReadonlyArray<AppModelOption>>();
  for (const entry of providerInstanceEntries) {
    modelOptionsByInstance.set(
      entry.instanceId,
      getAppModelOptionsForInstance(
        envSettings,
        entry,
        entry.instanceId === selectedInstanceId ? rawSelectedModel : null,
      ),
    );
  }

  const currentModelOptions = modelOptionsByInstance.get(selectedInstanceId) ?? [];
  const selectedModelForPicker = currentModelOptions.some((o) => o.slug === rawSelectedModel)
    ? rawSelectedModel
    : (normalizeModelSlug(rawSelectedModel, selectedProvider) ?? rawSelectedModel);

  const selectedModelOptionsForDispatch = modelState.modelOptions?.[selectedInstanceId];
  const selectedModelSelection: ModelSelection = createModelSelection(
    selectedInstanceId,
    selectedModelForPicker,
    selectedModelOptionsForDispatch,
  );

  const traitsInput = resolveComposerTraitsInput({
    provider: selectedProvider,
    instanceId: selectedInstanceId,
    draftId: BOT_DRAFT_ID,
    model: selectedModelForPicker,
    models: selectedProviderModels,
    modelOptions: selectedModelOptionsForDispatch,
    reportedModelSelection: null,
    promptUltrathink: readPromptUltrathink(prompt),
    onPromptEdit: (edit) => {
      const next = edit(prompt);
      setPrompt(next);
      setCursor(next.length);
    },
  });

  const { modes: compatibleModes, mode: compatibleRuntimeMode } = resolveCompatibleRuntimeMode(
    storedRuntimeMode,
    activeEntry?.snapshot.supportedRuntimeModes,
  );
  const compatibleRuntimeModeOptions = resolveRuntimeModeOptions(
    compatibleModes,
    undefined,
    messages,
  );

  const effort = describeComposerEffort(traitsInput, clientSettings.effortDisplay, "sm", messages);

  const handleProviderModelSelect = useStableCallback(
    (instanceId: ProviderInstanceId, model: string, options?: { focusComposer?: boolean }) => {
      const store = useComposerDraftStore.getState();
      const rememberedOptions = store.stickyOptionsByModelByProvider[instanceId]?.[model];
      const nextSelection = createModelSelection(
        instanceId,
        model,
        rememberedOptions && rememberedOptions.length > 0 ? [...rememberedOptions] : undefined,
      );
      store.setModelSelection(BOT_DRAFT_ID, nextSelection, {
        explicit: true,
        replaceOptions: true,
      });
      store.setStickyModelSelection(nextSelection);
      setPersistedModelSelection(nextSelection);
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(STORAGE_MODEL_KEY, JSON.stringify(nextSelection));
        } catch {
          // ignore storage quota failures
        }
      }
      if (options?.focusComposer !== false) {
        window.requestAnimationFrame(() => editorRef.current?.focus());
      }
    },
  );

  const handleRuntimeModeChange = useStableCallback((mode: RuntimeMode) => {
    setStoredRuntimeMode(mode);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(STORAGE_MODE_KEY, mode);
      } catch {
        // ignore storage quota failures
      }
    }
  });

// @kit memory
  // Central skills for `$` / `/` skill menu & chips
  const mergedSkills = useMergedPivotProviderSkills({
    environmentId,
    projectId: null,
    projectCwd: null,
    providerSkills: EMPTY_SKILLS,
  });
// @kit *

// @kit !memory
  const mergedSkills = EMPTY_SKILLS;
// @kit *
  // Attachment helpers (picker, drag/drop, paste, whiteboard)
  const addFiles = useStableCallback(async (files: File[]): Promise<boolean> => {
    if (files.length === 0) return false;
    const oversized = files.filter((file) => file.size > MAX_ASSISTANT_ATTACHMENT_BYTES);
    const validFiles = files.filter((file) => file.size <= MAX_ASSISTANT_ATTACHMENT_BYTES);
    if (oversized.length > 0) {
      setAttachmentError(
        gt`Skipped ${{ name: oversized[0]?.name || "attachment" }} because it exceeds 8 MB.`,
      );
    } else {
      setAttachmentError(null);
    }
    if (validFiles.length === 0) return false;
    setAttachments((prev) => {
      const remainingSlots = Math.max(0, MAX_LOCAL_ATTACHMENTS - prev.length);
      if (remainingSlots === 0) return prev;
      const additions: PendingAssistantAttachment[] = validFiles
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

  // Real voice dictation integrated with composer draft
  const speechInput = useEnvironmentSpeechInput({
    environmentId: effectiveEnvironmentId,
    ownerKey: "pivot-assistant-bot",
    disabled: props.isBusy || environmentId === null,
    label: gt`Pivot Assistant`,
    presented: true,
    readDraft: () => {
      const snap = editorRef.current?.readSnapshot();
      const text = snap?.value ?? prompt;
      const sel = editorRef.current?.readSelectionRange() ?? {
        start: text.length,
        end: text.length,
      };
      return { text, selection: sel };
    },
    commitDraft: (text, selection) => {
      setPrompt(text);
      const collapsed = collapseExpandedComposerCursor(text, selection.start, false);
      setCursor(collapsed);
      window.requestAnimationFrame(() => editorRef.current?.focusAt(collapsed));
    },
  });

  const dictationShortcutLabel = shortcutLabelForCommand(keybindings, "composer.dictation", {
    context: { composerFocus: true },
  });

  // Trigger menu (`/` commands, `@` devices/connectors, `$` skills)
  const expandedCursor = expandCollapsedComposerCursor(prompt, cursor, false);
  const detectedTrigger = detectActiveTrigger(prompt, expandedCursor);
  const triggerKey = detectedTrigger
    ? `${detectedTrigger.kind}:${detectedTrigger.start}:${detectedTrigger.query}`
    : null;
  const activeTrigger =
    detectedTrigger && triggerKey !== dismissedTriggerKey ? detectedTrigger : null;

  const commandEntries: CommandMenuEntry[] = (() => {
    if (!activeTrigger) return [];
    const q = activeTrigger.query;
    if (activeTrigger.kind === "slash") {
      const builtinSlash: CommandMenuEntry[] = [
        {
          id: "slash-browser",
          kind: "slash",
          label: "/browser",
          description: gt`Read a page and capture a screenshot`,
          insertText: gt`Open http://localhost:5733/, read the page and take a screenshot`,
          icon: <GlobeIcon className="size-3.5" />,
        },
        {
          id: "slash-computer",
          kind: "slash",
          label: "/computer",
          description: gt`Open or control a Mac app like Calculator or Finder`,
          insertText: gt`Open Calculator on my Mac`,
          icon: <MonitorIcon className="size-3.5" />,
        },
        {
          id: "slash-windows",
          kind: "slash",
          label: "/windows",
          description: gt`List the open windows on this Mac`,
          insertText: gt`List the windows open on this Mac`,
          icon: <MonitorIcon className="size-3.5" />,
        },
        {
          id: "slash-gmail",
          kind: "slash",
          label: "/gmail",
          description: gt`Find or summarize unread Gmail messages`,
          insertText: gt`Summarize my unread Gmail messages from today`,
          icon: <MailIcon className="size-3.5" />,
        },
        {
          id: "slash-calendar",
          kind: "slash",
          label: "/calendar",
          description: gt`Check the next seven days in Google Calendar`,
          insertText: gt`List my Google Calendar events for the next seven days`,
          icon: <MailIcon className="size-3.5" />,
        },
        {
          id: "slash-devices",
          kind: "slash",
          label: "/devices",
          description: gt`Find devices and projects to send tasks to`,
          insertText: gt`Show my connected devices and projects`,
          icon: <LaptopIcon className="size-3.5" />,
        },
        {
          id: "slash-connectors",
          kind: "slash",
          label: "/connectors",
          description: gt`Manage Google, Notion and Stripe connections`,
          insertText: "",
          immediateAction: "connectors",
          icon: <PlugZapIcon className="size-3.5" />,
        },
        {
          id: "slash-clear",
          kind: "slash",
          label: "/clear",
          description: gt`Clear this conversation`,
          insertText: "",
          immediateAction: "clear",
          icon: <Trash2Icon className="size-3.5" />,
        },
      ];
      return builtinSlash.filter(
        (item) =>
          item.label.toLowerCase().includes(q) || item.description.toLowerCase().includes(q),
      );
    }

    if (activeTrigger.kind === "mention") {
      const entries: CommandMenuEntry[] = [];
      for (const dev of props.devices) {
        entries.push({
          id: `mention-dev-${dev.environmentId}`,
          kind: "mention",
          label: `@${dev.label}`,
          description: dev.connected
            ? gt`Online · Projects ${{ count: dev.projects.length }}`
            : gt`Offline`,
          insertText: `@${dev.label} `,
          icon: <LaptopIcon className="size-3.5" />,
        });
        for (const proj of dev.projects) {
          entries.push({
            id: `mention-proj-${dev.environmentId}-${proj.id}`,
            kind: "mention",
            label: `@${dev.label}/${proj.title}`,
            description: proj.workspaceRoot,
            insertText: gt`Ask ${{ device: dev.label }} to work on ${{ project: proj.title }} and`,
            icon: <BotIcon className="size-3.5" />,
          });
        }
      }
      for (const conn of props.connectors) {
        entries.push({
          id: `mention-conn-${conn.id}`,
          kind: "mention",
          label: `@${conn.name}`,
          description: conn.status === "connected" ? gt`Connected` : gt`Disconnected`,
          insertText: `${conn.name} `,
          icon: <PlugZapIcon className="size-3.5" />,
        });
      }
      return entries
        .filter(
          (item) =>
            item.label.toLowerCase().includes(q) || item.description.toLowerCase().includes(q),
        )
        .slice(0, 10);
    }

    // skill trigger (`$`)
    return mergedSkills
      .filter(
        (skill) =>
          skill.name.toLowerCase().includes(q) ||
          (skill.description ?? "").toLowerCase().includes(q),
      )
      .slice(0, 10)
      .map((skill) => ({
        id: `skill-${skill.name}`,
        kind: "skill" as const,
        label: `$${skill.name}`,
        description: skill.description || skill.path,
        insertText: `$${skill.name} `,
        icon: <FileTextIcon className="size-3.5" />,
      }));
  })();

  const suggestionVisible = activeTrigger !== null && commandEntries.length > 0;
  const clampedHighlight =
    commandEntries.length > 0 ? Math.min(highlightedIndex, commandEntries.length - 1) : 0;

  const applyCommandEntry = useStableCallback((entry: CommandMenuEntry) => {
    if (!activeTrigger) return;
    if (entry.immediateAction === "clear") {
      setPrompt("");
      setCursor(0);
      props.onClearMessages();
      return;
    }
    if (entry.immediateAction === "connectors") {
      const next = prompt.slice(0, activeTrigger.start) + prompt.slice(activeTrigger.end);
      setPrompt(next);
      setCursor(activeTrigger.start);
      props.onOpenConnectorsTab();
      return;
    }
    const before = prompt.slice(0, activeTrigger.start);
    const after = prompt.slice(activeTrigger.end);
    const next = `${before}${entry.insertText}${after}`;
    const nextCursor = before.length + entry.insertText.length;
    setPrompt(next);
    setCursor(collapseExpandedComposerCursor(next, nextCursor, false));
    setHighlightedIndex(0);
    window.requestAnimationFrame(() => editorRef.current?.focusAt(nextCursor));
  });

  const dispatchSend = useStableCallback(async (overrideText?: string) => {
    if (props.isBusy) return;
    const currentPrompt = overrideText ?? editorRef.current?.readSnapshot().value ?? prompt;
    const currentAttachments = attachments;
    if (!currentPrompt.trim() && currentAttachments.length === 0) return;

    const encodedAttachments: PivotAssistantAttachmentInput[] = [];
    for (const att of currentAttachments) {
      const dataBase64 = await fileToBase64(att.file);
      encodedAttachments.push({
        name: att.name,
        mimeType: att.mimeType,
        dataBase64,
        sizeBytes: att.sizeBytes,
      });
    }

    const sendSelection = activeEntry ? selectedModelSelection : undefined;
    if (
      sendSelection &&
      sendSelection.instanceId !== NO_PROVIDER_MODEL_SELECTION.instanceId &&
      sendSelection.model.trim().length > 0
    ) {
      useComposerDraftStore.getState().setStickyModelSelection(sendSelection);
      setPersistedModelSelection(sendSelection);
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(STORAGE_MODEL_KEY, JSON.stringify(sendSelection));
        } catch {
          // ignore storage quota failures
        }
      }
    }
    props.onSendMessage({
      text: currentPrompt,
      ...(encodedAttachments.length > 0 ? { attachments: encodedAttachments } : {}),
      ...(sendSelection ? { modelSelection: sendSelection } : {}),
      runtimeMode: compatibleRuntimeMode,
    });

    for (const item of currentAttachments) {
      if (item.previewUrl) {
        URL.revokeObjectURL(item.previewUrl);
        objectUrlsRef.current.delete(item.previewUrl);
      }
    }
    setAttachments([]);
    setPreviewAttachmentId(null);
    setPrompt("");
    setCursor(0);
    setDismissedTriggerKey(null);
  });

  const handleSend = useStableCallback(async () => {
    if (props.isBusy) return;
    if (speechInput.blocksSubmission) {
      speechInput.submitAfterDictation((finalText) => {
        void dispatchSend(finalText);
      });
      return;
    }
    await dispatchSend();
  });

  const onCommandKeyDown = useStableCallback((key: string, event: KeyboardEvent): boolean => {
    if (suggestionVisible) {
      if (key === "ArrowDown") {
        event.preventDefault();
        setHighlightedIndex((prev) => (prev + 1) % commandEntries.length);
        return true;
      }
      if (key === "ArrowUp") {
        event.preventDefault();
        setHighlightedIndex((prev) => (prev - 1 + commandEntries.length) % commandEntries.length);
        return true;
      }
      if (key === "Escape") {
        event.preventDefault();
        if (triggerKey) setDismissedTriggerKey(triggerKey);
        return true;
      }
      if (key === "Enter" || key === "Tab") {
        event.preventDefault();
        const chosen = commandEntries[clampedHighlight];
        if (chosen) applyCommandEntry(chosen);
        return true;
      }
    }

    if (key === "Enter") {
      const requiresMod =
        clientSettings.sendShortcut === "mod-enter" ||
        (clientSettings.sendShortcut === "mod-enter-multiline" && /[\r\n]/.test(prompt));
      const hasMod = isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey;
      if (requiresMod ? hasMod : !event.shiftKey) {
        event.preventDefault();
        void handleSend();
        return true;
      }
    }
    return false;
  });

  const handlePaste = useStableCallback((event: ClipboardEvent<HTMLElement>) => {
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

  const previewAttachment = attachments.find((att) => att.id === previewAttachmentId) ?? null;
  const hasSendableContent =
    prompt.trim().length > 0 || attachments.length > 0 || speechInput.blocksSubmission;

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
      className="mx-auto w-full min-w-0 max-w-(--chat-content-max-width)"
      data-chat-composer-form="true"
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
            void addFiles(files).then(() => editorRef.current?.focus());
          }
        }}
      />
      <ComposerWhiteboardDialog
        open={isWhiteboardOpen}
        onOpenChange={setIsWhiteboardOpen}
        onInsertSketch={(file) => {
          void addFiles([file]).then(() => editorRef.current?.focus());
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

      <div className="relative">
        {suggestionVisible ? (
          <div
            id={suggestionListId}
            role="listbox"
            data-testid="assistant-composer-command-menu"
            className="absolute bottom-full left-0 z-30 mb-2 w-full max-w-lg overflow-hidden rounded-xl border border-border bg-popover p-1 shadow-lg"
          >
            <div className="px-2.5 py-1 text-2xs font-medium text-muted-foreground">
              {activeTrigger?.kind === "slash" ? (
                <T>Slash commands</T>
              ) : activeTrigger?.kind === "mention" ? (
                <T>Mention a device, project or connector</T>
              ) : (
                <T>Use an installed skill</T>
              )}
            </div>
            <div className="max-h-60 overflow-y-auto">
              {commandEntries.map((entry, idx) => (
                <button
                  key={entry.id}
                  type="button"
                  role="option"
                  aria-selected={idx === clampedHighlight}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyCommandEntry(entry);
                  }}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs transition",
                    idx === clampedHighlight
                      ? "bg-accent text-accent-foreground"
                      : "text-foreground hover:bg-accent/60",
                  )}
                >
                  <span className="shrink-0 text-muted-foreground">{entry.icon}</span>
                  <span className="font-medium">{entry.label}</span>
                  <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
                    {entry.description}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <ComposerSurface.Shell>
          <ComposerSurface.Host>
            <div
              data-chat-composer-main-surface="true"
              className={composerMainSurfaceClassName(
                isDragOver ? "ring-2 ring-pivot-accent/60" : undefined,
              )}
            >
              <div
                data-chat-composer-surface="true"
                className="flex flex-col rounded-2xl transition-colors"
              >
                {attachmentError ? (
                  <div className="mx-3 mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-2xs text-destructive sm:mx-4">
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
                    data-testid="assistant-composer-attachments"
                    className="flex flex-wrap gap-2 px-3 pt-3 sm:px-4"
                  >
                    {attachments.map((att) =>
                      att.kind === "image" && att.previewUrl ? (
                        <div
                          key={att.id}
                          className="group/att relative size-16 overflow-hidden rounded-xl border border-border bg-muted/40"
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
                          className="flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2.5 py-1 text-xs text-foreground"
                        >
                          <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" />
                          <span className="max-w-44 truncate">{att.name}</span>
                          <span className="text-2xs text-muted-foreground">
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

                <div className="px-3 pt-2.5 pb-1.5 sm:px-4 sm:pt-3">
                  <ComposerPromptEditorTiptap
                    draftKey="pivot-assistant-bot"
                    ariaLabel={gt`Message Pivot Assistant`}
                    suggestionListId={suggestionListId}
                    editorRef={editorRef}
                    richTextEnabled={clientSettings.composerRichTextEnabled}
                    literalText={false}
                    value={prompt}
                    cursor={cursor}
                    contextRecords={EMPTY_CONTEXT_RECORDS}
                    skills={mergedSkills}
                    onChange={(nextValue, nextCursor) => {
                      setPrompt(nextValue);
                      setCursor(nextCursor);
                      setHighlightedIndex(0);
                    }}
                    onCommandKeyDown={onCommandKeyDown}
                    onPaste={handlePaste}
                    placeholder={gt`Ask about unread mail, open a page, type / for commands or @ to mention a device or connector…`}
                    disabled={props.isBusy || speechInput.freezesEditor}
                  />
                </div>

                {speechInput.preview ? (
                  <div
                    aria-label={gt`Live transcription`}
                    className="mx-3 mb-2.5 flex max-h-28 flex-col-reverse overflow-y-auto rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-sm leading-relaxed break-words whitespace-pre-wrap sm:mx-4"
                  >
                    <div>
                      <span>{speechInput.preview.committed}</span>
                      <span className="text-muted-foreground">{speechInput.preview.tentative}</span>
                    </div>
                  </div>
                ) : null}

                <div
                  data-chat-composer-footer="true"
                  className="flex min-w-0 flex-nowrap items-center justify-between gap-2 px-2 pb-2"
                >
                  <div className="flex items-center gap-1">
                    <ComposerAttachButton
                      onOpenPicker={() => fileInputRef.current?.click()}
                      onOpenWhiteboard={() => setIsWhiteboardOpen(true)}
                    />
                    <ComposerFooterModeControls
                      runtimeMode={compatibleRuntimeMode}
                      runtimeModeOptions={compatibleRuntimeModeOptions}
                      size="sm"
                      accessDisplay="label"
                      emphasized={compatibleRuntimeMode !== "approval-required"}
                      onRuntimeModeChange={handleRuntimeModeChange}
                    />
                  </div>

                  <div className="flex min-w-0 flex-1 flex-nowrap items-center justify-end gap-1.5">
                    {activeEntry ? (
                      <ComposerModelPicker
                        environmentId={environmentId}
                        workspaceCwd={null}
                        compact={false}
                        isComposerOwned
                        popupAlign="end"
                        disabled={props.isBusy}
                        multipleModelsEnabled={false}
                        multipleModelSelections={null}
                        onMultipleModelSelectionsChange={() => undefined}
                        selectedModelSelection={selectedModelSelection}
                        onProviderModelSelect={handleProviderModelSelect}
                        activeInstanceId={selectedInstanceId}
                        model={selectedModelForPicker}
                        lockedProvider={null}
                        lockedContinuationGroupKey={null}
                        instanceEntries={providerInstanceEntries}
                        keybindings={keybindings}
                        modelOptionsByInstance={modelOptionsByInstance}
                        size="sm"
                        triggerClassName="group/model-trigger min-w-13 data-popup-open:bg-accent data-popup-open:text-foreground"
                        triggerSuffix={effort.suffix}
                        triggerDetail={effort.detail}
                        effortColumn={<ComposerEffortColumn traits={traitsInput} />}
                        footer={
                          <ComposerPickerFooter
                            traits={traitsInput}
                            runtimeMode={compatibleRuntimeMode}
                            runtimeModeOptions={compatibleRuntimeModeOptions}
                            onRuntimeModeChange={handleRuntimeModeChange}
                          />
                        }
                        open={isModelPickerOpen}
                        instanceIndicatorBackground="var(--contrast-input)"
                        onOpenChange={setIsModelPickerOpen}
                        {...(props.onOpenProviderSetup
                          ? { onOpenProviderSetup: props.onOpenProviderSetup }
                          : {})}
                      />
                    ) : null}

                    {speechInput.available ? (
                      <>
                        <ComposerSpeechRecordingPill
                          state={speechInput.state}
                          progress={null}
                          finishShortcutLabel={dictationShortcutLabel}
                          cancelShortcutLabel="Esc"
                          level={speechInput.level}
                          recordingStartedAt={speechInput.recordingStartedAt}
                          disabled={props.isBusy}
                          onStart={() => void speechInput.start()}
                          onStop={() => void speechInput.stop()}
                          onCancel={() => speechInput.cancel()}
                          onSkipPostProcessing={() => speechInput.skipPostProcessing()}
                        />
                        <ComposerSpeechButton
                          state={speechInput.state}
                          shortcutLabel={dictationShortcutLabel}
                          disabled={props.isBusy}
                          onStart={() => void speechInput.start()}
                        />
                      </>
                    ) : null}

                    <VoiceInputSetup
                      environmentId={speechInput.transcriptionEnvironmentId}
                      open={speechInput.setup.open}
                      step={speechInput.setup.step}
                      status={speechInput.status}
                      model={speechInput.setup.model}
                      language={speechInput.setup.language}
                      downloading={speechInput.setup.downloading}
                      error={speechInput.setup.error}
                      onOpenChange={speechInput.setup.setOpen}
                      onRetryCatalog={speechInput.setup.retryCatalog}
                      onDownload={() => void speechInput.setup.download()}
                      onCancelDownload={() => void speechInput.setup.cancelDownload()}
                      onStartRecording={() => void speechInput.setup.startRecording()}
                    />

                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            type="submit"
                            size="icon-sm-pill"
                            data-testid="assistant-chat-send"
                            aria-label={props.isBusy ? gt`Processing` : gt`Send request`}
                            disabled={props.isBusy || !hasSendableContent}
                          />
                        }
                      >
                        {props.isBusy ? (
                          <Spinner aria-hidden className="size-4" />
                        ) : (
                          <ArrowUpIcon className="size-4" />
                        )}
                      </TooltipTrigger>
                      <TooltipPopup side="top">
                        {props.isBusy ? <T>Working…</T> : <T>Send request (Enter)</T>}
                      </TooltipPopup>
                    </Tooltip>
                  </div>
                </div>
              </div>
            </div>
          </ComposerSurface.Host>
        </ComposerSurface.Shell>
      </div>
    </form>
  );
}
