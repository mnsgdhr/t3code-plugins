import type {
  PivotManagedSkill,
  PivotSkillEnrichResult,
  PivotSkillImportResult,
  PivotSkillSaveInput,
  PivotSkillScope,
  PivotSkillSyncTarget,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  CheckIcon,
  DownloadIcon,
  FolderCodeIcon,
  GlobeIcon,
  Link2Icon,
  PencilIcon,
  PlusIcon,
  SaveIcon,
  SearchIcon,
  TagIcon,
  Trash2Icon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";

const SYNC_TARGET_OPTIONS: ReadonlyArray<{
  readonly target: PivotSkillSyncTarget;
  readonly label: string;
}> = [
  { target: "claude", label: "Claude" },
  { target: "codex", label: "Codex" },
  { target: "antigravity", label: "Antigravity" },
];

function SkillEditorCard({
  initial,
  defaultScope,
  projectId,
  projectCwd,
  isBusy,
  onSave,
  onCancel,
}: {
  readonly initial: PivotManagedSkill | null;
  readonly defaultScope: PivotSkillScope;
  readonly projectId: string | null;
  readonly projectCwd: string | null;
  readonly isBusy: boolean;
  readonly onSave: (input: PivotSkillSaveInput) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [scope, setScope] = useState<PivotSkillScope>(initial?.scope ?? defaultScope);
  const [tagsRaw, setTagsRaw] = useState(initial?.tags.join(", ") ?? "");
  const [body, setBody] = useState(
    initial?.body ??
      "## 使用场景\n\n当需要执行该专项任务时触发。\n\n## 执行步骤\n\n1. 先读取相关代码或上下文。\n2. 严格按规范完成修改并验证。",
  );

  const canSave = name.trim().length > 0 && body.trim().length > 0 && !isBusy;
  const effectiveProjectCwd = scope === "project" ? projectCwd : null;

  return (
    <div
      data-testid="pivot-skill-editor"
      className="rounded-2xl border border-pivot-accent/45 bg-card/95 p-4 shadow-md"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <WrenchIcon className="size-4 text-pivot-accent" />
          {initial ? (
            <T>
              编辑技能 · $<Var>{initial.name}</Var>
            </T>
          ) : (
            <T>新建 Pivot 统一技能</T>
          )}
        </div>
        <Button type="button" size="icon-xs" variant="ghost" onClick={onCancel}>
          <XIcon className="size-3.5" />
        </Button>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-2xs font-medium text-muted-foreground">
            <T>技能标识（用于 $ 唤起）</T>
          </label>
          <input
            type="text"
            value={name}
            disabled={Boolean(initial)}
            onChange={(event) => setName(event.target.value)}
            placeholder={gt`如 code-review 或 deploy-check`}
            className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-pivot-accent disabled:opacity-60"
          />
        </div>
        <div>
          <label className="block text-2xs font-medium text-muted-foreground">
            <T>作用域</T>
          </label>
          <select
            aria-label={gt`技能作用域`}
            value={scope}
            disabled={Boolean(initial) || (!projectCwd && scope === "global")}
            onChange={(event) => setScope(event.target.value as PivotSkillScope)}
            className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-pivot-accent"
          >
            <option value="global">{gt`全局技能（~/.t3/skills）`}</option>
            {projectCwd ? <option value="project">{gt`当前项目技能（.t3/skills）`}</option> : null}
          </select>
        </div>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-2xs font-medium text-muted-foreground">
            <T>一句话描述（供自动匹配与目录展示）</T>
          </label>
          <input
            type="text"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={gt`简述该技能解决什么问题`}
            className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-pivot-accent"
          />
        </div>
        <div>
          <label className="block text-2xs font-medium text-muted-foreground">
            <T>标签（英文逗号分隔，可选）</T>
          </label>
          <input
            type="text"
            value={tagsRaw}
            onChange={(event) => setTagsRaw(event.target.value)}
            placeholder={gt`如 react, lint, git`}
            className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-pivot-accent"
          />
        </div>
      </div>

      <div className="mt-3">
        <label className="block text-2xs font-medium text-muted-foreground">
          <T>SKILL.md 规范正文（发给被选中 Agent 的指导说明）</T>
        </label>
        <textarea
          rows={7}
          value={body}
          onChange={(event) => setBody(event.target.value)}
          className="mt-1 w-full rounded-xl border border-border bg-background p-2.5 font-mono text-xs leading-relaxed text-foreground outline-none focus:border-pivot-accent"
        />
      </div>

      <div className="mt-3 flex items-center justify-end gap-2">
        <Button type="button" size="xs" variant="ghost" onClick={onCancel}>
          <T>取消</T>
        </Button>
        <Button
          type="button"
          size="xs"
          variant="default"
          data-testid="pivot-skill-save-btn"
          disabled={!canSave || (scope === "project" && !effectiveProjectCwd)}
          onClick={() =>
            onSave({
              ...(initial ? { id: initial.id } : {}),
              name: name.trim(),
              description: description.trim(),
              scope,
              projectId: scope === "project" ? projectId : null,
              projectCwd: effectiveProjectCwd,
              body: body.trim(),
              enabled: initial?.enabled ?? true,
              autoMatch: initial?.autoMatch ?? true,
              tags: tagsRaw
                .split(",")
                .map((tag) => tag.trim())
                .filter(Boolean),
            })
          }
        >
          <SaveIcon className="size-3" />
          <T>保存到 Pivot 技能库</T>
        </Button>
      </div>
    </div>
  );
}

export function SkillLibraryTab({
  skills,
  projectId,
  projectCwd,
  isBusy,
  lastImportResult,
  lastEnrichResult,
  onSaveSkill,
  onDeleteSkill,
  onToggleSkill,
  onImportExternal,
  onEnrichSkills,
  onSyncSymlinks,
}: {
  readonly skills: ReadonlyArray<PivotManagedSkill>;
  readonly projectId: string | null;
  readonly projectCwd: string | null;
  readonly isBusy: boolean;
  readonly lastImportResult: PivotSkillImportResult | null;
  readonly lastEnrichResult: PivotSkillEnrichResult | null;
  readonly onSaveSkill: (input: PivotSkillSaveInput) => void;
  readonly onDeleteSkill: (skill: PivotManagedSkill) => void;
  readonly onToggleSkill: (
    skill: PivotManagedSkill,
    patch: { enabled?: boolean; autoMatch?: boolean },
  ) => void;
  readonly onImportExternal: (scope: PivotSkillScope) => void;
  readonly onEnrichSkills: (force?: boolean) => void;
  readonly onSyncSymlinks: (
    skill: PivotManagedSkill,
    targets: ReadonlyArray<PivotSkillSyncTarget>,
  ) => void;
}) {
  const gt = useGT();
  const [scopeFilter, setScopeFilter] = useState<"all" | PivotSkillScope>("all");
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<PivotManagedSkill | "new" | null>(null);
  const [symlinkMenuSkillId, setSymlinkMenuSkillId] = useState<string | null>(null);

  const tagCountsMap = new Map<string, number>();
  for (const skill of skills) {
    for (const tag of skill.tags) {
      const clean = tag.trim();
      if (!clean) continue;
      tagCountsMap.set(clean, (tagCountsMap.get(clean) ?? 0) + 1);
    }
  }
  const topTags = Array.from(tagCountsMap.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 16);
  const activeSelectedTag = selectedTag && tagCountsMap.has(selectedTag) ? selectedTag : null;

  const normalizedSearch = search.trim().toLowerCase();
  const filteredSkills = skills.filter((skill) => {
    if (scopeFilter !== "all" && skill.scope !== scopeFilter) return false;
    if (activeSelectedTag && !skill.tags.includes(activeSelectedTag)) return false;
    if (!normalizedSearch) return true;
    return (
      skill.name.toLowerCase().includes(normalizedSearch) ||
      skill.description.toLowerCase().includes(normalizedSearch) ||
      skill.tags.some((tag) => tag.toLowerCase().includes(normalizedSearch))
    );
  });

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/80 bg-card/75 px-4 py-3 backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-background/70 p-0.5 text-xs">
            {(["all", "global", "project"] as const).map((filter) => (
              <button
                key={filter}
                type="button"
                onClick={() => setScopeFilter(filter)}
                className={cn(
                  "cursor-pointer rounded-md px-2.5 py-1 font-medium transition",
                  scopeFilter === filter
                    ? "bg-pivot-accent/15 text-pivot-accent"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {filter === "all" ? (
                  <T>
                    全部 (<Var>{skills.length}</Var>)
                  </T>
                ) : filter === "global" ? (
                  <T>全局技能</T>
                ) : (
                  <T>项目技能</T>
                )}
              </button>
            ))}
          </div>

          <div className="relative min-w-52">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={gt`搜索技能名称、描述或标签…`}
              className="h-8 w-full rounded-lg border border-border bg-background pr-2.5 pl-8 text-xs text-foreground outline-none focus:border-pivot-accent"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="xs"
            variant="outline"
            data-testid="pivot-skill-enrich-btn"
            disabled={isBusy || skills.length === 0}
            onClick={() => onEnrichSkills(false)}
          >
            <TagIcon className="size-3" />
            <T>AI 整理标签与简介</T>
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            data-testid="pivot-skill-import-global-btn"
            disabled={isBusy}
            onClick={() => onImportExternal("global")}
          >
            <DownloadIcon className="size-3" />
            <T>一键导入本机外部技能</T>
          </Button>
          {projectCwd ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={isBusy}
              onClick={() => onImportExternal("project")}
            >
              <FolderCodeIcon className="size-3" />
              <T>导入项目目录技能</T>
            </Button>
          ) : null}
          <Button
            type="button"
            size="xs"
            variant="default"
            data-testid="pivot-skill-new-btn"
            disabled={isBusy}
            onClick={() => setEditing("new")}
          >
            <PlusIcon className="size-3" />
            <T>新建技能</T>
          </Button>
        </div>
      </div>

      {/* Import feedback banner */}
      {lastImportResult ? (
        <div
          data-testid="pivot-skill-import-result"
          className="rounded-xl border border-success/35 bg-success/10 px-3.5 py-2 text-xs text-success-foreground"
        >
          <T>
            已扫描 <Var>{lastImportResult.sourcesScanned.length}</Var> 个目录：新导入{" "}
            <Var>{lastImportResult.imported.length}</Var> 项技能，跳过已存在{" "}
            <Var>{lastImportResult.skippedCount}</Var> 项。
          </T>
        </div>
      ) : null}

      {/* Auto-tag & summary enrichment feedback banner */}
      {lastEnrichResult ? (
        <div
          data-testid="pivot-skill-enrich-result"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-info/35 bg-info/10 px-3.5 py-2 text-xs text-info-foreground"
        >
          <span>
            <T>
              已为 <Var>{lastEnrichResult.enrichedCount}</Var> 项技能生成标签与简短描述（跳过{" "}
              <Var>{lastEnrichResult.skippedCount}</Var> 项，引擎：
              <Var>{lastEnrichResult.engineUsed}</Var>）。
            </T>
          </span>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onEnrichSkills(true)}
            className="cursor-pointer font-medium underline-offset-2 hover:underline disabled:opacity-50"
          >
            <T>全部重新生成</T>
          </button>
        </div>
      ) : null}

      {/* Tag Filter Pills */}
      {topTags.length > 0 ? (
        <div data-testid="pivot-skill-tag-filters" className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedTag(null)}
            className={cn(
              "cursor-pointer rounded-full border px-2.5 py-0.5 text-3xs font-medium transition",
              activeSelectedTag === null
                ? "border-pivot-accent/50 bg-pivot-accent/15 text-pivot-accent"
                : "border-border bg-card/70 text-muted-foreground hover:text-foreground",
            )}
          >
            <T>全部标签</T>
          </button>
          {topTags.map(([tag, count]) => {
            const selected = activeSelectedTag === tag;
            return (
              <button
                key={`filter-tag:${tag}`}
                type="button"
                data-testid={`pivot-skill-tag-pill-${tag}`}
                onClick={() => setSelectedTag((prev) => (prev === tag ? null : tag))}
                className={cn(
                  "cursor-pointer rounded-full border px-2.5 py-0.5 text-3xs font-medium transition tabular-nums",
                  selected
                    ? "border-pivot-accent/50 bg-pivot-accent/15 text-pivot-accent"
                    : "border-border bg-card/70 text-muted-foreground hover:text-foreground",
                )}
              >
                {tag} ({count})
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Editor */}
      {editing !== null ? (
        <SkillEditorCard
          key={editing === "new" ? "new" : editing.id}
          initial={editing === "new" ? null : editing}
          defaultScope={scopeFilter === "project" && projectCwd ? "project" : "global"}
          projectId={projectId}
          projectCwd={projectCwd}
          isBusy={isBusy}
          onCancel={() => setEditing(null)}
          onSave={(input) => {
            onSaveSkill(input);
            setEditing(null);
          }}
        />
      ) : null}

      {/* Skill List */}
      {filteredSkills.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-card/50 px-6 py-12 text-center">
          <div className="text-sm font-medium text-foreground">
            <T>统一技能库暂时为空</T>
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            <T>
              点击右上角「一键导入本机外部技能」汇总 ~/.claude/skills、~/.codex/skills、~/.gemini
              技能，或直接「新建技能」。开启后在智能路由和所有 Agent 对话中都能通过 $
              唤起并自动按需注入。
            </T>
          </p>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2" data-testid="pivot-skill-list">
          {filteredSkills.map((skill) => {
            const isSymlinkMenuOpen = symlinkMenuSkillId === skill.id;
            return (
              <div
                key={skill.id}
                data-testid={`pivot-skill-card-${skill.name}`}
                className={cn(
                  "flex flex-col justify-between rounded-2xl border bg-card/90 p-4 transition-colors",
                  skill.enabled ? "border-border/90" : "border-border/50 opacity-70",
                )}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-sm font-semibold text-pivot-accent">
                          ${skill.name}
                        </span>
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-3xs font-medium",
                            skill.scope === "project"
                              ? "border-info/35 bg-info/12 text-info-foreground"
                              : "border-border bg-muted/60 text-muted-foreground",
                          )}
                        >
                          {skill.scope === "project" ? (
                            <FolderCodeIcon className="size-2.5" />
                          ) : (
                            <GlobeIcon className="size-2.5" />
                          )}
                          {skill.scope === "project" ? <T>项目</T> : <T>全局</T>}
                        </span>
                        {skill.usageCount > 0 ? (
                          <span className="rounded-full bg-muted px-2 py-0.5 text-3xs text-muted-foreground tabular-nums">
                            <T>
                              命中 <Var>{skill.usageCount}</Var> 次
                            </T>
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                        {skill.description || skill.body.slice(0, 100)}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label={gt`编辑技能 ${{ name: skill.name }}`}
                        onClick={() => setEditing(skill)}
                      >
                        <PencilIcon className="size-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label={gt`删除技能 ${{ name: skill.name }}`}
                        disabled={isBusy}
                        onClick={() => onDeleteSkill(skill)}
                      >
                        <Trash2Icon className="size-3.5 text-destructive" />
                      </Button>
                    </div>
                  </div>

                  {skill.tags.length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {skill.tags.map((tag) => {
                        const isTagSelected = activeSelectedTag === tag;
                        return (
                          <button
                            key={`${skill.id}:tag:${tag}`}
                            type="button"
                            onClick={() => setSelectedTag((prev) => (prev === tag ? null : tag))}
                            className={cn(
                              "cursor-pointer rounded-md px-1.5 py-0.5 text-3xs transition",
                              isTagSelected
                                ? "bg-pivot-accent/20 font-medium text-pivot-accent"
                                : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground",
                            )}
                          >
                            {tag}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}

                  <div className="mt-2 truncate font-mono text-3xs text-muted-foreground/75">
                    {skill.path}
                  </div>
                </div>

                {/* Controls Footer */}
                <div className="mt-3 space-y-2 border-t border-border/70 pt-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-2xs">
                    <div className="flex items-center gap-4">
                      <label className="inline-flex cursor-pointer items-center gap-1.5">
                        <Switch
                          checked={skill.enabled}
                          disabled={isBusy}
                          onCheckedChange={(checked) => onToggleSkill(skill, { enabled: checked })}
                        />
                        <span className="text-foreground/85">
                          <T>启用分发</T>
                        </span>
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1.5">
                        <Switch
                          checked={skill.autoMatch}
                          disabled={isBusy || !skill.enabled}
                          onCheckedChange={(checked) =>
                            onToggleSkill(skill, { autoMatch: checked })
                          }
                        />
                        <span className="text-foreground/85">
                          <T>自动匹配</T>
                        </span>
                      </label>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setSymlinkMenuSkillId((prev) => (prev === skill.id ? null : skill.id))
                      }
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-background/80 px-2 py-0.5 text-3xs font-medium text-muted-foreground transition hover:text-foreground"
                    >
                      <Link2Icon className="size-3" />
                      <T>
                        软链同步
                        <Var>
                          {skill.syncedTargets.length > 0 ? ` (${skill.syncedTargets.length})` : ""}
                        </Var>
                      </T>
                    </button>
                  </div>

                  {isSymlinkMenuOpen ? (
                    <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border/75 bg-muted/40 px-2.5 py-2 text-3xs">
                      <span className="text-muted-foreground">
                        <T>同步软链到外部 CLI：</T>
                      </span>
                      {SYNC_TARGET_OPTIONS.map((opt) => {
                        const active = skill.syncedTargets.includes(opt.target);
                        return (
                          <button
                            key={opt.target}
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              const next = active
                                ? skill.syncedTargets.filter((t) => t !== opt.target)
                                : [...skill.syncedTargets, opt.target];
                              onSyncSymlinks(skill, next);
                            }}
                            className={cn(
                              "inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 font-medium transition",
                              active
                                ? "border-pivot-accent/50 bg-pivot-accent/15 text-pivot-accent"
                                : "border-border bg-background text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {active ? <CheckIcon className="size-2.5" /> : null}
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
