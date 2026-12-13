import {
  type PivotCuratorDecisionAction,
  type PivotManagedSkill,
  type PivotMemoryCategory,
  type PivotMemoryItem,
  type PivotMemoryScope,
  PivotMemorySkillError,
  type PivotMemoryStatus,
  type PivotMemoryTier,
  type PivotSkillScope,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { parse as parseYamlDocument, stringify as stringifyYamlDocument } from "yaml";

import { postLocalChatCompletion } from "./LocalLlmClient.ts";
import { type RunningLocalRouterEndpoint } from "./LocalRouterRuntimeService.ts";
import { extractBigrams, jaccardSimilarity } from "./textSimilarity.ts";

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;
export const MAX_TURN_MEMORY_TOKENS = 1_200;
export const MAX_L1_TOKENS = 320;
export const MAX_L2_TOKENS = 380;
export const MAX_DEVLOG_TOKENS = 200;
export const MAX_L3_TOKENS = 380;
export const MAX_INDEX_TOKENS = 360;

const isPivotMemorySkillError = Schema.is(PivotMemorySkillError);

export function toError(prefix: string, cause: unknown): PivotMemorySkillError {
  if (isPivotMemorySkillError(cause)) return cause;
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new PivotMemorySkillError({ message: `${prefix}: ${detail}` });
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 3));
}

