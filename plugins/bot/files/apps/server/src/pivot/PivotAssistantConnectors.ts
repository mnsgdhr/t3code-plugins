// @effect-diagnostics nodeBuiltinImport:off -- Uses node:crypto for OAuth state tokens.
import * as NodeCrypto from "node:crypto";

import {
  PivotAssistantError,
  type PivotConnectorCatalogItem,
  type PivotGoogleCalendarEvent,
  type PivotGoogleDriveFile,
  type PivotGoogleEmailSummary,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { type PivotAssistantServiceShape } from "./PivotAssistantService.ts";
import { nowIsoString, toAssistantError } from "./PivotAssistantPlanner.ts";
import {
  buildGoogleAuthorizeUrl,
  buildGoogleScopes,
  createPkcePair,
  exchangeGoogleAuthCode,
  type FetchLike,
  fetchGoogleUserInfo,
  listCalendarEvents,
  listGmailMessages,
  refreshGoogleAccessToken,
  searchDriveFiles,
} from "./PivotGoogleClient.ts";
import {
  COMPOSIO_APP_CATALOG,
  createComposioConnectLink,
  deleteComposioConnectedAccount,
  ensureComposioAuthConfig,
  listComposioConnectedAccounts,
} from "./PivotComposioClient.ts";
import {
  createDefaultComposioRecord,
  createDefaultGoogleRecord,
  type PivotConnectorStoreShape,
  resolveComposioCallbackUrl,
  resolveEnvComposioApiKey,
  resolveEnvGoogleCredentials,
  resolveGoogleRedirectUri,
  toSafeComposioConnectorState,
  toSafeGoogleConnectorState,
} from "./PivotConnectorStore.ts";

const isPivotAssistantError = Schema.is(PivotAssistantError);

export interface PivotAssistantConnectorsDeps {
  readonly fetchImpl: FetchLike;
  readonly connectorStore: PivotConnectorStoreShape;
  readonly validateSafeOrigin: (origin?: string) => string | undefined;
}

export function makePivotAssistantConnectors(deps: PivotAssistantConnectorsDeps) {
  const { fetchImpl, connectorStore, validateSafeOrigin } = deps;

  const buildConnectorsCatalog = Effect.fn("PivotAssistantService.buildConnectorsCatalog")(
    function* (origin?: string) {
      const [googleRecord, composioRecord] = yield* Effect.all([
        connectorStore.getGoogleRecord(),
        connectorStore.getComposioRecord(),
      ]);
      const googleState = toSafeGoogleConnectorState(googleRecord, origin);
      const composioState = toSafeComposioConnectorState(composioRecord);
      const composioGoogleConnected = composioState.apps.some(
        (a) =>
          (a.app === "gmail" || a.app === "googlecalendar" || a.app === "googledrive") &&
          a.status === "connected",
      );
      const googleConnectedAny = googleState.connected || composioGoogleConnected;
      const googleStatus: PivotConnectorCatalogItem["status"] = googleConnectedAny
        ? googleState.lastError
          ? "error"
          : "connected"
        : "disconnected";

      const composioNotionConnected = composioState.apps.some(
        (a) => a.app === "notion" && a.status === "connected",
      );
      const composioStripeConnected = composioState.apps.some(
        (a) => a.app === "stripe" && a.status === "connected",
      );
      const composioGithubConnected = composioState.apps.some(
        (a) => a.app === "github" && a.status === "connected",
      );
      const composioAnyConnected = composioState.apps.some((a) => a.status === "connected");

      const items: PivotConnectorCatalogItem[] = [
        {
          id: "composio",
          name: "Composio 一键连接通道",
          description:
            "填入 1 个 Composio API Key，免建 Google Cloud 项目直接一键 OAuth 登录 Gmail、Calendar、Drive、Notion、Stripe 与 GitHub。",
          status: composioAnyConnected ? "connected" : "disconnected",
          capabilities: ["Gmail", "Calendar", "Drive", "Notion", "Stripe", "GitHub"],
          composio: composioState,
        },
        {
          id: "google",
          name: "Google Workspace",
          description:
            "打通 Gmail 邮件检索/草稿/发送、Google Calendar 日程读取/预约、Google Drive 文档搜索（支持自建 OAuth 或 Composio）。",
          status: googleStatus,
          capabilities: ["Gmail", "Calendar", "Drive & Docs"],
          google: googleState,
        },
        {
          id: "notion",
          name: "Notion",
          description: "搜索、阅读和编辑页面与数据库工作区。",
          status: composioNotionConnected ? "connected" : "disconnected",
          capabilities: ["Pages", "Databases", "Notes"],
        },
        {
          id: "stripe",
          name: "Stripe",
          description: "查询收款流水、客户订阅与收入账单。",
          status: composioStripeConnected ? "connected" : "disconnected",
          capabilities: ["Payments", "Subscriptions", "Invoices"],
        },
        {
          id: "github",
          name: "GitHub",
          description: "议题和 PR 中的提及、代码仓库与工作流事件。",
          status: composioGithubConnected ? "connected" : "disconnected",
          capabilities: ["Issues", "Pull Requests", "Repos"],
        },
      ];
      return items;
    },
  );

  const getValidGoogleAccessToken = Effect.fn("PivotAssistantService.getValidGoogleAccessToken")(
    function* () {
      const record = yield* connectorStore.getGoogleRecord();
      if (!record.accessToken) {
        return yield* new PivotAssistantError({
          message: "Google 尚未连接，请先在「App 连接器」中完成授权连接。",
        });
      }

      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      const expiresOpt = record.tokenExpiresAt
        ? DateTime.make(record.tokenExpiresAt)
        : Option.none();
      const expiresAtMs = Option.isSome(expiresOpt)
        ? DateTime.toEpochMillis(expiresOpt.value)
        : Number.NaN;
      const needsRefresh = Number.isFinite(expiresAtMs) && expiresAtMs - nowMs < 60_000;
      if (needsRefresh && record.refreshToken) {
        const envCreds = resolveEnvGoogleCredentials();
        const clientId = record.clientId ?? envCreds.clientId;
        const clientSecret = record.clientSecret ?? envCreds.clientSecret;
        if (clientId) {
          const refreshed = yield* Effect.tryPromise({
            try: () =>
              refreshGoogleAccessToken(
                {
                  refreshToken: record.refreshToken!,
                  clientId,
                  clientSecret,
                },
                fetchImpl,
              ),
            catch: (cause) => toAssistantError("Google Token 自动续期失败", cause),
          });
          const refreshedNowMs = DateTime.toEpochMillis(yield* DateTime.now);
          const nextExpiresAt = refreshed.expiresInSeconds
            ? DateTime.formatIso(
                DateTime.makeUnsafe(refreshedNowMs + refreshed.expiresInSeconds * 1_000),
              )
            : record.tokenExpiresAt;
          const updated = yield* connectorStore.updateGoogleRecord((curr) => ({
            ...curr,
            accessToken: refreshed.accessToken,
            refreshToken: refreshed.refreshToken ?? curr.refreshToken,
            tokenExpiresAt: nextExpiresAt,
            lastError: null,
          }));
          return { token: updated.accessToken!, email: updated.accountEmail };
        }
      }

      return { token: record.accessToken, email: record.accountEmail };
    },
  );

  const listConnectors: PivotAssistantServiceShape["listConnectors"] = Effect.fn(
    "PivotAssistantService.listConnectors",
  )(function* (input) {
    const connectors = yield* buildConnectorsCatalog(input.origin);
    return { connectors: [...connectors] };
  });

  const saveGoogleConfig: PivotAssistantServiceShape["saveGoogleConfig"] = Effect.fn(
    "PivotAssistantService.saveGoogleConfig",
  )(function* (input) {
    const updated = yield* connectorStore.updateGoogleRecord((curr) => ({
      ...curr,
      clientId: input.clientId !== undefined ? input.clientId.trim() || null : curr.clientId,
      clientSecret:
        input.clientSecret !== undefined ? input.clientSecret.trim() || null : curr.clientSecret,
      enabledServices: input.enabledServices ?? curr.enabledServices,
      requireWriteApproval: input.requireWriteApproval ?? curr.requireWriteApproval,
      lastError: null,
    }));
    return toSafeGoogleConnectorState(updated, input.origin);
  });

  const startGoogleOAuth: PivotAssistantServiceShape["startGoogleOAuth"] = Effect.fn(
    "PivotAssistantService.startGoogleOAuth",
  )(function* (input) {
    const safeOrigin = yield* Effect.try({
      try: () => validateSafeOrigin(input.origin),
      catch: (err) =>
        isPivotAssistantError(err)
          ? err
          : new PivotAssistantError({ message: "无效的 Origin 地址。" }),
    });
    const record = yield* connectorStore.getGoogleRecord();
    const envCreds = resolveEnvGoogleCredentials();
    const clientId = record.clientId ?? envCreds.clientId;
    if (!clientId) {
      return yield* new PivotAssistantError({
        message: "请先填写并保存 Google OAuth Client ID（或使用下方 Access Token 快速接入模式）。",
      });
    }
    const redirectUri = resolveGoogleRedirectUri(safeOrigin);
    const pkce = createPkcePair();
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    connectorStore.savePendingOAuthState(pkce.state, {
      codeVerifier: pkce.codeVerifier,
      redirectUri,
      createdAtMs: nowMs,
    });
    const scopes = buildGoogleScopes(record.enabledServices);
    const authUrl = buildGoogleAuthorizeUrl({
      clientId,
      redirectUri,
      state: pkce.state,
      codeChallenge: pkce.codeChallenge,
      scopes,
    });
    return {
      authUrl,
      redirectUri,
      state: pkce.state,
    };
  });

  const handleGoogleOAuthCallback: PivotAssistantServiceShape["handleGoogleOAuthCallback"] =
    Effect.fn("PivotAssistantService.handleGoogleOAuthCallback")(function* (input) {
      if (input.error) {
        yield* connectorStore
          .updateGoogleRecord((curr) => ({
            ...curr,
            lastError: `Google 授权被拒绝或取消: ${input.error}`,
          }))
          .pipe(Effect.ignore);
        return { ok: false, email: null, error: input.error };
      }
      if (!input.code || !input.state) {
        return { ok: false, email: null, error: "缺少 OAuth code 或 state 参数。" };
      }
      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      const pending = connectorStore.consumePendingOAuthState(input.state, nowMs);
      if (!pending) {
        return { ok: false, email: null, error: "授权会话已过期或无效，请重新点击连接。" };
      }
      const outcome = yield* Effect.gen(function* () {
        const record = yield* connectorStore.getGoogleRecord();
        const envCreds = resolveEnvGoogleCredentials();
        const clientId = record.clientId ?? envCreds.clientId;
        const clientSecret = record.clientSecret ?? envCreds.clientSecret;
        if (!clientId) {
          return yield* new PivotAssistantError({ message: "未配置 Google OAuth Client ID。" });
        }
        const tokens = yield* Effect.tryPromise({
          try: () =>
            exchangeGoogleAuthCode(
              {
                code: input.code!,
                clientId,
                clientSecret,
                redirectUri: pending.redirectUri,
                codeVerifier: pending.codeVerifier,
              },
              fetchImpl,
            ),
          catch: (cause) => toAssistantError("换取 Google OAuth Token 失败", cause),
        });
        const profile = yield* Effect.tryPromise({
          try: () => fetchGoogleUserInfo(tokens.accessToken, fetchImpl),
          catch: (cause) => toAssistantError("获取 Google 用户信息失败", cause),
        });
        const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
        const expiresAt = tokens.expiresInSeconds
          ? DateTime.formatIso(DateTime.makeUnsafe(nowMs + tokens.expiresInSeconds * 1_000))
          : null;
        yield* connectorStore.updateGoogleRecord((curr) => ({
          ...curr,
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken ?? curr.refreshToken,
          tokenExpiresAt: expiresAt,
          authMode: "oauth",
          scopes:
            tokens.scopes.length > 0 ? tokens.scopes : buildGoogleScopes(curr.enabledServices),
          accountEmail: profile.email,
          accountName: profile.name,
          accountAvatarUrl: profile.picture,
          lastCheckedAt: nowIsoString(),
          lastError: null,
        }));
        return profile.email;
      }).pipe(Effect.result);

      if (outcome._tag === "Failure") {
        yield* connectorStore
          .updateGoogleRecord((curr) => ({
            ...curr,
            lastError: outcome.failure.message,
          }))
          .pipe(Effect.ignore);
        return { ok: false, email: null, error: outcome.failure.message };
      }
      return { ok: true, email: outcome.success, error: null };
    });

  const connectGoogleToken: PivotAssistantServiceShape["connectGoogleToken"] = Effect.fn(
    "PivotAssistantService.connectGoogleToken",
  )(function* (input) {
    const token = input.accessToken.trim();
    const profile = yield* Effect.tryPromise({
      try: () => fetchGoogleUserInfo(token, fetchImpl),
      catch: (cause) => toAssistantError("Access Token 验证失败", cause),
    });
    const updated = yield* connectorStore.updateGoogleRecord((curr) => ({
      ...curr,
      accessToken: token,
      refreshToken: null,
      tokenExpiresAt: null,
      authMode: "access_token",
      enabledServices: input.enabledServices ?? curr.enabledServices,
      scopes: buildGoogleScopes(input.enabledServices ?? curr.enabledServices),
      accountEmail: profile.email,
      accountName: profile.name,
      accountAvatarUrl: profile.picture,
      lastCheckedAt: nowIsoString(),
      lastError: null,
    }));
    return toSafeGoogleConnectorState(updated, input.origin);
  });

  const testGoogleConnection: PivotAssistantServiceShape["testGoogleConnection"] = Effect.fn(
    "PivotAssistantService.testGoogleConnection",
  )(function* () {
    const record = yield* connectorStore.getGoogleRecord();
    const tokenRes = yield* getValidGoogleAccessToken().pipe(Effect.result);
    if (tokenRes._tag === "Failure") {
      return {
        ok: false,
        accountEmail: record.accountEmail,
        emails: [],
        events: [],
        files: [],
        error: tokenRes.failure.message,
      };
    }

    const token = tokenRes.success.token;
    const errors: string[] = [];

    const profileRes = yield* Effect.tryPromise({
      try: () => fetchGoogleUserInfo(token, fetchImpl),
      catch: (cause) => (cause instanceof Error ? cause.message : String(cause)),
    }).pipe(Effect.result);
    if (profileRes._tag === "Failure") {
      errors.push(`UserInfo: ${profileRes.failure}`);
    }

    const emails = record.enabledServices.gmail
      ? yield* Effect.tryPromise({
          try: () => listGmailMessages(token, { maxResults: 3 }, fetchImpl),
          catch: (cause) => (cause instanceof Error ? cause.message : String(cause)),
        }).pipe(
          Effect.catch((msg) => {
            errors.push(msg);
            return Effect.succeed<PivotGoogleEmailSummary[]>([]);
          }),
        )
      : [];

    const events = record.enabledServices.calendar
      ? yield* Effect.tryPromise({
          try: () => listCalendarEvents(token, { maxResults: 4 }, fetchImpl),
          catch: (cause) => (cause instanceof Error ? cause.message : String(cause)),
        }).pipe(
          Effect.catch((msg) => {
            errors.push(msg);
            return Effect.succeed<PivotGoogleCalendarEvent[]>([]);
          }),
        )
      : [];

    const files = record.enabledServices.drive
      ? yield* Effect.tryPromise({
          try: () => searchDriveFiles(token, { maxResults: 4 }, fetchImpl),
          catch: (cause) => (cause instanceof Error ? cause.message : String(cause)),
        }).pipe(
          Effect.catch((msg) => {
            errors.push(msg);
            return Effect.succeed<PivotGoogleDriveFile[]>([]);
          }),
        )
      : [];

    const accountEmail =
      profileRes._tag === "Success" ? profileRes.success.email : record.accountEmail;
    const errorMsg = errors.length > 0 ? errors.join(" | ") : null;

    yield* connectorStore.updateGoogleRecord((curr) => ({
      ...curr,
      accountEmail: accountEmail ?? curr.accountEmail,
      accountName: profileRes._tag === "Success" ? profileRes.success.name : curr.accountName,
      lastCheckedAt: nowIsoString(),
      lastError: errorMsg,
    }));

    return {
      ok: profileRes._tag === "Success" && errors.length === 0,
      accountEmail,
      emails,
      events,
      files,
      error: errorMsg,
    };
  });

  const disconnectGoogle: PivotAssistantServiceShape["disconnectGoogle"] = Effect.fn(
    "PivotAssistantService.disconnectGoogle",
  )(function* (input) {
    const def = createDefaultGoogleRecord();
    const updated = yield* connectorStore.updateGoogleRecord((curr) => ({
      ...def,
      clientId: curr.clientId,
      clientSecret: curr.clientSecret,
      enabledServices: curr.enabledServices,
      requireWriteApproval: curr.requireWriteApproval,
    }));
    return toSafeGoogleConnectorState(updated, input.origin);
  });

  const saveComposioKey: PivotAssistantServiceShape["saveComposioKey"] = Effect.fn(
    "PivotAssistantService.saveComposioKey",
  )(function* (input) {
    const apiKey = input.apiKey.trim();
    const current = yield* connectorStore.getComposioRecord();
    const apps = yield* Effect.tryPromise({
      try: () => listComposioConnectedAccounts(apiKey, current.userId, fetchImpl),
      catch: (cause) => toAssistantError("校验 Composio API Key 失败", cause),
    });
    const updated = yield* connectorStore.updateComposioRecord((curr) => ({
      ...curr,
      apiKey,
      apps,
      lastSyncedAt: nowIsoString(),
      lastError: null,
    }));
    return toSafeComposioConnectorState(updated);
  });

  const startComposioConnect: PivotAssistantServiceShape["startComposioConnect"] = Effect.fn(
    "PivotAssistantService.startComposioConnect",
  )(function* (input) {
    const current = yield* connectorStore.getComposioRecord();
    const apiKey = current.apiKey ?? resolveEnvComposioApiKey();
    if (!apiKey) {
      return yield* new PivotAssistantError({
        message: "请先粘贴并保存 Composio API Key（可在 app.composio.dev/settings 免费获取）。",
      });
    }
    const safeOrigin = yield* Effect.try({
      try: () => validateSafeOrigin(input.origin),
      catch: (err) =>
        isPivotAssistantError(err)
          ? err
          : new PivotAssistantError({ message: "无效的 Origin 地址。" }),
    });
    const existingConfigId = current.authConfigIds[input.app];
    const authConfigId =
      existingConfigId ??
      (yield* Effect.tryPromise({
        try: () => ensureComposioAuthConfig(apiKey, input.app, fetchImpl),
        catch: (cause) => toAssistantError(`准备 ${input.app} 认证配置失败`, cause),
      }));
    const composioState = NodeCrypto.randomBytes(18).toString("base64url");
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    connectorStore.savePendingComposioState(composioState, {
      app: input.app,
      createdAtMs: nowMs,
    });
    const callbackUrl = resolveComposioCallbackUrl(safeOrigin, input.app, composioState);
    const linkRes = yield* Effect.tryPromise({
      try: () =>
        createComposioConnectLink(
          apiKey,
          {
            authConfigId,
            userId: current.userId,
            callbackUrl,
          },
          fetchImpl,
        ),
      catch: (cause) => toAssistantError(`发起 ${input.app} Composio 授权失败`, cause),
    });

    yield* connectorStore.updateComposioRecord((curr) => ({
      ...curr,
      authConfigIds: {
        ...curr.authConfigIds,
        [input.app]: authConfigId,
      },
      apps: curr.apps.map((item) =>
        item.app === input.app && item.status !== "connected"
          ? {
              ...item,
              status: "pending" as const,
              connectedAccountId: linkRes.connectedAccountId ?? item.connectedAccountId,
            }
          : item,
      ),
      lastError: null,
    }));

    return {
      app: input.app,
      authUrl: linkRes.authUrl,
      connectedAccountId: linkRes.connectedAccountId,
    };
  });

  const syncComposioConnections: PivotAssistantServiceShape["syncComposioConnections"] = Effect.fn(
    "PivotAssistantService.syncComposioConnections",
  )(function* (_input) {
    const current = yield* connectorStore.getComposioRecord();
    const apiKey = current.apiKey ?? resolveEnvComposioApiKey();
    if (!apiKey) {
      return toSafeComposioConnectorState(current);
    }
    const outcome = yield* Effect.tryPromise({
      try: () => listComposioConnectedAccounts(apiKey, current.userId, fetchImpl),
      catch: (cause) => toAssistantError("同步 Composio 连接状态失败", cause),
    }).pipe(Effect.result);

    if (outcome._tag === "Failure") {
      const errored = yield* connectorStore.updateComposioRecord((curr) => ({
        ...curr,
        lastError: outcome.failure.message,
      }));
      return toSafeComposioConnectorState(errored);
    }

    const updated = yield* connectorStore.updateComposioRecord((curr) => ({
      ...curr,
      apps: outcome.success,
      lastSyncedAt: nowIsoString(),
      lastError: null,
    }));
    return toSafeComposioConnectorState(updated);
  });

  const disconnectComposio: PivotAssistantServiceShape["disconnectComposio"] = Effect.fn(
    "PivotAssistantService.disconnectComposio",
  )(function* (input) {
    const current = yield* connectorStore.getComposioRecord();
    const apiKey = current.apiKey ?? resolveEnvComposioApiKey();

    if (input.app && !input.clearApiKey) {
      const target = current.apps.find((a) => a.app === input.app);
      if (apiKey && target?.connectedAccountId) {
        yield* Effect.tryPromise({
          try: () => deleteComposioConnectedAccount(apiKey, target.connectedAccountId!, fetchImpl),
          catch: () => undefined,
        }).pipe(Effect.ignore);
      }
      const meta = COMPOSIO_APP_CATALOG.find((m) => m.app === input.app);
      const updated = yield* connectorStore.updateComposioRecord((curr) => ({
        ...curr,
        apps: curr.apps.map((item) =>
          item.app === input.app
            ? {
                app: item.app,
                label: meta?.label ?? item.label,
                status: "disconnected" as const,
                connectedAccountId: null,
                accountLabel: null,
              }
            : item,
        ),
        lastSyncedAt: nowIsoString(),
        lastError: null,
      }));
      return toSafeComposioConnectorState(updated);
    }

    const def = createDefaultComposioRecord();
    const updated = yield* connectorStore.updateComposioRecord(() => def);
    return toSafeComposioConnectorState(updated);
  });

  const handleComposioOAuthCallback: PivotAssistantServiceShape["handleComposioOAuthCallback"] =
    Effect.fn("PivotAssistantService.handleComposioOAuthCallback")(function* (input) {
      const stateToken = input.state?.trim() ?? "";
      const safeApp =
        input.app && COMPOSIO_APP_CATALOG.some((c) => c.app === input.app) ? input.app : null;
      if (!stateToken) {
        return {
          ok: false,
          app: safeApp,
          error: "授权会话 state 缺失或无效，请在 Pivot 连接器页面重新发起授权。",
        };
      }
      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      const pending = connectorStore.consumePendingComposioState(stateToken, nowMs);
      if (!pending) {
        return {
          ok: false,
          app: safeApp,
          error: "授权会话 state 无效或已过期，请在 Pivot 连接器页面重新发起授权。",
        };
      }
      const syncOutcome = yield* syncComposioConnections({}).pipe(Effect.result);
      return {
        ok: syncOutcome._tag === "Success",
        app: pending.app ?? safeApp,
        error: syncOutcome._tag === "Failure" ? syncOutcome.failure.message : null,
      };
    });

  return {
    buildConnectorsCatalog,
    getValidGoogleAccessToken,
    listConnectors,
    saveGoogleConfig,
    startGoogleOAuth,
    handleGoogleOAuthCallback,
    connectGoogleToken,
    testGoogleConnection,
    disconnectGoogle,
    saveComposioKey,
    startComposioConnect,
    handleComposioOAuthCallback,
    syncComposioConnections,
    disconnectComposio,
  } as const;
}
