import type {
  CareerAiFitLevel,
  CareerAiRecommendationResult,
  CareerClaim,
  CareerFeedJob,
  CareerProfile,
} from '@yan-zhi/shared';
import { callCareerModel } from './model-call.js';
import {
  getCareerDiscovery,
  isCareerProfileConfigured,
} from './public-job-feeds.js';
import {
  getCareerProfile,
  listCareerClaims,
} from './service.js';

const CACHE_TTL_MS = 30 * 60_000;
const DEFAULT_CANDIDATE_LIMIT = 16;
const MAX_RECOMMENDATIONS = 10;

export class CareerRecommendationProfileRequiredError extends Error {}

export interface CareerRecommendationPromptContext {
  profile: CareerProfile;
  claims: readonly CareerClaim[];
  candidates: readonly CareerFeedJob[];
  model?: string;
}

export interface CareerRecommendationInvoke {
  (
    userId: string,
    messages: Array<{ role: 'system' | 'user'; content: string }>,
  ): Promise<{ content: string; model: string }>;
}

export interface CareerRecommendationOptions {
  invoke?: CareerRecommendationInvoke;
  refresh?: boolean;
  candidateLimit?: number;
  now?: number;
}

const recommendationCache = new Map<string, {
  at: number;
  profileUpdatedAt: number;
  value: CareerAiRecommendationResult;
}>();

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown, maxLength: number): string {
  return String(value ?? '').trim().slice(0, maxLength);
}

function clampScore(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.max(0, Math.min(100, Math.round(numeric)));
}