export function clampChars(text: string, maxChars: number): string {
  const normalized = text.trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars - 1)}…`;
}

export function sanitizeSkillSlug(raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9:_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return slug || "custom-skill";
}

export function makeSkillId(
  scope: PivotSkillScope,
  slug: string,
  projectId?: string | null,
): string {
  return scope === "project" ? `project:${projectId || "cwd"}:${slug}` : `global:${slug}`;
}

export function parseSkillDocument(
  raw: string,
  fallbackName: string,
): {
  readonly name: string;
  readonly description: string;
  readonly tags: ReadonlyArray<string>;
  readonly body: string;
} {
  const match = FRONTMATTER_PATTERN.exec(raw);
  if (!match) {
    return {
      name: fallbackName,
      description: clampChars(raw.replace(/^#+\s*/gm, ""), 120),
      tags: [],
      body: raw.trim(),
    };
  }
  const frontmatterRaw = match[1] ?? "";
  const body = (match[2] ?? "").trim();
  let parsed: Record<string, unknown> = {};
  try {
    const doc = parseYamlDocument(frontmatterRaw);
    if (doc && typeof doc === "object") {
      parsed = doc as Record<string, unknown>;
    }
  } catch {
    // Keep defaults if frontmatter has non-standard YAML
  }
  const name =
    typeof parsed.name === "string" && parsed.name.trim().length > 0
      ? parsed.name.trim()
      : fallbackName;
  const description = typeof parsed.description === "string" ? parsed.description.trim() : "";
  const tags = Array.isArray(parsed.tags)
    ? parsed.tags.filter((t): t is string => typeof t === "string" && t.trim().length > 0)
    : [];
  return { name, description, tags, body };
}

export function formatSkillDocument(input: {
  readonly name: string;
  readonly description: string;
  readonly tags: ReadonlyArray<string>;
  readonly body: string;
}): string {
  const frontmatter: Record<string, unknown> = {
    name: input.name,
    description: input.description,
    ...(input.tags.length > 0 ? { tags: [...input.tags] } : {}),
  };
  const yamlBlock = stringifyYamlDocument(frontmatter).trimEnd();
  return `---\n${yamlBlock}\n---\n\n${input.body.trim()}\n`;
}

interface TargetLanguageInfo {
  readonly code: "zh" | "zh-Hant" | "en" | "ja" | "ko";
  readonly label: string;
}

const GENERIC_NOISE_TAGS = new Set([
  "imported",
  "skill",
  "skills",
  "default",
  "misc",
  "other",
  "general",
]);

export function resolveTargetLanguage(locale?: string | null): TargetLanguageInfo {
  const rawCandidate =
    locale && locale.trim().length > 0
      ? locale.trim()
      : Intl.DateTimeFormat().resolvedOptions().locale;
  const normalized = rawCandidate.toLowerCase();
  if (
    normalized.startsWith("zh-tw") ||
    normalized.startsWith("zh-hk") ||
    normalized.startsWith("zh-mo") ||
    normalized.includes("hant")
  ) {
    return { code: "zh-Hant", label: "繁體中文" };
  }
  if (normalized.startsWith("zh")) {
    return { code: "zh", label: "简体中文" };
  }
  if (normalized.startsWith("ja")) {
    return { code: "ja", label: "日本語" };
  }
  if (normalized.startsWith("ko")) {
    return { code: "ko", label: "한국어" };
  }
  return { code: "en", label: "English" };
}

export function matchesTargetLocaleScript(
  text: string,
  langCode: TargetLanguageInfo["code"],
): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.startsWith("Imported from ")) return false;
  if (langCode === "zh" || langCode === "zh-Hant") {
    const cjkCount = (trimmed.match(/[\u4e00-\u9fff]/g) ?? []).length;
    return cjkCount >= 4 && trimmed.length >= 6 && trimmed.length <= 72;
  }
  if (langCode === "ja") {
    const hasJa =
      /[\u3040-\u30ff]/.test(trimmed) || (trimmed.match(/[\u4e00-\u9fff]/g) ?? []).length >= 4;
    return hasJa && trimmed.length >= 6 && trimmed.length <= 80;
  }
  if (langCode === "ko") {
    return /[\uac00-\ud7af]/.test(trimmed) && trimmed.length >= 6 && trimmed.length <= 80;
  }
  return trimmed.length >= 10 && trimmed.length <= 110 && !/[\u4e00-\u9fff]/.test(trimmed);
}

export function needsSkillEnrichment(
  skill: { readonly description: string; readonly tags: ReadonlyArray<string> },
  langCode: TargetLanguageInfo["code"],
  force: boolean,
): boolean {
  if (force) return true;
  const hasNoiseImportedTag = skill.tags.some((t) => t.trim().toLowerCase() === "imported");
  if (hasNoiseImportedTag) return true;
  const semanticTags = skill.tags
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !GENERIC_NOISE_TAGS.has(t.toLowerCase()));
  if (semanticTags.length === 0) return true;
  return !matchesTargetLocaleScript(skill.description, langCode);
}

interface SkillDomainRule {
  readonly pattern: RegExp;
  readonly labels: Record<
    TargetLanguageInfo["code"],
    { readonly tag: string; readonly action: string }
  >;
}

const SKILL_DOMAIN_RULES: ReadonlyArray<SkillDomainRule> = [
  {
    pattern:
      /\b(animation|animations|motion|spring|transition|keyframe|micro-interaction|lottie|animate)\b|动效|动画/i,
    labels: {
      zh: { tag: "动效动画", action: "设计、审查并优化界面动效与过渡交互" },
      "zh-Hant": { tag: "動效動畫", action: "設計、審查並優化介面動效與過渡互動" },
      en: { tag: "Animation", action: "Design, review, and refine UI motion and transitions" },
      ja: { tag: "アニメーション", action: "UIモーションとトランジションを設計・最適化" },
      ko: { tag: "애니메이션", action: "UI 모션과 전환 효과를 설계·최적화" },
    },
  },
  {
    pattern:
      /\b(quant|trading|tradingview|kline|pine|ptrade|stock|screener|demoapp|backtest|strategy|market|binance|okx|factor|alpha|candlestick|chart|xiaoshi|qgpr|futures|crypto|portfolio)\b|量化|行情|策略|回测|k线|股票/i,
    labels: {
      zh: { tag: "量化交易", action: "辅助量化策略编写、行情校验与指标回测" },
      "zh-Hant": { tag: "量化交易", action: "輔助量化策略編寫、行情校驗與指標回測" },
      en: {
        tag: "Quant & Trading",
        action: "Assist with trading strategies, market checks, and charts",
      },
      ja: { tag: "クオンツ・取引", action: "取引戦略の作成・チャート検証・バックテストを支援" },
      ko: { tag: "퀀트·트레이딩", action: "트레이딩 전략 작성·차트 검증·백테스트 지원" },
    },
  },
  {
    pattern:
      /\b(browser|playwright|ego-browser|puppeteer|selenium|e2e|qa|screenshot|webview|dom|chromium|cdp)\b|浏览器|截图|自动化测试/i,
    labels: {
      zh: { tag: "浏览器测试", action: "驱动浏览器交互、页面验收与自动化截图排查" },
      "zh-Hant": { tag: "瀏覽器測試", action: "驅動瀏覽器互動、頁面驗收與自動化截圖排查" },
      en: { tag: "Browser QA", action: "Automate browser interaction, screenshots, and web QA" },
      ja: { tag: "ブラウザQA", action: "ブラウザ操作・スクリーンショット・画面検証を自動化" },
      ko: { tag: "브라우저 QA", action: "브라우저 자동화·스크린샷·웹 QA 검증 수행" },
    },
  },
  {
    pattern:
      /\b(ppt|pptx|slide|slides|deck|presentation|video|shotcraft|image|poster|media|audio|svg|diagram|canvas|handwritten|remotion|ffmpeg)\b|幻灯片|演示|视频|海报/i,
    labels: {
      zh: { tag: "演示与媒体", action: "制作演示文稿、分镜脚本与视觉多媒体内容" },
      "zh-Hant": { tag: "簡報與媒體", action: "製作簡報文件、分鏡腳本與視覺多媒體內容" },
      en: {
        tag: "Slides & Media",
        action: "Create presentations, storyboards, diagrams, and media",
      },
      ja: { tag: "スライド・メディア", action: "スライド・動画構成・図解メディアの作成を支援" },
      ko: { tag: "슬라이드·미디어", action: "프레젠테이션·영상·다이어그램 제작 지원" },
    },
  },
  {
    pattern:
      /\b(article|writing|writer|humanizer|blog|markdown|pdf|doc|docx|copywriting|translate|summary|report|polish|editorial|note|readme|changelog)\b|写作|文章|润色|翻译|文档/i,
    labels: {
      zh: { tag: "写作与文档", action: "用于文档处理、内容撰写润色与结构化排版" },
      "zh-Hant": { tag: "寫作與文件", action: "用於文件處理、內容撰寫潤飾與結構化排版" },
      en: {
        tag: "Writing & Docs",
        action: "Draft, polish, translate, and format documents cleanly",
      },
      ja: { tag: "文書・ライティング", action: "文書作成・文章校正・ドキュメント整形を支援" },
      ko: { tag: "문서·글쓰기", action: "문서 작성·윤문·포맷팅 작업을 지원" },
    },
  },
  {
    pattern:
      /\b(design|ui|ux|css|tailwind|bento|brutalism|neobrutalism|glassmorphism|claymorphism|minimal|modern|retro|sketch|apple-design|layout|aesthetic|theme|typography|web-design|color|agentic|frontend|component|neumorphism|skeuomorphism|dark-mode|responsive)\b|前端设计|界面|视觉风格/i,
    labels: {
      zh: { tag: "前端设计", action: "提供界面布局规范、视觉风格与前端组件设计" },
      "zh-Hant": { tag: "前端設計", action: "提供介面佈局規範、視覺風格與前端元件設計" },
      en: { tag: "UI Design", action: "Provide visual style, layout, and frontend UI guidelines" },
      ja: { tag: "UIデザイン", action: "UIレイアウト規約・デザインスタイル・設計指針を提供" },
      ko: { tag: "UI 디자인", action: "UI 레이아웃 규격과 시각 디자인 스타일 가이드 제공" },
    },
  },
  {
    pattern:
      /\b(api|sql|sqlite|database|scrape|crawl|fetch|webhook|mcp|graphql|rest|json|csv|excel|data|etl|postgres)\b|数据库|爬虫|接口/i,
    labels: {
      zh: { tag: "数据与接口", action: "协助数据抓取解析、数据库与后端接口集成" },
      "zh-Hant": { tag: "資料與介面", action: "協助資料抓取解析、資料庫與後端介面整合" },
      en: { tag: "Data & API", action: "Handle data extraction, SQL storage, and API integration" },
      ja: { tag: "データ・API", action: "データ取得・DB設計・API連携タスクを支援" },
      ko: { tag: "데이터·API", action: "데이터 수집·DB·API 연동 작업을 지원" },
    },
  },
  {
    pattern:
      /\b(research|plan|taskboard|router|workflow|orchestr|swarm|memory|spec|skill-router|grill|brainstorm|triage|checklist)\b|规划|调研|路由|任务|工作流/i,
    labels: {
      zh: { tag: "调研与规划", action: "开展方案调研、任务拆解与多智能体工作流编排" },
      "zh-Hant": { tag: "調研與規劃", action: "開展方案調研、任務拆解與多智能體工作流編排" },
      en: {
        tag: "Planning & Workflow",
        action: "Coordinate research, planning, routing, and workflows",
      },
      ja: { tag: "計画・ワークフロー", action: "調査・設計計画・タスク分割とワークフロー統合" },
      ko: { tag: "기획·워크플로", action: "리서치·계획 수립·작업 분해 및 워크플로 조율" },
    },
  },
  {
    pattern:
      /\b(guideline|guidelines|standard|standards|lint|review|refactor|preflight|karpathy|architecture|git|commit|pr|security|debug|code-review|typescript|effect|react|test|vitest|compiler|ci|deploy|docker)\b|规范|重构|代码审查|测试|工程/i,
    labels: {
      zh: { tag: "工程规范", action: "执行代码审查、开发规范约束与工程质量校验" },
      "zh-Hant": { tag: "工程規範", action: "執行程式碼審查、開發規範約束與工程品質校驗" },
      en: { tag: "Engineering", action: "Enforce coding standards, reviews, and quality checks" },
      ja: { tag: "開発規約", action: "コードレビュー・開発規約・品質チェックを実施" },
      ko: { tag: "엔지니어링", action: "코드 리뷰·개발 표준·품질 검증을 수행" },
    },
  },
];

const FALLBACK_DOMAIN_LABEL: Record<
  TargetLanguageInfo["code"],
  { readonly tag: string; readonly action: string }
> = {
  zh: { tag: "效率工具", action: "提供专项任务执行规范与上下文辅助能力" },
  "zh-Hant": { tag: "效率工具", action: "提供專項任務執行規範與上下文輔助能力" },
  en: {
    tag: "Productivity",
    action: "Provide specialized workflow instructions and task guidance",
  },
  ja: { tag: "効率化ツール", action: "専門タスクの実行手順と補助ガイドを提供" },
  ko: { tag: "생산성 도구", action: "전담 작업 실행 지침과 컨텍스트 가이드를 제공" },
};

function formatSkillTopicTitle(slug: string): string {
  return slug
    .split(/[-_:]+/)
    .filter(Boolean)
    .slice(0, 4)
    .map((part) =>
      part.length <= 3 ? part.toUpperCase() : `${part[0]!.toUpperCase()}${part.slice(1)}`,
    )
    .join(" ");
}

export function inferHeuristicSkillMetadata(input: {
  readonly name: string;
  readonly description: string;
  readonly body: string;
  readonly existingTags?: ReadonlyArray<string> | undefined;
  readonly locale?: string | null | undefined;
}): { readonly description: string; readonly tags: Array<string> } {
  const lang = resolveTargetLanguage(input.locale);
  const corpus = `${input.name} ${input.description} ${input.body.slice(0, 600)}`;
  const matched = SKILL_DOMAIN_RULES.filter((rule) => rule.pattern.test(corpus));
  const primary = matched[0]?.labels[lang.code] ?? FALLBACK_DOMAIN_LABEL[lang.code];
  const secondary = matched[1]?.labels[lang.code];

  const tags: Array<string> = [primary.tag];
  if (secondary && secondary.tag !== primary.tag) {
    tags.push(secondary.tag);
  }
  for (const rawTag of input.existingTags ?? []) {
    if (tags.length >= 3) break;
    const clean = rawTag.trim();
    if (!clean || GENERIC_NOISE_TAGS.has(clean.toLowerCase())) continue;
    const already = tags.some((existing) => existing.toLowerCase() === clean.toLowerCase());
    if (!already && (matchesTargetLocaleScript(clean, lang.code) || tags.length < 2)) {
      tags.push(clean);
    }
  }

  let description = input.description.trim();
  if (!matchesTargetLocaleScript(description, lang.code)) {
    const topic = formatSkillTopicTitle(input.name);
    if (lang.code === "zh" || lang.code === "zh-Hant") {
      description = clampChars(`${topic}：${primary.action}`, 40);
    } else if (lang.code === "ja") {
      description = clampChars(`${topic}：${primary.action}`, 48);
    } else if (lang.code === "ko") {
      description = clampChars(`${topic}: ${primary.action}`, 52);
    } else {
      description = clampChars(`${topic}: ${primary.action}`, 92);
    }
  } else {
    description = clampChars(description, lang.code === "en" ? 95 : 44);
  }

  return { description, tags };
}

function parseLlmSkillEnrichmentBatch(
  raw: string,
): ReadonlyMap<string, { readonly description: string; readonly tags: Array<string> }> {
  const withoutThinking = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const jsonMatch = withoutThinking.match(/\[[\s\S]*\]|\{[\s\S]*\}/);
  const result = new Map<string, { readonly description: string; readonly tags: Array<string> }>();
  if (!jsonMatch) return result;
  try {
    const parsed = JSON.parse(jsonMatch[0]) as unknown;
    const list: ReadonlyArray<unknown> = Array.isArray(parsed)
      ? parsed
      : parsed &&
          typeof parsed === "object" &&
          Array.isArray((parsed as { skills?: unknown }).skills)
        ? (parsed as { skills: ReadonlyArray<unknown> }).skills
        : [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const rawName = typeof rec.name === "string" ? sanitizeSkillSlug(rec.name) : "";
      const rawDesc = typeof rec.description === "string" ? rec.description.trim() : "";
      const rawTags = Array.isArray(rec.tags)
        ? rec.tags
            .filter((t): t is string => typeof t === "string")
            .map((t) => t.trim())
            .filter((t) => t.length > 0 && !GENERIC_NOISE_TAGS.has(t.toLowerCase()))
            .slice(0, 3)
        : [];
      if (!rawName || !rawDesc || rawTags.length === 0) continue;
      result.set(rawName, {
        description: clampChars(rawDesc, 88),
        tags: rawTags,
      });
    }
  } catch {
    return result;
  }
  return result;
}

export async function enrichSkillsBatchWithLocalLlm(
  endpoint: RunningLocalRouterEndpoint,
  items: ReadonlyArray<{
    readonly name: string;
    readonly description: string;
    readonly body: string;
  }>,
  lang: TargetLanguageInfo,
): Promise<ReadonlyMap<string, { readonly description: string; readonly tags: Array<string> }>> {
  const suggestedTags = SKILL_DOMAIN_RULES.map((r) => r.labels[lang.code].tag).join(" / ");
  const lengthRule =
    lang.code === "en"
      ? "Keep each description under 85 English characters."
      : "每条简短描述控制在 14~34 个字以内，一句话说明这个技能是干嘛的。";
  const systemPrompt = [
    `You organize Agent skills into clean tags and concise descriptions in ${lang.label}.`,
    `For every input skill, output STRICT JSON array only: [{"name":"exact-name","description":"short summary in ${lang.label}","tags":["tag1","tag2"]}]`,
    `Preferred consistent category tags (or close 2-4 char equivalents in ${lang.label}): ${suggestedTags}`,
    `Never output "imported" or "skill" as a tag. ${lengthRule} /no_think`,
  ].join("\n");

  const payloadItems = items.map((item) => ({
    name: item.name,
    orig: clampChars(item.description || item.name, 140),
    hint: clampChars(item.body.replace(/\s+/g, " "), 160),
  }));

  const rawReply = await postLocalChatCompletion(
    endpoint.port,
    {
      temperature: 0.1,
      max_tokens: 950,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: JSON.stringify(payloadItems) },
      ],
    },
    14_000,
  );
  if (!rawReply) return new Map();
  return parseLlmSkillEnrichmentBatch(rawReply);
}

export function sanitizeMemoryFileSlug(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_-]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "memory"
  );
}

export function formatMemoryArchiveDocument(item: PivotMemoryItem): string {
  const frontmatter: Record<string, unknown> = {
    id: item.id,
    title: item.title,
    ...(item.summary ? { summary: item.summary } : {}),
    category: item.category,
    tier: item.tier,
    scope: item.scope,
    ...(item.projectName ? { project: item.projectName } : {}),
    ...(item.projectId ? { project_id: item.projectId } : {}),
    source_agent: item.sourceAgent,
    ...(item.sourcePath ? { source_path: item.sourcePath } : {}),
    recorded_at: item.recordedAt,
    updated_at: item.updatedAt,
    status: item.status,
    pinned: item.pinned,
    ...(item.tags.length > 0 ? { tags: [...item.tags] } : {}),
    ...(item.distilledFromIds.length > 0 ? { distilled_from: [...item.distilledFromIds] } : {}),
    ...(item.promotedSkillName ? { promoted_skill: item.promotedSkillName } : {}),
  };
  const yamlBlock = stringifyYamlDocument(frontmatter).trimEnd();
  return `---\n${yamlBlock}\n---\n\n${item.content.trim()}\n`;
}

const MEMORY_DOMAIN_RULES: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly tag: Record<TargetLanguageInfo["code"], string>;
  readonly topicHint: Record<TargetLanguageInfo["code"], string>;
}> = [
  {
    pattern:
      /\b(stripe|alipay|wechat_pay|payment|checkout|topup|billing|wallet|membership|invoice)\b|支付宝|微信支付|支付|充值|会员/i,
    tag: {
      zh: "支付与计费",
      "zh-Hant": "支付與計費",
      en: "Billing & Payments",
      ja: "決済・課金",
      ko: "결제·청구",
    },
    topicHint: {
      zh: "支付方式、订单结算与计费链路",
      "zh-Hant": "支付方式、訂單結算與計費鏈路",
      en: "payment methods and checkout flow",
      ja: "決済手段と課金フロー",
      ko: "결제 수단 및 체크아웃 흐름",
    },
  },
  {
    pattern:
      /\b(seo|gsc|indexnow|sitemap|soft404|editorial|news|article|newssite)\b|索引|搜索优化|内容/i,
    tag: {
      zh: "SEO与内容",
      "zh-Hant": "SEO與內容",
      en: "SEO & Content",
      ja: "SEO・コンテンツ",
      ko: "SEO·콘텐츠",
    },
    topicHint: {
      zh: "搜索引擎索引、内容发布与状态排查",
      "zh-Hant": "搜尋引擎索引、內容發佈與狀態排查",
      en: "search indexing and content publishing",
      ja: "検索インデックスと公開ワークフロー",
      ko: "검색 인덱싱 및 콘텐츠 배포",
    },
  },
  {
    pattern:
      /\b(quant|trading|kline|tradingview|pine|ptrade|screener|binance|okx|bars|backtest|order|fill|signal)\b|量化|行情|K线|回测|撮合|策略/i,
    tag: {
      zh: "量化与行情",
      "zh-Hant": "量化與行情",
      en: "Quant & Market",
      ja: "クオンツ・市場",
      ko: "퀀트·시세",
    },
    topicHint: {
      zh: "行情数据、指标信号与策略回测逻辑",
      "zh-Hant": "行情資料、指標信號與策略回測邏輯",
      en: "market data, signals, and strategy backtests",
      ja: "市場データ・シグナル・戦略検証",
      ko: "시세 데이터·시그널·전략 백테스트",
    },
  },
  {
    pattern:
      /\b(docker|deploy|deployment|nginx|gateway|production|container|restart|health|webhook|ssl|certificate)\b|部署|上线|镜像|网关|健康检查/i,
    tag: {
      zh: "部署运维",
      "zh-Hant": "部署維運",
      en: "Deployment",
      ja: "デプロイ・運用",
      ko: "배포·운영",
    },
    topicHint: {
      zh: "服务部署、生产发布与运行时健康检查",
      "zh-Hant": "服務部署、生產發佈與運行時健康檢查",
      en: "service deployment and runtime health verification",
      ja: "デプロイと本番ヘルスチェック",
      ko: "서비스 배포 및 운영 상태 검증",
    },
  },
  {
    pattern:
      /\b(ui|ux|drawer|popover|sidebar|react|tailwind|css|browser|playwright|chromium|screenshot|e2e|frontend|whiteboard|svg)\b|前端|界面|弹窗|抽屉|浏览器/i,
    tag: {
      zh: "前端交互",
      "zh-Hant": "前端互動",
      en: "Frontend UI",
      ja: "フロントエンドUI",
      ko: "프론트엔드 UI",
    },
    topicHint: {
      zh: "界面交互组件、状态同步与浏览器验收",
      "zh-Hant": "介面互動元件、狀態同步與瀏覽器驗收",
      en: "UI components, state flow, and browser verification",
      ja: "UIコンポーネントとブラウザ検証",
      ko: "UI 컴포넌트 및 브라우저 검증",
    },
  },
  {
    pattern:
      /\b(auth|login|oauth|token|scope|permission|security|secret|credential|session)\b|鉴权|权限|密钥|登录/i,
    tag: {
      zh: "认证安全",
      "zh-Hant": "認證安全",
      en: "Auth & Security",
      ja: "認証・セキュリティ",
      ko: "인증·보안",
    },
    topicHint: {
      zh: "权限边界、认证凭据与安全隔离",
      "zh-Hant": "權限邊界、認證憑據與安全隔離",
      en: "access boundaries, auth scopes, and security",
      ja: "権限境界と認証セキュリティ",
      ko: "권한 경계 및 인증 보안",
    },
  },
  {
    pattern:
      /\b(sqlite|fts5|migration|schema|database|sql|table|store|query)\b|数据库|迁移|表结构/i,
    tag: {
      zh: "数据库存储",
      "zh-Hant": "資料庫儲存",
      en: "Database",
      ja: "データベース",
      ko: "데이터베이스",
    },
    topicHint: {
      zh: "数据结构迁移、索引查询与持久化存储",
      "zh-Hant": "資料結構遷移、索引查詢與持久化儲存",
      en: "schema migrations, indexing, and persistence",
      ja: "スキーマ移行と永続化ストレージ",
      ko: "스키마 마이그레이션 및 영속 저장소",
    },
  },
  {
    pattern:
      /\b(router|routing|swarm|agent|skill|memory|devlog|orchestration|workflow|model|catalog)\b|路由|智能体|记忆|技能|开发日志/i,
    tag: {
      zh: "智能体架构",
      "zh-Hant": "智能體架構",
      en: "Agent System",
      ja: "エージェント基盤",
      ko: "에이전트 아키텍처",
    },
    topicHint: {
      zh: "智能体调度、记忆沉淀与工作流编排",
      "zh-Hant": "智能體調度、記憶沉澱與工作流編排",
      en: "agent routing, memory persistence, and workflows",
      ja: "エージェント制御と記憶基盤",
      ko: "에이전트 라우팅 및 기억·워크플로",
    },
  },
];

function stripMemoryMetadataPrefix(text: string): string {
  return text
    .replace(/^(?:[-*]\s*|\d+\.\s*|#+\s*)/, "")
    .replace(/\[[^\]]+\]\s*$/, "")
    .trim();
}

export function inferHeuristicMemoryMetadata(input: {
  readonly title: string;
  readonly content: string;
  readonly projectName?: string | null | undefined;
  readonly category: PivotMemoryCategory;
  readonly existingTags?: ReadonlyArray<string> | undefined;
  readonly locale?: string | null | undefined;
}): { readonly summary: string; readonly tags: Array<string> } {
  const lang = resolveTargetLanguage(input.locale);
  const corpus = `${input.title} ${input.projectName ?? ""} ${input.content.slice(0, 1200)}`;
  const matchedRules = MEMORY_DOMAIN_RULES.filter((rule) => rule.pattern.test(corpus));

  const tags: Array<string> = [];
  if (input.projectName && input.projectName.trim().length > 0) {
    tags.push(input.projectName.trim());
  }
  for (const rule of matchedRules) {
    if (tags.length >= 3) break;
    const tag = rule.tag[lang.code];
    if (!tags.some((t) => t.toLowerCase() === tag.toLowerCase())) {
      tags.push(tag);
    }
  }
  if (tags.length === 0) {
    const catFallback: Record<PivotMemoryCategory, Record<TargetLanguageInfo["code"], string>> = {
      fact: {
        zh: "项目知识",
        "zh-Hant": "專案知識",
        en: "Project Knowledge",
        ja: "プロジェクト知識",
        ko: "프로젝트 지식",
      },
      pitfall: {
        zh: "排错经验",
        "zh-Hant": "除錯經驗",
        en: "Troubleshooting",
        ja: "トラブル解決",
        ko: "트러블슈팅",
      },
      decision: {
        zh: "架构决策",
        "zh-Hant": "架構決策",
        en: "Architecture",
        ja: "設計決定",
        ko: "아키텍처 결정",
      },
      constraint: {
        zh: "工程红线",
        "zh-Hant": "工程紅線",
        en: "Constraint",
        ja: "開発制約",
        ko: "제약 사항",
      },
      preference: {
        zh: "个人偏好",
        "zh-Hant": "個人偏好",
        en: "Preference",
        ja: "個人設定",
        ko: "개인 선호",
      },
    };
    tags.push(catFallback[input.category][lang.code]);
  }
  for (const rawTag of input.existingTags ?? []) {
    if (tags.length >= 4) break;
    const clean = rawTag.trim();
    if (!clean || GENERIC_NOISE_TAGS.has(clean.toLowerCase())) continue;
    if (!tags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      tags.push(clean);
    }
  }

  // Build concise localized summary explaining concrete memory takeaway
  const firstProseLine =
    input.content
      .split(/\r?\n/)
      .map((line) => stripMemoryMetadataPrefix(line))
      .find(
        (line) =>
          line.length >= 12 &&
          !/^(?:thread_id|updated_at|rollout_path|cwd|scope|applies_to|id|project):/i.test(line),
      ) ?? input.title;

  if (matchesTargetLocaleScript(firstProseLine, lang.code)) {
    return {
      summary: clampChars(firstProseLine, lang.code === "en" ? 96 : 44),
      tags,
    };
  }

  const projectPrefix = input.projectName ? `${input.projectName} ` : "";
  const primaryHint = matchedRules[0]?.topicHint[lang.code];
  const categoryAction: Record<PivotMemoryCategory, Record<TargetLanguageInfo["code"], string>> = {
    fact: {
      zh: "实现方案与验证记录",
      "zh-Hant": "實作方案與驗證記錄",
      en: "Implementation & verification record",
      ja: "実装・検証の記録",
      ko: "구현 및 검증 기록",
    },
    pitfall: {
      zh: "问题根因定位与修复记录",
      "zh-Hant": "問題根因定位與修復記錄",
      en: "Root-cause diagnosis and fix",
      ja: "原因調査と修正記録",
      ko: "원인 분석 및 해결 기록",
    },
    decision: {
      zh: "设计方案与技术决策纪要",
      "zh-Hant": "設計方案與技術決策紀要",
      en: "Design & technical decision log",
      ja: "設計と技術判断の記録",
      ko: "설계 및 기술 결정 기록",
    },
    constraint: {
      zh: "执行约束与核心准则要求",
      "zh-Hant": "執行約束與核心準則要求",
      en: "Operational constraint and rule",
      ja: "運用制約と必須ルール",
      ko: "운영 제약 및 필수 규칙",
    },
    preference: {
      zh: "个人开发习惯与交付偏好",
      "zh-Hant": "個人開發習慣與交付偏好",
      en: "Developer preference",
      ja: "開発スタイルと好み",
      ko: "개발 스타일 및 선호",
    },
  };

  let summary: string;
  if (lang.code === "zh" || lang.code === "zh-Hant") {
    summary = primaryHint
      ? clampChars(
          `${projectPrefix}围绕${primaryHint}的${categoryAction[input.category][lang.code]}`,
          42,
        )
      : clampChars(
          `${projectPrefix}${formatSkillTopicTitle(input.title)}：${categoryAction[input.category][lang.code]}`,
          42,
        );
  } else if (lang.code === "ja") {
    summary = primaryHint
      ? clampChars(`${projectPrefix}${primaryHint}の${categoryAction[input.category].ja}`, 48)
      : clampChars(`${projectPrefix}${input.title}: ${categoryAction[input.category].ja}`, 48);
  } else if (lang.code === "ko") {
    summary = primaryHint
      ? clampChars(`${projectPrefix}${primaryHint} 관련 ${categoryAction[input.category].ko}`, 52)
      : clampChars(`${projectPrefix}${input.title}: ${categoryAction[input.category].ko}`, 52);
  } else {
    summary = clampChars(firstProseLine, 96);
  }

  return { summary, tags };
}

function normalizeDateFromTimestampString(raw: string, fallbackIso: string): string {
  const clean = raw.trim();
  const parsed = Date.parse(clean);
  if (!Number.isNaN(parsed)) {
    const dt = DateTime.make(parsed);
    if (Option.isSome(dt)) {
      return DateTime.formatIso(dt.value);
    }
  }
  const filenameLike = clean.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})/);
  if (filenameLike) {
    const [, y, m, d, hh, mm, ss] = filenameLike;
    return `${y}-${m}-${d}T${hh}:${mm}:${ss}.000Z`;
  }
  return fallbackIso;
}

export function classifyMemoryCategoryFromText(title: string, body: string): PivotMemoryCategory {
  const sample = `${title}\n${body.slice(0, 600)}`;
  if (
    /\b(fix|fixed|bug|error|remediation|debug|failure|failed|repair|soft404|broken|missing|dropped|rejected|fallback|crash|stall)\b|修复|报错|排查|踩坑|根因|故障/i.test(
      sample,
    )
  ) {
    return "pitfall";
  }
  if (
    /\b(plan|proposal|architecture|design|policy|audit|review|migration|refactor)\b|规划|设计|架构|审计|方案/i.test(
      sample,
    )
  ) {
    return "decision";
  }
  return "fact";
}

export function parseRolloutSummaryMetadata(
  raw: string,
  filename: string,
  fileMtimeIso: string,
): {
  readonly title: string;
  readonly projectName: string | null;
  readonly recordedAt: string;
  readonly category: PivotMemoryCategory;
  readonly body: string;
  readonly dedupeKey: string;
} {
  const lines = raw.split(/\r?\n/);
  let threadId: string | null = null;
  let updatedAtRaw: string | null = null;
  let cwdRaw: string | null = null;
  let bodyStartIdx = 0;

  for (let i = 0; i < Math.min(lines.length, 10); i += 1) {
    const line = lines[i]?.trim() ?? "";
    if (!line) {
      bodyStartIdx = i + 1;
      break;
    }
    const kv = line.match(/^(thread_id|updated_at|rollout_path|cwd):\s*(.+)$/i);
    if (kv) {
      const key = kv[1]!.toLowerCase();
      const val = kv[2]!.trim();
      if (key === "thread_id") threadId = val;
      if (key === "updated_at") updatedAtRaw = val;
      if (key === "cwd") cwdRaw = val;
      bodyStartIdx = i + 1;
    } else {
      break;
    }
  }

  const body = lines.slice(bodyStartIdx).join("\n").trim() || raw.trim();
  const baseNoExt = filename.replace(/\.md$/i, "");
  const slugAfterPrefix = baseNoExt.replace(/^\d{4}-\d{2}-\d{2}T[\d-]+-[A-Za-z0-9]{4}-/, "");
  const readableSlug = slugAfterPrefix.replace(/[_-]+/g, " ").trim() || baseNoExt;

  const cwdBasename =
    cwdRaw && cwdRaw !== "/" && cwdRaw !== "."
      ? (cwdRaw
          .split(/[/\\]+/)
          .filter(Boolean)
          .pop() ?? null)
      : null;
  const slugProjectToken = slugAfterPrefix.split(/[_-]+/).find((t) => t.length >= 3) ?? null;
  const projectName =
    cwdBasename ??
    (slugProjectToken && !/^(plan|csv|bars|user|misc)$/i.test(slugProjectToken)
      ? slugProjectToken
      : null);

  const recordedAt = normalizeDateFromTimestampString(updatedAtRaw ?? baseNoExt, fileMtimeIso);
  const category = classifyMemoryCategoryFromText(readableSlug, body);
  const dedupeKey = threadId
    ? `codex-thread:${threadId}`
    : `codex-slug:${recordedAt.slice(0, 10)}:${sanitizeMemoryFileSlug(slugAfterPrefix)}`;

  return {
    title: clampChars(readableSlug, 68),
    projectName,
    recordedAt,
    category,
    body: clampChars(body, 16_000),
    dedupeKey,
  };
}

export function parseCodexMemorySummaryMarkdown(
  raw: string,
  filePath: string,
  fileMtimeIso: string,
): Array<{
  readonly title: string;
  readonly content: string;
  readonly category: PivotMemoryCategory;
  readonly sourcePath: string;
  readonly recordedAt: string;
}> {
  const results: Array<{
    readonly title: string;
    readonly content: string;
    readonly category: PivotMemoryCategory;
    readonly sourcePath: string;
    readonly recordedAt: string;
  }> = [];
  let section: "pref" | "tip" | "other" = "other";
  let idx = 0;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^##\s+User preferences/i.test(trimmed)) {
      section = "pref";
      continue;
    }
    if (/^##\s+General Tips/i.test(trimmed)) {
      section = "tip";
      continue;
    }
    if (/^##\s+/.test(trimmed)) {
      section = "other";
      continue;
    }
    if (section === "other") continue;
    const bullet = trimmed.match(/^-\s+(.+)$/);
    if (!bullet) continue;
    const content = bullet[1]!.trim();
    if (content.length < 12) continue;
    idx += 1;
    results.push({
      title: clampChars(content.replace(/^(?:For|Always|Never)\s+/i, ""), 48),
      content,
      category: section === "pref" ? "preference" : "constraint",
      sourcePath: `${filePath}#${section}-${idx}`,
      recordedAt: fileMtimeIso,
    });
  }
  return results;
}

