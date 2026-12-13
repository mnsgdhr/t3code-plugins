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
        gt`Paste a Composio API key. Choose Get a free API key and copy it from Settings.`,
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
      setInlineHint(gt`First paste and save a Composio API key to enable sign-in.`);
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
        gt`Paste your Google OAuth client ID or try a temporary access token below.`,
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
      setInlineHint(gt`Copy a temporary token starting with ya29 from Google OAuth Playground.`);
      tokenInputRef.current?.focus();
      return;
    }
    setInlineHint(null);
    props.onConnectGoogleToken(tokenDraft.trim(), enabledServices);
    setTokenDraft("");
  };

  const stepLabels: ReadonlyArray<{ readonly step: 1 | 2 | 3 | 4; readonly label: string }> = [
    { step: 1, label: gt`1. Services` },
    { step: 2, label: gt`2. APIs` },
    { step: 3, label: gt`3. Credentials` },
    { step: 4, label: gt`4. Sign in` },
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
            <T>Connected</T>
          </Badge>
        ) : (
          <Badge variant="outline">
            <T>Setup guide</T>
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
            <T>Connected <Var>{google?.accountEmail ? `(${google.accountEmail})` : ""}</Var>. Try a sample request below.</T>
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
            <T>Sign in with Composio (recommended)</T>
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
            <T>Set up Google OAuth in four steps</T>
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
                <T>Step 1 · Save one Composio API key for all apps</T>
              </span>
              <a
                href="https://app.composio.dev/settings"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-2xs font-medium text-pivot-accent hover:underline"
              >
                <T>Get a free Composio key</T>
                <ExternalLinkIcon className="size-3" />
              </a>
            </div>

            {composio?.configured && !replacingKey ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-success/40 bg-success/10 px-2.5 py-1.5 text-2xs">
                <span className="flex items-center gap-1.5 font-medium text-success">
                  <CheckCircle2Icon className="size-3.5" />
                  <T>Composio key ready (<Var>{composio.apiKeyMasked ?? gt`Configured`}</Var>)</T>
                </span>
                <button
                  type="button"
                  onClick={() => setReplacingKey(true)}
                  className="cursor-pointer font-medium text-muted-foreground hover:text-foreground"
                >
                  <T>Replace key</T>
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
                  placeholder={gt`Paste Composio API key (ak_...)`}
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
                  <T>Save and verify key</T>
                </Button>
              </div>
            )}
          </div>

          {/* Step 2: 1-Click App Auth Cards */}
          <div className="space-y-2 border-t border-border/70 pt-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-foreground">
                <T>Step 2 · Choose an app to open its OAuth sign-in page</T>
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
                  <T>Refresh status</T>
                </Button>
              ) : null}
            </div>

            <div className="grid gap-1.5 sm:grid-cols-2">
              {(
                composio?.apps ?? [
                  {
                    app: "gmail" as const,
                    label: gt`Gmail`,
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
                    label: gt`Google Drive`,
                    status: "disconnected" as const,
                    connectedAccountId: null,
                    accountLabel: null,
                  },
                  {
                    app: "notion" as const,
                    label: gt`Notion workspace`,
                    status: "disconnected" as const,
                    connectedAccountId: null,
                    accountLabel: null,
                  },
                  {
                    app: "stripe" as const,
                    label: gt`Stripe payments and subscriptions`,
                    status: "disconnected" as const,
                    connectedAccountId: null,
                    accountLabel: null,
                  },
                  {
                    app: "github" as const,
                    label: gt`GitHub repositories and PRs`,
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
                            <T>Required now</T>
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
                        <T>Connected</T>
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
                        {item.status === "pending" ? <T>Continue authorization</T> : <T>Connect app</T>}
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
                <T>Choose the Google services the assistant may access.</T>
              </p>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { key: "gmail", label: gt`Gmail` },
                    { key: "calendar", label: gt`Google Calendar` },
                    { key: "drive", label: gt`Google Drive` },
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
                <T>Continue</T>
                <ArrowRightIcon className="size-3" />
              </Button>
            </div>
          ) : null}

          {oauthStep === 2 ? (
            <div className="space-y-2.5 text-2xs">
              <p className="text-muted-foreground">
                <T>Follow each link to enable the corresponding API in your Google Cloud project.</T>
              </p>
              <div className="flex flex-wrap gap-3">
                <a
                  href="https://console.cloud.google.com/apis/library/gmail.googleapis.com"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-pivot-accent hover:underline"
                >
                  <T>Enable Gmail API</T>
                  <ExternalLinkIcon className="size-3" />
                </a>
                <a
                  href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-pivot-accent hover:underline"
                >
                  <T>Enable Calendar API</T>
                  <ExternalLinkIcon className="size-3" />
                </a>
                <a
                  href="https://console.cloud.google.com/apis/library/drive.googleapis.com"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-pivot-accent hover:underline"
                >
                  <T>Enable Drive API</T>
                  <ExternalLinkIcon className="size-3" />
                </a>
              </div>
              <Button
                type="button"
                size="xs"
                data-testid="wizard-google-next"
                onClick={() => setOauthStep(3)}
              >
                <T>APIs enabled, continue</T>
                <ArrowRightIcon className="size-3" />
              </Button>
            </div>
          ) : null}

          {oauthStep === 3 ? (
            <div className="space-y-2.5 text-2xs">
              <p className="text-muted-foreground">
                <T>Add your Gmail address as a test user on the consent screen. Create a web application OAuth client and add the callback below as a redirect URI.</T>
              </p>
              <div className="flex flex-wrap gap-3">
                <a
                  href="https://console.cloud.google.com/apis/credentials/consent"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-pivot-accent hover:underline"
                >
                  <T>Open consent screen</T>
                  <ExternalLinkIcon className="size-3" />
                </a>
                <a
                  href="https://console.cloud.google.com/apis/credentials"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-pivot-accent hover:underline"
                >
                  <T>Create OAuth client ID</T>
                  <ExternalLinkIcon className="size-3" />
                </a>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 py-1.5">
                <code className="truncate font-mono text-foreground">{redirectUri}</code>
                <Button type="button" size="xs" variant="outline" onClick={handleCopyRedirectUri}>
                  <CopyIcon className="size-3" />
                  {copiedUri ? <T>Copied</T> : <T>Copy callback URL</T>}
                </Button>
              </div>
              <Button
                type="button"
                size="xs"
                data-testid="wizard-google-next"
                onClick={() => setOauthStep(4)}
              >
                <T>Continue to authorization</T>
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
                      ? gt`Saved · ${{ id: google.clientIdMasked }}`
                      : gt`Paste client ID (xxxxx.apps.googleusercontent.com)`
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
                      ? gt`Client secret saved`
                      : gt`Paste client secret (GOCSPX-...)`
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
                  <T>Save and sign in to Google</T>
                </Button>
                <button
                  type="button"
                  onClick={() => setTokenModeOpen((v) => !v)}
                  className="cursor-pointer font-medium text-pivot-accent hover:underline"
                >
                  <T>Try a temporary token without creating credentials</T>
                </button>
              </div>

              {tokenModeOpen ? (
                <div className="space-y-2 rounded-md border border-border/80 bg-background/70 p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
                    <span>
                      <T>Select Gmail, Calendar or Drive in OAuth Playground and request a ya29 token.</T>
                    </span>
                    <a
                      href="https://developers.google.com/oauthplayground/"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-pivot-accent hover:underline"
                    >
                      <T>Open Playground</T>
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
                      placeholder={gt`Paste access token (ya29...)`}
                      className="min-w-48 flex-1"
                    />
                    <Button
                      type="button"
                      size="xs"
                      disabled={props.isBusy}
                      onClick={handleTokenConnectClick}
                    >
                      <T>Verify and connect</T>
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
            <T>Once connected, select an example to fill the composer.</T>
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
          <T>View connector settings</T>
          <ArrowRightIcon className="size-3" />
        </Button>
      </div>
    </div>
  );
}
