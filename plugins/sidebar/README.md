[t3code-plugins](../../README.md) · [简体中文](README.zh-CN.md)

# Device Tree

Browse Device → Agent → Project → Thread. Hide branches and bring them back.

**Upstream enhancement**　[GIF demo](../../docs/images/en/sidebar.gif)

![Two machines with project and thread branches · sample data](../../docs/images/en/sidebar.png)

## Upstream comparison

T3 Code v0.1.14 already has [project grouping](https://github.com/pingdotgg/t3code/blob/v0.1.14/apps/web/src/sidebarProjectGrouping.ts). Browse a Device → Agent → Project → Thread tree, hide and restore branches, and sync a selected scope manually.

## Try it

Click the tree switch above the thread list. Expand a device and agent, collapse a project, then try Show hidden items. The normal list stays the initial view. The refresh action imports selected external sessions on demand. Add session-sync only for background imports.

## Access and limits

Visibility is a local preference. Manual imports can copy external agent history into the host database.

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.3. Install only `sidebar` in a separate v0.1.14 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

```sh
node kit.mjs plan ../host sidebar
node kit.mjs install ../host sidebar
node kit.mjs remove ../host sidebar
```

Run the removal line only when you want to uninstall. Restart the development app after changing plugins.