function parseLlmMemoryEnrichmentBatch(
  raw: string,
): ReadonlyMap<string, { readonly summary: string; readonly tags: Array<string> }> {
  const clean = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const match = clean.match(/\[[\s\S]*\]|\{[\s\S]*\}/);
  const map = new Map<string, { readonly summary: string; readonly tags: Array<string> }>();
  if (!match) return map;
  try {
    const parsed = JSON.parse(match[0]) as unknown;
    const arr: ReadonlyArray<unknown> = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && Array.isArray((parsed as { items?: unknown }).items)
        ? (parsed as { items: ReadonlyArray<unknown> }).items
        : [];
    for (const entry of arr) {
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      const id = typeof rec.id === "string" ? rec.id.trim() : "";
      const summary = typeof rec.summary === "string" ? clampChars(rec.summary.trim(), 76) : "";
      const tags = Array.isArray(rec.tags)
        ? rec.tags
            .filter((t): t is string => typeof t === "string")
            .map((t) => t.trim())
            .filter((t) => t.length > 0 && !GENERIC_NOISE_TAGS.has(t.toLowerCase()))
            .slice(0, 3)
        : [];
      if (!id || !summary) continue;
      map.set(id, { summary, tags });
    }
  } catch {
    return map;
  }
  return map;
}

