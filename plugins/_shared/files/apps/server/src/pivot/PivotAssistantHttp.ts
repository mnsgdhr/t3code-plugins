import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import * as AssetSigner from "../assets/AssetSigner.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import { requestUrl } from "../requestUrl.ts";
// @kit bot
import { PivotAssistantService } from "./PivotAssistantService.ts";
import { COMPOSIO_APP_CATALOG } from "./PivotComposioClient.ts";

const VALID_COMPOSIO_APPS = new Set<string>(COMPOSIO_APP_CATALOG.map((c) => c.app));

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function serializeInlineScriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

// @kit *
const signPivotAssetUrl = Effect.fn("PivotAssistantHttp.signPivotAssetUrl")(function* (
  signer: AssetSigner.AssetSigner["Service"],
  kind: "screenshots" | "attachments",
  filename: string,
  ttlMs = 30 * 60_000,
) {
  const nowMs = yield* Clock.currentTimeMillis;
  const exp = String(nowMs + ttlMs);
  const sig = yield* signer.sign(`${kind}/${filename}:${exp}`).pipe(Effect.orElseSucceed(() => ""));
  if (!sig) {
    return `/api/pivot/assistant/${kind}/${filename}`;
  }
  return `/api/pivot/assistant/${kind}/${filename}?exp=${exp}&sig=${encodeURIComponent(sig)}`;
});

const PIVOT_ASSET_PATH_RE =
  /^\/api\/pivot\/assistant\/(screenshots|attachments)\/([a-zA-Z0-9._-]+)(?:\?.*)?$/;

export const reSignPivotAssetUrl = Effect.fn("PivotAssistantHttp.reSignPivotAssetUrl")(function* (
  signerOpt: Option.Option<AssetSigner.AssetSigner["Service"]>,
  rawUrl: string | null,
) {
  if (!rawUrl || Option.isNone(signerOpt)) return rawUrl;
  const match = PIVOT_ASSET_PATH_RE.exec(rawUrl);
  if (!match) return rawUrl;
  const kind = match[1] as "screenshots" | "attachments";
  const filename = match[2]!;
  return yield* signPivotAssetUrl(signerOpt.value, kind, filename);
});

// @kit bot
function renderOAuthCallbackHtml(language: string | undefined, result: {
  readonly connectorId?: "google" | "composio";
  readonly app?: string | null;
  readonly ok: boolean;
  readonly email: string | null;
  readonly error: string | null;
}): string {
  const connectorId = result.connectorId ?? "google";
  const safeApp = result.app && VALID_COMPOSIO_APPS.has(result.app) ? result.app : null;
  const payloadJson = serializeInlineScriptJson({
    type: "pivot:connector-oauth-complete",
    connectorId,
    app: safeApp,
    ok: result.ok,
    email: result.email,
    error: result.error,
  });
  const zh = /^zh(?:-|,|;|$)/i.test(language ?? "");
  const connectorLabel = connectorId === "composio" ? "Composio 应用" : "Google 账号";
  const app = connectorId === "composio" ? "Composio" : "Google";
  const title = !zh
    ? result.ok ? `${app} connected` : `${app} authorization incomplete`
    : result.ok ? `${connectorLabel}授权成功` : `${connectorLabel}授权未完成`;
  const subtitle = !zh
    ? result.ok
      ? `Connected ${escapeHtml(safeApp ?? result.email ?? app)}. This window will close automatically.`
      : `Close this window, check your settings and try again. ${escapeHtml(result.error ?? "")}`
    : result.ok
    ? connectorId === "composio"
      ? `已完成授权并将状态同步到 Pivot（${escapeHtml(safeApp ?? "App")}）。此窗口即将自动关闭。`
      : `已连接账号：${escapeHtml(result.email ?? "Google User")}。此窗口即将自动关闭并同步到 Pivot。`
    : `错误信息：${escapeHtml(result.error ?? "未知错误")}。请关闭此窗口并检查配置后重试。`;
  return `<!doctype html>
<html lang="${zh ? "zh-CN" : "en"}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)} - Pivot Studio</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0f1115; color: #f3f4f6; display: grid; place-items: center; min-height: 100vh; }
    .card { max-width: 420px; padding: 24px; border-radius: 14px; border: 1px solid #272b33; background: #161920; box-shadow: 0 12px 32px rgba(0,0,0,0.45); }
    h1 { margin: 0 0 10px; font-size: 18px; }
    p { margin: 0 0 16px; font-size: 14px; line-height: 1.55; color: #b5bcc8; }
    .badge { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 12px; margin-bottom: 12px; background: ${result.ok ? "rgba(34,197,94,0.16)" : "rgba(239,68,68,0.16)"}; color: ${result.ok ? "#4ade80" : "#f87171"}; }
    a, button { display: inline-block; padding: 8px 14px; border-radius: 8px; border: 1px solid #353b47; background: #222631; color: #f3f4f6; font-size: 13px; text-decoration: none; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">${zh ? result.ok ? "已连接" : "授权失败" : result.ok ? "Connected" : "Authorization failed"}</div>
    <h1>${escapeHtml(title)}</h1>
    <p>${subtitle}</p>
    <a href="/assistant?tab=connectors" onclick="window.close(); return true;">${zh ? "返回 Pivot" : "Back to Pivot"}</a>
  </div>
  <script>
    (function () {
      var data = ${payloadJson};
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(data, window.location.origin);
        }
      } catch (_) {}
      if (data.ok) {
        setTimeout(function () {
          try { window.close(); } catch (_) {}
        }, 900);
      }
    })();
  </script>
</body>
</html>`;
}

