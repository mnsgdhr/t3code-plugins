import { beforeEach, describe, expect, it } from "@effect/vitest";
import {
  MessageId,
  NodeId,
  type OrchestrationV2Run,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  type ServerProvider,
  type ServerSettings,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import {
  buildFailoverContinuationCommand,
  findUsageLimitFailureForRun,
} from "./SmartRouterFailoverReactor.ts";
import {
  clearSmartRouterQuotaExhausted,
  recordSmartRouterQuotaExhausted,
  resetSmartRouterQuotaTrackerForTests,
} from "./SmartRouterQuotaTracker.ts";
import {
  resetRecentSmartRoutedTurnsForTests,
  resolveSmartRouterSelection,
} from "./SmartRouterResolver.ts";

function buildTestProviders(options?: {
  readonly antigravityQuotaUsed?: number;
  readonly antigravityResetAt?: string;
  readonly codexQuotaUsed?: number;
}): ReadonlyArray<ServerProvider> {
  return [
    {
      instanceId: ProviderInstanceId.make("codex"),
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex",
      enabled: true,
      installed: true,
      version: "0.171.0",
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-11-27T11:40:00.000Z",
      ...(options?.codexQuotaUsed !== undefined
        ? {
            usageLimits: {
              checkedAt: "2026-11-27T11:40:00.000Z",
              windows: [
                {
                  id: "primary",
                  kind: "session" as const,
                  label: "5h window",
                  usedPercent: options.codexQuotaUsed,
                  resetsAt: "2026-11-27T16:00:00.000Z",
                },
              ],
            },
          }
        : {}),
      models: [
        { slug: "gpt-6.2-astra", name: "GPT-6.2-Astra", isCustom: false, capabilities: null },
        { slug: "gpt-6.2-sol", name: "GPT-6.2-Sol", isCustom: false, capabilities: null },
        { slug: "gpt-6.1-terra", name: "GPT-6.1-Terra", isCustom: false, capabilities: null },
      ],
      slashCommands: [],
      skills: [],
    },
    {
      instanceId: ProviderInstanceId.make("antigravity"),
      driver: ProviderDriverKind.make("antigravity"),
      displayName: "Antigravity",
      enabled: true,
      installed: true,
      version: "2.0.0",
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-11-27T11:40:00.000Z",
      ...(options?.antigravityQuotaUsed !== undefined
        ? {
            usageLimits: {
              checkedAt: "2026-11-27T11:40:00.000Z",
              windows: [
                {
                  id: "gemini-pro",
                  kind: "session" as const,
                  label: "Gemini Quota",
                  usedPercent: options.antigravityQuotaUsed,
                  resetsAt: options.antigravityResetAt ?? "2026-11-27T12:00:00.000Z",
                },
              ],
            },
          }
        : {}),
      models: [
        {
          slug: "gemini-4-hydrogen",
          name: "Gemini 4 Hydrogen",
          isCustom: false,
          capabilities: null,
        },
        { slug: "gemini-4-neon", name: "Gemini 4 Neon", isCustom: false, capabilities: null },
        { slug: "claude-opus-5-5", name: "Claude Opus 5.5", isCustom: false, capabilities: null },
      ],
      slashCommands: [],
      skills: [],
    },
  ];
}

const TEST_SETTINGS: Pick<ServerSettings, "providerInstances"> = {
  providerInstances: {
    smartRouter: {
      driver: "smartRouter",
      enabled: true,
      config: {
        routingPolicy: {
          enabled: true,
          autoEscalateOnRework: true,
          preferAuxiliaryCooperation: true,
          tiers: {
            hard: {
              primary: {
                providerInstanceId: "codex",
                model: "gpt-6.2-astra",
                reasoningEffort: "xhigh",
              },
              auxiliary: {
                providerInstanceId: "antigravity",
                model: "claude-opus-5-5",
                reasoningEffort: "high",
              },
            },
            fast: {
              primary: {
                providerInstanceId: "codex",
                model: "gpt-6.2-sol",
                reasoningEffort: "low",
              },
              auxiliary: {
                providerInstanceId: "antigravity",
                model: "gemini-4-hydrogen",
                reasoningEffort: "medium",
              },
            },
            cheap: {
              primary: {
                providerInstanceId: "codex",
                model: "gpt-6.1-terra",
                reasoningEffort: "low",
              },
              auxiliary: {
                providerInstanceId: "antigravity",
                model: "gemini-4-hydrogen",
                reasoningEffort: "low",
              },
            },
            standard: {
              primary: {
                providerInstanceId: "codex",
                model: "gpt-6.2-sol",
                reasoningEffort: "medium",
              },
              auxiliary: {
                providerInstanceId: "antigravity",
                model: "gemini-4-neon",
                reasoningEffort: "high",
              },
            },
          },
        },
      },
    },
  },
} as unknown as Pick<ServerSettings, "providerInstances">;

describe("SmartRouter quota-aware routing & automatic failover", () => {
  beforeEach(() => {
    resetSmartRouterQuotaTrackerForTests();
    resetRecentSmartRoutedTurnsForTests();
  });

  it("skips a model whose usageLimits window is exhausted and routes to healthy codex backup", () => {
    const nowMs = Date.parse("2026-11-27T11:45:00.000Z");
    const providers = buildTestProviders({
      antigravityQuotaUsed: 100,
      antigravityResetAt: "2026-11-27T11:55:00.000Z",
      codexQuotaUsed: 20,
    });

    const resolved = resolveSmartRouterSelection({
      selection: {
        instanceId: ProviderInstanceId.make("smartRouter"),
        model: "smart-cheap",
      },
      promptText: "把导航加一个入口",
      providers,
      settings: TEST_SETTINGS,
      nowMs,
    });

    expect(resolved.routed).toBe(true);
    expect(resolved.selection.instanceId).toBe(ProviderInstanceId.make("codex"));
    expect(resolved.selection.model).toBe("gpt-6.1-terra");
    expect(resolved.quotaFailoverFrom).toEqual({
      providerInstanceId: "antigravity",
      model: "gemini-4-hydrogen",
      resetAt: "2026-11-27T11:55:00.000Z",
    });
    expect(resolved.reason).toContain("额度已用尽");
  });

  it("records runtime cooldown for exhausted model family, switches to codex, and restores on reset or clear", () => {
    const nowMs = Date.parse("2026-11-27T11:45:00.000Z");
    const resetAt = "2026-11-27T11:55:00.000Z";
    const providers = buildTestProviders();

    recordSmartRouterQuotaExhausted({
      providerInstanceId: "antigravity",
      driver: "antigravity",
      model: "gemini-4-hydrogen",
      resetAt,
      nowMs,
    });

    // Both cheap (`gemini-4-hydrogen`) and standard sibling (`gemini-4-neon`) skip exhausted gemini family
    const cheapResolved = resolveSmartRouterSelection({
      selection: {
        instanceId: ProviderInstanceId.make("smartRouter"),
        model: "smart-cheap",
      },
      promptText: "改一下文案",
      providers,
      settings: TEST_SETTINGS,
      nowMs,
    });
    expect(cheapResolved.selection.instanceId).toBe(ProviderInstanceId.make("codex"));
    expect(cheapResolved.selection.model).toBe("gpt-6.1-terra");

    // Once resetAt passes, Antigravity auxiliary becomes eligible again
    const afterReset = resolveSmartRouterSelection({
      selection: {
        instanceId: ProviderInstanceId.make("smartRouter"),
        model: "smart-cheap",
      },
      promptText: "改一下文案",
      providers,
      settings: TEST_SETTINGS,
      nowMs: Date.parse("2026-11-27T11:56:00.000Z"),
    });
    expect(afterReset.selection.instanceId).toBe(ProviderInstanceId.make("antigravity"));
    expect(afterReset.selection.model).toBe("gemini-4-hydrogen");

    // Clear manually before expiry works too
    recordSmartRouterQuotaExhausted({
      providerInstanceId: "antigravity",
      driver: "antigravity",
      model: "gemini-4-hydrogen",
      resetAt: "2026-11-27T12:10:00.000Z",
      nowMs,
    });
    clearSmartRouterQuotaExhausted("antigravity", "gemini-4-hydrogen", "antigravity");
    const cleared = resolveSmartRouterSelection({
      selection: {
        instanceId: ProviderInstanceId.make("smartRouter"),
        model: "smart-cheap",
      },
      promptText: "改一下文案",
      providers,
      settings: TEST_SETTINGS,
      nowMs,
    });
    expect(cleared.selection.instanceId).toBe(ProviderInstanceId.make("antigravity"));
  });

  it("falls back across configured Smart Routing tiers when both primary and auxiliary in-tier are exhausted", () => {
    const nowMs = Date.parse("2026-11-27T11:45:00.000Z");
    const providers = buildTestProviders();

    recordSmartRouterQuotaExhausted({
      providerInstanceId: "antigravity",
      driver: "antigravity",
      model: "gemini-4-hydrogen",
      nowMs,
    });
    recordSmartRouterQuotaExhausted({
      providerInstanceId: "codex",
      driver: "codex",
      model: "gpt-6.1-terra",
      nowMs,
    });

    const resolved = resolveSmartRouterSelection({
      selection: {
        instanceId: ProviderInstanceId.make("smartRouter"),
        model: "smart-cheap",
      },
      promptText: "微调样式",
      providers,
      settings: TEST_SETTINGS,
      nowMs,
    });

    expect(resolved.routed).toBe(true);
    expect(resolved.selection.instanceId).toBe(ProviderInstanceId.make("codex"));
    expect(resolved.selection.model).toBe("gpt-6.2-sol");
  });

  it("detects usage_limit run failure, builds cross-provider continuation command, and stops when all excluded", () => {
    const nowMs = Date.parse("2026-11-27T11:45:00.000Z");
    const providers = buildTestProviders();
    const threadId = ThreadId.make("thread-failover-test");
    const runId = RunId.make("run:thread:test:ordinal:19");
    const rootNodeId = NodeId.make("node:root:19");

    const failedRun: OrchestrationV2Run = {
      id: runId,
      threadId,
      ordinal: 19,
      providerInstanceId: ProviderInstanceId.make("antigravity"),
      modelSelection: {
        instanceId: ProviderInstanceId.make("antigravity"),
        model: "gemini-4-hydrogen",
      },
      providerThreadId: null,
      userMessageId: MessageId.make("msg-user-19"),
      rootNodeId,
      activeAttemptId: null,
      status: "failed",
      requestedAt: DateTime.makeUnsafe("2026-11-27T11:43:32.000Z"),
      startedAt: DateTime.makeUnsafe("2026-11-27T11:43:32.768Z"),
      completedAt: DateTime.makeUnsafe("2026-11-27T11:43:34.345Z"),
      checkpointId: null,
      contextHandoffId: null,
    };

    const turnItems = [
      {
        id: TurnItemId.make("turn-item:err:19"),
        threadId,
        runId,
        nodeId: rootNodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 19000004,
        status: "failed" as const,
        title: "Usage limit reached",
        startedAt: DateTime.makeUnsafe("2026-11-27T11:43:34.340Z"),
        completedAt: DateTime.makeUnsafe("2026-11-27T11:43:34.340Z"),
        updatedAt: DateTime.makeUnsafe("2026-11-27T11:43:34.340Z"),
        type: "error" as const,
        failure: {
          class: "usage_limit" as const,
          message: "Individual quota reached. Resets in 9m28s.",
          code: "RESOURCE_EXHAUSTED",
          retryable: true,
          resetAt: "2026-11-27T11:53:02.310Z",
        },
      },
    ];

    const failure = findUsageLimitFailureForRun(failedRun, turnItems);
    expect(failure?.class).toBe("usage_limit");
    expect(failure?.resetAt).toBe("2026-11-27T11:53:02.310Z");

    const backup = resolveSmartRouterSelection({
      selection: {
        instanceId: ProviderInstanceId.make("smartRouter"),
        model: "smart-auto",
      },
      promptText: "新增技术分析导航",
      providers,
      settings: TEST_SETTINGS,
      overrideClassification: { tier: "cheap", reason: "自动故障转移" },
      nowMs,
      excludeTargets: new Set(["antigravity::gemini-4-hydrogen"]),
    });
    expect(backup.routed).toBe(true);
    expect(backup.selection.instanceId).toBe(ProviderInstanceId.make("codex"));
    expect(backup.selection.model).toBe("gpt-6.1-terra");

    const cmd = buildFailoverContinuationCommand({
      threadId,
      failedRun,
      backupSelection: backup.selection,
      failoverCount: 1,
      failedProviderId: "antigravity",
      failedModel: "gemini-4-hydrogen",
    });
    expect(cmd.type).toBe("message.dispatch");
    if (cmd.type === "message.dispatch") {
      expect(cmd.manualContinuationOfRunId).toBe(runId);
      expect(cmd.modelSelection?.instanceId).toBe(ProviderInstanceId.make("codex"));
      expect(cmd.modelSelection?.model).toBe("gpt-6.1-terra");
    }

    // If all candidates have been tried/excluded, failover stops cleanly rather than looping
    const exhaustedAll = resolveSmartRouterSelection({
      selection: {
        instanceId: ProviderInstanceId.make("smartRouter"),
        model: "smart-auto",
      },
      promptText: "新增技术分析导航",
      providers,
      settings: TEST_SETTINGS,
      nowMs,
      excludeTargets: new Set([
        "antigravity::gemini-4-hydrogen",
        "antigravity::gemini-4-neon",
        "antigravity::claude-opus-5-5",
        "codex::gpt-6.2-astra",
        "codex::gpt-6.2-sol",
        "codex::gpt-6.1-terra",
      ]),
    });
    expect(exhaustedAll.routed).toBe(false);
  });
});
