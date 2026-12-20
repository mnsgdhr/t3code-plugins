[中文首页](../../README.zh-CN.md) · [English](README.md)

# 会话占用恢复

Codex 会话被占用时，可从最近一次完成的运行分叉继续。

## 原版对照

原版已有会话分叉及占用检测。在 Codex 占用错误处提供入口，从最近完成的运行分叉，不解除原会话的锁。 [全部对照](../../docs/upstream.md#中文对照)

## 试一试

遇到会话被占用提示时，若有分叉按钮可从已完成的运行继续。切换后请确认新对话的上下文。

## 权限与限制

需要有可用的已完成运行和分叉权限，原会话保留。

## 让 Agent 安装

> 请按 mnsgdhr/t3code-plugins v0.1.7 的 [安装说明](../../INSTALL.md#中文安装说明)，在独立的 T3 Code v0.1.16 源码副本里只安装 `session-recovery`。展示改动和验证结果。保留现有账号、真实数据和系统权限。

在插件仓库目录中运行预览。以下命令假设已按[安装说明](../../INSTALL.md#中文安装说明)准备好同级的 `host` 目录。

```sh
node kit.mjs plan ../host session-recovery
```

核对改动后安装并检查状态，然后重启开发应用。

```sh
node kit.mjs install ../host session-recovery
node kit.mjs status ../host
```

仅在需要卸载时，停止开发服务并单独执行以下命令。

```sh
node kit.mjs remove ../host session-recovery
```
