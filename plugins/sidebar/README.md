[t3code-plugins](../../README.md) · [简体中文](README.zh-CN.md)

# Device Tree

Browse Device → Agent → Project → Thread. Hide branches and bring them back.

**Upstream enhancement**　[GIF demo](../../docs/images/en/sidebar.gif)

![Two machines with project and thread branches · sample data](../../docs/images/en/sidebar.png)

## Upstream comparison

T3 Code v0.1.16 already has [project grouping](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/sidebarProjectGrouping.ts). Browse a Device → Agent → Project → Thread tree, hide and restore branches, and sync a selected scope manually.

After a Codex rewind, the importer counts the thread once and selects the rewound transcript, even if both files have the same modification time. Older copies no longer use extra import slots.

## Try it

Click the tree switch above the thread list. Expand a device and agent, collapse a project, then try Show hidden items. The normal list stays the initial view. The refresh action imports selected external sessions on demand. Add session-sync only for background imports.

## Access and limits

Visibility is a local preference. Manual imports can copy external agent history into the host database.

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.8. Install only `sidebar` in a separate v0.1.16 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

Follow the [installation guide](../../INSTALL.md#agent-checklist) to clone both repositories. Run these commands from the folder containing `t3code-plugins` and `host`. Preview the changes first.

```sh
node t3code-plugins/kit.mjs plan host sidebar
```

Review the plan. Install and check the result from the same directory.

```sh
node t3code-plugins/kit.mjs install host sidebar
node t3code-plugins/kit.mjs status host
```

Check that `plugins` includes `sidebar` and `changes` is empty before starting the development app.

To uninstall, stop the dev server and return to the folder containing both repositories.

```sh
node t3code-plugins/kit.mjs remove host sidebar
```
