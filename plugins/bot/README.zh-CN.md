[中文首页](../../README.zh-CN.md) · [English](README.md)

# 个人助理

在同一对话里起草邮件、查看日历，或派发任务给已连接的设备。

![个人助理等待确认设备任务](../../docs/images/zh-CN/bot.png)

![应用连接器列表](../../docs/images/zh-CN/connectors.png)

## 原版对照

原版已有任务委派。增加个人助理会话、应用连接器和操作确认，可起草邮件、查日历、派发任务。 [全部对照](../../docs/upstream.md#中文对照)

## 试一试

进入侧边栏的 Pivot Bot，先试只读请求。可从 App 连接器配置 Google 或 Composio。让它起草一封邮件，检查操作卡片并点取消。浏览器及电脑操作还需要本机工具和系统权限。

## 权限与限制

首次默认监督模式，保留用户已存的选择。自动或完全访问模式可能直接执行操作。卸载前请断开账号。对外开放桌面 MCP 工具需要另装 desktop-mcp。

## 让 Agent 安装

> 请按 mnsgdhr/t3code-plugins v0.1.8 的 [安装说明](../../INSTALL.md#中文安装说明)，在独立的 T3 Code v0.1.16 源码副本里只安装 `bot`。展示改动和验证结果。保留现有账号、真实数据和系统权限。

按[安装说明](../../INSTALL.md#中文安装说明)克隆两个仓库。在 `t3code-plugins` 和 `host` 的共同上级目录运行以下命令。先预览改动。

```sh
node t3code-plugins/kit.mjs plan host bot
```

核对改动后，在同一目录安装并检查状态。

```sh
node t3code-plugins/kit.mjs install host bot
node t3code-plugins/kit.mjs status host
```

确认 `plugins` 包含 `bot`，且 `changes` 为空，再按安装说明启动开发应用。

如需卸载，先停止开发服务，回到两个仓库的共同上级目录，再执行以下命令。

```sh
node t3code-plugins/kit.mjs remove host bot
```
