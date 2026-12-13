[t3code-plugins](../../README.md) / [中文目录](../../README.zh-CN.md)

# Agent Council · 多 Agent 群聊

Ask 2–6 agents to review the same problem. A supervisor tracks new evidence and produces a Markdown report.

让 2–6 个 Agent 对同一问题给出意见，监督员跟踪新增证据，汇总 Markdown 报告。

**New feature · 新增功能**　[GIF demo / 演示动图](../../docs/images/group-chat.gif)

![Three agents review webhook retries · sample data](../../docs/images/group-chat.png)

## Upstream comparison · 原版对照

T3 Code v0.1.14 already has [delegated tasks](https://github.com/pingdotgg/t3code/blob/v0.1.14/apps/server/src/orchestration-v2/DelegatedTaskQuestionReactor.ts). Run a shared discussion with 2–6 agents, a supervisor, round limits and a Markdown transcript.

原版已有子任务委派。让 2–6 个 Agent 在同一讨论里按轮次发言，监督员汇总，支持导出 Markdown。 [全部对照](../../docs/upstream.md#中文对照)

## Try it

Open **拉群讨论** in a thread. Choose the agents and supervisor. Try two rounds with “Which change could cause duplicate imports?” Use fast discussion or read-only code review. Pause, interject, resume or stop and export the transcript. Save a preset for next time.

在会话顶部点「拉群讨论」，勾选是否携带最近上下文，选择成员和监督员。先用两轮排查重复导入，试试快速推演或只读查代码。可以中途插话、暂停、恢复、停止并导出记录，也可以保存配置。

## Access and limits

Each participant and supervisor can consume quota. Context and attachments may go to multiple providers. Check their access before sharing.

每位成员和监督员都可能消耗额度，参与者可能收到上下文和附件。

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.2. Install only `group-chat` in a separate v0.1.14 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

```sh
node kit.mjs plan ../host group-chat
node kit.mjs install ../host group-chat
node kit.mjs remove ../host group-chat
```

Run the removal line only when you want to uninstall. Restart the development app after changing plugins.
