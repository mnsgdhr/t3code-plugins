import {
  DEFAULT_PIVOT_ROUTER_CLASSIFIER_CONFIG,
  type PivotLocalRouterModelPreset,
  type PivotModelTier,
  type PivotRouterClassifierConfig,
  type PivotRouterDecisionRecord,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { postJsonWithTimeout } from "./LocalLlmClient.ts";
import { classifyPromptModelTier } from "./SmartRouterResolver.ts";
import {
  LOCAL_ROUTER_MODEL_PRESETS,
  type LocalRouterRuntimeServiceShape,
} from "./LocalRouterRuntimeService.ts";
import { buildTrigramSet, jaccardSimilarity } from "./textSimilarity.ts";

export interface MistakeExemplar {
  readonly promptSanitized: string;
  readonly goldTier: PivotModelTier;
  readonly predictedTier: PivotModelTier;
}

export interface RouterClassificationResult {
  readonly tier: PivotModelTier;
  readonly confidence: number | null;
  readonly latencyMs: number;
  readonly engineUsed: string;
  readonly modelUsed: string | null;
  readonly loraVersion: string | null;
  readonly fallbackUsed: boolean;
  readonly reason: string;
  readonly rawToken: string | null;
}

const TOKEN_TO_TIER: Readonly<Record<string, PivotModelTier>> = {
  H: "hard",
  F: "fast",
  C: "cheap",
  S: "standard",
};

const TIER_TO_TOKEN: Readonly<Record<PivotModelTier, string>> = {
  hard: "H",
  fast: "F",
  cheap: "C",
  standard: "S",
};

const TIER_LABEL_ZH: Readonly<Record<PivotModelTier, string>> = {
  hard: "强推理档",
  fast: "高速批量档",
  cheap: "经济轻量档",
  standard: "均衡主力档",
};

/**
 * Redacts API keys, tokens, PEM private keys, and truncates long prompts before
 * sending to the local classifier or storing in SQLite telemetry.
 */
export function sanitizePromptForRouter(raw: string, maxChars = 2000): string {
  const redacted = raw
    .replace(
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
      "[REDACTED_PRIVATE_KEY]",
    )
    .replace(
      /\b(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{20,})\b/g,
      "[REDACTED_SECRET]",
    )
    .replace(/\b(Bearer\s+)[A-Za-z0-9._-]{16,}\b/gi, "$1[REDACTED_TOKEN]")
    .trim();
  if (redacted.length <= maxChars) return redacted;
  return `${redacted.slice(0, maxChars)}…`;
}

/**
 * Stage 1 Mistake-Book retrieval: picks the top-K most relevant past corrected
 * decisions using zero-dependency character/token similarity (0ms).
 */
export function selectRelevantMistakeExemplars(
  promptSanitized: string,
  exemplars: ReadonlyArray<MistakeExemplar>,
  maxCount = 4,
): ReadonlyArray<MistakeExemplar> {
  if (exemplars.length === 0 || maxCount <= 0) return [];
  const querySet = buildTrigramSet(promptSanitized);
  const scored = exemplars
    .map((ex) => ({
      ex,
      score: jaccardSimilarity(querySet, buildTrigramSet(ex.promptSanitized)),
    }))
    .filter((entry) => entry.score > 0.04)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, maxCount).map((entry) => entry.ex);
}

export function buildSingleTokenClassificationMessages(input: {
  readonly promptSanitized: string;
  readonly hasCodeBlock: boolean;
  readonly attachmentCount: number;
  readonly turnIndex: number;
  readonly exemplars: ReadonlyArray<MistakeExemplar>;
}): ReadonlyArray<{ readonly role: "system" | "user"; readonly content: string }> {
  const systemLines = [
    "/no_think",
    "你是代码与智能体任务路由器。请根据用户任务的真实难度和工作量，从以下 4 个档位中只输出 1 个大写字母：",
    "H = 强推理档：架构设计、并发/死锁/竞态/安全鉴权、疑难根因排查、跨模块重构、复杂算法与强推理（即使文字很短）。",
    "F = 高速批量档：工作量大但逻辑明确重复的多文件改造、批量改名、样板代码、批量补单测、报表导出、日志批量处理。",
    "C = 经济轻量档：简单问答、概念解释、翻译润色、单点文案/样式/注释小微调、轻量查询。",
    "S = 均衡主力档：常规中等复杂度功能开发、普通 Bug 修复、常规组件实现。",
    "严格要求：仅输出 H、F、C 或 S 中的一个字母，禁止输出任何其他字符或解释。",
  ];

  if (input.exemplars.length > 0) {
    systemLines.push("参考历史纠偏案例：");
    for (const ex of input.exemplars) {
      const snippet = ex.promptSanitized.slice(0, 120).replace(/\s+/g, " ");
      systemLines.push(`- 「${snippet}」 => ${TIER_TO_TOKEN[ex.goldTier]}`);
    }
  }

  const metaLine = `[特征: 字数=${String(input.promptSanitized.length)}, 代码块=${input.hasCodeBlock ? "有" : "无"}, 附件=${String(input.attachmentCount)}, 轮次=${String(input.turnIndex)}]`;
  const userContent = `${metaLine}\n任务内容：\n${input.promptSanitized.slice(0, 1500)}`;

  return [
    { role: "system", content: systemLines.join("\n") },
    { role: "user", content: userContent },
  ];
}