const googleCallbackRoute = Layer.unwrap(
  Effect.gen(function* () {
    const assistant = yield* PivotAssistantService;
    return HttpRouter.add(
      "GET",
      "/api/pivot/connectors/google/oauth/callback",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const urlOpt = requestUrl(request);
        if (Option.isNone(urlOpt)) {
          return HttpServerResponse.text("Bad Request", { status: 400 });
        }
        const params = urlOpt.value.searchParams;
        const outcome = yield* assistant.handleGoogleOAuthCallback({
          code: params.get("code") ?? undefined,
          state: params.get("state") ?? undefined,
          error: params.get("error") ?? undefined,
        });
        return HttpServerResponse.text(renderOAuthCallbackHtml(request.headers["accept-language"], outcome), {
          status: outcome.ok ? 200 : 400,
          contentType: "text/html; charset=utf-8",
          headers: { "Cache-Control": "no-store" },
        });
      }),
    );
  }),
);

const composioCallbackRoute = Layer.unwrap(
  Effect.gen(function* () {
    const assistant = yield* PivotAssistantService;
    return HttpRouter.add(
      "GET",
      "/api/pivot/connectors/composio/callback",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const urlOpt = requestUrl(request);
        if (Option.isNone(urlOpt)) {
          return HttpServerResponse.text("Bad Request", { status: 400 });
        }
        const params = urlOpt.value.searchParams;
        const outcome = yield* assistant.handleComposioOAuthCallback({
          app: params.get("app"),
          state: params.get("state"),
        });
        return HttpServerResponse.text(
          renderOAuthCallbackHtml(request.headers["accept-language"], {
            connectorId: "composio",
            app: outcome.app,
            ok: outcome.ok,
            email: null,
            error: outcome.error,
          }),
          {
            status: outcome.ok ? 200 : 400,
            contentType: "text/html; charset=utf-8",
            headers: { "Cache-Control": "no-store" },
          },
        );
      }),
    );
  }),
);

