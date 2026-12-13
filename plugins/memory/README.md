[t3code-plugins](../../README.md) / [中文目录](../../README.zh-CN.md)

# Memory & Skills · 记忆与技能库

Review extracted lessons, recall project context and promote a useful note into a reusable skill.

审核自动提取的经验，按项目召回上下文，把有用的记录提升为技能。

**New feature · 新增功能**　[GIF demo / 演示动图](../../docs/images/memory.gif)

![A saved fix with the option to create a skill · sample data](../../docs/images/memory.png)

## Upstream comparison · 原版对照

T3 Code v0.1.14 already has [provider skills](https://github.com/pingdotgg/t3code/blob/v0.1.14/apps/server/src/provider/Drivers/ClaudeSkills.ts). Extract project memories, review and recall them, then promote selected notes to skills.

原版已有服务商提供的技能。自动提取、审核和召回项目经验，把选中的记录转成技能。 [全部对照](../../docs/upstream.md#中文对照)

## Try it

Open 记忆与技能. Review pending memories, preview recall for a prompt, then activate, edit or delete an item. Import a skill and toggle it in the library. Completed runs can feed extraction. Active context can reach subsequent turns.

从记忆与技能入口审核候选记录。输入一条提示预览召回，再启用、编辑或删除。还可导入技能并单独开关。完成的任务可触发提取，生效的上下文会参与后续会话。

## Access and limits

Can read local memories, inject content into provider prompts and write project rules or skill links when requested. Avoid importing secrets.

可读取本机记忆并将内容注入模型请求。同步操作可写项目规则文件或技能链接，避免导入敏感内容。

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.2. Install only `memory` in a separate v0.1.14 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

```sh
node kit.mjs plan ../host memory
node kit.mjs install ../host memory
node kit.mjs remove ../host memory
```

Run the removal line only when you want to uninstall. Restart the development app after changing plugins.
