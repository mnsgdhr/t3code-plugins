// @effect-diagnostics nodeBuiltinImport:off -- Uses node:fs/promises in test cleanup.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { afterEach, describe, expect, it } from "@effect/vitest";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { PivotAssistantStoreLive } from "./PivotAssistantStore.ts";
import {
  makePivotBrowserControlServiceWithConfig,
  PivotBrowserControlService,
} from "./PivotBrowserControlService.ts";
import {
  makePivotComputerUseServiceWithConfig,
  PivotComputerUseService,
} from "./PivotComputerUseService.ts";
import {
  makePivotAssistantServiceWithConfig,
  PivotAssistantService,
} from "./PivotAssistantService.ts";
import { PivotConnectorStoreLive } from "./PivotConnectorStore.ts";
import { encodeMimeEmail } from "./PivotGoogleClient.ts";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("PivotAssistantService & Google Workspace Connector", () => {
  const createdTempDirs: string[] = [];

  afterEach(async () => {
    const fs = await import("node:fs/promises");
    for (const dir of createdTempDirs.splice(0, createdTempDirs.length)) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  function makeTestLayer(fetchImpl: typeof globalThis.fetch) {
    const remoteLaunched: Array<{ environmentId: string; projectId: string; title: string }> = [];
    const envA = EnvironmentId.make("env-local-a");
    const envB = EnvironmentId.make("env-remote-b");

    const mockEnv = Layer.succeed(ServerEnvironment.ServerEnvironment, {
      getEnvironmentId: Effect.succeed(envA),
      getDescriptor: Effect.succeed({
        environmentId: envA,
        label: "Demo 的MacBook Pro",
        platform: { os: "darwin", arch: "arm64" },
      } as unknown as ServerEnvironment.ServerEnvironment["Service"] extends {
        readonly getDescriptor: Effect.Effect<infer D>;
      }
        ? D
        : never),
    } as ServerEnvironment.ServerEnvironment["Service"]);

    const mockProjects = Layer.mock(ProjectService.ProjectService)({
      listPage: () =>
        Effect.succeed({
          projects: [
            {
              id: ProjectId.make("proj-local-pivot"),
              title: "pivot",
              workspaceRoot: "/workspace/pivot",
              archivedAt: null,
            } as never,
          ],
          nextCursor: null,
        }),
    });

    const mockPeerLinks = Layer.mock(PeerLinks.PeerLinks)({
      list: Effect.succeed([
        {
          environmentId: envB,
          label: "远程节点 B (Demo)",
          urls: ["http://127.0.0.1:13774"],
          access: "full",
          status: "reachable",
        } as never,
      ]),
    });

    const mockPeerMcp = Layer.mock(PeerMcpClient.PeerMcpClient)({
      call: ((input: {
        readonly environmentId: EnvironmentId;
        readonly tool: string;
        readonly arguments: Record<string, unknown>;
      }) => {
        if (input.tool === "t3_project_list") {
          return Effect.succeed({
            projects: [
              {
                id: ProjectId.make("proj-b-server"),
                title: "server",
                workspaceRoot: "/workspace/server",
                archivedAt: null,
              },
            ],
          } as never);
        }
        if (input.tool === "t3_thread_launch") {
          remoteLaunched.push({
            environmentId: String(input.environmentId),
            projectId: String(input.arguments.projectId ?? ""),
            title: String(input.arguments.title ?? ""),
          });
          return Effect.succeed({
            threadId: ThreadId.make("thread-b-999"),
            projectId: ProjectId.make(String(input.arguments.projectId ?? "")),
          } as never);
        }
        return Effect.succeed({} as never);
      }) as PeerMcpClient.PeerMcpClient["Service"]["call"],
    });

    const serviceLayer = Layer.effect(
      PivotAssistantService,
      makePivotAssistantServiceWithConfig({ fetchImpl }),
    ).pipe(
      Layer.provide(
        Layer.mergeAll(
          PivotConnectorStoreLive,
          PivotAssistantStoreLive,
          mockEnv,
          mockProjects,
          mockPeerLinks,
          mockPeerMcp,
        ),
      ),
      Layer.provideMerge(
        ServerConfig.layerTest(process.cwd(), { prefix: "t3-pivot-assistant-test-" }),
      ),
      Layer.provideMerge(NodeServices.layer),
    );

    return { layer: serviceLayer, remoteLaunched, envB };
  }

  it("encodes UTF-8 MIME email subjects cleanly without mojibake", () => {
    const raw = encodeMimeEmail({
      to: "alice@example.com",
      subject: "周报：Pivot 个人助理测试",
      body: "你好，这是一封测试邮件。",
    });
    const decoded = Buffer.from(raw, "base64url").toString("utf8");
    expect(decoded).toContain("To: alice@example.com");
    expect(decoded).toContain("=?UTF-8?B?");
    expect(decoded).toContain(Buffer.from("周报：Pivot 个人助理测试", "utf8").toString("base64"));
  });

  it.effect(
    "handles Google OAuth PKCE flow, token refresh, Gmail read, and remote task dispatch",
    () => {
      const calls: string[] = [];
      const mockFetch: typeof globalThis.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        calls.push(`${init?.method ?? "GET"} ${url}`);

        if (url === "https://oauth2.googleapis.com/token") {
          const bodyText = String(init?.body ?? "");
          if (bodyText.includes("grant_type=refresh_token")) {
            return jsonResponse({
              access_token: "ya29.refreshed-token",
              expires_in: 3600,
            });
          }
          return jsonResponse({
            access_token: "ya29.initial-token",
            refresh_token: "1//refresh-secret",
            expires_in: 10, // force near-expiry so subsequent read triggers auto-refresh!
            scope: "openid email https://www.googleapis.com/auth/gmail.readonly",
          });
        }

        if (url === "https://www.googleapis.com/oauth2/v2/userinfo") {
          return jsonResponse({
            email: "demo@example.com",
            name: "Demo User",
          });
        }

        if (url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/messages?")) {
          return jsonResponse({
            messages: [{ id: "m-1", threadId: "th-1" }],
          });
        }

        if (url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/messages/m-1")) {
          return jsonResponse({
            id: "m-1",
            threadId: "th-1",
            snippet: "请查收本周数据指标摘要",
            labelIds: ["UNREAD", "INBOX"],
            payload: {
              headers: [
                { name: "From", value: "boss@example.com" },
                { name: "Subject", value: "本周项目进度汇报" },
                { name: "Date", value: "Fri, 28 Nov 2026 09:00:00 +0800" },
              ],
            },
          });
        }

        if (url.startsWith("https://www.googleapis.com/calendar/v3/calendars/primary/events")) {
          return jsonResponse({ items: [] });
        }
        if (url.startsWith("https://www.googleapis.com/drive/v3/files")) {
          return jsonResponse({ files: [] });
        }

        return jsonResponse({ error: `Unexpected URL: ${url}` }, 404);
      };

      const { layer, remoteLaunched } = makeTestLayer(mockFetch);

      return Effect.gen(function* () {
        const cfg = yield* ServerConfig.ServerConfig;
        createdTempDirs.push(cfg.baseDir);
        const assistant = yield* PivotAssistantService;

        // 1. Save OAuth Client credentials (masked in safe snapshot)
        const savedState = yield* assistant.saveGoogleConfig({
          clientId: "1234567890-abcdefg.apps.googleusercontent.com",
          clientSecret: "GOCSPX-super-secret-value",
          origin: "http://localhost:5733",
        });
        expect(savedState.hasClientId).toBe(true);
        expect(savedState.hasClientSecret).toBe(true);
        expect(savedState.clientIdMasked).toBe("12345678...nt.com");
        expect(JSON.stringify(savedState)).not.toContain("GOCSPX-super-secret-value");

        // 2. Start OAuth & complete callback
        const started = yield* assistant.startGoogleOAuth({ origin: "http://localhost:5733" });
        expect(started.authUrl).toContain("accounts.google.com/o/oauth2/v2/auth");
        expect(started.authUrl).toContain("code_challenge_method=S256");

        const cb = yield* assistant.handleGoogleOAuthCallback({
          code: "auth-code-123",
          state: started.state,
        });
        expect(cb.ok).toBe(true);
        expect(cb.email).toBe("demo@example.com");

        // 3. Ask assistant to read unread Gmail (triggers auto-refresh due to expires_in=10s)
        const afterEmail = yield* assistant.sendMessage({
          text: "帮我看看最近的未读 Gmail 邮件",
          origin: "http://localhost:5733",
        });
        expect(calls.some((c) => c.includes("https://oauth2.googleapis.com/token"))).toBe(true);
        const lastEmailMsg = afterEmail.messages.at(-1)!;
        expect(lastEmailMsg.cards.some((c) => c.kind === "emails")).toBe(true);
        expect(lastEmailMsg.cards[0]!.emails![0]!.subject).toBe("本周项目进度汇报");

        // 4. Ask assistant to dispatch a task to remote Node-B (requires user confirmation)
        const afterDispatchAsk = yield* assistant.sendMessage({
          text: "让远程节点 B 的 server 项目检查一下健康状态",
          origin: "http://localhost:5733",
        });
        const pendingMsg = afterDispatchAsk.messages.at(-1)!;
        expect(pendingMsg.actions).toHaveLength(1);
        expect(pendingMsg.actions[0]!.kind).toBe("device_dispatch_task");
        expect(pendingMsg.actions[0]!.status).toBe("pending");

        // 5. Approve dispatch action and verify PeerMcpClient launches remote thread
        const afterApprove = yield* assistant.resolveAction({
          messageId: pendingMsg.id,
          actionId: pendingMsg.actions[0]!.id,
          decision: "approve",
          origin: "http://localhost:5733",
        });
        const approvedMsg = afterApprove.messages.at(-1)!;
        expect(approvedMsg.actions[0]!.status).toBe("executed");
        expect(approvedMsg.actions[0]!.resultThreadId).toBe("thread-b-999");
        expect(remoteLaunched).toHaveLength(1);
        expect(remoteLaunched[0]!.projectId).toBe("proj-b-server");
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect(
    "attaches a clickable connector_setup card when asking for Gmail before Google is connected",
    () => {
      const mockFetch: typeof globalThis.fetch = async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        return jsonResponse({ error: `Unexpected URL: ${url}` }, 404);
      };

      const { layer } = makeTestLayer(mockFetch);

      return Effect.gen(function* () {
        const cfg = yield* ServerConfig.ServerConfig;
        createdTempDirs.push(cfg.baseDir);
        const assistant = yield* PivotAssistantService;

        // 1. Disconnected & without clientId -> canStartOAuthDirectly should be false
        const firstSnapshot = yield* assistant.sendMessage({
          text: "帮我看看最近的未读 Gmail 邮件",
          origin: "http://localhost:5733",
        });
        const firstReply = firstSnapshot.messages.at(-1)!;
        const firstSetupCard = firstReply.cards.find((c) => c.kind === "connector_setup");
        expect(firstSetupCard).toBeDefined();
        expect(firstSetupCard?.connectorSetup?.connectorId).toBe("google");
        expect(firstSetupCard?.connectorSetup?.targetPath).toBe("/assistant?tab=connectors");
        expect(firstSetupCard?.connectorSetup?.canStartOAuthDirectly).toBe(false);
        expect(firstSetupCard?.connectorSetup?.steps?.length).toBeGreaterThanOrEqual(3);
        expect(firstSetupCard?.connectorSetup?.usageExamples?.length).toBeGreaterThanOrEqual(3);

        // 2. Save clientId (still disconnected) -> canStartOAuthDirectly becomes true
        yield* assistant.saveGoogleConfig({
          clientId: "9999999999-test.apps.googleusercontent.com",
          origin: "http://localhost:5733",
        });
        const secondSnapshot = yield* assistant.sendMessage({
          text: "列出我的 Gmail 邮件",
          origin: "http://localhost:5733",
        });
        const secondReply = secondSnapshot.messages.at(-1)!;
        const secondSetupCard = secondReply.cards.find((c) => c.kind === "connector_setup");
        expect(secondSetupCard).toBeDefined();
        expect(secondSetupCard?.connectorSetup?.canStartOAuthDirectly).toBe(true);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect(
    "supports Composio API key validation, 1-click connect link, sync, and Gmail read fallback",
    () => {
      const mockFetch: typeof globalThis.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";

        if (
          url.startsWith("https://backend.composio.dev/api/v3/connected_accounts?") &&
          method === "GET"
        ) {
          return jsonResponse({
            items: [
              {
                id: "ca_gmail_123",
                status: "ACTIVE",
                toolkit: { slug: "gmail" },
                data: { email: "composio@example.com" },
              },
            ],
          });
        }
        if (
          url.startsWith("https://backend.composio.dev/api/v3/auth_configs?") &&
          method === "GET"
        ) {
          return jsonResponse({ items: [] });
        }
        if (url === "https://backend.composio.dev/api/v3/auth_configs" && method === "POST") {
          return jsonResponse({ auth_config: { id: "ac_gmail_managed" } });
        }
        if (
          url === "https://backend.composio.dev/api/v3/connected_accounts/link" &&
          method === "POST"
        ) {
          return jsonResponse({
            id: "ca_gmail_123",
            redirect_url: "https://backend.composio.dev/oauth/mock-authorize?app=gmail",
          });
        }
        if (
          url === "https://backend.composio.dev/api/v3/tools/execute/GMAIL_FETCH_EMAILS" &&
          method === "POST"
        ) {
          return jsonResponse({
            successful: true,
            data: {
              messages: [
                {
                  messageId: "comp-m-1",
                  threadId: "comp-th-1",
                  sender: "orca@example.com",
                  subject: "Composio 免配置邮件同步成功",
                  messageTimestamp: "2026-11-28T06:00:00Z",
                  preview: "通过 Composio 一键拉取的正文摘要",
                  labelIds: ["UNREAD"],
                },
              ],
            },
          });
        }

        return jsonResponse({ error: `Unexpected URL: ${method} ${url}` }, 404);
      };

      const { layer } = makeTestLayer(mockFetch);

      return Effect.gen(function* () {
        const cfg = yield* ServerConfig.ServerConfig;
        createdTempDirs.push(cfg.baseDir);
        const assistant = yield* PivotAssistantService;

        // 1. Save Composio API key & validate connected accounts
        const state = yield* assistant.saveComposioKey({
          apiKey: "ak_test_" + "x".repeat(16) + "123456",
          origin: "http://localhost:5733",
        });
        expect(state.configured).toBe(true);
        expect(state.apiKeyMasked).toBe("ak_test_...123456");
        expect(JSON.stringify(state)).not.toContain("ak_test_" + "x".repeat(16) + "123456");

        // 2. Start 1-click connect for Gmail
        const link = yield* assistant.startComposioConnect({
          app: "gmail",
          origin: "http://localhost:5733",
        });
        expect(link.authUrl).toContain("backend.composio.dev/oauth/mock-authorize");

        // 3. Send message asking for unread Gmail -> seamlessly executes via Composio!
        const snap = yield* assistant.sendMessage({
          text: "帮我看看最近的未读 Gmail 邮件",
          origin: "http://localhost:5733",
        });
        const reply = snap.messages.at(-1)!;
        const emailsCard = reply.cards.find((c) => c.kind === "emails");
        expect(emailsCard).toBeDefined();
        expect(emailsCard?.emails?.[0]?.subject).toBe("Composio 免配置邮件同步成功");
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("plans and executes Bot browser automation and macOS computer use actions", () => {
    const openedApps: string[] = [];
    const mockBrowserLayer = Layer.effect(
      PivotBrowserControlService,
      makePivotBrowserControlServiceWithConfig({
        driver: {
          isAvailable: async () => true,
          openAndRead: async (input) => ({
            url: input.url,
            title: "Pivot T3 Live Page",
            textExcerpt: "Welcome to Pivot T3 Workbench",
            elements: [
              {
                tag: "button",
                text: "打开设置",
                selector: "button[data-testid='open-settings']",
              },
            ],
            screenshotUrl: "/api/pivot/assistant/screenshots/mock-browser.png",
          }),
          act: async (input) => ({
            summary: `Executed ${input.action} on ${input.url ?? input.selector ?? "page"}`,
            snapshot: {
              url: input.url ?? "http://localhost:5733/",
              title: "After Browser Action",
              textExcerpt: "Updated state",
              elements: [],
              screenshotUrl: "/api/pivot/assistant/screenshots/mock-browser-after.png",
            },
          }),
        },
      }),
    );

    const mockComputerLayer = Layer.effect(
      PivotComputerUseService,
      makePivotComputerUseServiceWithConfig({
        driver: {
          getStatus: async () => ({
            supported: true,
            accessibilityGranted: true,
            screenRecordingGranted: true,
          }),
          listWindows: async () => [
            {
              windowId: 101,
              app: "Finder",
              title: "桌面",
              pid: 412,
              isFrontmost: true,
              bounds: { x: 0, y: 25, width: 1200, height: 800 },
            },
          ],
          snapshot: async () => ({
            activeApp: "Finder",
            accessibilityGranted: true,
            screenRecordingGranted: true,
            elements: [
              { role: "AXButton", title: "新建文件夹", x: 120, y: 80, width: 90, height: 24 },
            ],
          }),
          screenshot: async () => ({
            app: "Finder",
            windowTitle: "桌面",
            width: 1200,
            height: 800,
          }),
          act: async (input) => {
            if (input.app) openedApps.push(input.app);
            return { ok: true, summary: `已执行桌面操作 ${input.action} (${input.app ?? ""})` };
          },
        },
      }),
    );

    const base = makeTestLayer(async () => jsonResponse({}));
    const browserAndComputerLayer = Layer.mergeAll(mockBrowserLayer, mockComputerLayer).pipe(
      Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-pivot-browser-test-" })),
      Layer.provide(NodeServices.layer),
    );
    const fullLayer = base.layer.pipe(Layer.provide(browserAndComputerLayer));

    return Effect.gen(function* () {
      const assistant = yield* PivotAssistantService;

      // 1. Capabilities should report both browserReady and computerUseReady
      const initialSnap = yield* assistant.getSnapshot({});
      expect(initialSnap.capabilities?.browserReady).toBe(true);
      expect(initialSnap.capabilities?.computerUseReady).toBe(true);

      // 2. Browser open + read + screenshot
      const browserSnap = yield* assistant.sendMessage({
        text: "打开 http://localhost:5733/ 帮我读取页面内容并截图",
      });
      const browserReply = browserSnap.messages.at(-1)!;
      const browserCard = browserReply.cards.find((c) => c.kind === "browser_snapshot");
      expect(browserCard?.browserSnapshot?.title).toBe("Pivot T3 Live Page");
      expect(browserCard?.browserSnapshot?.screenshotUrl).toBe(
        "/api/pivot/assistant/screenshots/mock-browser.png",
      );

      // 3. Computer use list windows
      const windowsSnap = yield* assistant.sendMessage({
        text: "查看当前 Mac 上打开了哪些桌面软件窗口",
      });
      const windowsReply = windowsSnap.messages.at(-1)!;
      const computerCard = windowsReply.cards.find((c) => c.kind === "computer_snapshot");
      expect(computerCard?.computerSnapshot?.windows.length).toBe(1);
      expect(computerCard?.computerSnapshot?.windows[0]?.app).toBe("Finder");

      // 4. Computer use action proposal & approve
      const actSnap = yield* assistant.sendMessage({
        text: "在 Mac 上打开计算器",
      });
      const actReply = actSnap.messages.at(-1)!;
      const computerAction = actReply.actions.find((a) => a.kind === "computer_act");
      expect(computerAction).toBeDefined();
      expect(computerAction?.status).toBe("pending");

      const approvedSnap = yield* assistant.resolveAction({
        messageId: actReply.id,
        actionId: computerAction!.id,
        decision: "approve",
      });
      const resolvedMsg = approvedSnap.messages.find((m) => m.id === actReply.id)!;
      const resolvedAction = resolvedMsg.actions.find((a) => a.id === computerAction!.id)!;
      expect(resolvedAction.status).toBe("executed");
      expect(openedApps).toContain("Calculator");
    }).pipe(Effect.provide(fullLayer));
  });

  it.effect(
    "persists user attachments with preview and honors full-access runtimeMode auto-execution",
    () => {
      const openedApps: string[] = [];
      const mockComputerLayer = Layer.effect(
        PivotComputerUseService,
        makePivotComputerUseServiceWithConfig({
          driver: {
            getStatus: async () => ({
              supported: true,
              accessibilityGranted: true,
              screenRecordingGranted: true,
            }),
            listWindows: async () => [],
            snapshot: async () => ({
              activeApp: "Calculator",
              accessibilityGranted: true,
              screenRecordingGranted: true,
              elements: [],
            }),
            screenshot: async () => ({
              app: "Calculator",
              windowTitle: "Calculator",
              width: 320,
              height: 400,
            }),
            act: async (input) => {
              if (input.app) openedApps.push(input.app);
              return { ok: true, summary: `已打开 ${input.app ?? "app"}` };
            },
          },
        }),
      );

      const base = makeTestLayer(async () => jsonResponse({}));
      const fullLayer = base.layer.pipe(
        Layer.provide(
          mockComputerLayer.pipe(
            Layer.provide(
              ServerConfig.layerTest(process.cwd(), { prefix: "t3-pivot-att-comp-test-" }),
            ),
            Layer.provide(NodeServices.layer),
          ),
        ),
      );

      return Effect.gen(function* () {
        const assistant = yield* PivotAssistantService;

        // 1. Attachment-only + text file attachment persistence
        const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        const noteBytes = Buffer.from("hello pivot bot notes\nline 2", "utf8");
        const attSnap = yield* assistant.sendMessage({
          text: "",
          attachments: [
            {
              name: "sketch.png",
              mimeType: "image/png",
              dataBase64: pngBytes.toString("base64"),
              sizeBytes: pngBytes.byteLength,
            },
            {
              name: "notes.txt",
              mimeType: "text/plain",
              dataBase64: noteBytes.toString("base64"),
              sizeBytes: noteBytes.byteLength,
            },
          ],
        });
        const userMsg = attSnap.messages.find((m) => m.role === "user")!;
        expect(userMsg.attachments).toHaveLength(2);
        expect(userMsg.attachments?.[0]?.kind).toBe("image");
        expect(userMsg.attachments?.[0]?.url).toMatch(
          /^\/api\/pivot\/assistant\/attachments\/att-.*\.png$/,
        );
        expect(userMsg.attachments?.[1]?.kind).toBe("file");
        expect(userMsg.attachments?.[1]?.textPreview).toContain("hello pivot bot notes");

        // 2. runtimeMode: "full-access" auto-executes computer_act immediately
        const execSnap = yield* assistant.sendMessage({
          text: "在 Mac 上打开计算器",
          runtimeMode: "full-access",
        });
        const botMsg = execSnap.messages.at(-1)!;
        const computerAction = botMsg.actions.find((a) => a.kind === "computer_act");
        expect(computerAction).toBeDefined();
        expect(computerAction?.status).toBe("executed");
        expect(openedApps).toContain("Calculator");
      }).pipe(Effect.provide(fullLayer));
    },
  );

  it.effect(
    "lists github in connectors catalog and attaches github setup wizard when requested",
    () => {
      const { layer } = makeTestLayer(async () => jsonResponse({}));
      return Effect.gen(function* () {
        const assistant = yield* PivotAssistantService;
        const catalog = yield* assistant.listConnectors({});
        const githubItem = catalog.connectors.find((c) => c.id === "github");
        expect(githubItem).toBeDefined();
        expect(githubItem?.name).toBe("GitHub");

        const snap = yield* assistant.sendMessage({
          text: "帮我添加并配置 GitHub 应用连接器，给我分步操作指引",
        });
        const reply = snap.messages.at(-1)!;
        const setupCard = reply.cards.find((c) => c.kind === "connector_setup");
        expect(setupCard?.connectorSetup?.connectorId).toBe("github");
        expect(setupCard?.connectorSetup?.recommendedApp).toBe("github");
      }).pipe(Effect.provide(layer));
    },
  );
});