export async function enrichMemorySummariesBatchWithLocalLlm(
  endpoint: RunningLocalRouterEndpoint,
  items: ReadonlyArray<{
    readonly key: string;
    readonly title: string;
    readonly projectName: string | null;
    readonly content: string;
  }>,
  lang: TargetLanguageInfo,
): Promise<ReadonlyMap<string, { readonly summary: string; readonly tags: Array<string> }>> {
  const sys = [
    `You summarize historical engineering memory documents into ${lang.label}.`,
    `Output STRICT JSON array only: [{"id":"exact-key","summary":"one concise sentence in ${lang.label} (<=34 CJK chars or <=85 English chars)","tags":["tag1","tag2"]}]`,
    `Reuse crisp domain tags such as: ${MEMORY_DOMAIN_RULES.map((r) => r.tag[lang.code]).join(" / ")}. /no_think`,
  ].join("\n");
  const payload = items.map((item) => ({
    id: item.key,
    project: item.projectName ?? "",
    title: item.title,
    excerpt: clampChars(item.content.replace(/\s+/g, " "), 220),
  }));
  const reply = await postLocalChatCompletion(
    endpoint.port,
    {
      temperature: 0.1,
      max_tokens: 950,
      messages: [
        { role: "system", content: sys },
        { role: "user", content: JSON.stringify(payload) },
      ],
    },
    14_000,
  );
  if (!reply) return new Map();
  return parseLlmMemoryEnrichmentBatch(reply);
}

