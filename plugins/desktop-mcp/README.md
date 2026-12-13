[t3code-plugins](../../README.md) / [中文目录](../../README.zh-CN.md)

# Desktop MCP · 桌面控制工具

Expose four macOS tools for listing windows, inspecting UI, taking screenshots and acting.

向 MCP 提供 macOS 窗口列表、界面检查、截图和操作四类工具。

## Upstream comparison · 原版对照

T3 Code v0.1.14 already has [device tools for simulators and emulators](https://github.com/pingdotgg/t3code/blob/v0.1.14/apps/server/src/mcp/toolkits/device/tools.ts). Add four macOS desktop tools for window discovery, UI inspection, screenshots and actions. Requires OS permissions.

原版已有模拟器设备工具。新增四种 macOS 桌面工具，列窗口、检查界面、截图、操作。需要系统授权。 [全部对照](../../docs/upstream.md#中文对照)

## Try it

Use only with trusted callers. Check computer_list_windows first. computer_snapshot and computer_screenshot inspect the desktop. computer_act can interact with apps. Revoke unnecessary OS permissions when finished.

仅限可信调用方。先用 computer_list_windows 检查状态，computer_snapshot 和 computer_screenshot 用于检查桌面，computer_act 可操作应用。用完后撤销不需要的系统权限。

## Access and limits

High access. Can expose private windows or change desktop state. Requires macOS tooling and relevant Accessibility and Screen Recording permissions. Never enable for an untrusted agent.

高权限功能，可能暴露私人窗口或改变桌面状态。需要 macOS 工具链和相应的辅助功能及屏幕录制权限，不要开放给不可信的 Agent。

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.2. Install only `desktop-mcp` in a separate v0.1.14 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

```sh
node kit.mjs plan ../host desktop-mcp
node kit.mjs install ../host desktop-mcp
node kit.mjs remove ../host desktop-mcp
```

Run the removal line only when you want to uninstall. Restart the development app after changing plugins.
