// @effect-diagnostics nodeBuiltinImport:off globalTimers:off -- Uses node:child_process, node:crypto, node:fs/promises, node:os, and node:path for ego-browser execution, local Chrome resolution, and screenshot files.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";

import {
  PivotAssistantError,
  type PivotAssistantBrowserElement,
  type PivotAssistantBrowserEngine,
  type PivotAssistantBrowserSnapshotCard,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import * as PreviewBrowser from "../preview/PreviewBrowser.ts";
import { pruneOldScreenshots } from "./pivotScreenshots.ts";

function isChromiumBrowserBackendForced(): boolean {
  return process.env.PIVOT_BROWSER_BACKEND?.trim().toLowerCase() === "chromium";
}

const SYSTEM_BROWSER_CANDIDATES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Arc.app/Contents/MacOS/Arc",
];

const EGO_SPACE_NAME = "Pivot Bot Browser";
const EGO_EXECUTION_TIMEOUT_MS = 35_000;
export const PIVOT_EGO_RESULT_MARKER = "__PIVOT_EGO_RESULT__";

export function toEgoSelector(selector: string): string {
  const trimmed = selector.trim();
  if (trimmed.startsWith("@") || trimmed.startsWith("loc=")) {
    return trimmed;
  }
  return `loc=css:${trimmed}`;
}

export interface EgoScriptResult {
  readonly spaceId: number | null;
  readonly summary?: string;
  readonly snapshot: {
    readonly url: string;
    readonly title: string;
    readonly textExcerpt: string;
    readonly elements: ReadonlyArray<PivotAssistantBrowserElement>;
    readonly screenshotSaved?: boolean;
  };
}

export function parseEgoScriptResult(stdout: string): EgoScriptResult | null {
  const idx = stdout.lastIndexOf(PIVOT_EGO_RESULT_MARKER);
  if (idx < 0) return null;
  const tail = stdout.slice(idx + PIVOT_EGO_RESULT_MARKER.length).trim();
  const line = tail.split(/\r?\n/, 1)[0]?.trim() ?? tail;
  try {
    const parsed = JSON.parse(line) as Partial<EgoScriptResult>;
    if (!parsed || typeof parsed !== "object" || !parsed.snapshot) return null;
    return parsed as EgoScriptResult;
  } catch {
    return null;
  }
}

export type EgoCommandRunner = (input: {
  readonly executablePath: string;
  readonly script: string;
  readonly timeoutMs: number;
}) => Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number }>;

const MAX_EGO_OUTPUT_BYTES = 2 * 1024 * 1024;

async function runEgoScriptWithSpawn(input: {
  readonly executablePath: string;
  readonly script: string;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal | undefined;
}): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number }> {
  return await new Promise((resolve, reject) => {
    const child = NodeChildProcess.spawn(input.executablePath, ["nodejs"], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const cleanupAbort = () => {
      input.signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill("SIGKILL");
      reject(new Error("ego-browser execution aborted"));
    };
    input.signal?.addEventListener("abort", onAbort, { once: true });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanupAbort();
      child.kill("SIGKILL");
      reject(new Error(`ego-browser execution timed out after ${input.timeoutMs}ms`));
    }, input.timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (stdout.length < MAX_EGO_OUTPUT_BYTES) {
        stdout += chunk.slice(0, MAX_EGO_OUTPUT_BYTES - stdout.length);
      }
    });
    child.stderr.on("data", (chunk: string) => {
      if (stderr.length < MAX_EGO_OUTPUT_BYTES) {
        stderr += chunk.slice(0, MAX_EGO_OUTPUT_BYTES - stderr.length);
      }
    });
    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanupAbort();
      reject(err);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanupAbort();
      resolve({ stdout, stderr, exitCode: code ?? 1 });
    });

    child.stdin.write(input.script);
    child.stdin.end();
  });
}

