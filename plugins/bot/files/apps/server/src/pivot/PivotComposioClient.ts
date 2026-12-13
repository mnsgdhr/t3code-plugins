import type {
  PivotComposioAppConnection,
  PivotComposioAppSlug,
  PivotGoogleCalendarEvent,
  PivotGoogleDriveFile,
  PivotGoogleEmailSummary,
} from "@t3tools/contracts";

import type { FetchLike } from "./PivotGoogleClient.ts";

const COMPOSIO_API_BASE = "https://backend.composio.dev/api/v3";

export interface ComposioAppCatalogMeta {
  readonly app: PivotComposioAppSlug;
  readonly label: string;
  readonly description: string;
}

export const COMPOSIO_APP_CATALOG: readonly ComposioAppCatalogMeta[] = [
  { app: "gmail", label: "Gmail 邮件", description: "读取未读邮件、检索与创建草稿/发送" },
  { app: "googlecalendar", label: "Google Calendar", description: "查看日程安排与创建会议" },
  { app: "googledrive", label: "Google Drive 云盘", description: "检索共享文档与近期文件" },
  { app: "notion", label: "Notion 知识库", description: "连接 Notion 页面与数据库工作区" },
  { app: "stripe", label: "Stripe 收款与订阅", description: "连接 Stripe 账户查看收款与订阅" },
  { app: "github", label: "GitHub 代码与 PR", description: "议题和 PR 中的提及、事件与代码仓库" },
];

async function readJsonBody(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => "");
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { raw: text };
  }
}

function extractComposioError(body: unknown, status: number): string {
  if (status === 401 || status === 403) {
    return "Composio API Key 无效或已失效，请检查后重新保存（可在 app.composio.dev/settings 获取）。";
  }
  if (body && typeof body === "object") {
    const rec = body as Record<string, unknown>;
    const msg =
      typeof rec.message === "string"
        ? rec.message
        : typeof rec.error === "string"
          ? rec.error
          : rec.error && typeof rec.error === "object"
            ? String((rec.error as Record<string, unknown>).message ?? "")
            : "";
    if (msg.trim()) {
      return `Composio API 错误 (${status}): ${msg.trim()}`;
    }
  }
  return `Composio API 请求失败 (HTTP ${status})`;
}

const COMPOSIO_FETCH_TIMEOUT_MS = 25_000;

