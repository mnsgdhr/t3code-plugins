// @effect-diagnostics nodeBuiltinImport:off -- Uses node:crypto for unique atomic temp filenames.
import * as NodeCrypto from "node:crypto";

import {
  PivotAssistantError,
  type PivotComposioAppConnection,
  type PivotComposioAppSlug,
  type PivotComposioConnectorState,
  type PivotGoogleAuthMode,
  type PivotGoogleConnectorState,
  type PivotGoogleEnabledServices,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { COMPOSIO_APP_CATALOG } from "./PivotComposioClient.ts";

const isPivotAssistantError = Schema.is(PivotAssistantError);

export interface PivotStoredGoogleRecord {
  readonly clientId: string | null;
  readonly clientSecret: string | null;
  readonly accessToken: string | null;
  readonly refreshToken: string | null;
  readonly tokenExpiresAt: string | null;
  readonly authMode: PivotGoogleAuthMode | null;
  readonly scopes: readonly string[];
  readonly accountEmail: string | null;
  readonly accountName: string | null;
  readonly accountAvatarUrl: string | null;
  readonly enabledServices: PivotGoogleEnabledServices;
  readonly requireWriteApproval: boolean;
  readonly lastCheckedAt: string | null;
  readonly lastError: string | null;
}

export interface PivotStoredComposioRecord {
  readonly apiKey: string | null;
  readonly userId: string;
  readonly apps: readonly PivotComposioAppConnection[];
  readonly authConfigIds: Readonly<Partial<Record<PivotComposioAppSlug, string>>>;
  readonly lastSyncedAt: string | null;
  readonly lastError: string | null;
}

export interface PivotConnectorsFilePayload {
  readonly version: 1;
  readonly google: PivotStoredGoogleRecord;
  readonly composio?: PivotStoredComposioRecord;
}

export interface PendingGoogleOAuthState {
  readonly codeVerifier: string;
  readonly redirectUri: string;
  readonly createdAtMs: number;
}

export interface PendingComposioOAuthState {
  readonly app: PivotComposioAppSlug;
  readonly createdAtMs: number;
}

const DEFAULT_ENABLED_SERVICES: PivotGoogleEnabledServices = {
  gmail: true,
  calendar: true,
  drive: true,
};

export function createDefaultGoogleRecord(): PivotStoredGoogleRecord {
  return {
    clientId: null,
    clientSecret: null,
    accessToken: null,
    refreshToken: null,
    tokenExpiresAt: null,
    authMode: null,
    scopes: [],
    accountEmail: null,
    accountName: null,
    accountAvatarUrl: null,
    enabledServices: { ...DEFAULT_ENABLED_SERVICES },
    requireWriteApproval: true,
    lastCheckedAt: null,
    lastError: null,
  };
}

export function createDefaultComposioRecord(): PivotStoredComposioRecord {
  return {
    apiKey: null,
    userId: "pivot-owner",
    apps: COMPOSIO_APP_CATALOG.map((meta) => ({
      app: meta.app,
      label: meta.label,
      status: "disconnected",
      connectedAccountId: null,
      accountLabel: null,
    })),
    authConfigIds: {},
    lastSyncedAt: null,
    lastError: null,
  };
}

export function resolveEnvComposioApiKey(): string | null {
  return process.env.PIVOT_COMPOSIO_API_KEY?.trim() || process.env.COMPOSIO_API_KEY?.trim() || null;
}

export function resolveComposioCallbackUrl(
  origin?: string,
  app?: PivotComposioAppSlug,
  state?: string,
): string {
  const cleanOrigin = origin?.trim().replace(/\/+$/, "");
  const base = cleanOrigin && cleanOrigin.length > 0 ? cleanOrigin : "http://localhost:5733";
  const params = new URLSearchParams();
  if (app) params.set("app", app);
  if (state) params.set("state", state);
  const query = params.toString();
  return query
    ? `${base}/api/pivot/connectors/composio/callback?${query}`
    : `${base}/api/pivot/connectors/composio/callback`;
}

export function toSafeComposioConnectorState(
  record: PivotStoredComposioRecord,
): PivotComposioConnectorState {
  const envKey = resolveEnvComposioApiKey();
  const effectiveKey = record.apiKey ?? envKey;
  return {
    configured: Boolean(effectiveKey),
    apiKeyMasked: maskClientId(effectiveKey),
    envKeyDetected: Boolean(envKey),
    userId: record.userId,
    apps: [...record.apps],
    lastSyncedAt: record.lastSyncedAt,
    lastError: record.lastError,
  };
}

export function resolveEnvGoogleCredentials(): {
  readonly clientId: string | null;
  readonly clientSecret: string | null;
} {
  const clientId =
    process.env.PIVOT_GOOGLE_CLIENT_ID?.trim() ||
    process.env.GOOGLE_OAUTH_CLIENT_ID?.trim() ||
    null;
  const clientSecret =
    process.env.PIVOT_GOOGLE_CLIENT_SECRET?.trim() ||
    process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() ||
    null;
  return { clientId, clientSecret };
}

function maskClientId(clientId: string | null): string | null {
  if (!clientId) return null;
  const trimmed = clientId.trim();
  if (trimmed.length <= 16) {
    return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
  }
  return `${trimmed.slice(0, 8)}...${trimmed.slice(-6)}`;
}

export function resolveGoogleRedirectUri(origin?: string): string {
  const cleanOrigin = origin?.trim().replace(/\/+$/, "");
  const base = cleanOrigin && cleanOrigin.length > 0 ? cleanOrigin : "http://localhost:5733";
  return `${base}/api/pivot/connectors/google/oauth/callback`;
}

export function toSafeGoogleConnectorState(
  record: PivotStoredGoogleRecord,
  origin?: string,
): PivotGoogleConnectorState {
  const envCreds = resolveEnvGoogleCredentials();
  const effectiveClientId = record.clientId ?? envCreds.clientId;
  const effectiveClientSecret = record.clientSecret ?? envCreds.clientSecret;
  return {
    connected: Boolean(record.accessToken && record.accountEmail),
    authMode: record.authMode,
    accountEmail: record.accountEmail,
    accountName: record.accountName,
    accountAvatarUrl: record.accountAvatarUrl,
    scopes: [...record.scopes],
    enabledServices: { ...record.enabledServices },
    requireWriteApproval: record.requireWriteApproval,
    hasClientId: Boolean(effectiveClientId),
    clientIdMasked: maskClientId(effectiveClientId),
    hasClientSecret: Boolean(effectiveClientSecret),
    hasRefreshToken: Boolean(record.refreshToken),
    tokenExpiresAt: record.tokenExpiresAt,
    redirectUri: resolveGoogleRedirectUri(origin),
    envCredentialsDetected: Boolean(envCreds.clientId),
    lastCheckedAt: record.lastCheckedAt,
    lastError: record.lastError,
  };
}

export interface PivotConnectorStoreShape {
  readonly getGoogleRecord: () => Effect.Effect<PivotStoredGoogleRecord, PivotAssistantError>;
  readonly updateGoogleRecord: (
    updater: (current: PivotStoredGoogleRecord) => PivotStoredGoogleRecord,
  ) => Effect.Effect<PivotStoredGoogleRecord, PivotAssistantError>;
  readonly getComposioRecord: () => Effect.Effect<PivotStoredComposioRecord, PivotAssistantError>;
  readonly updateComposioRecord: (
    updater: (current: PivotStoredComposioRecord) => PivotStoredComposioRecord,
  ) => Effect.Effect<PivotStoredComposioRecord, PivotAssistantError>;
  readonly savePendingOAuthState: (state: string, pending: PendingGoogleOAuthState) => void;
  readonly consumePendingOAuthState: (
    state: string,
    nowMs?: number,
  ) => PendingGoogleOAuthState | null;
  readonly savePendingComposioState: (state: string, pending: PendingComposioOAuthState) => void;
  readonly consumePendingComposioState: (
    state: string,
    nowMs?: number,
  ) => PendingComposioOAuthState | null;
}

export class PivotConnectorStore extends Context.Service<
  PivotConnectorStore,
  PivotConnectorStoreShape
>()("t3/pivot/PivotConnectorStore") {}

const OAUTH_STATE_TTL_MS = 10 * 60 * 1_000;
const MAX_PENDING_OAUTH_STATES = 64;
const CONNECTOR_SECRETS_KEY = "pivot-connector-secrets";

interface ConnectorSecretBundle {
  readonly googleClientSecret: string | null;
  readonly googleAccessToken: string | null;
  readonly googleRefreshToken: string | null;
  readonly composioApiKey: string | null;
}

function toStoreError(prefix: string, cause: unknown): PivotAssistantError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new PivotAssistantError({ message: `${prefix}: ${detail}` });
}