async function resolveEgoBrowserExecutable(platform: NodeJS.Platform): Promise<string | null> {
  if (process.env.PIVOT_BROWSER_BACKEND?.trim().toLowerCase() === "chromium") {
    return null;
  }
  const candidates = [
    process.env.PIVOT_EGO_BROWSER_BIN?.trim() || null,
    NodePath.join(NodeOS.homedir(), ".local", "bin", "ego-browser"),
    "/opt/homebrew/bin/ego-browser",
    "/usr/local/bin/ego-browser",
  ].filter((value): value is string => Boolean(value));

  if (platform === "darwin") {
    try {
      await NodeFSP.access("/Applications/ego lite.app");
    } catch {
      return null;
    }
  }

  for (const candidate of candidates) {
    try {
      await NodeFSP.access(candidate);
      return candidate;
    } catch {
      // continue checking next candidate
    }
  }
  return null;
}

function buildEgoOperationScript(input: {
  readonly mode: "open_read" | "act";
  readonly spaceName: string;
  readonly spaceId: number | null;
  readonly url?: string | undefined;
  readonly action?: PivotBrowserActInput["action"] | undefined;
  readonly selector?: string | undefined;
  readonly text?: string | undefined;
  readonly key?: string | undefined;
  readonly deltaY?: number | undefined;
  readonly expression?: string | undefined;
  readonly screenshotPath: string | null;
}): string {
  return `
const INPUT = ${JSON.stringify(input)};
const spaces = await listTaskSpaces();
const entry =
  (INPUT.spaceId != null ? spaces.find((s) => s.id === INPUT.spaceId) : undefined) ??
  spaces.find((s) => s.name === INPUT.spaceName);
const task = !entry
  ? await taskSpace(INPUT.spaceName)
  : entry.ownership === "user"
    ? await claimTaskSpace(entry.id)
    : entry.ownership === "agentDelegatedToUser"
      ? await takeOverTaskSpace(entry.id)
      : await taskSpace(entry.id);
const existingPages = await task.pages();
const tabs = await task.tabs();
const page =
  existingPages[0] ?? (tabs[0] ? await task.adopt(tabs[0].page) : await task.newPage());

let summary = "";
if (INPUT.mode === "open_read") {
  await page.goto(INPUT.url, { waitUntil: "domcontentloaded", timeout: 20000 });
  await page.waitForTimeout(450);
  summary = "已用 ego lite 打开 " + INPUT.url;
} else {
  if (INPUT.url) {
    const currentUrl = await page.url();
    if (currentUrl !== INPUT.url) {
      await page.goto(INPUT.url, { waitUntil: "domcontentloaded", timeout: 20000 });
    }
  }
  if (INPUT.action === "navigate") {
    summary = "已打开网页 " + (await page.url());
  } else if (INPUT.action === "click") {
    await page.click(INPUT.selector, { label: "Pivot Bot click element" });
    summary = "已点击网页元素 " + INPUT.selector;
  } else if (INPUT.action === "fill") {
    await page.fill(INPUT.selector, INPUT.text ?? "");
    summary = "已在 " + INPUT.selector + " 输入内容";
  } else if (INPUT.action === "press") {
    const key = INPUT.key || "Enter";
    await page.keyboard.press(key);
    summary = "已按下网页按键 " + key;
  } else if (INPUT.action === "scroll") {
    const dy = typeof INPUT.deltaY === "number" ? INPUT.deltaY : 600;
    await page.mouse.wheel(0, dy);
    summary = "已滚动网页 deltaY=" + dy;
  } else if (INPUT.action === "evaluate") {
    const evalRes = await page.evaluate((code) => String((0, eval)(code)), INPUT.expression ?? "");
    summary = "页面脚本执行结果：" + String(evalRes).slice(0, 160);
  }
  await page.waitForTimeout(350);
}

const url = await page.url();
const title = await page.title().catch(() => "");
const domInfo = await page
  .evaluate(${extractDomSnapshotInPage.toString()})
  .catch(() => ({ text: "", elements: [] }));

let screenshotSaved = false;
if (INPUT.screenshotPath) {
  await page.screenshot({ path: INPUT.screenshotPath });
  screenshotSaved = true;
}

console.log(
  ${JSON.stringify(PIVOT_EGO_RESULT_MARKER)} +
    JSON.stringify({
      spaceId: task.spaceId,
      summary,
      snapshot: {
        url,
        title: title || url,
        textExcerpt: domInfo.text,
        elements: domInfo.elements,
        screenshotSaved,
      },
    }),
);
`;
}

