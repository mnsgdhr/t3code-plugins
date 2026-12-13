import {
  CommandId,
  EnvironmentId,
  MessageId,
  type ModelSelection,
  OrchestratorMcpCapabilitiesResult,
  PivotAssistantError,
  type PivotAssistantActionProposal,
  type PivotAssistantCard,
  ProjectId,
  SMART_ROUTER_DRIVER_KIND,
  ThreadId,
  isProviderAvailable,
  resolveProjectProviderInstanceEnabled,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { PivotBrowserControlService } from "./PivotBrowserControlService.ts";
import { PivotComputerUseService } from "./PivotComputerUseService.ts";
import {
  createCalendarEventViaComposio,
  createGmailDraftViaComposio,
  sendGmailViaComposio,
} from "./PivotComposioClient.ts";
import {
  createCalendarEvent,
  createGmailDraft,
  type FetchLike,
  sendGmailMessage,
} from "./PivotGoogleClient.ts";
import { type PivotConnectorStoreShape } from "./PivotConnectorStore.ts";
import { findComposioAppConnection, makeId, toAssistantError } from "./PivotAssistantPlanner.ts";

const PeerThreadLaunchResultSchema = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
});

export interface PivotAssistantExecutorDeps {
  readonly fetchImpl: FetchLike;
  readonly connectorStore: PivotConnectorStoreShape;
  readonly maybeEnv: Option.Option<ServerEnvironment.ServerEnvironment["Service"]>;
  readonly maybeProjects: Option.Option<ProjectService.ProjectService["Service"]>;
  readonly maybeLaunches: Option.Option<ThreadLaunch.ThreadLaunchService["Service"]>;
  readonly maybeProviders: Option.Option<ProviderRegistry.ProviderRegistry["Service"]>;
  readonly maybeSettings: Option.Option<ServerSettings.ServerSettingsService["Service"]>;
  readonly maybePeerMcp: Option.Option<PeerMcpClient.PeerMcpClient["Service"]>;
  readonly maybeBrowserControl: Option.Option<PivotBrowserControlService["Service"]>;
  readonly maybeComputerUse: Option.Option<PivotComputerUseService["Service"]>;
  readonly getValidGoogleAccessToken: () => Effect.Effect<
    { readonly token: string; readonly email: string | null },
    PivotAssistantError
  >;
}

