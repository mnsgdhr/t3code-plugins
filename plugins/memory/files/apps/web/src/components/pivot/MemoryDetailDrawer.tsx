import type {
  PivotMemoryCategory,
  PivotMemoryItem,
  PivotMemorySaveInput,
  PivotMemorySourceAgent,
  PivotMemoryStatus,
  PivotMemoryTier,
} from "@t3tools/contracts";
import { T, useGT, Var, msg, useMessages } from "gt-react";
import {
  CalendarIcon,
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  FileTextIcon,
  FolderGit2Icon,
  GlobeIcon,
  PencilIcon,
  PinIcon,
  SaveIcon,
  Trash2Icon,
  Wand2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "../ui/button";
import { Switch } from "../ui/switch";

const SOURCE_AGENT_LABELS: Record<PivotMemorySourceAgent, string> = {
  pivot: msg("Pivot"),
  codex: "Codex",
  claude: "Claude",
  antigravity: "Antigravity",
  project_file: msg("Project rule file"),
};

const CATEGORY_LABELS: Record<PivotMemoryCategory, string> = {
  fact: msg("Project knowledge"),
  pitfall: msg("Troubleshooting"),
  decision: msg("Architecture decision"),
  constraint: msg("Constraint"),
  preference: msg("Preference"),
};

function sanitizeDraftSkillName(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9:_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "promoted-memory-skill"
  );
}

