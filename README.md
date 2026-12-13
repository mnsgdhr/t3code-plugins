![t3code-plugins. Pick a feature. Ask your agent to install it.](docs/images/t3code-plugins.svg)

[简体中文](README.zh-CN.md) · [Install with an agent](INSTALL.md) · [Screenshots](docs/gallery.md) · [What’s new vs upstream?](docs/upstream.md) · [Verification](docs/verification.md) · [Release notes](https://github.com/mnsgdhr/t3code-plugins/releases)

**Independent, unofficial source plugins for T3 Code v0.1.14.** No affiliation with or endorsement by T3 Tools, Inc. Early preview for a local source checkout. Many plugin controls are in Chinese.

# t3code-plugins · 14 unofficial plugins for T3 Code

## Let your agents review the same change

Ask Codex and Claude Code to investigate a regression. Give them the same thread, cap the discussion at two rounds, then ask a supervisor to summarize what they agree on and what still needs a test.

[![Select three agents, a supervisor and a discussion mode](docs/images/group-chat.png)](plugins/group-chat/)

**Copy this to your coding agent**

```text
Install only group-chat from https://github.com/mnsgdhr/t3code-plugins at v0.1.2.
Read INSTALL.md, use a separate upstream v0.1.14 source checkout, preview
the changes, install, verify and tell me how to start it and undo it.
Leave my installed app, data, credentials and provider accounts alone.
```

Replace `group-chat` with any ID below. For a first try without model calls, start with [Device Tree](plugins/sidebar/) or [Sketch Attachments](plugins/whiteboard/).

## Pick a plugin

| Plugin | What it does |
|---|---|
| [Agent Council](plugins/group-chat/) · `group-chat` | Ask 2–6 agents to review the same problem. A supervisor tracks new evidence and produces a Markdown report. |
| [Smart Router](plugins/smart-router/) · `smart-router` | Choose a model per turn with four tiers, reasoning controls and quota fallback. |
| [Device Tree](plugins/sidebar/) · `sidebar` | Browse Device → Agent → Project → Thread. Hide branches and bring them back. |
| [Project Timeline](plugins/devlog/) · `devlog` | Turn threads into an editable requirements timeline. Trace a change back to its conversation. |
| [Pivot Bot](plugins/bot/) · `bot` | Draft mail, check a calendar or hand a task to a connected device from one conversation. |
| [Memory & Skills](plugins/memory/) · `memory` | Review extracted lessons, recall project context and promote a useful note into a reusable skill. |
| [Code Hub](plugins/code-hub/) · `code-hub` | See which pull requests address which issues, including why they were linked. |
| [Sketch Attachments](plugins/whiteboard/) · `whiteboard` | Sketch a flow or layout beside the composer and send it as a PNG. |
| [Live Steps](plugins/checklist/) · `checklist` | Keep a live plan beside the composer as work moves from pending to done. |
| [Session Sync](plugins/session-sync/) · `session-sync` | Refresh external coding sessions on connect and every two minutes while visible. |
| [Provider Controls](plugins/provider-panel/) · `provider-panel` | Expand provider settings inline and find enabled instances first. |
| [Quota Alerts](plugins/usage-alerts/) · `usage-alerts` | Jump from an unavailable usage report to the provider that needs sign-in. |
| [Session Recovery](plugins/session-recovery/) · `session-recovery` | For a locked Codex thread, fork from the latest completed run when available. |
| [Desktop MCP](plugins/desktop-mcp/) · `desktop-mcp` | Expose four macOS tools for listing windows, inspecting UI, taking screenshots and acting. |

## What changed since last week?

The [Project Timeline](plugins/devlog/) groups conversation history into requirements. Select a card to revisit the thread behind it. The example shows five completed changes and one in progress.

[![Project history with six linked requirement cards](docs/images/devlog.png)](plugins/devlog/)

## Try one, keep the rest out

With Node, Git and [Vite+](https://viteplus.dev/) installed, run these commands from a new directory. The installer itself uses only Node built-ins and Git.

```sh
git clone --branch v0.1.2 --depth 1 https://github.com/mnsgdhr/t3code-plugins.git
git clone --branch v0.1.14 --depth 1 -c core.autocrlf=false https://github.com/pingdotgg/t3code.git host
node t3code-plugins/kit.mjs plan host sidebar
node t3code-plugins/kit.mjs install host sidebar
cd host
vp i --frozen-lockfile
vp run dev
```

Open the private pairing link printed in your terminal. Use the tree button above the thread list. Stop your dev process before removing the plugin with `node ../t3code-plugins/kit.mjs remove . sidebar` from the host directory.

These plugins modify the host source. They cannot be loaded into an installed desktop binary or the hosted web app. Some share code, account types and database migrations. See [installation, access and removal](INSTALL.md) before enabling history import, memory, connectors or desktop control.

## Help shape the next release

If a plugin saved you time, **star t3code-plugins** so you can find it again. A useful [bug report](https://github.com/mnsgdhr/t3code-plugins/issues/new/choose) includes the plugin ID and a small example we can reproduce. [Contributions](CONTRIBUTING.md) and English UI translations are welcome.

[MIT source license](LICENSE) · [Attribution](NOTICE.md) · [Security](SECURITY.md)
