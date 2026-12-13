[t3code-plugins](../../README.md) / [中文目录](../../README.zh-CN.md)

# Quota Alerts · 用量提醒

Jump from an unavailable usage report to the provider that needs sign-in.

额度数据不可用时，从提示直接跳转到需要登录的服务。

## Upstream comparison · 原版对照

T3 Code v0.1.14 already has [usage notices](https://github.com/pingdotgg/t3code/blob/v0.1.14/apps/web/src/components/usage/UsageLimitsPooled.tsx). Link an actionable usage notice to the matching sign-in or setup page.

原版已有用量与异常提示。从需要处理的提示直接进入对应服务实例的登录或设置页。 [全部对照](../../docs/upstream.md#中文对照)

## Try it

Open Usage. When a supported provider reports missing authentication, choose Sign in. Verify the target environment and account before signing in.

在用量页查看提示。支持的服务报告未登录时，点 Sign in 前往对应设置，核对设备和账号后再登录。

## Access and limits

Availability depends on the provider’s usage report. This plugin cannot grant quota or sign in automatically.

依赖服务返回的用量状态，不会自动登录或增加额度。

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.2. Install only `usage-alerts` in a separate v0.1.14 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

```sh
node kit.mjs plan ../host usage-alerts
node kit.mjs install ../host usage-alerts
node kit.mjs remove ../host usage-alerts
```

Run the removal line only when you want to uninstall. Restart the development app after changing plugins.
