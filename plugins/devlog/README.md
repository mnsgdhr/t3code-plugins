[t3code-plugins](../../README.md) · [简体中文](README.zh-CN.md)

# Project Timeline

Turn threads into an editable requirements timeline. Trace a change back to its conversation.

Open or sync the timeline after changing language. Generated Markdown headings, labels and empty states follow English or Simplified Chinese. The most recent export sets the language for the shared files. Original messages and manual notes stay unchanged.

**New feature**　[GIF demo](../../docs/images/en/devlog.gif)

![Six requirements on a checkout timeline · sample data](../../docs/images/en/devlog.png)

## Upstream comparison

T3 Code v0.1.16 already has [thread management](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/orchestration-v2/ThreadManagementService.ts). Group work across threads into editable requirements on a timeline with links back to the conversations.

## Try it

Open Timeline from a project thread. Sync the project, select a card and follow the original thread. Merge duplicates, split an iteration or edit a title. With sidebar installed the project row also has a shortcut.

After sync, open `docs/project-log/CHANGES.md` in the project. In the [sample export](../../docs/examples/devlog/en/CHANGES.md), find `src/webhook.ts` in the table. Follow `REQ-001` and `REQ-002` below it to see why the same file changed for both payment checks and duplicate receipts.

## Access and limits

Reads project history. Workspace export may write Markdown containing prompts and project details. Review the diff before sharing.

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.8. Install only `devlog` in a separate v0.1.16 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

Follow the [installation guide](../../INSTALL.md#agent-checklist) to clone both repositories. Run these commands from the folder containing `t3code-plugins` and `host`. Preview the changes first.

```sh
node t3code-plugins/kit.mjs plan host devlog
```

Review the plan. Install and check the result from the same directory.

```sh
node t3code-plugins/kit.mjs install host devlog
node t3code-plugins/kit.mjs status host
```

Check that `plugins` includes `devlog` and `changes` is empty before starting the development app.

To uninstall, stop the dev server and return to the folder containing both repositories.

```sh
node t3code-plugins/kit.mjs remove host devlog
```
