import type {
  PivotDevlogDocsExport,
  PivotDevlogEntry,
  PivotDevlogFileChange,
  PivotDevlogPitfall,
  PivotMemoryItem,
  PivotProjectDevlog,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

const DEVLOG_MANAGED_MARKER = "<!-- pivot-devlog:managed -->";
export const MANAGED_RULES_START = "<!-- pivot-memory:start -->";
export const MANAGED_RULES_END = "<!-- pivot-memory:end -->";

function clampText(raw: string, maxLen: number): string {
  const normalized = raw.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen - 1)}…`;
}

function escapeTableCell(raw: string): string {
  return raw.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

export function formatReqCode(ordinal: number): string {
  return `REQ-${String(Math.max(1, ordinal)).padStart(3, "0")}`;
}

function formatStatusLabel(zh: boolean, status: PivotDevlogEntry["status"]): string {
  if (!zh) return status === "completed" ? "Completed" : "In progress";
  return status === "completed" ? "已完成" : "进行中";
}

function formatYamlString(raw: string): string {
  return JSON.stringify(raw);
}

interface AggregatedFileStat {
  readonly fileName: string;
  readonly touches: number;
  readonly additions: number;
  readonly deletions: number;
  readonly reqCodes: ReadonlyArray<string>;
  readonly lastUpdatedAt: string;
}

function aggregateFileStats(
  fileChanges: ReadonlyArray<PivotDevlogFileChange>,
  entries: ReadonlyArray<PivotDevlogEntry>,
): ReadonlyArray<AggregatedFileStat> {
  const reqCodesByThread = new Map<string, Set<string>>();
  for (const entry of entries) {
    const code = formatReqCode(entry.ordinal);
    for (const tid of entry.threadIds) {
      const set = reqCodesByThread.get(tid) ?? new Set<string>();
      set.add(code);
      reqCodesByThread.set(tid, set);
    }
  }

  const byFile = new Map<
    string,
    {
      touches: number;
      additions: number;
      deletions: number;
      reqCodes: Set<string>;
      lastUpdatedAt: string;
    }
  >();

  for (const fc of fileChanges) {
    const current = byFile.get(fc.fileName) ?? {
      touches: 0,
      additions: 0,
      deletions: 0,
      reqCodes: new Set<string>(),
      lastUpdatedAt: fc.updatedAt,
    };
    current.touches += 1;
    current.additions += fc.additions;
    current.deletions += fc.deletions;
    if (fc.updatedAt > current.lastUpdatedAt) {
      current.lastUpdatedAt = fc.updatedAt;
    }
    const codes = reqCodesByThread.get(fc.threadId);
    if (codes) {
      for (const code of codes) {
        current.reqCodes.add(code);
      }
    }
    byFile.set(fc.fileName, current);
  }

  return Array.from(byFile.entries())
    .map(([fileName, stat]) => ({
      fileName,
      touches: stat.touches,
      additions: stat.additions,
      deletions: stat.deletions,
      reqCodes: Array.from(stat.reqCodes).sort(),
      lastUpdatedAt: stat.lastUpdatedAt,
    }))
    .sort((a, b) => b.touches - a.touches || b.lastUpdatedAt.localeCompare(a.lastUpdatedAt));
}

function combinePitfalls(
  devlogPitfalls: ReadonlyArray<PivotDevlogPitfall>,
  projectMemories: ReadonlyArray<PivotMemoryItem>,
): ReadonlyArray<PivotDevlogPitfall> {
  const memoryPitfalls: Array<PivotDevlogPitfall> = projectMemories
    .filter((m) => m.category === "pitfall" && m.status !== "disabled")
    .map((m) => ({
      id: `mem-${m.id}`,
      title: m.title,
      symptom: m.summary || m.title,
      resolution: m.content,
      files: [],
      recordedAt: m.recordedAt,
      source: "memory" as const,
      threadId: m.sourceThreadId,
    }));

  const combined: Array<PivotDevlogPitfall> = [...memoryPitfalls];
  const seenKeys = new Set(
    memoryPitfalls.map(
      (p) => `${p.title.toLowerCase()}::${p.resolution.slice(0, 60).toLowerCase()}`,
    ),
  );
  for (const conv of devlogPitfalls) {
    const key = `${conv.title.toLowerCase()}::${conv.resolution.slice(0, 60).toLowerCase()}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    combined.push(conv);
  }
  return combined.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
}

