[t3code-plugins](../../README.md) · [简体中文](README.zh-CN.md)

# Provider Controls

Expand provider settings inline and find enabled instances first.

## Upstream comparison

T3 Code v0.1.16 already has [provider settings](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/settings/ProviderSettingsPanel.tsx). Expand settings inline, put enabled instances first and improve model refresh handling.

## Try it

Open Settings → Providers. Expand an instance, compare its settings, then switch to another. Enabled rows sort first. Model refresh handles per-instance failures independently.

## Access and limits

Uses the original provider permissions. Refresh can contact configured providers.

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.6. Install only `provider-panel` in a separate v0.1.16 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

From the plugin repository, preview the changes. These commands assume the adjacent `host` checkout from the [installation guide](../../INSTALL.md).

```sh
node kit.mjs plan ../host provider-panel
```

Review the preview, then install and check the result. Restart the development app.

```sh
node kit.mjs install ../host provider-panel
node kit.mjs status ../host
```

To uninstall later, stop the dev server and run this separately.

```sh
node kit.mjs remove ../host provider-panel
```