// @kit *
const authorizePivotAssetRequest = Effect.fn("PivotAssistantHttp.authorizeAsset")(
  function* (input: {
    readonly request: HttpServerRequest.HttpServerRequest;
    readonly url: URL;
    readonly kind: "screenshots" | "attachments";
    readonly filename: string;
    readonly assetSignerOpt: Option.Option<AssetSigner.AssetSigner["Service"]>;
    readonly authOpt: Option.Option<EnvironmentAuth.EnvironmentAuth["Service"]>;
  }) {
    const expParam = input.url.searchParams.get("exp");
    const sigParam = input.url.searchParams.get("sig");
    if (expParam && sigParam && Option.isSome(input.assetSignerOpt)) {
      const expMs = Number(expParam);
      const nowMs = yield* Clock.currentTimeMillis;
      if (Number.isFinite(expMs) && expMs > nowMs) {
        const verified = yield* input.assetSignerOpt.value
          .verify(`${input.kind}/${input.filename}:${expParam}`, sigParam)
          .pipe(Effect.orElseSucceed(() => false));
        if (verified) return true;
      }
    }
    if (Option.isSome(input.authOpt)) {
      const sessionOpt = yield* input.authOpt.value.authenticateHttpRequest(input.request).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );
      if (sessionOpt) return true;
    }
    return false;
  },
);

function attachmentContentTypeForName(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".md")) return "text/markdown; charset=utf-8";
  if (lower.endsWith(".json")) return "application/json; charset=utf-8";
  if (lower.endsWith(".csv")) return "text/csv; charset=utf-8";
  if (
    lower.endsWith(".txt") ||
    lower.endsWith(".log") ||
    lower.endsWith(".ts") ||
    lower.endsWith(".tsx")
  ) {
    return "text/plain; charset=utf-8";
  }
  return "application/octet-stream";
}

function makePivotAssetRoute(kind: "screenshots" | "attachments") {
  return Layer.unwrap(
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const assetSignerOpt = yield* Effect.serviceOption(AssetSigner.AssetSigner);
      const authOpt = yield* Effect.serviceOption(EnvironmentAuth.EnvironmentAuth);
      const prefix = `/api/pivot/assistant/${kind}/`;
      const assetDir = path.join(serverConfig.baseDir, "userdata", `pivot-${kind}`);
      const filenamePattern =
        kind === "screenshots" ? /^[a-zA-Z0-9._-]+\.png$/ : /^[a-zA-Z0-9._-]+$/;

      return HttpRouter.add(
        "GET",
        kind === "screenshots"
          ? "/api/pivot/assistant/screenshots/*"
          : "/api/pivot/assistant/attachments/*",
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const urlOpt = requestUrl(request);
          if (Option.isNone(urlOpt)) {
            return HttpServerResponse.text("Bad Request", { status: 400 });
          }
          const filename = urlOpt.value.pathname.slice(prefix.length);
          if (!filenamePattern.test(filename)) {
            return HttpServerResponse.text("Not Found", { status: 404 });
          }
          const authorized = yield* authorizePivotAssetRequest({
            request,
            url: urlOpt.value,
            kind,
            filename,
            assetSignerOpt,
            authOpt,
          });
          if (!authorized) {
            return HttpServerResponse.text("Unauthorized", { status: 401 });
          }
          const filePath = path.join(assetDir, filename);
          const exists = yield* fs.exists(filePath).pipe(Effect.orElseSucceed(() => false));
          if (!exists) {
            return HttpServerResponse.text("Not Found", { status: 404 });
          }
          const bytes = yield* fs
            .readFile(filePath)
            .pipe(Effect.orElseSucceed(() => null as Uint8Array | null));
          if (!bytes) {
            return HttpServerResponse.text("Not Found", { status: 404 });
          }
          return HttpServerResponse.uint8Array(bytes, {
            contentType:
              kind === "screenshots" ? "image/png" : attachmentContentTypeForName(filename),
            headers: {
              "Cache-Control": "private, max-age=300",
              "X-Content-Type-Options": "nosniff",
            },
          });
        }),
        { redactedParams: ["*"] },
      );
    }),
  );
}

export const layer = Layer.mergeAll(
// @kit bot
  googleCallbackRoute,
  composioCallbackRoute,
// @kit bot|desktop-mcp
  makePivotAssetRoute("screenshots"),
// @kit bot|group-chat
  makePivotAssetRoute("attachments"),
// @kit *
);
