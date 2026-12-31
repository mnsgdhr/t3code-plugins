[中文首页](../../README.zh-CN.md) · [English](README.md)

# 桌面控制工具

向 MCP 提供 macOS 窗口列表、界面检查、截图和操作四类工具。

## 原版对照

原版已有模拟器设备工具。新增四种 macOS 桌面工具，列窗口、检查界面、截图、操作。需要系统授权。 [全部对照](../../docs/upstream.md#中文对照)

## 试一试

仅限可信调用方。先用 computer_list_windows 检查状态，computer_snapshot 和 computer_screenshot 用于检查桌面，computer_act 可操作应用。用完后撤销不需要的系统权限。

## 权限与限制

高权限功能，可能暴露私人窗口或改变桌面状态。需要 macOS 工具链和相应的辅助功能及屏幕录制权限，不要开放给不可信的 Agent。

## 让 Agent 安装

> 请按 mnsgdhr/t3code-plugins v0.1.8 的 [安装说明](../../INSTALL.md#中文安装说明)，在独立的 T3 Code v0.1.16 源码副本里只安装 `desktop-mcp`。展示改动和验证结果。保留现有账号、真实数据和系统权限。

按[安装说明](../../INSTALL.md#中文安装说明)克隆两个仓库。在 `t3code-plugins` 和 `host` 的共同上级目录运行以下命令。先预览改动。

```sh
node t3code-plugins/kit.mjs plan host desktop-mcp
```

核对改动后，在同一目录安装并检查状态。

```sh
node t3code-plugins/kit.mjs install host desktop-mcp
node t3code-plugins/kit.mjs status host
```

确认 `plugins` 包含 `desktop-mcp`，且 `changes` 为空，再按安装说明启动开发应用。

如需卸载，先停止开发服务，回到两个仓库的共同上级目录，再执行以下命令。

```sh
node t3code-plugins/kit.mjs remove host desktop-mcp
```
