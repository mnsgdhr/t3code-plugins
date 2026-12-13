[Pivot Kit](../../README.md) / [中文目录](../../README.zh-CN.md)

# Agent Council · 多 Agent 群聊

Ask 2–6 agents to review the same problem. A supervisor tracks new evidence and produces a Markdown report.

让 2–6 个 Agent 对同一问题给出意见，监督员跟踪新增证据，汇总 Markdown 报告。

![Agent Council · component test with synthetic data](../../docs/images/group-chat.png)

## Try it

Open **拉群讨论** in a thread. Choose the agents and supervisor. Try two rounds with “Which change could cause duplicate imports?” Use fast discussion or read-only code review. Pause, interject, resume or stop and export the transcript. Save a preset for next time.

在会话顶部点「拉群讨论」，勾选是否携带最近上下文，选择成员和监督员。先用两轮排查重复导入，试试快速推演或只读查代码。可以中途插话、暂停、恢复、停止并导出记录，也可以保存配置。

## Access and limits

Each participant and supervisor can consume quota. Context and attachments may go to multiple providers. Check their access before sharing.

每位成员和监督员都可能消耗额度，参与者可能收到上下文和附件。

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.1. Install only `group-chat` in a separate v0.1.14 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

```sh
node kit.mjs plan ../host group-chat
node kit.mjs install ../host group-chat
node kit.mjs remove ../host group-chat
```

Run the removal line only when you want to uninstall. Restart the development app after changing plugins.
