![t3code-plugins · 15 个可按需安装的非官方源码插件](docs/images/zh-CN/t3code-plugins.svg)

[English](README.md) · [按任务选插件](plugins/) · [安装说明](INSTALL.md#中文安装说明) · [截图与动图](docs/gallery.zh-CN.md) · [与原版的区别](docs/upstream.md#中文对照) · [验证结果](docs/verification.md) · [版本发布](https://github.com/mnsgdhr/t3code-plugins/releases)

**t3code-plugins 是适用于 T3 Code v0.1.16 的非官方源码插件合集**，独立维护，与 T3 Tools, Inc. 无隶属或背书关系。目前为源码预览版，需要本地开发环境。可在 T3 Code 的语言设置中切换简体中文和英文。

**已经在用 T3 Code v0.1.17 或更高版本？** 插件集 v0.1.8 首次安装需要 v0.1.16 源码。请[在新目录中克隆指定版本](#manual-install)，无需回退现有项目。

<a id="pick-a-plugin"></a>

# t3code-plugins · 8 个新增功能，7 个原版增强

**6 个精选插件**　[清理中心](#cleanup-hub) · [多 Agent 群聊](#group-chat) · [智能路由](#smart-router) · [结构化侧边栏](#sidebar) · [项目开发日志](#devlog) · [记忆与技能库](#memory) · [其余 9 个插件](#more)

用过插件？可自愿[反馈安装和实际使用情况](https://github.com/mnsgdhr/t3code-plugins/issues/new?template=usage.yml)。GitHub 账号和选项会公开。[先在本机核对](INSTALL.md#usage-feedback)。

<a id="cleanup-hub"></a>

## 新增 · [清理中心](plugins/cleanup-hub/README.zh-CN.md) · `cleanup-hub`

**Agent 留下的压缩包，是临时备份，还是交付给客户的唯一副本？** 展开文件组，查看占用空间、最近修改时间和关联的用户请求。拿不准时，点「问项目 Agent」，让它结合代码引用和提交记录给出理由。

| 你想做什么 | 清理中心怎么处理 |
| --- | --- |
| 先看看能删哪些文件 | 选「试扫预览」，原文件留在原处。 |
| 清走临时文件，又担心明天还要用 | 移入隔离区，默认保留 **7 天**。同名文件已存在时，还原会另存一份。 |
| 现在就腾出空间 | 先查闲置项目的 `node_modules`、`.venv` 等缓存。**删除整个目录，跳过隔离区**。请先确认能重建。 |

隔离中的文件仍占磁盘空间。需要保留的文件可以永久固定。[查看完整示例、自动清理规则和恢复步骤 →](plugins/cleanup-hub/README.zh-CN.md)

<p align="center">
  <img src="docs/images/zh-CN/cleanup-hub.gif" alt="扫描项目，在人工复核队列中隔离一份日志，再从 7 天隔离区还原">
</p>

扫描两份日志，只把 860 KB 的 `render-preview.log` 移入隔离区，再将它还原到原路径。另一份日志留在原处。

<details>
<summary>静态截图 · 人工复核队列中的两份日志和各自的处理选项</summary>

![人工复核队列中的两份日志和各自的处理选项](docs/images/zh-CN/cleanup-hub.png)

在原版 T3 Code v0.1.16 上仅安装清理中心，用 Chromium 操作测试项目。还原后的文件与原文件逐字节一致。动图加了指针提示，缩短了等待时间。

</details>

复制下面的指令给编程 Agent，或[自己预览改动](#manual-install)。其他精选插件的演示下方也有各自的安装指令。

```text
请从 https://github.com/mnsgdhr/t3code-plugins 的 v0.1.8 版本只安装 cleanup-hub。
先读 INSTALL.md，在独立的上游 v0.1.16 源码副本里预览、安装并验证，
最后告诉我怎么打开和卸载。不要动现有应用、真实数据、凭据或模型账号。
```

以下为 Chromium 实录，使用示例数据和预先编写的群聊发言。也可浏览[静态图集](docs/gallery.zh-CN.md)。

<a id="group-chat"></a>

## 01　[多 Agent 群聊](plugins/group-chat/README.zh-CN.md)

**新增功能** · `group-chat`

同一条支付通知重复送达，怎样避免重复扣款？让 2–6 个 Agent 一起审查方案，指定监督员，限制讨论轮数，最后导出 Markdown 记录。

<p align="center">
  <img src="docs/images/zh-CN/group-chat.gif" alt="切换成员模型，设置最多 6 轮，再查看示例讨论的上下文。">
</p>

切换成员模型，设置最多 6 轮，再查看示例讨论的上下文。

<details>
<summary>只安装 group-chat · 复制给编程 Agent</summary>

```text
请从 https://github.com/mnsgdhr/t3code-plugins 的 v0.1.8 版本只安装 group-chat。
先读 INSTALL.md，在独立的上游 v0.1.16 源码副本里预览、安装并验证，
最后告诉我怎么打开和卸载。不要动现有应用、真实数据、凭据或模型账号。
```

</details>

<details>
<summary>静态截图 · 三个 Agent 讨论支付回调重试</summary>

![三个智能体讨论支付回调重试](docs/images/zh-CN/group-chat.png)

</details>

<a id="smart-router"></a>

## 02　[智能路由](plugins/smart-router/README.zh-CN.md)

**新增功能** · `smart-router`

小改动交给轻量模型，架构评审交给强推理模型。每轮按任务自动分档，可配置主备模型、思考强度和额度不足时的切换策略。

<p align="center">
  <img src="docs/images/zh-CN/smart-router.gif" alt="调整分档模型和思考强度，再恢复推荐配置。">
</p>

调整分档模型和思考强度，再恢复推荐配置。

<details>
<summary>只安装 smart-router · 复制给编程 Agent</summary>

```text
请从 https://github.com/mnsgdhr/t3code-plugins 的 v0.1.8 版本只安装 smart-router。
先读 INSTALL.md，在独立的上游 v0.1.16 源码副本里预览、安装并验证，
最后告诉我怎么打开和卸载。不要动现有应用、真实数据、凭据或模型账号。
```

</details>

<details>
<summary>静态截图 · 路由规则与返工自动升档</summary>

![智能路由规则和自动升档](docs/images/zh-CN/smart-router.png)

</details>

<a id="sidebar"></a>

## 03　[结构化侧边栏](plugins/sidebar/README.zh-CN.md)

**原版增强** · `sidebar`

原版支持按仓库或路径分组。新增的 **设备 → Agent → 项目 → 会话** 四级树可以把本机的代码审查和远端的构建任务分开，支持隐藏与恢复分支。

<p align="center">
  <img src="docs/images/zh-CN/sidebar.gif" alt="依次收起项目、Agent 和设备，再逐层展开。">
</p>

依次收起项目、Agent 和设备，再逐层展开。

<details>
<summary>只安装 sidebar · 复制给编程 Agent</summary>

```text
请从 https://github.com/mnsgdhr/t3code-plugins 的 v0.1.8 版本只安装 sidebar。
先读 INSTALL.md，在独立的上游 v0.1.16 源码副本里预览、安装并验证，
最后告诉我怎么打开和卸载。不要动现有应用、真实数据、凭据或模型账号。
```

</details>

<details>
<summary>静态截图 · 两台设备上的项目与会话分支</summary>

![设备、项目和会话分支](docs/images/zh-CN/sidebar.png)

</details>

<a id="devlog"></a>

## 04　[项目开发日志](plugins/devlog/README.zh-CN.md)

**新增功能** · `devlog`

从最初的结账需求追到上线，把分散在多个会话里的改动整理成需求卡片。可合并重复需求、拆分迭代，或回到原会话查看决策。

<p align="center">
  <img src="docs/images/zh-CN/devlog.gif" alt="悬停查看回调验证、失败重试和上线三个节点的子任务。">
</p>

为什么 `src/webhook.ts` 改了两次？[打开导出的 Markdown](docs/examples/devlog/zh-CN/CHANGES.md)，查出每次修改对应的需求。示例使用模拟的结账数据。

<details>
<summary>只安装 devlog · 复制给编程 Agent</summary>

```text
请从 https://github.com/mnsgdhr/t3code-plugins 的 v0.1.8 版本只安装 devlog。
先读 INSTALL.md，在独立的上游 v0.1.16 源码副本里预览、安装并验证，
最后告诉我怎么打开和卸载。不要动现有应用、真实数据、凭据或模型账号。
```

</details>

<details>
<summary>静态截图 · 结账项目的六个需求节点</summary>

![结账项目的六个需求节点](docs/images/zh-CN/devlog.png)

</details>

<a id="memory"></a>

## 05　[记忆与技能库](plugins/memory/README.zh-CN.md)

**新增功能** · `memory`

上次怎样解决回调重复执行？从历史会话中提取经验，按项目、类别和标签查找，审核后可以将解决方案转为可复用的技能。

<p align="center">
  <img src="docs/images/zh-CN/memory.gif" alt="用 「支付」标签和项目知识交叉筛选，再切换到 「部署」标签。">
</p>

用 「支付」标签和项目知识交叉筛选，再切换到 「部署」标签。

<details>
<summary>只安装 memory · 复制给编程 Agent</summary>

```text
请从 https://github.com/mnsgdhr/t3code-plugins 的 v0.1.8 版本只安装 memory。
先读 INSTALL.md，在独立的上游 v0.1.16 源码副本里预览、安装并验证，
最后告诉我怎么打开和卸载。不要动现有应用、真实数据、凭据或模型账号。
```

</details>

<details>
<summary>静态截图 · 记忆详情与升格为技能的入口</summary>

![记忆详情与升格为技能的入口](docs/images/zh-CN/memory.png)

</details>

<a id="more"></a>

## 其余 9 个插件

### 新增功能 · 3

| 插件 | 增加了什么 |
|---|---|
| [个人助理](plugins/bot/README.zh-CN.md) · `bot` | 在同一对话里起草邮件、查看日历，或派发任务给已连接的设备。 |
| [白板附件](plugins/whiteboard/README.zh-CN.md) · `whiteboard` | 在输入框旁画流程或布局，直接作为 PNG 附件发送。 |
| [桌面控制工具](plugins/desktop-mcp/README.zh-CN.md) · `desktop-mcp` | 向 MCP 提供 macOS 窗口列表、界面检查、截图和操作四类工具。 |

### 原版增强 · 6

| 插件 | 增加了什么 |
|---|---|
| [PR 与 Issue 面板](plugins/code-hub/README.zh-CN.md) · `code-hub` | 将原有的 PR 和 Issue 放在同一页，展示匹配关系和依据。 |
| [实时步骤清单](plugins/checklist/README.zh-CN.md) · `checklist` | 把会话详情里的任务清单放到输入框旁，跟踪当前步骤。 |
| [外部会话自动同步](plugins/session-sync/README.zh-CN.md) · `session-sync` | 在原有导入能力上增加连接时同步和页面可见时每两分钟刷新。 |
| [模型服务管理](plugins/provider-panel/README.zh-CN.md) · `provider-panel` | 在服务商列表内展开设置，已启用的实例排在前面。 |
| [用量提醒](plugins/usage-alerts/README.zh-CN.md) · `usage-alerts` | 从用量异常提示直接进入对应账号的登录或设置页。 |
| [会话占用恢复](plugins/session-recovery/README.zh-CN.md) · `session-recovery` | 在 Codex 占用错误处，从最近完成的运行分叉继续。 |

<a id="manual-install"></a>

## 预览并安装清理中心

准备 Git 和 Node.js 22 或更高版本，在空目录中运行以下命令。预览会列出 `cleanup-hub` 将改动的文件，宿主源码保持原样。

```sh
git clone --branch v0.1.8 --depth 1 https://github.com/mnsgdhr/t3code-plugins.git
git clone --branch v0.1.16 --depth 1 -c core.autocrlf=false -c core.longpaths=true https://github.com/pingdotgg/t3code.git host
node t3code-plugins/kit.mjs plan host cleanup-hub
```

核对文件清单后，安装插件并检查结果。

```sh
node t3code-plugins/kit.mjs install host cleanup-hub
node t3code-plugins/kit.mjs status host
```

首次只安装清理中心时，`status` 应正常退出并显示以下结果。

```json
{ "plugins": ["cleanup-hub"], "changes": [] }
```

先看 `plugins` 是否包含 `cleanup-hub`，再看 `changes` 是否为空。未安装任何插件的干净副本也会显示 `"changes": []`。

进入 `host` 目录后，用 [Vite+](https://viteplus.dev/) 启动 T3 Code v0.1.16。它会根据宿主的 `package.json` 选择 Node.js 26.14.0。

```sh
cd host
vp i --frozen-lockfile
vp run dev
```

打开终端给出的私密配对链接，在侧边栏打开**清理中心**。首次预演请用测试项目。扫描可能读取会话记录并消耗模型额度。

**可选 · 在本机核对安装结果。** 安装成功后，卸载前可在 `host` 目录运行以下命令。它只会打印[反馈草稿链接](INSTALL.md#usage-feedback)，不会发送数据。

```sh
node ../t3code-plugins/usage.mjs .
```

草稿只预选已安装的插件。仅体验演示时，请勿勾选「实际使用」。开发和测试安装请勿提交。如愿意公开 GitHub 账号和选项，请亲自确认并提交。

卸载前，请先还原需要的隔离文件。停止开发服务后，在 `host` 目录运行以下命令。

```sh
node ../t3code-plugins/kit.mjs remove . cleanup-hub
```

## 安装前须知

- 可以在同一份源码里增装或卸载。部分插件共享组件、类型和 SQLite 迁移。卸载只还原源码，会保留已产生的数据。
- 目前支持本地源码版 Web 和对应服务端。已安装的桌面二进制、在线托管版及手机原生客户端不能直接加载。
- 自动同步会导入外部会话，记忆可能进入后续模型请求。Bot 和桌面 MCP 可以执行实际操作。请先阅读[权限说明](INSTALL.md#权限说明)。
- 截图来自带模拟数据的真实组件测试。中英文页面分别使用对应语言的界面实录。

觉得好用，可以点个 **Star**。如果遇到问题，请附上插件 ID 和最小复现步骤[提交反馈](https://github.com/mnsgdhr/t3code-plugins/issues/new/choose)。

[MIT 源码许可](LICENSE) · [来源](NOTICE.md) · [安全反馈](SECURITY.md)