function renderIndexDoc(
  zh: boolean,
  input: {
    readonly devlog: PivotProjectDevlog;
    readonly linkedFacts: ReadonlyArray<PivotMemoryItem>;
    readonly fileStats: ReadonlyArray<AggregatedFileStat>;
    readonly pitfalls: ReadonlyArray<PivotDevlogPitfall>;
    readonly decisionsCount: number;
    readonly hasNotesMd: boolean;
  },
): string {
  const { devlog, linkedFacts, fileStats, pitfalls, decisionsCount, hasNotesMd } = input;
  const completedCount = devlog.entries.filter((e) => e.status === "completed").length;
  const inProgressCount = devlog.entries.length - completedCount;
  const topRecent = devlog.entries.slice(-5).reverse();

  const lines: Array<string> = [
    DEVLOG_MANAGED_MARKER,
    zh ? `# ${devlog.projectName}: 项目日志索引 (L0)` : `# ${devlog.projectName}: Project log (L0)`,
    "",
    zh
      ? `> 更新时间：${devlog.updatedAt} | 需求：${devlog.entries.length}（完成 ${completedCount} / 进行中 ${inProgressCount}） | 改动文件：${fileStats.length} | 踩坑：${pitfalls.length} | 决策与事实：${decisionsCount}`
      : `> Updated ${devlog.updatedAt} | Requirements ${devlog.entries.length} (complete ${completedCount} / in progress ${inProgressCount}) | Files changed ${fileStats.length} | Pitfalls ${pitfalls.length} | Decisions and facts ${decisionsCount}`,
    "",
  ];

  if (devlog.initialRequirement) {
    lines.push(
      zh
        ? `**初始总目标**：${devlog.initialRequirementTitle ? `${devlog.initialRequirementTitle}: ` : ""}${clampText(devlog.initialRequirement, 160)}`
        : `**Initial goal** ${devlog.initialRequirementTitle ? `${devlog.initialRequirementTitle}: ` : ""}${clampText(devlog.initialRequirement, 160)}`,
      "",
    );
  }

  if (linkedFacts.length > 0) {
    lines.push(zh ? "## 关联路径与环境事实" : "## Paths and environment", "");
    for (const fact of linkedFacts.slice(0, 8)) {
      lines.push(
        zh
          ? `- **${fact.title}**：${clampText(fact.content, 220)}`
          : `- **${fact.title}** ${clampText(fact.content, 220)}`,
      );
    }
    lines.push("");
  }

  lines.push(zh ? "## 最近五条进展" : "## Five latest updates", "");
  if (topRecent.length === 0) {
    lines.push(zh ? "- （暂无后续需求记录）" : "- No follow-up requirements yet.");
  } else {
    for (const entry of topRecent) {
      const code = formatReqCode(entry.ordinal);
      const statusTag = formatStatusLabel(zh, entry.status);
      lines.push(
        `- [${code}](requirements/${code}.md) \`${statusTag}\` **${entry.title}**: ${clampText(entry.summary || entry.title, 72)}`,
      );
    }
  }
  lines.push("");

  lines.push(
    zh
      ? "## 渐进式披露导航（按需读取，勿一次性全量读完）"
      : "## Read only the files relevant to your task",
    "",
    zh ? "| 需要了解的内容 | 读取文件 | 层级 |" : "| Topic | File | Level |",
    "| --- | --- | --- |",
    zh
      ? "| 项目里程碑与当前进度时间线 | [PROGRESS.md](PROGRESS.md) | L1 |"
      : "| Milestones and progress | [PROGRESS.md](PROGRESS.md) | L1 |",
    zh
      ? "| 全部需求总表与状态索引 | [REQUIREMENTS.md](REQUIREMENTS.md) | L1 |"
      : "| Requirements and status | [REQUIREMENTS.md](REQUIREMENTS.md) | L1 |",
    zh
      ? "| 修改文件清单与热点统计 | [CHANGES.md](CHANGES.md) | L1 |"
      : "| Changed files and edit counts | [CHANGES.md](CHANGES.md) | L1 |",
    zh
      ? "| 历史踩坑、报错根因与解决方案 | [PITFALLS.md](PITFALLS.md) | L1 |"
      : "| Problems, root causes and fixes | [PITFALLS.md](PITFALLS.md) | L1 |",
    zh
      ? "| 项目约束、架构决策与关联路径/URL | [DECISIONS.md](DECISIONS.md) | L1 |"
      : "| Constraints, decisions, paths and URLs | [DECISIONS.md](DECISIONS.md) | L1 |",
    zh
      ? "| 某项需求完整上下文与原始提示词 | `requirements/REQ-NNN.md` | L2 |"
      : "| Requirement history and original prompts | `requirements/REQ-NNN.md` | L2 |",
  );
  if (hasNotesMd) {
    lines.push(
      zh
        ? "| 人工补充笔记（非托管保留） | [NOTES.md](NOTES.md) | L1 |"
        : "| Manual notes (preserved) | [NOTES.md](NOTES.md) | L1 |",
    );
  }
  lines.push("");

  return lines.join("\n");
}

