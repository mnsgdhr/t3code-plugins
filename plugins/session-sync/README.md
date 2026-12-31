[t3code-plugins](../../README.md) · [简体中文](README.zh-CN.md)

# Session Sync

Refresh external coding sessions on connect and every two minutes while visible.

## Upstream comparison

T3 Code v0.1.16 already has an [external session importer](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/project/AgentSessionImporter.ts). Refresh on connection and every two minutes while visible. Scheduled polling is opt-in, even with the tree installed.

After a Codex rewind, the importer counts the thread once and selects the rewound transcript, even if both files have the same modification time. Older copies no longer use extra import slots.

## Try it

Install on a development server. With project snapshots ready, open an existing project that has local provider history. Update that session externally and look for new messages after the next refresh. Pairs with sidebar for manual controls.

## Access and limits

Opt-in background reads across eligible connected projects. Imported history persists in the database. Remove the plugin to stop future polling.

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.8. Install only `session-sync` in a separate v0.1.16 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

Follow the [installation guide](../../INSTALL.md#agent-checklist) to clone both repositories. Run these commands from the folder containing `t3code-plugins` and `host`. Preview the changes first.

```sh
node t3code-plugins/kit.mjs plan host session-sync
```

Review the plan. Install and check the result from the same directory.

```sh
node t3code-plugins/kit.mjs install host session-sync
node t3code-plugins/kit.mjs status host
```

Check that `plugins` includes `session-sync` and `changes` is empty before starting the development app.

To uninstall, stop the dev server and return to the folder containing both repositories.

```sh
node t3code-plugins/kit.mjs remove host session-sync
```
