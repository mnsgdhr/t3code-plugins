[t3code-plugins](../../README.md) · [简体中文](README.zh-CN.md)

# Agent Council

Ask 2–6 agents to review the same problem. A supervisor tracks new evidence and produces a Markdown report.

Ask for a language in the topic to guide the members, supervisor and final report. Otherwise they follow the topic language.

**New feature**　[GIF demo](../../docs/images/en/group-chat.gif)

![Three agents review webhook retries · sample data](../../docs/images/en/group-chat.png)

## Upstream comparison

T3 Code v0.1.16 already has [delegated tasks](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/orchestration-v2/DelegatedTaskQuestionReactor.ts). Run a shared discussion with 2–6 agents, a supervisor, round limits and a Markdown transcript.

## Try it

Open **Group chat** in a thread. Choose the agents and supervisor. Try two rounds with “Which change could cause duplicate imports?” Use fast discussion or read-only code review. Pause, interject, resume or stop and export the transcript. Save a preset for next time.

## Access and limits

Each participant and supervisor can consume quota. Context and attachments may go to multiple providers. Check their access before sharing.

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.8. Install only `group-chat` in a separate v0.1.16 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

Follow the [installation guide](../../INSTALL.md#agent-checklist) to clone both repositories. Run these commands from the folder containing `t3code-plugins` and `host`. Preview the changes first.

```sh
node t3code-plugins/kit.mjs plan host group-chat
```

Review the plan. Install and check the result from the same directory.

```sh
node t3code-plugins/kit.mjs install host group-chat
node t3code-plugins/kit.mjs status host
```

Check that `plugins` includes `group-chat` and `changes` is empty before starting the development app.

To uninstall, stop the dev server and return to the folder containing both repositories.

```sh
node t3code-plugins/kit.mjs remove host group-chat
```