function renderProgressDoc(zh: boolean, devlog: PivotProjectDevlog): string {
  const completedCount = devlog.entries.filter((e) => e.status === "completed").length;
  const lines: Array<string> = [
    DEVLOG_MANAGED_MARKER,
    zh
      ? `# ${devlog.projectName}: 项目进展时间线 (L1)`
      : `# ${devlog.projectName}: Project timeline (L1)`,
    "",
    zh ? `- **项目名称**：${devlog.projectName}` : `- **Project** ${devlog.projectName}`,
    zh
      ? `- **项目启动**：${devlog.projectStartedAt ?? "未知"}`
      : `- **Started** ${devlog.projectStartedAt ?? "Unknown"}`,
    zh ? `- **最后更新**：${devlog.updatedAt}` : `- **Last updated** ${devlog.updatedAt}`,
    zh
      ? `- **总会话数**：${devlog.totalThreadCount} | **总需求节点**：${devlog.entries.length}（已完成 ${completedCount}）`
      : `- **Threads** ${devlog.totalThreadCount} | **Requirements** ${devlog.entries.length} (Completed ${completedCount})`,
    zh ? `- **整理引擎**：${devlog.engineUsed}` : `- **Engine** ${devlog.engineUsed}`,
    "",
    zh ? "## 初始总需求" : "## Initial requirement",
    "",
    devlog.initialRequirementTitle
      ? `### ${devlog.initialRequirementTitle}`
      : zh
        ? "### 项目起点"
        : "### Starting point",
    "",
    devlog.initialRequirement || (zh ? "（未记录初始需求）" : "No initial requirement recorded."),
    "",
    zh ? "## 里程碑进展" : "## Milestones",
    "",
  ];

  if (devlog.entries.length === 0) {
    lines.push(zh ? "暂无后续需求节点。" : "No follow-up requirements yet.", "");
    return lines.join("\n");
  }

  for (const entry of devlog.entries) {
    const code = formatReqCode(entry.ordinal);
    const touchedCount = entry.touchedFiles?.length ?? 0;
    lines.push(
      `### ${code} · ${entry.title}`,
      "",
      zh
        ? `- **状态**：${formatStatusLabel(zh, entry.status)}`
        : `- **Status** ${formatStatusLabel(zh, entry.status)}`,
      zh
        ? `- **时间**：${entry.firstRequestedAt.slice(0, 10)} → ${entry.lastUpdatedAt.slice(0, 10)}`
        : `- **Dates** ${entry.firstRequestedAt.slice(0, 10)} → ${entry.lastUpdatedAt.slice(0, 10)}`,
      zh
        ? `- **迭代数**：${entry.iterations.length} | **涉及文件数**：${touchedCount} | **详情**：[${code}.md](requirements/${code}.md)`
        : `- **Iterations** ${entry.iterations.length} | **Files** ${touchedCount} | **Details** [${code}.md](requirements/${code}.md)`,
      zh ? `- **摘要**：${entry.summary}` : `- **Summary** ${entry.summary}`,
    );
    const subs = entry.subRequirements ?? [];
    if (subs.length > 0) {
      lines.push(zh ? "- **子需求**：" : "- **Subtasks** ");
      for (const sub of subs) {
        lines.push(zh ? `  - ${sub.title}：${sub.summary}` : `  - ${sub.title} ${sub.summary}`);
      }
    }
    if (entry.changes.length > 0) {
      lines.push(zh ? "- **关键变更**：" : "- **Key changes** ");
      for (const change of entry.changes) {
        lines.push(`  - ${change}`);
      }
    }
    lines.push("");
  }

  return lines.join("\n");
}