function normalizeRecord(
  raw: Partial<PivotStoredGoogleRecord> | undefined,
): PivotStoredGoogleRecord {
  const def = createDefaultGoogleRecord();
  if (!raw) return def;
  return {
    clientId: typeof raw.clientId === "string" && raw.clientId.trim() ? raw.clientId.trim() : null,
    clientSecret:
      typeof raw.clientSecret === "string" && raw.clientSecret.trim()
        ? raw.clientSecret.trim()
        : null,
    accessToken:
      typeof raw.accessToken === "string" && raw.accessToken.trim() ? raw.accessToken.trim() : null,
    refreshToken:
      typeof raw.refreshToken === "string" && raw.refreshToken.trim()
        ? raw.refreshToken.trim()
        : null,
    tokenExpiresAt: typeof raw.tokenExpiresAt === "string" ? raw.tokenExpiresAt : null,
    authMode: raw.authMode === "oauth" || raw.authMode === "access_token" ? raw.authMode : null,
    scopes: Array.isArray(raw.scopes)
      ? raw.scopes.filter((s): s is string => typeof s === "string")
      : [],
    accountEmail: typeof raw.accountEmail === "string" ? raw.accountEmail : null,
    accountName: typeof raw.accountName === "string" ? raw.accountName : null,
    accountAvatarUrl: typeof raw.accountAvatarUrl === "string" ? raw.accountAvatarUrl : null,
    enabledServices: {
      gmail: raw.enabledServices?.gmail ?? def.enabledServices.gmail,
      calendar: raw.enabledServices?.calendar ?? def.enabledServices.calendar,
      drive: raw.enabledServices?.drive ?? def.enabledServices.drive,
    },
    requireWriteApproval: raw.requireWriteApproval ?? true,
    lastCheckedAt: typeof raw.lastCheckedAt === "string" ? raw.lastCheckedAt : null,
    lastError: typeof raw.lastError === "string" ? raw.lastError : null,
  };
}

