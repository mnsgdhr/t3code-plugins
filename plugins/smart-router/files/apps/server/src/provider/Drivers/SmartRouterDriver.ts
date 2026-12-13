import {
  ProviderDriverKind,
  SmartRouterSettings,
  TextGenerationError,
  type OrchestrationV2ProviderCapabilities,
  type ServerProvider,
} from "@t3tools/contracts";
// @kit memory
import * as HostProcess from "@t3tools/shared/HostProcess";
// @kit *
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
// @kit memory
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
// @kit *
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "@t3tools/provider-core/server/driver";
import { withInstanceIdentity } from "@t3tools/provider-core/server/instanceIdentity";
import { makeManualOnlyProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenanceResolver";
import {
  ProviderAdapterOpenSessionError,
  ProviderAdapterV2,
} from "@t3tools/provider-core/server/ProviderAdapter";
import { turnScopedSelectionTransition } from "@t3tools/provider-core/server/selectionTransition";
import type { ManagedServerProvider } from "@t3tools/provider-core/server/snapshot";

// @kit memory
import {
  listGlobalServerProviderSkillsFallback,
  PivotMemorySkillService,
} from "../../pivot/PivotMemorySkillService.ts";
// @kit *
import { SMART_ROUTER_DRIVER_KIND, SMART_ROUTER_MODELS } from "../../pivot/SmartRouterResolver.ts";

const decodeSmartRouterSettings = Schema.decodeSync(SmartRouterSettings);

const UNSUPPORTED_TEXT_GEN_ERROR = new TextGenerationError({
  operation: "smartRouter",
  detail: "Smart Router delegates execution to its configured underlying providers.",
});

const SMART_ROUTER_CAPABILITIES: OrchestrationV2ProviderCapabilities = {
  sessions: {
    supportsMultipleProviderThreadsPerSession: true,
    supportsModelSwitchInSession: true,
    supportsProviderSwitchingViaHandoff: true,
    supportsRuntimeModeSwitchInSession: true,
    pendingRequestsSurviveRestart: false,
  },
  threads: {
    canCreateEmptyThread: true,
    canReadThreadSnapshot: false,
    canRollbackThread: false,
    canForkThread: false,
    canForkFromTurn: false,
    canForkFromSubagentThread: false,
    exposesNativeThreadId: false,
  },
  turns: {
    exposesNativeTurnId: false,
    emitsTurnStarted: true,
    emitsTurnCompleted: true,
    supportsInterrupt: true,
    supportsActiveSteering: true,
    supportsSteeringByInterruptRestart: true,
    supportsQueuedMessages: true,
    terminalStatusQuality: "strong",
  },
  streaming: {
    streamsAssistantText: true,
    streamsReasoning: true,
    streamsToolOutput: true,
    streamsPlanText: true,
    emitsMessageCompleted: true,
  },
  tools: {
    exposesToolItemIds: false,
    emitsToolStarted: true,
    emitsToolCompleted: true,
    emitsToolOutput: true,
    supportsMcpTools: true,
    supportsDynamicToolCallbacks: false,
  },
  approvals: {
    supportsCommandApproval: true,
    supportsFileReadApproval: false,
    supportsFileChangeApproval: true,
    supportsApplyPatchApproval: true,
    approvalsHaveNativeRequestIds: false,
    approvalCallbacksAreLiveOnly: true,
    approvalsCanOriginateFromSubagents: false,
  },
  planning: {
    emitsPlanUpdated: true,
    emitsTodoList: true,
    emitsProposedPlan: true,
    supportsStructuredQuestions: false,
    planDeltasHaveItemIds: false,
  },
  subagents: {
    supportsSubagents: false,
    exposesSubagentThreadIds: false,
    emitsSubagentLifecycle: false,
    canWaitForSubagents: false,
    canCloseSubagents: false,
    canForkSubagentThread: false,
  },
  context: {
    acceptsSystemContext: true,
    acceptsDeveloperContext: true,
    acceptsSyntheticUserContext: true,
    canGenerateSummaries: false,
    canConsumeHandoffSummaries: true,
    supportsDeltaHandoff: false,
    supportsFullThreadHandoff: true,
    maxRecommendedHandoffChars: null,
  },
  checkpointing: {
    appCanCheckpointFilesystem: true,
    supportsNestedCheckpointScopes: false,
    providerCanRollbackConversation: false,
    providerRollbackReturnsSnapshot: false,
    providerCanReadConversationSnapshot: false,
  },
  identity: {
    nativeThreadIds: "none",
    nativeTurnIds: "none",
    nativeItemIds: "none",
    nativeRequestIds: "none",
  },
  runtimePolicy: {
    enforcement: "client-boundary",
  },
};

export const SmartRouterDriver: ProviderDriver<SmartRouterSettings> = {
  driverKind: SMART_ROUTER_DRIVER_KIND,
  metadata: {
    displayName: "Smart Router",
    supportsMultipleInstances: true,
    hasDefaultInstance: true,
  },
  configSchema: SmartRouterSettings,
  defaultConfig: (): SmartRouterSettings => decodeSmartRouterSettings({}),
  create: ({ instanceId, displayName, accentColor, enabled }) =>
    Effect.sync(() => {
      const continuationIdentity = defaultProviderContinuationIdentity({
        driverKind: SMART_ROUTER_DRIVER_KIND,
        instanceId,
      });
      const stampIdentity = withInstanceIdentity({
        instanceId,
        driverKind: SMART_ROUTER_DRIVER_KIND,
        displayName,
        accentColor,
        continuationGroupKey: continuationIdentity.continuationKey,
      });

      const buildSnapshot = Effect.gen(function* () {
        const checkedAt = DateTime.formatIso(yield* DateTime.now);
// @kit memory
        const maybeMemorySkill = yield* Effect.serviceOption(PivotMemorySkillService);
        let skills = Option.isSome(maybeMemorySkill)
          ? yield* maybeMemorySkill.value
              .listAsServerProviderSkills(null)
              .pipe(Effect.orElseSucceed(() => []))
          : [];
        if (Option.isNone(maybeMemorySkill)) {
          const [maybeFs, maybePath, maybeHome] = yield* Effect.all([
            Effect.serviceOption(FileSystem.FileSystem),
            Effect.serviceOption(Path.Path),
            Effect.serviceOption(HostProcess.HomeDirectory),
          ]);
          if (Option.isSome(maybeFs) && Option.isSome(maybePath) && Option.isSome(maybeHome)) {
            skills = yield* listGlobalServerProviderSkillsFallback({
              fs: maybeFs.value,
              path: maybePath.value,
              homeDir: maybeHome.value,
            }).pipe(Effect.orElseSucceed(() => []));
          }
        }
// @kit *
// @kit !memory
        const skills: ServerProvider["skills"] = [];
// @kit *
        const raw: ServerProvider = {
          instanceId,
          driver: SMART_ROUTER_DRIVER_KIND,
          ...(displayName ? { displayName } : { displayName: "Smart Router" }),
          ...(accentColor ? { accentColor } : {}),
          enabled,
          installed: true,
          version: "v1",
          status: enabled ? "ready" : "disabled",
          auth: {
            status: "authenticated",
            label: "Four-tier routing",
          },
          checkedAt,
          models: SMART_ROUTER_MODELS,
          slashCommands: [],
          skills,
        };
        return stampIdentity(raw);
      });

      const snapshot: ManagedServerProvider = {
        resolveMaintenance: () =>
          Effect.succeed(
            makeManualOnlyProviderMaintenanceCapabilities({
              provider: ProviderDriverKind.make("smartRouter"),
              packageName: null,
            }),
          ),
        getSnapshot: buildSnapshot,
        refresh: buildSnapshot,
        streamChanges: Stream.empty,
        applyUsageLimits: () => Effect.void,
      };

      const orchestrationAdapter = ProviderAdapterV2.of({
        instanceId,
        driver: SMART_ROUTER_DRIVER_KIND,
        getCapabilities: Effect.fn("SmartRouterAdapter.getCapabilities")(() =>
          Effect.succeed(SMART_ROUTER_CAPABILITIES),
        ),
        planSelectionTransition: Effect.fn("SmartRouterAdapter.planSelectionTransition")(() =>
          Effect.succeed(turnScopedSelectionTransition()),
        ),
        openSession: Effect.fn("SmartRouterAdapter.openSession")((input) =>
          Effect.fail(
            new ProviderAdapterOpenSessionError({
              driver: SMART_ROUTER_DRIVER_KIND,
              providerSessionId: input.providerSessionId,
              cause:
                "智能路由未找到已就绪的底层 Agent（Codex / Pi / Antigravity / Claude），请先在「设置 → 智能体提供方」登录至少一个真实提供方。",
            }),
          ),
        ),
      });

      const textGeneration: ProviderInstance["textGeneration"] = {
        generateTranscriptionPostProcessing: () => Effect.fail(UNSUPPORTED_TEXT_GEN_ERROR),
        generateCommitMessage: () => Effect.fail(UNSUPPORTED_TEXT_GEN_ERROR),
        generatePrContent: () => Effect.fail(UNSUPPORTED_TEXT_GEN_ERROR),
        generateBranchName: () => Effect.fail(UNSUPPORTED_TEXT_GEN_ERROR),
        generateThreadTitle: () => Effect.fail(UNSUPPORTED_TEXT_GEN_ERROR),
        generateReviewGuide: () => Effect.fail(UNSUPPORTED_TEXT_GEN_ERROR),
      };

      return {
        instanceId,
        driverKind: SMART_ROUTER_DRIVER_KIND,
        continuationIdentity,
        displayName: displayName ?? "Smart Router",
        ...(accentColor ? { accentColor } : {}),
        enabled,
        snapshot,
        orchestrationAdapter,
        textGeneration,
      } satisfies ProviderInstance;
    }),
};