function toBrowserError(prefix: string, cause: unknown): PivotAssistantError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new PivotAssistantError({ message: `${prefix}: ${detail}` });
}

function extractDomSnapshotInPage() {
  type EvalElement = {
    tagName: string;
    innerText?: string;
    id?: string;
    getAttribute: (name: string) => string | null;
  };
  const doc = (
    globalThis as {
      document?: {
        body?: { innerText?: string };
        querySelectorAll: (s: string) => ArrayLike<EvalElement>;
      };
    }
  ).document;
  const text = (doc?.body?.innerText ?? "").replace(/\s+\n/g, "\n").trim().slice(0, 3000);
  const interactive = Array.from(doc?.querySelectorAll("a, button, input, textarea, select") ?? [])
    .slice(0, 20)
    .map((el) => {
      const tag = el.tagName.toLowerCase();
      const label =
        el.innerText?.trim() ||
        el.getAttribute("aria-label") ||
        el.getAttribute("placeholder") ||
        el.getAttribute("name") ||
        "";
      const id = el.id ? `#${el.id}` : "";
      const testIdRaw = el.getAttribute("data-testid");
      const testId = testIdRaw ? `[data-testid="${testIdRaw}"]` : "";
      const selector = testId || id || tag;
      return {
        tag,
        text: label.replace(/\s+/g, " ").trim().slice(0, 60),
        selector,
      };
    })
    .filter((item) => item.text.length > 0 || item.selector !== item.tag);
  return { text, elements: interactive };
}