export function makePivotAssistantExecutor(deps: PivotAssistantExecutorDeps) {
  const {
    fetchImpl,
    connectorStore,
    maybeEnv,
    maybeProjects,
    maybeLaunches,
    maybeProviders,
    maybeSettings,
    maybePeerMcp,
    maybeBrowserControl,
    maybeComputerUse,
    getValidGoogleAccessToken,
  } = deps;

  const executeProposalAction = Effect.fn("PivotAssistantService.executeProposalAction")(function* (
    action: PivotAssistantActionProposal,
  ) {
    const params = action.params as Record<string, unknown>;
    if (action.kind === "google_gmail_create_draft" || action.kind === "google_gmail_send") {
      const to = String(params.to ?? "").trim();
      const subject = String(params.subject ?? "").trim() || "(无主题)";
      const body = String(params.body ?? "").trim();
      if (!to) {
        return {
          ok: false,
          resultSummary: null,
          resultUrl: null,
          resultEnvironmentId: null,
          resultThreadId: null,
          dispatchedCard: null,
          error: "缺少收件人邮箱地址 (to)。请在消息中指定收件人邮箱后重试。",
        };
      }
      const tokenOutcome = yield* getValidGoogleAccessToken().pipe(Effect.result);
      const composioRecord = yield* connectorStore.getComposioRecord();
      const composioGmail = findComposioAppConnection(composioRecord, "gmail");
      if (tokenOutcome._tag === "Failure" && !composioGmail) {
        return {
          ok: false,
          resultSummary: null,
          resultUrl: null,
          resultEnvironmentId: null,
          resultThreadId: null,
          dispatchedCard: null,
          error: tokenOutcome.failure.message,
        };
      }
      const sendOutcome = yield* Effect.tryPromise({
        try: () =>
          tokenOutcome._tag === "Success"
            ? action.kind === "google_gmail_create_draft"
              ? createGmailDraft(tokenOutcome.success.token, { to, subject, body }, fetchImpl)
              : sendGmailMessage(tokenOutcome.success.token, { to, subject, body }, fetchImpl)
            : action.kind === "google_gmail_create_draft"
              ? createGmailDraftViaComposio(
                  composioGmail!.apiKey,
                  composioGmail!.connectedAccountId,
                  composioGmail!.userId,
                  { to, subject, body },
                  fetchImpl,
                )
              : sendGmailViaComposio(
                  composioGmail!.apiKey,
                  composioGmail!.connectedAccountId,
                  composioGmail!.userId,
                  { to, subject, body },
                  fetchImpl,
                ),
        catch: (cause) => toAssistantError("Gmail 写入失败", cause),
      }).pipe(Effect.result);
      if (sendOutcome._tag === "Failure") {
        return {
          ok: false,
          resultSummary: null,
          resultUrl: null,
          resultEnvironmentId: null,
          resultThreadId: null,
          dispatchedCard: null,
          error: sendOutcome.failure.message,
        };
      }
      return {
        ok: true,
        resultSummary:
          action.kind === "google_gmail_create_draft"
            ? `已创建 Gmail 草稿（收件人：${to}，主题：「${subject}」）`
            : `已发送 Gmail 邮件至 ${to}（主题：「${subject}」）`,
        resultUrl: sendOutcome.success.webUrl,
        resultEnvironmentId: null,
        resultThreadId: null,
        dispatchedCard: null,
        error: null,
      };
    }

    if (action.kind === "google_calendar_create_event") {
      const summary = String(params.summary ?? "").trim() || "Pivot 日程";
      const startIso = String(params.startIso ?? "").trim();
      const endIso = String(params.endIso ?? "").trim();
      if (!startIso || !endIso) {
        return {
          ok: false,
          resultSummary: null,
          resultUrl: null,
          resultEnvironmentId: null,
          resultThreadId: null,
          dispatchedCard: null,
          error: "日程缺少有效的开始/结束时间。",
        };
      }
      const tokenOutcome = yield* getValidGoogleAccessToken().pipe(Effect.result);
      const composioRecord = yield* connectorStore.getComposioRecord();
      const composioCal = findComposioAppConnection(composioRecord, "googlecalendar");
      if (tokenOutcome._tag === "Failure" && !composioCal) {
        return {
          ok: false,
          resultSummary: null,
          resultUrl: null,
          resultEnvironmentId: null,
          resultThreadId: null,
          dispatchedCard: null,
          error: tokenOutcome.failure.message,
        };
      }
      const createOutcome = yield* Effect.tryPromise({
        try: () =>
          tokenOutcome._tag === "Success"
            ? createCalendarEvent(
                tokenOutcome.success.token,
                {
                  summary,
                  startIso,
                  endIso,
                  ...(typeof params.description === "string"
                    ? { description: params.description }
                    : {}),
                  ...(typeof params.location === "string" ? { location: params.location } : {}),
                },
                fetchImpl,
              )
            : createCalendarEventViaComposio(
                composioCal!.apiKey,
                composioCal!.connectedAccountId,
                composioCal!.userId,
                {
                  summary,
                  startIso,
                  endIso,
                  ...(typeof params.description === "string"
                    ? { description: params.description }
                    : {}),
                  ...(typeof params.location === "string" ? { location: params.location } : {}),
                },
                fetchImpl,
              ),
        catch: (cause) => toAssistantError("创建 Google 日历事件失败", cause),
      }).pipe(Effect.result);
      if (createOutcome._tag === "Failure") {
        return {
          ok: false,
          resultSummary: null,
          resultUrl: null,
          resultEnvironmentId: null,
          resultThreadId: null,
          dispatchedCard: null,
          error: createOutcome.failure.message,
        };
      }
      return {
        ok: true,
        resultSummary: `已创建日程「${createOutcome.success.summary}」(${createOutcome.success.start})`,
        resultUrl: createOutcome.success.htmlLink,
        resultEnvironmentId: null,
        resultThreadId: null,
        dispatchedCard: null,
        error: null,
      };
    }

    if (action.kind === "browser_act") {
      if (Option.isNone(maybeBrowserControl)) {
        return {
          ok: false,
          resultSummary: null,
          resultUrl: null,
          resultEnvironmentId: null,
          resultThreadId: null,
          dispatchedCard: null,
          error: "当前运行环境未挂载受控浏览器服务（PivotBrowserControlService）。",
        };
      }
      const actKindRaw = String(params.action ?? "navigate");
      const actKind =
        actKindRaw === "click" ||
        actKindRaw === "fill" ||
        actKindRaw === "press" ||
        actKindRaw === "scroll" ||
        actKindRaw === "evaluate"
          ? actKindRaw
          : "navigate";
      const outcome = yield* maybeBrowserControl.value
        .act({
          action: actKind,
          ...(typeof params.url === "string" ? { url: params.url } : {}),
          ...(typeof params.selector === "string" ? { selector: params.selector } : {}),
          ...(typeof params.text === "string" ? { text: params.text } : {}),
          ...(typeof params.key === "string" ? { key: params.key } : {}),
          ...(typeof params.deltaY === "number" ? { deltaY: params.deltaY } : {}),
          ...(typeof params.expression === "string" ? { expression: params.expression } : {}),
        })
        .pipe(Effect.result);
      if (outcome._tag === "Failure") {
        return {
          ok: false,
          resultSummary: null,
          resultUrl: null,
          resultEnvironmentId: null,
          resultThreadId: null,
          dispatchedCard: null,
          error: outcome.failure.message,
        };
      }
      return {
        ok: true,
        resultSummary: outcome.success.summary,
        resultUrl: outcome.success.snapshot.url,
        resultEnvironmentId: null,
        resultThreadId: null,
        dispatchedCard: {
          kind: "browser_snapshot" as const,
          title: `浏览器当前画面：${outcome.success.snapshot.title || outcome.success.snapshot.url}`,
          browserSnapshot: outcome.success.snapshot,
        } satisfies PivotAssistantCard,
        error: null,
      };
    }

    if (action.kind === "computer_act") {
      if (Option.isNone(maybeComputerUse)) {
        return {
          ok: false,
          resultSummary: null,
          resultUrl: null,
          resultEnvironmentId: null,
          resultThreadId: null,
          dispatchedCard: null,
          error: "当前运行环境未挂载 macOS Computer Use 服务（PivotComputerUseService）。",
        };
      }
      const computerActRaw = String(params.action ?? "open_app");
      const computerAct =
        computerActRaw === "focus_app" ||
        computerActRaw === "click" ||
        computerActRaw === "double_click" ||
        computerActRaw === "right_click" ||
        computerActRaw === "move" ||
        computerActRaw === "scroll" ||
        computerActRaw === "type" ||
        computerActRaw === "press"
          ? computerActRaw
          : "open_app";
      const actOutcome = yield* maybeComputerUse.value
        .act({
          action: computerAct,
          ...(typeof params.app === "string" ? { app: params.app } : {}),
          ...(typeof params.x === "number" ? { x: params.x } : {}),
          ...(typeof params.y === "number" ? { y: params.y } : {}),
          ...(typeof params.text === "string" ? { text: params.text } : {}),
          ...(typeof params.key === "string" ? { key: params.key } : {}),
          ...(typeof params.deltaY === "number" ? { deltaY: params.deltaY } : {}),
        })
        .pipe(Effect.result);
      if (actOutcome._tag === "Failure") {
        return {
          ok: false,
          resultSummary: null,
          resultUrl: null,
          resultEnvironmentId: null,
          resultThreadId: null,
          dispatchedCard: null,
          error: actOutcome.failure.message,
        };
      }
      const status = yield* maybeComputerUse.value.getStatus();
      const windowsRes = yield* maybeComputerUse.value
        .listWindows(typeof params.app === "string" ? params.app : undefined)
        .pipe(Effect.result);
      return {
        ok: true,
        resultSummary: actOutcome.success.summary,
        resultUrl: null,
        resultEnvironmentId: null,
        resultThreadId: null,
        dispatchedCard: {
          kind: "computer_snapshot" as const,
          title: `macOS Computer Use 执行结果 (${typeof params.app === "string" ? params.app : computerAct})`,
          computerSnapshot: {
            screenshotUrl: null,
            activeApp: typeof params.app === "string" ? params.app : null,
            windows: windowsRes._tag === "Success" ? [...windowsRes.success] : [],
            elements: [],
            accessibilityGranted: status.accessibilityGranted,
            screenRecordingGranted: status.screenRecordingGranted,
            note: actOutcome.success.summary,
          },
        } satisfies PivotAssistantCard,
        error: null,
      };
    }

    // device_dispatch_task
    const envIdStr = String(params.environmentId ?? "").trim();
    const envLabel = String(params.environmentLabel ?? envIdStr);
    const projectIdStr = String(params.projectId ?? "").trim();
    const projectTitle = String(params.projectTitle ?? projectIdStr);
    const threadTitle = String(params.title ?? "Pivot 助理派发任务").trim();
    const promptMessage = String(params.message ?? "").trim();
    if (!envIdStr || !projectIdStr || !promptMessage) {
      return {
        ok: false,
        resultSummary: null,
        resultUrl: null,
        resultEnvironmentId: null,
        resultThreadId: null,
        dispatchedCard: null,
        error: "派发任务缺少目标设备、项目或任务内容。",
      };
    }

    const localEnvId = Option.isSome(maybeEnv)
      ? yield* maybeEnv.value.getEnvironmentId.pipe(Effect.orElseSucceed(() => null))
      : null;
    const isLocalTarget = localEnvId !== null && String(localEnvId) === envIdStr;

    if (isLocalTarget) {
      if (
        Option.isNone(maybeLaunches) ||
        Option.isNone(maybeProjects) ||
        Option.isNone(maybeProviders) ||
        Option.isNone(maybeSettings)
      ) {
        return {
          ok: false,
          resultSummary: null,
          resultUrl: null,
          resultEnvironmentId: null,
          resultThreadId: null,
          dispatchedCard: null,
          error: "本地会话启动服务不可用。",
        };
      }
      const projectOpt = yield* maybeProjects.value
        .getById(ProjectId.make(projectIdStr))
        .pipe(Effect.orElseSucceed(() => Option.none()));
      if (Option.isNone(projectOpt)) {
        return {
          ok: false,
          resultSummary: null,
          resultUrl: null,
          resultEnvironmentId: null,
          resultThreadId: null,
          dispatchedCard: null,
          error: `未找到本地项目 ${projectIdStr}。`,
        };
      }
      const settings = yield* maybeSettings.value.getSettings.pipe(
        Effect.orElseSucceed(() => null),
      );
      if (!settings) {
        return {
          ok: false,
          resultSummary: null,
          resultUrl: null,
          resultEnvironmentId: null,
          resultThreadId: null,
          dispatchedCard: null,
          error: "无法读取服务设置。",
        };
      }
      const defaults = resolveProjectSettings(
        settings,
        projectOpt.value.id,
        projectOpt.value,
      ).settings;
      const providers = yield* maybeProviders.value.getProviders.pipe(
        Effect.orElseSucceed(() => []),
      );
      const smartRouterProvider = providers.find(
        (provider) =>
          String(provider.driver) === SMART_ROUTER_DRIVER_KIND &&
          provider.enabled &&
          provider.installed &&
          isProviderAvailable(provider) &&
          resolveProjectProviderInstanceEnabled(defaults, projectOpt.value.id, provider.instanceId),
      );
      const effectiveDefaultSelection: ModelSelection | null =
        defaults.defaultModelSelection ??
        (smartRouterProvider
          ? {
              instanceId: smartRouterProvider.instanceId,
              model: smartRouterProvider.models[0]?.slug ?? "smart-auto",
            }
          : null);
      const modelSelection = resolveNewThreadModelSelection({
        defaultSelection: effectiveDefaultSelection,
        fallbackSelection: defaults.fallbackModelSelection,
        providers,
        settings: defaults,
        projectId: projectOpt.value.id,
        now: DateTime.toEpochMillis(yield* DateTime.now),
      }).selection;
      if (!modelSelection) {
        return {
          ok: false,
          resultSummary: null,
          resultUrl: null,
          resultEnvironmentId: null,
          resultThreadId: null,
          dispatchedCard: null,
          error: "当前没有可用的模型提供方来启动会话。",
        };
      }
      const threadId = ThreadId.make(makeId("assistant-thread"));
      const launchOutcome = yield* maybeLaunches.value
        .launch({
          commandId: CommandId.make(makeId("assistant-cmd")),
          threadId,
          projectId: projectOpt.value.id,
          title: threadTitle,
          titleRenamed: true,
          modelSelection,
          runtimeMode: defaults.defaultRuntimeMode,
          interactionMode: "default",
          workspaceStrategy: { type: "root" },
          initialMessage: {
            messageId: MessageId.make(makeId("assistant-msg")),
            text: promptMessage,
            attachments: [],
          },
          createdBy: "system",
          creationSource: "server",
        })
        .pipe(Effect.result);
      if (launchOutcome._tag === "Failure") {
        return {
          ok: false,
          resultSummary: null,
          resultUrl: null,
          resultEnvironmentId: null,
          resultThreadId: null,
          dispatchedCard: null,
          error: `启动本地会话失败: ${String(launchOutcome.failure)}`,
        };
      }
      return {
        ok: true,
        resultSummary: `已在「${envLabel}」·「${projectTitle}」创建会话并下发任务`,
        resultUrl: null,
        resultEnvironmentId: envIdStr,
        resultThreadId: String(launchOutcome.success.threadId),
        dispatchedCard: {
          kind: "dispatched_task",
          title: `已派发到 ${envLabel}`,
          task: {
            environmentId: envIdStr,
            environmentLabel: envLabel,
            projectId: projectIdStr,
            projectTitle,
            threadId: String(launchOutcome.success.threadId),
            title: threadTitle,
          },
        } satisfies PivotAssistantCard,
        error: null,
      };
    }

    if (Option.isNone(maybePeerMcp)) {
      return {
        ok: false,
        resultSummary: null,
        resultUrl: null,
        resultEnvironmentId: null,
        resultThreadId: null,
        dispatchedCard: null,
        error: "远程节点 MCP 转发服务不可用。",
      };
    }

    const remoteEnvId = EnvironmentId.make(envIdStr);
    const remoteCapsOpt = yield* maybePeerMcp.value
      .call({
        environmentId: remoteEnvId,
        tool: "orchestrator_capabilities",
        arguments: {},
        limits: { runtimeMode: "full-access", interactionMode: "default" },
        success: OrchestratorMcpCapabilitiesResult,
      })
      .pipe(
        Effect.timeoutOption("5 seconds"),
        Effect.orElseSucceed(() => Option.none()),
      );

    let remoteModelSelection: ModelSelection | undefined;
    if (Option.isSome(remoteCapsOpt) && Array.isArray(remoteCapsOpt.value?.providers)) {
      const caps = remoteCapsOpt.value;
      const capProvider =
        caps.providers.find(
          (p) =>
            Array.isArray(p.models) &&
            p.models.length > 0 &&
            (String(p.driverKind) === "codex" || String(p.driverKind) === "claudeAgent"),
        ) ??
        caps.providers.find(
          (p) =>
            Array.isArray(p.models) &&
            p.models.length > 0 &&
            String(p.driverKind) !== SMART_ROUTER_DRIVER_KIND,
        ) ??
        caps.providers.find((p) => Array.isArray(p.models) && p.models.length > 0);
      if (capProvider && capProvider.models[0]) {
        remoteModelSelection = {
          instanceId: capProvider.providerInstanceId,
          model: capProvider.models[0].id,
        };
      }
    }

    const remoteLaunch = yield* maybePeerMcp.value
      .call({
        environmentId: remoteEnvId,
        tool: "t3_thread_launch",
        arguments: {
          projectId: projectIdStr,
          title: threadTitle,
          message: promptMessage,
          ...(remoteModelSelection ? { modelSelection: remoteModelSelection } : {}),
        },
        limits: { runtimeMode: "full-access", interactionMode: "default" },
        success: PeerThreadLaunchResultSchema,
      })
      .pipe(Effect.result);

    if (remoteLaunch._tag === "Failure") {
      return {
        ok: false,
        resultSummary: null,
        resultUrl: null,
        resultEnvironmentId: null,
        resultThreadId: null,
        dispatchedCard: null,
        error: remoteLaunch.failure.message,
      };
    }

    return {
      ok: true,
      resultSummary: `已向远程设备「${envLabel}」·「${projectTitle}」派发任务并启动新会话`,
      resultUrl: null,
      resultEnvironmentId: envIdStr,
      resultThreadId: String(remoteLaunch.success.threadId),
      dispatchedCard: {
        kind: "dispatched_task",
        title: `已派发到 ${envLabel}`,
        task: {
          environmentId: envIdStr,
          environmentLabel: envLabel,
          projectId: projectIdStr,
          projectTitle,
          threadId: String(remoteLaunch.success.threadId),
          title: threadTitle,
        },
      } satisfies PivotAssistantCard,
      error: null,
    };
  });

  return {
    executeProposalAction,
  } as const;
}
