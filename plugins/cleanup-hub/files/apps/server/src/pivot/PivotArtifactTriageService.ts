import {
  isProviderAvailable,
  isProviderTextGenerationCapable,
  type ModelSelection,
  type PivotArtifactLifecycle,
  type PivotArtifactSessionRef,
  type PivotArtifactVerdict,
  type PivotCleanupBenchmarkDecision,
  type PivotCleanupBenchmarkInput,
  type PivotCleanupBenchmarkResult,
  type PivotCleanupBenchmarkRow,
  type PivotCleanupConfig,
  type PivotLocalRouterModelPreset,
  type PivotTrackedArtifact,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { postLocalChatCompletion } from "./LocalLlmClient.ts";
import {
  LocalRouterRuntimeService,
  type RunningLocalRouterEndpoint,
} from "./LocalRouterRuntimeService.ts";

function scoreCuratorModelStrength(modelSlug: string, providerLabel?: string): number {
  const m = modelSlug.toLowerCase();
  const p = (providerLabel ?? "").toLowerCase();
  if (/\b(?:mini|haiku|flash|nano|lite|luna|free|hydrogen)\b|vision-exp|uncensored/.test(m)) {
    return 38;
  }
  if (/(?:claude-)?opus/.test(m)) return 100;
  if (
    /gpt-6(?:\.\d+)?.*(?:astra|sol|terra|pro|max)|gpt-5\.4|gpt-5\.3-codex|gpt-5\.2|o3\b/.test(m)
  ) {
    return 96;
  }
  if (/gpt-6\b|gpt-6\.\d+/.test(m)) return 92;
  if (
    /(?:claude-)?sonnet|gemini-4.*(?:neon|carbon|argon|pro)|gemini-3.*pro|gemini-2\.5-pro|codex-max|codex-latest/.test(
      m,
    )
  ) {
    return 88;
  }
  if (/deepseek.*pro|qwen.*max|kimi-k3/.test(m)) return 82;
  if (/gpt-5|gpt-4\.1|gemini|codex/.test(m)) return 76;
  if (p.includes("claude") || p.includes("codex")) return 70;
  return 55;
}

export interface TriageCandidateInput {
  readonly filePath: string;
  readonly projectRoot: string | null;
  readonly sizeBytes: number;
  readonly inGit: boolean;
  readonly gitDirty: boolean;
  readonly ageDays: number;
  readonly referenceCount: number;
  readonly sourceAgent: string;
  readonly sessionRef: PivotArtifactSessionRef | null;
  readonly safetyBlocked: boolean;
  readonly forceReviewOnly: boolean;
  readonly safetyBlockers: ReadonlyArray<string>;
  readonly preferredLanguage?: string | undefined;
  readonly skipLlm?: boolean | undefined;
}

function resolvePreferredLanguage(preferredLanguage?: string): string {
  const trimmed = preferredLanguage?.trim();
  if (trimmed && trimmed !== "system") return trimmed;
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale || "zh-CN";
  } catch {
    return "zh-CN";
  }
}

function isChineseLanguage(lang: string): boolean {
  return lang.toLowerCase().startsWith("zh");
}

export interface TriageDecision {
  readonly lifecycle: PivotArtifactLifecycle;
  readonly verdict: PivotArtifactVerdict;
  readonly confidence: number;
  readonly reason: string;
  readonly modelUsed: string;
}

const OBVIOUS_EPHEMERAL_NAME_PATTERN =
  /(?:^|[._-])(?:tmp|temp|debug|scratch|dump|trace|repro|bench|snapshot)(?:[._-]|$)|\.(?:tmp|bak|orig|part|log|ndjson)$/i;
const LARGE_FILE_ESCALATION_BYTES = 50 * 1024 * 1024;

