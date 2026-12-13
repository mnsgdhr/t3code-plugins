[t3code-plugins](../../README.md) / [中文目录](../../README.zh-CN.md)

# Device Tree · 结构化侧边栏

Browse Device → Agent → Project → Thread. Hide branches and bring them back.

按设备 → Agent → 项目 → 会话浏览，支持隐藏和恢复。

**Upstream enhancement · 原版增强**　[GIF demo / 演示动图](../../docs/images/sidebar.gif)

![Two machines with project and thread branches · sample data](../../docs/images/sidebar.png)

## Upstream comparison · 原版对照

T3 Code v0.1.14 already has [project grouping](https://github.com/pingdotgg/t3code/blob/v0.1.14/apps/web/src/sidebarProjectGrouping.ts). Browse a Device → Agent → Project → Thread tree, hide and restore branches, and sync a selected scope manually.

原版已有项目分组。按设备 → Agent → 项目 → 会话浏览，可隐藏、恢复和按层级手动同步。 [全部对照](../../docs/upstream.md#中文对照)

## Try it

Click the tree switch above the thread list. Expand a device and agent, collapse a project, then try Show hidden items. The normal list stays the initial view. The refresh action imports selected external sessions on demand. Add session-sync only for background imports.

点击侧边栏顶部的树形切换按钮。从设备展开到 Agent 和项目，可以折叠、隐藏、查看隐藏项和恢复。初始保留标准列表。刷新按钮可手动导入外部会话，后台导入需另装 session-sync。

## Access and limits

Visibility is a local preference. Manual imports can copy external agent history into the host database.

隐藏只改变显示。手动导入会把外部历史复制到宿主数据库。

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.2. Install only `sidebar` in a separate v0.1.14 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

```sh
node kit.mjs plan ../host sidebar
node kit.mjs install ../host sidebar
node kit.mjs remove ../host sidebar
```

Run the removal line only when you want to uninstall. Restart the development app after changing plugins.