function renderRequirementsDoc(zh: boolean, devlog: PivotProjectDevlog): string {
  const lines: Array<string> = [
    DEVLOG_MANAGED_MARKER,
    zh ? `# ${devlog.projectName}: 需求总表 (L1)` : `# ${devlog.projectName}: Requirements (L1)`,
    "",
    zh
      ? `> 共 ${devlog.entries.length} 项需求记录。点击「详情」进入对应 L2 文档查看完整历史与原始路径上下文。`
      : `> Requirements listed: ${devlog.entries.length}. Open the detail links for the full history and original paths.`,
    "",
    zh
      ? "| 编号 | 需求标题 | 状态 | 首次提出 | 最近更新 | 子需求 | 迭代 | 文件数 | 摘要 | 详情 |"
      : "| ID | Requirement | Status | First requested | Last updated | Subtasks | Iterations | Files | Summary | Details |",
    "| --- | --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |",
  ];

  for (const entry of devlog.entries) {
    const code = formatReqCode(entry.ordinal);
    const subCount = entry.subRequirements?.length ?? 0;
    const touchedCount = entry.touchedFiles?.length ?? 0;
    lines.push(
      `| ${code} | ${escapeTableCell(entry.title)} | ${formatStatusLabel(zh, entry.status)} | ${entry.firstRequestedAt.slice(0, 10)} | ${entry.lastUpdatedAt.slice(0, 10)} | ${subCount} | ${entry.iterations.length} | ${touchedCount} | ${escapeTableCell(clampText(entry.summary, 64))} | [${code}](requirements/${code}.md) |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

function renderChangesDoc(
  zh: boolean,
  devlog: PivotProjectDevlog,
  fileStats: ReadonlyArray<AggregatedFileStat>,
): string {
  const lines: Array<string> = [
    DEVLOG_MANAGED_MARKER,
    zh
      ? `# ${devlog.projectName}: 代码修改与变更台账 (L1)`
      : `# ${devlog.projectName}: Change log (L1)`,
    "",
    zh
      ? `> 统计自底层会话真实 \`file_change\` 记录与各需求变更摘要。共记录 ${fileStats.length} 个被修改文件。`
      : `> Based on recorded \`file_change\` events and requirement summaries. Files changed ${fileStats.length}.`,
    "",
    zh ? "## 文件变更热点统计" : "## Most frequently edited files",
    "",
  ];

  if (fileStats.length === 0) {
    lines.push(
      zh
        ? "暂未捕获到结构化 `file_change` 记录（可通过下方按需求摘要查看）。"
        : "No structured `file_change` events yet. See the summaries below.",
      "",
    );
  } else {
    lines.push(
      zh
        ? "| 文件路径 | 修改次数 | 新增/删除行数 | 关联需求 | 最近更新 |"
        : "| File | Edits | Lines added/removed | Requirements | Last updated |",
      "| --- | ---: | --- | --- | --- |",
    );
    for (const stat of fileStats) {
      lines.push(
        `| \`${escapeTableCell(stat.fileName)}\` | ${stat.touches} | +${stat.additions} / -${stat.deletions} | ${stat.reqCodes.join(", ") || "-"} | ${stat.lastUpdatedAt.slice(0, 10)} |`,
      );
    }
    lines.push("");
  }

  lines.push(zh ? "## 按需求分组的变更摘要" : "## Changes by requirement", "");
  if (devlog.entries.length === 0) {
    lines.push(zh ? "暂无需求变更记录。" : "No changes recorded.", "");
  } else {
    for (const entry of devlog.entries) {
      const code = formatReqCode(entry.ordinal);
      lines.push(`### ${code} · ${entry.title}`, "");
      const touched = entry.touchedFiles ?? [];
      if (touched.length > 0) {
        lines.push(
          zh
            ? `- **修改文件**：${touched.map((f) => `\`${f}\``).join("、")}`
            : `- **Files changed** ${touched.map((f) => `\`${f}\``).join(", ")}`,
        );
      }
      if (entry.changes.length > 0) {
        for (const ch of entry.changes) {
          lines.push(`- ${ch}`);
        }
      } else {
        lines.push(`- ${entry.summary}`);
      }
      lines.push("");
    }
  }

  return lines.join("\n");
}

function renderPitfallsDoc(
  zh: boolean,
  devlog: PivotProjectDevlog,
  pitfalls: ReadonlyArray<PivotDevlogPitfall>,
): string {
  const lines: Array<string> = [
    DEVLOG_MANAGED_MARKER,
    zh
      ? `# ${devlog.projectName}: 踩坑与排错记录 (L1)`
      : `# ${devlog.projectName}: Troubleshooting (L1)`,
    "",
    zh
      ? `> 汇总项目级 pitfall 记忆与会话排错闭环（共 ${pitfalls.length} 条）。排查同类问题前优先检索本文件。`
      : `> Project and conversation troubleshooting notes (${pitfalls.length}). Check these notes before investigating similar issues.`,
    "",
  ];

  if (pitfalls.length === 0) {
    lines.push(zh ? "暂无踩坑记录。" : "No pitfalls recorded.", "");
    return lines.join("\n");
  }

  for (const pit of pitfalls) {
    lines.push(
      `### ${pit.title}`,
      "",
      zh
        ? `- **来源**：\`${pit.source}\` | **记录时间**：${pit.recordedAt.slice(0, 10)}${pit.threadId ? ` | **会话**：\`${pit.threadId}\`` : ""}`
        : `- **Source** \`${pit.source}\` | **Recorded** ${pit.recordedAt.slice(0, 10)}${pit.threadId ? ` | **Thread** \`${pit.threadId}\`` : ""}`,
      zh ? `- **现象/问题**：${pit.symptom}` : `- **Symptom** ${pit.symptom}`,
      zh ? `- **根因与解法**：${pit.resolution}` : `- **Root cause and fix** ${pit.resolution}`,
    );
    if (pit.files.length > 0) {
      lines.push(
        zh
          ? `- **相关文件**：${pit.files.map((f) => `\`${f}\``).join("、")}`
          : `- **Related files** ${pit.files.map((f) => `\`${f}\``).join(", ")}`,
      );
    }
    lines.push("");
  }

  return lines.join("\n");
}

function renderDecisionsDoc(
  zh: boolean,
  devlog: PivotProjectDevlog,
  decisions: ReadonlyArray<PivotMemoryItem>,
): string {
  const lines: Array<string> = [
    DEVLOG_MANAGED_MARKER,
    zh
      ? `# ${devlog.projectName}: 约束、决策与环境事实 (L1)`
      : `# ${devlog.projectName}: Constraints, decisions and environment (L1)`,
    "",
    zh
      ? `> 记录项目关联仓库路径、服务地址、架构决策与长期红线（共 ${decisions.length} 条有效记录，保留完整路径与 URL）。`
      : `> Repository paths, service URLs, decisions and constraints (${decisions.length} active records). Paths and URLs are preserved in full.`,
    "",
  ];

  if (decisions.length === 0) {
    lines.push(
      zh
        ? "暂无已激活的约束、决策或环境事实记录。"
        : "No active constraints, decisions or environment notes.",
      "",
    );
    return lines.join("\n");
  }

  for (const item of decisions) {
    lines.push(
      `### [${item.category}] ${item.title}`,
      "",
      zh
        ? `- **层级**：\`${item.tier}\` | **置顶**：${item.pinned ? "是" : "否"} | **记录日期**：${item.recordedAt.slice(0, 10)}`
        : `- **Level** \`${item.tier}\` | **Pinned** ${item.pinned ? "Yes" : "No"} | **Recorded** ${item.recordedAt.slice(0, 10)}`,
      zh ? `- **完整内容**：${item.content}` : `- **Content** ${item.content}`,
      "",
    );
  }

  return lines.join("\n");
}

function renderRequirementDetailDoc(
  zh: boolean,
  input: {
    readonly entry: PivotDevlogEntry;
    readonly fileChanges: ReadonlyArray<PivotDevlogFileChange>;
    readonly pitfalls: ReadonlyArray<PivotDevlogPitfall>;
  },
): string {
  const { entry, fileChanges, pitfalls } = input;
  const code = formatReqCode(entry.ordinal);
  const touched = entry.touchedFiles ?? [];
  const threadSet = new Set(entry.threadIds);

  const entryFileMap = new Map<string, { additions: number; deletions: number; touches: number }>();
  for (const fc of fileChanges) {
    if (!threadSet.has(fc.threadId)) continue;
    const prev = entryFileMap.get(fc.fileName) ?? { additions: 0, deletions: 0, touches: 0 };
    prev.additions += fc.additions;
    prev.deletions += fc.deletions;
    prev.touches += 1;
    entryFileMap.set(fc.fileName, prev);
  }

  const touchedSet = new Set(touched);
  const relatedPitfalls = pitfalls.filter(
    (p) =>
      (p.threadId !== null && threadSet.has(p.threadId)) || p.files.some((f) => touchedSet.has(f)),
  );

  const lines: Array<string> = [
    "---",
    `id: ${formatYamlString(code)}`,
    `entryId: ${formatYamlString(entry.id)}`,
    `ordinal: ${entry.ordinal}`,
    `title: ${formatYamlString(entry.title)}`,
    `status: ${formatYamlString(entry.status)}`,
    `firstRequestedAt: ${formatYamlString(entry.firstRequestedAt)}`,
    `lastUpdatedAt: ${formatYamlString(entry.lastUpdatedAt)}`,
    `threadIds: ${JSON.stringify(entry.threadIds)}`,
    `touchedFiles: ${JSON.stringify(touched)}`,
    "---",
    DEVLOG_MANAGED_MARKER,
    `# ${code} · ${entry.title}`,
    "",
    zh
      ? `> 返回索引：[INDEX.md](../INDEX.md) | 需求总表：[REQUIREMENTS.md](../REQUIREMENTS.md)`
      : `> Back to index [INDEX.md](../INDEX.md) | Requirements [REQUIREMENTS.md](../REQUIREMENTS.md)`,
    "",
    zh ? "## 需求概述" : "## Overview",
    "",
    entry.summary || entry.title,
    "",
    zh
      ? `- **状态**：${formatStatusLabel(zh, entry.status)}`
      : `- **Status** ${formatStatusLabel(zh, entry.status)}`,
    zh
      ? `- **首次提出**：${entry.firstRequestedAt}`
      : `- **First requested** ${entry.firstRequestedAt}`,
    zh ? `- **最近更新**：${entry.lastUpdatedAt}` : `- **Last updated** ${entry.lastUpdatedAt}`,
    zh
      ? `- **关联会话**：${entry.threadIds.map((id) => `\`${id}\``).join("、")}`
      : `- **Related threads** ${entry.threadIds.map((id) => `\`${id}\``).join(", ")}`,
    "",
  ];

  const subs = entry.subRequirements ?? [];
  if (subs.length > 0) {
    lines.push(zh ? "## 子需求拆解" : "## Subtasks", "");
    for (let i = 0; i < subs.length; i += 1) {
      const sub = subs[i]!;
      lines.push(
        `### ${entry.ordinal}.${i + 1} ${sub.title}`,
        "",
        zh ? `- **说明**：${sub.summary}` : `- **Description** ${sub.summary}`,
        zh
          ? `- **包含迭代**：${sub.iterationIds.map((id) => `\`${id}\``).join("、")}`
          : `- **Iterations** ${sub.iterationIds.map((id) => `\`${id}\``).join(", ")}`,
        "",
      );
    }
  }

  lines.push(zh ? "## 涉及修改的文件" : "## Files changed", "");
  if (entryFileMap.size > 0) {
    for (const [fileName, stat] of entryFileMap.entries()) {
      lines.push(
        zh
          ? `- \`${fileName}\`（修改 ${stat.touches} 次，+${stat.additions} / -${stat.deletions}）`
          : `- \`${fileName}\` (edits ${stat.touches}, +${stat.additions} / -${stat.deletions})`,
      );
    }
  } else if (touched.length > 0) {
    for (const fileName of touched) {
      lines.push(`- \`${fileName}\``);
    }
  } else {
    lines.push(
      zh
        ? "- 暂未记录结构化 `file_change`（详见下方迭代改动摘要）。"
        : "- No structured `file_change` events. See the iteration summaries below.",
    );
  }
  lines.push("");

  lines.push(zh ? "## 完整迭代记录" : "## Iteration history", "");
  for (let i = 0; i < entry.iterations.length; i += 1) {
    const iter = entry.iterations[i]!;
    const promptBody = iter.rawUserPrompt?.trim() || iter.userPrompt;
    lines.push(
      zh ? `### 迭代 ${i + 1}（${iter.createdAt}）` : `### Iteration ${i + 1} (${iter.createdAt})`,
      "",
      zh
        ? `- **会话**：${iter.threadTitle || iter.threadId}（\`${iter.threadId}\`）`
        : `- **Thread** ${iter.threadTitle || iter.threadId} (\`${iter.threadId}\`)`,
      zh ? `- **原始用户指令**：${promptBody}` : `- **Original request** ${promptBody}`,
      zh ? `- **改动摘要**：${iter.changeSummary}` : `- **Change summary** ${iter.changeSummary}`,
      "",
    );
  }

  if (relatedPitfalls.length > 0) {
    lines.push(zh ? "## 相关踩坑提醒" : "## Related pitfalls", "");
    for (const pit of relatedPitfalls) {
      lines.push(
        zh
          ? `- **${pit.title}**：${pit.symptom} → ${pit.resolution}`
          : `- **${pit.title}** ${pit.symptom} → ${pit.resolution}`,
      );
    }
    lines.push("");
  }

  return lines.join("\n");
}