export interface DistilledExperienceDraft {
  readonly scope: PivotMemoryScope;
  readonly tier: PivotMemoryTier;
  readonly category: PivotMemoryCategory;
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly title: string;
  readonly summary: string;
  readonly content: string;
  readonly tags: Array<string>;
  readonly distilledFromIds: Array<string>;
}

export function distillHeuristicMemoryDrafts(
  sources: ReadonlyArray<PivotMemoryItem>,
  locale?: string | null,
): Array<DistilledExperienceDraft> {
  const lang = resolveTargetLanguage(locale);
  const drafts: Array<DistilledExperienceDraft> = [];
  for (const src of sources) {
    if (src.category !== "pitfall" && src.category !== "fact" && src.category !== "decision") {
      continue;
    }
    const lines = src.content
      .split(/\r?\n|(?<=[。！？.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 16);
    const keySentence =
      lines.find((s) =>
        /\b(fix|fixed|root cause|verified|added|regression|ensure|must|never|avoid|always|required|instead)\b|根因|修复|必须|禁止|避免|验证/i.test(
          s,
        ),
      ) ?? lines[0];
    if (!keySentence) continue;

    const lessonCategory: PivotMemoryCategory =
      src.category === "pitfall" ? "pitfall" : "constraint";
    const meta = inferHeuristicMemoryMetadata({
      title: src.title,
      content: keySentence,
      projectName: src.projectName,
      category: lessonCategory,
      existingTags: src.tags,
      locale,
    });
    const titlePrefix = src.projectName ? `[${src.projectName}] ` : "";
    const prefixLabel =
      lang.code === "en"
        ? src.category === "pitfall"
          ? "Lesson"
          : "Reusable Practice"
        : src.category === "pitfall"
          ? "避坑经验"
          : "复用规范";
    const cleanTitle = stripCuratorTitlePrefixes(src.title, src.projectName);
    drafts.push({
      scope: src.projectId ? "project" : "global",
      tier: src.projectId ? "L2_project" : "L1_global",
      category: lessonCategory,
      projectId: src.projectId,
      projectName: src.projectName,
      title: clampChars(`${titlePrefix}${prefixLabel}：${cleanTitle}`, 52),
      summary: meta.summary,
      content: `${clampChars(keySentence, 480)}\n\n（提炼自 ${src.recordedAt.slice(0, 10)} 记忆《${src.title}》）`,
      tags: Array.from(
        new Set([...meta.tags, lang.code === "en" ? "Distilled" : "经验提炼"]),
      ).slice(0, 4),
      distilledFromIds: [src.id],
    });
    if (drafts.length >= 10) break;
  }
  return drafts;
}

export async function distillMemoriesBatchWithLocalLlm(
  endpoint: RunningLocalRouterEndpoint,
  sources: ReadonlyArray<PivotMemoryItem>,
  lang: TargetLanguageInfo,
): Promise<Array<DistilledExperienceDraft> | null> {
  const sys = [
    `Distill concrete, reusable engineering lessons or pitfalls from the memory records below in ${lang.label}.`,
    `Output STRICT JSON array (up to 6 items): [{"sourceId":"...","category":"pitfall|constraint|decision","title":"concise title","summary":"<=32 char summary","content":"actionable takeaway with root cause and rule","tags":["tag1","tag2"]}]`,
    `/no_think`,
  ].join("\n");
  const payload = sources.slice(0, 8).map((s) => ({
    sourceId: s.id,
    project: s.projectName ?? "",
    date: s.recordedAt.slice(0, 10),
    title: s.title,
    content: clampChars(s.content.replace(/\s+/g, " "), 360),
  }));
  const reply = await postLocalChatCompletion(
    endpoint.port,
    {
      temperature: 0.1,
      max_tokens: 1100,
      messages: [
        { role: "system", content: sys },
        { role: "user", content: JSON.stringify(payload) },
      ],
    },
    16_000,
  );
  if (!reply) return null;
  const clean = reply.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const match = clean.match(/\[[\s\S]*\]/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]) as Array<Record<string, unknown>>;
    if (!Array.isArray(parsed)) return null;
    const byId = new Map(sources.map((s) => [s.id, s]));
    const drafts: Array<DistilledExperienceDraft> = [];
    for (const item of parsed.slice(0, 8)) {
      const srcId = typeof item.sourceId === "string" ? item.sourceId : "";
      const src = byId.get(srcId);
      const title = typeof item.title === "string" ? clampChars(item.title.trim(), 56) : "";
      const summary = typeof item.summary === "string" ? clampChars(item.summary.trim(), 72) : "";
      const content = typeof item.content === "string" ? item.content.trim() : "";
      if (!src || !title || !content) continue;
      const cat: PivotMemoryCategory =
        item.category === "pitfall" ||
        item.category === "constraint" ||
        item.category === "decision"
          ? item.category
          : "constraint";
      const tags = Array.isArray(item.tags)
        ? item.tags
            .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
            .slice(0, 4)
        : src.tags.slice(0, 2);
      drafts.push({
        scope: src.projectId ? "project" : "global",
        tier: src.projectId ? "L2_project" : "L1_global",
        category: cat,
        projectId: src.projectId,
        projectName: src.projectName,
        title,
        summary: summary || clampChars(content, 44),
        content,
        tags,
        distilledFromIds: [src.id],
      });
    }
    return drafts;
  } catch {
    return null;
  }
}

export function buildSkillDraftFromMemory(
  memory: PivotMemoryItem,
  customSkillName: string | undefined,
  locale?: string | null,
): {
  readonly name: string;
  readonly description: string;
  readonly tags: Array<string>;
  readonly body: string;
} {
  const lang = resolveTargetLanguage(locale);
  const slug = sanitizeSkillSlug(customSkillName || memory.title || memory.id);
  const skillMeta = inferHeuristicSkillMetadata({
    name: slug,
    description: memory.summary || memory.title,
    body: memory.content,
    existingTags: memory.tags,
    locale,
  });
  const description = memory.summary
    ? clampChars(memory.summary, lang.code === "en" ? 95 : 44)
    : skillMeta.description;
  const body =
    lang.code === "en"
      ? [
          "## When to Use",
          memory.summary || `Apply when working on tasks related to ${memory.title}.`,
          "",
          "## Guidelines & Verification Steps",
          memory.content,
          "",
          "## Provenance",
          `- Distilled from memory: \`${memory.title}\` (${memory.recordedAt.slice(0, 10)})`,
          ...(memory.projectName ? [`- Source project: \`${memory.projectName}\``] : []),
        ].join("\n")
      : [
          "## 适用场景",
          memory.summary || `当处理「${memory.title}」相关开发、排查或验收任务时触发。`,
          "",
          "## 执行规范与关键细节",
          memory.content,
          "",
          "## 来源经验归档",
          `- 沉淀自记忆文档：**${memory.title}**（记录日期：${memory.recordedAt.slice(0, 10)}）`,
          ...(memory.projectName ? [`- 关联项目：\`${memory.projectName}\``] : []),
        ].join("\n");

  return {
    name: slug,
    description,
    tags: skillMeta.tags,
    body,
  };
}

export function scoreCuratorModelStrength(modelSlug: string, providerLabel?: string): number {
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

interface CuratorEvaluatedDecision {
  readonly action: PivotCuratorDecisionAction;
  readonly sourceMemoryIds: Array<string>;
  readonly mergeTargetId: string | null;
  readonly category: PivotMemoryCategory;
  readonly tier: PivotMemoryTier;
  readonly projectName: string | null;
  readonly title: string;
  readonly summary: string;
  readonly content: string;
  readonly tags: Array<string>;
  readonly skillName: string | null;
  readonly confidence: number;
  readonly reason: string;
}

export interface CuratorEvaluationOutput {
  readonly runSummary: string;
  readonly decisions: Array<CuratorEvaluatedDecision>;
}

function stripCuratorTitlePrefixes(rawTitle: string, projectName?: string | null): string {
  let clean = rawTitle.trim();
  const prefixPattern =
    /^(?:(?:\[[^\]]+\]\s*)?(?:避坑经验|复用规范|Lesson|Reusable Practice)\s*[:：]\s*)+/i;
  clean = clean.replace(prefixPattern, "").trim();
  if (projectName && projectName.trim().length > 0) {
    const escaped = projectName.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    clean = clean.replace(new RegExp(`^(?:\\[${escaped}\\]\\s*)+`, "i"), "").trim();
  }
  return clean || rawTitle.trim();
}

