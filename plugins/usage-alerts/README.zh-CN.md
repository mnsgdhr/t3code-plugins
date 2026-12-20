[中文首页](../../README.zh-CN.md) · [English](README.md)

# 用量提醒

额度数据不可用时，从提示直接跳转到需要登录的服务。

## 原版对照

原版已有用量与异常提示。从需要处理的提示直接进入对应服务实例的登录或设置页。 [全部对照](../../docs/upstream.md#中文对照)

## 试一试

在用量页查看提示。支持的服务报告未登录时，点「登录」 前往对应设置，核对设备和账号后再登录。

## 权限与限制

依赖服务返回的用量状态，不会自动登录或增加额度。

## 让 Agent 安装

> 请按 mnsgdhr/t3code-plugins v0.1.7 的 [安装说明](../../INSTALL.md#中文安装说明)，在独立的 T3 Code v0.1.16 源码副本里只安装 `usage-alerts`。展示改动和验证结果。保留现有账号、真实数据和系统权限。

在插件仓库目录中运行预览。以下命令假设已按[安装说明](../../INSTALL.md#中文安装说明)准备好同级的 `host` 目录。

```sh
node kit.mjs plan ../host usage-alerts
```

核对改动后安装并检查状态，然后重启开发应用。

```sh
node kit.mjs install ../host usage-alerts
node kit.mjs status ../host
```

仅在需要卸载时，停止开发服务并单独执行以下命令。

```sh
node kit.mjs remove ../host usage-alerts
```
