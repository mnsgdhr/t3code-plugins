import type { PivotDevlogEntry, PivotDevlogEntryStatus } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  ExternalLinkIcon,
  ListChecksIcon,
  MergeIcon,
  MessageSquareTextIcon,
  PencilIcon,
  SaveIcon,
  SplitIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { resolveEntrySubRequirements } from "./projectDevlogSubRequirements";

function formatShortTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function EntryInlineEditor({
  entry,
  isBusy,
  onSave,
  onCancel,
}: {
  readonly entry: PivotDevlogEntry;
  readonly isBusy: boolean;
  readonly onSave: (payload: {
    readonly title: string;
    readonly summary: string;
    readonly status: PivotDevlogEntryStatus;
  }) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const [title, setTitle] = useState(entry.title);
  const [summary, setSummary] = useState(entry.summary);
  const [status, setStatus] = useState<PivotDevlogEntryStatus>(entry.status);

  const canSave = title.trim().length > 0 && !isBusy;

  return (
    <div className="mt-3 space-y-2.5 rounded-xl border border-border bg-muted/40 p-3">
      <div>
        <label className="block text-3xs font-medium text-muted-foreground">
          <T>需求标题</T>
        </label>
        <input
          type="text"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-pivot-accent"
        />
      </div>
      <div>
        <label className="block text-3xs font-medium text-muted-foreground">
          <T>需求概要</T>
        </label>
        <textarea
          rows={3}
          value={summary}
          onChange={(event) => setSummary(event.target.value)}
          className="mt-1 w-full rounded-lg border border-border bg-background p-2 text-xs text-foreground outline-none focus:border-pivot-accent"
        />
      </div>
      <div>
        <label className="block text-3xs font-medium text-muted-foreground">
          <T>当前状态</T>
        </label>
        <select
          aria-label={gt`需求状态`}
          value={status}
          onChange={(event) => setStatus(event.target.value as PivotDevlogEntryStatus)}
          className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-pivot-accent"
        >
          <option value="in_progress">{gt`进行中`}</option>
          <option value="completed">{gt`已完成`}</option>
        </select>
      </div>
      <div className="flex items-center justify-end gap-1.5">
        <Button type="button" size="xs" variant="ghost" onClick={onCancel}>
          <T>取消</T>
        </Button>
        <Button
          type="button"
          size="xs"
          variant="default"
          disabled={!canSave}
          onClick={() =>
            onSave({
              title: title.trim(),
              summary: summary.trim(),
              status,
            })
          }
        >
          <SaveIcon className="size-3" />
          <T>保存修改</T>
        </Button>
      </div>
    </div>
  );
}

export function ProjectDevlogDetailDrawer({
  entry,
  allEntries,
  isBusy,
  canEdit = true,
  onClose,
  onOpenThread,
  onUpdateEntry,
  onMergeEntries,
  onSplitIteration,
}: {
  readonly entry: PivotDevlogEntry;
  readonly allEntries: ReadonlyArray<PivotDevlogEntry>;
  readonly isBusy: boolean;
  readonly canEdit?: boolean;
  readonly onClose: () => void;
  readonly onOpenThread: (threadId: string) => void;
  readonly onUpdateEntry: (payload: {
    readonly entryId: string;
    readonly title: string;
    readonly summary: string;
    readonly status: PivotDevlogEntryStatus;
  }) => void;
  readonly onMergeEntries: (sourceEntryId: string, targetEntryId: string) => void;
  readonly onSplitIteration: (entryId: string, iterationId: string) => void;
}) {
  const gt = useGT();
  const [editing, setEditing] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState("");
  const [expandedSubKeys, setExpandedSubKeys] = useState<Readonly<Record<string, boolean>>>({});

  const mergeCandidates = allEntries.filter((candidate) => candidate.id !== entry.id);
  const isInProgress = entry.status === "in_progress";
  const subRequirements = resolveEntrySubRequirements(entry);

  const toggleSubRequirement = (subId: string) => {
    const key = `${entry.id}:${subId}`;
    setExpandedSubKeys((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  return (
    <aside
      data-testid="devlog-detail-drawer"
      className="flex w-full max-w-md min-w-80 shrink-0 flex-col border-l border-border/80 bg-card/90 backdrop-blur-md"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2 border-b border-border/80 px-4 py-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center rounded-full bg-pivot-accent/14 px-2 py-0.5 text-2xs font-bold tabular-nums text-pivot-accent">
              #{entry.ordinal}
            </span>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-3xs font-semibold",
                isInProgress
                  ? "border-info/35 bg-info/14 text-info-foreground"
                  : "border-success/30 bg-success/12 text-success-foreground",
              )}
            >
              {isInProgress ? (
                <span className="size-1.5 rounded-full bg-info" />
              ) : (
                <CheckCircle2Icon className="size-2.5" />
              )}
              {isInProgress ? <T>进行中</T> : <T>已完成</T>}
            </span>
            <span className="text-3xs text-muted-foreground tabular-nums">
              {formatShortTimestamp(entry.firstRequestedAt)}
            </span>
          </div>
          <h3 className="mt-1.5 text-sm font-semibold leading-snug text-foreground">
            {entry.title}
          </h3>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {canEdit ? (
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={gt`编辑需求`}
              onClick={() => setEditing((prev) => !prev)}
            >
              <PencilIcon className="size-3.5" />
            </Button>
          ) : null}
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={gt`关闭详情`}
            onClick={onClose}
          >
            <XIcon className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
        {editing ? (
          <EntryInlineEditor
            key={`${entry.id}:${entry.lastUpdatedAt}`}
            entry={entry}
            isBusy={isBusy}
            onCancel={() => setEditing(false)}
            onSave={(payload) => {
              onUpdateEntry({ entryId: entry.id, ...payload });
              setEditing(false);
            }}
          />
        ) : (
          <div className="rounded-xl border border-border/80 bg-muted/35 p-3">
            <div className="text-3xs font-semibold tracking-wide text-muted-foreground uppercase">
              <T>需求概述</T>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-foreground/90">{entry.summary}</p>
          </div>
        )}

        {/* Sub-requirement Summaries (Collapsed by default; click to expand concrete conversations) */}
        <div>
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-foreground">
            <span className="inline-flex items-center gap-1.5">
              <ListChecksIcon className="size-3.5 text-pivot-accent" />
              <T>
                子需求总结（<Var>{subRequirements.length}</Var> 项）
              </T>
            </span>
            <span className="text-3xs font-normal text-muted-foreground">
              <T>
                共 <Var>{entry.iterations.length}</Var> 轮对话 · 关联{" "}
                <Var>{entry.threadIds.length}</Var> 个会话
              </T>
            </span>
          </div>

          <p className="mt-1 text-3xs text-muted-foreground">
            <T>点击任意子需求，展开查看对应的具体对话记录</T>
          </p>

          <ol className="mt-2.5 space-y-2" data-testid="devlog-subrequirements-list">
            {subRequirements.map((sub) => {
              const expandKey = `${entry.id}:${sub.id}`;
              const isExpanded = Boolean(expandedSubKeys[expandKey]);
              const showSeparateSummary =
                sub.summary.trim().length > 0 && sub.summary.trim() !== sub.title.trim();

              return (
                <li
                  key={sub.id}
                  data-testid={`devlog-subrequirement-${sub.ordinal}`}
                  className={cn(
                    "overflow-hidden rounded-xl border transition-colors",
                    isExpanded
                      ? "border-pivot-accent/45 bg-background/85"
                      : "border-border/80 bg-background/60 hover:border-border",
                  )}
                >
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    data-testid={`devlog-subrequirement-toggle-${sub.ordinal}`}
                    onClick={() => toggleSubRequirement(sub.id)}
                    className="flex w-full cursor-pointer items-start gap-2.5 px-3 py-2.5 text-left transition hover:bg-accent/40"
                  >
                    <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-pivot-accent/14 text-3xs font-bold tabular-nums text-pivot-accent">
                      {sub.ordinal}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold leading-snug text-foreground">
                          {sub.title}
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1 text-3xs text-muted-foreground tabular-nums">
                          <span>
                            <T>
                              <Var>{sub.iterations.length}</Var> 轮对话
                            </T>
                          </span>
                          {isExpanded ? (
                            <ChevronDownIcon className="size-3.5 text-pivot-accent" />
                          ) : (
                            <ChevronRightIcon className="size-3.5" />
                          )}
                        </span>
                      </div>
                      {showSeparateSummary ? (
                        <p
                          className={cn(
                            "mt-1 text-2xs leading-relaxed text-muted-foreground",
                            !isExpanded && "line-clamp-2",
                          )}
                        >
                          {sub.summary}
                        </p>
                      ) : null}
                      <div className="mt-1.5 inline-flex items-center gap-1 text-3xs text-muted-foreground/80 tabular-nums">
                        <ClockIcon className="size-2.5" />
                        <span>{formatShortTimestamp(sub.lastUpdatedAt)}</span>
                      </div>
                    </div>
                  </button>

                  {/* Expanded Concrete Conversations */}
                  {isExpanded ? (
                    <div
                      data-testid={`devlog-subrequirement-conversations-${sub.ordinal}`}
                      className="border-t border-border/75 bg-muted/25 px-3 py-2.5"
                    >
                      <div className="mb-2 flex items-center gap-1.5 text-3xs font-semibold text-muted-foreground">
                        <MessageSquareTextIcon className="size-3 text-info" />
                        <T>具体对话记录</T>
                      </div>
                      <ol className="space-y-2">
                        {sub.iterations.map((iter, iterIdx) => (
                          <li
                            key={iter.id}
                            className="rounded-lg border border-border/75 bg-card/85 p-2.5 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1 text-3xs font-medium text-muted-foreground tabular-nums">
                                <ClockIcon className="size-2.5" />
                                <T>
                                  对话 <Var>{iterIdx + 1}</Var> ·{" "}
                                  <Var>{formatShortTimestamp(iter.createdAt)}</Var>
                                </T>
                              </span>
                              <div className="flex items-center gap-1">
                                {canEdit && entry.iterations.length > 1 ? (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => onSplitIteration(entry.id, iter.id)}
                                    className="inline-flex cursor-pointer items-center gap-0.5 rounded-md px-1.5 py-0.5 text-3xs font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-50"
                                  >
                                    <SplitIcon className="size-2.5" />
                                    <T>拆分</T>
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  onClick={() => onOpenThread(iter.threadId)}
                                  className="inline-flex cursor-pointer items-center gap-0.5 rounded-md border border-border bg-background px-1.5 py-0.5 text-3xs font-medium text-foreground transition hover:bg-accent"
                                >
                                  <ExternalLinkIcon className="size-2.5" />
                                  <T>打开对话</T>
                                </button>
                              </div>
                            </div>
                            <p className="mt-1.5 font-medium leading-relaxed text-foreground">
                              {iter.userPrompt}
                            </p>
                            {iter.changeSummary ? (
                              <p className="mt-1.5 rounded-md bg-muted/60 px-2 py-1 text-2xs leading-relaxed text-muted-foreground">
                                {iter.changeSummary}
                              </p>
                            ) : null}
                          </li>
                        ))}
                      </ol>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </div>

        {/* Manual Merge Tool */}
        {canEdit && mergeCandidates.length > 0 ? (
          <div className="rounded-xl border border-border/75 bg-muted/30 p-3">
            <div className="flex items-center gap-1.5 text-2xs font-semibold text-foreground">
              <MergeIcon className="size-3.5 text-muted-foreground" />
              <T>手动合并到其他需求</T>
            </div>
            <div className="mt-2 flex items-center gap-2">
              <select
                aria-label={gt`选择合并目标需求`}
                value={mergeTargetId}
                onChange={(event) => setMergeTargetId(event.target.value)}
                className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-pivot-accent"
              >
                <option value="">{gt`选择目标需求…`}</option>
                {mergeCandidates.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    #{candidate.ordinal} {candidate.title}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={isBusy || !mergeTargetId}
                onClick={() => {
                  if (!mergeTargetId) return;
                  onMergeEntries(entry.id, mergeTargetId);
                  setMergeTargetId("");
                }}
              >
                <T>合并</T>
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </aside>
  );
}
