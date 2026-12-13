// @effect-diagnostics nodeBuiltinImport:off -- Uses node:crypto for unique IDs.
import * as NodeCrypto from "node:crypto";
import {
  type ModelSelection,
  type PivotAssistantActionKind,
  type PivotAssistantDeviceSummary,
  PivotAssistantError,
  type PivotComposioAppSlug,
  type PivotGoogleConnectorState,
  type RuntimeMode,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { type PivotStoredComposioRecord, resolveEnvComposioApiKey } from "./PivotConnectorStore.ts";
import {
  isUsageLimitErrorMessage,
  recordSmartRouterQuotaExhausted,
} from "./SmartRouterQuotaTracker.ts";

export interface AssistantModelCandidate {
  readonly modelSelection: ModelSelection;
  readonly agentLabel: string;
  readonly providerId: string;
  readonly driver: string;
  readonly modelSlug: string;
  readonly exhausted: boolean;
}

export interface PlannedReadTool {
  readonly tool:
    | "google_gmail_search"
    | "google_calendar_list"
    | "google_drive_search"
    | "devices_list_projects"
    | "browser_open_read"
    | "computer_list_windows"
    | "computer_snapshot"
    | "computer_screenshot";
  readonly query?: string | undefined;
  readonly maxResults?: number | undefined;
  readonly url?: string | undefined;
  readonly app?: string | undefined;
}

export interface PlannedProposal {
  readonly kind: PivotAssistantActionKind;
  readonly title: string;
  readonly summary: string;
  readonly riskLevel: "low" | "medium" | "high";
  readonly params: Record<string, Schema.Json>;
}

export interface AssistantPlan {
  readonly reply: string;
  readonly readTools: readonly PlannedReadTool[];
  readonly proposedActions: readonly PlannedProposal[];
}

export function nowIsoString(): string {
  return DateTime.formatIso(DateTime.nowUnsafe());
}

export function makeId(prefix: string): string {
  return `${prefix}-${NodeCrypto.randomBytes(6).toString("hex")}`;
}

export function toAssistantError(prefix: string, cause: unknown): PivotAssistantError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new PivotAssistantError({ message: `${prefix}: ${detail}` });
}

export function scoreAssistantModel(modelSlug: string, providerLabel: string): number {
  const m = modelSlug.toLowerCase();
  const p = providerLabel.toLowerCase();
  if (/(?:claude-)?opus/.test(m)) return 100;
  if (/gpt-6(?:\.\d+)?.*(?:astra|sol|terra|pro|max)|gpt-5\.4|gpt-5\.3-codex|o3\b/.test(m)) {
    return 95;
  }
  if (/(?:claude-)?sonnet|gemini-.*pro|codex-max|codex/.test(m)) return 85;
  if (/gpt-5|gpt-4\.1|gemini/.test(m)) return 75;
  if (p.includes("codex") || p.includes("claude")) return 70;
  return 40;
}

function extractEmailAddress(text: string): string | null {
  const match = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return match ? match[0] : null;
}

function extractQuotedText(text: string): string[] {
  const matches = [...text.matchAll(/[「"“']([^」"”'\n]{2,120})[」"”']/g)];
  return matches.map((m) => m[1]!.trim()).filter(Boolean);
}

