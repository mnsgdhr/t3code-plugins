# v0.1.8 · T3 Code v0.1.16

## Codex session import · Codex 会话导入

**Sidebar and Session Sync** now count a rewound Codex thread once. An older transcript no longer takes another slot in the 100-thread import. If the timestamps match, the importer uses the rewound transcript. This adapts [upstream #60071](https://github.com/pingdotgg/t3code/pull/60071) for T3 Code v0.1.16.

**Compatibility** · Install these 15 source plugins on a separate T3 Code **v0.1.16** checkout. On v0.1.17 or v0.1.18, the installer stops before writing files and prints a clone command. To upgrade, use a fresh checkout or remove the previous selection with its original installer.

**结构化侧边栏和会话同步**现在只统计一次回退过的 Codex 会话。旧记录不会再占用 100 个导入名额中的另一个。两份文件修改时间相同时，导入器选用回退后的记录。

**兼容范围** · 15 个源码插件仍需安装在单独的 T3 Code **v0.1.16** 副本中。遇到 v0.1.17 或 v0.1.18 时，安装器会在写入前停止，并提示如何克隆兼容版本。升级时请使用新副本，或用原版本的安装器卸载旧插件。

[Install](https://github.com/mnsgdhr/t3code-plugins/blob/v0.1.8/INSTALL.md) · [中文安装说明](https://github.com/mnsgdhr/t3code-plugins/blob/v0.1.8/INSTALL.md#中文安装说明) · [Verification](https://github.com/mnsgdhr/t3code-plugins/blob/v0.1.8/docs/verification.md)

# v0.1.7 · T3 Code v0.1.16

## Cleanup Hub · 清理中心

A trace file, a backup and a client delivery can all look temporary. Open **Cleanup Hub → Scan Projects** to see which request produced a file, when it was last modified and why it was flagged. **Ask Project Agent** can check code references and recent commits. Pin a file to keep it.

- **Preview** leaves project files in place. Scheduled sweeps default to preview.
- **Quarantine** moves files out of the project. Restore them before expiry, 7 days by default. A name conflict preserves both copies.
- **Cache deletion and purge are permanent.** Quarantined files still occupy space. Check inactive projects first and verify the rebuild command before deleting a cache directory.

[Cleanup walkthrough](https://github.com/mnsgdhr/t3code-plugins/blob/v0.1.7/plugins/cleanup-hub/README.md) · [Install](https://github.com/mnsgdhr/t3code-plugins/blob/v0.1.7/INSTALL.md) · [Verification](https://github.com/mnsgdhr/t3code-plugins/blob/v0.1.7/docs/verification.md)

临时日志、回滚备份和交付文件可能放在同一个目录里。打开**清理中心 → 扫描项目**，查看文件对应的请求、最近修改时间和判定理由。还拿不准时，点「问项目 Agent」检查代码引用和近期提交。重要文件可以永久固定。

- **试扫预览**保留原文件。定时任务默认只做预演。
- **隔离区**默认保留文件 7 天。到期前可以还原。原路径已有同名文件时，会另存一份。
- **删除缓存和彻底清除无法撤销。** 隔离文件仍占磁盘空间。急需腾出空间时，先看闲置项目，确认能重建后再删除缓存目录。

[中文操作示例](https://github.com/mnsgdhr/t3code-plugins/blob/v0.1.7/plugins/cleanup-hub/README.zh-CN.md) · [安装和升级](https://github.com/mnsgdhr/t3code-plugins/blob/v0.1.7/INSTALL.md#中文安装说明)

## Other updates · 其他更新

- Incremental scans reuse prior decisions and limit model triage to six candidates per scan. Git checks now look for nested repositories. The cleanup header accommodates Windows title bars.
- Provider setup links retain the environment and target instance where available in the model picker, group chat and assistant.
- 增量扫描复用已有判断，每轮最多选 6 项交给模型初筛。Git 检查覆盖嵌套仓库。清理页面为 Windows 标题栏预留空间。
- 模型选择器、群聊和助理跳转到服务商设置时，会保留当前环境和可确定的实例。

**Compatibility** · 15 selectable source plugins for T3 Code v0.1.16. Use a fresh checkout or remove the previous selection with its original installer. Scans can read session history and use model quota.

**兼容范围** · 共 15 个可单独安装的源码插件，首次安装需要 T3 Code v0.1.16。升级请使用新副本，或先用原安装器卸载旧版。扫描可能读取会话历史并消耗模型额度。

# v0.1.6 · T3 Code v0.1.16

All 14 source plugins now target [T3 Code v0.1.16](https://github.com/pingdotgg/t3code/releases/tag/v0.1.16). The installer checks the exact upstream commit. This release adapts to thread groups, the new speech controls, service wiring and the upstream session importer. Archived Codex history now uses the fix included in T3 Code.

Use a fresh checkout or remove the old selection with its original installer before upgrading the host. Keep your local edits and installer lock. If you stay on T3 Code v0.1.14, use [v0.1.5](https://github.com/mnsgdhr/t3code-plugins/releases/tag/v0.1.5).

[Install](https://github.com/mnsgdhr/t3code-plugins/blob/v0.1.6/INSTALL.md) · [中文安装说明](https://github.com/mnsgdhr/t3code-plugins/blob/v0.1.6/INSTALL.md#中文安装说明) · [Verification](https://github.com/mnsgdhr/t3code-plugins/blob/v0.1.6/docs/verification.md)

# v0.1.5 · Bilingual project logs and group reports

- Project Timeline exports now follow the interface language when you open or sync the timeline. This includes the index, five topic files and per-requirement histories. Original text, paths, IDs and manual notes stay intact.
- Group Chat now asks members and supervisors to follow the language requested in the topic, including the verdict and final report. The author label follows the interface.
- Tested against T3 Code v0.1.14 with real Codex models for discussions and routing, plus a Web export round trip in English and Simplified Chinese. The router used built-in rules with no local Qwen weights.

[Verification and limits](https://github.com/mnsgdhr/t3code-plugins/blob/v0.1.5/docs/verification.md) · [Installation and upgrade](https://github.com/mnsgdhr/t3code-plugins/blob/v0.1.5/INSTALL.md)

# v0.1.4 · Standalone Smart Router settings

- Smart Router now shows its settings when installed without Provider Controls. The five featured plugins work together without adding a sixth plugin.
- New group chats use the interface language in the sidebar, chat picker and panel tab. Existing messages retain their original text.
- Use a clean upstream v0.1.14 checkout or uninstall the previous selection with its matching installer first. [Upgrade instructions](INSTALL.md)

# v0.1.3 · English and Simplified Chinese

- Switch the plugin controls between English and Simplified Chinese in T3 Code’s language settings. The installer includes the translations for your selection.
- Browse an [English gallery](docs/gallery.md) or [简体中文图集](docs/gallery.zh-CN.md). Both include nine screenshots and five demos. All 14 plugin guides have separate English and Chinese pages.
- Use a fresh T3 Code v0.1.14 checkout for this release, or remove the previous selection with its original installer before upgrading. [Installation guide](INSTALL.md)

# v0.1.2 · What each plugin adds

- [Compare all 14 plugins with the upstream source](docs/upstream.md), including the shared Codex import fix from upstream.
- Use t3code-plugins throughout the guides, release headings and new install lock names.
- Keep previous installations working. No changes to the plugin payloads.

# v0.1.1 · New repository address

t3code-plugins now lives at [mnsgdhr/t3code-plugins](https://github.com/mnsgdhr/t3code-plugins). Updated the bilingual guides and agent instructions. All 14 plugin implementations, host compatibility and installed file hashes are unchanged. Existing users do not need to reinstall.

# v0.1.0 · First source preview

- Fourteen individually selectable plugins, starting with Agent Council, Smart Router, Device Tree, Project Timeline and Pivot Bot.
- Keep the standard sidebar initially. Switch to the device tree from the header. Session polling and desktop MCP tools are separate opt-ins.
- Pivot Bot starts in supervised mode for new preferences. An existing saved choice is respected.
- Installer with preview, hash checks, repeatable composition and source removal.
- [Screenshots](docs/gallery.md), [install guide](INSTALL.md) and [verification limits](docs/verification.md).