export const materializeProjectLogDocs = Effect.fn("ProjectLogMaterializer.materialize")(
  function* (input: {
    readonly fs: FileSystem.FileSystem;
    readonly path: Path.Path;
    readonly locale?: string | undefined;
    readonly workspaceRoot: string;
    readonly devlog: PivotProjectDevlog;
    readonly projectMemories: ReadonlyArray<PivotMemoryItem>;
  }): Effect.fn.Return<PivotDevlogDocsExport | null> {
    const zh = (input.locale ?? "zh").startsWith("zh");
    const trimmedRoot = input.workspaceRoot.trim();
    if (!trimmedRoot) return null;

    const resolvedRoot = input.path.resolve(trimmedRoot);
    const rootStat = yield* input.fs.stat(resolvedRoot).pipe(Effect.orElseSucceed(() => null));
    if (!rootStat || rootStat.type !== "Directory") {
      return null;
    }

    const rootDir = input.path.join(resolvedRoot, "docs", "project-log");
    const reqDir = input.path.join(rootDir, "requirements");
    const makeDirOk = yield* input.fs.makeDirectory(reqDir, { recursive: true }).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
    if (!makeDirOk) return null;

    const fileChanges = input.devlog.fileChanges ?? [];
    const pitfalls = combinePitfalls(input.devlog.pitfalls ?? [], input.projectMemories);
    const fileStats = aggregateFileStats(fileChanges, input.devlog.entries);

    const decisions = input.projectMemories.filter(
      (m) =>
        m.status === "active" &&
        (m.category === "decision" || m.category === "constraint" || m.category === "fact"),
    );
    const linkedFacts = decisions.filter(
      (m) =>
        m.tier === "L2_project" &&
        (m.category === "fact" || m.pinned || /(?:\/|~\/|https?:\/\/|:\\)/i.test(m.content)),
    );

    const notesPath = input.path.join(rootDir, "NOTES.md");
    const hasNotesMd = yield* input.fs.exists(notesPath).pipe(Effect.orElseSucceed(() => false));

    const docsToWrite: Array<{ readonly filePath: string; readonly content: string }> = [
      {
        filePath: input.path.join(rootDir, "INDEX.md"),
        content: renderIndexDoc(zh, {
          devlog: input.devlog,
          linkedFacts,
          fileStats,
          pitfalls,
          decisionsCount: decisions.length,
          hasNotesMd,
        }),
      },
      {
        filePath: input.path.join(rootDir, "PROGRESS.md"),
        content: renderProgressDoc(zh, input.devlog),
      },
      {
        filePath: input.path.join(rootDir, "REQUIREMENTS.md"),
        content: renderRequirementsDoc(zh, input.devlog),
      },
      {
        filePath: input.path.join(rootDir, "CHANGES.md"),
        content: renderChangesDoc(zh, input.devlog, fileStats),
      },
      {
        filePath: input.path.join(rootDir, "PITFALLS.md"),
        content: renderPitfallsDoc(zh, input.devlog, pitfalls),
      },
      {
        filePath: input.path.join(rootDir, "DECISIONS.md"),
        content: renderDecisionsDoc(zh, input.devlog, decisions),
      },
    ];

    const expectedReqFiles = new Set<string>();
    for (const entry of input.devlog.entries) {
      const code = formatReqCode(entry.ordinal);
      const fileName = `${code}.md`;
      expectedReqFiles.add(fileName);
      docsToWrite.push({
        filePath: input.path.join(reqDir, fileName),
        content: renderRequirementDetailDoc(zh, {
          entry,
          fileChanges,
          pitfalls,
        }),
      });
    }

    const filesWritten: Array<string> = [];
    for (const doc of docsToWrite) {
      const wrote = yield* input.fs.writeFileString(doc.filePath, doc.content).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );
      if (wrote) {
        filesWritten.push(doc.filePath);
      }
    }

    // Safely remove obsolete managed REQ-NNN.md files without touching user-created markdown files.
    const existingReqFiles = yield* input.fs
      .readDirectory(reqDir)
      .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
    for (const fileName of existingReqFiles) {
      if (!fileName.endsWith(".md") || expectedReqFiles.has(fileName)) continue;
      const stalePath = input.path.join(reqDir, fileName);
      const raw = yield* input.fs.readFileString(stalePath).pipe(Effect.orElseSucceed(() => ""));
      if (raw.includes(DEVLOG_MANAGED_MARKER)) {
        yield* input.fs
          .remove(stalePath, { force: true })
          .pipe(Effect.orElseSucceed(() => undefined));
      }
    }

    return {
      rootDir,
      indexPath: input.path.join(rootDir, "INDEX.md"),
      filesWritten,
      updatedAt: input.devlog.updatedAt,
    };
  },
);

