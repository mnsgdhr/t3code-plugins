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

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.8. Install only `session-recovery` in a separate v0.1.16 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

Follow the [installation guide](../../INSTALL.md#agent-checklist) to clone both repositories. Run these commands from the folder containing `t3code-plugins` and `host`. Preview the changes first.

```sh
node t3code-plugins/kit.mjs plan host session-recovery
```

Review the plan. Install and check the result from the same directory.

```sh
node t3code-plugins/kit.mjs install host session-recovery
node t3code-plugins/kit.mjs status host
```

Check that `plugins` includes `session-recovery` and `changes` is empty before starting the development app.

To uninstall, stop the dev server and return to the folder containing both repositories.

```sh
node t3code-plugins/kit.mjs remove host session-recovery
```
