[t3code-plugins](../../README.md) / [中文目录](../../README.zh-CN.md)

# Live Steps · 实时步骤清单

Keep a live plan beside the composer as work moves from pending to done.

在输入区旁查看计划和进度，区分待处理、进行中和已完成。

![Live Steps · component test with synthetic data](../../docs/images/checklist.png)

## Upstream comparison · 原版对照

T3 Code v0.1.14 already has a [task list in thread details](https://github.com/pingdotgg/t3code/blob/v0.1.14/apps/web/src/components/chat/ThreadDetailsTasks.tsx). Pin progress next to the composer. Expand, collapse or dismiss the current steps.

原版已有会话详情里的任务清单。把步骤进度放在输入框旁，可展开、收起和关闭。 [全部对照](../../docs/upstream.md#中文对照)

## Try it

Ask a provider that emits a plan to implement a change in steps. Watch the current item, expand activity, then collapse or dismiss the list. Includes goal banner updates after a new request.

让能返回任务计划的 Agent 分步执行改动，查看当前步骤、展开活动、折叠或关闭清单。新请求也会更新已完成的目标提示。

## Access and limits

Reads the thread’s existing plan and tool events. Providers that omit these may show fewer steps.

读取会话已有计划和工具事件，未提供这类事件的模型可能只显示部分步骤。

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.2. Install only `checklist` in a separate v0.1.14 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

```sh
node kit.mjs plan ../host checklist
node kit.mjs install ../host checklist
node kit.mjs remove ../host checklist
```

Run the removal line only when you want to uninstall. Restart the development app after changing plugins.
