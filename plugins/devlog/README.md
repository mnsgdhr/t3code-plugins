[t3code-plugins](../../README.md) / [中文目录](../../README.zh-CN.md)

# Project Timeline · 项目开发日志

Turn threads into an editable requirements timeline. Trace a change back to its conversation.

把多个会话整理成可编辑的需求时间线，回到原对话追踪改动。

**New feature · 新增功能**　[GIF demo / 演示动图](../../docs/images/devlog.gif)

![Six requirements on a checkout timeline · sample data](../../docs/images/devlog.png)

## Upstream comparison · 原版对照

T3 Code v0.1.14 already has [thread management](https://github.com/pingdotgg/t3code/blob/v0.1.14/apps/server/src/orchestration-v2/ThreadManagementService.ts). Group work across threads into editable requirements on a timeline with links back to the conversations.

原版已有项目会话。跨会话整理需求卡片，按时间排列，可合并、拆分和回到原对话。 [全部对照](../../docs/upstream.md#中文对照)

## Try it

Open 开发日志 from a project thread. Sync the project, select a card and follow the original thread. Merge duplicates, split an iteration or edit a title. With sidebar installed the project row also has a shortcut.

从项目会话顶部打开开发日志，同步后点卡片回看原始对话。可以合并重复需求、拆分迭代、编辑标题。装有 sidebar 时也能从项目行进入。

## Access and limits

Reads project history. Workspace export may write Markdown containing prompts and project details. Review the diff before sharing.

会读取项目历史。导出到工作区的 Markdown 可能包含原始提示词和项目信息，提交前请检查。

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.2. Install only `devlog` in a separate v0.1.14 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

```sh
node kit.mjs plan ../host devlog
node kit.mjs install ../host devlog
node kit.mjs remove ../host devlog
```

Run the removal line only when you want to uninstall. Restart the development app after changing plugins.
