import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  applyConfidenceCalibration,
  buildSingleTokenClassificationMessages,
  classifyPromptWithLocalRouter,
  parseSingleTokenCompletion,
  sanitizePromptForRouter,
  selectRelevantMistakeExemplars,
} from "./LocalRouterClassifier.ts";
import type { LocalRouterRuntimeServiceShape } from "./LocalRouterRuntimeService.ts";

describe("LocalRouterClassifier (Single-Token + logprobs + Mistake Book + Fallback)", () => {
  it("sanitizes API keys, bearer tokens, and private keys before logging or classifying", () => {
    const raw = [
      "帮我查下鉴权问题",
      "OPENAI_API_KEY=sk-proj-" + "x".repeat(26),
      "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig",
      "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEAn...\n-----END RSA PRIVATE KEY-----",
    ].join("\n");
    const sanitized = sanitizePromptForRouter(raw);
    expect(sanitized).not.toContain("sk-proj-");
    expect(sanitized).not.toContain("eyJhbGciOiJIUzI1Ni");
    expect(sanitized).not.toContain("MIIEowIBAAKCAQEAn");
    expect(sanitized).toContain("[REDACTED_SECRET]");
    expect(sanitized).toContain("[REDACTED_TOKEN]");
    expect(sanitized).toContain("[REDACTED_PRIVATE_KEY]");
  });

  it("parses single-token completion and computes normalized softmax confidence from top_logprobs", () => {
    const parsed = parseSingleTokenCompletion({
      choices: [
        {
          message: { content: "H" },
          logprobs: {
            content: [
              {
                token: "H",
                logprob: -0.1,
                top_logprobs: [
                  { token: "H", logprob: -0.1 },
                  { token: "S", logprob: -2.5 },
                  { token: "F", logprob: -4.0 },
                ],
              },
            ],
          },
        },
      ],
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.tier).toBe("hard");
    expect(parsed?.rawToken).toBe("H");
    expect(parsed?.confidence).toBeGreaterThan(0.85);
    expect(parsed?.confidence).toBeLessThanOrEqual(1);
  });

  it("applies conservative confidence calibration when confidence is below threshold", () => {
    expect(applyConfidenceCalibration("cheap", 0.55, 0.7)).toEqual({
      tier: "standard",
      calibrated: true,
    });
    expect(applyConfidenceCalibration("fast", 0.62, 0.7)).toEqual({
      tier: "standard",
      calibrated: true,
    });
    expect(applyConfidenceCalibration("cheap", 0.91, 0.7)).toEqual({
      tier: "cheap",
      calibrated: false,
    });
    expect(applyConfidenceCalibration("hard", 0.5, 0.7)).toEqual({
      tier: "hard",
      calibrated: false,
    });
  });

  it("retrieves relevant Stage 1 mistake-book exemplars and injects them into few-shot prompt", () => {
    const exemplars = [
      {
        promptSanitized: "修一下数据库连接池并发死锁问题",
        predictedTier: "cheap" as const,
        goldTier: "hard" as const,
      },
      {
        promptSanitized: "把所有按钮的配色改成深蓝色",
        predictedTier: "hard" as const,
        goldTier: "cheap" as const,
      },
    ];
    const picked = selectRelevantMistakeExemplars("请排查一下连接池里的并发死锁根因", exemplars, 2);
    expect(picked).toHaveLength(1);
    expect(picked[0]?.goldTier).toBe("hard");

    const messages = buildSingleTokenClassificationMessages({
      promptSanitized: "请排查一下连接池里的并发死锁根因",
      hasCodeBlock: false,
      attachmentCount: 0,
      turnIndex: 1,
      exemplars: picked,
    });
    expect(messages[0]?.content).toContain("/no_think");
    expect(messages[0]?.content).toContain("=> H");
  });

  it.effect(
    "classifies via mocked local llama-server endpoint and falls back smoothly on timeout/error",
    () =>
      Effect.gen(function* () {
        const mockRuntime: LocalRouterRuntimeServiceShape = {
          getModelsDir: () => "/tmp/models",
          getStatus: () =>
            Effect.succeed({
              llamaServerPath: "/opt/homebrew/bin/llama-server",
              llamaServerAvailable: true,
              state: "ready",
              activePreset: "qwen3-4b-instruct",
              port: 18999,
              activeLoraVersion: null,
              mlxAvailable: false,
              lastUsedAt: null,
              lastError: null,
              models: [],
            }),
          isModelDownloaded: () => true,
          getModelPath: () => "/tmp/models/Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
          downloadModel: () => Effect.die("unused"),
          ensureRunning: () =>
            Effect.succeed({
              endpointUrl: "http://127.0.0.1:18999",
              port: 18999,
              preset: "qwen3-4b-instruct",
              loraVersion: "lora-v1",
            }),
          getActiveEndpointIfReady: () => null,
          touchUsage: () => {},
          stop: () => Effect.die("unused"),
          isMlxAvailable: () => Effect.succeed(false),
        };

        const okFetch: typeof fetch = async () =>
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: { content: "F" },
                  logprobs: {
                    content: [
                      {
                        token: "F",
                        logprob: -0.05,
                        top_logprobs: [
                          { token: "F", logprob: -0.05 },
                          { token: "S", logprob: -3.2 },
                        ],
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );

        const localOk = yield* classifyPromptWithLocalRouter({
          promptText: "给这 25 个表单字段统一补齐 TypeScript 类型和单测",
          runtime: mockRuntime,
          allowColdStart: true,
          fetchImpl: okFetch,
        });
        expect(localOk.tier).toBe("fast");
        expect(localOk.fallbackUsed).toBe(false);
        expect(localOk.engineUsed).toBe("local:qwen3-4b-instruct");
        expect(localOk.loraVersion).toBe("lora-v1");
        expect(localOk.confidence).toBeGreaterThan(0.9);

        // Timeout / HTTP failure falls back to deterministic rule engine cleanly
        const failingFetch: typeof fetch = async () => {
          throw new Error("AbortError: timeout");
        };
        const fallbackRes = yield* classifyPromptWithLocalRouter({
          promptText: "帮我重构并发鉴权架构并排查死锁根因",
          runtime: mockRuntime,
          allowColdStart: true,
          fetchImpl: failingFetch,
        });
        expect(fallbackRes.fallbackUsed).toBe(true);
        expect(fallbackRes.engineUsed).toBe("rule");
        expect(fallbackRes.tier).toBe("hard");
      }),
  );
});