export const syncWorkspaceAgentsAndClaudeMd = Effect.fn(
  "ProjectLogMaterializer.syncWorkspaceAgentsAndClaudeMd",
)(function* (input: {
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly workspaceRoot: string;
  readonly projectRules: ReadonlyArray<PivotMemoryItem>;
  readonly hasProjectLogIndex: boolean;
}): Effect.fn.Return<{ readonly agentsPath: string; readonly claudePath: string } | null> {
  const trimmedRoot = input.workspaceRoot.trim();
  if (!trimmedRoot) return null;

  const resolvedRoot = input.path.resolve(trimmedRoot);
  const rootStat = yield* input.fs.stat(resolvedRoot).pipe(Effect.orElseSucceed(() => null));
  if (!rootStat || rootStat.type !== "Directory") {
    return null;
  }

  const agentsPath = input.path.join(resolvedRoot, "AGENTS.md");
  const existingAgents = (yield* input.fs
    .exists(agentsPath)
    .pipe(Effect.orElseSucceed(() => false)))
    ? yield* input.fs.readFileString(agentsPath).pipe(Effect.orElseSucceed(() => ""))
    : "# AGENTS.md\n";

  const activeL2 = input.projectRules.filter(
    (m) => m.status === "active" && m.tier === "L2_project",
  );
  const blockLines: Array<string> = [
    MANAGED_RULES_START,
    "## Pivot Unified Project Memory",
    ...(activeL2.length > 0
      ? activeL2.map((m) => `- **${m.title}**: ${m.content}`)
      : ["- (No active project constraints configured in Pivot Memory Hub yet)"]),
  ];

  if (input.hasProjectLogIndex) {
    blockLines.push(
      "",
      "## Project Log (Progressive Disclosure)",
      "- Read `docs/project-log/INDEX.md` first (L0 index) for current progress, linked repo paths, and key decisions.",
      "- Load only the relevant L1/L2 log on demand (`PROGRESS.md`, `REQUIREMENTS.md`, `CHANGES.md`, `PITFALLS.md`, `DECISIONS.md`, or `requirements/REQ-NNN.md`) to minimize context usage.",
    );
  }
  blockLines.push(MANAGED_RULES_END);

  const managedBlock = blockLines.join("\n");
  const blockPattern = new RegExp(`${MANAGED_RULES_START}[\\s\\S]*?${MANAGED_RULES_END}`, "m");
  const nextAgentsContent = blockPattern.test(existingAgents)
    ? existingAgents.replace(blockPattern, () => managedBlock)
    : `${existingAgents.trimEnd()}\n\n${managedBlock}\n`;

  const wroteAgents = yield* input.fs.writeFileString(agentsPath, nextAgentsContent).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
  if (!wroteAgents) return null;

  const claudePath = input.path.join(resolvedRoot, "CLAUDE.md");
  const claudeExists = yield* input.fs.exists(claudePath).pipe(Effect.orElseSucceed(() => false));
  if (!claudeExists) {
    yield* input.fs
      .writeFileString(claudePath, "@AGENTS.md\n")
      .pipe(Effect.orElseSucceed(() => undefined));
  } else {
    const existingClaude = yield* input.fs
      .readFileString(claudePath)
      .pipe(Effect.orElseSucceed(() => ""));
    if (!/(?:^|\s)@?AGENTS\.md(?:\s|$)/m.test(existingClaude)) {
      const nextClaude = existingClaude.trimEnd()
        ? `${existingClaude.trimEnd()}\n\n@AGENTS.md\n`
        : "@AGENTS.md\n";
      yield* input.fs
        .writeFileString(claudePath, nextClaude)
        .pipe(Effect.orElseSucceed(() => undefined));
    }
  }

  return { agentsPath, claudePath };
});
