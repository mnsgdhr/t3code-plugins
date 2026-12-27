[中文首页](../../README.zh-CN.md) · [English](README.md)

# 外部会话自动同步

连接时自动同步外部编码会话，页面可见时每两分钟刷新。

## 原版对照

原版已有外部会话导入。连接时同步，页面可见时每两分钟刷新。单装侧边栏不会开启定时刷新。 [全部对照](../../docs/upstream.md#中文对照)

Codex 回退后，导入时只统计一次会话，保留回退后的记录。即使两份文件的修改时间相同，旧记录也不会占用额外的导入名额。

## 试一试

在开发环境打开已有外部历史的项目，待项目数据加载后，在外部继续对话，下一次刷新后检查新增消息。配合 sidebar 可按设备、Agent 或项目手动刷新。

## 权限与限制

会后台读取符合条件的已连接项目。导入记录保留在数据库中，移除插件后停止后续轮询。

## 让 Agent 安装

> 请按 mnsgdhr/t3code-plugins v0.1.8 的 [安装说明](../../INSTALL.md#中文安装说明)，在独立的 T3 Code v0.1.16 源码副本里只安装 `session-sync`。展示改动和验证结果。保留现有账号、真实数据和系统权限。

在插件仓库目录中运行预览。以下命令假设已按[安装说明](../../INSTALL.md#中文安装说明)准备好同级的 `host` 目录。

```sh
node kit.mjs plan ../host session-sync
```

核对改动后安装并检查状态，然后重启开发应用。

```sh
node kit.mjs install ../host session-sync
node kit.mjs status ../host
```

仅在需要卸载时，停止开发服务并单独执行以下命令。

```sh
node kit.mjs remove ../host session-sync
```
