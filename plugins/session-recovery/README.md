[t3code-plugins](../../README.md) · [简体中文](README.zh-CN.md)

# Session Recovery

For a locked Codex thread, fork from the latest completed run when available.

## Upstream comparison

T3 Code v0.1.16 already has [conversation forking](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/chat/useTimelineRewind.ts). Offer a fork from the last completed run on an eligible Codex lock error. This action leaves the original lock alone.

## Try it

When the timeline reports that a thread is already in use, inspect the notice and choose the fork action if available. Confirm the new conversation has the expected context.

## Access and limits

Requires a completed run and permission to fork. The original thread remains intact.

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.7. Install only `session-recovery` in a separate v0.1.16 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

From the plugin repository, preview the changes. These commands assume the adjacent `host` checkout from the [installation guide](../../INSTALL.md).

```sh
node kit.mjs plan ../host session-recovery
```

Review the preview, then install and check the result. Restart the development app.

```sh
node kit.mjs install ../host session-recovery
node kit.mjs status ../host
```

To uninstall later, stop the dev server and run this separately.

```sh
node kit.mjs remove ../host session-recovery
```
