import { type EnvironmentId, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { Atom, AtomRegistry } from "effect/reactivity";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import type * as Persistence from "../platform/persistence.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createPivotEnvironmentMembers<R, E>(
  runtime: Atom.AtomRuntime<
    EnvironmentRegistry.EnvironmentRegistry | Persistence.EnvironmentCacheStore | R,
    E
  >,
) {
// @kit cleanup-hub
  const cleanupRevisionAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(0).pipe(
      Atom.keepAlive,
      Atom.withLabel(`environment-data:server:pivot:cleanup:rev:${environmentId}`),
    ),
  );
// @kit devlog
  const devlogRevisionAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(0).pipe(
      Atom.keepAlive,
      Atom.withLabel(`environment-data:server:pivot:devlog:rev:${environmentId}`),
    ),
  );
// @kit memory
  const skillsRevisionAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(0).pipe(
      Atom.keepAlive,
      Atom.withLabel(`environment-data:server:pivot:skill:rev:${environmentId}`),
    ),
  );
  const memoryRevisionAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(0).pipe(
      Atom.keepAlive,
      Atom.withLabel(`environment-data:server:pivot:memory:rev:${environmentId}`),
    ),
  );
// @kit bot
  const assistantRevisionAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(0).pipe(
      Atom.keepAlive,
      Atom.withLabel(`environment-data:server:pivot:assistant:rev:${environmentId}`),
    ),
  );
  const connectorsRevisionAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(0).pipe(
      Atom.keepAlive,
      Atom.withLabel(`environment-data:server:pivot:connectors:rev:${environmentId}`),
    ),
  );
// @kit group-chat
  const groupChatRevisionAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(0).pipe(
      Atom.keepAlive,
      Atom.withLabel(`environment-data:server:pivot:group-chat:rev:${environmentId}`),
    ),
  );
// @kit *

  const bump =
    (family: ReturnType<typeof Atom.family<EnvironmentId, Atom.Writable<number, number>>>) =>
    (target: { readonly environmentId: EnvironmentId }, registry: AtomRegistry.AtomRegistry) =>
      Effect.sync(() => {
        registry.update(family(target.environmentId), (n) => n + 1);
      });

// @kit cleanup-hub
  const bumpCleanup = bump(cleanupRevisionAtom);
// @kit memory
  const bumpSkills = bump(skillsRevisionAtom);
  const bumpMemory = bump(memoryRevisionAtom);
// @kit devlog
  const bumpDevlog = bump(devlogRevisionAtom);
// @kit bot
  const bumpAssistant = bump(assistantRevisionAtom);
// @kit group-chat
  const bumpGroupChat = bump(groupChatRevisionAtom);
// @kit bot
  const bumpConnectorsAndAssistant = (
    target: { readonly environmentId: EnvironmentId },
    registry: AtomRegistry.AtomRegistry,
  ) =>
    Effect.sync(() => {
      registry.update(connectorsRevisionAtom(target.environmentId), (n) => n + 1);
      registry.update(assistantRevisionAtom(target.environmentId), (n) => n + 1);
    });

// @kit *
  return {
// @kit cleanup-hub
    pivotCleanupGetDashboard: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:server:pivot:cleanup:dashboard",
      tag: WS_METHODS.pivotCleanupGetDashboard,
      staleTimeMs: 3_000,
      refreshTrigger: ({ environmentId }) => cleanupRevisionAtom(environmentId),
    }),
    pivotCleanupGetConfig: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:server:pivot:cleanup:config",
      tag: WS_METHODS.pivotCleanupGetConfig,
      staleTimeMs: 5_000,
      refreshTrigger: ({ environmentId }) => cleanupRevisionAtom(environmentId),
    }),
    pivotCleanupListArtifacts: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:server:pivot:cleanup:artifacts",
      tag: WS_METHODS.pivotCleanupListArtifacts,
      staleTimeMs: 3_000,
      refreshTrigger: ({ environmentId }) => cleanupRevisionAtom(environmentId),
    }),
    pivotCleanupListCaches: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:server:pivot:cleanup:caches",
      tag: WS_METHODS.pivotCleanupListCaches,
      staleTimeMs: 5_000,
      refreshTrigger: ({ environmentId }) => cleanupRevisionAtom(environmentId),
    }),
    pivotCleanupListQuarantine: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:server:pivot:cleanup:quarantine",
      tag: WS_METHODS.pivotCleanupListQuarantine,
      staleTimeMs: 3_000,
      refreshTrigger: ({ environmentId }) => cleanupRevisionAtom(environmentId),
    }),
    pivotCleanupUpdateConfig: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:cleanup:update-config",
      tag: WS_METHODS.pivotCleanupUpdateConfig,
      onSuccess: bumpCleanup,
    }),
    pivotCleanupScanNow: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:cleanup:scan-now",
      tag: WS_METHODS.pivotCleanupScanNow,
      onSuccess: bumpCleanup,
    }),
    pivotCleanupApplyActions: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:cleanup:apply-actions",
      tag: WS_METHODS.pivotCleanupApplyActions,
      onSuccess: bumpCleanup,
    }),
    pivotCleanupRunTier1: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:cleanup:run-tier1",
      tag: WS_METHODS.pivotCleanupRunTier1,
      onSuccess: bumpCleanup,
    }),
    pivotCleanupRestoreQuarantine: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:cleanup:restore-quarantine",
      tag: WS_METHODS.pivotCleanupRestoreQuarantine,
      onSuccess: bumpCleanup,
    }),
    pivotCleanupPurgeQuarantine: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:cleanup:purge-quarantine",
      tag: WS_METHODS.pivotCleanupPurgeQuarantine,
      onSuccess: bumpCleanup,
    }),
    pivotCleanupBenchmarkModels: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:cleanup:benchmark-models",
      tag: WS_METHODS.pivotCleanupBenchmarkModels,
    }),
    pivotCleanupAskProjectAgent: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:cleanup:ask-project-agent",
      tag: WS_METHODS.pivotCleanupAskProjectAgent,
      onSuccess: bumpCleanup,
    }),
