import type {
  PivotAssistantConnectorSetupCard,
  PivotComposioAppSlug,
  PivotConnectorCatalogItem,
  PivotGoogleEnabledServices,
  PivotGoogleSaveConfigInput,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  AlertCircleIcon,
  ArrowRightIcon,
  CheckCircle2Icon,
  CopyIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  PlugZapIcon,
  RefreshCwIcon,
  ZapIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

interface PivotAssistantSetupWizardCardProps {
  readonly setup: PivotAssistantConnectorSetupCard;
  readonly connectors: readonly PivotConnectorCatalogItem[];
  readonly isBusy: boolean;
  readonly onSaveComposioKey: (apiKey: string) => void;
  readonly onStartComposioConnect: (app: PivotComposioAppSlug) => void;
  readonly onSyncComposio: () => void;
  readonly onSaveGoogleConfig: (input: PivotGoogleSaveConfigInput) => void;
  readonly onStartGoogleOAuth: (pendingConfig?: PivotGoogleSaveConfigInput) => void;
  readonly onConnectGoogleToken: (
    accessToken: string,
    enabledServices: PivotGoogleEnabledServices,
  ) => void;
  readonly onPrefillDraft: (text: string) => void;
  readonly onOpenConnectorsTab: () => void;
}

export function PivotAssistantSetupWizardCard(props: PivotAssistantSetupWizardCardProps) {
  const gt = useGT();
  const google = props.connectors.find((c) => c.id === "google")?.google;
  const composio = props.connectors.find((c) => c.id === "composio")?.composio;
  const recommendedApp: PivotComposioAppSlug = props.setup.recommendedApp ?? "gmail";

  const isGoogleApp =
    recommendedApp === "gmail" ||
    recommendedApp === "googlecalendar" ||
    recommendedApp === "googledrive";

  const defaultPath: "composio" | "google_oauth" =
    isGoogleApp && Boolean(google?.hasClientId) && !composio?.configured
      ? "google_oauth"
      : "composio";

  const [pathOverride, setPathOverride] = useState<"composio" | "google_oauth" | null>(null);
  const activePath = pathOverride ?? defaultPath;

  const [composioKeyDraft, setComposioKeyDraft] = useState("");
  const [replacingKey, setReplacingKey] = useState(false);

  const [oauthStep, setOauthStep] = useState<1 | 2 | 3 | 4>(google?.hasClientId ? 4 : 1);
  const [serviceDraft, setServiceDraft] = useState<PivotGoogleEnabledServices | null>(null);
  const [clientIdDraft, setClientIdDraft] = useState("");
  const [clientSecretDraft, setClientSecretDraft] = useState("");
  const [tokenModeOpen, setTokenModeOpen] = useState(false);
  const [tokenDraft, setTokenDraft] = useState("");
  const [copiedUri, setCopiedUri] = useState(false);
  const [inlineHint, setInlineHint] = useState<string | null>(null);

  const composioInputRef = useRef<HTMLInputElement>(null);
  const clientIdInputRef = useRef<HTMLInputElement>(null);
  const tokenInputRef = useRef<HTMLInputElement>(null);
  const copiedTimerRef = useRef<number | null>(null);

  const serverServicesKey = JSON.stringify(google?.enabledServices ?? null);
  const [prevServicesKey, setPrevServicesKey] = useState(serverServicesKey);
  if (serverServicesKey !== prevServicesKey) {
    setPrevServicesKey(serverServicesKey);
    setServiceDraft(null);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears clipboard notice timeout if the card unmounts early
  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const enabledServices: PivotGoogleEnabledServices = serviceDraft ??
    google?.enabledServices ?? {
      gmail: true,
      calendar: true,
      drive: true,
    };

  const redirectUri =
    google?.redirectUri ??
    `${typeof window !== "undefined" ? window.location.origin : "http://localhost:5733"}/api/pivot/connectors/google/oauth/callback`;

  const recommendedConn = composio?.apps.find((a) => a.app === recommendedApp);
  const isRequestedConnected =
    recommendedConn?.status === "connected" || (isGoogleApp && Boolean(google?.connected));

  const handleSaveComposioKeyClick = () => {
    const trimmed = composioKeyDraft.trim();
    if (!trimmed) {
      setInlineHint(
        gt`请先粘贴 Composio API Key（点击上方「获取免费 API Key」在 Settings 中复制）。`,
      );
      composioInputRef.current?.focus();
      return;
    }
    setInlineHint(null);
    setReplacingKey(false);
    setComposioKeyDraft("");
    props.onSaveComposioKey(trimmed);
  };

  const handleComposioAppClick = (app: PivotComposioAppSlug) => {
    if (!composio?.configured) {
      setInlineHint(gt`还差第 1 步：请先粘贴并保存 1 个 Composio API Key，就能直接一键授权登录。`);
      composioInputRef.current?.focus();
      return;
    }
    setInlineHint(null);
    props.onStartComposioConnect(app);
  };

  const handleToggleGoogleService = (key: keyof PivotGoogleEnabledServices) => {
    const next = { ...enabledServices, [key]: !enabledServices[key] };
    setServiceDraft(next);
    props.onSaveGoogleConfig({ enabledServices: next });
  };

  const handleCopyRedirectUri = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(redirectUri);
      setCopiedUri(true);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null;
        setCopiedUri(false);
      }, 1800);
    }
  };

  const handleGoogleOAuthClick = () => {
    if (!google?.hasClientId && !clientIdDraft.trim()) {
      setInlineHint(
        gt`请先粘贴 Google OAuth Client ID（或在下方展开「30 秒临时 Access Token」直接体验）。`,
      );
      clientIdInputRef.current?.focus();
      return;
    }
    setInlineHint(null);
    if (clientIdDraft.trim() || clientSecretDraft.trim()) {
      props.onStartGoogleOAuth({
        ...(clientIdDraft.trim() ? { clientId: clientIdDraft.trim() } : {}),
        ...(clientSecretDraft.trim() ? { clientSecret: clientSecretDraft.trim() } : {}),
        enabledServices,
      });
      setClientIdDraft("");
      setClientSecretDraft("");
      return;
    }
    props.onStartGoogleOAuth();
  };

  const handleTokenConnectClick = () => {
    if (!tokenDraft.trim()) {
      setInlineHint(gt`请先从 Google OAuth Playground 复制 ya29... 开头的临时 Token。`);
      tokenInputRef.current?.focus();
      return;
    }
    setInlineHint(null);
    props.onConnectGoogleToken(tokenDraft.trim(), enabledServices);
    setTokenDraft("");
  };

  const stepLabels: ReadonlyArray<{ readonly step: 1 | 2 | 3 | 4; readonly label: string }> = [
    { step: 1, label: gt`1. 选服务` },
    { step: 2, label: gt`2. 开 API` },
    { step: 3, label: gt`3. 建凭证` },
    { step: 4, label: gt`4. 授权登录` },
  ];

  return (
    <div
      data-testid="assistant-setup-wizard"
      className="space-y-3 rounded-xl border border-pivot-accent/40 bg-pivot-accent/5 p-3.5 text-xs"
    >
      <div
        data-testid="assistant-connector-setup-card"
        className="flex flex-wrap items-center justify-between gap-2"
      >
        <div className="flex items-center gap-1.5 font-semibold text-foreground">
          <PlugZapIcon className="size-3.5 text-pivot-accent" />
          <span>{props.setup.name}</span>
        </div>
        {isRequestedConnected ? (
          <Badge variant="success">
            <CheckCircle2Icon className="size-3" />
            <T>已连接可用</T>
          </Badge>
        ) : (
          <Badge variant="outline">
            <T>对话内配置向导</T>
          </Badge>
        )}
      </div>

      <p className="leading-relaxed text-muted-foreground">{props.setup.reason}</p>

      {isRequestedConnected ? (
        <div
          data-testid="assistant-wizard-connected-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-2xs text-foreground"
        >
          <span className="flex items-center gap-1.5 font-medium text-success">
            <CheckCircle2Icon className="size-3.5" />
            <T>
              连接已就绪
              <Var>{google?.accountEmail ? `（${google.accountEmail}）` : ""}</Var>
              ！现在可以直接点击下方示例发送指令了。
            </T>
          </span>
        </div>
      ) : null}

      {/* Path switcher: ORCA composio-setup vs google-setup */}
      {isGoogleApp ? (
        <div className="inline-flex flex-wrap rounded-lg border border-border bg-card p-0.5 text-2xs">
          <button
            type="button"
            data-testid="wizard-path-composio"
            onClick={() => {
              setPathOverride("composio");
              setInlineHint(null);
            }}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1 font-medium transition",
              activePath === "composio"
                ? "bg-pivot-accent/15 text-pivot-accent"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <ZapIcon className="size-3" />
            <T>Composio 一键登录（免建 GCP，推荐）</T>
          </button>
          <button
            type="button"
            data-testid="wizard-path-google-oauth"
            onClick={() => {
              setPathOverride("google_oauth");
              setInlineHint(null);
            }}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1 font-medium transition",
              activePath === "google_oauth"
                ? "bg-pivot-accent/15 text-pivot-accent"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <KeyRoundIcon className="size-3" />
            <T>自建 Google OAuth（4 步向导）</T>
          </button>
        </div>
      ) : null}

      {/* Path 1: ORCA Composio Setup Wizard */}
      {activePath === "composio" || !isGoogleApp ? (
        <div
          data-testid="wizard-composio-panel"
          className="space-y-3 rounded-lg border border-border/80 bg-card/90 p-3"
        >
          {/* Step 1: API Key */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-foreground">
                <T>第 1 步 · 绑定 Composio API Key（全应用通用，只需填一次）</T>
              </span>
              <a
                href="https://app.composio.dev/settings"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-2xs font-medium text-pivot-accent hover:underline"
              >
                <T>免费获取 Composio Key</T>
                <ExternalLinkIcon className="size-3" />
              </a>
            </div>

            {composio?.configured && !replacingKey ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-success/40 bg-success/10 px-2.5 py-1.5 text-2xs">
                <span className="flex items-center gap-1.5 font-medium text-success">
                  <CheckCircle2Icon className="size-3.5" />
                  <T>
                    Composio Key 已就绪（<Var>{composio.apiKeyMasked ?? "已配置"}</Var>）
                  </T>
                </span>
                <button
                  type="button"
                  onClick={() => setReplacingKey(true)}
                  className="cursor-pointer font-medium text-muted-foreground hover:text-foreground"
                >
                  <T>更换 Key</T>
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  ref={composioInputRef}
                  data-testid="wizard-composio-key-input"
                  type="password"
                  size="sm"
                  value={composioKeyDraft}
                  onChange={(e) => {
                    setComposioKeyDraft(e.target.value);
                    if (inlineHint) setInlineHint(null);
                  }}
                  placeholder={gt`粘贴 Composio API Key (ak_...)`}
                  className="min-w-52 flex-1"
                />
                <Button
                  type="button"
                  size="xs"
                  data-testid="wizard-composio-save-key"
                  disabled={props.isBusy}
                  onClick={handleSaveComposioKeyClick}
                >
                  <KeyRoundIcon className="size-3" />
                  <T>保存并验证 Key</T>
                </Button>
              </div>
            )}
          </div>

          {/* Step 2: 1-Click App Auth Cards */}
          <div className="space-y-2 border-t border-border/70 pt-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-foreground">
                <T>第 2 步 · 点击应用一键弹出官方 OAuth 登录</T>
              </span>
              {composio?.configured ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={props.isBusy}
                  onClick={props.onSyncComposio}
                >
                  <RefreshCwIcon className="size-3" />
                  <T>刷新状态</T>
                </Button>
              ) : null}
            </div>

            <div className="grid gap-1.5 sm:grid-cols-2">
              {(
                composio?.apps ?? [
                  {
                    app: "gmail" as const,
                    label: gt`Gmail 邮件`,
                    status: "disconnected" as const,
                    connectedAccountId: null,
                    accountLabel: null,
                  },
                  {
                    app: "googlecalendar" as const,
                    label: gt`Google Calendar`,
                    status: "disconnected" as const,
                    connectedAccountId: null,
                    accountLabel: null,
                  },
                  {
                    app: "googledrive" as const,
                    label: gt`Google Drive 云盘`,
                    status: "disconnected" as const,
                    connectedAccountId: null,
                    accountLabel: null,
                  },
                  {
                    app: "notion" as const,
                    label: gt`Notion 知识库`,
                    status: "disconnected" as const,
                    connectedAccountId: null,
                    accountLabel: null,
                  },
                  {
                    app: "stripe" as const,
                    label: gt`Stripe 收款与订阅`,
                    status: "disconnected" as const,
                    connectedAccountId: null,
                    accountLabel: null,
                  },
                  {
                    app: "github" as const,
                    label: gt`GitHub 代码与 PR`,
                    status: "disconnected" as const,
                    connectedAccountId: null,
                    accountLabel: null,
                  },
                ]
              ).map((item) => {
                const isRecommended = item.app === recommendedApp;
                const connected = item.status === "connected";
                return (
                  <div
                    key={item.app}
                    className={cn(
                      "flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-2xs",
                      isRecommended
                        ? "border-pivot-accent/60 bg-pivot-accent/5"
                        : "border-border/80 bg-background/60",
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-medium text-foreground">
                        <span className="truncate">{item.label}</span>
                        {isRecommended && !connected ? (
                          <Badge variant="outline">
                            <T>当前需要</T>
                          </Badge>
                        ) : null}
                      </div>
                      {item.accountLabel ? (
                        <div className="truncate text-muted-foreground">{item.accountLabel}</div>
                      ) : null}
                    </div>
                    {connected ? (
                      <Badge variant="success">
                        <CheckCircle2Icon className="size-3" />
                        <T>已连接</T>
                      </Badge>
                    ) : (
                      <Button
                        type="button"
                        size="xs"
                        variant={isRecommended ? "default" : "outline"}
                        data-testid={`wizard-composio-connect-${item.app}`}
                        disabled={props.isBusy}
                        onClick={() => handleComposioAppClick(item.app)}
                      >
                        {item.status === "pending" ? <T>继续授权</T> : <T>一键连接</T>}
                        <ArrowRightIcon className="size-3" />
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        /* Path 2: ORCA google-setup 4-step interactive stepper */
        <div
          data-testid="wizard-google-stepper"
          className="space-y-3 rounded-lg border border-border/80 bg-card/90 p-3"
        >
          {/* Stepper pills */}
          <div className="flex flex-wrap gap-1.5">
            {stepLabels.map((item) => (
              <button
                key={item.step}
                type="button"
                data-testid={`wizard-google-step-${item.step}`}
                onClick={() => {
                  setOauthStep(item.step);
                  setInlineHint(null);
                }}
                className={cn(
                  "cursor-pointer rounded-md border px-2 py-1 text-2xs font-medium transition",
                  oauthStep === item.step
                    ? "border-pivot-accent/60 bg-pivot-accent/15 text-pivot-accent"
                    : item.step < oauthStep
                      ? "border-success/40 bg-success/10 text-success"
                      : "border-border bg-background/60 text-muted-foreground hover:text-foreground",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          {oauthStep === 1 ? (
            <div className="space-y-2.5 text-2xs">
              <p className="text-muted-foreground">
                <T>勾选要让个人助理读取和协助操作的 Google 服务范围：</T>
              </p>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { key: "gmail", label: gt`Gmail 邮件` },
                    { key: "calendar", label: gt`Google Calendar 日程` },
                    { key: "drive", label: gt`Google Drive 云盘` },
                  ] as const
                ).map((svc) => (
                  <button
                    key={svc.key}
                    type="button"
                    onClick={() => handleToggleGoogleService(svc.key)}
                    className={cn(
                      "cursor-pointer rounded-md border px-2.5 py-1.5 font-medium transition",
                      enabledServices[svc.key]
                        ? "border-pivot-accent/60 bg-pivot-accent/15 text-foreground"
                        : "border-border bg-background text-muted-foreground",
                    )}
                  >
                    {enabledServices[svc.key] ? "✓ " : ""}
                    {svc.label}
                  </button>
                ))}
              </div>
              <Button
                type="button"
                size="xs"
                data-testid="wizard-google-next"
                onClick={() => setOauthStep(2)}
              >
                <T>选好了，下一步</T>
                <ArrowRightIcon className="size-3" />
              </Button>
            </div>
          ) : null}

          {oauthStep === 2 ? (
            <div className="space-y-2.5 text-2xs">
              <p className="text-muted-foreground">
                <T>
                  点击下方直达链接，在你的 Google Cloud 项目中把对应 API 点一下「Enable（启用）」：
                </T>
              </p>
              <div className="flex flex-wrap gap-3">
                <a
                  href="https://console.cloud.google.com/apis/library/gmail.googleapis.com"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-pivot-accent hover:underline"
                >
                  <T>启用 Gmail API</T>
                  <ExternalLinkIcon className="size-3" />
                </a>
                <a
                  href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-pivot-accent hover:underline"
                >
                  <T>启用 Calendar API</T>
                  <ExternalLinkIcon className="size-3" />
                </a>
                <a
                  href="https://console.cloud.google.com/apis/library/drive.googleapis.com"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-pivot-accent hover:underline"
                >
                  <T>启用 Drive API</T>
                  <ExternalLinkIcon className="size-3" />
                </a>
              </div>
              <Button
                type="button"
                size="xs"
                data-testid="wizard-google-next"
                onClick={() => setOauthStep(3)}
              >
                <T>已启用 API，下一步</T>
                <ArrowRightIcon className="size-3" />
              </Button>
            </div>
          ) : null}

          {oauthStep === 3 ? (
            <div className="space-y-2.5 text-2xs">
              <p className="text-muted-foreground">
                <T>
                  先在同意屏幕把自己的 Gmail 加为测试用户，再创建「Web 应用」OAuth 客户端
                  ID，并把下面回调地址填入重定向 URI：
                </T>
              </p>
              <div className="flex flex-wrap gap-3">
                <a
                  href="https://console.cloud.google.com/apis/credentials/consent"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-pivot-accent hover:underline"
                >
                  <T>打开 OAuth 同意屏幕</T>
                  <ExternalLinkIcon className="size-3" />
                </a>
                <a
                  href="https://console.cloud.google.com/apis/credentials"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-pivot-accent hover:underline"
                >
                  <T>创建 OAuth 客户端 ID</T>
                  <ExternalLinkIcon className="size-3" />
                </a>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 py-1.5">
                <code className="truncate font-mono text-foreground">{redirectUri}</code>
                <Button type="button" size="xs" variant="outline" onClick={handleCopyRedirectUri}>
                  <CopyIcon className="size-3" />
                  {copiedUri ? <T>已复制</T> : <T>复制回调地址</T>}
                </Button>
              </div>
              <Button
                type="button"
                size="xs"
                data-testid="wizard-google-next"
                onClick={() => setOauthStep(4)}
              >
                <T>已拿到凭证，下一步去授权</T>
                <ArrowRightIcon className="size-3" />
              </Button>
            </div>
          ) : null}

          {oauthStep === 4 ? (
            <div className="space-y-2.5 text-2xs">
              <div className="grid gap-2 sm:grid-cols-2">
                <Input
                  ref={clientIdInputRef}
                  data-testid="wizard-google-client-id"
                  size="sm"
                  value={clientIdDraft}
                  onChange={(e) => {
                    setClientIdDraft(e.target.value);
                    if (inlineHint) setInlineHint(null);
                  }}
                  placeholder={
                    google?.clientIdMasked
                      ? gt`已保存：${{ id: google.clientIdMasked }}`
                      : gt`粘贴 Client ID (xxxxx.apps.googleusercontent.com)`
                  }
                />
                <Input
                  data-testid="wizard-google-client-secret"
                  size="sm"
                  type="password"
                  value={clientSecretDraft}
                  onChange={(e) => {
                    setClientSecretDraft(e.target.value);
                    if (inlineHint) setInlineHint(null);
                  }}
                  placeholder={
                    google?.hasClientSecret
                      ? gt`已安全保存 Client Secret`
                      : gt`粘贴 Client Secret (GOCSPX-...)`
                  }
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="xs"
                  data-testid="wizard-google-start-oauth"
                  disabled={props.isBusy}
                  onClick={handleGoogleOAuthClick}
                >
                  <PlugZapIcon className="size-3" />
                  <T>保存并弹出 Google 登录授权</T>
                </Button>
                <button
                  type="button"
                  onClick={() => setTokenModeOpen((v) => !v)}
                  className="cursor-pointer font-medium text-pivot-accent hover:underline"
                >
                  <T>不想创建凭证？用 30 秒临时 Token 接入</T>
                </button>
              </div>

              {tokenModeOpen ? (
                <div className="space-y-2 rounded-md border border-border/80 bg-background/70 p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
                    <span>
                      <T>在 OAuth Playground 勾选 Gmail/Calendar/Drive 并换取 ya29... 令牌：</T>
                    </span>
                    <a
                      href="https://developers.google.com/oauthplayground/"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-pivot-accent hover:underline"
                    >
                      <T>打开 Playground</T>
                      <ExternalLinkIcon className="size-3" />
                    </a>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      ref={tokenInputRef}
                      size="sm"
                      type="password"
                      value={tokenDraft}
                      onChange={(e) => {
                        setTokenDraft(e.target.value);
                        if (inlineHint) setInlineHint(null);
                      }}
                      placeholder={gt`粘贴 Access Token (ya29....)`}
                      className="min-w-48 flex-1"
                    />
                    <Button
                      type="button"
                      size="xs"
                      disabled={props.isBusy}
                      onClick={handleTokenConnectClick}
                    >
                      <T>验证并连接</T>
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      {inlineHint ? (
        <div
          data-testid="wizard-inline-hint"
          className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-2.5 py-1.5 text-2xs text-foreground"
        >
          <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
          <span>{inlineHint}</span>
        </div>
      ) : null}

      {props.setup.usageExamples && props.setup.usageExamples.length > 0 ? (
        <div data-testid="assistant-connector-usage-examples" className="space-y-1.5">
          <div className="text-2xs font-semibold text-foreground">
            <T>连好后这样对我说即可使用（点击直接填入输入框）：</T>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {props.setup.usageExamples.map((example) => (
              <button
                key={example}
                type="button"
                onClick={() => props.onPrefillDraft(example)}
                className="cursor-pointer rounded-md border border-border/80 bg-card px-2 py-1 text-left text-2xs text-foreground transition hover:border-pivot-accent/60 hover:bg-muted/60"
              >
                {example}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <Button
          type="button"
          size="xs"
          variant="ghost"
          data-testid="assistant-connector-setup-cta"
          onClick={props.onOpenConnectorsTab}
        >
          <T>在连接器中心查看所有设置</T>
          <ArrowRightIcon className="size-3" />
        </Button>
      </div>
    </div>
  );
}