function isBlockedPrivateHost(hostname: string): boolean {
  if (process.env.PIVOT_BROWSER_ALLOW_PRIVATE_NETWORK === "1") return false;
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "0.0.0.0" ||
    host === "::" ||
    host === "metadata.google.internal" ||
    host === "metadata" ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  if (/^169\.254\.\d+\.\d+$/.test(host)) return true;
  if (/^10\.\d+\.\d+\.\d+$/.test(host)) return true;
  if (/^192\.168\.\d+\.\d+$/.test(host)) return true;
  const match172 = /^172\.(\d+)\.\d+\.\d+$/.exec(host);
  if (match172) {
    const second = Number(match172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  if (/^(fe80|fc00|fd[0-9a-f]{2}):/i.test(host)) return true;
  return false;
}

function normalizeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return null;
    }
    if (isBlockedPrivateHost(url.hostname)) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

async function resolveFirstExistingSystemBrowser(): Promise<string | null> {
  for (const candidate of SYSTEM_BROWSER_CANDIDATES) {
    try {
      await NodeFSP.access(candidate);
      return candidate;
    } catch {
      // continue checking next installed browser
    }
  }
  return null;
}

export interface PivotBrowserOpenReadInput {
  readonly url: string;
  readonly takeScreenshot?: boolean | undefined;
}

export interface PivotBrowserActInput {
  readonly action: "navigate" | "click" | "fill" | "press" | "scroll" | "evaluate";
  readonly url?: string | undefined;
  readonly selector?: string | undefined;
  readonly text?: string | undefined;
  readonly key?: string | undefined;
  readonly deltaY?: number | undefined;
  readonly expression?: string | undefined;
}

export interface PivotBrowserControlDriver {
  readonly isAvailable: () => Promise<boolean>;
  readonly openAndRead: (
    input: PivotBrowserOpenReadInput,
    screenshotsDir: string,
  ) => Promise<PivotAssistantBrowserSnapshotCard>;
  readonly act: (
    input: PivotBrowserActInput,
    screenshotsDir: string,
  ) => Promise<{
    readonly summary: string;
    readonly snapshot: PivotAssistantBrowserSnapshotCard;
  }>;
}

export interface PivotBrowserControlServiceShape {
  readonly isAvailable: Effect.Effect<boolean, never>;
  readonly getBackend: Effect.Effect<PivotAssistantBrowserEngine | null, never>;
  readonly openAndRead: (
    input: PivotBrowserOpenReadInput,
  ) => Effect.Effect<PivotAssistantBrowserSnapshotCard, PivotAssistantError>;
  readonly act: (
    input: PivotBrowserActInput,
  ) => Effect.Effect<
    { readonly summary: string; readonly snapshot: PivotAssistantBrowserSnapshotCard },
    PivotAssistantError
  >;
}

export class PivotBrowserControlService extends Context.Service<
  PivotBrowserControlService,
  PivotBrowserControlServiceShape
>()("t3/pivot/PivotBrowserControlService") {}

export interface PivotBrowserControlServiceConfig {
  readonly driver?: PivotBrowserControlDriver | undefined;
  readonly egoRunner?: EgoCommandRunner | undefined;
  readonly egoExecutableOverride?: string | null | undefined;
}

export const makePivotBrowserControlServiceWithConfig = Effect.fn(
  "PivotBrowserControlService.make",
)(function* (config?: PivotBrowserControlServiceConfig) {
  const serverConfig = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const maybePreviewBrowser = yield* Effect.serviceOption(PreviewBrowser.PreviewBrowser);
  const semaphore = yield* Semaphore.make(1);

  const screenshotsDir = path.join(serverConfig.baseDir, "userdata", "pivot-screenshots");
  let activeBrowser: Browser | null = null;
  let activePage: Page | null = null;
  let egoSpaceId: number | null = null;

  yield* Effect.addFinalizer(() =>
    Effect.promise(async () => {
      if (activeBrowser) {
        await activeBrowser.close().catch(() => undefined);
        activeBrowser = null;
        activePage = null;
      }
    }),
  );

  const resolveEgoBin = Effect.fn("PivotBrowserControlService.resolveEgoBin")(function* () {
    if (isChromiumBrowserBackendForced()) {
      return null;
    }
    if (config?.egoExecutableOverride !== undefined) {
      return config.egoExecutableOverride;
    }
    return yield* Effect.promise(() => resolveEgoBrowserExecutable(platform));
  });

  const resolveBrowserExecutable = Effect.fn("PivotBrowserControlService.resolveBrowserExecutable")(
    function* () {
      // Prefer T3's standalone chrome-headless-shell so Bots never spawns an extra
      // system Google Chrome instance that could hijack macOS LaunchServices URL opens.
      if (Option.isSome(maybePreviewBrowser)) {
        const installed = yield* maybePreviewBrowser.value.installed;
        if (Option.isSome(installed)) {
          return installed.value;
        }
        const downloaded = yield* maybePreviewBrowser.value.executable.pipe(
          Effect.orElseSucceed(() => null as string | null),
        );
        if (downloaded) {
          return downloaded;
        }
      }
      const sysPath = yield* Effect.promise(() => resolveFirstExistingSystemBrowser());
      if (sysPath) return sysPath;
      return yield* new PivotAssistantError({
        message: "未检测到可用的 Chrome / Chromium 浏览器，请先安装 Google Chrome。",
      });
    },
  );

  const ensurePage = Effect.fn("PivotBrowserControlService.ensurePage")(function* () {
    if (activePage && !activePage.isClosed() && activeBrowser?.isConnected()) {
      return activePage;
    }
    const executablePath = yield* resolveBrowserExecutable();
    const launchArgs =
      platform === "linux" && typeof process.getuid === "function" && process.getuid() === 0
        ? ["--no-sandbox", "--disable-dev-shm-usage"]
        : ["--disable-dev-shm-usage"];
    const browser = yield* Effect.tryPromise({
      try: () =>
        chromium.launch({
          executablePath,
          headless: true,
          args: launchArgs,
        }),
      catch: (cause) => toBrowserError("启动无头浏览器失败", cause),
    });
    const page = yield* Effect.tryPromise({
      try: async () => {
        try {
          const context = await browser.newContext({
            viewport: { width: 1280, height: 800 },
          });
          return await context.newPage();
        } catch (err) {
          await browser.close().catch(() => undefined);
          throw err;
        }
      },
      catch: (cause) => toBrowserError("创建浏览器标签页失败", cause),
    });
    activeBrowser = browser;
    activePage = page;
    return page;
  });

  const captureSnapshotFromPage = async (
    page: Page,
    takeScreenshot: boolean,
  ): Promise<PivotAssistantBrowserSnapshotCard> => {
    const [url, title, domInfo] = await Promise.all([
      Promise.resolve(page.url()),
      page.title().catch(() => ""),
      page
        .evaluate(extractDomSnapshotInPage)
        .catch(() => ({ text: "", elements: [] as PivotAssistantBrowserElement[] })),
    ]);

    let screenshotUrl: string | null = null;
    if (takeScreenshot) {
      await NodeFSP.mkdir(screenshotsDir, { recursive: true });
      const filename = `browser-${NodeCrypto.randomBytes(6).toString("hex")}.png`;
      const fullPath = `${screenshotsDir}/${filename}`;
      await page.screenshot({ path: fullPath, type: "png" });
      screenshotUrl = `/api/pivot/assistant/screenshots/${filename}`;
    }

    return {
      url,
      title: title || url,
      textExcerpt: domInfo.text,
      elements: domInfo.elements,
      screenshotUrl,
      engine: "chromium",
    };
  };

  const runViaEgoBrowser = Effect.fn("PivotBrowserControlService.runViaEgoBrowser")(function* (
    egoBin: string,
    operation: {
      readonly mode: "open_read" | "act";
      readonly url?: string | undefined;
      readonly action?: PivotBrowserActInput["action"] | undefined;
      readonly selector?: string | undefined;
      readonly text?: string | undefined;
      readonly key?: string | undefined;
      readonly deltaY?: number | undefined;
      readonly expression?: string | undefined;
      readonly takeScreenshot: boolean;
    },
  ) {
    let screenshotUrl: string | null = null;
    let screenshotPath: string | null = null;
    if (operation.takeScreenshot) {
      yield* fs.makeDirectory(screenshotsDir, { recursive: true }).pipe(Effect.ignore);
      yield* pruneOldScreenshots({ fs, path, screenshotsDir }).pipe(Effect.ignore);
      const filename = `browser-${NodeCrypto.randomBytes(6).toString("hex")}.png`;
      screenshotPath = `${screenshotsDir}/${filename}`;
      screenshotUrl = `/api/pivot/assistant/screenshots/${filename}`;
    }
    const script = buildEgoOperationScript({
      mode: operation.mode,
      spaceName: EGO_SPACE_NAME,
      spaceId: egoSpaceId,
      ...(operation.url ? { url: operation.url } : {}),
      ...(operation.action ? { action: operation.action } : {}),
      ...(operation.selector ? { selector: toEgoSelector(operation.selector) } : {}),
      ...(operation.text !== undefined ? { text: operation.text } : {}),
      ...(operation.key ? { key: operation.key } : {}),
      ...(operation.deltaY !== undefined ? { deltaY: operation.deltaY } : {}),
      ...(operation.expression ? { expression: operation.expression } : {}),
      screenshotPath,
    });
    const runner = config?.egoRunner ?? runEgoScriptWithSpawn;
    const rawResult = yield* Effect.tryPromise({
      try: (signal) =>
        runner({
          executablePath: egoBin,
          script,
          timeoutMs: EGO_EXECUTION_TIMEOUT_MS,
          ...(signal ? { signal } : {}),
        } as Parameters<EgoCommandRunner>[0]),
      catch: (cause) => toBrowserError("调用 ego lite 失败", cause),
    });
    if (rawResult.exitCode !== 0) {
      return yield* new PivotAssistantError({
        message: `ego-browser exited with code ${rawResult.exitCode}: ${rawResult.stderr.trim() || rawResult.stdout.trim()}`,
      });
    }
    const parsed = parseEgoScriptResult(`${rawResult.stdout}\n${rawResult.stderr}`);
    if (!parsed) {
      return yield* new PivotAssistantError({
        message: `ego-browser returned unparseable output: ${(rawResult.stdout || rawResult.stderr).slice(0, 200)}`,
      });
    }
    if (typeof parsed.spaceId === "number") {
      egoSpaceId = parsed.spaceId;
    }
    const snapshot: PivotAssistantBrowserSnapshotCard = {
      url: parsed.snapshot.url,
      title: parsed.snapshot.title || parsed.snapshot.url,
      textExcerpt: parsed.snapshot.textExcerpt,
      elements: parsed.snapshot.elements,
      screenshotUrl: parsed.snapshot.screenshotSaved ? screenshotUrl : null,
      engine: "ego-lite",
    };
    return {
      summary: parsed.summary || `已通过 ego lite 访问 ${snapshot.url}`,
      snapshot,
    };
  });

  const getBackend: PivotBrowserControlServiceShape["getBackend"] = config?.driver
    ? Effect.promise(async () =>
        (await config.driver!.isAvailable().catch(() => false)) ? ("chromium" as const) : null,
      )
    : Effect.gen(function* () {
        const egoBin = yield* resolveEgoBin();
        if (egoBin) return "ego-lite" as const;
        if (Option.isSome(maybePreviewBrowser)) {
          const installed = yield* maybePreviewBrowser.value.installed;
          if (Option.isSome(installed)) return "chromium" as const;
        }
        const sys = yield* Effect.promise(() => resolveFirstExistingSystemBrowser());
        return sys ? ("chromium" as const) : null;
      });

  const isAvailable: PivotBrowserControlServiceShape["isAvailable"] = getBackend.pipe(
    Effect.map((backend) => backend !== null),
  );

  const openAndRead: PivotBrowserControlServiceShape["openAndRead"] = Effect.fn(
    "PivotBrowserControlService.openAndRead",
  )(function* (input) {
    const safeUrl = normalizeHttpUrl(input.url);
    if (!safeUrl) {
      return yield* new PivotAssistantError({
        message: "请输入有效的 http:// 或 https:// 网页地址。",
      });
    }
    if (config?.driver) {
      yield* fs.makeDirectory(screenshotsDir, { recursive: true }).pipe(Effect.ignore);
      const card = yield* Effect.tryPromise({
        try: () => config.driver!.openAndRead({ ...input, url: safeUrl }, screenshotsDir),
        catch: (cause) => toBrowserError("打开网页读取失败", cause),
      });
      return card.engine ? card : { ...card, engine: "chromium" as const };
    }

    const egoBin = yield* resolveEgoBin();
    if (egoBin) {
      const egoOutcome = yield* runViaEgoBrowser(egoBin, {
        mode: "open_read",
        url: safeUrl,
        takeScreenshot: input.takeScreenshot !== false,
      }).pipe(Effect.result);
      if (egoOutcome._tag === "Success") {
        return egoOutcome.success.snapshot;
      }
      yield* Effect.logWarning("pivot.browser.egoFallback", {
        operation: "openAndRead",
        url: safeUrl,
        reason: egoOutcome.failure.message,
      });
    }

    const page = yield* ensurePage();
    yield* Effect.tryPromise({
      try: () => page.goto(safeUrl, { waitUntil: "domcontentloaded", timeout: 20_000 }),
      catch: (cause) => toBrowserError(`访问网页 ${safeUrl} 失败`, cause),
    });
    yield* Effect.promise(() => page.waitForTimeout(450));
    if (input.takeScreenshot !== false) {
      yield* pruneOldScreenshots({ fs, path, screenshotsDir }).pipe(Effect.ignore);
    }
    return yield* Effect.tryPromise({
      try: () => captureSnapshotFromPage(page, input.takeScreenshot !== false),
      catch: (cause) => toBrowserError("抓取网页内容或截图失败", cause),
    });
  }, semaphore.withPermits(1));

  const act: PivotBrowserControlServiceShape["act"] = Effect.fn("PivotBrowserControlService.act")(
    function* (input) {
      if (config?.driver) {
        yield* fs.makeDirectory(screenshotsDir, { recursive: true }).pipe(Effect.ignore);
        const result = yield* Effect.tryPromise({
          try: () => config.driver!.act(input, screenshotsDir),
          catch: (cause) => toBrowserError("执行浏览器操作失败", cause),
        });
        return {
          ...result,
          snapshot: result.snapshot.engine
            ? result.snapshot
            : { ...result.snapshot, engine: "chromium" as const },
        };
      }

      const safeUrl = input.url ? normalizeHttpUrl(input.url) : undefined;
      if (input.url && !safeUrl) {
        return yield* new PivotAssistantError({ message: "网页 URL 必须为 http 或 https。" });
      }
      if (input.action === "click" && !input.selector?.trim()) {
        return yield* new PivotAssistantError({ message: "点击网页元素需要提供 selector。" });
      }
      if (input.action === "fill" && !input.selector?.trim()) {
        return yield* new PivotAssistantError({ message: "填充表单需要提供 selector。" });
      }
      if (input.action === "evaluate" && !input.expression?.trim()) {
        return yield* new PivotAssistantError({ message: "执行页面脚本需要提供 expression。" });
      }

      const egoBin = yield* resolveEgoBin();
      if (egoBin) {
        const egoOutcome = yield* runViaEgoBrowser(egoBin, {
          mode: "act",
          ...(safeUrl ? { url: safeUrl } : {}),
          action: input.action,
          ...(input.selector ? { selector: input.selector } : {}),
          ...(input.text !== undefined ? { text: input.text } : {}),
          ...(input.key ? { key: input.key } : {}),
          ...(input.deltaY !== undefined ? { deltaY: input.deltaY } : {}),
          ...(input.expression ? { expression: input.expression } : {}),
          takeScreenshot: true,
        }).pipe(Effect.result);
        if (egoOutcome._tag === "Success") {
          return egoOutcome.success;
        }
        yield* Effect.logWarning("pivot.browser.egoFallback", {
          operation: "act",
          action: input.action,
          reason: egoOutcome.failure.message,
        });
      }

      const page = yield* ensurePage();
      if (safeUrl && page.url() !== safeUrl) {
        yield* Effect.tryPromise({
          try: () => page.goto(safeUrl, { waitUntil: "domcontentloaded", timeout: 20_000 }),
          catch: (cause) => toBrowserError(`导航至 ${safeUrl} 失败`, cause),
        });
      }

      let summary = "";
      if (input.action === "navigate") {
        summary = `已打开网页 ${page.url()}`;
      } else if (input.action === "click") {
        const selector = input.selector!.trim();
        yield* Effect.tryPromise({
          try: () => page.locator(selector).first().click({ timeout: 10_000 }),
          catch: (cause) => toBrowserError(`点击元素 ${selector} 失败`, cause),
        });
        summary = `已点击网页元素 ${selector}`;
      } else if (input.action === "fill") {
        const selector = input.selector!.trim();
        yield* Effect.tryPromise({
          try: () =>
            page
              .locator(selector)
              .first()
              .fill(input.text ?? "", { timeout: 10_000 }),
          catch: (cause) => toBrowserError(`输入到元素 ${selector} 失败`, cause),
        });
        summary = `已在 ${selector} 输入内容`;
      } else if (input.action === "press") {
        const key = input.key?.trim() || "Enter";
        yield* Effect.tryPromise({
          try: () => page.keyboard.press(key),
          catch: (cause) => toBrowserError(`按键 ${key} 失败`, cause),
        });
        summary = `已按下网页按键 ${key}`;
      } else if (input.action === "scroll") {
        const dy = input.deltaY ?? 600;
        yield* Effect.tryPromise({
          try: () => page.mouse.wheel(0, dy),
          catch: (cause) => toBrowserError("滚动网页失败", cause),
        });
        summary = `已滚动网页 deltaY=${dy}`;
      } else if (input.action === "evaluate") {
        const expr = input.expression!.trim();
        const evalRes = yield* Effect.tryPromise({
          try: () => page.evaluate(expr),
          catch: (cause) => toBrowserError("执行页面脚本失败", cause),
        });
        summary = `页面脚本执行结果：${String(evalRes).slice(0, 160)}`;
      }

      yield* Effect.promise(() => page.waitForTimeout(350));
      yield* pruneOldScreenshots({ fs, path, screenshotsDir }).pipe(Effect.ignore);
      const snapshot = yield* Effect.tryPromise({
        try: () => captureSnapshotFromPage(page, true),
        catch: (cause) => toBrowserError("获取操作后页面快照失败", cause),
      });
      return { summary, snapshot };
    },
    semaphore.withPermits(1),
  );

  return PivotBrowserControlService.of({
    isAvailable,
    getBackend,
    openAndRead,
    act,
  });
});

export const PivotBrowserControlServiceLive = Layer.effect(
  PivotBrowserControlService,
  makePivotBrowserControlServiceWithConfig(),
);
