[中文首页](../../README.zh-CN.md) · [English](README.md)

# 实时步骤清单

在输入区旁查看计划和进度，区分待处理、进行中和已完成。

![导入修复任务的当前进度](../../docs/images/zh-CN/checklist.png)

## 原版对照

原版已有会话详情里的任务清单。把步骤进度放在输入框旁，可展开、收起和关闭。 [全部对照](../../docs/upstream.md#中文对照)

## 试一试

让能返回任务计划的 Agent 分步执行改动，查看当前步骤、展开活动、折叠或关闭清单。新请求也会更新已完成的目标提示。

## 权限与限制

读取会话已有计划和工具事件，未提供这类事件的模型可能只显示部分步骤。

## 让 Agent 安装

> 请按 mnsgdhr/t3code-plugins v0.1.8 的 [安装说明](../../INSTALL.md#中文安装说明)，在独立的 T3 Code v0.1.16 源码副本里只安装 `checklist`。展示改动和验证结果。保留现有账号、真实数据和系统权限。

按[安装说明](../../INSTALL.md#中文安装说明)克隆两个仓库。在 `t3code-plugins` 和 `host` 的共同上级目录运行以下命令。先预览改动。

```sh
node t3code-plugins/kit.mjs plan host checklist
```

核对改动后，在同一目录安装并检查状态。

```sh
node t3code-plugins/kit.mjs install host checklist
node t3code-plugins/kit.mjs status host
```

确认 `plugins` 包含 `checklist`，且 `changes` 为空，再按安装说明启动开发应用。

如需卸载，先停止开发服务，回到两个仓库的共同上级目录，再执行以下命令。

```sh
node t3code-plugins/kit.mjs remove host checklist
```