function heuristicTriageCandidate(input: TriageCandidateInput, pathApi: Path.Path): TriageDecision {
  const lang = resolvePreferredLanguage(input.preferredLanguage);
  const zh = isChineseLanguage(lang);

  if (input.safetyBlocked) {
    return {
      lifecycle: "L3_permanent",
      verdict: "must_keep",
      confidence: 1,
      reason:
        input.safetyBlockers[0] ??
        (zh ? "受安全护栏保护，禁止自动删除" : "Protected by safety guard"),
      modelUsed: "safety-guard",
    };
  }
  const baseName = pathApi.basename(input.filePath);
  const lowerPath = input.filePath.toLowerCase();
  const inScratch = lowerPath.includes("pivot-scratch") || lowerPath.includes("/tmp/");

  if (inScratch) {
    return {
      lifecycle: "L0_ephemeral",
      verdict: input.forceReviewOnly ? "needs_review" : "safe_delete",
      confidence: 0.96,
      reason: zh
        ? "位于独立临时草稿目录，任务结束后可安全清理"
        : "File resides in an isolated scratch/temp directory",
      modelUsed: "heuristic",
    };
  }

  if (
    !input.inGit &&
    !input.forceReviewOnly &&
    OBVIOUS_EPHEMERAL_NAME_PATTERN.test(baseName) &&
    (input.ageDays >= 1 || input.sessionRef?.status === "completed")
  ) {
    return {
      lifecycle: input.ageDays >= 1 ? "L1_daily" : "L0_ephemeral",
      verdict: "safe_delete",
      confidence: 0.91,
      reason: zh
        ? input.sessionRef
          ? `已完成 ${input.sessionRef.agent} 会话留下的临时/调试文件`
          : "未入 Git 的临时/调试文件"
        : input.sessionRef
          ? `Temporary artifact (${baseName}) from completed ${input.sessionRef.agent} session`
          : `Untracked temporary/debug artifact (${baseName})`,
      modelUsed: "heuristic",
    };
  }

  if (input.sessionRef?.status === "active") {
    return {
      lifecycle: "L2_milestone",
      verdict: "must_keep",
      confidence: 0.85,
      reason: zh
        ? `正被进行中的 ${input.sessionRef.agent} 会话使用`
        : `Referenced by active ${input.sessionRef.agent} session (${input.sessionRef.title})`,
      modelUsed: "heuristic",
    };
  }

  return {
    lifecycle: input.referenceCount > 1 ? "L2_milestone" : "L1_daily",
    verdict: "needs_review",
    confidence: 0.55,
    reason: zh
      ? input.forceReviewOnly
        ? "高价值文件类型（如归档/文档/数据），需人工确认后再处理"
        : input.sessionRef
          ? `关联 ${input.sessionRef.agent} 会话的未跟踪文件，用途不确定，请确认`
          : "未入 Git 且生命周期不明确的文件，请人工确认"
      : input.forceReviewOnly
        ? (input.safetyBlockers[0] ?? "High-value file type requires human review")
        : input.sessionRef
          ? `Untracked file linked to ${input.sessionRef.agent} session "${input.sessionRef.title}": review before removing`
          : "Untracked file with unclear lifecycle: review before removing",
    modelUsed: "heuristic",
  };
}

function buildTriagePrompt(input: TriageCandidateInput): string {
  const lang = resolvePreferredLanguage(input.preferredLanguage);
  const languageRule = isChineseLanguage(lang)
    ? '- Write the "reason" field in concise Simplified Chinese (1 short sentence, <= 35 Chinese characters), clearly explaining what the file is and why it should be kept, reviewed, or deleted.'
    : `- Write the "reason" field in concise ${lang} (1 short sentence, <= 120 characters).`;
  const sessionText = input.sessionRef
    ? `Linked agent session: agent=${input.sessionRef.agent}, status=${input.sessionRef.status}, title="${input.sessionRef.title}", summary="${input.sessionRef.summary}", timestamp=${input.sessionRef.timestamp ?? "unknown"}`
    : "Linked agent session: none";
  return [
    "You are Pivot-T3's file lifecycle & cleanup triage assistant.",
    "Classify this single file on disk and return STRICT JSON only with keys:",
    '{"lifecycle":"L0_ephemeral"|"L1_daily"|"L2_milestone"|"L3_permanent","verdict":"safe_delete"|"must_keep"|"needs_review","confidence":0.0-1.0,"reason":"concise 1-sentence reason"}',
    "Rules:",
    "- Never mark source code, valuable documents, or uncertain files as safe_delete.",
    "- Only output safe_delete with confidence >= 0.9 when the file is clearly throwaway/temporary/superseded debug output.",
    "- When unsure, always choose needs_review.",
    languageRule,
    "",
    `File path: ${input.filePath}`,
    `Project root: ${input.projectRoot ?? "none"}`,
    `Size bytes: ${input.sizeBytes}`,
    `In git: ${input.inGit}, git dirty: ${input.gitDirty}`,
    `Age days: ${input.ageDays}, reference count: ${input.referenceCount}`,
    `Source agent: ${input.sourceAgent}`,
    `Safety blockers: ${input.safetyBlockers.join("; ") || "none"}`,
    sessionText,
  ].join("\n");
}