function rankRelevantItems<T>(
  items: ReadonlyArray<T>,
  corpusGrams: ReadonlySet<string>,
  toText: (item: T) => string,
  limit: number,
): ReadonlyArray<T> {
  if (items.length <= limit) return items;
  if (corpusGrams.size === 0) return items.slice(0, limit);
  return items
    .map((item, idx) => ({
      item,
      idx,
      score: jaccardSimilarity(corpusGrams, extractBigrams(toText(item))),
    }))
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.idx - b.idx))
    .slice(0, limit)
    .map((entry) => entry.item);
}

export function buildCuratorEvaluationPrompt(input: {
  readonly lang: TargetLanguageInfo;
  readonly existingSkills: ReadonlyArray<PivotManagedSkill>;
  readonly existingMemories: ReadonlyArray<PivotMemoryItem>;
  readonly candidates: ReadonlyArray<PivotMemoryItem>;
  readonly autoPromoteSkills: boolean;
  readonly wrapInTranscriptionEnvelope: boolean;
}): string {
  const candidateCorpusGrams = extractBigrams(
    input.candidates.map((c) => `${c.title} ${c.summary} ${c.content.slice(0, 300)}`).join(" "),
  );
  const topSkills = rankRelevantItems(
    input.existingSkills,
    candidateCorpusGrams,
    (s) => `${s.name.replaceAll("-", " ")} ${s.description} ${s.tags.join(" ")}`,
    45,
  );
  const topMemories = rankRelevantItems(
    input.existingMemories,
    candidateCorpusGrams,
    (m) => `${m.title} ${m.summary} ${m.content.slice(0, 300)}`,
    30,
  );

  const skillInventory =
    topSkills.length > 0
      ? topSkills
          .map(
            (s) =>
              `- $${s.name}: ${clampChars(s.description || s.name, 68)} [tags: ${s.tags.join(", ")}]`,
          )
          .join("\n")
      : "(none)";

  const coreMemoryInventory =
    topMemories.length > 0
      ? topMemories
          .map(
            (m) =>
              `- id=${m.id} [${m.tier}/${m.category}${m.projectName ? `/${m.projectName}` : ""}]: ${m.title} | ${clampChars(m.summary || m.content, 90)}`,
          )
          .join("\n")
      : "(none)";

  const candidatePayload = input.candidates.map((c) => ({
    id: c.id,
    status: c.status,
    date: c.recordedAt.slice(0, 10),
    project: c.projectName ?? "",
    category: c.category,
    title: c.title,
    summary: c.summary,
    content: clampChars(c.content.replace(/\s+/g, " "), 520),
    tags: c.tags,
  }));

  const innerSchemaExample = `{"runSummary":"1-2 sentences summarizing evaluation outcomes","decisions":[{"action":"adopt|merge|promote_skill|reject","sourceMemoryIds":["cand-id"],"mergeTargetId":null,"category":"fact|pitfall|decision|constraint|preference","tier":"L1_global|L2_project|L3_episodic","projectName":null,"title":"concise clean title without duplicate prefixes","summary":"<=36 char summary","content":"reusable rule/insight with root cause and verification","tags":["tag1","tag2"],"skillName":null,"confidence":0.9,"reason":"specific evidence referencing existing skills/memories or why rejected"}]}`;

  const outputInstruction = input.wrapInTranscriptionEnvelope
    ? [
        `CRITICAL OUTPUT FORMAT: The host schema requires a JSON object with a SINGLE top-level field "transcription" whose value is a JSON-encoded STRING containing the evaluation payload.`,
        `Output STRICT JSON ONLY (no markdown fences) matching:`,
        `{"transcription": ${JSON.stringify(innerSchemaExample)}}`,
      ]
    : [`Output STRICT JSON ONLY (no markdown fences) matching:`, innerSchemaExample];

  return [
    `You are Pivot-T3's Strict Senior Experience Curator Agent. Write all titles, summaries, tags, content, runSummary, and reasons in ${input.lang.label}.`,
    `Adopt a SKEPTICAL quality bar: DO NOT rubber-stamp candidates. Evaluate every candidate against existing Skills (${input.existingSkills.length} total, showing top ${topSkills.length}) and Active Memories (${input.existingMemories.length} total, showing top ${topMemories.length}):`,
    `- "reject" (REQUIRED for low-value items): One-off task status/progress reports, dated session chatter, temporary command logs, generic platitudes ("write tests", "check logs") lacking project-specific facts, vague fragments without actionable rule or root cause, OR anything already covered by an existing Skill or Active Memory.`,
    `- "merge" (PREFER over "adopt" when related): Candidate adds useful edge cases, fixes, or updates to an existing Active Memory (must set mergeTargetId from Existing Active Memories).`,
    `- "adopt": ONLY genuinely novel, durable, cross-session engineering constraints, architecture decisions, explicit user preferences, or non-obvious bug root causes + fixes. Rewrite cleanly without redundant "[project] 避坑经验:" prefixes.`,
    `- "promote_skill": ONLY genuinely repeatable multi-step SOPs or verification checklists NOT covered by Existing Skills${input.autoPromoteSkills ? " (will auto-create SKILL.md)" : ""}.`,
    `Every decision MUST cite concrete evidence in "reason".`,
    ``,
    `[Existing Skills (${input.existingSkills.length})]`,
    skillInventory,
    ``,
    `[Existing Active Memories (${input.existingMemories.length})]`,
    coreMemoryInventory,
    ``,
    `[Candidates to Audit (${candidatePayload.length})]`,
    JSON.stringify(candidatePayload),
    ``,
    ...outputInstruction,
  ].join("\n");
}

