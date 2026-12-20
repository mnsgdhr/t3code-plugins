# What each plugin adds to T3 Code

[Plugin catalog](../README.md) · [中文对照](#中文对照) · [Install](../INSTALL.md)

This comparison targets [upstream v0.1.16](https://github.com/pingdotgg/t3code/tree/64fe9a63cd58b36bf61ef950796c1a2f7fcfcbff). The middle column links to the upstream implementation. A new workflow can still use the existing provider, thread, permission or attachment system. These are independently selectable changes, and some share source files.

### New workflows and tools

| Plugin | Already in T3 Code | Added here |
|---|---|---|
| [smart-router](../plugins/smart-router/) | [Model picker](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/chat/ProviderModelPicker.tsx) | Classify each turn into four tiers, choose a model and retry on quota limits. |
| [devlog](../plugins/devlog/) | [Thread management](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/orchestration-v2/ThreadManagementService.ts) | Group work across threads into editable requirements on a timeline with links back to the conversations. |
| [memory](../plugins/memory/) | [Provider skills](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/provider/Drivers/ClaudeSkills.ts) | Extract project memories, review and recall them, then promote selected notes to skills. |
| [bot](../plugins/bot/) | [Task delegation](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/orchestration-v2/DelegatedTaskQuestionReactor.ts) | Use a personal assistant with connector setup, mail drafts, calendar queries and action approvals. |
| [cleanup-hub](../plugins/cleanup-hub/) | [Maintenance settings](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/settings/SettingsPanels.tsx) | Trace files to agent requests, preview cleanup and restore quarantined files. Delete rebuildable caches separately for inactive and active projects. |
| [group-chat](../plugins/group-chat/) | [Delegated tasks](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/orchestration-v2/DelegatedTaskQuestionReactor.ts) | Run a shared discussion with 2–6 agents, a supervisor, round limits and a Markdown transcript. |
| [whiteboard](../plugins/whiteboard/) | [Image attachments](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/chat/ComposerAttachmentStrip.tsx) | Draw shapes and annotations in the composer and send the result as a PNG attachment. |
| [desktop-mcp](../plugins/desktop-mcp/) | [Device tools for simulators and emulators](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/mcp/toolkits/device/tools.ts) | Add four macOS desktop tools for window discovery, UI inspection, screenshots and actions. Requires OS permissions. |

### Enhancements to existing features

| Plugin | Already in T3 Code | Added here |
|---|---|---|
| [sidebar](../plugins/sidebar/) | [Project grouping](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/sidebarProjectGrouping.ts) | Browse a Device → Agent → Project → Thread tree, hide and restore branches, and sync a selected scope manually. |
| [code-hub](../plugins/code-hub/) | [Issues and pull requests](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/issue/IssuesPage.tsx) | Compare PRs and issues side by side. Inspect evidence for a match, including closing references and branch names. |
| [checklist](../plugins/checklist/) | [Task list in thread details](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/chat/ThreadDetailsTasks.tsx) | Pin progress next to the composer. Expand, collapse or dismiss the current steps. |
| [session-sync](../plugins/session-sync/) | [External session importer](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/project/AgentSessionImporter.ts) | Refresh on connection and every two minutes while visible. Scheduled polling is opt-in, even with the tree installed. |
| [provider-panel](../plugins/provider-panel/) | [Provider settings](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/settings/ProviderSettingsPanel.tsx) | Expand settings inline, put enabled instances first and improve model refresh handling. |
| [usage-alerts](../plugins/usage-alerts/) | [Usage notices](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/usage/UsageLimitsPooled.tsx) | Link an actionable usage notice to the matching sign-in or setup page. |
| [session-recovery](../plugins/session-recovery/) | [Conversation forking](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/chat/useTimelineRewind.ts) | Offer a fork from the last completed run on an eligible Codex lock error. This action leaves the original lock alone. |

**Shared upstream fix.** T3 Code v0.1.16 already includes [T3 Code #49795](https://github.com/pingdotgg/t3code/pull/49795) to preserve history when a Codex rollout references an archived base. The [original importer](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/project/AgentSessionScanner.ts) and this fix come from upstream. Both plugins raise the per-transcript message cap from 200 to 1,000. [Lock detection](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts) also comes from upstream.

## 中文对照

对照版本为 [T3 Code v0.1.16](https://github.com/pingdotgg/t3code/tree/v0.1.16)。中间一列链接到原版对应源码。这里按用户操作区分新增模块与已有功能增强。插件可单独选择，部分实现共用代码。

### 新增模块与工具

| 插件 | 原版已有 | 插件增加 |
|---|---|---|
| [smart-router](../plugins/smart-router/README.zh-CN.md) | [模型选择器](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/chat/ProviderModelPicker.tsx) | 每轮按任务分四档，选择模型和思考强度，额度不足时切换。 |
| [devlog](../plugins/devlog/README.zh-CN.md) | [项目会话](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/orchestration-v2/ThreadManagementService.ts) | 跨会话整理需求卡片，按时间排列，可合并、拆分和回到原对话。 |
| [memory](../plugins/memory/README.zh-CN.md) | [服务商提供的技能](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/provider/Drivers/ClaudeSkills.ts) | 自动提取、审核和召回项目经验，把选中的记录转成技能。 |
| [bot](../plugins/bot/README.zh-CN.md) | [任务委派](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/orchestration-v2/DelegatedTaskQuestionReactor.ts) | 增加个人助理会话、应用连接器和操作确认，可起草邮件、查日历、派发任务。 |
| [cleanup-hub](../plugins/cleanup-hub/README.zh-CN.md) | [维护设置](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/settings/SettingsPanels.tsx) | 追溯文件来源，预演清理，还原隔离文件。闲置和活跃项目的缓存分开列出，删除后无法还原。 |
| [group-chat](../plugins/group-chat/README.zh-CN.md) | [子任务委派](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/orchestration-v2/DelegatedTaskQuestionReactor.ts) | 让 2–6 个 Agent 在同一讨论里按轮次发言，监督员汇总，支持导出 Markdown。 |
| [whiteboard](../plugins/whiteboard/README.zh-CN.md) | [图片附件](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/chat/ComposerAttachmentStrip.tsx) | 输入框内画图、加标注，生成 PNG 附件。 |
| [desktop-mcp](../plugins/desktop-mcp/README.zh-CN.md) | [模拟器设备工具](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/mcp/toolkits/device/tools.ts) | 新增四种 macOS 桌面工具，列窗口、检查界面、截图、操作。需要系统授权。 |

### 原有功能增强

| 插件 | 原版已有 | 插件增加 |
|---|---|---|
| [sidebar](../plugins/sidebar/README.zh-CN.md) | [项目分组](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/sidebarProjectGrouping.ts) | 按设备 → Agent → 项目 → 会话浏览，可隐藏、恢复和按层级手动同步。 |
| [code-hub](../plugins/code-hub/README.zh-CN.md) | [PR、Issue 页面及关联数据](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/issue/IssuesPage.tsx) | 集中对照 PR 与 Issue，展示关闭引用、分支名等匹配依据。 |
| [checklist](../plugins/checklist/README.zh-CN.md) | [会话详情里的任务清单](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/chat/ThreadDetailsTasks.tsx) | 把步骤进度放在输入框旁，可展开、收起和关闭。 |
| [session-sync](../plugins/session-sync/README.zh-CN.md) | [外部会话导入](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/project/AgentSessionImporter.ts) | 连接时同步，页面可见时每两分钟刷新。单装侧边栏不会开启定时刷新。 |
| [provider-panel](../plugins/provider-panel/README.zh-CN.md) | [服务商设置](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/settings/ProviderSettingsPanel.tsx) | 列表内展开设置，已启用实例优先，改进模型刷新失败处理。 |
| [usage-alerts](../plugins/usage-alerts/README.zh-CN.md) | [用量与异常提示](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/usage/UsageLimitsPooled.tsx) | 从需要处理的提示直接进入对应服务实例的登录或设置页。 |
| [session-recovery](../plugins/session-recovery/README.zh-CN.md) | [会话分叉及占用检测](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/chat/useTimelineRewind.ts) | 在 Codex 占用错误处提供入口，从最近完成的运行分叉，不解除原会话的锁。 |

**上游贡献**　侧边栏和自动同步共用[原版会话扫描器](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/project/AgentSessionScanner.ts)，官方版本已包含 [#49795](https://github.com/pingdotgg/t3code/pull/49795)，在 Codex 引用已归档的基础会话时保留历史。两个插件都把单份记录的导入消息上限从 200 提到 1,000。Codex 的[会话占用检测](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts)也来自上游。
