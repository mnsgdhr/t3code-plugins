[中文首页](../../README.zh-CN.md) · [English](README.md)

# PR 与 Issue 面板

把 PR 和 Issue 放到一起，查看关联及匹配依据。

## 原版对照

原版已有PR、Issue 页面及关联数据。集中对照 PR 与 Issue，展示关闭引用、分支名等匹配依据。 [全部对照](../../docs/upstream.md#中文对照)

## 试一试

在已连接仓库的侧边栏打开 PR 与 Issues，对照已关联和未关联项。关联依据包括跟踪器、关闭引用、编号、分支名和正文提及，点开原记录复核。

## 权限与限制

复用现有仓库连接，匹配结果不会自动关闭工单或合并代码。

## 让 Agent 安装

> 请按 mnsgdhr/t3code-plugins v0.1.8 的 [安装说明](../../INSTALL.md#中文安装说明)，在独立的 T3 Code v0.1.16 源码副本里只安装 `code-hub`。展示改动和验证结果。保留现有账号、真实数据和系统权限。

按[安装说明](../../INSTALL.md#中文安装说明)克隆两个仓库。在 `t3code-plugins` 和 `host` 的共同上级目录运行以下命令。先预览改动。

```sh
node t3code-plugins/kit.mjs plan host code-hub
```

核对改动后，在同一目录安装并检查状态。

```sh
node t3code-plugins/kit.mjs install host code-hub
node t3code-plugins/kit.mjs status host
```

确认 `plugins` 包含 `code-hub`，且 `changes` 为空，再按安装说明启动开发应用。

如需卸载，先停止开发服务，回到两个仓库的共同上级目录，再执行以下命令。

```sh
node t3code-plugins/kit.mjs remove host code-hub
```