function stripLlmFormattingWrappers(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function unwrapCuratorEnvelopeObject(input: unknown, depth = 0): Record<string, unknown> | null {
  if (depth > 3 || input === null || input === undefined) return null;
  let obj: unknown = input;
  if (typeof obj === "string") {
    const cleaned = stripLlmFormattingWrappers(obj);
    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    try {
      obj = JSON.parse(jsonMatch[0]);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  const rec = obj as Record<string, unknown>;
  if (Array.isArray(rec.decisions)) {
    return rec;
  }
  if (rec.transcription !== undefined) {
    return unwrapCuratorEnvelopeObject(rec.transcription, depth + 1);
  }
  return rec;
}

export function parseCuratorLlmOutput(
  raw: string,
  candidates: ReadonlyArray<PivotMemoryItem>,
  lang: TargetLanguageInfo,
): CuratorEvaluationOutput | null {
  try {
    const parsed = unwrapCuratorEnvelopeObject(raw);
    if (!parsed) return null;
    const rawDecisions = Array.isArray(parsed.decisions) ? parsed.decisions : [];
    if (candidates.length > 0 && rawDecisions.length === 0) return null;
    const byId = new Map(candidates.map((c) => [c.id, c]));
    const decisions: Array<CuratorEvaluatedDecision> = [];

    for (const entry of rawDecisions) {
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      const action: PivotCuratorDecisionAction =
        rec.action === "adopt" ||
        rec.action === "merge" ||
        rec.action === "promote_skill" ||
        rec.action === "reject" ||
        rec.action === "defer"
          ? rec.action
          : "reject";
      const sourceMemoryIds = Array.isArray(rec.sourceMemoryIds)
        ? rec.sourceMemoryIds.filter((id): id is string => typeof id === "string" && byId.has(id))
        : [];
      const fallbackSource = sourceMemoryIds.length > 0 ? byId.get(sourceMemoryIds[0]!) : undefined;
      const rawTitle =
        typeof rec.title === "string" && rec.title.trim().length > 0
          ? rec.title.trim()
          : (fallbackSource?.title ?? "Untitled insight");
      const title = clampChars(
        stripCuratorTitlePrefixes(rawTitle, fallbackSource?.projectName),
        58,
      );
      const content =
        typeof rec.content === "string" && rec.content.trim().length > 0
          ? rec.content.trim()
          : (fallbackSource?.content ?? "");
      const reason =
        typeof rec.reason === "string" && rec.reason.trim().length > 0
          ? clampChars(rec.reason.trim(), 180)
          : lang.code === "en"
            ? "Evaluated against existing skills and memories."
            : "已结合现有技能与记忆库完成自动评估。";
      const category: PivotMemoryCategory =
        rec.category === "preference" ||
        rec.category === "constraint" ||
        rec.category === "decision" ||
        rec.category === "pitfall" ||
        rec.category === "fact"
          ? rec.category
          : (fallbackSource?.category ?? "fact");
      const tier: PivotMemoryTier =
        rec.tier === "L1_global" || rec.tier === "L2_project" || rec.tier === "L3_episodic"
          ? rec.tier
          : (fallbackSource?.tier ?? "L2_project");
      const mergeTargetId =
        typeof rec.mergeTargetId === "string" && rec.mergeTargetId.trim().length > 0
          ? rec.mergeTargetId.trim()
          : null;
      const skillName =
        typeof rec.skillName === "string" && rec.skillName.trim().length > 0
          ? sanitizeSkillSlug(rec.skillName)
          : null;
      const summary =
        typeof rec.summary === "string" && rec.summary.trim().length > 0
          ? clampChars(rec.summary.trim(), lang.code === "en" ? 90 : 44)
          : clampChars(content, lang.code === "en" ? 90 : 44);
      const tags = Array.isArray(rec.tags)
        ? rec.tags
            .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
            .map((t) => t.trim())
            .slice(0, 4)
        : [...(fallbackSource?.tags ?? [])];
      const confidence =
        typeof rec.confidence === "number" && Number.isFinite(rec.confidence)
          ? Math.max(0.1, Math.min(1, rec.confidence))
          : 0.85;
      const projectName =
        typeof rec.projectName === "string" && rec.projectName.trim().length > 0
          ? rec.projectName.trim()
          : (fallbackSource?.projectName ?? null);

      decisions.push({
        action,
        sourceMemoryIds,
        mergeTargetId,
        category,
        tier,
        projectName,
        title,
        summary,
        content,
        tags,
        skillName,
        confidence,
        reason,
      });
    }

    if (candidates.length > 0 && decisions.length === 0) return null;

    const runSummary =
      typeof parsed.runSummary === "string" && parsed.runSummary.trim().length > 0
        ? parsed.runSummary.trim()
        : lang.code === "en"
          ? `Curator audited ${candidates.length} candidate(s).`
          : `审阅官已完成 ${candidates.length} 条候选经验的大模型深度评估与裁决。`;

    return { runSummary, decisions };
  } catch {
    return null;
  }
}

const EPHEMERAL_CHATTER_RE =
  /^(?:你好|好的|收到|完成|ok|done|thanks|已修改|已重启|测试通过|正在检查|waiting|running)/i;
const ACTIONABLE_RULE_SIGNAL_RE =
  /\b(?:must|never|always|avoid|fix|fixed|root cause|error|timeout|schema|config|port|path|cmd|command|sql|api|constraint|workaround|because)\b|必须|禁止|不要|避免|千万|根因|报错|失败|修复|配置|路径|端口|接口|协议|规范|偏好/i;

export function evaluateCandidatesHeuristicCurator(input: {
  readonly existingSkills: ReadonlyArray<PivotManagedSkill>;
  readonly existingMemories: ReadonlyArray<PivotMemoryItem>;
  readonly candidates: ReadonlyArray<PivotMemoryItem>;
  readonly autoPromoteSkills: boolean;
  readonly locale?: string | null | undefined;
  readonly fallbackReasons?: ReadonlyArray<string> | undefined;
}): CuratorEvaluationOutput {
  const lang = resolveTargetLanguage(input.locale);
  const skillIndex = input.existingSkills.map((s) => ({
    skill: s,
    grams: extractBigrams(`${s.name.replaceAll("-", " ")} ${s.description} ${s.tags.join(" ")}`),
  }));
  const memoryIndex = input.existingMemories.map((m) => ({
    memory: m,
    grams: extractBigrams(`${m.title} ${m.summary} ${m.content.slice(0, 500)}`),
  }));

  const decisions: Array<CuratorEvaluatedDecision> = [];
  for (const cand of input.candidates) {
    const cleanTitle = stripCuratorTitlePrefixes(cand.title, cand.projectName);
    const trimmedContent = cand.content.trim();
    const candText = `${cleanTitle} ${cand.summary} ${trimmedContent.slice(0, 500)}`;
    const candGrams = extractBigrams(candText);

    // 0. Low-value / ephemeral noise rejection
    const isTooShort =
      trimmedContent.length < 24 &&
      cand.category !== "constraint" &&
      cand.category !== "preference";
    const isEphemeralNoise =
      (EPHEMERAL_CHATTER_RE.test(trimmedContent) || trimmedContent.length < 70) &&
      !ACTIONABLE_RULE_SIGNAL_RE.test(candText) &&
      cand.category !== "constraint" &&
      cand.category !== "preference";

    if (isTooShort || isEphemeralNoise) {
      decisions.push({
        action: "reject",
        sourceMemoryIds: [cand.id],
        mergeTargetId: null,
        category: cand.category,
        tier: cand.tier,
        projectName: cand.projectName,
        title: cleanTitle,
        summary: cand.summary,
        content: cand.content,
        tags: [...cand.tags],
        skillName: null,
        confidence: 0.86,
        reason:
          lang.code === "en"
            ? "Fragmented or ephemeral note without a concrete reusable rule or root cause; rejected."
            : "内容过短或偏一次性过程记录，缺少可复用的规则、根因或约束结论，已自动驳回。",
      });
      continue;
    }

    // 1. Check existing Skills overlap
    let topSkill: PivotManagedSkill | null = null;
    let topSkillSim = 0;
    for (const sk of skillIndex) {
      const sim = jaccardSimilarity(candGrams, sk.grams);
      const nameHit = candText.toLowerCase().includes(sk.skill.name.toLowerCase()) ? 0.25 : 0;
      const total = sim + nameHit;
      if (total > topSkillSim) {
        topSkillSim = total;
        topSkill = sk.skill;
      }
    }
    if (topSkill && topSkillSim >= 0.34) {
      decisions.push({
        action: "reject",
        sourceMemoryIds: [cand.id],
        mergeTargetId: null,
        category: cand.category,
        tier: cand.tier,
        projectName: cand.projectName,
        title: cleanTitle,
        summary: cand.summary,
        content: cand.content,
        tags: [...cand.tags],
        skillName: topSkill.name,
        confidence: 0.88,
        reason:
          lang.code === "en"
            ? `Already covered by existing Skill $${topSkill.name}; skipped redundant memory.`
            : `能力已被现有技能 $${topSkill.name} 覆盖，自动驳回以免记忆库冗余。`,
      });
      continue;
    }

    // 2. Check existing Active Memories overlap
    let topMemory: PivotMemoryItem | null = null;
    let topMemSim = 0;
    for (const mem of memoryIndex) {
      if (mem.memory.id === cand.id) continue;
      const sim = jaccardSimilarity(candGrams, mem.grams);
      if (sim > topMemSim) {
        topMemSim = sim;
        topMemory = mem.memory;
      }
    }
    if (topMemory && topMemSim >= 0.72) {
      decisions.push({
        action: "reject",
        sourceMemoryIds: [cand.id],
        mergeTargetId: topMemory.id,
        category: cand.category,
        tier: cand.tier,
        projectName: cand.projectName,
        title: cleanTitle,
        summary: cand.summary,
        content: cand.content,
        tags: [...cand.tags],
        skillName: null,
        confidence: 0.9,
        reason:
          lang.code === "en"
            ? `Duplicates existing active memory "${topMemory.title}".`
            : `与现有已生效记忆「${topMemory.title}」高度重复，自动去重驳回。`,
      });
      continue;
    }

    if (topMemory && topMemSim >= 0.45) {
      decisions.push({
        action: "merge",
        sourceMemoryIds: [cand.id],
        mergeTargetId: topMemory.id,
        category: topMemory.category,
        tier: topMemory.tier,
        projectName: topMemory.projectName ?? cand.projectName,
        title: topMemory.title,
        summary: cand.summary || topMemory.summary,
        content: `${topMemory.content}\n\n- 补充（${cand.recordedAt.slice(0, 10)}）：${clampChars(cand.summary || cand.content, 240)}`,
        tags: Array.from(new Set([...topMemory.tags, ...cand.tags])).slice(0, 4),
        skillName: null,
        confidence: 0.85,
        reason:
          lang.code === "en"
            ? `Overlaps with "${topMemory.title}"; merged supplemental takeaway.`
            : `与现有记忆「${topMemory.title}」主题高度相关，已自动融合补充细节。`,
      });
      continue;
    }

    // 3. Conservative fallback: never blindly auto-adopt or promote when LLM is unavailable
    decisions.push({
      action: "defer",
      sourceMemoryIds: [cand.id],
      mergeTargetId: null,
      category: cand.category,
      tier: cand.tier,
      projectName: cand.projectName,
      title: cleanTitle,
      summary: cand.summary,
      content: cand.content,
      tags: [...cand.tags],
      skillName: null,
      confidence: 0.5,
      reason:
        lang.code === "en"
          ? "LLM curator unavailable; conservative rule fallback does not auto-adopt new memories. Kept pending for next LLM audit."
          : "大模型审阅暂不可用，保守规则模式不自动放行新经验；已暂留待审队列，待大模型恢复后深度裁决（或手动确认）。",
    });
  }

  const merged = decisions.filter((d) => d.action === "merge").length;
  const rejected = decisions.filter((d) => d.action === "reject").length;
  const deferred = decisions.filter((d) => d.action === "defer").length;
  const diagText =
    input.fallbackReasons && input.fallbackReasons.length > 0
      ? input.fallbackReasons.slice(0, 2).join("；")
      : "";

  return {
    runSummary:
      lang.code === "en"
        ? `Cloud/local LLM curator unavailable${diagText ? ` (${diagText})` : ""}; conservative fallback audited ${input.candidates.length} candidate(s) against ${input.existingSkills.length} skills & ${input.existingMemories.length} active memories: adopted 0, merged ${merged}, rejected ${rejected}, deferred ${deferred}.`
        : `大模型调用失败已切换保守规则模式${diagText ? `（原因：${diagText}）` : ""}：对照 ${input.existingSkills.length} 项技能与 ${input.existingMemories.length} 条现有记忆评估了 ${input.candidates.length} 条候选，未自动放行新条目（自动采纳 0 条，融合 ${merged} 条，驳回 ${rejected} 条，暂留待审 ${deferred} 条）。`,
    decisions,
  };
}

export interface CandidateMemoryDraft {
  readonly scope: PivotMemoryScope;
  readonly tier: PivotMemoryTier;
  readonly category: PivotMemoryCategory;
  readonly title: string;
  readonly content: string;
  readonly confidence: number;
  readonly status: PivotMemoryStatus;
  readonly pinned: boolean;
}

const EXPLICIT_MEMORY_PATTERNS: ReadonlyArray<{
  readonly regex: RegExp;
  readonly category: PivotMemoryCategory;
  readonly tierHint: "L1" | "L2";
}> = [
  {
    regex: /(?:记住|以后都|永远|千万别|不要再|禁止|必须用|统一用|默认用)/,
    category: "constraint",
    tierHint: "L2",
  },
  {
    regex: /(?:我喜欢|我偏好|我的习惯|中文回复|别写太长|简洁回答)/,
    category: "preference",
    tierHint: "L1",
  },
  {
    regex: /(?:remember|from now on|never\s+|always\s+|prefer\s+|do not\s+)/i,
    category: "constraint",
    tierHint: "L2",
  },
];

const PITFALL_PATTERNS: ReadonlyArray<RegExp> = [
  /(?:报错|踩坑|根因|原来是|修复了|bug|workaround|not found|failed)/i,
];

const LOCAL_PATH_PATTERN =
  /(?:~\/|\/(?:Users|home|opt|srv|var|Volumes|workspace)\/|[A-Za-z]:\\)[^\s，,。！？!?"'`()<>]+/g;
const SERVICE_URL_PATTERN = /https?:\/\/[^\s，,。！？!?"'`()<>]+/gi;
const ENV_CONTEXT_HINT_PATTERN =
  /(?:路径|地址|目录|仓库|代码在|项目在|本地|位置|端口|宿主|嵌入|服务|接口|url|repo|path|dir|folder|workspace|host|port|endpoint|localhost|127\.0\.0\.1)/i;
const TRANSIENT_PATH_PATTERN =
  /(?:\/\.user_uploaded\/|\/\.system_generated\/|\/tmp\/pivot-|t3-context:\/\/|\/node_modules\/)/i;

function trimMatchedLocator(raw: string): string {
  return raw.replace(/[.,;:!?)'"`\]>]+$/g, "").replace(/\/+$/, "");
}

function inferLocatorSubject(prompt: string, targets: ReadonlyArray<string>): string {
  const namedMatch = prompt.match(
    /`?([A-Za-z0-9_.-]{2,28})`?\s*(?:的)?(?:项目|本地|代码|仓库|源码|宿主|服务)?(?:路径|地址|目录|位置|repo|path|url)?\s*(?:在|是|为|:|：)/i,
  );
  if (namedMatch?.[1]) {
    return namedMatch[1];
  }
  const first = targets[0] ?? "";
  if (/^https?:\/\//i.test(first)) {
    try {
      const parsed = new URL(first);
      return parsed.host;
    } catch {
      return first;
    }
  }
  const segments = first.split(/[\\/]/).filter(Boolean);
  return segments[segments.length - 1] ?? first;
}

function detectEnvironmentFactCandidates(input: {
  readonly projectId: string | null | undefined;
  readonly prompt: string;
}): Array<CandidateMemoryDraft> {
  const sanitizedPrompt = input.prompt.replace(/!\[[^\]]*\]\(t3-context:\/\/[^)]+\)/g, " ").trim();
  if (sanitizedPrompt.length < 6) return [];

  const pathMatches = Array.from(sanitizedPrompt.matchAll(LOCAL_PATH_PATTERN))
    .map((m) => trimMatchedLocator(m[0]))
    .filter((p) => p.length >= 4 && !TRANSIENT_PATH_PATTERN.test(p));
  const urlMatches = Array.from(sanitizedPrompt.matchAll(SERVICE_URL_PATTERN))
    .map((m) => trimMatchedLocator(m[0]))
    .filter((u) => u.length >= 10 && !TRANSIENT_PATH_PATTERN.test(u));

  const uniqueTargets = Array.from(new Set([...pathMatches, ...urlMatches]));
  if (uniqueTargets.length === 0) return [];

  const looksFocusedPathDelivery = sanitizedPrompt.length <= 200;
  if (!ENV_CONTEXT_HINT_PATTERN.test(sanitizedPrompt) && !looksFocusedPathDelivery) {
    return [];
  }

  const subject = inferLocatorSubject(sanitizedPrompt, uniqueTargets);
  const scope: PivotMemoryScope = input.projectId ? "project" : "global";
  const tier: PivotMemoryTier = input.projectId ? "L2_project" : "L1_global";
  const isUrlOnly = pathMatches.length === 0 && urlMatches.length > 0;
  const title = clampChars(isUrlOnly ? `服务地址：${subject}` : `关联路径：${subject}`, 38);
  const content =
    sanitizedPrompt.length <= 260
      ? sanitizedPrompt
      : `${uniqueTargets.join(" | ")}: ${clampChars(sanitizedPrompt, 180)}`;

  return [
    {
      scope,
      tier,
      category: "fact",
      title,
      content,
      confidence: 0.92,
      status: "active",
      pinned: true,
    },
  ];
}

export function detectHeuristicCandidateMemories(input: {
  readonly projectId: string | null | undefined;
  readonly userPrompt: string;
  readonly assistantReply: string;
}): Array<CandidateMemoryDraft> {
  const prompt = input.userPrompt.replace(/\s+/g, " ").trim();
  const reply = input.assistantReply.replace(/\s+/g, " ").trim();
  if (prompt.length < 6) return [];

  const candidates: Array<CandidateMemoryDraft> = [
    ...detectEnvironmentFactCandidates({ projectId: input.projectId, prompt }),
  ];

  for (const matcher of EXPLICIT_MEMORY_PATTERNS) {
    if (!matcher.regex.test(prompt)) continue;
    const isGlobal =
      matcher.tierHint === "L1" || /(?:所有项目|全局|以后每次|通用习惯|我的风格)/.test(prompt);
    const scope: PivotMemoryScope = isGlobal || !input.projectId ? "global" : "project";
    const tier: PivotMemoryTier = scope === "global" ? "L1_global" : "L2_project";
    const title = clampChars(prompt.replace(/^(?:请|帮我|记住|以后)[，,：:\s]*/, ""), 34);
    candidates.push({
      scope,
      tier,
      category: matcher.category,
      title,
      content: clampChars(prompt, 260),
      confidence: 0.9,
      status: "active",
      pinned: matcher.category === "constraint",
    });
    break;
  }

  // Pitfall extraction when both user reported an issue and assistant concluded with a concrete fix.
  if (
    input.projectId &&
    reply.length >= 24 &&
    PITFALL_PATTERNS.some((re) => re.test(prompt) || re.test(reply)) &&
    /(?:已修复|原因是|解决|root cause|fixed)/i.test(reply)
  ) {
    candidates.push({
      scope: "project",
      tier: "L3_episodic",
      category: "pitfall",
      title: clampChars(prompt, 32),
      content: clampChars(`问题：${clampChars(prompt, 100)}；结论：${clampChars(reply, 140)}`, 260),
      confidence: 0.72,
      status: "pending",
      pinned: false,
    });
  }

  return candidates;
}

function parseLlmMemoryCandidates(
  raw: string,
  projectId: string | null | undefined,
): Array<CandidateMemoryDraft> {
  const jsonMatch = raw.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
  if (!jsonMatch) return [];
  try {
    const parsed = JSON.parse(jsonMatch[0]) as unknown;
    const rawList: ReadonlyArray<unknown> = Array.isArray(parsed)
      ? parsed
      : parsed &&
          typeof parsed === "object" &&
          Array.isArray((parsed as { memories?: unknown }).memories)
        ? (parsed as { memories: ReadonlyArray<unknown> }).memories
        : [];
    const results: Array<CandidateMemoryDraft> = [];
    for (const item of rawList.slice(0, 3)) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const title = typeof rec.title === "string" ? clampChars(rec.title, 40) : "";
      const content = typeof rec.content === "string" ? clampChars(rec.content, 280) : "";
      if (title.length < 4 || content.length < 8) continue;

      const rawTier = rec.tier;
      const tier: PivotMemoryTier =
        rawTier === "L1_global"
          ? "L1_global"
          : rawTier === "L2_project" && projectId
            ? "L2_project"
            : "L3_episodic";
      const scope: PivotMemoryScope = tier === "L1_global" || !projectId ? "global" : "project";
      const rawCat = rec.category;
      const category: PivotMemoryCategory =
        rawCat === "preference" ||
        rawCat === "constraint" ||
        rawCat === "decision" ||
        rawCat === "pitfall" ||
        rawCat === "fact"
          ? rawCat
          : "fact";
      const confidence =
        typeof rec.confidence === "number" && Number.isFinite(rec.confidence)
          ? Math.max(0.1, Math.min(1, rec.confidence))
          : 0.78;
      results.push({
        scope,
        tier,
        category,
        title,
        content,
        confidence,
        status: confidence >= 0.85 ? "active" : "pending",
        pinned: category === "constraint" && confidence >= 0.88,
      });
    }
    return results;
  } catch {
    return [];
  }
}

export async function extractMemoriesWithLocalLlm(
  endpoint: RunningLocalRouterEndpoint,
  input: {
    readonly projectId: string | null | undefined;
    readonly userPrompt: string;
    readonly assistantReply: string;
  },
): Promise<Array<CandidateMemoryDraft> | null> {
  const systemPrompt = [
    "你是 Pivot 研发记忆提炼器。从一轮开发对话中提取可长期复用的高价值工程记忆（0 到 2 条）。",
    '必须保留：用户明确偏好/约束、项目架构决策、关联本地仓库路径/服务地址/端口（必须完整保留原始绝对路径或 URL，禁止截断或只保留目录名）、宿主与被嵌入应用关系、以及可复用的排查踩坑结论；一次性闲聊直接返回 {"memories":[]}。',
    "tier 取值：L1_global（跨项目个人偏好）、L2_project（当前项目长期约束/架构决策/关联仓库路径与环境事实）、L3_episodic（具体踩坑/排错结论）。",
    "category 取值：preference | constraint | decision | pitfall | fact（关联路径/URL/端口优先用 tier=L2_project, category=fact, confidence>=0.9）。",
    '严格只输出 JSON：{"memories":[{"tier":"...","category":"...","title":"精炼中文标题","content":"具体可执行的记忆内容（保留完整路径/URL）","confidence":0.0-1.0}]}',
  ].join("\n");

  const userContent = [
    `用户消息：${clampChars(input.userPrompt, 360)}`,
    input.assistantReply ? `AI 回复摘要：${clampChars(input.assistantReply, 360)}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const content = await postLocalChatCompletion(endpoint.port, {
    temperature: 0.1,
    max_tokens: 320,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userContent },
    ],
  });
  if (!content) return null;
  return parseLlmMemoryCandidates(content, input.projectId);
}
