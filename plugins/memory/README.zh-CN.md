[中文首页](../../README.zh-CN.md) · [English](README.md)

# 记忆与技能库

审核自动提取的经验，按项目召回上下文，把有用的记录提升为技能。

**新增功能**　[演示动图](../../docs/images/zh-CN/memory.gif)

![记忆详情与升格为技能的入口](../../docs/images/zh-CN/memory.png)

## 原版对照

原版已有服务商提供的技能。自动提取、审核和召回项目经验，把选中的记录转成技能。 [全部对照](../../docs/upstream.md#中文对照)

## 试一试

从记忆与技能入口审核候选记录。输入一条提示预览召回，再启用、编辑或删除。还可导入技能并单独开关。完成的任务可触发提取，生效的上下文会参与后续会话。

## 权限与限制

可读取本机记忆并将内容注入模型请求。同步操作可写项目规则文件或技能链接，避免导入敏感内容。

## 让 Agent 安装

> 请按 mnsgdhr/t3code-plugins v0.1.8 的 [安装说明](../../INSTALL.md#中文安装说明)，在独立的 T3 Code v0.1.16 源码副本里只安装 `memory`。展示改动和验证结果。保留现有账号、真实数据和系统权限。

按[安装说明](../../INSTALL.md#中文安装说明)克隆两个仓库。在 `t3code-plugins` 和 `host` 的共同上级目录运行以下命令。先预览改动。

```sh
node t3code-plugins/kit.mjs plan host memory
```

核对改动后，在同一目录安装并检查状态。

```sh
node t3code-plugins/kit.mjs install host memory
node t3code-plugins/kit.mjs status host
```

确认 `plugins` 包含 `memory`，且 `changes` 为空，再按安装说明启动开发应用。

如需卸载，先停止开发服务，回到两个仓库的共同上级目录，再执行以下命令。

```sh
node t3code-plugins/kit.mjs remove host memory
```
