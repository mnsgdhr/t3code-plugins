![t3code-plugins · 14 个可按需安装的非官方源码插件](docs/images/t3code-plugins.svg)

[English](README.md) · [安装说明](INSTALL.md) · [截图](docs/gallery.md) · [与原版的区别](docs/upstream.md#中文对照) · [验证结果](docs/verification.md) · [版本发布](https://github.com/mnsgdhr/t3code-plugins/releases)

**t3code-plugins 是适用于 T3 Code v0.1.14 的非官方源码插件合集**，独立维护，与 T3 Tools, Inc. 无隶属或背书关系。首版为预览版，需要本地源码环境。

# t3code-plugins · 14 个可按需安装的非官方插件

想让几个模型一起排查一个问题，可以只装群聊。选好成员和监督员，限定讨论轮数，决定是否携带最近对话。中途能插话，结束后可导出 Markdown 记录。

[![群聊的成员选择、监督员和分析模式](docs/images/group-chat.png)](plugins/group-chat/)

**复制给你的 Agent**

```text
请从 https://github.com/mnsgdhr/t3code-plugins 的 v0.1.2 版本只安装 group-chat。
先读 INSTALL.md，在独立的上游 v0.1.14 源码副本里预览、安装并验证，
最后告诉我怎么打开和卸载。不要动现有应用、真实数据、凭据或模型账号。
```

把 `group-chat` 换成下表中的任意 ID 即可。只想先试界面，可以从 `sidebar` 或 `whiteboard` 开始，不需要调用模型。

| 插件 | 能做什么 |
|---|---|
| [多 Agent 群聊](plugins/group-chat/) · `group-chat` | 让 2–6 个 Agent 对同一问题给出意见，监督员跟踪新增证据，汇总 Markdown 报告。 |
| [智能路由](plugins/smart-router/) · `smart-router` | 按每轮任务选择模型，支持四档规则、思考强度和额度不足时切换。 |
| [结构化侧边栏](plugins/sidebar/) · `sidebar` | 按设备 → Agent → 项目 → 会话浏览，支持隐藏和恢复。 |
| [项目开发日志](plugins/devlog/) · `devlog` | 把多个会话整理成可编辑的需求时间线，回到原对话追踪改动。 |
| [个人助理](plugins/bot/) · `bot` | 在同一对话里起草邮件、查看日历，或派发任务给已连接的设备。 |
| [记忆与技能库](plugins/memory/) · `memory` | 审核自动提取的经验，按项目召回上下文，把有用的记录提升为技能。 |
| [PR 与 Issue 面板](plugins/code-hub/) · `code-hub` | 把 PR 和 Issue 放到一起，查看关联及匹配依据。 |
| [白板附件](plugins/whiteboard/) · `whiteboard` | 在输入框旁画流程或布局，直接作为 PNG 附件发送。 |
| [实时步骤清单](plugins/checklist/) · `checklist` | 在输入区旁查看计划和进度，区分待处理、进行中和已完成。 |
| [外部会话自动同步](plugins/session-sync/) · `session-sync` | 连接时自动同步外部编码会话，页面可见时每两分钟刷新。 |
| [模型服务管理](plugins/provider-panel/) · `provider-panel` | 在列表里直接展开设置，优先找到已启用的服务实例。 |
| [用量提醒](plugins/usage-alerts/) · `usage-alerts` | 额度数据不可用时，从提示直接跳转到需要登录的服务。 |
| [会话占用恢复](plugins/session-recovery/) · `session-recovery` | Codex 会话被占用时，可从最近一次完成的运行分叉继续。 |
| [桌面控制工具](plugins/desktop-mcp/) · `desktop-mcp` | 向 MCP 提供 macOS 窗口列表、界面检查、截图和操作四类工具。 |

## 从需求卡片回到对话

[![项目开发日志的六张需求卡片](docs/images/devlog.png)](plugins/devlog/)

从项目会话点「开发日志」，就能把散落在不同会话里的改动串起来。点卡片可回看原对话、合并重复需求或拆分迭代。

## 安装前须知

- 可以在同一份源码里增装或卸载。部分插件共享组件、类型和 SQLite 迁移。卸载只还原源码，会保留已产生的数据。
- 目前支持本地源码版 Web 和对应服务端。已安装的桌面二进制、在线托管版及手机原生客户端不能直接加载。
- 自动同步会导入外部会话，记忆可能进入后续模型请求。Bot 和桌面 MCP 可以执行实际操作。请先阅读[权限说明](INSTALL.md)。
- 截图来自带模拟数据的真实组件测试。首版界面中英文混合，欢迎贡献翻译。

觉得好用，可以点个 **Star**。如果遇到问题，请附上插件 ID 和最小复现步骤[提交反馈](https://github.com/mnsgdhr/t3code-plugins/issues/new/choose)。

[MIT 源码许可](LICENSE) · [来源](NOTICE.md) · [安全反馈](SECURITY.md)
