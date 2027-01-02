[中文首页](../../README.zh-CN.md) · [English](README.md)

# 项目开发日志

把多个会话整理成可编辑的需求时间线，回到原对话追踪改动。

切换语言后打开或同步项目日志，Markdown 的标题、字段和空状态会跟随中英文界面。多人共用同一目录时以最后一次导出的语言为准，原始消息和手写笔记保持原文。

**新增功能**　[演示动图](../../docs/images/zh-CN/devlog.gif)

![结账项目的六个需求节点](../../docs/images/zh-CN/devlog.png)

## 原版对照

原版已有项目会话。跨会话整理需求卡片，按时间排列，可合并、拆分和回到原对话。 [全部对照](../../docs/upstream.md#中文对照)

## 试一试

从项目会话顶部打开开发日志，同步后点卡片回看原始对话。可以合并重复需求、拆分迭代、编辑标题。装有 sidebar 时也能从项目行进入。

同步后，打开项目里的 `docs/project-log/CHANGES.md`。在[导出示例](../../docs/examples/devlog/zh-CN/CHANGES.md)的表格中找到 `src/webhook.ts`，再往下看 `REQ-001` 和 `REQ-002`。两次修改分别用来核对支付金额和避免重复发送收据。

## 权限与限制

会读取项目历史。导出到工作区的 Markdown 可能包含原始提示词和项目信息，提交前请检查。

## 让 Agent 安装

> 请按 mnsgdhr/t3code-plugins v0.1.8 的 [安装说明](../../INSTALL.md#中文安装说明)，在独立的 T3 Code v0.1.16 源码副本里只安装 `devlog`。展示改动和验证结果。保留现有账号、真实数据和系统权限。

按[安装说明](../../INSTALL.md#中文安装说明)克隆两个仓库。在 `t3code-plugins` 和 `host` 的共同上级目录运行以下命令。先预览改动。

```sh
node t3code-plugins/kit.mjs plan host devlog
```

核对改动后，在同一目录安装并检查状态。

```sh
node t3code-plugins/kit.mjs install host devlog
node t3code-plugins/kit.mjs status host
```

确认 `plugins` 包含 `devlog`，且 `changes` 为空，再按安装说明启动开发应用。

如需卸载，先停止开发服务，回到两个仓库的共同上级目录，再执行以下命令。

```sh
node t3code-plugins/kit.mjs remove host devlog
```
