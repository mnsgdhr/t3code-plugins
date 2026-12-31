[中文首页](../../README.zh-CN.md) · [English](README.md)

# 多 Agent 群聊

让 2–6 个 Agent 对同一问题给出意见，监督员跟踪新增证据，汇总 Markdown 报告。

议题中可以指定回答语言，成员、监督者和最终报告会按要求作答。未指定时默认跟随议题语言。

**新增功能**　[演示动图](../../docs/images/zh-CN/group-chat.gif)

![三个智能体讨论支付回调重试](../../docs/images/zh-CN/group-chat.png)

## 原版对照

原版已有子任务委派。让 2–6 个 Agent 在同一讨论里按轮次发言，监督员汇总，支持导出 Markdown。 [全部对照](../../docs/upstream.md#中文对照)

## 试一试

在会话顶部点「拉群讨论」，勾选是否携带最近上下文，选择成员和监督员。先用两轮排查重复导入，试试快速推演或只读查代码。可以中途插话、暂停、恢复、停止并导出记录，也可以保存配置。

## 权限与限制

每位成员和监督员都可能消耗额度，参与者可能收到上下文和附件。

## 让 Agent 安装

> 请按 mnsgdhr/t3code-plugins v0.1.8 的 [安装说明](../../INSTALL.md#中文安装说明)，在独立的 T3 Code v0.1.16 源码副本里只安装 `group-chat`。展示改动和验证结果。保留现有账号、真实数据和系统权限。

按[安装说明](../../INSTALL.md#中文安装说明)克隆两个仓库。在 `t3code-plugins` 和 `host` 的共同上级目录运行以下命令。先预览改动。

```sh
node t3code-plugins/kit.mjs plan host group-chat
```

核对改动后，在同一目录安装并检查状态。

```sh
node t3code-plugins/kit.mjs install host group-chat
node t3code-plugins/kit.mjs status host
```

确认 `plugins` 包含 `group-chat`，且 `changes` 为空，再按安装说明启动开发应用。

如需卸载，先停止开发服务，回到两个仓库的共同上级目录，再执行以下命令。

```sh
node t3code-plugins/kit.mjs remove host group-chat
```