function stripJsonFence(value: string): string {
  const trimmed = String(value || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('模型没有返回 JSON 对象');
  return candidate.slice(start, end + 1);
}

function fitLevelFor(score: number, explicit?: unknown): CareerAiFitLevel {
  if (explicit === 'skip') return 'skip';
  if (score >= 80) return 'strong';
  if (score >= 65) return 'possible';
  if (score >= 50) return 'stretch';
  return 'skip';
}

export function careerRecommendationPrompt(context: CareerRecommendationPromptContext): string {
  const candidatePayload = context.candidates.map((job, index) => ({
    index: index + 1,
    title: job.title,
    company: job.company,
    location: job.location,
    workMode: job.workMode || '',
    salary: job.salary,
    education: job.education,
    industry: job.industry,
    tags: job.tags.slice(0, 8),
    source: job.sourceName,
    ruleScore: job.matchScore,
    ruleReasons: job.matchReasons.slice(0, 3),
    summary: String(job.description || '').replace(/\s+/g, ' ').slice(0, 500),
  }));
  const evidence = context.claims.slice(0, 30).map((claim) => ({
    id: claim.id,
    title: claim.title,
    detail: claim.detail.slice(0, 420),
    source: claim.source,
    strength: claim.strength,
  }));
  const profile = {
    headline: context.profile.headline,
    targetRoles: context.profile.targetRoles,
    locations: context.profile.locations,
    workModes: context.profile.workModes,
    industries: context.profile.industries || [],
    experienceYears: context.profile.experienceYears ?? null,
    experiences: (context.profile.experiences || []).slice(0, 12).map((item) => ({
      company: item.company,
      role: item.role,
      period: item.period,
      description: item.description.slice(0, 500),
    })),
    educationLevel: context.profile.educationLevel || '',
    salaryFloor: context.profile.salaryFloor,
    currency: context.profile.currency,
    skills: context.profile.skills,
    exclusions: context.profile.exclusions,
    preferredCompanies: context.profile.preferredCompanies || [],
    resumeExcerpt: String(context.profile.masterResumeText || '').slice(0, 3500),
  };
  return [
    '你是候选人的 AI 求职筛选助手。你的任务不是等用户逐个添加岗位，而是从候选公开岗位里主动找出最适合用户的岗位。',
    '目标岗位、目标地点和个人职业经历都可能是多项，要逐项评估用户表达的多个求职方向，不要只看第一项。',
    '只依据用户真实画像和履历证据判断；不得编造公司、职级、技能、数字或经历。没有证据支持的能力只能写“待确认/待补”。',
    '必须看岗位整体方向、核心职责、层级、地点/工作方式、薪资和行业是否匹配，不要只因出现相同关键词就判为适合。',
    '明显跨行、资质不符、薪资或地点严重不符、层级差距过大的岗位标为 skip，不要放在推荐前列。',
    '只返回一个 JSON 对象，不要 Markdown。最多返回 8 个岗位，按 fitScore 从高到低排序。',
    'JSON 结构：',
    '{"summary":"一句话总结推荐结果","recommendations":[{"index":1,"fitScore":86,"fitLevel":"strong|possible|stretch|skip","reason":"为什么适合用户（具体，50-120字）","gaps":["最多3条缺口或待确认项"],"nextStep":"建议用户下一步"}]}',
    `用户求职画像：\n${JSON.stringify(profile)}`,
    `用户履历证据：\n${JSON.stringify(evidence)}`,
    `候选公开岗位（index 用于回填，必须引用）：\n${JSON.stringify(candidatePayload)}`,
  ].join('\n');
}

export function parseCareerRecommendations(
  rawContent: string,
  context: CareerRecommendationPromptContext,
): { summary: string; items: CareerFeedJob[] } {
  let raw: Record<string, unknown>;
  try {
    raw = record(JSON.parse(stripJsonFence(rawContent)));
  } catch (error) {
    throw new Error(`AI 推荐结果 JSON 解析失败：${error instanceof Error ? error.message : String(error)}`);
  }

  const summary = text(raw.summary, 500) || '已按你的职业画像筛选出较值得优先查看的岗位。';
  const rows = array(raw.recommendations);
  const byIndex = new Map<number, { job: CareerFeedJob; score: number; level: CareerAiFitLevel }>();
  for (const rowValue of rows.slice(0, 24)) {
    const row = record(rowValue);
    const index = Number(row.index);
    if (!Number.isInteger(index) || index < 1 || index > context.candidates.length) continue;
    const job = context.candidates[index - 1];
    if (!job) continue;
    const fitScore = clampScore(row.fitScore ?? job.matchScore);
    const fitLevel = fitLevelFor(fitScore, row.fitLevel);
    const reason = text(row.reason, 400)
      || '岗位方向与当前目标存在重合，建议打开详情核对具体职责。';
    const gaps = [...new Set(array(row.gaps).map((item) => text(item, 180)).filter(Boolean))].slice(0, 4);
    const nextStep = text(row.nextStep, 240) || '打开岗位详情核对 JD，并与已核验履历证据对应。';
    const current = byIndex.get(index);
    if (!current || fitScore > current.score) {
      byIndex.set(index, {
        job: {
          ...job,
          ai: {
            fitScore,
            fitLevel,
            reason,
            gaps,
            nextStep,
            ...(context.model ? { model: context.model } : {}),
          },
        },
        score: fitScore,
        level: fitLevel,
      });
    }
  }

  const all = [...byIndex.values()].sort((a, b) => b.score - a.score);
  const recommended = all.filter((item) => item.level !== 'skip');
  const selected = (recommended.length ? recommended : all).slice(0, MAX_RECOMMENDATIONS);
  if (!selected.length) throw new Error('AI 推荐结果里没有可用的岗位');
  return { summary, items: selected.map((item) => item.job) };
}

export function clearCareerRecommendationCache(): void {
  recommendationCache.clear();
}

export async function getCareerRecommendations(
  userId: string,
  options: CareerRecommendationOptions = {},
): Promise<CareerAiRecommendationResult> {
  const profile = getCareerProfile(userId);
  if (!isCareerProfileConfigured(profile)) {
    throw new CareerRecommendationProfileRequiredError(
      '请先设置目标岗位或导入主简历，AI 才能筛选适合你的岗位',
    );
  }
  const now = options.now ?? Date.now();
  const candidateLimit = Math.max(6, Math.min(20, Number(options.candidateLimit) || DEFAULT_CANDIDATE_LIMIT));
  const cacheKey = `${userId}:${profile.updatedAt}:${candidateLimit}`;
  const cached = recommendationCache.get(cacheKey);
  if (!options.refresh && cached && now - cached.at < CACHE_TTL_MS) {
    return cached.value;
  }

  const discovery = await getCareerDiscovery(userId, {
    category: 'all',
    sort: 'match',
    limit: Math.max(24, candidateLimit),
    refresh: options.refresh,
  });
  const candidates = discovery.jobs.slice(0, candidateLimit);
  if (candidates.length < 2) {
    throw new Error('公开岗位池里的候选岗位太少，暂时无法完成 AI 推荐');
  }
  const claims = listCareerClaims(userId);
  const prompt = careerRecommendationPrompt({ profile, claims, candidates });
  const messages: Array<{ role: 'system' | 'user'; content: string }> = [
    { role: 'system', content: '你输出稳定、可校验的 JSON，只做可解释的岗位筛选，不编造履历。' },
    { role: 'user', content: prompt },
  ];
  const result = options.invoke
    ? await options.invoke(userId, messages)
    : await callCareerModel(userId, messages, 2400);
  const parsed = parseCareerRecommendations(result.content, {
    profile,
    claims,
    candidates,
    model: result.model,
  });
  const value: CareerAiRecommendationResult = {
    items: parsed.items,
    summary: parsed.summary,
    model: result.model || '当前模型',
    generatedAt: Date.now(),
    candidateCount: candidates.length,
    profileConfigured: true,
  };
  recommendationCache.set(cacheKey, { at: Date.now(), profileUpdatedAt: profile.updatedAt, value });
  return value;
}
