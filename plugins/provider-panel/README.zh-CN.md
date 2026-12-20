[中文首页](../../README.zh-CN.md) · [English](README.md)

# 模型服务管理

在列表里直接展开设置，优先找到已启用的服务实例。

## 原版对照

原版已有服务商设置。列表内展开设置，已启用实例优先，改进模型刷新失败处理。 [全部对照](../../docs/upstream.md#中文对照)

## 试一试

进入设置的 Provider 列表，展开一个实例，再切换到另一个。已启用实例优先显示，模型刷新可分别处理单个实例失败。

## 权限与限制

沿用原有权限，刷新可能访问已配置的模型服务。

## 让 Agent 安装

> 请按 mnsgdhr/t3code-plugins v0.1.7 的 [安装说明](../../INSTALL.md#中文安装说明)，在独立的 T3 Code v0.1.16 源码副本里只安装 `provider-panel`。展示改动和验证结果。保留现有账号、真实数据和系统权限。

在插件仓库目录中运行预览。以下命令假设已按[安装说明](../../INSTALL.md#中文安装说明)准备好同级的 `host` 目录。

```sh
node kit.mjs plan ../host provider-panel
```

核对改动后安装并检查状态，然后重启开发应用。

```sh
node kit.mjs install ../host provider-panel
node kit.mjs status ../host
```

仅在需要卸载时，停止开发服务并单独执行以下命令。

```sh
node kit.mjs remove ../host provider-panel
```
