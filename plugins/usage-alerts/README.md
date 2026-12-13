[t3code-plugins](../../README.md) · [简体中文](README.zh-CN.md)

# Quota Alerts

Jump from an unavailable usage report to the provider that needs sign-in.

## Upstream comparison

T3 Code v0.1.14 already has [usage notices](https://github.com/pingdotgg/t3code/blob/v0.1.14/apps/web/src/components/usage/UsageLimitsPooled.tsx). Link an actionable usage notice to the matching sign-in or setup page.

## Try it

Open Usage. When a supported provider reports missing authentication, choose Sign in. Verify the target environment and account before signing in.

## Access and limits

Availability depends on the provider’s usage report. This plugin cannot grant quota or sign in automatically.

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.3. Install only `usage-alerts` in a separate v0.1.14 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

```sh
node kit.mjs plan ../host usage-alerts
node kit.mjs install ../host usage-alerts
node kit.mjs remove ../host usage-alerts
```

Run the removal line only when you want to uninstall. Restart the development app after changing plugins.
