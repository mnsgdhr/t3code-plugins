[t3code-plugins](../../README.md) · [简体中文](README.zh-CN.md)

# Quota Alerts

Jump from an unavailable usage report to the provider that needs sign-in.

## Upstream comparison

T3 Code v0.1.16 already has [usage notices](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/usage/UsageLimitsPooled.tsx). Link an actionable usage notice to the matching sign-in or setup page.

## Try it

Open Usage. When a supported provider reports missing authentication, choose Sign in. Verify the target environment and account before signing in.

## Access and limits

Availability depends on the provider’s usage report. This plugin cannot grant quota or sign in automatically.

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.7. Install only `usage-alerts` in a separate v0.1.16 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

From the plugin repository, preview the changes. These commands assume the adjacent `host` checkout from the [installation guide](../../INSTALL.md).

```sh
node kit.mjs plan ../host usage-alerts
```

Review the preview, then install and check the result. Restart the development app.

```sh
node kit.mjs install ../host usage-alerts
node kit.mjs status ../host
```

To uninstall later, stop the dev server and run this separately.

```sh
node kit.mjs remove ../host usage-alerts
```
