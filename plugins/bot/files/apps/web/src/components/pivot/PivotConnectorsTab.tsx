import type {
  PivotComposioAppSlug,
  PivotConnectorCatalogItem,
  PivotGoogleConnectorState,
  PivotGoogleEnabledServices,
  PivotGoogleSaveConfigInput,
  PivotGoogleTestResult,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  AlertCircleIcon,
  BotIcon,
  CalendarIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  CopyIcon,
  ExternalLinkIcon,
  FileTextIcon,
  KeyRoundIcon,
  MailIcon,
  RefreshCwIcon,
  SearchIcon,
  Settings2Icon,
  ShieldCheckIcon,
  UnplugIcon,
  ZapIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";

export type PivotCuratedConnectorAppId = "google" | "notion" | "stripe" | "github";
type CategoryKey = "all" | "mail_calendar" | "docs" | "sales" | "coding";

interface PivotConnectorsTabProps {
  readonly connectors: readonly PivotConnectorCatalogItem[];
  readonly isBusy: boolean;
  readonly testResult: PivotGoogleTestResult | null;
  readonly onSaveGoogleConfig: (input: PivotGoogleSaveConfigInput) => void;
  readonly onStartGoogleOAuth: (pendingConfig?: PivotGoogleSaveConfigInput) => void;
  readonly onConnectGoogleToken: (
    accessToken: string,
    enabledServices: PivotGoogleEnabledServices,
  ) => void;
  readonly onTestGoogle: () => void;
  readonly onDisconnectGoogle: () => void;
  readonly onSaveComposioKey: (apiKey: string) => void;
  readonly onStartComposioConnect: (app: PivotComposioAppSlug) => void;
  readonly onSyncComposio: () => void;
  readonly onDisconnectComposio: (app?: PivotComposioAppSlug, clearApiKey?: boolean) => void;
  readonly onGuideAppInBot: (appId: PivotCuratedConnectorAppId) => void;
  readonly onOpenChatTab: () => void;
}

const GOOGLE_LOGO_BLUE = "#4285F4";
const GOOGLE_LOGO_GREEN = "#34A853";
const GOOGLE_LOGO_YELLOW = "#FBBC05";
const GOOGLE_LOGO_RED = "#EA4335";

function GoogleBrandIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-6" aria-hidden="true">
      <path
        fill={GOOGLE_LOGO_BLUE}
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill={GOOGLE_LOGO_GREEN}
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill={GOOGLE_LOGO_YELLOW}
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill={GOOGLE_LOGO_RED}
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

function NotionBrandIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-6 text-black" aria-hidden="true">
      <path
        fill="currentColor"
        d="M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.968c-.42-.326-.98-.7-2.055-.607L3.01 2.295c-.466.046-.56.28-.374.466zm.793 3.08v13.904c0 .747.373 1.027 1.214.98l14.523-.84c.84-.046.933-.56.933-1.167V6.354c0-.606-.233-.933-.746-.886l-15.177.887c-.56.047-.747.327-.747.933zm14.337.745c.093.42 0 .84-.42.888l-.7.14v10.264c-.608.327-1.168.514-1.635.514-.748 0-.935-.234-1.495-.933l-4.577-7.186v6.952l1.448.327s0 .84-1.168.84l-3.22.186c-.094-.186 0-.653.327-.746l.84-.233V9.854L7.822 9.76c-.094-.42.14-1.026.793-1.073l3.453-.233 4.763 7.279v-6.44l-1.215-.14c-.093-.514.28-.886.747-.933z"
      />
    </svg>
  );
}

function StripeBrandIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-6 text-white" aria-hidden="true">
      <path
        fill="currentColor"
        d="M13.976 9.15c-2.172-.806-3.356-1.426-3.356-2.409 0-.831.683-1.305 1.901-1.305 2.227 0 4.515.858 6.09 1.631l.89-5.494C18.252.975 15.697 0 12.165 0 9.667 0 7.589.654 6.104 1.872 4.56 3.147 3.757 4.992 3.757 7.218c0 4.039 2.467 5.76 6.476 7.219 2.585.92 3.445 1.574 3.445 2.583 0 .98-.84 1.545-2.354 1.545-1.875 0-4.965-.921-6.99-2.109l-.9 5.555C5.175 22.99 8.385 24 11.714 24c2.641 0 4.843-.624 6.328-1.813 1.664-1.305 2.525-3.236 2.525-5.732 0-4.128-2.524-5.851-6.591-7.305z"
      />
    </svg>
  );
}

function GitHubBrandIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-6 text-black" aria-hidden="true">
      <path
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 1.5C6.2 1.5 1.5 6.2 1.5 12c0 4.64 3.01 8.58 7.18 9.97.53.1.72-.23.72-.51v-1.8c-2.92.63-3.54-1.41-3.54-1.41-.48-1.22-1.17-1.54-1.17-1.54-.95-.65.07-.64.07-.64 1.06.07 1.61 1.09 1.61 1.09.94 1.61 2.47 1.14 3.07.87.1-.68.37-1.14.67-1.41-2.33-.27-4.78-1.17-4.78-5.19 0-1.15.41-2.09 1.08-2.82-.11-.27-.47-1.34.1-2.79 0 0 .88-.28 2.89 1.08A10.1 10.1 0 0 1 12 6.58c.89 0 1.79.12 2.63.36 2.01-1.36 2.89-1.08 2.89-1.08.57 1.45.21 2.52.1 2.79.67.73 1.08 1.67 1.08 2.82 0 4.03-2.46 4.92-4.8 5.18.38.33.72.97.72 1.96v2.9c0 .28.19.62.73.51A10.51 10.51 0 0 0 22.5 12c0-5.8-4.7-10.5-10.5-10.5Z"
      />
    </svg>
  );
}

interface CuratedAppMeta {
  readonly id: PivotCuratedConnectorAppId;
  readonly name: string;
  readonly description: string;
  readonly category: Exclude<CategoryKey, "all">;
  readonly iconBgClass: string;
  readonly icon: ReactNode;
}

