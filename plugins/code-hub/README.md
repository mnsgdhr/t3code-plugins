[t3code-plugins](../../README.md) · [简体中文](README.zh-CN.md)

# Code Hub

See which pull requests address which issues, including why they were linked.

## Upstream comparison

T3 Code v0.1.14 already has [issues and pull requests](https://github.com/pingdotgg/t3code/blob/v0.1.14/apps/web/src/components/issue/IssuesPage.tsx). Compare PRs and issues side by side. Inspect evidence for a match, including closing references and branch names.

## Try it

Open PRs & Issues in the sidebar on a connected repository. Compare linked and unlinked entries. Tracker links, closing references, issue keys, branch names and mentions provide different evidence. Open the original record to confirm.

## Access and limits

Uses the existing repository integration. A suggested match does not close or merge anything.

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.5. Install only `code-hub` in a separate v0.1.14 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

```sh
node kit.mjs plan ../host code-hub
node kit.mjs install ../host code-hub
node kit.mjs remove ../host code-hub
```

Run the removal line only when you want to uninstall. Restart the development app after changing plugins.
