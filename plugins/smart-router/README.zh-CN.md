[中文首页](../../README.zh-CN.md) · [English](README.md)

# 智能路由

按每轮任务选择模型，支持四档规则、思考强度和额度不足时切换。

**新增功能**　[演示动图](../../docs/images/zh-CN/smart-router.gif)

![智能路由规则和自动升档](../../docs/images/zh-CN/smart-router.png)

## 原版对照

原版已有模型选择器。每轮按任务分四档，选择模型和思考强度，额度不足时切换。 [全部对照](../../docs/upstream.md#中文对照)

## 试一试

在设置的 Provider 中打开智能路由，给经济、高速、均衡、强推理四档选择主力和辅助模型。分别试一次简单改名和架构评审，查看分档并反馈。可选本地判档、影子评估及训练。

## 权限与限制

会影响新会话的模型选择，请求可能交给其他提供方。本地判档需要运行环境与磁盘空间，导出数据和评估前请检查隐私。

## 让 Agent 安装

> 请按 mnsgdhr/t3code-plugins v0.1.8 的 [安装说明](../../INSTALL.md#中文安装说明)，在独立的 T3 Code v0.1.16 源码副本里只安装 `smart-router`。展示改动和验证结果。保留现有账号、真实数据和系统权限。

按[安装说明](../../INSTALL.md#中文安装说明)克隆两个仓库。在 `t3code-plugins` 和 `host` 的共同上级目录运行以下命令。先预览改动。

```sh
node t3code-plugins/kit.mjs plan host smart-router
```

核对改动后，在同一目录安装并检查状态。

```sh
node t3code-plugins/kit.mjs install host smart-router
node t3code-plugins/kit.mjs status host
```

确认 `plugins` 包含 `smart-router`，且 `changes` 为空，再按安装说明启动开发应用。

如需卸载，先停止开发服务，回到两个仓库的共同上级目录，再执行以下命令。

```sh
node t3code-plugins/kit.mjs remove host smart-router
```