export function PivotConnectorsTab(props: PivotConnectorsTabProps) {
  const gt = useGT();
  const googleItem = props.connectors.find((item) => item.id === "google");
  const composioItem = props.connectors.find((item) => item.id === "composio");
  const notionItem = props.connectors.find((item) => item.id === "notion");
  const stripeItem = props.connectors.find((item) => item.id === "stripe");
  const githubItem = props.connectors.find((item) => item.id === "github");
  const google: PivotGoogleConnectorState | undefined = googleItem?.google;
  const composio = composioItem?.composio;

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<CategoryKey>("all");
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // Advanced credential dialog states
  const [composioKeyInput, setComposioKeyInput] = useState("");
  const [composioInlineHint, setComposioInlineHint] = useState<string | null>(null);
  const composioKeyInputRef = useRef<HTMLInputElement>(null);

  const [authTab, setAuthTab] = useState<"oauth" | "token">("oauth");
  const [clientIdInput, setClientIdInput] = useState("");
  const [clientSecretInput, setClientSecretInput] = useState("");
  const [accessTokenInput, setAccessTokenInput] = useState("");
  const [guideOverride, setGuideOverride] = useState<boolean | null>(null);
  const [inlineHint, setInlineHint] = useState<string | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);

  const clientIdInputRef = useRef<HTMLInputElement>(null);
  const accessTokenInputRef = useRef<HTMLInputElement>(null);
  const copiedTimerRef = useRef<number | null>(null);

  const [enabledDraft, setEnabledDraft] = useState<PivotGoogleEnabledServices | null>(null);
  const [approvalDraft, setApprovalDraft] = useState<boolean | null>(null);
  const serverGoogleKey = JSON.stringify({
    enabledServices: google?.enabledServices ?? null,
    requireWriteApproval: google?.requireWriteApproval ?? null,
  });
  const [prevServerGoogleKey, setPrevServerGoogleKey] = useState(serverGoogleKey);
  if (serverGoogleKey !== prevServerGoogleKey) {
    setPrevServerGoogleKey(serverGoogleKey);
    setEnabledDraft(null);
    setApprovalDraft(null);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears clipboard notice timeout if the tab unmounts early
  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const showGuide = guideOverride ?? !google?.connected;

  const enabledServices: PivotGoogleEnabledServices = enabledDraft ??
    google?.enabledServices ?? {
      gmail: true,
      calendar: true,
      drive: true,
    };
  const requireWriteApproval = approvalDraft ?? google?.requireWriteApproval ?? true;

  const redirectUri =
    google?.redirectUri ??
    `${typeof window !== "undefined" ? window.location.origin : "http://localhost:5733"}/api/pivot/connectors/google/oauth/callback`;

  const curatedApps: readonly CuratedAppMeta[] = [
    {
      id: "google",
      name: gt`Google`,
      description: gt`Gmail 邮件、Google Calendar 日程与云盘文档`,
      category: "mail_calendar",
      iconBgClass: "bg-white",
      icon: <GoogleBrandIcon />,
    },
    {
      id: "notion",
      name: gt`Notion`,
      description: gt`搜索、阅读和编辑页面与数据库工作区`,
      category: "docs",
      iconBgClass: "bg-white",
      icon: <NotionBrandIcon />,
    },
    {
      id: "stripe",
      name: gt`Stripe`,
      description: gt`查询收款流水、客户订阅与收入账单`,
      category: "sales",
      iconBgClass: "bg-[#635BFF]",
      icon: <StripeBrandIcon />,
    },
    {
      id: "github",
      name: gt`GitHub`,
      description: gt`议题和 PR 中的提及、事件与代码仓库`,
      category: "coding",
      iconBgClass: "bg-white",
      icon: <GitHubBrandIcon />,
    },
  ];

  const categories: ReadonlyArray<{ readonly key: CategoryKey; readonly label: string }> = [
    { key: "all", label: gt`全部` },
    { key: "mail_calendar", label: gt`邮件与会议` },
    { key: "docs", label: gt`文档与项目` },
    { key: "sales", label: gt`销售与支付` },
    { key: "coding", label: gt`编程` },
  ];

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const filteredApps = curatedApps.filter((app) => {
    if (selectedCategory !== "all" && app.category !== selectedCategory) return false;
    if (!trimmedQuery) return true;
    return (
      app.name.toLowerCase().includes(trimmedQuery) ||
      app.description.toLowerCase().includes(trimmedQuery) ||
      app.id.toLowerCase().includes(trimmedQuery)
    );
  });

  const isAppConnected = (appId: PivotCuratedConnectorAppId): boolean => {
    if (appId === "google") return googleItem?.status === "connected";
    if (appId === "notion") return notionItem?.status === "connected";
    if (appId === "stripe") return stripeItem?.status === "connected";
    return githubItem?.status === "connected";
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

  const handleToggleService = (key: keyof PivotGoogleEnabledServices) => {
    const next = {
      ...enabledServices,
      [key]: !enabledServices[key],
    };
    setEnabledDraft(next);
    props.onSaveGoogleConfig({ enabledServices: next });
  };

  const handleToggleApproval = () => {
    const next = !requireWriteApproval;
    setApprovalDraft(next);
    props.onSaveGoogleConfig({ requireWriteApproval: next });
  };

  const handleSaveOAuthConfig = () => {
    if (!clientIdInput.trim() && !clientSecretInput.trim()) {
      setInlineHint(gt`请先输入从 Google Cloud Console 复制的 Client ID。`);
      clientIdInputRef.current?.focus();
      return;
    }
    setInlineHint(null);
    props.onSaveGoogleConfig({
      ...(clientIdInput.trim() ? { clientId: clientIdInput.trim() } : {}),
      ...(clientSecretInput.trim() ? { clientSecret: clientSecretInput.trim() } : {}),
      enabledServices,
      requireWriteApproval,
    });
    setClientIdInput("");
    setClientSecretInput("");
  };

  const handleStartOAuthClick = () => {
    if (!google?.hasClientId && !clientIdInput.trim()) {
      setInlineHint(
        gt`请先完成下方第 2 步并粘贴 Google OAuth Client ID（或切换为右侧 30 秒临时 Access Token）。`,
      );
      setGuideOverride(true);
      clientIdInputRef.current?.focus();
      return;
    }
    setInlineHint(null);
    const hasPendingCreds = Boolean(clientIdInput.trim() || clientSecretInput.trim());
    props.onStartGoogleOAuth(
      hasPendingCreds
        ? {
            ...(clientIdInput.trim() ? { clientId: clientIdInput.trim() } : {}),
            ...(clientSecretInput.trim() ? { clientSecret: clientSecretInput.trim() } : {}),
            enabledServices,
            requireWriteApproval,
          }
        : undefined,
    );
    if (hasPendingCreds) {
      setClientIdInput("");
      setClientSecretInput("");
    }
  };

  const handleConnectToken = () => {
    if (!accessTokenInput.trim()) {
      setInlineHint(gt`请先粘贴从 OAuth Playground 获取的 ya29... Access Token。`);
      accessTokenInputRef.current?.focus();
      return;
    }
    setInlineHint(null);
    props.onConnectGoogleToken(accessTokenInput.trim(), enabledServices);
    setAccessTokenInput("");
  };

  const handleSaveComposioKeyClick = () => {
    const trimmed = composioKeyInput.trim();
    if (!trimmed) {
      setComposioInlineHint(gt`请先从 app.composio.dev/settings 复制并粘贴你的 Composio API Key。`);
      composioKeyInputRef.current?.focus();
      return;
    }
    setComposioInlineHint(null);
    setComposioKeyInput("");
    props.onSaveComposioKey(trimmed);
  };

  const handleComposioConnectClick = (app: PivotComposioAppSlug) => {
    if (!composio?.configured) {
      setComposioInlineHint(gt`请先填写并保存 Composio API Key，即可直接一键登录。`);
      composioKeyInputRef.current?.focus();
      return;
    }
    setComposioInlineHint(null);
    props.onStartComposioConnect(app);
  };

  return (
    <div className="space-y-6" data-testid="orca-connectors-directory">
      {/* ORCA-style Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-foreground">
            <T>向 Pivot 助理添加应用</T>
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            <T>选择你要接入的应用，点击「添加」将自动进入 Bots 对话并分步引导你完成连接与使用。</T>
          </p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={props.onOpenChatTab}>
          <BotIcon className="size-3.5" />
          <T>回到 Bots 对话</T>
        </Button>
      </div>

      {/* ORCA-style Search Bar + Manage Credentials Button */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex h-10 min-w-64 flex-1 items-center gap-2.5 rounded-xl border border-input bg-card px-3.5 focus-within:border-pivot-accent">
          <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
          <input
            type="search"
            data-testid="connectors-search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={gt`搜索应用`}
            className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
          />
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="connectors-manage-credentials"
          onClick={() => setAdvancedOpen(true)}
        >
          <Settings2Icon className="size-3.5" />
          <T>管理凭据与高级设置</T>
        </Button>
      </div>

      {/* Category Filter Pills */}
      <div className="flex flex-wrap items-center gap-2">
        {categories.map((cat) => {
          const active = selectedCategory === cat.key;
          return (
            <button
              key={cat.key}
              type="button"
              data-testid={`connector-category-${cat.key}`}
              onClick={() => setSelectedCategory(cat.key)}
              className={cn(
                "cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-medium transition",
                active
                  ? "bg-foreground text-background"
                  : "border border-border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {cat.label}
            </button>
          );
        })}
      </div>

      {/* Count Line */}
      <div className="text-xs font-medium text-muted-foreground">
        <T>
          应用 <Var>{filteredApps.length}</Var>
        </T>
      </div>

      {/* ORCA 2-Column App Grid */}
      {filteredApps.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-card/50 p-8 text-center text-xs text-muted-foreground">
          <T>没有匹配的应用，试试清空搜索词或切换为「全部」。</T>
        </div>
      ) : (
        <div className="grid gap-3.5 md:grid-cols-2">
          {filteredApps.map((app) => {
            const connected = isAppConnected(app.id);
            return (
              <div
                key={app.id}
                data-testid={`connector-app-row-${app.id}`}
                onClick={() => props.onGuideAppInBot(app.id)}
                className="group flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-border/80 bg-card/65 px-4 py-3.5 transition hover:border-pivot-accent/60 hover:bg-card"
              >
                <div className="flex min-w-0 items-center gap-3.5">
                  <div
                    className={cn(
                      "flex size-10 shrink-0 items-center justify-center rounded-xl shadow-xs",
                      app.iconBgClass,
                    )}
                  >
                    {app.icon}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold text-foreground">
                        {app.name}
                      </span>
                      {connected ? (
                        <Badge variant="success">
                          <CheckCircle2Icon className="size-3" />
                          <T>已连接</T>
                        </Badge>
                      ) : null}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">{app.description}</p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {connected ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={(e) => {
                        e.stopPropagation();
                        setAdvancedOpen(true);
                      }}
                    >
                      <T>管理</T>
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    data-testid={`connector-add-${app.id}`}
                    disabled={props.isBusy}
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onGuideAppInBot(app.id);
                    }}
                  >
                    {connected ? <T>使用指引</T> : <T>添加</T>}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Advanced Credentials & Direct Management Dialog */}
      <Dialog open={advancedOpen} onOpenChange={setAdvancedOpen}>
        <DialogPopup className="max-w-4xl">
          <DialogHeader>
            <DialogTitle>
              <T>凭据与高级连接器设置</T>
            </DialogTitle>
          </DialogHeader>
          <DialogPanel className="max-h-[78vh] overflow-y-auto">
            <div className="space-y-5">
              {/* Composio Key Management */}
              <div
                data-testid="connector-card-composio"
                className="rounded-2xl border border-border bg-card p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
                  <div className="flex items-center gap-2">
                    <ZapIcon className="size-4 text-pivot-accent" />
                    <span className="text-sm font-semibold text-foreground">
                      <T>Composio 一键连接通道（免建 GCP 项目）</T>
                    </span>
                    {composio?.configured ? (
                      <Badge variant="success">
                        <CheckCircle2Icon className="size-3" />
                        <T>Key 已配置</T>
                      </Badge>
                    ) : (
                      <Badge variant="outline">
                        <T>未配置 Key</T>
                      </Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {composio?.configured ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={props.isBusy}
                        onClick={props.onSyncComposio}
                      >
                        <RefreshCwIcon className="size-3" />
                        <T>刷新状态</T>
                      </Button>
                    ) : null}
                    <a
                      href="https://app.composio.dev/settings"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-pivot-accent hover:underline"
                    >
                      <T>获取免费 Key</T>
                      <ExternalLinkIcon className="size-3" />
                    </a>
                  </div>
                </div>

                <div className="mt-3 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      ref={composioKeyInputRef}
                      data-testid="composio-api-key-input"
                      type="password"
                      value={composioKeyInput}
                      onChange={(e) => {
                        setComposioKeyInput(e.target.value);
                        if (composioInlineHint) setComposioInlineHint(null);
                      }}
                      placeholder={
                        composio?.apiKeyMasked
                          ? gt`已保存：${{ id: composio.apiKeyMasked }}（输入新 Key 可替换）`
                          : gt`粘贴 Composio API Key (ak_...)`
                      }
                      className="min-w-60 flex-1"
                    />
                    <Button
                      type="button"
                      size="sm"
                      data-testid="composio-save-key-button"
                      disabled={props.isBusy}
                      onClick={handleSaveComposioKeyClick}
                    >
                      <KeyRoundIcon className="size-3.5" />
                      <T>保存并验证 Key</T>
                    </Button>
                  </div>

                  {composioInlineHint ? (
                    <div className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground">
                      <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
                      <span>{composioInlineHint}</span>
                    </div>
                  ) : null}

                  {composio?.lastError ? (
                    <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                      {composio.lastError}
                    </div>
                  ) : null}

                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {(composio?.apps ?? []).map((item) => {
                      const connected = item.status === "connected";
                      return (
                        <div
                          key={item.app}
                          className="flex items-center justify-between gap-2 rounded-xl border border-border/80 bg-background/60 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium text-foreground">{item.label}</div>
                            <div className="truncate text-2xs text-muted-foreground">
                              {connected
                                ? (item.accountLabel ?? gt`已授权连接`)
                                : gt`点击右侧一键授权`}
                            </div>
                          </div>
                          {connected ? (
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              disabled={props.isBusy}
                              onClick={() => props.onDisconnectComposio(item.app)}
                            >
                              <T>断开</T>
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              disabled={props.isBusy}
                              onClick={() => handleComposioConnectClick(item.app)}
                            >
                              <T>连接</T>
                            </Button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Direct Google OAuth Management */}
              <div
                data-testid="connector-card-google"
                className="rounded-2xl border border-border bg-card p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/70 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="flex size-8 items-center justify-center rounded-lg bg-white">
                      <GoogleBrandIcon />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          <T>Google Workspace（自建 OAuth / Token）</T>
                        </span>
                        {google?.connected ? (
                          <Badge variant="success">
                            <CheckCircle2Icon className="size-3" />
                            <T>已连接</T>
                          </Badge>
                        ) : (
                          <Badge variant="outline">
                            <T>未连接</T>
                          </Badge>
                        )}
                      </div>
                      {google?.connected ? (
                        <div className="text-2xs text-muted-foreground">
                          {google.accountName ? `${google.accountName} · ` : ""}
                          {google.accountEmail ?? gt`Google 用户`}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {google?.connected ? (
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={props.isBusy}
                        onClick={props.onTestGoogle}
                      >
                        <RefreshCwIcon className="size-3" />
                        <T>测试拉取</T>
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        disabled={props.isBusy}
                        onClick={props.onDisconnectGoogle}
                      >
                        <UnplugIcon className="size-3" />
                        <T>断开连接</T>
                      </Button>
                    </div>
                  ) : null}
                </div>

                {/* Service Toggles */}
                <div className="mt-3 grid gap-2 sm:grid-cols-4">
                  {(
                    [
                      { key: "gmail", label: gt`Gmail 邮件`, icon: MailIcon },
                      { key: "calendar", label: gt`Google Calendar`, icon: CalendarIcon },
                      { key: "drive", label: gt`Google Drive`, icon: FileTextIcon },
                    ] as const
                  ).map((item) => {
                    const Icon = item.icon;
                    const on = enabledServices[item.key];
                    return (
                      <button
                        key={item.key}
                        type="button"
                        disabled={props.isBusy}
                        onClick={() => handleToggleService(item.key)}
                        className={cn(
                          "flex cursor-pointer items-center justify-between rounded-xl border px-3 py-2 text-xs font-medium transition",
                          on
                            ? "border-pivot-accent/50 bg-pivot-accent/10 text-foreground"
                            : "border-border bg-background/60 text-muted-foreground",
                        )}
                      >
                        <span className="flex items-center gap-1.5">
                          <Icon className="size-3.5" />
                          {item.label}
                        </span>
                        <span>{on ? <T>开启</T> : <T>关闭</T>}</span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    disabled={props.isBusy}
                    onClick={handleToggleApproval}
                    className={cn(
                      "flex cursor-pointer items-center justify-between rounded-xl border px-3 py-2 text-xs font-medium transition",
                      requireWriteApproval
                        ? "border-border bg-background/80 text-foreground"
                        : "border-warning/50 bg-warning/10 text-warning",
                    )}
                  >
                    <span className="flex items-center gap-1.5">
                      <ShieldCheckIcon className="size-3.5" />
                      <T>写入确认</T>
                    </span>
                    <span>{requireWriteApproval ? <T>已开启</T> : <T>自动</T>}</span>
                  </button>
                </div>

                {/* OAuth / Token Inputs */}
                <div className="mt-3 space-y-3 rounded-xl border border-border/80 bg-background/50 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex rounded-lg border border-border bg-card p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setAuthTab("oauth")}
                        className={cn(
                          "cursor-pointer rounded-md px-2.5 py-1 font-medium transition",
                          authTab === "oauth"
                            ? "bg-pivot-accent/15 text-pivot-accent"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <T>OAuth 2.0 授权</T>
                      </button>
                      <button
                        type="button"
                        onClick={() => setAuthTab("token")}
                        className={cn(
                          "cursor-pointer rounded-md px-2.5 py-1 font-medium transition",
                          authTab === "token"
                            ? "bg-pivot-accent/15 text-pivot-accent"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <T>Access Token 快速接入</T>
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setGuideOverride(!showGuide)}
                      className="inline-flex cursor-pointer items-center gap-1 text-2xs font-medium text-muted-foreground hover:text-foreground"
                    >
                      <ChevronDownIcon
                        className={cn("size-3.5 transition-transform", showGuide && "rotate-180")}
                      />
                      {showGuide ? <T>收起配置说明</T> : <T>展开配置说明</T>}
                    </button>
                  </div>

                  {authTab === "oauth" ? (
                    <div className="space-y-2.5">
                      {showGuide ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 bg-card px-2.5 py-1.5 text-2xs">
                          <span className="font-medium text-muted-foreground">
                            <T>OAuth 回调地址：</T>
                          </span>
                          <div className="flex items-center gap-2">
                            <code className="text-foreground select-all">{redirectUri}</code>
                            <button
                              type="button"
                              onClick={handleCopyRedirectUri}
                              className="inline-flex cursor-pointer items-center gap-1 rounded border border-border px-1.5 py-0.5 text-foreground hover:bg-muted"
                            >
                              <CopyIcon className="size-3" />
                              {copiedUri ? <T>已复制</T> : <T>复制</T>}
                            </button>
                          </div>
                        </div>
                      ) : null}

                      <div className="grid gap-2 sm:grid-cols-2">
                        <Input
                          ref={clientIdInputRef}
                          type="text"
                          size="sm"
                          value={clientIdInput}
                          onChange={(e) => {
                            setClientIdInput(e.target.value);
                            if (inlineHint) setInlineHint(null);
                          }}
                          placeholder={
                            google?.hasClientId
                              ? gt`已保存 Client ID：${{ id: google.clientIdMasked ?? "" }}`
                              : gt`Google OAuth Client ID`
                          }
                        />
                        <Input
                          type="password"
                          size="sm"
                          value={clientSecretInput}
                          onChange={(e) => {
                            setClientSecretInput(e.target.value);
                            if (inlineHint) setInlineHint(null);
                          }}
                          placeholder={
                            google?.hasClientSecret
                              ? gt`已保存 Client Secret（留空不变）`
                              : gt`Google OAuth Client Secret`
                          }
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={props.isBusy}
                          onClick={handleSaveOAuthConfig}
                        >
                          <T>保存配置</T>
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          disabled={props.isBusy}
                          onClick={handleStartOAuthClick}
                        >
                          {google?.connected ? <T>重新授权 Google</T> : <T>授权连接 Google</T>}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        ref={accessTokenInputRef}
                        type="password"
                        size="sm"
                        value={accessTokenInput}
                        onChange={(e) => {
                          setAccessTokenInput(e.target.value);
                          if (inlineHint) setInlineHint(null);
                        }}
                        placeholder={gt`粘贴 ya29.... Access Token`}
                        className="min-w-60 flex-1"
                      />
                      <Button
                        type="button"
                        size="xs"
                        disabled={props.isBusy}
                        onClick={handleConnectToken}
                      >
                        <T>验证并连接</T>
                      </Button>
                    </div>
                  )}

                  {inlineHint ? (
                    <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-2.5 py-1.5 text-2xs text-foreground">
                      <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
                      <span>{inlineHint}</span>
                    </div>
                  ) : null}

                  {google?.lastError ? (
                    <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-2xs text-destructive">
                      {google.lastError}
                    </div>
                  ) : null}

                  {props.testResult ? (
                    <div className="rounded-lg border border-border bg-card p-2.5 text-2xs text-muted-foreground">
                      {props.testResult.ok ? (
                        <T>
                          测试成功（<Var>{props.testResult.accountEmail ?? "Google"}</Var>）：已拉取{" "}
                          <Var>{props.testResult.emails.length}</Var> 封邮件、
                          <Var>{props.testResult.events.length}</Var> 项日程、
                          <Var>{props.testResult.files.length}</Var> 个云盘文件。
                        </T>
                      ) : (
                        <span>{props.testResult.error}</span>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