function parseTriageJson(raw: string): {
  readonly lifecycle: PivotArtifactLifecycle;
  readonly verdict: PivotArtifactVerdict;
  readonly confidence: number;
  readonly reason: string;
} | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
    const lifecycle: PivotArtifactLifecycle =
      parsed.lifecycle === "L0_ephemeral" ||
      parsed.lifecycle === "L1_daily" ||
      parsed.lifecycle === "L2_milestone" ||
      parsed.lifecycle === "L3_permanent"
        ? parsed.lifecycle
        : "L2_milestone";
    const verdict: PivotArtifactVerdict =
      parsed.verdict === "safe_delete" ||
      parsed.verdict === "must_keep" ||
      parsed.verdict === "needs_review"
        ? parsed.verdict
        : "needs_review";
    const confidence =
      typeof parsed.confidence === "number" && Number.isFinite(parsed.confidence)
        ? Math.min(1, Math.max(0, parsed.confidence))
        : 0.5;
    const reason =
      typeof parsed.reason === "string" && parsed.reason.trim().length > 0
        ? parsed.reason.trim().slice(0, 240)
        : "Classified by cleanup model";
    return { lifecycle, verdict, confidence, reason };
  } catch {
    return null;
  }
}

export interface ProjectAgentCandidateInput {
  readonly artifactId: string;
  readonly filePath: string;
  readonly relativePath: string;
  readonly sizeBytes: number;
  readonly inGit: boolean;
  readonly pinned: boolean;
  readonly ageDays: number;
  readonly codeReferences: ReadonlyArray<string>;
  readonly sessionRef: PivotArtifactSessionRef | null;
}

export interface ProjectAgentBatchAnalysisOutput {
  readonly agentUsed: string;
  readonly groupSummary: string;
  readonly items: ReadonlyArray<{
    readonly artifactId: string;
    readonly filePath: string;
    readonly description: string;
    readonly advice: string;
    readonly verdict: PivotArtifactVerdict;
    readonly lifecycle: PivotArtifactLifecycle;
    readonly confidence: number;
    readonly codeReferences: ReadonlyArray<string>;
  }>;
}

function buildProjectAgentPrompt(input: {
  readonly projectName: string;
  readonly projectRoot: string | null;
  readonly projectOverview: string;
  readonly recentCommits: ReadonlyArray<string>;
  readonly preferredLanguage?: string | undefined;
  readonly candidates: ReadonlyArray<ProjectAgentCandidateInput>;
}): string {
  const lang = resolvePreferredLanguage(input.preferredLanguage);
  const zh = isChineseLanguage(lang);
  const languageRule = zh
    ? "Write all human-facing fields (groupSummary, description, advice) in concise, plain Simplified Chinese. Avoid generic filler."
    : `Write all human-facing fields (groupSummary, description, advice) in concise ${lang}.`;

  const fileBlocks = input.candidates.map((c, idx) => {
    const refs =
      c.codeReferences.length > 0
        ? `Code references found in repo:\n    - ${c.codeReferences.join("\n    - ")}`
        : "Code references found in repo: none found by filename grep";
    const sess = c.sessionRef
      ? `Linked session: [${c.sessionRef.agent}] ${c.sessionRef.title} (${c.sessionRef.status}): ${c.sessionRef.summary}`
      : "Linked session: none";
    return [
      `[${idx + 1}] artifactId=${c.artifactId}`,
      `  path: ${c.relativePath} (${c.sizeBytes} bytes, age=${c.ageDays}d, inGit=${c.inGit}, pinned=${c.pinned})`,
      `  ${refs}`,
      `  ${sess}`,
    ].join("\n");
  });

  return [
    `You are the local coding agent responsible for project "${input.projectName}" (${input.projectRoot ?? "unknown root"}).`,
    "The user is deciding whether these untracked files can be cleaned up to reclaim disk space.",
    "Give a grounded, accurate explanation of what each file actually is in THIS project, whether code depends on it or if it can be regenerated, and a concrete cleanup recommendation.",
    languageRule,
    "Return STRICT JSON ONLY with this exact shape:",
    '{"groupSummary":"1-2 concise sentences summarizing these files in this project and overall advice","items":[{"artifactId":"...","description":"what this file actually is & code usage","advice":"concrete keep/delete/rebuild recommendation","verdict":"must_keep"|"safe_delete"|"needs_review","lifecycle":"L0_ephemeral"|"L1_daily"|"L2_milestone"|"L3_permanent","confidence":0.0-1.0}]}',
    "Safety rules:",
    "- If code in the repo actively reads a precomputed table/database/asset or it takes hours to regenerate, choose must_keep.",
    "- If a file is clearly an expired experiment/sample/benchmark report/one-off dump not needed by production code, choose safe_delete (confidence >= 0.9).",
    "- If genuinely uncertain, choose needs_review.",
    "",
    input.projectOverview ? `Project docs/config excerpt:\n${input.projectOverview}\n` : "",
    input.recentCommits.length > 0
      ? `Recent git commits:\n${input.recentCommits.join("\n")}\n`
      : "",
    "Files to evaluate:",
    ...fileBlocks,
  ]
    .filter((line) => line.length > 0)
    .join("\n");
}

