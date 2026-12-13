// @effect-diagnostics nodeBuiltinImport:off -- Uses node:crypto for OAuth PKCE S256 and state tokens.
import * as NodeCrypto from "node:crypto";
import * as DateTime from "effect/DateTime";
import type {
  PivotGoogleCalendarEvent,
  PivotGoogleDriveFile,
  PivotGoogleEmailSummary,
  PivotGoogleEnabledServices,
} from "@t3tools/contracts";

export type FetchLike = typeof globalThis.fetch;

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo";
const GMAIL_API_BASE = "https://gmail.googleapis.com/gmail/v1";
const CALENDAR_API_BASE = "https://www.googleapis.com/calendar/v3";
const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3";

export interface GoogleUserInfo {
  readonly email: string;
  readonly name: string | null;
  readonly picture: string | null;
}

export interface GoogleTokenResponse {
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly expiresInSeconds: number | null;
  readonly scopes: readonly string[];
}

export function buildGoogleScopes(enabled: PivotGoogleEnabledServices): string[] {
  const scopes = ["openid", "email", "profile"];
  if (enabled.gmail) {
    scopes.push(
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/gmail.compose",
      "https://www.googleapis.com/auth/gmail.send",
    );
  }
  if (enabled.calendar) {
    scopes.push(
      "https://www.googleapis.com/auth/calendar.readonly",
      "https://www.googleapis.com/auth/calendar.events",
    );
  }
  if (enabled.drive) {
    scopes.push("https://www.googleapis.com/auth/drive.readonly");
  }
  return scopes;
}

export function createPkcePair(): {
  readonly state: string;
  readonly codeVerifier: string;
  readonly codeChallenge: string;
} {
  const state = NodeCrypto.randomBytes(18).toString("base64url");
  const codeVerifier = NodeCrypto.randomBytes(32).toString("base64url");
  const codeChallenge = NodeCrypto.createHash("sha256").update(codeVerifier).digest("base64url");
  return { state, codeVerifier, codeChallenge };
}

