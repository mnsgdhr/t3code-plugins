[t3code-plugins](../../README.md) · [简体中文](README.zh-CN.md)

# Pivot Bot

Draft mail, check a calendar or hand a task to a connected device from one conversation.

![Pivot Bot · component test with synthetic data](../../docs/images/en/bot.png)

![Pivot Bot · component test with synthetic data](../../docs/images/en/connectors.png)

## Upstream comparison

T3 Code v0.1.16 already has [task delegation](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/orchestration-v2/DelegatedTaskQuestionReactor.ts). Use a personal assistant with connector setup, mail drafts, calendar queries and action approvals.

## Try it

Open Pivot Bot in the sidebar. Try a read-only request first. Open App connectors to configure Google or Composio. Ask for a draft, inspect the action card and reject it to learn the flow. Browser and computer actions depend on local tools and OS permissions.

## Access and limits

Starts in supervised mode unless a previous choice was saved. Auto and full-access modes can execute actions without confirmation. Disconnect accounts before removal. desktop-mcp is separate.

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.7. Install only `bot` in a separate v0.1.16 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

From the plugin repository, preview the changes. These commands assume the adjacent `host` checkout from the [installation guide](../../INSTALL.md).

```sh
node kit.mjs plan ../host bot
```

Review the preview, then install and check the result. Restart the development app.

```sh
node kit.mjs install ../host bot
node kit.mjs status ../host
```

To uninstall later, stop the dev server and run this separately.

```sh
node kit.mjs remove ../host bot
```
