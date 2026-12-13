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

> 请按 mnsgdhr/t3code-plugins v0.1.6 的 [安装说明](../../INSTALL.md#中文安装说明)，在独立的 T3 Code v0.1.16 源码副本里只安装 `session-recovery`。展示改动和验证结果。保留现有账号、真实数据和系统权限。

```sh
node kit.mjs plan ../host session-recovery
node kit.mjs install ../host session-recovery
node kit.mjs remove ../host session-recovery
```

最后一行仅在卸载时执行。增删插件后请重启开发应用。
