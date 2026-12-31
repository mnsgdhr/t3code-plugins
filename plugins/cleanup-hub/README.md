# Cleanup Hub · Which files can I delete?

[简体中文](README.zh-CN.md) · [Directory](../README.md) · [Install](../../INSTALL.md)

Yesterday’s debugging session left a trace file and a ZIP archive. The trace was temporary. The ZIP might be the only copy of a client delivery. How do you tell?

Open **Cleanup Hub** in the sidebar. Select the machine and project, then choose **Scan Projects**. Expand a group to see paths, sizes and reasons. When session evidence is available, check the agent, the request that led to the file and the timestamp. For scanned files, **Last used** reflects the modification time. Reading a file may leave that time unchanged. Keep files whose purpose you cannot establish.

## Choose what happens to the files

| Goal | Action | Recovery |
| --- | --- | --- |
| See what qualifies for cleanup | Tier 1 → Preview Sweep (No Delete) | The files stay in place. |
| Try the project without a file | Review Queue → Move to Quarantine | Restore it before expiry. The default is 7 days. |
| Reclaim cache space now | Select caches in Tier 2 or Tier 3 and clear them | **This deletes entire directories immediately.** You must rebuild them yourself. |

**Quarantined files still use disk space.** If the disk is almost full, check inactive projects for rebuildable caches first.

## Walk through one decision

1. **Check the request.** Expand the archive group in **Review Queue**. If the request says “send this ZIP to the client,” pin the delivery copy.
2. **Ask for context.** Choose **Ask Agent** for one file or **Ask Project Agent** for a group. The agent can use project notes, recent Git commits, code references and session history. It can update recommendations without deleting files.
3. **Test without the trace.** Move the trace to quarantine. Run your build or tests again. If you need the file, open **Quarantine** on the same machine and choose **Restore**.
4. **Check the restored name.** If the original path is occupied, the restored file gets a `.restored-<timestamp>` suffix. Compare both copies before replacing either one.

Unlock a **Must Keep** item to return it to review. Before a move, the server checks pins, symlinks, protected project files and project boundaries. When Git is available, it looks for the nearest repository, including nested repositories, and blocks tracked files. **An untracked file can still be your only copy.**

## When you need space immediately

- **Tier 2** lists caches in inactive or completed projects. The default inactivity threshold is 14 days. Check the contents and the suggested rebuild command. Before deleting `node_modules`, verify that you can still install the dependencies.
- **Tier 3** lists active projects and starts collapsed. Stop related builds first. Check directories such as `dist` and `.venv` for files you added manually. You may need to rebuild or reinstall dependencies.
- **Purge** permanently deletes quarantined files. Removing the plugin cannot undo a purge or cache deletion.

## Automatic cleanup and privacy

Scheduled sweeps run in preview mode every six hours by default. With automatic cleanup enabled, Tier 1 checks eligible files again before moving them to quarantine. A live sweep also removes expired quarantine entries, stale scratch directories and old screenshots. Scratch directories and screenshots bypass quarantine. You can change retention under **Model & Policy**. Check each entry’s expiry time. Manual cleanup, cache deletion and purge take effect even when scheduled sweeps only preview changes.

Scans can index local Codex, Antigravity and Pi session records. Incremental scans can reuse earlier decisions for files of the same size and select up to six candidates for model triage per scan. External models may receive paths, session summaries or project excerpts. Model use can incur charges, even during previews. Check the machine name before acting. The selected server performs the file operations.

## Install only this plugin

Follow [INSTALL.md](../../INSTALL.md) to prepare plugin release v0.1.8 and T3 Code v0.1.16. Preview from the parent directory of both checkouts.

```sh
node t3code-plugins/kit.mjs plan host cleanup-hub
```

Review the plan. Install and check the result from the same directory.

```sh
node t3code-plugins/kit.mjs install host cleanup-hub
node t3code-plugins/kit.mjs status host
```

Check that `plugins` includes `cleanup-hub` and `changes` is empty before starting the host. For remote use, install and restart the server on that machine too.

Before removal, restore any files you need and stop the host. Return to the parent directory of both checkouts. Use the same installer version to remove the source changes.

```sh
node t3code-plugins/kit.mjs remove host cleanup-hub
```