function MemoryDetailPanel({
  memory,
  projectId,
  isBusy,
  onClose,
  onSave,
  onUpdateStatus,
  onDelete,
  onPromoteToSkill,
  onOpenThread,
}: {
  readonly memory: PivotMemoryItem;
  readonly projectId: string | null;
  readonly isBusy: boolean;
  readonly onClose: () => void;
  readonly onSave: (input: PivotMemorySaveInput) => void;
  readonly onUpdateStatus: (
    id: string,
    patch: { readonly status?: PivotMemoryStatus; readonly pinned?: boolean },
  ) => void;
  readonly onDelete: (id: string) => void;
  readonly onPromoteToSkill: (memory: PivotMemoryItem, customSkillName?: string) => void;
  readonly onOpenThread: (threadId: string) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const [editingMode, setEditingMode] = useState(false);
  const [copied, setCopied] = useState(false);
  const mountedRef = useRef(true);
  const copiedTimerRef = useRef<number | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears clipboard timeout and tracks mount state across async clipboard promises
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);
  const [skillNameDraft, setSkillNameDraft] = useState(
    memory.promotedSkillName ?? sanitizeDraftSkillName(memory.title),
  );

  const [title, setTitle] = useState(memory.title);
  const [summary, setSummary] = useState(memory.summary);
  const [category, setCategory] = useState<PivotMemoryCategory>(memory.category);
  const [tier, setTier] = useState<PivotMemoryTier>(memory.tier);
  const [projectName, setProjectName] = useState(memory.projectName ?? "");
  const [tagsRaw, setTagsRaw] = useState(memory.tags.join(", "));
  const [recordedDate, setRecordedDate] = useState(memory.recordedAt.slice(0, 10));
  const [pinned, setPinned] = useState(memory.pinned);
  const [content, setContent] = useState(memory.content);

  const handleCopyMarkdown = () => {
    const md = [
      "---",
      `title: ${memory.title}`,
      `date: ${memory.recordedAt.slice(0, 10)}`,
      `source: ${resolve(SOURCE_AGENT_LABELS[memory.sourceAgent])}`,
      ...(memory.projectName ? [`project: ${memory.projectName}`] : []),
      ...(memory.tags.length > 0 ? [`tags: [${memory.tags.join(", ")}]`] : []),
      "---",
      "",
      memory.content,
    ].join("\n");
    void navigator.clipboard?.writeText(md).then(() => {
      if (!mountedRef.current) return;
      setCopied(true);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null;
        if (mountedRef.current) {
          setCopied(false);
        }
      }, 1800);
    });
  };

  const canSaveEdit = title.trim().length > 0 && content.trim().length > 0 && !isBusy;
  const effectiveScope = tier === "L1_global" || !projectId ? "global" : "project";

  return (
    <div
      data-testid="pivot-memory-detail-drawer"
      className="flex h-full w-full max-w-2xl flex-col border-l border-border bg-card shadow-2xl"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-border/80 px-5 py-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-3xs">
            <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2 py-0.5 font-medium text-muted-foreground">
              <CalendarIcon className="size-2.5" />
              {memory.recordedAt.slice(0, 10)}
            </span>
            <span className="rounded-full border border-info/35 bg-info/10 px-2 py-0.5 font-medium text-info-foreground">
              {resolve(SOURCE_AGENT_LABELS[memory.sourceAgent])}
            </span>
            {memory.projectName ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 font-medium text-foreground/85">
                <FolderGit2Icon className="size-2.5" />
                {memory.projectName}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 font-medium text-muted-foreground">
                <GlobeIcon className="size-2.5" />
                <T>Shared across projects</T>
              </span>
            )}
            <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-muted-foreground">
              {resolve(CATEGORY_LABELS[memory.category])}
            </span>
            {memory.promotedSkillName ? (
              <span className="rounded-full border border-success/40 bg-success/12 px-2 py-0.5 font-mono font-medium text-success-foreground">
                ${memory.promotedSkillName}
              </span>
            ) : null}
          </div>
          <h2 className="mt-2 text-base font-semibold leading-snug text-foreground">
            {memory.title}
          </h2>
        </div>

        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Close details`}
          onClick={onClose}
        >
          <XIcon className="size-4" />
        </Button>
      </div>

      {/* Scrollable body */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto scrollbar-gutter-both px-5 py-4">
        {editingMode ? (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-2xs font-medium text-muted-foreground">
                  <T>Note title</T>
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-pivot-accent"
                />
              </div>
              <div>
                <label className="block text-2xs font-medium text-muted-foreground">
                  <T>Project name</T>
                </label>
                <input
                  type="text"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder={gt`Example · Atlas, Storefront`}
                  className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-pivot-accent"
                />
              </div>
            </div>

            <div>
              <label className="block text-2xs font-medium text-muted-foreground">
                <T>Short summary</T>
              </label>
              <input
                type="text"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-pivot-accent"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-2xs font-medium text-muted-foreground">
                  <T>Memory type</T>
                </label>
                <select
                  aria-label={gt`Memory type`}
                  value={category}
                  onChange={(e) => setCategory(e.target.value as PivotMemoryCategory)}
                  className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-pivot-accent"
                >
                  {(Object.keys(CATEGORY_LABELS) as Array<PivotMemoryCategory>).map((cat) => (
                    <option key={cat} value={cat}>
                      {resolve(CATEGORY_LABELS[cat])}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-2xs font-medium text-muted-foreground">
                  <T>Context policy</T>
                </label>
                <select
                  aria-label={gt`Context policy`}
                  value={tier}
                  onChange={(e) => setTier(e.target.value as PivotMemoryTier)}
                  className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-pivot-accent"
                >
                  <option value="L3_episodic">{gt`Recall when relevant`}</option>
                  {projectId ? <option value="L2_project">{gt`Always include in project chats`}</option> : null}
                  <option value="L1_global">{gt`Always include in every project`}</option>
                </select>
              </div>
              <div>
                <label className="block text-2xs font-medium text-muted-foreground">
                  <T>Date recorded</T>
                </label>
                <input
                  type="date"
                  value={recordedDate}
                  onChange={(e) => setRecordedDate(e.target.value)}
                  className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-pivot-accent"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-2xs font-medium text-muted-foreground">
                  <T>Tags (comma-separated)</T>
                </label>
                <input
                  type="text"
                  value={tagsRaw}
                  onChange={(e) => setTagsRaw(e.target.value)}
                  className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-pivot-accent"
                />
              </div>
              <div className="flex items-end pb-1">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs">
                  <Switch checked={pinned} onCheckedChange={setPinned} />
                  <span>
                    <T>Pin for priority inclusion</T>
                  </span>
                </label>
              </div>
            </div>

            <div>
              <label className="block text-2xs font-medium text-muted-foreground">
                <T>Markdown content</T>
              </label>
              <textarea
                rows={11}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                className="mt-1 w-full rounded-xl border border-border bg-background p-3 font-mono text-xs leading-relaxed text-foreground outline-none focus:border-pivot-accent"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <Button type="button" size="xs" variant="ghost" onClick={() => setEditingMode(false)}>
                <T>Cancel</T>
              </Button>
              <Button
                type="button"
                size="xs"
                variant="default"
                disabled={!canSaveEdit}
                onClick={() => {
                  onSave({
                    id: memory.id,
                    scope: effectiveScope,
                    projectId:
                      effectiveScope === "project" ? (memory.projectId ?? projectId) : null,
                    projectName: projectName.trim() || null,
                    tier,
                    category,
                    title: title.trim(),
                    summary: summary.trim(),
                    content: content.trim(),
                    tags: tagsRaw
                      .split(",")
                      .map((t) => t.trim())
                      .filter(Boolean),
                    status: memory.status === "disabled" ? "active" : memory.status,
                    pinned,
                    recordedAt: recordedDate ? `${recordedDate}T00:00:00.000Z` : memory.recordedAt,
                  });
                  setEditingMode(false);
                }}
              >
                <SaveIcon className="size-3" />
                <T>Save and sync Markdown</T>
              </Button>
            </div>
          </div>
        ) : (
          <>
            {memory.summary ? (
              <div className="rounded-xl border border-pivot-accent/30 bg-pivot-accent/8 px-3.5 py-2.5 text-xs leading-relaxed text-foreground">
                <span className="font-semibold text-pivot-accent">
                  <T>Key insight</T>
                </span>{" "}
                {memory.summary}
              </div>
            ) : null}

            {memory.tags.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {memory.tags.map((tag) => (
                  <span
                    key={`${memory.id}:drawer-tag:${tag}`}
                    className="rounded-md border border-border/70 bg-muted/60 px-2 py-0.5 text-3xs text-muted-foreground"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            ) : null}

            {/* Full Markdown body */}
            <div className="rounded-xl border border-border/80 bg-background/75 p-4">
              <div className="mb-2 flex items-center justify-between text-2xs text-muted-foreground">
                <span className="inline-flex items-center gap-1 font-medium">
                  <FileTextIcon className="size-3" />
                  <T>Memory content</T>
                </span>
                <button
                  type="button"
                  onClick={handleCopyMarkdown}
                  className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground"
                >
                  {copied ? (
                    <CheckIcon className="size-3 text-success" />
                  ) : (
                    <CopyIcon className="size-3" />
                  )}
                  {copied ? <T>Copied</T> : <T>Copy Markdown</T>}
                </button>
              </div>
              <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-foreground/90">
                {memory.content}
              </pre>
            </div>

            {/* Dual-track Provenance & DB Meta */}
            <div className="rounded-xl border border-border/70 bg-muted/25 p-3.5 text-3xs text-muted-foreground space-y-1.5">
              <div className="flex flex-wrap justify-between gap-2">
                <span>
                  <T>Context policy</T>{" "}
                  <strong className="text-foreground">
                    {memory.tier === "L1_global"
                      ? gt`Always include in every project`
                      : memory.tier === "L2_project"
                        ? gt`Always in this project`
                        : gt`Recall across projects when relevant`}
                  </strong>
                </span>
                <span className="tabular-nums">
                  <T>Included in context <Var>{memory.hitCount}</Var> times</T>
                </span>
              </div>
              {memory.archivePath ? (
                <div className="truncate font-mono">
                  <T>Markdown archive</T>
                  {memory.archivePath}
                </div>
              ) : null}
              {memory.sourcePath ? (
                <div className="truncate font-mono">
                  <T>Original source</T>
                  {memory.sourcePath}
                </div>
              ) : null}
            </div>

            {/* Promote to Skill Box */}
            <div className="rounded-xl border border-border/80 bg-card/90 p-3.5 space-y-2">
              <div className="text-xs font-semibold text-foreground">
                <T>Turn this memory into a reusable skill</T>
              </div>
              <p className="text-2xs text-muted-foreground">
                <T>Save this workflow as a SKILL.md file. Other agents can match it automatically or invoke it with $.</T>
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  data-testid="pivot-memory-promote-name-input"
                  value={skillNameDraft}
                  onChange={(e) => setSkillNameDraft(e.target.value)}
                  placeholder={gt`Enter a skill ID`}
                  className="h-8 min-w-44 flex-1 rounded-lg border border-border bg-background px-2.5 font-mono text-xs text-foreground outline-none focus:border-pivot-accent"
                />
                <Button
                  type="button"
                  size="xs"
                  variant="default"
                  data-testid="pivot-memory-promote-btn"
                  disabled={isBusy || skillNameDraft.trim().length === 0}
                  onClick={() => onPromoteToSkill(memory, skillNameDraft.trim())}
                >
                  <Wand2Icon className="size-3" />
                  {memory.promotedSkillName ? <T>Update skill</T> : <T>Create skill</T>}
                </Button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Footer Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/80 px-5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => setEditingMode((prev) => !prev)}
          >
            <PencilIcon className="size-3" />
            {editingMode ? <T>Back to preview</T> : <T>Edit note</T>}
          </Button>
          <Button
            type="button"
            size="xs"
            variant={memory.pinned ? "secondary" : "outline"}
            disabled={isBusy}
            onClick={() => onUpdateStatus(memory.id, { pinned: !memory.pinned })}
          >
            <PinIcon className="size-3" />
            {memory.pinned ? <T>Unpin</T> : <T>Pin to top</T>}
          </Button>
          {memory.sourceThreadId && !memory.sourceThreadId.startsWith("rules:") ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => onOpenThread(memory.sourceThreadId!)}
            >
              <ExternalLinkIcon className="size-3" />
              <T>Open source thread</T>
            </Button>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          {memory.status === "pending" ? (
            <Button
              type="button"
              size="xs"
              variant="default"
              disabled={isBusy}
              onClick={() => onUpdateStatus(memory.id, { status: "active" })}
            >
              <CheckIcon className="size-3" />
              <T>Accept memory</T>
            </Button>
          ) : null}
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={isBusy}
            onClick={() => {
              onDelete(memory.id);
              onClose();
            }}
          >
            <Trash2Icon className="size-3 text-destructive" />
            <T>Delete</T>
          </Button>
        </div>
      </div>
    </div>
  );
}

export function MemoryDetailDrawer({
  memory,
  projectId,
  isBusy,
  onClose,
  onSave,
  onUpdateStatus,
  onDelete,
  onPromoteToSkill,
  onOpenThread,
}: {
  readonly memory: PivotMemoryItem | null;
  readonly projectId: string | null;
  readonly isBusy: boolean;
  readonly onClose: () => void;
  readonly onSave: (input: PivotMemorySaveInput) => void;
  readonly onUpdateStatus: (
    id: string,
    patch: { readonly status?: PivotMemoryStatus; readonly pinned?: boolean },
  ) => void;
  readonly onDelete: (id: string) => void;
  readonly onPromoteToSkill: (memory: PivotMemoryItem, customSkillName?: string) => void;
  readonly onOpenThread: (threadId: string) => void;
}) {
  const gt = useGT();
  if (!memory) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-xs">
      <div
        role="button"
        tabIndex={-1}
        aria-label={gt`Close memory details`}
        onClick={onClose}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
        }}
        className="flex-1"
      />
      <MemoryDetailPanel
        key={`${memory.id}:${memory.updatedAt}`}
        memory={memory}
        projectId={projectId}
        isBusy={isBusy}
        onClose={onClose}
        onSave={onSave}
        onUpdateStatus={onUpdateStatus}
        onDelete={onDelete}
        onPromoteToSkill={onPromoteToSkill}
        onOpenThread={onOpenThread}
      />
    </div>
  );
}
