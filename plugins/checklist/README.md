[t3code-plugins](../../README.md) · [简体中文](README.zh-CN.md)

# Live Steps

Keep a live plan beside the composer as work moves from pending to done.

![Live Steps · component test with synthetic data](../../docs/images/en/checklist.png)

## Upstream comparison

T3 Code v0.1.16 already has a [task list in thread details](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/chat/ThreadDetailsTasks.tsx). Pin progress next to the composer. Expand, collapse or dismiss the current steps.

## Try it

Ask a provider that emits a plan to implement a change in steps. Watch the current item, expand activity, then collapse or dismiss the list. Includes goal banner updates after a new request.

## Access and limits

Reads the thread’s existing plan and tool events. Providers that omit these may show fewer steps.

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.7. Install only `checklist` in a separate v0.1.16 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

From the plugin repository, preview the changes. These commands assume the adjacent `host` checkout from the [installation guide](../../INSTALL.md).

```sh
node kit.mjs plan ../host checklist
```

Review the preview, then install and check the result. Restart the development app.

```sh
node kit.mjs install ../host checklist
node kit.mjs status ../host
```

To uninstall later, stop the dev server and run this separately.

```sh
node kit.mjs remove ../host checklist
```
