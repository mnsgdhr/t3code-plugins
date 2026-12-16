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

> 请按 mnsgdhr/t3code-plugins v0.1.6 的 [安装说明](../../INSTALL.md#中文安装说明)，在独立的 T3 Code v0.1.16 源码副本里只安装 `code-hub`。展示改动和验证结果。保留现有账号、真实数据和系统权限。

在插件仓库目录中运行预览。以下命令假设已按[安装说明](../../INSTALL.md#中文安装说明)准备好同级的 `host` 目录。

```sh
node kit.mjs plan ../host code-hub
```

核对改动后安装并检查状态，然后重启开发应用。

```sh
node kit.mjs install ../host code-hub
node kit.mjs status ../host
```

仅在需要卸载时，停止开发服务并单独执行以下命令。

```sh
node kit.mjs remove ../host code-hub
```