// @kit devlog
    pivotDevlogGet: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:server:pivot:devlog:get",
      tag: WS_METHODS.pivotDevlogGet,
      staleTimeMs: 2_000,
      refreshTrigger: ({ environmentId }) => devlogRevisionAtom(environmentId),
    }),
// @kit memory
    pivotSkillList: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:server:pivot:skill:list",
      tag: WS_METHODS.pivotSkillList,
      staleTimeMs: 3_000,
      refreshTrigger: ({ environmentId }) => skillsRevisionAtom(environmentId),
    }),
    pivotMemoryList: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:server:pivot:memory:list",
      tag: WS_METHODS.pivotMemoryList,
      staleTimeMs: 3_000,
      refreshTrigger: ({ environmentId }) => memoryRevisionAtom(environmentId),
    }),
    pivotMemoryProjectRules: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:server:pivot:memory:projectRules",
      tag: WS_METHODS.pivotMemoryProjectRules,
      staleTimeMs: 3_000,
      refreshTrigger: ({ environmentId }) => memoryRevisionAtom(environmentId),
    }),
    pivotMemoryScanExternal: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:server:pivot:memory:scanExternal",
      tag: WS_METHODS.pivotMemoryScanExternal,
      staleTimeMs: 5_000,
      refreshTrigger: ({ environmentId }) => skillsRevisionAtom(environmentId),
    }),
    pivotMemoryCuratorStatus: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:server:pivot:memory:curatorStatus",
      tag: WS_METHODS.pivotMemoryCuratorStatus,
      staleTimeMs: 3_000,
      refreshTrigger: ({ environmentId }) => memoryRevisionAtom(environmentId),
    }),
// @kit bot
    pivotAssistantSnapshot: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:server:pivot:assistant:snapshot",
      tag: WS_METHODS.pivotAssistantSnapshot,
      staleTimeMs: 2_000,
      refreshTrigger: ({ environmentId }) => assistantRevisionAtom(environmentId),
    }),
    pivotConnectorsList: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:server:pivot:connectors:list",
      tag: WS_METHODS.pivotConnectorsList,
      staleTimeMs: 3_000,
      refreshTrigger: ({ environmentId }) => connectorsRevisionAtom(environmentId),
    }),
// @kit smart-router
    pivotRouterStatus: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:router-status",
      tag: WS_METHODS.pivotRouterStatus,
    }),
    pivotRouterDownloadModel: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:router-download-model",
      tag: WS_METHODS.pivotRouterDownloadModel,
    }),
    pivotRouterStartRuntime: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:router-start-runtime",
      tag: WS_METHODS.pivotRouterStartRuntime,
    }),
    pivotRouterStopRuntime: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:router-stop-runtime",
      tag: WS_METHODS.pivotRouterStopRuntime,
    }),
    pivotRouterTestClassify: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:router-test-classify",
      tag: WS_METHODS.pivotRouterTestClassify,
    }),
    pivotRouterEvalSummary: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:router-eval-summary",
      tag: WS_METHODS.pivotRouterEvalSummary,
    }),
    pivotRouterLatestForThread: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:router-latest-for-thread",
      tag: WS_METHODS.pivotRouterLatestForThread,
    }),
    pivotRouterSubmitFeedback: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:router-submit-feedback",
      tag: WS_METHODS.pivotRouterSubmitFeedback,
    }),
    pivotRouterRunShadowEval: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:router-run-shadow-eval",
      tag: WS_METHODS.pivotRouterRunShadowEval,
    }),
    pivotRouterExportDataset: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:router-export-dataset",
      tag: WS_METHODS.pivotRouterExportDataset,
    }),
    pivotRouterTrainLora: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:router-train-lora",
      tag: WS_METHODS.pivotRouterTrainLora,
    }),
    pivotRouterRollbackLora: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:router-rollback-lora",
      tag: WS_METHODS.pivotRouterRollbackLora,
    }),
