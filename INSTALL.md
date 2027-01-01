# Install one plugin with a coding agent

[Catalog](README.md) · [中文](#中文安装说明) · [Verification](docs/verification.md)

## Scope

Use a trusted development machine. Git, Node 22+ for the installer and Vite+ with the host’s pinned Node version are required. The tested pairing is t3code-plugins v0.1.8 and [upstream v0.1.16](https://github.com/pingdotgg/t3code/tree/64fe9a63cd58b36bf61ef950796c1a2f7fcfcbff). A fresh host checkout also works when you already have a desktop app. Leave installed apps, other checkouts, live data, accounts and shell profiles untouched.

For T3 Code v0.1.14, use [the v0.1.5 instructions](https://github.com/mnsgdhr/t3code-plugins/blob/v0.1.5/INSTALL.md).

Keep the generated `.t3code-plugins.json` and use the same release for removal. To upgrade from v0.1.0–v0.1.7, install in a fresh source checkout or remove plugins with the original release first. Preserve any local edits. Never delete the lock to bypass a conflict.

## Interface language

Choose English or Simplified Chinese in T3 Code’s language settings. The installer includes Chinese translations for the selected plugins. No translation service or catalog generation is required. User content, model output and server diagnostics can follow a different language. The external account authorization result uses the browser’s preferred language.

## Agent checklist

1. Read the requested plugin’s README. Explain its data access before running it. Only select the requested IDs. Do not enable accounts, network exposure, model downloads or OS permissions as part of installation.
2. Use an empty parent directory for the two clones below. If either destination exists, choose unused paths or reuse an explicitly selected compatible checkout. Never reset user files. Inspect the installer and manifest before running commands.
3. Preview the file changes. Replace `group-chat` with the requested ID. Multiple IDs can be separated by spaces.

```sh
git clone --branch v0.1.8 --depth 1 https://github.com/mnsgdhr/t3code-plugins.git
git clone --branch v0.1.16 --depth 1 -c core.autocrlf=false -c core.longpaths=true https://github.com/pingdotgg/t3code.git host
node t3code-plugins/kit.mjs list
node t3code-plugins/kit.mjs plan host group-chat
```

Review the plan. If the selection and files look right, install the same IDs from the same directory.

```sh
node t3code-plugins/kit.mjs install host group-chat
node t3code-plugins/kit.mjs status host
git -C host status --short
git -C host diff --check
```

4. Read the diff and new files. Check that `status` succeeds, `plugins` includes each requested ID and `changes` is empty. An empty `plugins` list means nothing is installed. The host and server must use the same selection. Start the isolated local development app only if requested.

```sh
cd host
vp i --frozen-lockfile
vp run dev
```

Open the pairing link locally. Keep it private. Never start against live userdata, set VITE_HTTP_URL or VITE_WS_URL, or stop a different server. For a build check without starting a server run `vp run build` in `host/apps/web` after installing dependencies. Return the host path, IDs, checks, entry point and removal command. Avoid real prompts and paid calls during setup.

## Change or remove

Stop the development process you started. From the parent of both clones use the same release and the same checkout. Run only the block you need.

**Add sidebar and keep group-chat · 增装侧边栏，保留群聊**

```sh
node t3code-plugins/kit.mjs install host sidebar
node t3code-plugins/kit.mjs status host
```

**Remove only sidebar · 仅卸载侧边栏**

```sh
node t3code-plugins/kit.mjs remove host sidebar
node t3code-plugins/kit.mjs status host
```

**Remove only group-chat · 仅卸载群聊**

```sh
node t3code-plugins/kit.mjs remove host group-chat
```

`install` adds IDs. `set` replaces the selection. `plan` previews additions without writing. Keep the existing installer lock file with the host changes until the last plugin is removed. Files are checked against the base or the last rendered hashes. A conflict stops installation before writes. Save local edits separately and use another fresh checkout if necessary. Prefer a fresh pair of clones for upgrades. No in-place migration from another release is promised.

Removal restores managed source files. It does not erase databases, imported sessions, generated documents, model downloads, browser storage, access grants, dependencies or build output. Disconnect integrations and revoke permissions separately. Use a separate profile for each installation.

## Permission guide

- **[Cleanup Hub](plugins/cleanup-hub/)** scans project paths and session history on the selected server. Model analysis may send project context to a provider. Scheduled cleanup defaults to preview. Manual cache deletion and purge are permanent. Restore files you need before uninstalling.
- **History and context** — session-sync imports eligible histories automatically. sidebar permits scoped manual imports. memory can extract after runs, read skills and inject recalled content. devlog reads project activity and can export Markdown. Keep sensitive projects out of the test profile.
- **Models** — smart-router can change provider selection and fall back to another account. Council can send context and attachments to several providers. Quota and billing follow your accounts.
- **Actions** — bot can use connectors, dispatch tasks and invoke browser or desktop helpers. Start supervised. Some modes allow automatic actions. desktop-mcp exposes macOS desktop tools to MCP callers independently of bot. Only use trusted callers and accounts.
- **Shared code** — server plugins that store state use a shared migration ledger. Shared types, storage helpers, routing utilities and drawing components can be installed without enabling their other plugins. Each plugin acts with host privileges. Review permissions before connecting a remote client.

## 中文安装说明

仍在使用 T3 Code v0.1.14 的用户请按 [插件 v0.1.5 安装说明](https://github.com/mnsgdhr/t3code-plugins/blob/v0.1.5/INSTALL.md) 操作。

让 Agent 在空目录按[克隆和预览命令](#agent-checklist)克隆两个指定版本，替换插件 ID 后先预览文件清单。确认无误，再执行安装命令。检查 `status` 是否成功退出。

确认 `plugins` 包含每个指定的插件 ID，且 `changes` 为空。若 `plugins` 为空，说明还没有安装插件。

增删插件时，回到两个仓库的共同上级目录，只复制[对应操作](#change-or-remove)的命令。安装器只需要 Git 和 Node 22+，运行宿主还需要 Vite+。第一次安装固定为上游 v0.1.16，已有应用无需卸载。保留安装器生成的 `.t3code-plugins.json`，用同一版本的安装器增删插件。从 v0.1.0 至 v0.1.7 升级时，请使用新副本，或先用原版本卸载。遇到本地修改冲突请另外建干净副本，切勿覆盖自己的改动。

从 `host` 目录执行 `vp i --frozen-lockfile` 和 `vp run dev`，在本机打开终端打印的配对链接，不要分享链接。只需检查构建时，在安装依赖后从 `host/apps/web` 执行 `vp run build`。变更前先停掉自己启动的开发进程。移除插件仅还原源码，不删除导入历史、数据库、下载模型或外部授权。

### 权限说明

[清理中心](plugins/cleanup-hub/README.zh-CN.md)会扫描所选设备的项目和会话历史。模型分析可能向服务商发送项目上下文。定时任务默认预演，手动删除缓存和彻底清除会立即生效，无法撤销。卸载前请还原需要的文件。

自动同步会导入会话，记忆会影响模型输入，路由和群聊可能调用多个模型。Bot 可以派发任务或执行操作，建议先用监督模式。桌面 MCP 会向调用方提供 macOS 桌面操作能力，务必限于可信环境。请逐个阅读插件说明。

在 T3 Code 的语言设置中选择简体中文或英文。安装器会一并写入所选插件的中文翻译，无需额外生成语言包。用户内容、模型回复和服务端诊断可能使用其他语言。授权结果页跟随浏览器首选语言。

<a id="usage-feedback"></a>

## Optional public feedback · 自愿公开反馈

[Choose plugins on GitHub / 在 GitHub 勾选插件](https://github.com/mnsgdhr/t3code-plugins/issues/new?template=usage.yml)

Only report successful installs and plugins you used to complete real work. Skip CI, demos and development tests. GitHub publishes your account and choices. We count distinct accounts across open and closed reports. Edit your report to update it. Uncheck the confirmation to withdraw from future counts. This does not erase public history.

只反馈安装成功的插件。完成过实际任务才算使用。请排除 CI、演示和开发测试。GitHub 会公开账号和选项。统计包含已关闭的反馈，按账号去重。可编辑原反馈更新选项。取消确认勾选后，后续统计会排除该条反馈，公开历史仍会保留。

The local check prints a draft link without sending anything. If the original installer lacks [usage.mjs](https://github.com/mnsgdhr/t3code-plugins/blob/main/usage.mjs), save it beside the original `kit.mjs`. Choose **one** command based on your current directory.

本机核验只打印草稿链接，不发送数据。若原安装器缺少 [usage.mjs](https://github.com/mnsgdhr/t3code-plugins/blob/main/usage.mjs)，请将它保存到原 `kit.mjs` 旁。根据当前目录**任选一条**命令。

**Inside `host` after startup · 已按首页步骤进入 `host`**

```sh
node ../t3code-plugins/usage.mjs .
```

**From the parent of both clones · 在两个仓库的共同上级目录**

```sh
node t3code-plugins/usage.mjs host
```

The draft selects installed plugins only. Under **Used**, change `[ ]` to `[x]` only for plugins you actually used. Leave that section unchecked for installation alone. Check **Confirmation** yourself before submitting. Unconfirmed reports do not count. Agents must never submit on your behalf.

草稿只预选已安装的插件。在**实际使用**一栏，仅将用过的插件从 `[ ]` 改为 `[x]`。只反馈安装时请留空。提交前请亲自勾选最后的**确认**项。未确认的反馈不计入统计。禁止 Agent 代交。
