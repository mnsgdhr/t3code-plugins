[t3code-plugins](../../README.md) / [中文目录](../../README.zh-CN.md)

# Provider Controls · 模型服务管理

Expand provider settings inline and find enabled instances first.

在列表里直接展开设置，优先找到已启用的服务实例。

## Upstream comparison · 原版对照

T3 Code v0.1.14 already has [provider settings](https://github.com/pingdotgg/t3code/blob/v0.1.14/apps/web/src/components/settings/ProviderSettingsPanel.tsx). Expand settings inline, put enabled instances first and improve model refresh handling.

原版已有服务商设置。列表内展开设置，已启用实例优先，改进模型刷新失败处理。 [全部对照](../../docs/upstream.md#中文对照)

## Try it

Open Settings → Providers. Expand an instance, compare its settings, then switch to another. Enabled rows sort first. Model refresh handles per-instance failures independently.

进入设置的 Provider 列表，展开一个实例，再切换到另一个。已启用实例优先显示，模型刷新可分别处理单个实例失败。

## Access and limits

Uses the original provider permissions. Refresh can contact configured providers.

沿用原有权限，刷新可能访问已配置的模型服务。

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.2. Install only `provider-panel` in a separate v0.1.14 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

```sh
node kit.mjs plan ../host provider-panel
node kit.mjs install ../host provider-panel
node kit.mjs remove ../host provider-panel
```

Run the removal line only when you want to uninstall. Restart the development app after changing plugins.
