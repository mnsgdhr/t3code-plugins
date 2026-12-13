[t3code-plugins](../../README.md) / [中文目录](../../README.zh-CN.md)

# Session Recovery · 会话占用恢复

For a locked Codex thread, fork from the latest completed run when available.

Codex 会话被占用时，可从最近一次完成的运行分叉继续。

## Upstream comparison · 原版对照

T3 Code v0.1.14 already has [conversation forking](https://github.com/pingdotgg/t3code/blob/v0.1.14/apps/web/src/components/chat/useTimelineRewind.ts). Offer a fork from the last completed run on an eligible Codex lock error. This action leaves the original lock alone.

原版已有会话分叉及占用检测。在 Codex 占用错误处提供入口，从最近完成的运行分叉，不解除原会话的锁。 [全部对照](../../docs/upstream.md#中文对照)

## Try it

When the timeline reports that a thread is already in use, inspect the notice and choose the fork action if available. Confirm the new conversation has the expected context.

遇到会话被占用提示时，若有分叉按钮可从已完成的运行继续。切换后请确认新对话的上下文。

## Access and limits

Requires a completed run and permission to fork. The original thread remains intact.

需要有可用的已完成运行和分叉权限，原会话保留。

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.2. Install only `session-recovery` in a separate v0.1.14 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

```sh
node kit.mjs plan ../host session-recovery
node kit.mjs install ../host session-recovery
node kit.mjs remove ../host session-recovery
```

Run the removal line only when you want to uninstall. Restart the development app after changing plugins.
