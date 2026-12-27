[中文首页](../../README.zh-CN.md) · [English](README.md)

# 结构化侧边栏

按设备 → Agent → 项目 → 会话浏览，支持隐藏和恢复。

**原版增强**　[演示动图](../../docs/images/zh-CN/sidebar.gif)

![设备、项目和会话分支](../../docs/images/zh-CN/sidebar.png)

## 原版对照

原版已有项目分组。按设备 → Agent → 项目 → 会话浏览，可隐藏、恢复和按层级手动同步。 [全部对照](../../docs/upstream.md#中文对照)

Codex 回退后，导入时只统计一次会话，保留回退后的记录。即使两份文件的修改时间相同，旧记录也不会占用额外的导入名额。

## 试一试

点击侧边栏顶部的树形切换按钮。从设备展开到 Agent 和项目，可以折叠、隐藏、查看隐藏项和恢复。初始保留标准列表。刷新按钮可手动导入外部会话，后台导入需另装 session-sync。

## 权限与限制

隐藏只改变显示。手动导入会把外部历史复制到宿主数据库。

## 让 Agent 安装

> 请按 mnsgdhr/t3code-plugins v0.1.8 的 [安装说明](../../INSTALL.md#中文安装说明)，在独立的 T3 Code v0.1.16 源码副本里只安装 `sidebar`。展示改动和验证结果。保留现有账号、真实数据和系统权限。

在插件仓库目录中运行预览。以下命令假设已按[安装说明](../../INSTALL.md#中文安装说明)准备好同级的 `host` 目录。

```sh
node kit.mjs plan ../host sidebar
```

核对改动后安装并检查状态，然后重启开发应用。

```sh
node kit.mjs install ../host sidebar
node kit.mjs status ../host
```

仅在需要卸载时，停止开发服务并单独执行以下命令。

```sh
node kit.mjs remove ../host sidebar
```