function normalizeComposioRecord(
  raw: Partial<PivotStoredComposioRecord> | undefined,
): PivotStoredComposioRecord {
  const def = createDefaultComposioRecord();
  if (!raw) return def;
  const rawApps = Array.isArray(raw.apps) ? raw.apps : [];
  const mergedApps: PivotComposioAppConnection[] = COMPOSIO_APP_CATALOG.map((meta) => {
    const match = rawApps.find((item) => item && item.app === meta.app);
    return match
      ? {
          app: meta.app,
          label: typeof match.label === "string" && match.label ? match.label : meta.label,
          status:
            match.status === "connected" || match.status === "pending"
              ? match.status
              : "disconnected",
          connectedAccountId:
            typeof match.connectedAccountId === "string" ? match.connectedAccountId : null,
          accountLabel: typeof match.accountLabel === "string" ? match.accountLabel : null,
        }
      : {
          app: meta.app,
          label: meta.label,
          status: "disconnected",
          connectedAccountId: null,
          accountLabel: null,
        };
  });
  return {
    apiKey: typeof raw.apiKey === "string" && raw.apiKey.trim() ? raw.apiKey.trim() : null,
    userId: typeof raw.userId === "string" && raw.userId.trim() ? raw.userId.trim() : def.userId,
    apps: mergedApps,
    authConfigIds:
      raw.authConfigIds && typeof raw.authConfigIds === "object" ? raw.authConfigIds : {},
    lastSyncedAt: typeof raw.lastSyncedAt === "string" ? raw.lastSyncedAt : null,
    lastError: typeof raw.lastError === "string" ? raw.lastError : null,
  };
}