function parseProjectAgentJson(raw: string): {
  readonly groupSummary: string;
  readonly byId: ReadonlyMap<
    string,
    {
      readonly description: string;
      readonly advice: string;
      readonly verdict: PivotArtifactVerdict;
      readonly lifecycle: PivotArtifactLifecycle;
      readonly confidence: number;
    }
  >;
} | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
    const groupSummary =
      typeof parsed.groupSummary === "string" ? parsed.groupSummary.trim().slice(0, 400) : "";
    const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
    const byId = new Map<
      string,
      {
        readonly description: string;
        readonly advice: string;
        readonly verdict: PivotArtifactVerdict;
        readonly lifecycle: PivotArtifactLifecycle;
        readonly confidence: number;
      }
    >();
    for (const item of rawItems) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const id = typeof obj.artifactId === "string" ? obj.artifactId.trim() : "";
      if (!id) continue;
      const lifecycle: PivotArtifactLifecycle =
        obj.lifecycle === "L0_ephemeral" ||
        obj.lifecycle === "L1_daily" ||
        obj.lifecycle === "L2_milestone" ||
        obj.lifecycle === "L3_permanent"
          ? obj.lifecycle
          : "L2_milestone";
      const verdict: PivotArtifactVerdict =
        obj.verdict === "safe_delete" ||
        obj.verdict === "must_keep" ||
        obj.verdict === "needs_review"
          ? obj.verdict
          : "needs_review";
      const confidence =
        typeof obj.confidence === "number" && Number.isFinite(obj.confidence)
          ? Math.min(1, Math.max(0, obj.confidence))
          : 0.7;
      const description =
        typeof obj.description === "string" ? obj.description.trim().slice(0, 220) : "";
      const advice = typeof obj.advice === "string" ? obj.advice.trim().slice(0, 220) : "";
      byId.set(id, { description, advice, verdict, lifecycle, confidence });
    }
    if (!groupSummary && byId.size === 0) return null;
    return { groupSummary, byId };
  } catch {
    return null;
  }
}

export class PivotArtifactTriageService extends Context.Service<
  PivotArtifactTriageService,
  {
    readonly triage: (
      input: TriageCandidateInput,
      config: PivotCleanupConfig,
    ) => Effect.Effect<TriageDecision>;
    readonly benchmarkModels: (input: {
      readonly samples: ReadonlyArray<PivotTrackedArtifact>;
      readonly config: PivotCleanupConfig;
      readonly request: PivotCleanupBenchmarkInput;
    }) => Effect.Effect<PivotCleanupBenchmarkResult>;
    readonly analyzeWithProjectAgent: (input: {
      readonly projectName: string;
      readonly projectRoot: string | null;
      readonly projectOverview: string;
      readonly recentCommits: ReadonlyArray<string>;
      readonly preferredLanguage?: string | undefined;
      readonly preferredInstanceId?: string | null | undefined;
      readonly preferredModelSlug?: string | null | undefined;
      readonly config: PivotCleanupConfig;
      readonly candidates: ReadonlyArray<ProjectAgentCandidateInput>;
    }) => Effect.Effect<ProjectAgentBatchAnalysisOutput>;
  }
>()("t3/pivot/PivotArtifactTriageService") {}

