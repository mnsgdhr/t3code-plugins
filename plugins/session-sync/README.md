[t3code-plugins](../../README.md) / [中文目录](../../README.zh-CN.md)

# Session Sync · 外部会话自动同步

Refresh external coding sessions on connect and every two minutes while visible.

连接时自动同步外部编码会话，页面可见时每两分钟刷新。

## Upstream comparison · 原版对照

T3 Code v0.1.14 already has an [external session importer](https://github.com/pingdotgg/t3code/blob/v0.1.14/apps/server/src/project/AgentSessionImporter.ts). Refresh on connection and every two minutes while visible. Scheduled polling is opt-in, even with the tree installed.

原版已有外部会话导入。连接时同步，页面可见时每两分钟刷新。单装侧边栏不会开启定时刷新。 [全部对照](../../docs/upstream.md#中文对照)

## Try it

Install on a development server. With project snapshots ready, open an existing project that has local provider history. Update that session externally and look for new messages after the next refresh. Pairs with sidebar for manual controls.

在开发环境打开已有外部历史的项目，待项目数据加载后，在外部继续对话，下一次刷新后检查新增消息。配合 sidebar 可按设备、Agent 或项目手动刷新。

## Access and limits

Opt-in background reads across eligible connected projects. Imported history persists in the database. Remove the plugin to stop future polling.

会后台读取符合条件的已连接项目。导入记录保留在数据库中，移除插件后停止后续轮询。

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.2. Install only `session-sync` in a separate v0.1.14 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

```sh
node kit.mjs plan ../host session-sync
node kit.mjs install ../host session-sync
node kit.mjs remove ../host session-sync
```

Run the removal line only when you want to uninstall. Restart the development app after changing plugins.
