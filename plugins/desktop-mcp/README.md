[t3code-plugins](../../README.md) · [简体中文](README.zh-CN.md)

# Desktop MCP

Expose four macOS tools for listing windows, inspecting UI, taking screenshots and acting.

## Upstream comparison

T3 Code v0.1.16 already has [device tools for simulators and emulators](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/server/src/mcp/toolkits/device/tools.ts). Add four macOS desktop tools for window discovery, UI inspection, screenshots and actions. Requires OS permissions.

## Try it

Use only with trusted callers. Check computer_list_windows first. computer_snapshot and computer_screenshot inspect the desktop. computer_act can interact with apps. Revoke unnecessary OS permissions when finished.

## Access and limits

High access. Can expose private windows or change desktop state. Requires macOS tooling and relevant Accessibility and Screen Recording permissions. Never enable for an untrusted agent.

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.6. Install only `desktop-mcp` in a separate v0.1.16 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

From the plugin repository, preview the changes. These commands assume the adjacent `host` checkout from the [installation guide](../../INSTALL.md).

```sh
node kit.mjs plan ../host desktop-mcp
```

Review the preview, then install and check the result. Restart the development app.

```sh
node kit.mjs install ../host desktop-mcp
node kit.mjs status ../host
```

To uninstall later, stop the dev server and run this separately.

```sh
node kit.mjs remove ../host desktop-mcp
```