const make = Effect.gen(function* () {
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const maybeLocalRuntime = yield* Effect.serviceOption(LocalRouterRuntimeService);
  const maybeTextGeneration = yield* Effect.serviceOption(TextGeneration.TextGeneration);
  const maybeProviderInstances = yield* Effect.serviceOption(
    ProviderInstanceRegistry.ProviderInstanceRegistry,
  );

  const resolveLocalEndpoint = (
    preset: PivotLocalRouterModelPreset,
  ): RunningLocalRouterEndpoint | null => {
    if (Option.isNone(maybeLocalRuntime)) return null;
    const runtime = maybeLocalRuntime.value;
    return (
      runtime.getActiveEndpointIfReady(preset) ??
      runtime.getActiveEndpointIfReady("qwen3-8b") ??
      runtime.getActiveEndpointIfReady("qwen3-4b-instruct")
    );
  };

  const resolveStrongProvider = Effect.fnUntraced(function* (input: {
    readonly providerInstanceId: string | null;
    readonly modelSlug: string | null;
  }) {
    if (Option.isNone(maybeProviderInstances) || Option.isNone(maybeTextGeneration)) {
      return null;
    }
    const instances = yield* maybeProviderInstances.value.listInstances;
    const snapshots = yield* Effect.forEach(
      instances,
      (instance) => instance.snapshot.getSnapshot,
      { concurrency: "unbounded" },
    );
    const ready = snapshots.filter(
      (snap) =>
        snap.enabled &&
        snap.installed &&
        snap.auth.status !== "unauthenticated" &&
        snap.status !== "error" &&
        isProviderAvailable(snap) &&
        isProviderTextGenerationCapable(snap) &&
        snap.models.some((m) => m.supportsTextGeneration !== false),
    );
    if (ready.length === 0) return null;

    if (input.providerInstanceId) {
      const custom = ready.find((p) => String(p.instanceId) === input.providerInstanceId);
      if (custom) {
        const model =
          (input.modelSlug
            ? custom.models.find(
                (m) => m.slug === input.modelSlug && m.supportsTextGeneration !== false,
              )
            : null) ?? custom.models.find((m) => m.supportsTextGeneration !== false);
        if (model) {
          return {
            selection: {
              instanceId: custom.instanceId,
              model: model.slug,
            } satisfies ModelSelection,
            label: `${custom.displayName || String(custom.driver)} · ${model.name || model.slug}`,
          };
        }
      }
    }

    const ranked = ready
      .flatMap((provider) =>
        provider.models
          .filter((model) => model.supportsTextGeneration !== false)
          .map((model) => ({
            provider,
            model,
            score: scoreCuratorModelStrength(
              model.slug,
              provider.displayName || String(provider.driver),
            ),
          })),
      )
      .toSorted((a, b) => b.score - a.score);

    const best = ranked[0];
    if (!best) return null;
    return {
      selection: {
        instanceId: best.provider.instanceId,
        model: best.model.slug,
      } satisfies ModelSelection,
      label: `${best.provider.displayName || String(best.provider.driver)} · ${best.model.name || best.model.slug}`,
    };
  });

  const invokeLocalModel = Effect.fnUntraced(function* (
    prompt: string,
    preset: PivotLocalRouterModelPreset,
  ) {
    const endpoint = resolveLocalEndpoint(preset);
    if (!endpoint) return null;
    const raw = yield* Effect.promise(() =>
      postLocalChatCompletion(
        endpoint.port,
        {
          model: endpoint.preset,
          messages: [
            { role: "system", content: "Return strict JSON only. No markdown fences." },
            { role: "user", content: prompt },
          ],
          max_tokens: 220,
          temperature: 0.1,
        },
        12_000,
      ),
    );
    if (!raw) return null;
    const parsed = parseTriageJson(raw);
    return parsed ? { ...parsed, modelUsed: `local:${endpoint.preset}` } : null;
  });

  const invokeStrongModel = Effect.fnUntraced(function* (
    prompt: string,
    cwd: string,
    target: { readonly selection: ModelSelection; readonly label: string },
  ) {
    if (Option.isNone(maybeTextGeneration)) return null;
    const result = yield* maybeTextGeneration.value
      .generateTranscriptionPostProcessing({
        cwd,
        prompt,
        modelSelection: target.selection,
      })
      .pipe(
        Effect.timeoutOption("45 seconds"),
        Effect.orElseSucceed(() => Option.none()),
      );
    if (Option.isNone(result)) return null;
    const parsed = parseTriageJson(result.value.transcription);
    return parsed ? { ...parsed, modelUsed: target.label } : null;
  });

  const applyHardBounds = (
    decision: TriageDecision,
    input: TriageCandidateInput,
    confidenceThreshold: number,
  ): TriageDecision => {
    if (input.safetyBlocked) {
      return {
        lifecycle: "L3_permanent",
        verdict: "must_keep",
        confidence: 1,
        reason: input.safetyBlockers[0] ?? "Protected by safety guard",
        modelUsed: "safety-guard",
      };
    }
    if (decision.verdict === "safe_delete") {
      if (input.forceReviewOnly) {
        return {
          ...decision,
          verdict: "needs_review",
          reason: `${decision.reason} (${input.safetyBlockers[0] ?? "manual review required"})`,
        };
      }
      if (decision.confidence < confidenceThreshold) {
        return {
          ...decision,
          verdict: "needs_review",
          reason: `${decision.reason} (confidence ${Math.round(decision.confidence * 100)}% below threshold)`,
        };
      }
    }
    return decision;
  };

  const triage = Effect.fn("PivotArtifactTriageService.triage")(function* (
    input: TriageCandidateInput,
    config: PivotCleanupConfig,
  ) {
    if (input.safetyBlocked || input.skipLlm) {
      return heuristicTriageCandidate(input, path);
    }

    const prompt = buildTriagePrompt(input);
    const cwd = input.projectRoot || home;

    if (config.modelMode === "local_small") {
      const localRes = yield* invokeLocalModel(prompt, config.localModelPreset);
      return applyHardBounds(
        localRes ?? heuristicTriageCandidate(input, path),
        input,
        config.confidenceThreshold,
      );
    }

    if (config.modelMode === "custom_provider" || config.modelMode === "auto_strongest") {
      const target = yield* resolveStrongProvider({
        providerInstanceId:
          config.modelMode === "custom_provider" ? config.providerInstanceId : null,
        modelSlug: config.modelMode === "custom_provider" ? config.modelSlug : null,
      });
      if (target) {
        const strongRes = yield* invokeStrongModel(prompt, cwd, target);
        if (strongRes) {
          return applyHardBounds(strongRes, input, config.confidenceThreshold);
        }
      }
      const localFallback = yield* invokeLocalModel(prompt, config.localModelPreset);
      return applyHardBounds(
        localFallback ?? heuristicTriageCandidate(input, path),
        input,
        config.confidenceThreshold,
      );
    }

    // hybrid_local_then_strong: local model first, escalate uncertain or large files to strong provider
    const localRes = yield* invokeLocalModel(prompt, config.localModelPreset);
    const needsEscalation =
      localRes === null ||
      localRes.verdict === "needs_review" ||
      localRes.confidence < config.confidenceThreshold ||
      input.sizeBytes >= LARGE_FILE_ESCALATION_BYTES;

    if (!needsEscalation && localRes) {
      return applyHardBounds(localRes, input, config.confidenceThreshold);
    }

    const target = yield* resolveStrongProvider({
      providerInstanceId: config.providerInstanceId,
      modelSlug: config.modelSlug,
    });
    if (target) {
      const strongRes = yield* invokeStrongModel(prompt, cwd, target);
      if (strongRes) {
        return applyHardBounds(strongRes, input, config.confidenceThreshold);
      }
    }

    return applyHardBounds(
      localRes ?? heuristicTriageCandidate(input, path),
      input,
      config.confidenceThreshold,
    );
  });

  const benchmarkModels = Effect.fn("PivotArtifactTriageService.benchmarkModels")(
    function* (input: {
      readonly samples: ReadonlyArray<PivotTrackedArtifact>;
      readonly config: PivotCleanupConfig;
      readonly request: PivotCleanupBenchmarkInput;
    }) {
      const preset = input.request.localModelPreset ?? input.config.localModelPreset;
      const strongTarget = yield* resolveStrongProvider({
        providerInstanceId:
          input.request.strongProviderInstanceId !== undefined
            ? input.request.strongProviderInstanceId
            : input.config.providerInstanceId,
        modelSlug:
          input.request.strongModelSlug !== undefined
            ? input.request.strongModelSlug
            : input.config.modelSlug,
      });
      const localEndpoint = resolveLocalEndpoint(preset);
      const localModelLabel = localEndpoint
        ? `local:${localEndpoint.preset}`
        : `local:${preset} (fallback heuristic)`;
      const strongModelLabel = strongTarget
        ? strongTarget.label
        : "No strong provider ready (fallback heuristic)";

      const limit = input.request.limit ?? 10;
      const selected = input.samples.slice(0, limit);
      const nowMs = yield* Clock.currentTimeMillis;
      const rows: Array<PivotCleanupBenchmarkRow> = [];

      for (const artifact of selected) {
        const ageDays = Math.max(
          0,
          Math.floor((nowMs - Date.parse(artifact.lastUsedAt)) / 86_400_000),
        );
        const candidate: TriageCandidateInput = {
          filePath: artifact.filePath,
          projectRoot: artifact.projectRoot,
          sizeBytes: artifact.sizeBytes,
          inGit: artifact.inGit,
          gitDirty: artifact.gitDirty,
          ageDays: Number.isFinite(ageDays) ? ageDays : 0,
          referenceCount: artifact.referenceCount,
          sourceAgent: artifact.sourceAgent,
          sessionRef: artifact.sessionRef,
          safetyBlocked: artifact.pinned || artifact.inGit,
          forceReviewOnly: false,
          safetyBlockers: artifact.safetyBlockers,
        };
        const prompt = buildTriagePrompt(candidate);
        const cwd = artifact.projectRoot || home;

        const t0 = yield* Clock.currentTimeMillis;
        const localRaw = yield* invokeLocalModel(prompt, preset);
        const t1 = yield* Clock.currentTimeMillis;
        const localFinal = applyHardBounds(
          localRaw ?? heuristicTriageCandidate(candidate, path),
          candidate,
          input.config.confidenceThreshold,
        );
        const localDecision: PivotCleanupBenchmarkDecision = {
          verdict: localFinal.verdict,
          lifecycle: localFinal.lifecycle,
          confidence: localFinal.confidence,
          reason: localFinal.reason,
          latencyMs: Math.max(0, t1 - t0),
          error: localRaw ? null : "Local router model not running; used heuristic baseline",
        };

        const t2 = yield* Clock.currentTimeMillis;
        const strongRaw = strongTarget ? yield* invokeStrongModel(prompt, cwd, strongTarget) : null;
        const t3 = yield* Clock.currentTimeMillis;
        const strongFinal = applyHardBounds(
          strongRaw ?? heuristicTriageCandidate(candidate, path),
          candidate,
          input.config.confidenceThreshold,
        );
        const strongDecision: PivotCleanupBenchmarkDecision = {
          verdict: strongFinal.verdict,
          lifecycle: strongFinal.lifecycle,
          confidence: strongFinal.confidence,
          reason: strongFinal.reason,
          latencyMs: Math.max(0, t3 - t2),
          error: strongTarget
            ? strongRaw
              ? null
              : "Strong provider timed out or returned non-JSON; used heuristic baseline"
            : "No strong provider configured/ready",
        };

        rows.push({
          artifactId: artifact.id,
          filePath: artifact.filePath,
          sizeBytes: artifact.sizeBytes,
          localDecision,
          strongDecision,
          verdictMatch: localDecision.verdict === strongDecision.verdict,
          lifecycleMatch: localDecision.lifecycle === strongDecision.lifecycle,
        });
      }

      const sampleCount = rows.length;
      const verdictMatches = rows.filter((r) => r.verdictMatch).length;
      const lifecycleMatches = rows.filter((r) => r.lifecycleMatch).length;
      return {
        localModelLabel,
        strongModelLabel,
        sampleCount,
        verdictAgreementRate: sampleCount === 0 ? 1 : verdictMatches / sampleCount,
        lifecycleAgreementRate: sampleCount === 0 ? 1 : lifecycleMatches / sampleCount,
        rows,
        finishedAt: DateTime.formatIso(yield* DateTime.now),
      } satisfies PivotCleanupBenchmarkResult;
    },
  );

  const analyzeWithProjectAgent = Effect.fn("PivotArtifactTriageService.analyzeWithProjectAgent")(
    function* (input: {
      readonly projectName: string;
      readonly projectRoot: string | null;
      readonly projectOverview: string;
      readonly recentCommits: ReadonlyArray<string>;
      readonly preferredLanguage?: string | undefined;
      readonly preferredInstanceId?: string | null | undefined;
      readonly preferredModelSlug?: string | null | undefined;
      readonly config: PivotCleanupConfig;
      readonly candidates: ReadonlyArray<ProjectAgentCandidateInput>;
    }) {
      const lang = resolvePreferredLanguage(input.preferredLanguage);
      const zh = isChineseLanguage(lang);
      const prompt = buildProjectAgentPrompt(input);
      const cwd = input.projectRoot || home;

      const strongTarget = yield* resolveStrongProvider({
        providerInstanceId: input.preferredInstanceId ?? input.config.providerInstanceId,
        modelSlug: input.preferredModelSlug ?? input.config.modelSlug,
      });

      let rawText: string | null = null;
      let agentUsed = "heuristic";

      if (strongTarget && Option.isSome(maybeTextGeneration)) {
        const outcome = yield* maybeTextGeneration.value
          .generateTranscriptionPostProcessing({
            cwd,
            prompt,
            modelSelection: strongTarget.selection,
          })
          .pipe(
            Effect.timeoutOption("60 seconds"),
            Effect.orElseSucceed(() => Option.none()),
          );
        if (Option.isSome(outcome) && outcome.value.transcription.trim().length > 0) {
          rawText = outcome.value.transcription;
          agentUsed = strongTarget.label;
        }
      }

      if (!rawText) {
        const endpoint = resolveLocalEndpoint(input.config.localModelPreset);
        if (endpoint) {
          const localRes = yield* Effect.promise(() =>
            postLocalChatCompletion(
              endpoint.port,
              {
                model: endpoint.preset,
                messages: [
                  {
                    role: "system",
                    content: "Return strict JSON only with keys groupSummary and items.",
                  },
                  { role: "user", content: prompt },
                ],
                max_tokens: 900,
                temperature: 0.1,
              },
              30_000,
            ),
          ).pipe(Effect.orElseSucceed(() => null));
          if (localRes && localRes.trim().length > 0) {
            rawText = localRes;
            agentUsed = `local:${endpoint.preset}`;
          }
        }
      }

      const parsed = rawText ? parseProjectAgentJson(rawText) : null;

      const items = input.candidates.map((c) => {
        const hit = parsed?.byId.get(c.artifactId);
        const hasRefs = c.codeReferences.length > 0;
        const fallbackDesc = zh
          ? hasRefs
            ? `项目代码中有 ${c.codeReferences.length} 处直接引用了该文件`
            : `项目 ${input.projectName} 中的未入 Git 文件，暂未在代码中搜索到直接文件名引用`
          : hasRefs
            ? `Directly referenced in ${c.codeReferences.length} code locations`
            : `Untracked file in ${input.projectName} with no direct filename grep matches`;
        const fallbackAdvice = zh
          ? hasRefs
            ? "代码有引用，建议保留或确认重建方式后再处理"
            : "若为历史采样/临时导出且不再需要，可移入 7 天隔离区"
          : hasRefs
            ? "Referenced by code; keep or verify rebuild steps first"
            : "Safe to quarantine if it is an old experiment or export";

        const verdict: PivotArtifactVerdict =
          c.inGit || c.pinned
            ? "must_keep"
            : (hit?.verdict ?? (hasRefs ? "must_keep" : "needs_review"));
        const lifecycle: PivotArtifactLifecycle =
          c.inGit || c.pinned
            ? "L3_permanent"
            : (hit?.lifecycle ?? (hasRefs ? "L2_milestone" : "L1_daily"));
        const confidence = c.inGit || c.pinned ? 1 : (hit?.confidence ?? (hasRefs ? 0.82 : 0.6));

        return {
          artifactId: c.artifactId,
          filePath: c.filePath,
          description: hit?.description || fallbackDesc,
          advice: hit?.advice || fallbackAdvice,
          verdict,
          lifecycle,
          confidence,
          codeReferences: [...c.codeReferences],
        };
      });

      const fallbackGroupSummary = zh
        ? `已完成对 ${input.projectName} 中 ${items.length} 个文件的代码引用与会话上下文核查。`
        : `Completed codebase reference and session context check for ${items.length} files in ${input.projectName}.`;

      return {
        agentUsed,
        groupSummary: parsed?.groupSummary || fallbackGroupSummary,
        items,
      } satisfies ProjectAgentBatchAnalysisOutput;
    },
  );

  return PivotArtifactTriageService.of({
    triage,
    benchmarkModels,
    analyzeWithProjectAgent,
  });
});

export const layer = Layer.effect(PivotArtifactTriageService, make);