export interface ParsedSingleTokenResponse {
  readonly tier: PivotModelTier;
  readonly rawToken: string;
  readonly confidence: number | null;
}

export function parseSingleTokenCompletion(payload: unknown): ParsedSingleTokenResponse | null {
  if (!payload || typeof payload !== "object") return null;
  const choices = (payload as { readonly choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const first = choices[0] as {
    readonly message?: { readonly content?: unknown };
    readonly text?: unknown;
    readonly logprobs?: {
      readonly content?: ReadonlyArray<{
        readonly token?: unknown;
        readonly logprob?: unknown;
        readonly top_logprobs?: ReadonlyArray<{
          readonly token?: unknown;
          readonly logprob?: unknown;
        }>;
      }>;
    };
  };

  const contentStr =
    typeof first.message?.content === "string"
      ? first.message.content
      : typeof first.text === "string"
        ? first.text
        : "";
  const matchedLetter = /[HFCS]/i.exec(contentStr.trim())?.[0]?.toUpperCase() ?? null;

  const firstLogprobEntry = first.logprobs?.content?.[0];
  let confidence: number | null = null;
  let tokenFromLogprobs: string | null = null;

  if (firstLogprobEntry?.top_logprobs && Array.isArray(firstLogprobEntry.top_logprobs)) {
    const classMass = new Map<string, number>();
    for (const item of firstLogprobEntry.top_logprobs) {
      if (typeof item.token !== "string" || typeof item.logprob !== "number") continue;
      const letter = /[HFCS]/i.exec(item.token.trim())?.[0]?.toUpperCase();
      if (!letter) continue;
      const prob = Math.exp(item.logprob);
      classMass.set(letter, (classMass.get(letter) ?? 0) + prob);
    }
    let totalMass = 0;
    let bestLetter: string | null = null;
    let bestProb = -1;
    for (const [letter, prob] of classMass.entries()) {
      totalMass += prob;
      if (prob > bestProb) {
        bestProb = prob;
        bestLetter = letter;
      }
    }
    if (bestLetter && totalMass > 0) {
      tokenFromLogprobs = bestLetter;
      const chosenLetter = matchedLetter ?? bestLetter;
      const chosenMass = classMass.get(chosenLetter) ?? bestProb;
      confidence = Math.max(0, Math.min(1, chosenMass / totalMass));
    }
  } else if (typeof firstLogprobEntry?.logprob === "number") {
    confidence = Math.max(0, Math.min(1, Math.exp(firstLogprobEntry.logprob)));
  }

  const finalLetter = matchedLetter ?? tokenFromLogprobs;
  if (!finalLetter) return null;
  const tier = TOKEN_TO_TIER[finalLetter];
  if (!tier) return null;
  return {
    tier,
    rawToken: finalLetter,
    confidence,
  };
}

export function applyConfidenceCalibration(
  tier: PivotModelTier,
  confidence: number | null,
  minConfidence: number,
): { readonly tier: PivotModelTier; readonly calibrated: boolean } {
  if (confidence === null || confidence >= minConfidence) {
    return { tier, calibrated: false };
  }
  if (tier === "cheap" || tier === "fast") {
    return { tier: "standard", calibrated: true };
  }
  return { tier, calibrated: false };
}

async function invokeOpenAiSingleTokenClassifier(input: {
  readonly endpointUrl: string;
  readonly model: string;
  readonly apiKey?: string | null;
  readonly messages: ReadonlyArray<{ readonly role: "system" | "user"; readonly content: string }>;
  readonly timeoutMs: number;
  readonly useLlamaGrammar?: boolean;
  readonly fetchImpl?: typeof fetch;
}): Promise<ParsedSingleTokenResponse> {
  const baseUrl = input.endpointUrl.replace(/\/+$/, "");
  const url = baseUrl.endsWith("/v1")
    ? `${baseUrl}/chat/completions`
    : baseUrl.endsWith("/chat/completions")
      ? baseUrl
      : `${baseUrl}/v1/chat/completions`;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (input.apiKey) {
    headers.Authorization = `Bearer ${input.apiKey}`;
  }

  const body: Record<string, unknown> = {
    model: input.model,
    messages: input.messages,
    temperature: 0,
    max_tokens: 1,
    logprobs: true,
    top_logprobs: 5,
    ...(input.useLlamaGrammar ? { grammar: 'root ::= "H" | "F" | "C" | "S"' } : {}),
  };

  let json: unknown;
  if (input.fetchImpl) {
    const response = await input.fetchImpl(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(Math.max(150, input.timeoutMs)),
    });
    if (!response.ok) {
      throw new Error(`Classifier HTTP ${String(response.status)}`);
    }
    json = await response.json();
  } else {
    const res = await postJsonWithTimeout(url, headers, JSON.stringify(body), input.timeoutMs);
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Classifier HTTP ${String(res.status)}`);
    }
    json = JSON.parse(res.body) as unknown;
  }

  const parsed = parseSingleTokenCompletion(json);
  if (!parsed) {
    throw new Error("Classifier returned unparseable single-token response");
  }
  return parsed;
}

export function extractMistakeExemplarsFromDecisions(
  records: ReadonlyArray<PivotRouterDecisionRecord>,
): ReadonlyArray<MistakeExemplar> {
  return records
    .filter((rec) => rec.isMistakeExemplar && rec.goldTier !== null)
    .map((rec) => ({
      promptSanitized: rec.promptSanitized,
      goldTier: rec.goldTier!,
      predictedTier: rec.predictedTier,
    }));
}

export const classifyPromptWithLocalRouter = Effect.fn("LocalRouterClassifier.classify")(
  function* (input: {
    readonly promptText: string;
    readonly attachmentCount?: number;
    readonly turnIndex?: number;
    readonly config?: PivotRouterClassifierConfig | null;
    readonly exemplars?: ReadonlyArray<MistakeExemplar>;
    readonly runtime?: LocalRouterRuntimeServiceShape | null;
    readonly activeLora?: { readonly versionId: string; readonly filePath: string | null } | null;
    readonly hostEnv?: Readonly<Record<string, string | undefined>>;
    readonly allowColdStart?: boolean;
    readonly overrideEngine?: PivotRouterClassifierConfig["engine"];
    readonly overridePreset?: PivotLocalRouterModelPreset;
    readonly fetchImpl?: typeof fetch;
  }): Effect.fn.Return<RouterClassificationResult> {
    const startedAt = performance.now();
    const config = input.config ?? DEFAULT_PIVOT_ROUTER_CLASSIFIER_CONFIG;
    const engine = input.overrideEngine ?? config.engine;
    const preset = input.overridePreset ?? config.localModelPreset;
    const sanitized = sanitizePromptForRouter(input.promptText);
    const hasCodeBlock = /```|function\s+|class\s+|import\s+|SELECT\s+|CREATE TABLE/i.test(
      input.promptText,
    );
    const attachmentCount = input.attachmentCount ?? 0;
    const turnIndex = input.turnIndex ?? 0;

    const runRuleFallback = (
      fallbackUsed: boolean,
      prefix?: string,
    ): RouterClassificationResult => {
      const rule = classifyPromptModelTier(input.promptText);
      return {
        tier: rule.tier,
        confidence: null,
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        engineUsed: "rule",
        modelUsed: null,
        loraVersion: null,
        fallbackUsed,
        reason: prefix ? `${prefix}（已回落规则：${rule.reason}）` : rule.reason,
        rawToken: TIER_TO_TOKEN[rule.tier],
      };
    };

    if (engine === "rule") {
      return runRuleFallback(false);
    }

    const relevantExemplars = config.enableMistakeBookFewShot
      ? selectRelevantMistakeExemplars(sanitized, input.exemplars ?? [], 4)
      : [];
    const messages = buildSingleTokenClassificationMessages({
      promptSanitized: sanitized,
      hasCodeBlock,
      attachmentCount,
      turnIndex,
      exemplars: relevantExemplars,
    });

    if (engine === "openai_compatible") {
      const endpoint = config.customEndpointUrl.trim();
      const model = config.customModelId.trim();
      if (!endpoint || !model) {
        return runRuleFallback(true, "未配置自定义判档端点");
      }
      const apiKeyEnvName = config.customApiKeyEnv.trim();
      const apiKey = apiKeyEnvName ? (input.hostEnv?.[apiKeyEnvName] ?? null) : null;

      const outcome = yield* Effect.tryPromise({
        try: () =>
          invokeOpenAiSingleTokenClassifier({
            endpointUrl: endpoint,
            model,
            apiKey,
            messages,
            timeoutMs: config.timeoutMs,
            useLlamaGrammar: false,
            ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
          }),
        catch: (err) => (err instanceof Error ? err.message : String(err)),
      }).pipe(Effect.result);

      if (outcome._tag === "Failure") {
        return runRuleFallback(true, `自定义判档异常: ${outcome.failure}`);
      }

      const calibrated = applyConfidenceCalibration(
        outcome.success.tier,
        outcome.success.confidence,
        config.minConfidence,
      );
      const confPct =
        outcome.success.confidence !== null
          ? `${String(Math.round(outcome.success.confidence * 100))}%`
          : "n/a";
      return {
        tier: calibrated.tier,
        confidence: outcome.success.confidence,
        latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
        engineUsed: "openai_compatible",
        modelUsed: model,
        loraVersion: null,
        fallbackUsed: false,
        reason: calibrated.calibrated
          ? `${model} 判档置信度偏低 (${confPct})，保守升至${TIER_LABEL_ZH[calibrated.tier]}`
          : `${model} 单 Token 判档 → ${TIER_LABEL_ZH[calibrated.tier]} (置信度 ${confPct})`,
        rawToken: outcome.success.rawToken,
      };
    }

    // local_managed (llama-server + Qwen3-4B / Qwen3-8B)
    if (!input.runtime) {
      return runRuleFallback(true, "本地托管运行时未启用");
    }

    if (!input.runtime.isModelDownloaded(preset)) {
      return runRuleFallback(true, `本地模型 ${preset} 尚未下载`);
    }

    const endpointResult = yield* input.runtime
      .ensureRunning({
        preset,
        loraPath: input.activeLora?.filePath ?? null,
        loraVersion: input.activeLora?.versionId ?? null,
        idleUnloadMinutes: config.idleUnloadMinutes,
        allowColdStart: input.allowColdStart ?? false,
      })
      .pipe(Effect.result);

    if (endpointResult._tag === "Failure" || endpointResult.success === null) {
      return runRuleFallback(
        true,
        endpointResult._tag === "Failure"
          ? `本地模型启动失败: ${endpointResult.failure.message}`
          : `本地模型 ${preset} 正在后台预热`,
      );
    }

    const running = endpointResult.success;
    const presetSpec = LOCAL_ROUTER_MODEL_PRESETS[preset];

    const classifyResult = yield* Effect.tryPromise({
      try: () =>
        invokeOpenAiSingleTokenClassifier({
          endpointUrl: running.endpointUrl,
          model: presetSpec.filename,
          messages,
          timeoutMs: config.timeoutMs,
          useLlamaGrammar: true,
          ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
        }),
      catch: (err) => (err instanceof Error ? err.message : String(err)),
    }).pipe(Effect.result);

    if (classifyResult._tag === "Failure") {
      return runRuleFallback(true, `本地判档超时/异常: ${classifyResult.failure}`);
    }

    input.runtime.touchUsage(config.idleUnloadMinutes);
    const parsed = classifyResult.success;
    const calibrated = applyConfidenceCalibration(
      parsed.tier,
      parsed.confidence,
      config.minConfidence,
    );
    const confPct =
      parsed.confidence !== null ? `${String(Math.round(parsed.confidence * 100))}%` : "n/a";
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
    const modelLabel = running.loraVersion ? `${preset} (${running.loraVersion})` : preset;

    return {
      tier: calibrated.tier,
      confidence: parsed.confidence,
      latencyMs,
      engineUsed: `local:${preset}`,
      modelUsed: presetSpec.filename,
      loraVersion: running.loraVersion,
      fallbackUsed: false,
      reason: calibrated.calibrated
        ? `${modelLabel} 判档置信度 ${confPct} < ${String(Math.round(config.minConfidence * 100))}%，保守升至${TIER_LABEL_ZH[calibrated.tier]}`
        : `${modelLabel} 判档 → ${TIER_LABEL_ZH[calibrated.tier]} (${String(latencyMs)}ms · 置信度 ${confPct}${relevantExemplars.length > 0 ? ` · 错题参考 ${String(relevantExemplars.length)} 条` : ""})`,
      rawToken: parsed.rawToken,
    };
  },
);