async function composioRequest<T>(
  apiKey: string,
  path: string,
  options: {
    readonly method?: "GET" | "POST" | "DELETE";
    readonly body?: unknown;
  } = {},
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<T> {
  const res = await fetchImpl(`${COMPOSIO_API_BASE}${path}`, {
    method: options.method ?? "GET",
    headers: {
      "x-api-key": apiKey,
      ...(options.body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    signal: AbortSignal.timeout(COMPOSIO_FETCH_TIMEOUT_MS),
  });
  const body = await readJsonBody(res);
  if (!res.ok) {
    throw new Error(extractComposioError(body, res.status));
  }
  return body as T;
}

function normalizeAppSlug(raw: unknown): PivotComposioAppSlug | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().toLowerCase();
  if (
    s === "gmail" ||
    s === "googlecalendar" ||
    s === "googledrive" ||
    s === "notion" ||
    s === "stripe" ||
    s === "github"
  ) {
    return s;
  }
  return null;
}

export async function listComposioConnectedAccounts(
  apiKey: string,
  userId: string,
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<PivotComposioAppConnection[]> {
  const query = new URLSearchParams({ user_ids: userId, limit: "50" }).toString();
  const payload = await composioRequest<{
    readonly items?: ReadonlyArray<{
      readonly id?: string;
      readonly status?: string;
      readonly toolkit?: { readonly slug?: string } | string;
      readonly appName?: string;
      readonly data?: Record<string, unknown>;
      readonly state?: Record<string, unknown>;
    }>;
  }>(apiKey, `/connected_accounts?${query}`, { method: "GET" }, fetchImpl);

  const byApp = new Map<
    PivotComposioAppSlug,
    { status: "connected" | "pending" | "disconnected"; id: string | null; label: string | null }
  >();

  for (const item of payload?.items ?? []) {
    const rawToolkit =
      typeof item.toolkit === "object" && item.toolkit !== null
        ? item.toolkit.slug
        : typeof item.toolkit === "string"
          ? item.toolkit
          : item.appName;
    const slug = normalizeAppSlug(rawToolkit);
    if (!slug) continue;

    const upperStatus = String(item.status ?? "").toUpperCase();
    const mappedStatus: "connected" | "pending" | "disconnected" =
      upperStatus === "ACTIVE"
        ? "connected"
        : upperStatus === "INITIATED" || upperStatus === "INITIALIZING"
          ? "pending"
          : "disconnected";

    const existing = byApp.get(slug);
    const priority = (s: "connected" | "pending" | "disconnected") =>
      s === "connected" ? 2 : s === "pending" ? 1 : 0;
    if (existing && priority(existing.status) >= priority(mappedStatus)) {
      continue;
    }

    const emailOrName =
      typeof item.data?.email === "string"
        ? item.data.email
        : typeof item.state?.email === "string"
          ? item.state.email
          : null;

    byApp.set(slug, {
      status: mappedStatus,
      id: typeof item.id === "string" ? item.id : null,
      label: emailOrName,
    });
  }

  return COMPOSIO_APP_CATALOG.map((meta) => {
    const found = byApp.get(meta.app);
    return {
      app: meta.app,
      label: meta.label,
      status: found?.status ?? "disconnected",
      connectedAccountId: found?.id ?? null,
      accountLabel: found?.label ?? null,
    };
  });
}

export async function ensureComposioAuthConfig(
  apiKey: string,
  app: PivotComposioAppSlug,
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<string> {
  const listRes = await composioRequest<{
    readonly items?: ReadonlyArray<{ readonly id?: string; readonly status?: string }>;
  }>(
    apiKey,
    `/auth_configs?${new URLSearchParams({ toolkit_slug: app, limit: "10" }).toString()}`,
    { method: "GET" },
    fetchImpl,
  );
  const active =
    listRes?.items?.find((item) => item.id && String(item.status ?? "ENABLED") === "ENABLED") ??
    listRes?.items?.find((item) => Boolean(item.id));
  if (active?.id) {
    return active.id;
  }

  const created = await composioRequest<{
    readonly auth_config?: { readonly id?: string };
    readonly id?: string;
  }>(
    apiKey,
    "/auth_configs",
    {
      method: "POST",
      body: {
        toolkit: { slug: app },
        auth_config: {
          type: "use_composio_managed_auth",
        },
      },
    },
    fetchImpl,
  );
  const authConfigId = created?.auth_config?.id ?? created?.id;
  if (!authConfigId) {
    throw new Error(`未能为 ${app} 创建 Composio 认证配置，请到 app.composio.dev 检查应用配置。`);
  }
  return authConfigId;
}

export async function createComposioConnectLink(
  apiKey: string,
  params: {
    readonly authConfigId: string;
    readonly userId: string;
    readonly callbackUrl: string;
  },
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<{ readonly authUrl: string; readonly connectedAccountId: string | null }> {
  const res = await composioRequest<{
    readonly redirect_url?: string;
    readonly redirectUrl?: string;
    readonly id?: string;
    readonly connected_account_id?: string;
  }>(
    apiKey,
    "/connected_accounts/link",
    {
      method: "POST",
      body: {
        auth_config_id: params.authConfigId,
        user_id: params.userId,
        callback_url: params.callbackUrl,
      },
    },
    fetchImpl,
  );
  const authUrl = res?.redirect_url ?? res?.redirectUrl;
  if (!authUrl) {
    throw new Error("Composio 未返回授权跳转链接 (redirect_url)。");
  }
  return {
    authUrl,
    connectedAccountId: res?.id ?? res?.connected_account_id ?? null,
  };
}

export async function deleteComposioConnectedAccount(
  apiKey: string,
  connectedAccountId: string,
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<void> {
  await composioRequest<unknown>(
    apiKey,
    `/connected_accounts/${encodeURIComponent(connectedAccountId)}`,
    { method: "DELETE" },
    fetchImpl,
  );
}

async function executeComposioTool(
  apiKey: string,
  params: {
    readonly toolSlug: string;
    readonly connectedAccountId: string;
    readonly userId: string;
    readonly arguments: Record<string, unknown>;
  },
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<Record<string, unknown>> {
  const res = await composioRequest<{
    readonly data?: Record<string, unknown>;
    readonly successful?: boolean;
    readonly error?: string | null;
  }>(
    apiKey,
    `/tools/execute/${encodeURIComponent(params.toolSlug)}`,
    {
      method: "POST",
      body: {
        connected_account_id: params.connectedAccountId,
        user_id: params.userId,
        arguments: params.arguments,
      },
    },
    fetchImpl,
  );
  if (res?.successful === false && res.error) {
    throw new Error(res.error);
  }
  return res?.data ?? (res as unknown as Record<string, unknown>) ?? {};
}

export async function listGmailViaComposio(
  apiKey: string,
  connectedAccountId: string,
  userId: string,
  options: { readonly query?: string | undefined; readonly maxResults?: number | undefined },
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<PivotGoogleEmailSummary[]> {
  const data = await executeComposioTool(
    apiKey,
    {
      toolSlug: "GMAIL_FETCH_EMAILS",
      connectedAccountId,
      userId,
      arguments: {
        ...(options.query ? { query: options.query } : {}),
        max_results: options.maxResults ?? 6,
      },
    },
    fetchImpl,
  );
  const rawMessages = Array.isArray(data.messages)
    ? data.messages
    : Array.isArray(data.emails)
      ? data.emails
      : [];

  return rawMessages.map((entry, idx): PivotGoogleEmailSummary => {
    const rec = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    const id = String(rec.messageId ?? rec.id ?? `composio-mail-${idx}`);
    const threadId = String(rec.threadId ?? id);
    return {
      id,
      threadId,
      from: String(rec.sender ?? rec.from ?? "未知发件人"),
      subject: String(rec.subject ?? "(无主题)"),
      date: String(rec.messageTimestamp ?? rec.date ?? ""),
      snippet: String(rec.preview ?? rec.messageText ?? rec.snippet ?? "").slice(0, 180),
      unread: Array.isArray(rec.labelIds) ? rec.labelIds.includes("UNREAD") : Boolean(rec.unread),
      webUrl: `https://mail.google.com/mail/u/0/#inbox/${threadId}`,
    };
  });
}

export async function listCalendarViaComposio(
  apiKey: string,
  connectedAccountId: string,
  userId: string,
  options: { readonly query?: string | undefined; readonly maxResults?: number | undefined },
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<PivotGoogleCalendarEvent[]> {
  const data = await executeComposioTool(
    apiKey,
    {
      toolSlug: "GOOGLECALENDAR_FIND_EVENT",
      connectedAccountId,
      userId,
      arguments: {
        ...(options.query ? { query: options.query } : {}),
        max_results: options.maxResults ?? 8,
      },
    },
    fetchImpl,
  );
  const rawEvents = Array.isArray(data.items)
    ? data.items
    : Array.isArray(data.events)
      ? data.events
      : [];

  return rawEvents.map((entry, idx): PivotGoogleCalendarEvent => {
    const rec = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    const startRec = (rec.start && typeof rec.start === "object" ? rec.start : {}) as Record<
      string,
      unknown
    >;
    const endRec = (rec.end && typeof rec.end === "object" ? rec.end : {}) as Record<
      string,
      unknown
    >;
    return {
      id: String(rec.id ?? `composio-event-${idx}`),
      summary: String(rec.summary ?? "(无标题日程)"),
      start: String(startRec.dateTime ?? startRec.date ?? rec.start ?? ""),
      end: String(endRec.dateTime ?? endRec.date ?? rec.end ?? ""),
      location: typeof rec.location === "string" ? rec.location : null,
      htmlLink: typeof rec.htmlLink === "string" ? rec.htmlLink : null,
      attendees: Array.isArray(rec.attendees)
        ? rec.attendees
            .map((a) =>
              a && typeof a === "object" ? String((a as Record<string, unknown>).email ?? "") : "",
            )
            .filter(Boolean)
        : [],
    };
  });
}

export async function searchDriveViaComposio(
  apiKey: string,
  connectedAccountId: string,
  userId: string,
  options: { readonly query?: string | undefined; readonly maxResults?: number | undefined },
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<PivotGoogleDriveFile[]> {
  const data = await executeComposioTool(
    apiKey,
    {
      toolSlug: "GOOGLEDRIVE_FIND_FILE",
      connectedAccountId,
      userId,
      arguments: {
        ...(options.query
          ? {
              q: `name contains '${options.query.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`,
            }
          : {}),
        page_size: options.maxResults ?? 8,
      },
    },
    fetchImpl,
  );
  const rawFiles = Array.isArray(data.files)
    ? data.files
    : Array.isArray(data.items)
      ? data.items
      : [];

  return rawFiles.map((entry, idx): PivotGoogleDriveFile => {
    const rec = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    return {
      id: String(rec.id ?? `composio-file-${idx}`),
      name: String(rec.name ?? "未命名文件"),
      mimeType: String(rec.mimeType ?? "application/octet-stream"),
      modifiedTime: typeof rec.modifiedTime === "string" ? rec.modifiedTime : null,
      webViewLink: typeof rec.webViewLink === "string" ? rec.webViewLink : null,
    };
  });
}

export async function createGmailDraftViaComposio(
  apiKey: string,
  connectedAccountId: string,
  userId: string,
  params: { readonly to: string; readonly subject: string; readonly body: string },
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<{ readonly id: string; readonly webUrl: string }> {
  const data = await executeComposioTool(
    apiKey,
    {
      toolSlug: "GMAIL_CREATE_EMAIL_DRAFT",
      connectedAccountId,
      userId,
      arguments: {
        recipient_email: params.to,
        subject: params.subject,
        body: params.body,
      },
    },
    fetchImpl,
  );
  const id = String(data.id ?? data.draftId ?? "");
  return { id, webUrl: "https://mail.google.com/mail/u/0/#drafts" };
}

export async function sendGmailViaComposio(
  apiKey: string,
  connectedAccountId: string,
  userId: string,
  params: { readonly to: string; readonly subject: string; readonly body: string },
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<{ readonly id: string; readonly webUrl: string }> {
  const data = await executeComposioTool(
    apiKey,
    {
      toolSlug: "GMAIL_SEND_EMAIL",
      connectedAccountId,
      userId,
      arguments: {
        recipient_email: params.to,
        subject: params.subject,
        body: params.body,
      },
    },
    fetchImpl,
  );
  const id = String(data.id ?? data.messageId ?? "");
  return { id, webUrl: "https://mail.google.com/mail/u/0/#sent" };
}

export async function createCalendarEventViaComposio(
  apiKey: string,
  connectedAccountId: string,
  userId: string,
  params: {
    readonly summary: string;
    readonly startIso: string;
    readonly endIso: string;
    readonly description?: string;
    readonly location?: string;
  },
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<PivotGoogleCalendarEvent> {
  const data = await executeComposioTool(
    apiKey,
    {
      toolSlug: "GOOGLECALENDAR_CREATE_EVENT",
      connectedAccountId,
      userId,
      arguments: {
        summary: params.summary,
        start_datetime: params.startIso,
        end_datetime: params.endIso,
        ...(params.description ? { description: params.description } : {}),
        ...(params.location ? { location: params.location } : {}),
      },
    },
    fetchImpl,
  );
  return {
    id: String(data.id ?? "composio-created-event"),
    summary: String(data.summary ?? params.summary),
    start: params.startIso,
    end: params.endIso,
    location: params.location ?? null,
    htmlLink: typeof data.htmlLink === "string" ? data.htmlLink : "https://calendar.google.com",
    attendees: [],
  };
}
