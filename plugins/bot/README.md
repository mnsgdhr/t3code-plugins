[t3code-plugins](../../README.md) / [中文目录](../../README.zh-CN.md)

# Pivot Bot · 个人助理

Draft mail, check a calendar or hand a task to a connected device from one conversation.

在同一对话里起草邮件、查看日历，或派发任务给已连接的设备。

![Pivot Bot · component test with synthetic data](../../docs/images/bot.png)

![Pivot Bot · component test with synthetic data](../../docs/images/connectors.png)

## Upstream comparison · 原版对照

T3 Code v0.1.14 already has [task delegation](https://github.com/pingdotgg/t3code/blob/v0.1.14/apps/server/src/orchestration-v2/DelegatedTaskQuestionReactor.ts). Use a personal assistant with connector setup, mail drafts, calendar queries and action approvals.

原版已有任务委派。增加个人助理会话、应用连接器和操作确认，可起草邮件、查日历、派发任务。 [全部对照](../../docs/upstream.md#中文对照)

## Try it

Open Pivot Bot in the sidebar. Try a read-only request first. Open App 连接器 to configure Google or Composio. Ask for a draft, inspect the action card and reject it to learn the flow. Browser and computer actions depend on local tools and OS permissions.

进入侧边栏的 Pivot Bot，先试只读请求。可从 App 连接器配置 Google 或 Composio。让它起草一封邮件，检查操作卡片并点取消。浏览器及电脑操作还需要本机工具和系统权限。

## Access and limits

Starts in supervised mode unless a previous choice was saved. Auto and full-access modes can execute actions without confirmation. Disconnect accounts before removal. desktop-mcp is separate.

首次默认监督模式，保留用户已存的选择。自动或完全访问模式可能直接执行操作。卸载前请断开账号。对外开放桌面 MCP 工具需要另装 desktop-mcp。

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.2. Install only `bot` in a separate v0.1.14 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

```sh
node kit.mjs plan ../host bot
node kit.mjs install ../host bot
node kit.mjs remove ../host bot
```

Run the removal line only when you want to uninstall. Restart the development app after changing plugins.
