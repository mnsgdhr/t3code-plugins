[t3code-plugins](../../README.md) · [简体中文](README.zh-CN.md)

# Memory & Skills

Review extracted lessons, recall project context and promote a useful note into a reusable skill.

**New feature**　[GIF demo](../../docs/images/en/memory.gif)

![A saved fix with the option to create a skill · sample data](../../docs/images/en/memory.png)

## Upstream comparison

T3 Code v0.1.16 already has [provider skills](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/provider/Drivers/ClaudeSkills.ts). Extract project memories, review and recall them, then promote selected notes to skills.

## Try it

Open Memory & Skills. Review pending memories, preview recall for a prompt, then activate, edit or delete an item. Import a skill and toggle it in the library. Completed runs can feed extraction. Active context can reach subsequent turns.

## Access and limits

Can read local memories, inject content into provider prompts and write project rules or skill links when requested. Avoid importing secrets.

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.7. Install only `memory` in a separate v0.1.16 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

From the plugin repository, preview the changes. These commands assume the adjacent `host` checkout from the [installation guide](../../INSTALL.md).

```sh
node kit.mjs plan ../host memory
```

Review the preview, then install and check the result. Restart the development app.

```sh
node kit.mjs install ../host memory
node kit.mjs status ../host
```

To uninstall later, stop the dev server and run this separately.

```sh
node kit.mjs remove ../host memory
```
