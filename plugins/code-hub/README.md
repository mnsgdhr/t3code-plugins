[t3code-plugins](../../README.md) · [简体中文](README.zh-CN.md)

# Code Hub

See which pull requests address which issues, including why they were linked.

## Upstream comparison

T3 Code v0.1.16 already has [issues and pull requests](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/issue/IssuesPage.tsx). Compare PRs and issues side by side. Inspect evidence for a match, including closing references and branch names.

## Try it

Open PRs & Issues in the sidebar on a connected repository. Compare linked and unlinked entries. Tracker links, closing references, issue keys, branch names and mentions provide different evidence. Open the original record to confirm.

## Access and limits

Uses the existing repository integration. A suggested match does not close or merge anything.

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.8. Install only `code-hub` in a separate v0.1.16 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

Follow the [installation guide](../../INSTALL.md#agent-checklist) to clone both repositories. Run these commands from the folder containing `t3code-plugins` and `host`. Preview the changes first.

```sh
node t3code-plugins/kit.mjs plan host code-hub
```

Review the plan. Install and check the result from the same directory.

```sh
node t3code-plugins/kit.mjs install host code-hub
node t3code-plugins/kit.mjs status host
```

Check that `plugins` includes `code-hub` and `changes` is empty before starting the development app.

To uninstall, stop the dev server and return to the folder containing both repositories.

```sh
node t3code-plugins/kit.mjs remove host code-hub
```
