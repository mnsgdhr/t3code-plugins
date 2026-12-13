[Pivot Kit](../../README.md) / [中文目录](../../README.zh-CN.md)

# Code Hub · PR 与 Issue 面板

See which pull requests address which issues, including why they were linked.

把 PR 和 Issue 放到一起，查看关联及匹配依据。

## Try it

Open PR 与 Issues in the sidebar on a connected repository. Compare linked and unlinked entries. Tracker links, closing references, issue keys, branch names and mentions provide different evidence. Open the original record to confirm.

在已连接仓库的侧边栏打开 PR 与 Issues，对照已关联和未关联项。关联依据包括跟踪器、关闭引用、编号、分支名和正文提及，点开原记录复核。

## Access and limits

Uses the existing repository integration. A suggested match does not close or merge anything.

复用现有仓库连接，匹配结果不会自动关闭工单或合并代码。

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.1. Install only `code-hub` in a separate v0.1.14 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

```sh
node kit.mjs plan ../host code-hub
node kit.mjs install ../host code-hub
node kit.mjs remove ../host code-hub
```

Run the removal line only when you want to uninstall. Restart the development app after changing plugins.