function extractHttpUrl(text: string): string | null {
  const match = text.match(/https?:\/\/[^\s<>"'」）】]+/i);
  return match ? match[0].replace(/[.,;!?]+$/, "") : null;
}

const DESKTOP_APP_ALIASES: ReadonlyArray<readonly [RegExp, string]> = [
  [/计算器|calculator/i, "Calculator"],
  [/访达|finder/i, "Finder"],
  [/备忘录|notes/i, "Notes"],
  [/终端|terminal/i, "Terminal"],
  [/微信|wechat/i, "WeChat"],
  [/safari/i, "Safari"],
  [/google\s*chrome|chrome/i, "Google Chrome"],
  [/日历app|apple\s*calendar/i, "Calendar"],
  [/音乐|music/i, "Music"],
  [/设置|系统设置|system\s*settings/i, "System Settings"],
];

function extractDesktopAppHint(text: string): string | null {
  for (const [pattern, appName] of DESKTOP_APP_ALIASES) {
    if (pattern.test(text)) return appName;
  }
  const quoted = extractQuotedText(text);
  if (quoted.length > 0 && !/^https?:\/\//i.test(quoted[0]!)) {
    return quoted[0]!;
  }
  return null;
}

export const MAX_ASSISTANT_ATTACHMENTS = 6;
export const MAX_ASSISTANT_ATTACHMENT_BYTES = 8 * 1024 * 1024;
export const MAX_ASSISTANT_TEXT_PREVIEW_CHARS = 3000;

export function sanitizeAttachmentExt(name: string, mimeType: string): string {
  const dotIdx = name.lastIndexOf(".");
  if (dotIdx >= 0) {
    const raw = name
      .slice(dotIdx + 1)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
    if (raw.length >= 1 && raw.length <= 8) return `.${raw}`;
  }
  const lower = mimeType.toLowerCase();
  if (lower.includes("png")) return ".png";
  if (lower.includes("jpeg") || lower.includes("jpg")) return ".jpg";
  if (lower.includes("webp")) return ".webp";
  if (lower.includes("gif")) return ".gif";
  if (lower.includes("pdf")) return ".pdf";
  if (lower.includes("json")) return ".json";
  if (lower.includes("markdown")) return ".md";
  if (lower.includes("csv")) return ".csv";
  if (lower.startsWith("text/")) return ".txt";
  return ".bin";
}

export function isTextLikeAttachment(name: string, mimeType: string): boolean {
  const lowerMime = mimeType.toLowerCase();
  if (
    lowerMime.startsWith("text/") ||
    lowerMime.includes("json") ||
    lowerMime.includes("xml") ||
    lowerMime.includes("yaml") ||
    lowerMime.includes("javascript") ||
    lowerMime.includes("typescript")
  ) {
    return true;
  }
  return /\.(txt|md|markdown|json|csv|tsv|log|ya?ml|xml|ts|tsx|js|jsx|py|rs|go|sh|css|html|sql)$/i.test(
    name,
  );
}

export function decodeBase64Payload(raw: string): Uint8Array {
  const commaIdx = raw.startsWith("data:") ? raw.indexOf(",") : -1;
  const b64 = commaIdx >= 0 ? raw.slice(commaIdx + 1) : raw;
  return Uint8Array.from(Buffer.from(b64.trim(), "base64"));
}

export function shouldAutoExecuteProposal(
  proposal: PlannedProposal,
  runtimeMode: RuntimeMode | undefined,
  requireWriteApproval: boolean,
): boolean {
  if (runtimeMode === "full-access") return true;
  if (runtimeMode === "auto" || runtimeMode === "auto-accept-edits") {
    return proposal.riskLevel !== "high";
  }
  if (runtimeMode === "approval-required") return false;
  return !requireWriteApproval && proposal.riskLevel !== "high";
}

function heuristicPlan(
  text: string,
  devices: readonly PivotAssistantDeviceSummary[],
): AssistantPlan {
  const lower = text.toLowerCase();
  const readTools: PlannedReadTool[] = [];
  const proposedActions: PlannedProposal[] = [];

  const mentionsEmailWrite =
    /(写|草稿|发送|回复|发一?封|compose|draft|send).*(邮件|gmail|email)|email\s+to\s+/i.test(text);
  const mentionsEmailRead =
    !mentionsEmailWrite && /(邮件|邮箱|收件箱|gmail|inbox|unread|未读)/i.test(text);

  const mentionsCalendarWrite =
    /(创建|新增|预约|安排|加一个|schedule|create|book).*(日程|日历|会议|event|meeting)/i.test(text);
  const mentionsCalendarRead =
    !mentionsCalendarWrite && /(日程|日历|会议|安排|calendar|schedule|events?)/i.test(text);

  const mentionsDriveRead = /(云盘|drive|google\s*doc|文档|文件)/i.test(text);

  const matchedDevice =
    devices.find((d) => lower.includes(d.label.toLowerCase())) ??
    devices.find((d) => lower.includes(d.environmentId.toLowerCase())) ??
    (/远程节点|节点\s*b|node-?b/i.test(text)
      ? devices.find((d) => !d.isPrimary)
      : /本机|macbook|本地/i.test(text)
        ? devices.find((d) => d.isPrimary)
        : undefined);

  const matchedProject =
    (matchedDevice
      ? matchedDevice.projects.find((p) => lower.includes(p.title.toLowerCase()))
      : undefined) ??
    devices
      .flatMap((d) => d.projects.map((p) => ({ d, p })))
      .find(({ p }) => lower.includes(p.title.toLowerCase()))?.p ??
    matchedDevice?.projects[0];

  const wantsDispatch =
    Boolean(matchedDevice && matchedProject) &&
    /(派发|发送任务|让.*执行|帮我跑|检查|测试|查看状态|运行|dispatch|run\s+on|delegate)/i.test(
      text,
    );

  const wantsDeviceList =
    /(有哪些设备|设备列表|所有设备|查看设备|有哪些项目|devices|projects)/i.test(text);

  if (mentionsEmailRead) {
    readTools.push({
      tool: "google_gmail_search",
      query: /未读|unread/i.test(text) ? "is:unread" : undefined,
      maxResults: 6,
    });
  }
  if (mentionsCalendarRead) {
    readTools.push({
      tool: "google_calendar_list",
      maxResults: 8,
    });
  }
  if (mentionsDriveRead) {
    const quoted = extractQuotedText(text);
    readTools.push({
      tool: "google_drive_search",
      query: quoted[0],
      maxResults: 8,
    });
  }
  if (wantsDeviceList) {
    readTools.push({ tool: "devices_list_projects" });
  }

  const httpUrl = extractHttpUrl(text);
  const desktopApp = extractDesktopAppHint(text);
  const mentionsBrowserAction =
    /(点击|输入|填写|提交|滚动|执行脚本|click|fill|press|scroll|evaluate).*(网页|页面|按钮|表单|输入框|浏览器|selector)/i.test(
      text,
    ) ||
    (Boolean(httpUrl) && /(点击|输入|填写|提交|登录|click|fill|submit)/i.test(text));
  const mentionsBrowserRead =
    !mentionsBrowserAction &&
    (Boolean(httpUrl) ||
      /(打开|读取|查看|总结|访问|浏览|截图).*(网页|网站|页面|网址|链接|浏览器)|用浏览器/i.test(
        text,
      ));

  const mentionsComputerWindows =
    /(有哪些.*窗口|打开了哪些.*(软件|应用|窗口|程序)|桌面窗口|当前窗口|list.*windows|open.*windows)/i.test(
      text,
    );
  const mentionsComputerSnapshot =
    /(界面树|控件|元素|accessibility|ui\s*tree|检查.*(窗口|界面|桌面应用))/i.test(text);
  const mentionsComputerScreenshot =
    !httpUrl &&
    /(桌面截图|屏幕截图|截个?屏|看看桌面|看一下.*(桌面|屏幕|电脑)|screenshot.*(desktop|mac|screen))/i.test(
      text,
    );
  const mentionsComputerAct =
    !httpUrl &&
    Boolean(desktopApp) &&
    /(打开|启动|切换|聚焦|激活|点击|双击|右键|输入|键入|滚动|按键|open|launch|focus|click|double|type|press|scroll)/i.test(
      text,
    );

  if (mentionsBrowserRead) {
    readTools.push({
      tool: "browser_open_read",
      url: httpUrl ?? "http://localhost:5733/",
    });
  }
  if (mentionsBrowserAction) {
    const quoted = extractQuotedText(text);
    const isFill = /(输入|填写|fill)/i.test(text);
    const isScroll = /(滚动|scroll)/i.test(text);
    const isPress = /(按键|回车|press|enter)/i.test(text);
    proposedActions.push({
      kind: "browser_act",
      title: isFill ? "在浏览器中输入内容" : isScroll ? "滚动浏览器页面" : "操作浏览器页面",
      summary: httpUrl ? `打开 ${httpUrl} 并执行页面交互` : "在受控浏览器中执行页面交互",
      riskLevel: "medium",
      params: {
        action: isFill ? "fill" : isScroll ? "scroll" : isPress ? "press" : "click",
        ...(httpUrl ? { url: httpUrl } : {}),
        ...(quoted[0] ? { selector: quoted[0] } : {}),
        ...(isFill && quoted[1] ? { text: quoted[1] } : {}),
        ...(isPress ? { key: "Enter" } : {}),
        ...(isScroll ? { deltaY: 500 } : {}),
      },
    });
  }

  if (mentionsComputerWindows) {
    readTools.push({
      tool: "computer_list_windows",
      ...(desktopApp ? { app: desktopApp } : {}),
    });
  }
  if (mentionsComputerSnapshot) {
    readTools.push({
      tool: "computer_snapshot",
      ...(desktopApp ? { app: desktopApp } : {}),
    });
  }
  if (mentionsComputerScreenshot) {
    readTools.push({
      tool: "computer_screenshot",
      ...(desktopApp ? { app: desktopApp } : {}),
    });
  }
  if (mentionsComputerAct && desktopApp) {
    const isFocus = /(切换|聚焦|激活|focus)/i.test(text);
    const isType = /(输入|键入|type)/i.test(text);
    const quoted = extractQuotedText(text);
    proposedActions.push({
      kind: "computer_act",
      title: isFocus ? `切换到桌面应用 ${desktopApp}` : `在 Mac 上操作 ${desktopApp}`,
      summary: isType
        ? `在 ${desktopApp} 中键入内容`
        : isFocus
          ? `将 ${desktopApp} 置前激活`
          : `启动或激活 macOS 桌面应用 ${desktopApp}`,
      riskLevel: "medium",
      params: {
        action: isType ? "type" : isFocus ? "focus_app" : "open_app",
        app: desktopApp,
        ...(isType && quoted[0] ? { text: quoted[0] } : {}),
      },
    });
  }

  if (wantsDispatch && matchedDevice && matchedProject) {
    const cleanTitle = text.replace(/\s+/g, " ").trim().slice(0, 48);
    proposedActions.push({
      kind: "device_dispatch_task",
      title: `向「${matchedDevice.label}」·「${matchedProject.title}」派发任务`,
      summary: `将在设备 ${matchedDevice.label} 的项目 ${matchedProject.title} 中创建一个新会话并执行请求。`,
      riskLevel: "medium",
      params: {
        environmentId: matchedDevice.environmentId,
        environmentLabel: matchedDevice.label,
        projectId: matchedProject.id,
        projectTitle: matchedProject.title,
        title: `助理派发：${cleanTitle}`,
        message: text,
      },
    });
  }

  if (mentionsEmailWrite) {
    const isDraft = /草稿|draft/i.test(text);
    const to = extractEmailAddress(text) ?? "";
    const quoted = extractQuotedText(text);
    const subject = quoted[0] ?? "来自 Pivot 个人助理的邮件";
    const body = quoted[1] ?? text;
    proposedActions.push({
      kind: isDraft ? "google_gmail_create_draft" : "google_gmail_send",
      title: isDraft ? "创建 Gmail 邮件草稿" : "发送 Gmail 邮件",
      summary: `${isDraft ? "创建草稿" : "直接发送邮件"}至 ${to || "（请在执行前确认收件人）"}，主题：「${subject}」`,
      riskLevel: isDraft ? "low" : "high",
      params: { to, subject, body },
    });
  }

  if (mentionsCalendarWrite) {
    const quoted = extractQuotedText(text);
    const nowMs = DateTime.toEpochMillis(DateTime.nowUnsafe());
    const startMs = Math.ceil((nowMs + 3_600_000) / 3_600_000) * 3_600_000;
    const startIso = DateTime.formatIso(DateTime.makeUnsafe(startMs));
    const endIso = DateTime.formatIso(DateTime.makeUnsafe(startMs + 3_600_000));
    const summary = quoted[0] ?? text.replace(/\s+/g, " ").trim().slice(0, 40);
    proposedActions.push({
      kind: "google_calendar_create_event",
      title: "创建 Google 日历事件",
      summary: `日程「${summary}」(${startIso} ~ ${endIso})`,
      riskLevel: "medium",
      params: {
        summary,
        startIso,
        endIso,
        description: text,
      },
    });
  }

  const isSetupRequest = wantsConnectorSetupGuide(text);

  if (
    readTools.length === 0 &&
    proposedActions.length === 0 &&
    devices.length > 0 &&
    !isSetupRequest
  ) {
    readTools.push({ tool: "devices_list_projects" });
  }

  return {
    reply: "",
    readTools,
    proposedActions,
  };
}

export function wantsConnectorSetupGuide(text: string): boolean {
  return /(配置|添加|接入|绑定|引导|指引|连接器|设置|教程|怎么连|howto|connect|setup).*(google|gmail|calendar|drive|notion|stripe|github|应用|连接)|(?:google|notion|stripe|github).*(操作指引|配置|怎么用|如何接入)/i.test(
    text,
  );
}

export function mentionsGoogleWorkspace(text: string): boolean {
  return /gmail|google\s*(?:workspace|calendar|drive|docs?|mail)?|邮件|邮箱|日历|日程|云盘|网盘/i.test(
    text,
  );
}

export function mentionsNotion(text: string): boolean {
  return /\bnotion\b|知识库|笔记库/i.test(text);
}

export function mentionsStripe(text: string): boolean {
  return /\bstripe\b|收款|账单|订阅流水/i.test(text);
}

export function mentionsGitHub(text: string): boolean {
  return /\bgithub\b|议题|pr\s*提及|代码仓库/i.test(text);
}

export function detectRecommendedApp(
  text: string,
  readTools: readonly PlannedReadTool[],
  proposedActions: readonly PlannedProposal[],
): PivotComposioAppSlug {
  if (mentionsGitHub(text)) return "github";
  if (mentionsNotion(text)) return "notion";
  if (mentionsStripe(text)) return "stripe";
  if (
    readTools.some((t) => t.tool === "google_calendar_list") ||
    proposedActions.some((a) => a.kind === "google_calendar_create_event") ||
    /calendar|日程|日历|会议/i.test(text)
  ) {
    return "googlecalendar";
  }
  if (
    readTools.some((t) => t.tool === "google_drive_search") ||
    /drive|云盘|网盘|google\s*doc/i.test(text)
  ) {
    return "googledrive";
  }
  return "gmail";
}

export function findComposioAppConnection(
  record: PivotStoredComposioRecord,
  app: PivotComposioAppSlug,
): {
  readonly apiKey: string;
  readonly userId: string;
  readonly connectedAccountId: string;
} | null {
  const apiKey = record.apiKey ?? resolveEnvComposioApiKey();
  if (!apiKey) return null;
  const conn = record.apps.find((item) => item.app === app);
  if (!conn || conn.status !== "connected" || !conn.connectedAccountId) {
    return null;
  }
  return {
    apiKey,
    userId: record.userId,
    connectedAccountId: conn.connectedAccountId,
  };
}

export function replyAlreadyMentionsDisconnected(reply: string): boolean {
  return /未连接|尚未连接|还没连接|没有连接|请先.{0,16}连接|not connected|connect\s+google|连接器|connector/i.test(
    reply,
  );
}

function parseJsonFromLlm(raw: string): unknown {
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^```(?:json)?/im, "")
    .replace(/```$/im, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

export interface PivotAssistantPlannerDeps {
  readonly cwd: string;
  readonly maybeTextGeneration: Option.Option<TextGeneration.TextGeneration["Service"]>;
  readonly resolveDefaultAgentLabelAndCandidates: () => Effect.Effect<{
    readonly defaultAgentLabel: string | null;
    readonly candidates: ReadonlyArray<AssistantModelCandidate>;
  }>;
}

export function makePivotAssistantPlanner(deps: PivotAssistantPlannerDeps) {
  const { cwd, maybeTextGeneration, resolveDefaultAgentLabelAndCandidates } = deps;

  const runLlmText = Effect.fn("PivotAssistantService.runLlmText")(function* (
    prompt: string,
    preferredSelection?: ModelSelection,
  ) {
    if (Option.isNone(maybeTextGeneration)) {
      return { text: null as string | null, agentLabel: null as string | null };
    }
    const { candidates } = yield* resolveDefaultAgentLabelAndCandidates();
    const orderedCandidates = (() => {
      if (!preferredSelection) return candidates;
      const prefId = String(preferredSelection.instanceId);
      const exactIdx = candidates.findIndex(
        (c) => c.providerId === prefId && c.modelSlug === preferredSelection.model,
      );
      if (exactIdx >= 0) {
        const chosen = candidates[exactIdx]!;
        return [chosen, ...candidates.slice(0, exactIdx), ...candidates.slice(exactIdx + 1)];
      }
      const sameProvider = candidates.find((c) => c.providerId === prefId);
      const customCandidate = {
        modelSelection: preferredSelection,
        agentLabel: sameProvider
          ? `${sameProvider.agentLabel.split(" · ")[0]} · ${preferredSelection.model}`
          : `${prefId} · ${preferredSelection.model}`,
        providerId: prefId,
        driver: sameProvider?.driver ?? prefId,
        modelSlug: preferredSelection.model,
        exhausted: false,
      };
      return [customCandidate, ...candidates];
    })();
    for (const candidate of orderedCandidates) {
      const outcome = yield* maybeTextGeneration.value
        .generateTranscriptionPostProcessing({
          cwd,
          prompt,
          modelSelection: candidate.modelSelection,
        })
        .pipe(Effect.timeoutOption("25 seconds"), Effect.result);
      if (outcome._tag === "Failure") {
        const msg =
          outcome.failure instanceof Error ? outcome.failure.message : String(outcome.failure);
        if (isUsageLimitErrorMessage(msg)) {
          recordSmartRouterQuotaExhausted({
            providerInstanceId: candidate.providerId,
            driver: candidate.driver,
            model: candidate.modelSlug,
          });
        }
        continue;
      }
      if (Option.isSome(outcome.success) && outcome.success.value.transcription.trim()) {
        return {
          text: outcome.success.value.transcription.trim(),
          agentLabel: candidate.agentLabel,
        };
      }
    }
    return { text: null, agentLabel: null };
  });

  const planAssistantTurn = Effect.fn("PivotAssistantService.planAssistantTurn")(function* (
    text: string,
    devices: readonly PivotAssistantDeviceSummary[],
    googleState: PivotGoogleConnectorState,
    preferredSelection?: ModelSelection,
    attachmentSummary?: string,
  ) {
    const fallback = heuristicPlan(text, devices);
    if (Option.isNone(maybeTextGeneration)) {
      return { plan: fallback, agentLabel: "Pivot 内置规划引擎" };
    }

    const devicesContext = devices
      .map(
        (d) =>
          `- Device "${d.label}" (id=${d.environmentId}, primary=${d.isPrimary}, connected=${d.connected}): projects=[${d.projects.map((p) => `${p.title}(id=${p.id})`).join(", ")}]`,
      )
      .join("\n");

    const plannerPrompt = [
      "You are Pivot 个人助理 (personal assistant coordinator across devices, Google Workspace, Browser Automation, and macOS Computer Use).",
      "Decide which readTools to run immediately and which proposedActions need user confirmation.",
      "Output STRICT JSON only with keys:",
      '{ "reply": string, "readTools": [{"tool": "google_gmail_search"|"google_calendar_list"|"google_drive_search"|"devices_list_projects"|"browser_open_read"|"computer_list_windows"|"computer_snapshot"|"computer_screenshot", "query"?: string, "maxResults"?: number, "url"?: string, "app"?: string}], "proposedActions": [{"kind": "google_gmail_create_draft"|"google_gmail_send"|"google_calendar_create_event"|"device_dispatch_task"|"browser_act"|"computer_act", "title": string, "summary": string, "riskLevel": "low"|"medium"|"high", "params": object}] }',
      "Required params schema by action kind:",
      '- device_dispatch_task: { "environmentId": string (exact id from Devices list), "environmentLabel": string, "projectId": string (exact project id), "projectTitle": string, "title": string, "message": string (actionable instruction for agent) }',
      '- google_gmail_create_draft / google_gmail_send: { "to": string, "subject": string, "body": string }',
      '- google_calendar_create_event: { "summary": string, "startIso": string, "endIso": string, "description"?: string, "location"?: string }',
      '- browser_act: { "action": "navigate"|"click"|"fill"|"press"|"scroll"|"evaluate", "url"?: string, "selector"?: string, "text"?: string, "key"?: string, "deltaY"?: number, "expression"?: string }',
      '- computer_act: { "action": "open_app"|"focus_app"|"click"|"double_click"|"right_click"|"move"|"scroll"|"type"|"press", "app"?: string, "x"?: number, "y"?: number, "text"?: string, "key"?: string, "deltaY"?: number }',
      `Google connected=${googleState.connected} email=${googleState.accountEmail ?? "none"} services=gmail:${googleState.enabledServices.gmail},calendar:${googleState.enabledServices.calendar},drive:${googleState.enabledServices.drive}`,
      "Devices:",
      devicesContext || "(none)",
      ...(attachmentSummary ? [`User attached files:\n${attachmentSummary}`] : []),
      `Current time ISO: ${nowIsoString()}`,
      `User request: ${text}`,
    ].join("\n");

    const llmRes = yield* runLlmText(plannerPrompt, preferredSelection);
    const parsed = llmRes.text ? parseJsonFromLlm(llmRes.text) : null;
    if (!parsed || typeof parsed !== "object") {
      return { plan: fallback, agentLabel: llmRes.agentLabel ?? "Pivot 内置规划引擎" };
    }

    const obj = parsed as Record<string, unknown>;
    const validReadTools = Array.isArray(obj.readTools)
      ? (obj.readTools.filter((item): item is PlannedReadTool => {
          if (!item || typeof item !== "object") return false;
          const tool = (item as Record<string, unknown>).tool;
          return (
            tool === "google_gmail_search" ||
            tool === "google_calendar_list" ||
            tool === "google_drive_search" ||
            tool === "devices_list_projects" ||
            tool === "browser_open_read" ||
            tool === "computer_list_windows" ||
            tool === "computer_snapshot" ||
            tool === "computer_screenshot"
          );
        }) as PlannedReadTool[])
      : [];

    const fallbackProposal = fallback.proposedActions[0];
    const validProposals = Array.isArray(obj.proposedActions)
      ? obj.proposedActions
          .map((item): PlannedProposal | null => {
            if (!item || typeof item !== "object") return null;
            const rec = item as Record<string, unknown>;
            const kind = rec.kind;
            if (
              kind !== "google_gmail_create_draft" &&
              kind !== "google_gmail_send" &&
              kind !== "google_calendar_create_event" &&
              kind !== "device_dispatch_task" &&
              kind !== "browser_act" &&
              kind !== "computer_act"
            ) {
              return null;
            }
            if (typeof rec.title !== "string" || typeof rec.summary !== "string") {
              return null;
            }
            const rawParams =
              typeof rec.params === "object" && rec.params !== null
                ? (rec.params as Record<string, Schema.Json>)
                : {};
            let normalizedParams: Record<string, Schema.Json> = rawParams;

            if (kind === "device_dispatch_task") {
              const fbParams =
                fallbackProposal?.kind === "device_dispatch_task" ? fallbackProposal.params : {};
              const rawEnv = String(
                rawParams.environmentId ??
                  rawParams.deviceId ??
                  rawParams.envId ??
                  rawParams.targetEnvironmentId ??
                  fbParams.environmentId ??
                  "",
              ).trim();
              const matchedDevice =
                devices.find(
                  (d) =>
                    d.environmentId === rawEnv || d.label.toLowerCase() === rawEnv.toLowerCase(),
                ) ??
                devices.find((d) => d.environmentId === String(fbParams.environmentId ?? "")) ??
                devices[0];
              const rawProj = String(
                rawParams.projectId ??
                  rawParams.targetProjectId ??
                  rawParams.project ??
                  fbParams.projectId ??
                  "",
              ).trim();
              const matchedProject =
                matchedDevice?.projects.find(
                  (p) => p.id === rawProj || p.title.toLowerCase() === rawProj.toLowerCase(),
                ) ??
                matchedDevice?.projects.find((p) => p.id === String(fbParams.projectId ?? "")) ??
                matchedDevice?.projects[0];

              normalizedParams = {
                environmentId: matchedDevice?.environmentId ?? rawEnv,
                environmentLabel:
                  matchedDevice?.label ??
                  String(rawParams.environmentLabel ?? fbParams.environmentLabel ?? ""),
                projectId: matchedProject?.id ?? rawProj,
                projectTitle:
                  matchedProject?.title ??
                  String(rawParams.projectTitle ?? fbParams.projectTitle ?? ""),
                title: String(
                  rawParams.title ?? rec.title ?? fbParams.title ?? "Pivot 助理派发任务",
                ),
                message: String(
                  rawParams.message ??
                    rawParams.prompt ??
                    rawParams.task ??
                    rawParams.instruction ??
                    fbParams.message ??
                    text,
                ),
              };
            } else if (kind === "google_gmail_create_draft" || kind === "google_gmail_send") {
              normalizedParams = {
                to: String(rawParams.to ?? rawParams.recipient ?? extractEmailAddress(text) ?? ""),
                subject: String(
                  rawParams.subject ?? rawParams.title ?? "来自 Pivot 个人助理的邮件",
                ),
                body: String(rawParams.body ?? rawParams.content ?? rawParams.text ?? text),
              };
            } else if (kind === "google_calendar_create_event") {
              const fbCal =
                fallbackProposal?.kind === "google_calendar_create_event"
                  ? fallbackProposal.params
                  : {};
              normalizedParams = {
                summary: String(
                  rawParams.summary ??
                    rawParams.title ??
                    rec.title ??
                    fbCal.summary ??
                    "Pivot 日程",
                ),
                startIso: String(rawParams.startIso ?? rawParams.start ?? fbCal.startIso ?? ""),
                endIso: String(rawParams.endIso ?? rawParams.end ?? fbCal.endIso ?? ""),
                ...(typeof (rawParams.description ?? rawParams.notes) === "string"
                  ? { description: String(rawParams.description ?? rawParams.notes) }
                  : {}),
                ...(typeof rawParams.location === "string" ? { location: rawParams.location } : {}),
              };
            } else if (kind === "browser_act") {
              normalizedParams = {
                action: String(rawParams.action ?? "navigate"),
                ...(typeof rawParams.url === "string" ? { url: rawParams.url } : {}),
                ...(typeof rawParams.selector === "string" ? { selector: rawParams.selector } : {}),
                ...(typeof rawParams.text === "string" ? { text: rawParams.text } : {}),
                ...(typeof rawParams.key === "string" ? { key: rawParams.key } : {}),
                ...(typeof rawParams.deltaY === "number" ? { deltaY: rawParams.deltaY } : {}),
                ...(typeof rawParams.expression === "string"
                  ? { expression: rawParams.expression }
                  : {}),
              };
            } else if (kind === "computer_act") {
              normalizedParams = {
                action: String(rawParams.action ?? "open_app"),
                ...(typeof rawParams.app === "string" ? { app: rawParams.app } : {}),
                ...(typeof rawParams.x === "number" ? { x: rawParams.x } : {}),
                ...(typeof rawParams.y === "number" ? { y: rawParams.y } : {}),
                ...(typeof rawParams.text === "string" ? { text: rawParams.text } : {}),
                ...(typeof rawParams.key === "string" ? { key: rawParams.key } : {}),
                ...(typeof rawParams.deltaY === "number" ? { deltaY: rawParams.deltaY } : {}),
              };
            }

            const riskLevel =
              rec.riskLevel === "low" || rec.riskLevel === "medium" || rec.riskLevel === "high"
                ? rec.riskLevel
                : kind === "google_gmail_send"
                  ? "high"
                  : kind === "google_gmail_create_draft"
                    ? "low"
                    : "medium";

            return {
              kind,
              title: rec.title,
              summary: rec.summary,
              riskLevel,
              params: normalizedParams,
            };
          })
          .filter((item): item is PlannedProposal => item !== null)
      : [];

    const mergedReads = validReadTools.length > 0 ? validReadTools : fallback.readTools;
    const mergedProposals = validProposals.length > 0 ? validProposals : fallback.proposedActions;

    return {
      plan: {
        reply: typeof obj.reply === "string" ? obj.reply : "",
        readTools: mergedReads,
        proposedActions: mergedProposals,
      } satisfies AssistantPlan,
      agentLabel: llmRes.agentLabel ?? "Pivot 个人助理",
    };
  });

  return {
    planAssistantTurn,
  } as const;
}