// @kit devlog
    pivotDevlogSync: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:devlog-sync",
      tag: WS_METHODS.pivotDevlogSync,
      onSuccess: bumpDevlog,
    }),
    pivotDevlogUpdateEntry: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:devlog-update-entry",
      tag: WS_METHODS.pivotDevlogUpdateEntry,
      onSuccess: bumpDevlog,
    }),
    pivotDevlogMergeEntries: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:devlog-merge-entries",
      tag: WS_METHODS.pivotDevlogMergeEntries,
      onSuccess: bumpDevlog,
    }),
    pivotDevlogSplitIteration: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:devlog-split-iteration",
      tag: WS_METHODS.pivotDevlogSplitIteration,
      onSuccess: bumpDevlog,
    }),
// @kit memory
    pivotSkillSave: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:skill-save",
      tag: WS_METHODS.pivotSkillSave,
      onSuccess: bumpSkills,
    }),
    pivotSkillDelete: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:skill-delete",
      tag: WS_METHODS.pivotSkillDelete,
      onSuccess: bumpSkills,
    }),
    pivotSkillToggle: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:skill-toggle",
      tag: WS_METHODS.pivotSkillToggle,
      onSuccess: bumpSkills,
    }),
    pivotSkillImport: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:skill-import",
      tag: WS_METHODS.pivotSkillImport,
      onSuccess: bumpSkills,
    }),
    pivotSkillEnrichAll: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:skill-enrich-all",
      tag: WS_METHODS.pivotSkillEnrichAll,
      onSuccess: bumpSkills,
    }),
    pivotSkillSyncSymlinks: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:skill-sync-symlinks",
      tag: WS_METHODS.pivotSkillSyncSymlinks,
      onSuccess: bumpSkills,
    }),
    pivotMemorySave: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:memory-save",
      tag: WS_METHODS.pivotMemorySave,
      onSuccess: bumpMemory,
    }),
    pivotMemoryUpdateStatus: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:memory-update-status",
      tag: WS_METHODS.pivotMemoryUpdateStatus,
      onSuccess: bumpMemory,
    }),
    pivotMemoryDelete: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:memory-delete",
      tag: WS_METHODS.pivotMemoryDelete,
      onSuccess: bumpMemory,
    }),
    pivotMemoryExtractProject: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:memory-extract-project",
      tag: WS_METHODS.pivotMemoryExtractProject,
      onSuccess: bumpMemory,
    }),
    pivotMemorySyncProjectRules: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:memory-sync-project-rules",
      tag: WS_METHODS.pivotMemorySyncProjectRules,
      onSuccess: bumpMemory,
    }),
    pivotMemoryImportExternal: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:memory-import-external",
      tag: WS_METHODS.pivotMemoryImportExternal,
      onSuccess: bumpMemory,
    }),
    pivotMemoryDistill: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:memory-distill",
      tag: WS_METHODS.pivotMemoryDistill,
      onSuccess: bumpMemory,
    }),
    pivotMemoryPromoteToSkill: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:memory-promote-to-skill",
      tag: WS_METHODS.pivotMemoryPromoteToSkill,
      onSuccess: (target, registry) =>
        Effect.sync(() => {
          registry.update(memoryRevisionAtom(target.environmentId), (n) => n + 1);
          registry.update(skillsRevisionAtom(target.environmentId), (n) => n + 1);
        }),
    }),
    pivotMemoryRecallPreview: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:memory-recall-preview",
      tag: WS_METHODS.pivotMemoryRecallPreview,
    }),
    pivotMemoryCuratorUpdateConfig: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:memory-curator-update-config",
      tag: WS_METHODS.pivotMemoryCuratorUpdateConfig,
      onSuccess: bumpMemory,
    }),
    pivotMemoryCuratorRun: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:memory-curator-run",
      tag: WS_METHODS.pivotMemoryCuratorRun,
      onSuccess: bumpMemory,
    }),
