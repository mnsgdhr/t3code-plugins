[Pivot Kit](../../README.md) / [中文目录](../../README.zh-CN.md)

# Smart Router · 智能路由

Choose a model per turn with four tiers, reasoning controls and quota fallback.

按每轮任务选择模型，支持四档规则、思考强度和额度不足时切换。

![Smart Router · component test with synthetic data](../../docs/images/smart-router.png)

## Try it

In Settings → Providers open 智能路由. Assign primary and alternate models to Cheap, Fast, Standard and Hard. Try a short rename and a design review. Inspect the selected tier and rate it. The local classifier, shadow evaluation and training controls are optional.

在设置的 Provider 中打开智能路由，给经济、高速、均衡、强推理四档选择主力和辅助模型。分别试一次简单改名和架构评审，查看分档并反馈。可选本地判档、影子评估及训练。

## Access and limits

Changes new-thread model preference and can route work to a different provider. Local models need disk and runtime tools. Check policy before exporting data or running evaluations.

会影响新会话的模型选择，请求可能交给其他提供方。本地判档需要运行环境与磁盘空间，导出数据和评估前请检查隐私。

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.1. Install only `smart-router` in a separate v0.1.14 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

```sh
node kit.mjs plan ../host smart-router
node kit.mjs install ../host smart-router
node kit.mjs remove ../host smart-router
```

Run the removal line only when you want to uninstall. Restart the development app after changing plugins.
