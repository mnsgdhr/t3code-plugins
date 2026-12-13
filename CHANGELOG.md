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
