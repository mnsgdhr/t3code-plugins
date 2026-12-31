[中文首页](../../README.zh-CN.md) · [English](README.md)

# 白板附件

在输入框旁画流程或布局，直接作为 PNG 附件发送。

![在白板上画图并添加到对话](../../docs/images/zh-CN/whiteboard.png)

## 原版对照

原版已有图片附件。输入框内画图、加标注，生成 PNG 附件。 [全部对照](../../docs/upstream.md#中文对照)

## 试一试

从输入框加号选择白板，画两个矩形，用箭头连接，再写标签。可撤销、重做和擦除。插入后先预览附件，再决定是否发送。

## 权限与限制

此插件为普通输入框增加白板。Bot 与群聊各自复用绘图组件，识图需要支持图片的模型。

## 让 Agent 安装

> 请按 mnsgdhr/t3code-plugins v0.1.8 的 [安装说明](../../INSTALL.md#中文安装说明)，在独立的 T3 Code v0.1.16 源码副本里只安装 `whiteboard`。展示改动和验证结果。保留现有账号、真实数据和系统权限。

按[安装说明](../../INSTALL.md#中文安装说明)克隆两个仓库。在 `t3code-plugins` 和 `host` 的共同上级目录运行以下命令。先预览改动。

```sh
node t3code-plugins/kit.mjs plan host whiteboard
```

核对改动后，在同一目录安装并检查状态。

```sh
node t3code-plugins/kit.mjs install host whiteboard
node t3code-plugins/kit.mjs status host
```

确认 `plugins` 包含 `whiteboard`，且 `changes` 为空，再按安装说明启动开发应用。

如需卸载，先停止开发服务，回到两个仓库的共同上级目录，再执行以下命令。

```sh
node t3code-plugins/kit.mjs remove host whiteboard
```