function parseConnectorsJson(rawText: string): PivotConnectorsFilePayload {
  if (!rawText.trim()) {
    return {
      version: 1 as const,
      google: createDefaultGoogleRecord(),
      composio: createDefaultComposioRecord(),
    };
  }
  let parsed: Partial<PivotConnectorsFilePayload>;
  try {
    parsed = JSON.parse(rawText) as Partial<PivotConnectorsFilePayload>;
  } catch (cause) {
    throw toStoreError("Connectors store file is corrupted and cannot be parsed", cause);
  }
  return {
    version: 1 as const,
    google: normalizeRecord(parsed.google),
    composio: normalizeComposioRecord(parsed.composio),
  };
}

function serializeConnectorsJson(payload: PivotConnectorsFilePayload): string {
  return `${JSON.stringify(payload, null, 2)}\n`;
}

function parseSecretBundleJson(rawBytes: Uint8Array): ConnectorSecretBundle | null {
  try {
    const parsed = JSON.parse(
      Buffer.from(rawBytes).toString("utf8"),
    ) as Partial<ConnectorSecretBundle>;
    return {
      googleClientSecret:
        typeof parsed.googleClientSecret === "string" && parsed.googleClientSecret.trim()
          ? parsed.googleClientSecret.trim()
          : null,
      googleAccessToken:
        typeof parsed.googleAccessToken === "string" && parsed.googleAccessToken.trim()
          ? parsed.googleAccessToken.trim()
          : null,
      googleRefreshToken:
        typeof parsed.googleRefreshToken === "string" && parsed.googleRefreshToken.trim()
          ? parsed.googleRefreshToken.trim()
          : null,
      composioApiKey:
        typeof parsed.composioApiKey === "string" && parsed.composioApiKey.trim()
          ? parsed.composioApiKey.trim()
          : null,
    };
  } catch {
    return null;
  }
}

function encodeSecretBundleJson(bundle: ConnectorSecretBundle): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(bundle));
}

function redactPayloadSecrets(payload: PivotConnectorsFilePayload): PivotConnectorsFilePayload {
  return {
    version: 1,
    google: {
      ...payload.google,
      clientSecret: null,
      accessToken: null,
      refreshToken: null,
    },
    ...(payload.composio
      ? {
          composio: {
            ...payload.composio,
            apiKey: null,
          },
        }
      : {}),
  };
}

