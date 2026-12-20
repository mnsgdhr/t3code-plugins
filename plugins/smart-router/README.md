[t3code-plugins](../../README.md) · [简体中文](README.zh-CN.md)

# Smart Router

Choose a model per turn with four tiers, reasoning controls and quota fallback.

**New feature**　[GIF demo](../../docs/images/en/smart-router.gif)

![Routing rules and automatic escalation · sample data](../../docs/images/en/smart-router.png)

## Upstream comparison

T3 Code v0.1.16 already has a [model picker](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/chat/ProviderModelPicker.tsx). Classify each turn into four tiers, choose a model and retry on quota limits.

## Try it

In Settings → Providers open Smart Router. Assign primary and alternate models to Cheap, Fast, Standard and Hard. Try a short rename and a design review. Inspect the selected tier and rate it. The local classifier, shadow evaluation and training controls are optional.

## Access and limits

Changes new-thread model preference and can route work to a different provider. Local models need disk and runtime tools. Check policy before exporting data or running evaluations.

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.7. Install only `smart-router` in a separate v0.1.16 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

From the plugin repository, preview the changes. These commands assume the adjacent `host` checkout from the [installation guide](../../INSTALL.md).

```sh
node kit.mjs plan ../host smart-router
```

Review the preview, then install and check the result. Restart the development app.

```sh
node kit.mjs install ../host smart-router
node kit.mjs status ../host
```

To uninstall later, stop the dev server and run this separately.

```sh
node kit.mjs remove ../host smart-router
```
