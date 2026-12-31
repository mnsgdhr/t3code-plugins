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

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.8. Install only `bot` in a separate v0.1.16 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

Follow the [installation guide](../../INSTALL.md#agent-checklist) to clone both repositories. Run these commands from the folder containing `t3code-plugins` and `host`. Preview the changes first.

```sh
node t3code-plugins/kit.mjs plan host bot
```

Review the plan. Install and check the result from the same directory.

```sh
node t3code-plugins/kit.mjs install host bot
node t3code-plugins/kit.mjs status host
```

Check that `plugins` includes `bot` and `changes` is empty before starting the development app.

To uninstall, stop the dev server and return to the folder containing both repositories.

```sh
node t3code-plugins/kit.mjs remove host bot
```