const makePivotConnectorStore = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const maybeSecretStore = yield* Effect.serviceOption(ServerSecretStore.ServerSecretStore);
  const storeMutex = yield* Semaphore.make(1);
  const pendingStates = new Map<string, PendingGoogleOAuthState>();
  const pendingComposioStates = new Map<string, PendingComposioOAuthState>();

  const storeFilePath = path.join(config.baseDir, "userdata", "pivot-connectors.json");

  const readSecretBundle = Effect.fn("PivotConnectorStore.readSecretBundle")(function* () {
    if (Option.isNone(maybeSecretStore)) return null;
    const rawOpt = yield* maybeSecretStore.value
      .get(CONNECTOR_SECRETS_KEY)
      .pipe(Effect.mapError((cause) => toStoreError("Failed to read connector secrets", cause)));
    if (Option.isNone(rawOpt)) return null;
    return parseSecretBundleJson(rawOpt.value);
  });

  const writeSecretBundle = Effect.fn("PivotConnectorStore.writeSecretBundle")(function* (
    payload: PivotConnectorsFilePayload,
  ) {
    if (Option.isNone(maybeSecretStore)) return;
    const encoded = encodeSecretBundleJson({
      googleClientSecret: payload.google.clientSecret,
      googleAccessToken: payload.google.accessToken,
      googleRefreshToken: payload.google.refreshToken,
      composioApiKey: payload.composio?.apiKey ?? null,
    });
    yield* maybeSecretStore.value
      .set(CONNECTOR_SECRETS_KEY, encoded)
      .pipe(Effect.mapError((cause) => toStoreError("Failed to persist connector secrets", cause)));
  });

  const writeFileAtomic = Effect.fn("PivotConnectorStore.writeFileAtomic")(function* (
    payload: PivotConnectorsFilePayload,
  ) {
    const dir = path.dirname(storeFilePath);
    yield* fs
      .makeDirectory(dir, { recursive: true })
      .pipe(Effect.mapError((cause) => toStoreError("Failed to create userdata dir", cause)));
    const tempPath = `${storeFilePath}.tmp-${process.pid}-${NodeCrypto.randomBytes(6).toString("hex")}`;
    yield* fs
      .writeFileString(tempPath, serializeConnectorsJson(payload))
      .pipe(
        Effect.mapError((cause) => toStoreError("Failed to write connectors temp file", cause)),
      );
    yield* fs.chmod(tempPath, 0o600).pipe(Effect.ignore);
    yield* fs
      .rename(tempPath, storeFilePath)
      .pipe(Effect.mapError((cause) => toStoreError("Failed to commit connectors file", cause)));
  });

  const readPayload = Effect.fn("PivotConnectorStore.readPayload")(function* () {
    const exists = yield* fs.exists(storeFilePath).pipe(Effect.orElseSucceed(() => false));
    const basePayload: PivotConnectorsFilePayload = !exists
      ? {
          version: 1 as const,
          google: createDefaultGoogleRecord(),
          composio: createDefaultComposioRecord(),
        }
      : yield* fs.readFileString(storeFilePath).pipe(
          Effect.mapError((cause) => toStoreError("Failed to read connectors store", cause)),
          Effect.flatMap((rawText) =>
            Effect.try({
              try: () => parseConnectorsJson(rawText),
              catch: (cause) =>
                isPivotAssistantError(cause)
                  ? cause
                  : toStoreError("Failed to parse connectors store", cause),
            }),
          ),
        );

    if (Option.isNone(maybeSecretStore)) {
      return basePayload;
    }

    const secretBundle = yield* readSecretBundle();
    const composioBase = basePayload.composio ?? createDefaultComposioRecord();
    const hasPlaintextSecretsInJson = Boolean(
      basePayload.google.clientSecret ||
      basePayload.google.accessToken ||
      basePayload.google.refreshToken ||
      composioBase.apiKey,
    );
    const merged: PivotConnectorsFilePayload = {
      version: 1,
      google: {
        ...basePayload.google,
        clientSecret: secretBundle?.googleClientSecret ?? basePayload.google.clientSecret,
        accessToken: secretBundle?.googleAccessToken ?? basePayload.google.accessToken,
        refreshToken: secretBundle?.googleRefreshToken ?? basePayload.google.refreshToken,
      },
      composio: {
        ...composioBase,
        apiKey: secretBundle?.composioApiKey ?? composioBase.apiKey,
      },
    };
    if (hasPlaintextSecretsInJson) {
      yield* writeSecretBundle(merged);
      yield* writeFileAtomic(redactPayloadSecrets(merged));
    }
    return merged;
  });

  const writePayload = Effect.fn("PivotConnectorStore.writePayload")(function* (
    payload: PivotConnectorsFilePayload,
  ) {
    if (Option.isSome(maybeSecretStore)) {
      yield* writeSecretBundle(payload);
      yield* writeFileAtomic(redactPayloadSecrets(payload));
      return;
    }
    yield* writeFileAtomic(payload);
  });

  const getGoogleRecord: PivotConnectorStoreShape["getGoogleRecord"] = () =>
    storeMutex.withPermits(1)(readPayload().pipe(Effect.map((payload) => payload.google)));

  const updateGoogleRecord: PivotConnectorStoreShape["updateGoogleRecord"] = Effect.fn(
    "PivotConnectorStore.updateGoogleRecord",
  )(function* (updater) {
    return yield* storeMutex.withPermits(1)(
      Effect.gen(function* () {
        const payload = yield* readPayload();
        const nextGoogle = updater(payload.google);
        yield* writePayload({
          version: 1,
          google: nextGoogle,
          composio: payload.composio ?? createDefaultComposioRecord(),
        });
        return nextGoogle;
      }),
    );
  });

  const getComposioRecord: PivotConnectorStoreShape["getComposioRecord"] = () =>
    storeMutex.withPermits(1)(
      readPayload().pipe(
        Effect.map((payload) => payload.composio ?? createDefaultComposioRecord()),
      ),
    );

  const updateComposioRecord: PivotConnectorStoreShape["updateComposioRecord"] = Effect.fn(
    "PivotConnectorStore.updateComposioRecord",
  )(function* (updater) {
    return yield* storeMutex.withPermits(1)(
      Effect.gen(function* () {
        const payload = yield* readPayload();
        const nextComposio = updater(payload.composio ?? createDefaultComposioRecord());
        yield* writePayload({
          version: 1,
          google: payload.google,
          composio: nextComposio,
        });
        return nextComposio;
      }),
    );
  });

  const pruneExpiredMap = <T extends { readonly createdAtMs: number }>(
    map: Map<string, T>,
    nowMs: number,
  ) => {
    for (const [key, value] of map.entries()) {
      if (nowMs - value.createdAtMs > OAUTH_STATE_TTL_MS) {
        map.delete(key);
      }
    }
    while (map.size >= MAX_PENDING_OAUTH_STATES) {
      const oldestKey = map.keys().next().value;
      if (oldestKey === undefined) break;
      map.delete(oldestKey);
    }
  };

  const savePendingOAuthState: PivotConnectorStoreShape["savePendingOAuthState"] = (
    state,
    pending,
  ) => {
    pruneExpiredMap(pendingStates, pending.createdAtMs);
    pendingStates.set(state, pending);
  };

  const consumePendingOAuthState: PivotConnectorStoreShape["consumePendingOAuthState"] = (
    state,
    nowMs = DateTime.toEpochMillis(DateTime.nowUnsafe()),
  ) => {
    pruneExpiredMap(pendingStates, nowMs);
    const entry = pendingStates.get(state) ?? null;
    if (entry) {
      pendingStates.delete(state);
    }
    return entry;
  };

  const savePendingComposioState: PivotConnectorStoreShape["savePendingComposioState"] = (
    state,
    pending,
  ) => {
    pruneExpiredMap(pendingComposioStates, pending.createdAtMs);
    pendingComposioStates.set(state, pending);
  };

  const consumePendingComposioState: PivotConnectorStoreShape["consumePendingComposioState"] = (
    state,
    nowMs = DateTime.toEpochMillis(DateTime.nowUnsafe()),
  ) => {
    pruneExpiredMap(pendingComposioStates, nowMs);
    const entry = pendingComposioStates.get(state) ?? null;
    if (entry) {
      pendingComposioStates.delete(state);
    }
    return entry;
  };

  return PivotConnectorStore.of({
    getGoogleRecord,
    updateGoogleRecord,
    getComposioRecord,
    updateComposioRecord,
    savePendingOAuthState,
    consumePendingOAuthState,
    savePendingComposioState,
    consumePendingComposioState,
  });
});

export const PivotConnectorStoreLive = Layer.effect(PivotConnectorStore, makePivotConnectorStore);
