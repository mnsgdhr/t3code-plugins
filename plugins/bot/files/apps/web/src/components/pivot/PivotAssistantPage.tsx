import { useAtomValue } from "@effect/atom-react";
import { mapAtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type {
  PivotComposioAppSlug,
  PivotGoogleEnabledServices,
  PivotGoogleSaveConfigInput,
  PivotGoogleTestResult,
} from "@t3tools/contracts";
import { EnvironmentId } from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon, BotIcon, PlugZapIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { PivotAssistantChatTab } from "./PivotAssistantChatTab";
import { type AssistantSendPayload } from "./PivotAssistantComposer";
import { type PivotCuratedConnectorAppId, PivotConnectorsTab } from "./PivotConnectorsTab";
import { usePivotAction } from "./usePivotAction";

export function PivotAssistantPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const search = useSearch({ from: "/_chat/assistant" });
  const primaryEnvironmentId = usePrimaryEnvironmentId();

  const activeTab: "chat" | "connectors" = search.tab === "connectors" ? "connectors" : "chat";
  const setActiveTab = (tab: "chat" | "connectors") => {
    void navigate({ to: "/assistant", search: { tab } });
  };

  const { isBusy, errorMessage, setErrorMessage, mountedRef, runAction } = usePivotAction();
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<PivotGoogleTestResult | null>(null);

  const canSendAssistant = useAtomValue(
    serverEnvironment.pivotAssistantSend.permissionAtom(primaryEnvironmentId),
  );
  const canConfigureConnectors = useAtomValue(
    serverEnvironment.pivotGoogleSaveConfig.permissionAtom(primaryEnvironmentId),
  );
  const activeEnvRef = useRef(primaryEnvironmentId);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks active environment for async assistant callbacks
  useEffect(() => {
    activeEnvRef.current = primaryEnvironmentId;
  }, [primaryEnvironmentId]);

  const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:5733";

  const snapshotQuery = useEnvironmentQuery(
    primaryEnvironmentId
      ? serverEnvironment.pivotAssistantSnapshot({
          environmentId: primaryEnvironmentId,
          input: { origin },
        })
      : null,
  );

  const connectorsQuery = useEnvironmentQuery(
    primaryEnvironmentId
      ? serverEnvironment.pivotConnectorsList({
          environmentId: primaryEnvironmentId,
          input: { origin },
        })
      : null,
  );

  const sendMessageCmd = useAtomCommand(serverEnvironment.pivotAssistantSend, {
    label: "pivot assistant send",
  });
  const resolveActionCmd = useAtomCommand(serverEnvironment.pivotAssistantResolveAction, {
    label: "pivot assistant resolve action",
  });
  const clearMessagesCmd = useAtomCommand(serverEnvironment.pivotAssistantClear, {
    label: "pivot assistant clear",
  });
  const saveGoogleConfigCmd = useAtomCommand(serverEnvironment.pivotGoogleSaveConfig, {
    label: "pivot google save config",
  });
  const startGoogleOAuthCmd = useAtomCommand(serverEnvironment.pivotGoogleStartOAuth, {
    label: "pivot google start oauth",
  });
  const connectGoogleTokenCmd = useAtomCommand(serverEnvironment.pivotGoogleConnectToken, {
    label: "pivot google connect token",
  });
  const testGoogleCmd = useAtomCommand(serverEnvironment.pivotGoogleTest, {
    label: "pivot google test",
  });
  const disconnectGoogleCmd = useAtomCommand(serverEnvironment.pivotGoogleDisconnect, {
    label: "pivot google disconnect",
  });
  const saveComposioKeyCmd = useAtomCommand(serverEnvironment.pivotComposioSaveKey, {
    label: "pivot composio save key",
  });
  const startComposioConnectCmd = useAtomCommand(serverEnvironment.pivotComposioStartConnect, {
    label: "pivot composio start connect",
  });
  const syncComposioCmd = useAtomCommand(serverEnvironment.pivotComposioSync, {
    label: "pivot composio sync",
  });
  const disconnectComposioCmd = useAtomCommand(serverEnvironment.pivotComposioDisconnect, {
    label: "pivot composio disconnect",
  });

  const refreshAll = () => {
    snapshotQuery.refresh();
    connectorsQuery.refresh();
  };

  const handleOAuthPostMessage = useEffectEvent((event: MessageEvent) => {
    if (typeof window === "undefined" || event.origin !== window.location.origin) return;
    const payload = event.data as
      | {
          readonly type?: string;
          readonly connectorId?: string;
          readonly app?: string | null;
          readonly ok?: boolean;
          readonly email?: string | null;
          readonly error?: string | null;
        }
      | undefined;
    if (payload?.type !== "pivot:connector-oauth-complete") return;
    refreshAll();
    if (payload.ok) {
      setErrorMessage(null);
      setNoticeMessage(
        payload.connectorId === "composio"
          ? gt`已完成 Composio 应用授权并同步连接状态（${{ app: payload.app ?? "App" }}）。`
          : gt`已成功连接 Google 账号：${{ email: payload.email ?? "Google" }}`,
      );
    } else if (payload.error) {
      setErrorMessage(payload.error);
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to same-origin window postMessage from Google/Composio OAuth popup until unmount
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onMessage = (event: MessageEvent) => handleOAuthPostMessage(event);
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const snapshot = snapshotQuery.data ?? null;
  const connectors = connectorsQuery.data?.connectors ?? snapshot?.connectors ?? [];
  const googleConnector = connectors.find((c) => c.id === "google")?.google;

  const handleBackToChat = () => {
    void navigate({ to: "/" });
  };

  const handleOpenThread = (environmentId: string, threadId: string) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: EnvironmentId.make(environmentId), threadId },
    });
  };

  const handleGuideAppInBot = (appId: PivotCuratedConnectorAppId) => {
    setActiveTab("chat");
    const promptByApp: Record<PivotCuratedConnectorAppId, string> = {
      google: gt`帮我添加并配置 Google Workspace（Gmail / Calendar / Drive）连接器，给我分步操作指引`,
      notion: gt`帮我添加并配置 Notion 应用连接器，给我分步操作指引`,
      stripe: gt`帮我添加并配置 Stripe 应用连接器，给我分步操作指引`,
      github: gt`帮我添加并配置 GitHub 应用连接器，给我分步操作指引`,
    };
    handleSendMessage(promptByApp[appId]);
  };

  const handleSendMessage = (payload: string | AssistantSendPayload) => {
    if (!primaryEnvironmentId || !canSendAssistant || isBusy) return;
    const targetEnvId = primaryEnvironmentId;
    const normalized: AssistantSendPayload =
      typeof payload === "string" ? { text: payload } : payload;
    void runAction(
      "assistant-send",
      () =>
        sendMessageCmd({
          environmentId: targetEnvId,
          input: {
            text: normalized.text,
            ...(normalized.attachments && normalized.attachments.length > 0
              ? { attachments: normalized.attachments }
              : {}),
            ...(normalized.modelSelection ? { modelSelection: normalized.modelSelection } : {}),
            ...(normalized.runtimeMode ? { runtimeMode: normalized.runtimeMode } : {}),
            origin,
          },
        }),
      gt`发送助理指令失败，请稍后重试。`,
    ).then((value) => {
      if (value && mountedRef.current && activeEnvRef.current === targetEnvId) {
        refreshAll();
      }
    });
  };

  const handleResolveAction = (
    messageId: string,
    actionId: string,
    decision: "approve" | "reject",
  ) => {
    if (!primaryEnvironmentId || !canSendAssistant || isBusy) return;
    const targetEnvId = primaryEnvironmentId;
    void runAction(
      "assistant-resolve",
      () =>
        resolveActionCmd({
          environmentId: targetEnvId,
          input: { messageId, actionId, decision, origin },
        }),
      gt`执行确认操作失败。`,
    ).then((value) => {
      if (value && mountedRef.current && activeEnvRef.current === targetEnvId) {
        refreshAll();
      }
    });
  };

  const handleClearMessages = () => {
    if (!primaryEnvironmentId || !canSendAssistant || isBusy) return;
    const targetEnvId = primaryEnvironmentId;
    void runAction(
      "assistant-clear",
      () =>
        clearMessagesCmd({
          environmentId: targetEnvId,
          input: { origin },
        }),
      gt`清空对话记录失败。`,
    ).then((value) => {
      if (value && mountedRef.current && activeEnvRef.current === targetEnvId) {
        refreshAll();
      }
    });
  };

  const handleSaveGoogleConfig = (input: PivotGoogleSaveConfigInput) => {
    if (!primaryEnvironmentId || !canConfigureConnectors || isBusy) return;
    const targetEnvId = primaryEnvironmentId;
    setNoticeMessage(null);
    void runAction(
      "google-save-config",
      () =>
        saveGoogleConfigCmd({
          environmentId: targetEnvId,
          input: { ...input, origin },
        }),
      gt`保存 Google 连接器配置失败。`,
    ).then((value) => {
      if (value && mountedRef.current && activeEnvRef.current === targetEnvId) {
        setNoticeMessage(gt`已保存 Google 连接器配置。`);
        refreshAll();
      }
    });
  };

  const handleStartGoogleOAuth = (pendingConfig?: PivotGoogleSaveConfigInput) => {
    if (!primaryEnvironmentId || !canConfigureConnectors || isBusy) return;
    const targetEnvId = primaryEnvironmentId;
    setNoticeMessage(null);
    void runAction(
      "google-start-oauth",
      async () => {
        if (
          pendingConfig &&
          (pendingConfig.clientId !== undefined || pendingConfig.clientSecret !== undefined)
        ) {
          const saveRes = await saveGoogleConfigCmd({
            environmentId: targetEnvId,
            input: { ...pendingConfig, origin },
          });
          if (saveRes._tag !== "Success") {
            return mapAtomCommandResult(saveRes, () => {
              throw new Error("Expected failure result");
            });
          }
        }
        return startGoogleOAuthCmd({
          environmentId: targetEnvId,
          input: { origin },
        });
      },
      gt`发起 Google OAuth 授权失败，请检查是否已填写有效的 Client ID。`,
    ).then((value) => {
      if (!value || !mountedRef.current || activeEnvRef.current !== targetEnvId) return;
      if (typeof window !== "undefined") {
        const popup = window.open(value.authUrl, "pivot-google-oauth", "width=540,height=720");
        if (!popup) {
          setErrorMessage(gt`浏览器拦截了 Google 授权弹窗，请允许当前站点弹出窗口后重试。`);
          refreshAll();
          return;
        }
      }
      setNoticeMessage(gt`已在弹窗中打开 Google 授权页，完成授权后将自动回传连接状态。`);
      refreshAll();
    });
  };

  const handleConnectGoogleToken = (
    accessToken: string,
    enabledServices: PivotGoogleEnabledServices,
  ) => {
    if (!primaryEnvironmentId || !canConfigureConnectors || isBusy) return;
    const targetEnvId = primaryEnvironmentId;
    setNoticeMessage(null);
    void runAction(
      "google-connect-token",
      () =>
        connectGoogleTokenCmd({
          environmentId: targetEnvId,
          input: { accessToken, enabledServices, origin },
        }),
      gt`Access Token 校验失败，请确认令牌有效且未过期。`,
    ).then((value) => {
      if (value && mountedRef.current && activeEnvRef.current === targetEnvId) {
        setNoticeMessage(
          gt`已通过 Access Token 连接 Google 账号：${{ email: value.accountEmail ?? "Google" }}`,
        );
        refreshAll();
      }
    });
  };

  const handleTestGoogle = () => {
    if (!primaryEnvironmentId || !canConfigureConnectors || isBusy) return;
    const targetEnvId = primaryEnvironmentId;
    void runAction(
      "google-test",
      () =>
        testGoogleCmd({
          environmentId: targetEnvId,
          input: {},
        }),
      gt`测试 Google 连接失败。`,
    ).then((value) => {
      if (value && mountedRef.current && activeEnvRef.current === targetEnvId) {
        setTestResult(value);
        refreshAll();
      }
    });
  };

  const handleDisconnectGoogle = () => {
    if (!primaryEnvironmentId || !canConfigureConnectors || isBusy) return;
    const targetEnvId = primaryEnvironmentId;
    setTestResult(null);
    void runAction(
      "google-disconnect",
      () =>
        disconnectGoogleCmd({
          environmentId: targetEnvId,
          input: { origin },
        }),
      gt`断开连接失败。`,
    ).then((value) => {
      if (value && mountedRef.current && activeEnvRef.current === targetEnvId) {
        setNoticeMessage(gt`已断开 Google Workspace 连接。`);
        refreshAll();
      }
    });
  };

  const handleSaveComposioKey = (apiKey: string) => {
    if (!primaryEnvironmentId || !canConfigureConnectors || isBusy) return;
    const targetEnvId = primaryEnvironmentId;
    setNoticeMessage(null);
    void runAction(
      "composio-save-key",
      () =>
        saveComposioKeyCmd({
          environmentId: targetEnvId,
          input: { apiKey, origin },
        }),
      gt`Composio API Key 校验失败，请检查 Key 是否正确。`,
    ).then((value) => {
      if (value && mountedRef.current && activeEnvRef.current === targetEnvId) {
        setNoticeMessage(gt`Composio API Key 校验通过并已保存，现在可以一键连接下方任意应用。`);
        refreshAll();
      }
    });
  };

  const handleStartComposioConnect = (app: PivotComposioAppSlug) => {
    if (!primaryEnvironmentId || !canConfigureConnectors || isBusy) return;
    const targetEnvId = primaryEnvironmentId;
    setNoticeMessage(null);
    void runAction(
      "composio-start-connect",
      () =>
        startComposioConnectCmd({
          environmentId: targetEnvId,
          input: { app, origin },
        }),
      gt`发起 Composio 应用授权失败，请确认已配置有效的 Composio API Key。`,
    ).then((value) => {
      if (!value || !mountedRef.current || activeEnvRef.current !== targetEnvId) return;
      if (typeof window !== "undefined") {
        const popup = window.open(value.authUrl, `pivot-composio-${app}`, "width=560,height=740");
        if (!popup) {
          setErrorMessage(gt`浏览器拦截了 ${{ app }} 授权弹窗，请允许当前站点弹出窗口后重试。`);
          refreshAll();
          return;
        }
      }
      setNoticeMessage(
        gt`已在弹窗中打开 ${{ app }} 的 Composio 授权登录页，完成后将自动同步状态。`,
      );
      refreshAll();
    });
  };

  const handleSyncComposio = () => {
    if (!primaryEnvironmentId || !canConfigureConnectors || isBusy) return;
    const targetEnvId = primaryEnvironmentId;
    void runAction(
      "composio-sync",
      () =>
        syncComposioCmd({
          environmentId: targetEnvId,
          input: { origin },
        }),
      gt`同步 Composio 状态失败。`,
    ).then((value) => {
      if (value && mountedRef.current && activeEnvRef.current === targetEnvId) {
        setNoticeMessage(gt`已刷新 Composio 应用连接状态。`);
        refreshAll();
      }
    });
  };

  const handleDisconnectComposio = (app?: PivotComposioAppSlug, clearApiKey?: boolean) => {
    if (!primaryEnvironmentId || !canConfigureConnectors || isBusy) return;
    const targetEnvId = primaryEnvironmentId;
    void runAction(
      "composio-disconnect",
      () =>
        disconnectComposioCmd({
          environmentId: targetEnvId,
          input: {
            ...(app ? { app } : {}),
            ...(clearApiKey !== undefined ? { clearApiKey } : {}),
            origin,
          },
        }),
      gt`断开 Composio 连接失败。`,
    ).then((value) => {
      if (value && mountedRef.current && activeEnvRef.current === targetEnvId) {
        setNoticeMessage(
          app ? gt`已断开 ${{ app }} 的 Composio 连接。` : gt`已重置 Composio 连接器配置。`,
        );
        refreshAll();
      }
    });
  };

  return (
    <SidebarInset className="flex h-full min-h-0 flex-col">
      <WorkspacePageHeader electron={isElectron}>
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={handleBackToChat}
              className="shrink-0"
            >
              <ArrowLeftIcon className="size-3.5" />
              <span className="hidden sm:inline">
                <T>返回对话</T>
              </span>
            </Button>

            <WorkspaceBreadcrumb ariaLabel={gt`个人助理与 App 连接器`}>
              <WorkspaceBreadcrumbItem current>
                <WorkspaceBreadcrumbText>
                  <span className="inline-flex items-center gap-1.5">
                    <BotIcon className="size-3.5 text-pivot-accent" />
                    <T>个人助理与 App 连接器</T>
                  </span>
                </WorkspaceBreadcrumbText>
              </WorkspaceBreadcrumbItem>
              <WorkspaceBreadcrumbSeparator>
                <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
              </WorkspaceBreadcrumbSeparator>
              <WorkspaceBreadcrumbItem>
                <WorkspaceBreadcrumbText>
                  {activeTab === "chat" ? <T>个人助理</T> : <T>App 连接器</T>}
                </WorkspaceBreadcrumbText>
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
          </div>

          <div className="inline-flex rounded-lg border border-border bg-card/80 p-0.5 text-xs">
            <button
              type="button"
              data-testid="assistant-tab-chat"
              onClick={() => setActiveTab("chat")}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1 font-medium transition",
                activeTab === "chat"
                  ? "bg-pivot-accent/15 text-pivot-accent"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <BotIcon className="size-3.5" />
              <T>个人助理</T>
            </button>
            <button
              type="button"
              data-testid="assistant-tab-connectors"
              onClick={() => setActiveTab("connectors")}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1 font-medium transition",
                activeTab === "connectors"
                  ? "bg-pivot-accent/15 text-pivot-accent"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <PlugZapIcon className="size-3.5" />
              <T>App 连接器</T>
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  googleConnector?.connected ? "bg-success" : "bg-muted-foreground/50",
                )}
              />
            </button>
          </div>
        </div>
      </WorkspacePageHeader>

      {errorMessage ? (
        <div className="mx-6 mt-3 flex items-center justify-between rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="cursor-pointer font-medium hover:underline"
          >
            <T>关闭</T>
          </button>
        </div>
      ) : null}

      {noticeMessage ? (
        <div className="mx-6 mt-3 flex items-center justify-between rounded-xl border border-success/40 bg-success/10 px-3 py-2 text-xs text-success">
          <span>{noticeMessage}</span>
          <button
            type="button"
            onClick={() => setNoticeMessage(null)}
            className="cursor-pointer font-medium hover:underline"
          >
            <T>关闭</T>
          </button>
        </div>
      ) : null}

      {activeTab === "chat" ? (
        <PivotAssistantChatTab
          environmentId={primaryEnvironmentId}
          messages={snapshot?.messages ?? []}
          devices={snapshot?.devices ?? []}
          connectors={connectors}
          defaultAgentLabel={snapshot?.defaultAgentLabel ?? null}
          capabilities={snapshot?.capabilities}
          isBusy={isBusy}
          onSendMessage={handleSendMessage}
          onResolveAction={handleResolveAction}
          onClearMessages={handleClearMessages}
          onOpenConnectorsTab={() => setActiveTab("connectors")}
          onOpenProviderSetup={() => void navigate({ to: "/settings/providers" })}
          onSaveGoogleConfig={handleSaveGoogleConfig}
          onStartGoogleOAuth={handleStartGoogleOAuth}
          onConnectGoogleToken={handleConnectGoogleToken}
          onSaveComposioKey={handleSaveComposioKey}
          onStartComposioConnect={handleStartComposioConnect}
          onSyncComposio={handleSyncComposio}
          onOpenThread={handleOpenThread}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both px-6 py-5">
          <div className="mx-auto max-w-5xl">
            <PivotConnectorsTab
              connectors={connectors}
              isBusy={isBusy}
              testResult={testResult}
              onSaveGoogleConfig={handleSaveGoogleConfig}
              onStartGoogleOAuth={handleStartGoogleOAuth}
              onConnectGoogleToken={handleConnectGoogleToken}
              onTestGoogle={handleTestGoogle}
              onDisconnectGoogle={handleDisconnectGoogle}
              onSaveComposioKey={handleSaveComposioKey}
              onStartComposioConnect={handleStartComposioConnect}
              onSyncComposio={handleSyncComposio}
              onDisconnectComposio={handleDisconnectComposio}
              onGuideAppInBot={handleGuideAppInBot}
              onOpenChatTab={() => setActiveTab("chat")}
            />
          </div>
        </div>
      )}
    </SidebarInset>
  );
}