export function buildGoogleAuthorizeUrl(input: {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly state: string;
  readonly codeChallenge: string;
  readonly scopes: readonly string[];
}): string {
  const params = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: input.scopes.join(" "),
    state: input.state,
    code_challenge: input.codeChallenge,
    code_challenge_method: "S256",
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

async function readGoogleJson<T>(res: Response, actionLabel: string): Promise<T> {
  const text = await res.text();
  if (!res.ok) {
    let detail = text;
    try {
      const parsed = JSON.parse(text) as {
        error?: { message?: string } | string;
        error_description?: string;
      };
      if (typeof parsed.error_description === "string") {
        detail = parsed.error_description;
      } else if (typeof parsed.error === "object" && typeof parsed.error?.message === "string") {
        detail = parsed.error.message;
      } else if (typeof parsed.error === "string") {
        detail = parsed.error;
      }
    } catch {
      // keep raw body
    }
    throw new Error(`${actionLabel} failed (${res.status}): ${detail.slice(0, 300)}`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

const GOOGLE_FETCH_TIMEOUT_MS = 20_000;

export async function exchangeGoogleAuthCode(
  input: {
    readonly code: string;
    readonly clientId: string;
    readonly clientSecret: string | null;
    readonly redirectUri: string;
    readonly codeVerifier: string;
  },
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<GoogleTokenResponse> {
  const body = new URLSearchParams({
    code: input.code,
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    grant_type: "authorization_code",
    code_verifier: input.codeVerifier,
  });
  if (input.clientSecret) {
    body.set("client_secret", input.clientSecret);
  }
  const res = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(GOOGLE_FETCH_TIMEOUT_MS),
  });
  const data = await readGoogleJson<{
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  }>(res, "Google OAuth code exchange");
  if (!data.access_token) {
    throw new Error("Google OAuth response did not include an access_token.");
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    expiresInSeconds: typeof data.expires_in === "number" ? data.expires_in : null,
    scopes: typeof data.scope === "string" ? data.scope.split(/\s+/).filter(Boolean) : [],
  };
}

export async function refreshGoogleAccessToken(
  input: {
    readonly refreshToken: string;
    readonly clientId: string;
    readonly clientSecret: string | null;
  },
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<GoogleTokenResponse> {
  const body = new URLSearchParams({
    refresh_token: input.refreshToken,
    client_id: input.clientId,
    grant_type: "refresh_token",
  });
  if (input.clientSecret) {
    body.set("client_secret", input.clientSecret);
  }
  const res = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(GOOGLE_FETCH_TIMEOUT_MS),
  });
  const data = await readGoogleJson<{
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  }>(res, "Google OAuth refresh");
  if (!data.access_token) {
    throw new Error("Google token refresh did not return an access_token.");
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? input.refreshToken,
    expiresInSeconds: typeof data.expires_in === "number" ? data.expires_in : null,
    scopes: typeof data.scope === "string" ? data.scope.split(/\s+/).filter(Boolean) : [],
  };
}

export async function fetchGoogleUserInfo(
  accessToken: string,
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<GoogleUserInfo> {
  const res = await fetchImpl(GOOGLE_USERINFO_URL, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(GOOGLE_FETCH_TIMEOUT_MS),
  });
  const data = await readGoogleJson<{
    email?: string;
    name?: string;
    picture?: string;
  }>(res, "Google UserInfo");
  if (!data.email) {
    throw new Error("Google UserInfo did not return an email address.");
  }
  return {
    email: data.email,
    name: data.name ?? null,
    picture: data.picture ?? null,
  };
}

export async function listGmailMessages(
  accessToken: string,
  options?: { readonly query?: string; readonly maxResults?: number },
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<PivotGoogleEmailSummary[]> {
  const params = new URLSearchParams({
    maxResults: String(options?.maxResults ?? 6),
  });
  if (options?.query?.trim()) {
    params.set("q", options.query.trim());
  }
  const listRes = await fetchImpl(`${GMAIL_API_BASE}/users/me/messages?${params.toString()}`, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(GOOGLE_FETCH_TIMEOUT_MS),
  });
  const listData = await readGoogleJson<{
    messages?: ReadonlyArray<{ id: string; threadId: string }>;
  }>(listRes, "Gmail list messages");

  const refs = (listData.messages ?? []).slice(0, options?.maxResults ?? 6);
  const detailParams = new URLSearchParams({ format: "metadata" });
  detailParams.append("metadataHeaders", "From");
  detailParams.append("metadataHeaders", "Subject");
  detailParams.append("metadataHeaders", "Date");
  const detailQuery = detailParams.toString();

  return await Promise.all(
    refs.map(async (ref) => {
      const msgRes = await fetchImpl(
        `${GMAIL_API_BASE}/users/me/messages/${encodeURIComponent(ref.id)}?${detailQuery}`,
        {
          headers: { authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(GOOGLE_FETCH_TIMEOUT_MS),
        },
      );
      const msgData = await readGoogleJson<{
        id: string;
        threadId: string;
        snippet?: string;
        labelIds?: readonly string[];
        payload?: { headers?: ReadonlyArray<{ name: string; value: string }> };
      }>(msgRes, "Gmail read metadata");
      const headers = msgData.payload?.headers ?? [];
      const headerValue = (name: string) =>
        headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";
      return {
        id: msgData.id,
        threadId: msgData.threadId,
        from: headerValue("From") || "Unknown sender",
        subject: headerValue("Subject") || "(No subject)",
        date: headerValue("Date"),
        snippet: msgData.snippet ?? "",
        unread: Array.isArray(msgData.labelIds) && msgData.labelIds.includes("UNREAD"),
        webUrl: `https://mail.google.com/mail/u/0/#inbox/${encodeURIComponent(msgData.id)}`,
      };
    }),
  );
}

export function encodeMimeEmail(input: {
  readonly to: string;
  readonly subject: string;
  readonly body: string;
}): string {
  const safeTo = input.to.replace(/[\r\n\0]+/g, " ").trim();
  if (!safeTo || !safeTo.includes("@")) {
    throw new Error("Invalid recipient email address.");
  }
  const safeSubject = input.subject.replace(/[\r\n\0]+/g, " ").trim();
  const encodedSubject = `=?UTF-8?B?${Buffer.from(safeSubject, "utf8").toString("base64")}?=`;
  const lines = [
    `To: ${safeTo}`,
    `Subject: ${encodedSubject}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(input.body, "utf8").toString("base64"),
  ];
  return Buffer.from(lines.join("\r\n"), "utf8").toString("base64url");
}

export async function createGmailDraft(
  accessToken: string,
  input: { readonly to: string; readonly subject: string; readonly body: string },
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<{ readonly id: string; readonly webUrl: string }> {
  const raw = encodeMimeEmail(input);
  const res = await fetchImpl(`${GMAIL_API_BASE}/users/me/drafts`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ message: { raw } }),
    signal: AbortSignal.timeout(GOOGLE_FETCH_TIMEOUT_MS),
  });
  const data = await readGoogleJson<{ id: string }>(res, "Gmail create draft");
  return {
    id: data.id,
    webUrl: "https://mail.google.com/mail/u/0/#drafts",
  };
}

export async function sendGmailMessage(
  accessToken: string,
  input: { readonly to: string; readonly subject: string; readonly body: string },
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<{ readonly id: string; readonly webUrl: string }> {
  const raw = encodeMimeEmail(input);
  const res = await fetchImpl(`${GMAIL_API_BASE}/users/me/messages/send`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ raw }),
    signal: AbortSignal.timeout(GOOGLE_FETCH_TIMEOUT_MS),
  });
  const data = await readGoogleJson<{ id: string }>(res, "Gmail send message");
  return {
    id: data.id,
    webUrl: `https://mail.google.com/mail/u/0/#sent/${encodeURIComponent(data.id)}`,
  };
}

export async function listCalendarEvents(
  accessToken: string,
  options?: {
    readonly timeMin?: string;
    readonly timeMax?: string;
    readonly query?: string;
    readonly maxResults?: number;
  },
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<PivotGoogleCalendarEvent[]> {
  const now = DateTime.nowUnsafe();
  const inSevenDays = DateTime.add(now, { days: 7 });
  const params = new URLSearchParams({
    singleEvents: "true",
    orderBy: "startTime",
    timeMin: options?.timeMin ?? DateTime.formatIso(now),
    timeMax: options?.timeMax ?? DateTime.formatIso(inSevenDays),
    maxResults: String(options?.maxResults ?? 8),
  });
  if (options?.query?.trim()) {
    params.set("q", options.query.trim());
  }
  const res = await fetchImpl(
    `${CALENDAR_API_BASE}/calendars/primary/events?${params.toString()}`,
    {
      headers: { authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(GOOGLE_FETCH_TIMEOUT_MS),
    },
  );
  const data = await readGoogleJson<{
    items?: ReadonlyArray<{
      id: string;
      summary?: string;
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
      location?: string;
      htmlLink?: string;
      attendees?: ReadonlyArray<{ email?: string }>;
    }>;
  }>(res, "Google Calendar list events");
  return (data.items ?? []).map((item) => ({
    id: item.id,
    summary: item.summary ?? "(Untitled event)",
    start: item.start?.dateTime ?? item.start?.date ?? "",
    end: item.end?.dateTime ?? item.end?.date ?? "",
    location: item.location ?? null,
    htmlLink: item.htmlLink ?? null,
    attendees: (item.attendees ?? []).map((a) => a.email ?? "").filter((email) => email.length > 0),
  }));
}

export async function createCalendarEvent(
  accessToken: string,
  input: {
    readonly summary: string;
    readonly startIso: string;
    readonly endIso: string;
    readonly description?: string;
    readonly location?: string;
    readonly attendees?: readonly string[];
  },
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<PivotGoogleCalendarEvent> {
  const res = await fetchImpl(`${CALENDAR_API_BASE}/calendars/primary/events`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      summary: input.summary,
      description: input.description,
      location: input.location,
      start: { dateTime: input.startIso },
      end: { dateTime: input.endIso },
      ...(input.attendees && input.attendees.length > 0
        ? { attendees: input.attendees.map((email) => ({ email })) }
        : {}),
    }),
    signal: AbortSignal.timeout(GOOGLE_FETCH_TIMEOUT_MS),
  });
  const item = await readGoogleJson<{
    id: string;
    summary?: string;
    start?: { dateTime?: string; date?: string };
    end?: { dateTime?: string; date?: string };
    location?: string;
    htmlLink?: string;
    attendees?: ReadonlyArray<{ email?: string }>;
  }>(res, "Google Calendar create event");
  return {
    id: item.id,
    summary: item.summary ?? input.summary,
    start: item.start?.dateTime ?? item.start?.date ?? input.startIso,
    end: item.end?.dateTime ?? item.end?.date ?? input.endIso,
    location: item.location ?? null,
    htmlLink: item.htmlLink ?? null,
    attendees: (item.attendees ?? []).map((a) => a.email ?? "").filter((email) => email.length > 0),
  };
}

function escapeDriveQueryTerm(term: string): string {
  return term.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

export async function searchDriveFiles(
  accessToken: string,
  options?: { readonly query?: string; readonly maxResults?: number },
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<PivotGoogleDriveFile[]> {
  const term = options?.query?.trim();
  const q = term
    ? `trashed = false and (name contains '${escapeDriveQueryTerm(term)}' or fullText contains '${escapeDriveQueryTerm(term)}')`
    : "trashed = false";
  const params = new URLSearchParams({
    q,
    pageSize: String(options?.maxResults ?? 8),
    orderBy: "modifiedTime desc",
    fields: "files(id,name,mimeType,modifiedTime,webViewLink)",
  });
  const res = await fetchImpl(`${DRIVE_API_BASE}/files?${params.toString()}`, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(GOOGLE_FETCH_TIMEOUT_MS),
  });
  const data = await readGoogleJson<{
    files?: ReadonlyArray<{
      id: string;
      name: string;
      mimeType: string;
      modifiedTime?: string;
      webViewLink?: string;
    }>;
  }>(res, "Google Drive search");
  return (data.files ?? []).map((f) => ({
    id: f.id,
    name: f.name,
    mimeType: f.mimeType,
    modifiedTime: f.modifiedTime ?? null,
    webViewLink: f.webViewLink ?? null,
  }));
}
