import type {
  PivotMemoryCategory,
  PivotMemoryItem,
  PivotMemorySaveInput,
  PivotMemorySourceAgent,
  PivotMemoryStatus,
  PivotMemoryTier,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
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
  pivot: "Pivot 原生",
  codex: "Codex",
  claude: "Claude",
  antigravity: "Antigravity",
  project_file: "仓库规则文件",
};

const CATEGORY_LABELS: Record<PivotMemoryCategory, string> = {
  fact: "项目知识与实现",
  pitfall: "踩坑与排错",
  decision: "架构决策",
  constraint: "硬性红线",
  preference: "个人偏好",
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
      `source: ${SOURCE_AGENT_LABELS[memory.sourceAgent]}`,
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
              {SOURCE_AGENT_LABELS[memory.sourceAgent]}
            </span>
            {memory.projectName ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 font-medium text-foreground/85">
                <FolderGit2Icon className="size-2.5" />
                {memory.projectName}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 font-medium text-muted-foreground">
                <GlobeIcon className="size-2.5" />
                <T>跨项目通用</T>
              </span>
            )}
            <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-muted-foreground">
              {CATEGORY_LABELS[memory.category]}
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
          aria-label={gt`关闭详情`}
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
                  <T>文档标题</T>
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
                  <T>关联项目名称</T>
                </label>
                <input
                  type="text"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder={gt`如 demoportal、newssite、pivot`}
                  className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-pivot-accent"
                />
              </div>
            </div>

            <div>
              <label className="block text-2xs font-medium text-muted-foreground">
                <T>一句话核心摘要</T>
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
                  <T>记忆类型</T>
                </label>
                <select
                  aria-label={gt`记忆类型`}
                  value={category}
                  onChange={(e) => setCategory(e.target.value as PivotMemoryCategory)}
                  className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-pivot-accent"
                >
                  {(Object.keys(CATEGORY_LABELS) as Array<PivotMemoryCategory>).map((cat) => (
                    <option key={cat} value={cat}>
                      {CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-2xs font-medium text-muted-foreground">
                  <T>分发策略</T>
                </label>
                <select
                  aria-label={gt`分发策略`}
                  value={tier}
                  onChange={(e) => setTier(e.target.value as PivotMemoryTier)}
                  className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-pivot-accent"
                >
                  <option value="L3_episodic">{gt`按需相关性召回`}</option>
                  {projectId ? <option value="L2_project">{gt`当前项目对话常驻`}</option> : null}
                  <option value="L1_global">{gt`全局全项目常驻`}</option>
                </select>
              </div>
              <div>
                <label className="block text-2xs font-medium text-muted-foreground">
                  <T>记录日期</T>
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
                  <T>标签（英文逗号分隔）</T>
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
                    <T>高优置顶（优先注入）</T>
                  </span>
                </label>
              </div>
            </div>

            <div>
              <label className="block text-2xs font-medium text-muted-foreground">
                <T>Markdown 完整正文</T>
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
                <T>取消</T>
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
                <T>保存并同步 MD 文档</T>
              </Button>
            </div>
          </div>
        ) : (
          <>
            {memory.summary ? (
              <div className="rounded-xl border border-pivot-accent/30 bg-pivot-accent/8 px-3.5 py-2.5 text-xs leading-relaxed text-foreground">
                <span className="font-semibold text-pivot-accent">
                  <T>核心提炼：</T>
                </span>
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
                  <T>完整记忆文档内容</T>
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
                  {copied ? <T>已复制</T> : <T>复制 Markdown</T>}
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
                  <T>分发模式：</T>
                  <strong className="text-foreground">
                    {memory.tier === "L1_global"
                      ? gt`全局全项目常驻`
                      : memory.tier === "L2_project"
                        ? gt`当前项目常驻`
                        : gt`跨项目按需语义召回`}
                  </strong>
                </span>
                <span className="tabular-nums">
                  <T>
                    累计注入命中 <Var>{memory.hitCount}</Var> 次
                  </T>
                </span>
              </div>
              {memory.archivePath ? (
                <div className="truncate font-mono">
                  <T>MD 归档：</T>
                  {memory.archivePath}
                </div>
              ) : null}
              {memory.sourcePath ? (
                <div className="truncate font-mono">
                  <T>原始来源：</T>
                  {memory.sourcePath}
                </div>
              ) : null}
            </div>

            {/* Promote to Skill Box */}
            <div className="rounded-xl border border-border/80 bg-card/90 p-3.5 space-y-2">
              <div className="text-xs font-semibold text-foreground">
                <T>将此条经验沉淀为可复用 Skill</T>
              </div>
              <p className="text-2xs text-muted-foreground">
                <T>
                  把具体排错套路、发布检查或业务实现规范一键升格为标准化 SKILL.md，后续所有 Agent
                  都可通过 $ 直接调用或自动匹配。
                </T>
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  data-testid="pivot-memory-promote-name-input"
                  value={skillNameDraft}
                  onChange={(e) => setSkillNameDraft(e.target.value)}
                  placeholder={gt`输入 Skill 标识名`}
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
                  {memory.promotedSkillName ? <T>更新对应 Skill</T> : <T>一键升格为 Skill</T>}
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
            {editingMode ? <T>返回预览</T> : <T>编辑文档</T>}
          </Button>
          <Button
            type="button"
            size="xs"
            variant={memory.pinned ? "secondary" : "outline"}
            disabled={isBusy}
            onClick={() => onUpdateStatus(memory.id, { pinned: !memory.pinned })}
          >
            <PinIcon className="size-3" />
            {memory.pinned ? <T>取消置顶</T> : <T>置顶高优</T>}
          </Button>
          {memory.sourceThreadId && !memory.sourceThreadId.startsWith("rules:") ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => onOpenThread(memory.sourceThreadId!)}
            >
              <ExternalLinkIcon className="size-3" />
              <T>查看来源对话</T>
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
              <T>采纳入库</T>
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
            <T>删除</T>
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
        aria-label={gt`关闭记忆详情`}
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