// @kit bot
    pivotAssistantSend: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:assistant-send",
      tag: WS_METHODS.pivotAssistantSend,
      onSuccess: bumpAssistant,
    }),
    pivotAssistantResolveAction: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:assistant-resolve-action",
      tag: WS_METHODS.pivotAssistantResolveAction,
      onSuccess: bumpAssistant,
    }),
    pivotAssistantClear: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:assistant-clear",
      tag: WS_METHODS.pivotAssistantClear,
      onSuccess: bumpAssistant,
    }),
    pivotGoogleSaveConfig: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:google-save-config",
      tag: WS_METHODS.pivotGoogleSaveConfig,
      onSuccess: bumpConnectorsAndAssistant,
    }),
    pivotGoogleStartOAuth: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:google-start-oauth",
      tag: WS_METHODS.pivotGoogleStartOAuth,
    }),
    pivotGoogleConnectToken: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:google-connect-token",
      tag: WS_METHODS.pivotGoogleConnectToken,
      onSuccess: bumpConnectorsAndAssistant,
    }),
    pivotGoogleTest: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:google-test",
      tag: WS_METHODS.pivotGoogleTest,
      onSuccess: bumpConnectorsAndAssistant,
    }),
    pivotGoogleDisconnect: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:google-disconnect",
      tag: WS_METHODS.pivotGoogleDisconnect,
      onSuccess: bumpConnectorsAndAssistant,
    }),
    pivotComposioSaveKey: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:composio-save-key",
      tag: WS_METHODS.pivotComposioSaveKey,
      onSuccess: bumpConnectorsAndAssistant,
    }),
    pivotComposioStartConnect: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:composio-start-connect",
      tag: WS_METHODS.pivotComposioStartConnect,
    }),
    pivotComposioSync: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:composio-sync",
      tag: WS_METHODS.pivotComposioSync,
      onSuccess: bumpConnectorsAndAssistant,
    }),
    pivotComposioDisconnect: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:composio-disconnect",
      tag: WS_METHODS.pivotComposioDisconnect,
      onSuccess: bumpConnectorsAndAssistant,
    }),
// @kit group-chat
    pivotGroupChatList: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:server:pivot:group-chat:list",
      tag: WS_METHODS.pivotGroupChatList,
      staleTimeMs: 2_000,
      refreshTrigger: ({ environmentId }) => groupChatRevisionAtom(environmentId),
    }),
    pivotGroupChatSubscribeList: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:server:pivot:group-chat:subscribe-list",
      tag: WS_METHODS.pivotGroupChatSubscribeList,
    }),
    pivotGroupChatGet: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:server:pivot:group-chat:get",
      tag: WS_METHODS.pivotGroupChatGet,
      staleTimeMs: 2_000,
      refreshTrigger: ({ environmentId }) => groupChatRevisionAtom(environmentId),
    }),
    pivotGroupChatSubscribe: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:server:pivot:group-chat:subscribe",
      tag: WS_METHODS.pivotGroupChatSubscribe,
    }),
    pivotGroupChatCreate: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:group-chat:create",
      tag: WS_METHODS.pivotGroupChatCreate,
      onSuccess: bumpGroupChat,
    }),
    pivotGroupChatStart: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:group-chat:start",
      tag: WS_METHODS.pivotGroupChatStart,
      onSuccess: bumpGroupChat,
    }),
    pivotGroupChatPause: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:group-chat:pause",
      tag: WS_METHODS.pivotGroupChatPause,
      onSuccess: bumpGroupChat,
    }),
    pivotGroupChatResume: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:group-chat:resume",
      tag: WS_METHODS.pivotGroupChatResume,
      onSuccess: bumpGroupChat,
    }),
    pivotGroupChatStopAndReport: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:group-chat:stop-and-report",
      tag: WS_METHODS.pivotGroupChatStopAndReport,
      onSuccess: bumpGroupChat,
    }),
    pivotGroupChatInterject: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:group-chat:interject",
      tag: WS_METHODS.pivotGroupChatInterject,
      onSuccess: bumpGroupChat,
    }),
    pivotGroupChatRename: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:group-chat:rename",
      tag: WS_METHODS.pivotGroupChatRename,
      onSuccess: bumpGroupChat,
    }),
    pivotGroupChatDelete: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:pivot:group-chat:delete",
      tag: WS_METHODS.pivotGroupChatDelete,
      onSuccess: bumpGroupChat,
    }),
// @kit *
  };
}
