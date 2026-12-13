import {
  type ModelSelection,
  PivotAssistantError,
  type PivotAssistantActionProposal,
  type PivotAssistantAttachment,
  type PivotAssistantCard,
  type PivotAssistantClearInput,
  type PivotAssistantComputerElement,
  type PivotAssistantDeviceSummary,
  type PivotAssistantMessage,
  type PivotAssistantResolveActionInput,
  type PivotAssistantSendInput,
  type PivotAssistantSnapshot,
  type PivotAssistantSnapshotInput,
  type PivotComposioConnectorState,
  type PivotComposioDisconnectInput,
  type PivotComposioSaveKeyInput,
  type PivotComposioStartConnectInput,
  type PivotComposioStartConnectResult,
  type PivotComposioSyncInput,
  type PivotConnectorsListInput,
  type PivotConnectorsListResult,
  type PivotGoogleCalendarEvent,
  type PivotGoogleConnectorState,
  type PivotGoogleConnectTokenInput,
  type PivotGoogleDisconnectInput,
  type PivotGoogleDriveFile,
  type PivotGoogleEmailSummary,
  type PivotGoogleSaveConfigInput,
  type PivotGoogleStartOAuthInput,
  type PivotGoogleStartOAuthResult,
  type PivotGoogleTestResult,
  Project,
  isProviderAvailable,
  isProviderTextGenerationCapable,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as AssetSigner from "../assets/AssetSigner.ts";
import * as ServerConfig from "../config.ts";
import { reSignPivotAssetUrl } from "./PivotAssistantHttp.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { PivotAssistantStore } from "./PivotAssistantStore.ts";
import { PivotBrowserControlService } from "./PivotBrowserControlService.ts";
import { PivotComputerUseService } from "./PivotComputerUseService.ts";
import {
  PivotConnectorStore,
  toSafeComposioConnectorState,
  toSafeGoogleConnectorState,
} from "./PivotConnectorStore.ts";
import {
  listCalendarViaComposio,
  listGmailViaComposio,
  searchDriveViaComposio,
} from "./PivotComposioClient.ts";
import {
  type FetchLike,
  listCalendarEvents,
  listGmailMessages,
  searchDriveFiles,
} from "./PivotGoogleClient.ts";
import { getSmartRouterQuotaCooldown } from "./SmartRouterQuotaTracker.ts";
import { RouterEvalService } from "./RouterEvalService.ts";
import {
  extractGlobalSmartRouterPolicy,
  isSmartRouterInstanceId,
  recordManualSelectionShadow,
  resolveSmartRouterSelectionWithEval,
} from "./SmartRouterResolver.ts";
import { makePivotAssistantConnectors } from "./PivotAssistantConnectors.ts";
import { makePivotAssistantExecutor } from "./PivotAssistantExecutor.ts";
import {
  decodeBase64Payload,
  detectRecommendedApp,
  findComposioAppConnection,
  isTextLikeAttachment,
  makeId,
  makePivotAssistantPlanner,
  MAX_ASSISTANT_ATTACHMENT_BYTES,
  MAX_ASSISTANT_ATTACHMENTS,
  MAX_ASSISTANT_TEXT_PREVIEW_CHARS,
  mentionsGitHub,
  mentionsGoogleWorkspace,
  mentionsNotion,
  mentionsStripe,
  nowIsoString,
  replyAlreadyMentionsDisconnected,
  sanitizeAttachmentExt,
  scoreAssistantModel,
  shouldAutoExecuteProposal,
  toAssistantError,
  wantsConnectorSetupGuide,
} from "./PivotAssistantPlanner.ts";

const isPivotAssistantError = Schema.is(PivotAssistantError);

export interface PivotAssistantServiceConfig {
  readonly fetchImpl?: FetchLike | undefined;
}

export interface PivotAssistantServiceShape {
  readonly getSnapshot: (
    input: PivotAssistantSnapshotInput,
  ) => Effect.Effect<PivotAssistantSnapshot, PivotAssistantError>;
  readonly sendMessage: (
    input: PivotAssistantSendInput,
  ) => Effect.Effect<PivotAssistantSnapshot, PivotAssistantError>;
  readonly resolveAction: (
    input: PivotAssistantResolveActionInput,
  ) => Effect.Effect<PivotAssistantSnapshot, PivotAssistantError>;
  readonly clearMessages: (
    input: PivotAssistantClearInput,
  ) => Effect.Effect<PivotAssistantSnapshot, PivotAssistantError>;
  readonly listConnectors: (
    input: PivotConnectorsListInput,
  ) => Effect.Effect<PivotConnectorsListResult, PivotAssistantError>;
  readonly saveGoogleConfig: (
    input: PivotGoogleSaveConfigInput,
  ) => Effect.Effect<PivotGoogleConnectorState, PivotAssistantError>;
  readonly startGoogleOAuth: (
    input: PivotGoogleStartOAuthInput,
  ) => Effect.Effect<PivotGoogleStartOAuthResult, PivotAssistantError>;
  readonly handleGoogleOAuthCallback: (input: {
    readonly code?: string | undefined;
    readonly state?: string | undefined;
    readonly error?: string | undefined;
  }) => Effect.Effect<
    { readonly ok: boolean; readonly email: string | null; readonly error: string | null },
    never
  >;
  readonly connectGoogleToken: (
    input: PivotGoogleConnectTokenInput,
  ) => Effect.Effect<PivotGoogleConnectorState, PivotAssistantError>;
  readonly testGoogleConnection: () => Effect.Effect<PivotGoogleTestResult, PivotAssistantError>;
  readonly disconnectGoogle: (
    input: PivotGoogleDisconnectInput,
  ) => Effect.Effect<PivotGoogleConnectorState, PivotAssistantError>;
  readonly saveComposioKey: (
    input: PivotComposioSaveKeyInput,
  ) => Effect.Effect<PivotComposioConnectorState, PivotAssistantError>;
  readonly startComposioConnect: (
    input: PivotComposioStartConnectInput,
  ) => Effect.Effect<PivotComposioStartConnectResult, PivotAssistantError>;
  readonly handleComposioOAuthCallback: (input: {
    readonly app?: string | null | undefined;
    readonly state?: string | null | undefined;
  }) => Effect.Effect<
    { readonly ok: boolean; readonly app: string | null; readonly error: string | null },
    never
  >;
  readonly syncComposioConnections: (
    input: PivotComposioSyncInput,
  ) => Effect.Effect<PivotComposioConnectorState, PivotAssistantError>;
  readonly disconnectComposio: (
    input: PivotComposioDisconnectInput,
  ) => Effect.Effect<PivotComposioConnectorState, PivotAssistantError>;
}

export class PivotAssistantService extends Context.Service<
  PivotAssistantService,
  PivotAssistantServiceShape
>()("t3/pivot/PivotAssistantService") {}

const PeerProjectListResultSchema = Schema.Struct({
  projects: Schema.Array(Project),
});

export const makePivotAssistantServiceWithConfig = Effect.fn("PivotAssistantService.make")(
  function* (config?: PivotAssistantServiceConfig) {
    const fetchImpl = config?.fetchImpl ?? globalThis.fetch;
    const serverConfig = yield* ServerConfig.ServerConfig;
    const connectorStore = yield* PivotConnectorStore;
    const assistantStore = yield* PivotAssistantStore;

    const maybeEnv = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironment);
    const maybeProjects = yield* Effect.serviceOption(ProjectService.ProjectService);
    const maybeLaunches = yield* Effect.serviceOption(ThreadLaunch.ThreadLaunchService);
    const maybeProviders = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
    const maybeProviderInstances = yield* Effect.serviceOption(
      ProviderInstanceRegistry.ProviderInstanceRegistry,
    );
    const maybeSettings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
    const maybeFs = yield* Effect.serviceOption(FileSystem.FileSystem);
    const maybePath = yield* Effect.serviceOption(Path.Path);
    const maybePeerLinks = yield* Effect.serviceOption(PeerLinks.PeerLinks);
    const maybePeerMcp = yield* Effect.serviceOption(PeerMcpClient.PeerMcpClient);
    const maybeTextGeneration = yield* Effect.serviceOption(TextGeneration.TextGeneration);
    const maybeBrowserControl = yield* Effect.serviceOption(PivotBrowserControlService);
    const maybeComputerUse = yield* Effect.serviceOption(PivotComputerUseService);
    const maybeRouterEval = yield* Effect.serviceOption(RouterEvalService);
    const maybeAssetSigner = yield* Effect.serviceOption(AssetSigner.AssetSigner);
    const chatMutex = yield* Semaphore.make(1);
    const inFlightActionIds = new Set<string>();

    const validateSafeOrigin = (origin?: string): string | undefined => {
      const trimmed = origin?.trim();
      if (!trimmed) return undefined;
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          throw new PivotAssistantError({ message: "Origin 必须为 http 或 https 地址。" });
        }
        return parsed.origin;
      } catch (err) {
        if (isPivotAssistantError(err)) throw err;
        throw new PivotAssistantError({ message: "无效的 Origin 地址。" });
      }
    };

    const {
      buildConnectorsCatalog,
      getValidGoogleAccessToken,
      listConnectors,
      saveGoogleConfig,
      startGoogleOAuth,
      handleGoogleOAuthCallback,
      connectGoogleToken,
      testGoogleConnection,
      disconnectGoogle,
      saveComposioKey,
      startComposioConnect,
      handleComposioOAuthCallback,
      syncComposioConnections,
      disconnectComposio,
    } = makePivotAssistantConnectors({
      fetchImpl,
      connectorStore,
      validateSafeOrigin,
    });

    const listDevicesWithProjects = Effect.fn("PivotAssistantService.listDevicesWithProjects")(
      function* () {
        const devices: PivotAssistantDeviceSummary[] = [];

        const localDescriptor = Option.isSome(maybeEnv)
          ? yield* maybeEnv.value.getDescriptor.pipe(Effect.orElseSucceed(() => null))
          : null;
        const localProjectsResult = Option.isSome(maybeProjects)
          ? yield* maybeProjects.value
              .listPage({ cursor: 0, limit: 100 })
              .pipe(Effect.orElseSucceed(() => ({ projects: [], nextCursor: null })))
          : { projects: [], nextCursor: null };

        if (localDescriptor) {
          devices.push({
            environmentId: String(localDescriptor.environmentId),
            label: localDescriptor.label,
            isPrimary: true,
            connected: true,
            projects: localProjectsResult.projects
              .filter((p) => !p.archivedAt)
              .map((p) => ({
                id: String(p.id),
                title: p.title,
                workspaceRoot: p.workspaceRoot,
              })),
          });
        }

        if (Option.isSome(maybePeerLinks)) {
          const links = yield* maybePeerLinks.value.list.pipe(Effect.orElseSucceed(() => []));
          for (const link of links) {
            let remoteProjects: readonly Project[] = [];
            const isConnected = link.status === "reachable";
            if (isConnected && Option.isSome(maybePeerMcp)) {
              const queried = yield* maybePeerMcp.value
                .call({
                  environmentId: link.environmentId,
                  tool: "t3_project_list",
                  arguments: { limit: 50 },
                  limits: { runtimeMode: "approval-required", interactionMode: "default" },
                  success: PeerProjectListResultSchema,
                })
                .pipe(
                  Effect.timeoutOption("4 seconds"),
                  Effect.orElseSucceed(() => Option.none()),
                );
              if (Option.isSome(queried)) {
                remoteProjects = queried.value.projects;
              }
            }
            devices.push({
              environmentId: String(link.environmentId),
              label: link.label,
              isPrimary: false,
              connected: isConnected,
              projects: remoteProjects
                .filter((p) => !p.archivedAt)
                .map((p) => ({
                  id: String(p.id),
                  title: p.title,
                  workspaceRoot: p.workspaceRoot,
                })),
            });
          }
        }

        return devices;
      },
    );

    const resolveDefaultAgentLabelAndCandidates = Effect.fn(
      "PivotAssistantService.resolveDefaultAgentLabelAndCandidates",
    )(function* () {
      if (Option.isNone(maybeProviderInstances)) {
        return {
          defaultAgentLabel: null as string | null,
          candidates: [] as Array<{
            readonly modelSelection: ModelSelection;
            readonly agentLabel: string;
            readonly providerId: string;
            readonly driver: string;
            readonly modelSlug: string;
            readonly exhausted: boolean;
          }>,
        };
      }

      const instances = yield* maybeProviderInstances.value.listInstances;
      const snapshots = yield* Effect.forEach(
        instances,
        (instance) => instance.snapshot.getSnapshot,
        { concurrency: "unbounded" },
      );
      const readyProviders = snapshots.filter(
        (snap) =>
          snap.enabled &&
          snap.installed &&
          snap.auth.status !== "unauthenticated" &&
          snap.status !== "error" &&
          isProviderAvailable(snap) &&
          isProviderTextGenerationCapable(snap) &&
          snap.models.some((m) => m.supportsTextGeneration !== false),
      );
      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      const serverSettings = Option.isSome(maybeSettings)
        ? yield* maybeSettings.value.getSettings.pipe(Effect.orElseSucceed(() => null))
        : null;
      const routingPolicy = extractGlobalSmartRouterPolicy(serverSettings);

      const toCandidate = (
        provider: (typeof readyProviders)[number],
        model: (typeof readyProviders)[number]["models"][number],
      ) => {
        const providerName = provider.displayName || String(provider.driver);
        const quota = getSmartRouterQuotaCooldown(provider, model.slug, nowMs);
        return {
          modelSelection: {
            instanceId: provider.instanceId,
            model: model.slug,
          } satisfies ModelSelection,
          agentLabel: `${providerName} · ${model.name || model.slug}`,
          providerId: String(provider.instanceId),
          driver: String(provider.driver),
          modelSlug: model.slug,
          exhausted: quota.exhausted,
        };
      };

      const ordered: Array<ReturnType<typeof toCandidate>> = [];
      const seen = new Set<string>();
      const pushUnique = (cand: ReturnType<typeof toCandidate>) => {
        const key = `${cand.providerId}::${cand.modelSlug}`;
        if (seen.has(key)) return;
        seen.add(key);
        ordered.push(cand);
      };

      if (routingPolicy?.enabled) {
        const targets = [
          routingPolicy.tiers.standard.primary,
          routingPolicy.tiers.hard.primary,
          routingPolicy.tiers.fast.primary,
          routingPolicy.tiers.standard.auxiliary,
          routingPolicy.tiers.hard.auxiliary,
        ];
        for (const target of targets) {
          if (!target) continue;
          const provider = readyProviders.find(
            (p) => String(p.instanceId) === target.providerInstanceId,
          );
          if (!provider) continue;
          const model = target.model
            ? provider.models.find(
                (m) => m.slug === target.model && m.supportsTextGeneration !== false,
              )
            : provider.models.find((m) => m.supportsTextGeneration !== false);
          if (model) pushUnique(toCandidate(provider, model));
        }
      }

      const fallbackScored = readyProviders
        .flatMap((provider) =>
          provider.models
            .filter((model) => model.supportsTextGeneration !== false)
            .map((model) => ({
              candidate: toCandidate(provider, model),
              score: scoreAssistantModel(
                model.slug,
                provider.displayName || String(provider.driver),
              ),
            })),
        )
        .toSorted((a, b) => {
          if (a.candidate.exhausted !== b.candidate.exhausted) {
            return a.candidate.exhausted ? 1 : -1;
          }
          return b.score - a.score;
        });
      for (const item of fallbackScored) {
        pushUnique(item.candidate);
      }

      const nonExhaustedFirst = [
        ...ordered.filter((c) => !c.exhausted),
        ...ordered.filter((c) => c.exhausted),
      ];

      return {
        defaultAgentLabel: nonExhaustedFirst[0]?.agentLabel ?? null,
        candidates: nonExhaustedFirst.slice(0, 3),
      };
    });

    const signMessagesForSnapshot = Effect.fn("PivotAssistantService.signMessagesForSnapshot")(
      function* (messages: ReadonlyArray<PivotAssistantMessage>) {
        if (Option.isNone(maybeAssetSigner)) return [...messages];
        return yield* Effect.forEach(messages, (msg) =>
          Effect.gen(function* () {
            const nextAttachments = msg.attachments
              ? yield* Effect.forEach(msg.attachments, (att) =>
                  Effect.map(reSignPivotAssetUrl(maybeAssetSigner, att.url), (url) => ({
                    ...att,
                    url,
                  })),
                )
              : undefined;
            const nextCards = yield* Effect.forEach(msg.cards, (card) =>
              Effect.gen(function* () {
                if (card.kind === "browser_snapshot" && card.browserSnapshot) {
                  const screenshotUrl = yield* reSignPivotAssetUrl(
                    maybeAssetSigner,
                    card.browserSnapshot.screenshotUrl,
                  );
                  return {
                    ...card,
                    browserSnapshot: { ...card.browserSnapshot, screenshotUrl },
                  };
                }
                if (card.kind === "computer_snapshot" && card.computerSnapshot) {
                  const screenshotUrl = yield* reSignPivotAssetUrl(
                    maybeAssetSigner,
                    card.computerSnapshot.screenshotUrl,
                  );
                  return {
                    ...card,
                    computerSnapshot: { ...card.computerSnapshot, screenshotUrl },
                  };
                }
                return card;
              }),
            );
            const nextActions = yield* Effect.forEach(msg.actions, (act) =>
              Effect.map(reSignPivotAssetUrl(maybeAssetSigner, act.resultUrl), (resultUrl) => ({
                ...act,
                resultUrl,
              })),
            );
            return {
              ...msg,
              ...(nextAttachments !== undefined ? { attachments: nextAttachments } : {}),
              cards: nextCards,
              actions: nextActions,
            };
          }),
        );
      },
    );

    const buildSnapshot = Effect.fn("PivotAssistantService.buildSnapshot")(function* (
      origin?: string,
    ) {
      const [
        rawMessages,
        devices,
        connectors,
        agentMeta,
        browserReady,
        browserBackend,
        computerStatus,
      ] = yield* Effect.all([
        assistantStore.listMessages(),
        listDevicesWithProjects(),
        buildConnectorsCatalog(origin),
        resolveDefaultAgentLabelAndCandidates(),
        Option.isSome(maybeBrowserControl)
          ? maybeBrowserControl.value.isAvailable
          : Effect.succeed(false),
        Option.isSome(maybeBrowserControl)
          ? maybeBrowserControl.value.getBackend
          : Effect.succeed(null),
        Option.isSome(maybeComputerUse)
          ? maybeComputerUse.value.getStatus()
          : Effect.succeed({
              supported: false,
              accessibilityGranted: false,
              screenRecordingGranted: false,
            }),
      ]);
      const messages = yield* signMessagesForSnapshot(rawMessages);
      return {
        messages,
        devices: [...devices],
        connectors: [...connectors],
        defaultAgentLabel: agentMeta.defaultAgentLabel,
        capabilities: {
          browserReady,
          browserBackend,
          computerUseReady: computerStatus.supported,
          accessibilityGranted: computerStatus.accessibilityGranted,
          screenRecordingGranted: computerStatus.screenRecordingGranted,
        },
        updatedAt: nowIsoString(),
      };
    });

    const { planAssistantTurn } = makePivotAssistantPlanner({
      cwd: serverConfig.cwd,
      maybeTextGeneration,
      resolveDefaultAgentLabelAndCandidates,
    });

    const { executeProposalAction } = makePivotAssistantExecutor({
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
    });

    const getSnapshot: PivotAssistantServiceShape["getSnapshot"] = (input) =>
      buildSnapshot(input.origin);

    const sendMessage: PivotAssistantServiceShape["sendMessage"] = Effect.fn(
      "PivotAssistantService.sendMessage",
    )(function* (input) {
      const trimmedText = input.text.trim();
      const rawAttachments = (input.attachments ?? []).slice(0, MAX_ASSISTANT_ATTACHMENTS);
      if (trimmedText.length === 0 && rawAttachments.length === 0) {
        return yield* new PivotAssistantError({ message: "请输入消息内容或添加至少一个附件。" });
      }
      const effectiveText =
        trimmedText.length > 0 ? trimmedText : "请查看并分析我附上的文件/图片。";

      const persistedAttachments: PivotAssistantAttachment[] = [];
      const attachmentContextLines: string[] = [];
      if (rawAttachments.length > 0) {
        let attachmentsDir: string | null = null;
        if (Option.isSome(maybeFs) && Option.isSome(maybePath)) {
          attachmentsDir = maybePath.value.join(
            serverConfig.baseDir,
            "userdata",
            "pivot-attachments",
          );
          yield* maybeFs.value
            .makeDirectory(attachmentsDir, { recursive: true })
            .pipe(Effect.ignore);
        }

        for (const att of rawAttachments) {
          const decoded = decodeBase64Payload(att.dataBase64);
          if (decoded.byteLength > MAX_ASSISTANT_ATTACHMENT_BYTES) {
            return yield* new PivotAssistantError({
              message: `附件「${att.name}」超过 8MB 大小限制。`,
            });
          }
          const id = makeId("att");
          const ext = sanitizeAttachmentExt(att.name, att.mimeType);
          const filename = `${id}${ext}`;
          let url: string | null = null;
          if (attachmentsDir && Option.isSome(maybeFs) && Option.isSome(maybePath)) {
            const fullPath = maybePath.value.join(attachmentsDir, filename);
            yield* maybeFs.value
              .writeFile(fullPath, decoded)
              .pipe(
                Effect.mapError((cause) => toAssistantError(`保存附件「${att.name}」失败`, cause)),
              );
            url = `/api/pivot/assistant/attachments/${filename}`;
          }
          const kind: "image" | "file" = att.mimeType.toLowerCase().startsWith("image/")
            ? "image"
            : "file";
          const textPreview = isTextLikeAttachment(att.name, att.mimeType)
            ? Buffer.from(decoded).toString("utf8").slice(0, MAX_ASSISTANT_TEXT_PREVIEW_CHARS)
            : null;
          persistedAttachments.push({
            id,
            name: att.name,
            mimeType: att.mimeType || "application/octet-stream",
            sizeBytes: decoded.byteLength || att.sizeBytes,
            kind,
            url,
            ...(textPreview !== null ? { textPreview } : {}),
          });
          attachmentContextLines.push(
            `- ${att.name} (${kind}, ${att.mimeType || "unknown"}, ${decoded.byteLength} bytes)${textPreview ? `\n  Preview:\n${textPreview.slice(0, 1200)}` : ""}`,
          );
        }
      }

      const attachmentSummary =
        attachmentContextLines.length > 0 ? attachmentContextLines.join("\n") : undefined;

      const userMessage: PivotAssistantMessage = {
        id: makeId("msg"),
        role: "user",
        content: effectiveText,
        createdAt: nowIsoString(),
        agentLabel: null,
        ...(persistedAttachments.length > 0 ? { attachments: persistedAttachments } : {}),
        cards: [],
        actions: [],
      };

      const [devices, googleRecord, composioRecord] = yield* Effect.all([
        listDevicesWithProjects(),
        connectorStore.getGoogleRecord(),
        connectorStore.getComposioRecord(),
      ]);
      const googleState = toSafeGoogleConnectorState(googleRecord, input.origin);
      const composioState = toSafeComposioConnectorState(composioRecord);
      const effectiveGoogleConnected =
        googleState.connected ||
        composioState.apps.some(
          (a) =>
            (a.app === "gmail" || a.app === "googlecalendar" || a.app === "googledrive") &&
            a.status === "connected",
        );
      const effectiveGoogleState: PivotGoogleConnectorState = {
        ...googleState,
        connected: effectiveGoogleConnected,
      };
      const routerEval = Option.getOrNull(maybeRouterEval);
      const assistantTurnStartMs = yield* Clock.currentTimeMillis;
      let effectivePreferredSelection = input.modelSelection;
      if (routerEval) {
        const liveProviders = Option.isSome(maybeProviders)
          ? yield* maybeProviders.value.getProviders.pipe(Effect.orElseSucceed(() => []))
          : [];
        const currentSettings = Option.isSome(maybeSettings)
          ? yield* maybeSettings.value.getSettings.pipe(Effect.orElseSucceed(() => null))
          : null;
        let targetSelection = input.modelSelection;
        if (!targetSelection) {
          const { candidates } = yield* resolveDefaultAgentLabelAndCandidates();
          targetSelection = candidates[0]?.modelSelection;
        }
        if (targetSelection) {
          const isSmart = isSmartRouterInstanceId(
            targetSelection.instanceId,
            liveProviders,
            currentSettings,
          );
          yield* routerEval
            .recordFollowUpSignal({
              threadId: "pivot-assistant",
              promptText: effectiveText,
              manualOverrideModel:
                input.modelSelection && !isSmart ? input.modelSelection.model : null,
            })
            .pipe(Effect.ignore);
          if (isSmart) {
            const resolved = yield* resolveSmartRouterSelectionWithEval({
              selection: targetSelection,
              promptText: effectiveText,
              providers: liveProviders,
              settings: currentSettings,
              routerEval,
              threadId: "pivot-assistant",
              source: "assistant",
              attachmentCount: persistedAttachments.length,
            });
            effectivePreferredSelection = resolved.selection;
          } else {
            yield* recordManualSelectionShadow({
              routerEval,
              selection: targetSelection,
              promptText: effectiveText,
              providers: liveProviders,
              settings: currentSettings,
              threadId: "pivot-assistant",
              source: "assistant",
              attachmentCount: persistedAttachments.length,
            });
          }
        }
      }

      const { plan, agentLabel } = yield* planAssistantTurn(
        effectiveText,
        devices,
        effectiveGoogleState,
        effectivePreferredSelection,
        attachmentSummary,
      );

      const cards: PivotAssistantCard[] = [];
      const notes: string[] = [];
      if (persistedAttachments.length > 0 && Option.isNone(maybeTextGeneration)) {
        notes.push(
          `已接收 ${persistedAttachments.length} 个附件：${persistedAttachments.map((a) => a.name).join("、")}。`,
        );
      }
      let googleDisconnectedHint = false;
      let googleSetupReason: string | null = null;
      const recommendedApp = detectRecommendedApp(
        effectiveText,
        plan.readTools,
        plan.proposedActions,
      );

      for (const readReq of plan.readTools) {
        if (readReq.tool === "devices_list_projects") {
          cards.push({
            kind: "devices_projects",
            title: `已连接设备与项目目录 (${devices.length} 台设备)`,
            devices: [...devices],
          });
          notes.push(
            `在线设备目录：${devices.map((d) => `${d.label}[${d.projects.map((p) => p.title).join(",") || "无项目"}]`).join("；")}`,
          );
          continue;
        }

        if (readReq.tool === "browser_open_read") {
          if (Option.isNone(maybeBrowserControl)) {
            notes.push("受控浏览器服务（PivotBrowserControlService）当前未挂载。");
            continue;
          }
          const targetUrl = readReq.url ?? "http://localhost:5733/";
          const browserOutcome = yield* maybeBrowserControl.value
            .openAndRead({ url: targetUrl, takeScreenshot: true })
            .pipe(Effect.result);
          if (browserOutcome._tag === "Success") {
            const snap = browserOutcome.success;
            const engineLabel =
              snap.engine === "ego-lite" ? "ego lite 协同浏览器" : "内置 Chromium";
            cards.push({
              kind: "browser_snapshot",
              title: `浏览器页面快照：${snap.title || snap.url}`,
              browserSnapshot: snap,
            });
            notes.push(
              `已用 ${engineLabel} 打开「${snap.title || snap.url}」(${snap.url})，识别到 ${snap.elements.length} 个可交互元素${snap.screenshotUrl ? "并已附带页面截图" : ""}。`,
            );
          } else {
            notes.push(`浏览器读取失败：${browserOutcome.failure.message}`);
          }
          continue;
        }

        if (
          readReq.tool === "computer_list_windows" ||
          readReq.tool === "computer_snapshot" ||
          readReq.tool === "computer_screenshot"
        ) {
          if (Option.isNone(maybeComputerUse)) {
            notes.push("macOS Computer Use 服务（PivotComputerUseService）当前未挂载。");
            continue;
          }
          const computerSvc = maybeComputerUse.value;
          const status = yield* computerSvc.getStatus();
          const windowsOutcome = yield* computerSvc.listWindows(readReq.app).pipe(Effect.result);
          const windows = windowsOutcome._tag === "Success" ? [...windowsOutcome.success] : [];

          let screenshotUrl: string | null = null;
          let activeApp: string | null = readReq.app ?? null;
          let elements: PivotAssistantComputerElement[] = [];
          let noteText: string | null = null;

          if (readReq.tool === "computer_snapshot") {
            const snapOutcome = yield* computerSvc
              .snapshot({ ...(readReq.app ? { app: readReq.app } : {}), maxElements: 40 })
              .pipe(Effect.result);
            if (snapOutcome._tag === "Success") {
              activeApp = snapOutcome.success.activeApp;
              elements = [...snapOutcome.success.elements];
              noteText = `识别到 ${elements.length} 个桌面辅助功能控件`;
            } else {
              noteText = snapOutcome.failure.message;
            }
          } else if (readReq.tool === "computer_screenshot") {
            const shotOutcome = yield* computerSvc
              .screenshot(readReq.app ? { app: readReq.app } : {})
              .pipe(Effect.result);
            if (shotOutcome._tag === "Success") {
              screenshotUrl = shotOutcome.success.imageUrl;
              activeApp = shotOutcome.success.app ?? activeApp;
              noteText = `已捕获桌面截图 (${shotOutcome.success.width}x${shotOutcome.success.height})`;
            } else {
              noteText = shotOutcome.failure.message;
            }
          } else {
            if (windowsOutcome._tag === "Failure") {
              noteText = windowsOutcome.failure.message;
            } else {
              noteText = `当前检测到 ${windows.length} 个桌面窗口`;
            }
          }

          cards.push({
            kind: "computer_snapshot",
            title:
              readReq.tool === "computer_screenshot"
                ? "macOS 桌面截图"
                : readReq.tool === "computer_snapshot"
                  ? `macOS UI 控件检查${activeApp ? ` · ${activeApp}` : ""}`
                  : `macOS 当前桌面窗口 (${windows.length})`,
            computerSnapshot: {
              screenshotUrl,
              activeApp,
              windows,
              elements,
              accessibilityGranted: status.accessibilityGranted,
              screenRecordingGranted: status.screenRecordingGranted,
              note: noteText,
            },
          });
          notes.push(noteText ?? `当前 macOS 共检测到 ${windows.length} 个桌面窗口。`);
          continue;
        }

        if (readReq.tool === "google_gmail_search") {
          if (!googleRecord.enabledServices.gmail) {
            notes.push("Gmail 子能力当前在设置中被关闭。");
            googleSetupReason ??= "对应的 Google 子能力当前处于关闭状态，请在下方卡片中开启即可。";
            continue;
          }
          const composioGmail = findComposioAppConnection(composioRecord, "gmail");
          if (!googleState.connected && !composioGmail) {
            googleDisconnectedHint = true;
            googleSetupReason ??=
              "当前还未连接 Gmail，直接在下方卡片按引导 2 步授权连接即可立即读取与总结邮件。";
            continue;
          }
          const tokenOutcome = googleState.connected
            ? yield* getValidGoogleAccessToken().pipe(Effect.result)
            : null;
          if (tokenOutcome?._tag === "Success" || composioGmail) {
            const emailsOutcome = yield* Effect.tryPromise({
              try: () =>
                tokenOutcome?._tag === "Success"
                  ? listGmailMessages(
                      tokenOutcome.success.token,
                      {
                        ...(readReq.query !== undefined ? { query: readReq.query } : {}),
                        maxResults: readReq.maxResults ?? 6,
                      },
                      fetchImpl,
                    )
                  : listGmailViaComposio(
                      composioGmail!.apiKey,
                      composioGmail!.connectedAccountId,
                      composioGmail!.userId,
                      {
                        ...(readReq.query !== undefined ? { query: readReq.query } : {}),
                        maxResults: readReq.maxResults ?? 6,
                      },
                      fetchImpl,
                    ),
              catch: (cause) => toAssistantError("读取 Gmail 失败", cause),
            }).pipe(Effect.result);
            if (emailsOutcome._tag === "Success") {
              const emails: PivotGoogleEmailSummary[] = emailsOutcome.success;
              cards.push({
                kind: "emails",
                title: readReq.query
                  ? `Gmail 邮件检索「${readReq.query}」(${emails.length})`
                  : `最近 Gmail 邮件 (${emails.length})`,
                emails,
              });
              notes.push(
                emails.length > 0
                  ? `查到 ${emails.length} 封邮件，最近主题为：${emails
                      .slice(0, 3)
                      .map((e) => `《${e.subject}》(${e.from})`)
                      .join("、")}。`
                  : "Gmail 中未检索到符合条件的邮件。",
              );
            } else {
              notes.push(emailsOutcome.failure.message);
            }
          } else if (tokenOutcome?._tag === "Failure") {
            notes.push(tokenOutcome.failure.message);
          }
        }

        if (readReq.tool === "google_calendar_list") {
          if (!googleRecord.enabledServices.calendar) {
            notes.push("Google Calendar 子能力当前在设置中被关闭。");
            googleSetupReason ??= "对应的 Google 子能力当前处于关闭状态，请在下方卡片中开启即可。";
            continue;
          }
          const composioCal = findComposioAppConnection(composioRecord, "googlecalendar");
          if (!googleState.connected && !composioCal) {
            googleDisconnectedHint = true;
            googleSetupReason ??=
              "当前还未连接 Google Calendar，直接在下方卡片授权连接后即可查看近期日程。";
            continue;
          }
          const tokenOutcome = googleState.connected
            ? yield* getValidGoogleAccessToken().pipe(Effect.result)
            : null;
          if (tokenOutcome?._tag === "Success" || composioCal) {
            const calOutcome = yield* Effect.tryPromise({
              try: () =>
                tokenOutcome?._tag === "Success"
                  ? listCalendarEvents(
                      tokenOutcome.success.token,
                      {
                        ...(readReq.query !== undefined ? { query: readReq.query } : {}),
                        maxResults: readReq.maxResults ?? 8,
                      },
                      fetchImpl,
                    )
                  : listCalendarViaComposio(
                      composioCal!.apiKey,
                      composioCal!.connectedAccountId,
                      composioCal!.userId,
                      {
                        ...(readReq.query !== undefined ? { query: readReq.query } : {}),
                        maxResults: readReq.maxResults ?? 8,
                      },
                      fetchImpl,
                    ),
              catch: (cause) => toAssistantError("读取 Google 日历失败", cause),
            }).pipe(Effect.result);
            if (calOutcome._tag === "Success") {
              const events: PivotGoogleCalendarEvent[] = calOutcome.success;
              cards.push({
                kind: "calendar_events",
                title: `Google Calendar 近期日程 (${events.length})`,
                events,
              });
              notes.push(
                events.length > 0
                  ? `未来 7 天共 ${events.length} 项日程，最近为「${events[0]!.summary}」(${events[0]!.start})。`
                  : "未来 7 天暂无 Google 日历日程。",
              );
            } else {
              notes.push(calOutcome.failure.message);
            }
          } else if (tokenOutcome?._tag === "Failure") {
            notes.push(tokenOutcome.failure.message);
          }
        }

        if (readReq.tool === "google_drive_search") {
          if (!googleRecord.enabledServices.drive) {
            notes.push("Google Drive 子能力当前在设置中被关闭。");
            googleSetupReason ??= "对应的 Google 子能力当前处于关闭状态，请在下方卡片中开启即可。";
            continue;
          }
          const composioDrive = findComposioAppConnection(composioRecord, "googledrive");
          if (!googleState.connected && !composioDrive) {
            googleDisconnectedHint = true;
            googleSetupReason ??=
              "当前还未连接 Google Drive，直接在下方卡片授权连接后即可搜索云盘文档。";
            continue;
          }
          const tokenOutcome = googleState.connected
            ? yield* getValidGoogleAccessToken().pipe(Effect.result)
            : null;
          if (tokenOutcome?._tag === "Success" || composioDrive) {
            const driveOutcome = yield* Effect.tryPromise({
              try: () =>
                tokenOutcome?._tag === "Success"
                  ? searchDriveFiles(
                      tokenOutcome.success.token,
                      {
                        ...(readReq.query !== undefined ? { query: readReq.query } : {}),
                        maxResults: readReq.maxResults ?? 8,
                      },
                      fetchImpl,
                    )
                  : searchDriveViaComposio(
                      composioDrive!.apiKey,
                      composioDrive!.connectedAccountId,
                      composioDrive!.userId,
                      {
                        ...(readReq.query !== undefined ? { query: readReq.query } : {}),
                        maxResults: readReq.maxResults ?? 8,
                      },
                      fetchImpl,
                    ),
              catch: (cause) => toAssistantError("搜索 Google Drive 失败", cause),
            }).pipe(Effect.result);
            if (driveOutcome._tag === "Success") {
              const files: PivotGoogleDriveFile[] = driveOutcome.success;
              cards.push({
                kind: "drive_files",
                title: readReq.query
                  ? `Google Drive 搜索「${readReq.query}」(${files.length})`
                  : `最近 Google Drive 文件 (${files.length})`,
                files,
              });
              notes.push(
                files.length > 0
                  ? `找到 ${files.length} 个云盘文件：${files
                      .slice(0, 4)
                      .map((f) => f.name)
                      .join("、")}。`
                  : "Google Drive 中未找到匹配文件。",
              );
            } else {
              notes.push(driveOutcome.failure.message);
            }
          } else if (tokenOutcome?._tag === "Failure") {
            notes.push(tokenOutcome.failure.message);
          }
        }
      }

      const actions: PivotAssistantActionProposal[] = [];
      for (const proposal of plan.proposedActions) {
        const hasComposioForProposal =
          proposal.kind === "google_calendar_create_event"
            ? Boolean(findComposioAppConnection(composioRecord, "googlecalendar"))
            : proposal.kind === "google_gmail_create_draft" || proposal.kind === "google_gmail_send"
              ? Boolean(findComposioAppConnection(composioRecord, "gmail"))
              : true;
        if (
          !googleState.connected &&
          !hasComposioForProposal &&
          (proposal.kind === "google_gmail_create_draft" ||
            proposal.kind === "google_gmail_send" ||
            proposal.kind === "google_calendar_create_event")
        ) {
          googleDisconnectedHint = true;
          googleSetupReason ??=
            "执行该 Google 操作前需要先在下方卡片完成授权连接（推荐 Composio 免配置通道）。";
        }
        const actionRecord: PivotAssistantActionProposal = {
          id: makeId("act"),
          kind: proposal.kind,
          title: proposal.title,
          summary: proposal.summary,
          riskLevel: proposal.riskLevel,
          status: "pending",
          params: proposal.params,
          resultSummary: null,
          resultUrl: null,
          resultEnvironmentId: null,
          resultThreadId: null,
          error: null,
          createdAt: nowIsoString(),
          resolvedAt: null,
        };
        if (
          shouldAutoExecuteProposal(proposal, input.runtimeMode, googleRecord.requireWriteApproval)
        ) {
          const execResult = yield* executeProposalAction(actionRecord);
          if (execResult.dispatchedCard) {
            cards.push(execResult.dispatchedCard);
          }
          actions.push({
            ...actionRecord,
            status: execResult.ok ? "executed" : "failed",
            resultSummary: execResult.resultSummary,
            resultUrl: execResult.resultUrl,
            resultEnvironmentId: execResult.resultEnvironmentId,
            resultThreadId: execResult.resultThreadId,
            error: execResult.error,
            resolvedAt: nowIsoString(),
          });
        } else {
          actions.push(actionRecord);
        }
      }

      const isExplicitSetupGuide = wantsConnectorSetupGuide(effectiveText);
      const hasGoogleAny =
        googleState.connected ||
        Boolean(findComposioAppConnection(composioRecord, "gmail")) ||
        Boolean(findComposioAppConnection(composioRecord, "googlecalendar")) ||
        Boolean(findComposioAppConnection(composioRecord, "googledrive"));

      if (
        !googleState.connected &&
        !googleSetupReason &&
        mentionsGoogleWorkspace(effectiveText) &&
        !findComposioAppConnection(composioRecord, recommendedApp)
      ) {
        googleDisconnectedHint = true;
        googleSetupReason =
          "当前还未连接 Google 账号，直接在下方交互向导卡片中完成连接即可（推荐 Composio 一键登录，免建 GCP 项目）。";
      } else if (
        !googleSetupReason &&
        ((mentionsNotion(effectiveText) && !findComposioAppConnection(composioRecord, "notion")) ||
          (mentionsStripe(effectiveText) && !findComposioAppConnection(composioRecord, "stripe")) ||
          (mentionsGitHub(effectiveText) && !findComposioAppConnection(composioRecord, "github")))
      ) {
        googleSetupReason =
          recommendedApp === "github"
            ? "当前还未连接 GitHub，直接在下方 Composio 一键连接即可关注议题、PR 提及与仓库事件。"
            : recommendedApp === "notion"
              ? "当前还未连接 Notion，直接在下方 Composio 一键连接即可搜索、阅读与编辑页面。"
              : "当前还未连接 Stripe，直接在下方 Composio 一键连接即可查询收款与订阅账单。";
      } else if (!googleSetupReason && isExplicitSetupGuide) {
        googleSetupReason =
          recommendedApp === "github"
            ? "已为你准备好 GitHub 连接与使用向导，按下方步骤授权后即可在对话中直接处理议题与 PR。"
            : recommendedApp === "notion"
              ? "已为你准备好 Notion 连接与使用向导，按下方步骤授权后即可直接检索或总结 Notion 页面。"
              : recommendedApp === "stripe"
                ? "已为你准备好 Stripe 连接与使用向导，按下方步骤授权后即可查询收款与订阅指标。"
                : hasGoogleAny
                  ? "Google Workspace 已连接！你可以直接在下方管理子服务开关或点击示例指令立即开始。"
                  : "已为你准备好 Google Workspace 分步接入向导（推荐 Composio 一键授权，也支持自建 OAuth）。";
      }

      if (googleSetupReason) {
        const isAppConnectedNow =
          recommendedApp === "github"
            ? Boolean(findComposioAppConnection(composioRecord, "github"))
            : recommendedApp === "notion"
              ? Boolean(findComposioAppConnection(composioRecord, "notion"))
              : recommendedApp === "stripe"
                ? Boolean(findComposioAppConnection(composioRecord, "stripe"))
                : hasGoogleAny;

        const setupSteps = isAppConnectedNow
          ? [
              "1. 该应用已成功连接，无需重复配置凭证。",
              "2. 可点击下方推荐示例指令立即试运行，或继续在对话框中直接指挥操作。",
            ]
          : recommendedApp === "github" ||
              recommendedApp === "notion" ||
              recommendedApp === "stripe"
            ? [
                "1. 点击下方获取免费的 Composio API Key 并保存验证（仅需绑定一次，全局通用）。",
                `2. 点击对应应用的「一键连接」，在弹出窗口登录并授权你的 ${recommendedApp === "github" ? "GitHub" : recommendedApp === "notion" ? "Notion" : "Stripe"} 账号。`,
                "3. 授权完成后回到对话点击下方示例指令或直接向助理下达任务。",
              ]
            : [
                "1. 推荐：粘贴 1 个 Composio API Key（免费获取），免建 GCP 项目。",
                "2. 点击下方对应应用「一键连接」，在弹窗里登录你的账号授权。",
                "3. 备选：切换到「自建 Google OAuth」4 步向导，直接在卡片里填凭证或临时 Token。",
              ];

        const usageExamples =
          recommendedApp === "github"
            ? [
                "查看我在 GitHub 上最近被提及的 PR 与未关闭 Issue",
                "总结仓库最近的 Pull Request 变更并列出需要我 Review 的项",
              ]
            : recommendedApp === "notion"
              ? ["在 Notion 知识库中搜索本周研发周报并整理重点", "总结我最近更新的 Notion 项目文档"]
              : recommendedApp === "stripe"
                ? [
                    "查询今天 Stripe 的最新收款与新增订阅账单",
                    "汇总过去 7 天 Stripe 订阅收入与退款情况",
                  ]
                : [
                    "帮我总结今天未读的 Gmail 邮件",
                    "列出我未来 7 天的 Google Calendar 日程",
                    "在 Google Drive 里找最近的周报文档",
                    "给 alice@example.com 起草一封项目周报邮件（发送前会先弹窗确认）",
                  ];

        cards.push({
          kind: "connector_setup",
          title:
            recommendedApp === "github"
              ? "接入 GitHub（Bots 分步指引）"
              : recommendedApp === "notion"
                ? "接入 Notion（Bots 分步指引）"
                : recommendedApp === "stripe"
                  ? "接入 Stripe（Bots 分步指引）"
                  : isAppConnectedNow
                    ? "Google Workspace · 已连接使用指引"
                    : "接入 Google Workspace（Bots 分步指引）",
          connectorSetup: {
            connectorId:
              recommendedApp === "github"
                ? "github"
                : recommendedApp === "notion"
                  ? "notion"
                  : recommendedApp === "stripe"
                    ? "stripe"
                    : composioState.configured
                      ? "composio"
                      : "google",
            name:
              recommendedApp === "github"
                ? "GitHub（议题、PR 提及与仓库事件）"
                : recommendedApp === "notion"
                  ? "Notion（通过 Composio 一键接入）"
                  : recommendedApp === "stripe"
                    ? "Stripe（通过 Composio 一键接入）"
                    : "Google Workspace (Gmail / Calendar / Drive)",
            reason: googleSetupReason,
            actionLabel: "在连接器中心查看全部应用",
            targetPath: "/assistant?tab=connectors",
            canStartOAuthDirectly: googleState.hasClientId,
            recommendedApp,
            steps: setupSteps,
            usageExamples,
          },
        });
      }

      const parts: string[] = [];
      if (plan.reply.trim()) {
        parts.push(plan.reply.trim());
      }
      if (googleDisconnectedHint && !replyAlreadyMentionsDisconnected(plan.reply)) {
        parts.push(
          "当前尚未连接 Google 账号，点击下方卡片即可一键前往 Google 连接器完成配置授权。",
        );
      }
      if (notes.length > 0) {
        parts.push(...notes);
      }
      if (actions.some((a) => a.status === "pending")) {
        parts.push("我已为你准备好以下待确认操作卡片，核对参数无误后点击「确认执行」即可触发。");
      }
      if (parts.length === 0) {
        parts.push(
          "已收到你的指令。目前我可以帮你跨设备派发项目任务，或管理已连接的 Google 邮件/日程/云盘。",
        );
      }

      const assistantMessage: PivotAssistantMessage = {
        id: makeId("msg"),
        role: "assistant",
        content: parts.join("\n\n"),
        createdAt: nowIsoString(),
        agentLabel,
        cards,
        actions,
      };

      yield* chatMutex.withPermits(1)(
        Effect.gen(function* () {
          const latestMessages = yield* assistantStore.listMessages();
          yield* assistantStore.saveMessages([...latestMessages, userMessage, assistantMessage]);
        }),
      );
      if (routerEval) {
        const assistantTurnEndMs = yield* Clock.currentTimeMillis;
        yield* routerEval
          .recordTurnOutcome({
            threadId: "pivot-assistant",
            turnDurationMs: Math.max(0, assistantTurnEndMs - assistantTurnStartMs),
            interrupted: false,
          })
          .pipe(Effect.ignore);
      }
      return yield* buildSnapshot(input.origin);
    });

    const resolveAction: PivotAssistantServiceShape["resolveAction"] = Effect.fn(
      "PivotAssistantService.resolveAction",
    )(function* (input) {
      const claimed = yield* chatMutex.withPermits(1)(
        Effect.gen(function* () {
          const messages = yield* assistantStore.listMessages();
          const targetMsgIndex = messages.findIndex((m) => m.id === input.messageId);
          if (targetMsgIndex < 0) {
            return yield* new PivotAssistantError({ message: "未找到对应的助理消息。" });
          }
          const targetMsg = messages[targetMsgIndex]!;
          const targetActionIndex = targetMsg.actions.findIndex((a) => a.id === input.actionId);
          if (targetActionIndex < 0) {
            return yield* new PivotAssistantError({ message: "未找到对应的待审批动作。" });
          }
          const action = targetMsg.actions[targetActionIndex]!;
          if (action.status !== "pending" || inFlightActionIds.has(action.id)) {
            return null;
          }
          inFlightActionIds.add(action.id);
          return action;
        }),
      );

      if (!claimed) {
        return yield* buildSnapshot(input.origin);
      }

      const resultPayload = yield* Effect.gen(function* () {
        if (input.decision === "reject") {
          return {
            nextAction: {
              ...claimed,
              status: "rejected" as const,
              resolvedAt: nowIsoString(),
            },
            dispatchedCard: null as PivotAssistantCard | null,
          };
        }
        const execResult = yield* executeProposalAction(claimed);
        return {
          nextAction: {
            ...claimed,
            status: execResult.ok ? ("executed" as const) : ("failed" as const),
            resultSummary: execResult.resultSummary,
            resultUrl: execResult.resultUrl,
            resultEnvironmentId: execResult.resultEnvironmentId,
            resultThreadId: execResult.resultThreadId,
            error: execResult.error,
            resolvedAt: nowIsoString(),
          },
          dispatchedCard: execResult.dispatchedCard,
        };
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            inFlightActionIds.delete(claimed.id);
          }),
        ),
      );

      yield* chatMutex.withPermits(1)(
        Effect.gen(function* () {
          const latestMessages = yield* assistantStore.listMessages();
          const msgIdx = latestMessages.findIndex((m) => m.id === input.messageId);
          if (msgIdx < 0) return;
          const msg = latestMessages[msgIdx]!;
          const actIdx = msg.actions.findIndex((a) => a.id === input.actionId);
          if (actIdx < 0) return;
          const nextActions = [...msg.actions];
          nextActions[actIdx] = resultPayload.nextAction;
          const nextCards = resultPayload.dispatchedCard
            ? [...msg.cards, resultPayload.dispatchedCard]
            : [...msg.cards];
          const nextMessages = [...latestMessages];
          nextMessages[msgIdx] = {
            ...msg,
            cards: nextCards,
            actions: nextActions,
          };
          yield* assistantStore.saveMessages(nextMessages);
        }),
      );
      return yield* buildSnapshot(input.origin);
    });

    const clearMessages: PivotAssistantServiceShape["clearMessages"] = Effect.fn(
      "PivotAssistantService.clearMessages",
    )(function* (input) {
      yield* chatMutex.withPermits(1)(assistantStore.saveMessages([]));
      return yield* buildSnapshot(input.origin);
    });

    return PivotAssistantService.of({
      getSnapshot,
      sendMessage,
      resolveAction,
      clearMessages,
      listConnectors,
      saveGoogleConfig,
      startGoogleOAuth,
      handleGoogleOAuthCallback,
      connectGoogleToken,
      testGoogleConnection,
      disconnectGoogle,
      saveComposioKey,
      startComposioConnect,
      handleComposioOAuthCallback,
      syncComposioConnections,
      disconnectComposio,
    });
  },
);

export const PivotAssistantServiceLive = Layer.effect(
  PivotAssistantService,
  makePivotAssistantServiceWithConfig(),
);
