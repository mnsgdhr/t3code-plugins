![t3code-plugins. Pick a feature. Ask your agent to install it.](docs/images/en/t3code-plugins.svg)

[简体中文](README.zh-CN.md) · [Find a plugin by task](plugins/) · [Install with an agent](INSTALL.md) · [Gallery](docs/gallery.md) · [What’s new vs upstream?](docs/upstream.md) · [Verification](docs/verification.md) · [Release notes](https://github.com/mnsgdhr/t3code-plugins/releases)

**Independent, unofficial source plugins for T3 Code v0.1.16.** No affiliation with or endorsement by T3 Tools, Inc. Early preview for a local source checkout. Choose English or Simplified Chinese in T3 Code’s language settings.

**Already on T3 Code v0.1.17 or later?** The v0.1.8 installer requires v0.1.16 for a first install. [Clone it in a separate folder](#manual-install) and keep your current checkout unchanged.

<a id="pick-a-plugin"></a>

# t3code-plugins · 8 new features and 7 upstream enhancements

**Featured plugins**　[Cleanup Hub](#cleanup-hub) · [Agent Council](#group-chat) · [Smart Router](#smart-router) · [Device Tree](#sidebar) · [Project Timeline](#devlog) · [Memory & Skills](#memory) · [9 more plugins](#more)

Tried a plugin? [Report installs and real use](https://github.com/mnsgdhr/t3code-plugins/issues/new?template=usage.yml) (optional, public GitHub account and choices). [Check locally first](INSTALL.md#usage-feedback).

<a id="cleanup-hub"></a>

## New · [Cleanup Hub](plugins/cleanup-hub/) · `cleanup-hub`

**Is that ZIP a temporary backup or the only copy you sent a client?** Expand a file group to check its size, modification time and the request behind it. If you’re unsure, choose **Ask Project Agent**. It can check code references and recent commits before recommending what to keep.

| What you need | What to do |
| --- | --- |
| See what qualifies | Choose **Preview Sweep**. Files stay in place. |
| Test without a file | Move it to quarantine for **7 days** by default. Restore saves a separate copy if the original name is taken. |
| Reclaim space now | Check inactive projects for `node_modules` or `.venv`. **Deleting a cache removes the whole directory and bypasses quarantine.** Verify you can rebuild it first. |

Quarantined files still take up space. Pin files you want to keep. [Walk through a cleanup, automatic sweeps and recovery →](plugins/cleanup-hub/)

<p align="center">
  <img src="docs/images/en/cleanup-hub.gif" alt="Scan a project, quarantine one log from the review queue and restore it from quarantine">
</p>

Scan two logs, move only the 860 KB `render-preview.log` to quarantine, then restore it to its original path. The second log stays in place.

<details>
<summary>Screenshot · Two logs in the review queue with separate actions for each file</summary>

![Two logs in the review queue with separate actions for each file](docs/images/en/cleanup-hub.png)

Recorded in Chromium with only Cleanup Hub installed on T3 Code v0.1.16. The restored test file matched the original byte for byte. We highlighted the pointer and shortened waits.

</details>

Copy this prompt to your coding agent or [preview the changes yourself](#manual-install). Each featured demo below has its own install prompt.

```text
Install only cleanup-hub from https://github.com/mnsgdhr/t3code-plugins at v0.1.8.
Read INSTALL.md, use a separate upstream v0.1.16 source checkout, preview
the changes, install, verify and tell me how to start it and undo it.
Leave my installed app, data, credentials and provider accounts alone.
```

Recorded in Chromium with sample data and scripted replies. [Browse stills without animation](docs/gallery.md).

<a id="group-chat"></a>

## 01　[Agent Council](plugins/group-chat/)

**New feature** · `group-chat`

How would three agents prevent duplicate payments? Give 2–6 agents the same problem, choose a supervisor and limit the number of rounds. Export the discussion as Markdown.

<p align="center">
  <img src="docs/images/en/group-chat.gif" alt="Switch models, set a six-round limit and inspect the example discussion.">
</p>

Switch models, set a six-round limit and inspect the example discussion.

<details>
<summary>Install only group-chat · Copy the agent prompt</summary>

```text
Install only group-chat from https://github.com/mnsgdhr/t3code-plugins at v0.1.8.
Read INSTALL.md, use a separate upstream v0.1.16 source checkout, preview
the changes, install, verify and tell me how to start it and undo it.
Leave my installed app, data, credentials and provider accounts alone.
```

</details>

<details>
<summary>Screenshot · Three agents review webhook retries</summary>

![Three agents review webhook retries](docs/images/en/group-chat.png)

</details>

<a id="smart-router"></a>

## 02　[Smart Router](plugins/smart-router/)

**New feature** · `smart-router`

Keep a small model for routine edits and a stronger one for architecture reviews. The router picks a tier each turn. Set primary and backup models, reasoning effort and quota fallback.

<p align="center">
  <img src="docs/images/en/smart-router.gif" alt="Change a tier’s model and reasoning effort, then restore recommendations.">
</p>

Change a tier’s model and reasoning effort, then restore recommendations.

<details>
<summary>Install only smart-router · Copy the agent prompt</summary>

```text
Install only smart-router from https://github.com/mnsgdhr/t3code-plugins at v0.1.8.
Read INSTALL.md, use a separate upstream v0.1.16 source checkout, preview
the changes, install, verify and tell me how to start it and undo it.
Leave my installed app, data, credentials and provider accounts alone.
```

</details>

<details>
<summary>Screenshot · Routing rules and automatic escalation</summary>

![Routing rules and automatic escalation](docs/images/en/smart-router.png)

</details>

<a id="sidebar"></a>

## 03　[Device Tree](plugins/sidebar/)

**Upstream enhancement** · `sidebar`

T3 Code groups projects by repository or path. This view adds **Device → Agent → Project → Thread** so you can find a local review while a build runs on another machine.

<p align="center">
  <img src="docs/images/en/sidebar.gif" alt="Collapse a project, an agent and a machine, then reopen each level.">
</p>

Collapse a project, an agent and a machine, then reopen each level.

<details>
<summary>Install only sidebar · Copy the agent prompt</summary>

```text
Install only sidebar from https://github.com/mnsgdhr/t3code-plugins at v0.1.8.
Read INSTALL.md, use a separate upstream v0.1.16 source checkout, preview
the changes, install, verify and tell me how to start it and undo it.
Leave my installed app, data, credentials and provider accounts alone.
```

</details>

<details>
<summary>Screenshot · Two machines with project and thread branches</summary>

![Two machines with project and thread branches](docs/images/en/sidebar.png)

</details>

<a id="devlog"></a>

## 04　[Project Timeline](plugins/devlog/)

**New feature** · `devlog`

Follow a checkout feature from its first request to rollout. Group related conversations into requirement cards, inspect the steps and jump back to the source thread.

<p align="center">
  <img src="docs/images/en/devlog.gif" alt="Hover over three cards to inspect verification, retries and release steps.">
</p>

Why did `src/webhook.ts` change twice? [Open the exported Markdown](docs/examples/devlog/en/CHANGES.md) to trace both edits to their requirements. The example uses sample checkout data.

<details>
<summary>Install only devlog · Copy the agent prompt</summary>

```text
Install only devlog from https://github.com/mnsgdhr/t3code-plugins at v0.1.8.
Read INSTALL.md, use a separate upstream v0.1.16 source checkout, preview
the changes, install, verify and tell me how to start it and undo it.
Leave my installed app, data, credentials and provider accounts alone.
```

</details>

<details>
<summary>Screenshot · Six requirements on a checkout timeline</summary>

![Six requirements on a checkout timeline](docs/images/en/devlog.png)

</details>

<a id="memory"></a>

## 05　[Memory & Skills](plugins/memory/)

**New feature** · `memory`

Find the fix for a recurring webhook failure across past threads. Review extracted notes, recall relevant context and turn a proven fix into a reusable skill.

<p align="center">
  <img src="docs/images/en/memory.gif" alt="Filter by Payments and project knowledge, then switch to Deploy.">
</p>

Filter by Payments and project knowledge, then switch to Deploy.

<details>
<summary>Install only memory · Copy the agent prompt</summary>

```text
Install only memory from https://github.com/mnsgdhr/t3code-plugins at v0.1.8.
Read INSTALL.md, use a separate upstream v0.1.16 source checkout, preview
the changes, install, verify and tell me how to start it and undo it.
Leave my installed app, data, credentials and provider accounts alone.
```

</details>

<details>
<summary>Screenshot · A saved fix with the option to create a skill</summary>

![A saved fix with the option to create a skill](docs/images/en/memory.png)

</details>

<a id="more"></a>

## 9 more plugins

### New features · 3

| Plugin | What it adds |
|---|---|
| [Pivot Bot](plugins/bot/) · `bot` | Draft mail, check a calendar or hand a task to a connected device from one conversation. |
| [Sketch Attachments](plugins/whiteboard/) · `whiteboard` | Sketch a flow or layout beside the composer and send it as a PNG. |
| [Desktop MCP](plugins/desktop-mcp/) · `desktop-mcp` | Expose four macOS tools for listing windows, inspecting UI, taking screenshots and acting. |

### Upstream enhancements · 6

| Plugin | What it adds |
|---|---|
| [Code Hub](plugins/code-hub/) · `code-hub` | Compare existing PRs and issues in one view and see the evidence behind each match. |
| [Live Steps](plugins/checklist/) · `checklist` | Show the existing task list next to the composer and follow the current step. |
| [Session Sync](plugins/session-sync/) · `session-sync` | Refresh external session imports on connection and every two minutes while the page is visible. |
| [Provider Controls](plugins/provider-panel/) · `provider-panel` | Expand provider settings inline and put enabled instances first. |
| [Quota Alerts](plugins/usage-alerts/) · `usage-alerts` | Jump from a usage warning to the affected account’s sign-in or setup page. |
| [Session Recovery](plugins/session-recovery/) · `session-recovery` | Fork from the last completed run directly from a Codex lock error. |

<a id="manual-install"></a>

## Preview and install Cleanup Hub

Start in an empty directory with Git and Node.js 22 or newer. The preview lists the files that `cleanup-hub` would change. It leaves the host checkout untouched.

```sh
git clone --branch v0.1.8 --depth 1 https://github.com/mnsgdhr/t3code-plugins.git
git clone --branch v0.1.16 --depth 1 -c core.autocrlf=false -c core.longpaths=true https://github.com/pingdotgg/t3code.git host
node t3code-plugins/kit.mjs plan host cleanup-hub
```

Review the preview, then install and check the result.

```sh
node t3code-plugins/kit.mjs install host cleanup-hub
node t3code-plugins/kit.mjs status host
```

For this fresh install, `status` should exit successfully and show the following result.

```json
{ "plugins": ["cleanup-hub"], "changes": [] }
```

Check both fields. `plugins` lists installed IDs. An empty `changes` means the files match. A clean checkout with no plugins also shows `"changes": []`.

To start T3 Code v0.1.16, run [Vite+](https://viteplus.dev/) inside `host`. It selects Node.js 26.14.0 from the host’s `package.json`.

```sh
cd host
vp i --frozen-lockfile
vp run dev
```

Open the private pairing link from your terminal. Open **Cleanup Hub** in the sidebar. Use a disposable project for your first preview. Scans can read session records and use model quota.

**Optional · Check your install locally.** After a successful install, run this from `host` before removing the plugin. It prints a [feedback draft](INSTALL.md#usage-feedback) and sends nothing.

```sh
node ../t3code-plugins/usage.mjs .
```

Only installed plugins are preselected. A demo does not count as real use. Submit the draft yourself only if you want to share your GitHub account and choices publicly. Skip development and test installs.

To remove the plugin, stop the dev server and run this from `host`. Restore any quarantined files you need before removal.

```sh
node ../t3code-plugins/kit.mjs remove . cleanup-hub
```

These plugins modify the host source. They cannot be loaded into an installed desktop binary or the hosted web app. Some share code, account types and database migrations. See [installation, access and removal](INSTALL.md) before enabling history import, memory, connectors or desktop control.

## Help shape the next release

If a plugin saved you time, **star t3code-plugins** so you can find it again. A useful [bug report](https://github.com/mnsgdhr/t3code-plugins/issues/new/choose) includes the plugin ID and a small example we can reproduce. [Contributions](CONTRIBUTING.md) and feedback on translations are welcome.

[MIT source license](LICENSE) · [Attribution](NOTICE.md) · [Security](SECURITY.md)
