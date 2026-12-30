// 资讯日报：多源条目 → 打分 → 分区分层的日报产物（2026-12-28，机制参考 Horizon）
//
// ★ 打分必须是**可解释**的：每个条目带 reasons[]，UI 直接显示「为什么进日报」。
//   黑箱排序在这个场景里没用 —— 用户不信、也没法调。
//
// 五项特征（useLlm 打开时再加第六项）：
//   1. 关键词命中（含用户自定义的同义词组）  +3/词
//   2. 订阅源权重                              ×1.0~2.0
//   3. 跨源热度（同题合并）                     +1.5/额外源  ★ 这才是「多源交叉验证」的内核
//   4. 负面情感（复用舆情侧的纯规则分类器）      +1（仅对启用该分区的用户）
//   5. 时效衰减                                 ×exp(-ageHours/12)
//
// 纯函数（scoreItem / clusterNearDuplicates / buildDigestFromItems）与取数（buildDailyDigest）
// 刻意分开：前者不需要网络就能断言，后者只做编排。
import { createHash } from 'node:crypto';
import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import type { NewsDigestItem, NewsDigestPayload, NewsDigestSection, NewsItem } from '@yan-zhi/shared';
import { getNewsFeed, getUserFeedSources } from './news-service.js';
import { classifyByRule } from './sentiment-service.js';

// nodejs-mobile 老 V8 不认字面量 \p{...}（解析期即炸），运行时构造 + 显式字符类降级（同 experience.ts PUNCT_RE）
const PUNCT_CLASS = '!"#$%&\'()*+,\\-./:;<=>?@\\[\\\\\\]^_`{|}~¥€£\u3001\u3002\uFF01\uFF1F\uFF1B\uFF1A\u201C\u201D\u2018\u2019\uFF08\uFF09\u300A\u300B\u3008\u3009\u3010\u3011\u2026\u2014\u00B7\uFF5E';
const TITLE_STRIP_RE: RegExp = (() => {
  try { return new RegExp('[\\s\\p{P}\\p{S}]+', 'gu'); } catch { return new RegExp('[\\s' + PUNCT_CLASS + ']+', 'g'); }
})();
const TITLE_SPACE_RE: RegExp = (() => {
  try { return new RegExp('[\\p{P}\\p{S}]+', 'gu'); } catch { return new RegExp('[' + PUNCT_CLASS + ']+', 'g'); }
})();
import { callModel, findDefaultModel } from './memory-llm.js';
import { createLogger } from './logger.js';

const logger = createLogger('news-digest');

export const DIGEST_SETTINGS_PREFIX = 'news.digest.settings';
function digestSettingsKey(userId: string): string {
  return `${DIGEST_SETTINGS_PREFIX}:${userId || 'guest'}`;
}

export interface DigestPrefs {
  enabled: boolean;
  /** 进榜分数线 */
  minScore: number;
  /** 参与日报的分类；空 = 全部启用分类 */
  categories: string[];
  /** 同义词组：一组之内的词互相扩展（用户手写，比从词典表猜意图可靠） */
  keywords: string[][];
  /** 订阅源权重覆盖：{ 源 id 或 host: 1.0~2.0 } */
  sourceWeights: Record<string, number>;
  /** 是否让模型从近期笔记里提炼兴趣词（默认关；关掉时完全离线可用） */
  useLlm: boolean;
}

export const DEFAULT_DIGEST_PREFS: DigestPrefs = {
  enabled: false,
  minScore: 3,
  categories: [],
  keywords: [],
  sourceWeights: {},
  useLlm: false,
};

function clampWeight(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 1;
  return Math.min(2, Math.max(0, n));
}

/**
 * 关键词组归一：既接受 [['芯片','处理器']]，也接受 [['芯片, 处理器']]
 * （前端 textarea 一行一组最省事）。组内大小写统一、去空、丢弃空组。
 */
function normalizeKeywordGroups(input: unknown): string[][] {
  if (!Array.isArray(input)) return [];
  return input
    .map((g) => (Array.isArray(g) ? g : [g]))
    .map((g) => g
      .flatMap((w) => String(w ?? '').split(/[,，;；]/))
      .map((w) => w.trim().toLowerCase())
      .filter(Boolean))
    .filter((g) => g.length);
}

export function getDigestPrefs(userId: string): DigestPrefs {
  try {
    const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(digestSettingsKey(userId)) as { value: string | null } | undefined;
    if (!row?.value) return { ...DEFAULT_DIGEST_PREFS, categories: [], keywords: [], sourceWeights: {} };
    const p = JSON.parse(row.value) as Partial<DigestPrefs>;
    return {
      enabled: p.enabled === true,
      minScore: Number.isFinite(Number(p.minScore)) ? Math.max(0, Number(p.minScore)) : DEFAULT_DIGEST_PREFS.minScore,
      categories: Array.isArray(p.categories) ? p.categories.map(String).filter(Boolean) : [],
      keywords: normalizeKeywordGroups(p.keywords),
      sourceWeights: p.sourceWeights && typeof p.sourceWeights === 'object' ? p.sourceWeights as Record<string, number> : {},
      useLlm: p.useLlm === true,
    };
  } catch {
    return { ...DEFAULT_DIGEST_PREFS, categories: [], keywords: [], sourceWeights: {} };
  }
}

export function saveDigestPrefs(userId: string, patch: Partial<DigestPrefs>): DigestPrefs {
  const cur = getDigestPrefs(userId);
  const next: DigestPrefs = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : cur.enabled,
    minScore: typeof patch.minScore === 'number' ? Math.max(0, patch.minScore) : cur.minScore,
    categories: Array.isArray(patch.categories) ? patch.categories.map(String) : cur.categories,
    keywords: patch.keywords !== undefined ? normalizeKeywordGroups(patch.keywords) : cur.keywords,
    sourceWeights: patch.sourceWeights && typeof patch.sourceWeights === 'object' ? patch.sourceWeights : cur.sourceWeights,
    useLlm: typeof patch.useLlm === 'boolean' ? patch.useLlm : cur.useLlm,
  };
  db.prepare(
    'INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
  ).run(digestSettingsKey(userId), JSON.stringify(next), Date.now());
  return next;
}

/** 标题归一：去标点/空白，转小写；CJK 与拉丁都退化成可比较的字符序列 */
export function normalizeTitle(t: string): string {
  return String(t || '').toLowerCase().replace(TITLE_STRIP_RE, '');
}

/**
 * token 集：拉丁按词，CJK 按二元组（无分词依赖也能把「华强北的新订单」区分开）。
 * ★ 不能复用 normalizeTitle —— 那个连空白一起删（用于「是否同一标题」的紧凑比较），
 *   而分词必须保留词边界，否则 `new orders` 会粘成一个 token。
 */
export function titleTokens(t: string): Set<string> {
  const spaced = String(t || '').toLowerCase().replace(TITLE_SPACE_RE, ' ');
  const out = new Set<string>();
  for (const m of spaced.match(/[a-z0-9]+/g) || []) out.add(m);
  for (const seg of spaced.match(/[\u4e00-\u9fff]+/g) || []) {
    if (seg.length === 1) out.add(seg);
    for (let i = 0; i + 1 < seg.length; i++) out.add(seg.slice(i, i + 2));
  }
  return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

export const NEAR_DUPLICATE_THRESHOLD = 0.6;

/**
 * 同题聚合：贪心，按发布时间倒序，后来的并入已有簇（簇代表 = 最早看到的那条）。
 * 返回 mergedFrom = 该簇里**不同来源**的数量。
 */
export function clusterNearDuplicates(items: NewsItem[]): Array<{ keep: NewsItem; merged: number }> {
  const sorted = [...items].sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0));
  const clusters: Array<{ keep: NewsItem; sources: Set<string>; tokens: Set<string> }> = [];
  for (const item of sorted) {
    const tokens = titleTokens(item.title);
    const hit = clusters.find((c) => jaccard(c.tokens, tokens) >= NEAR_DUPLICATE_THRESHOLD);
    if (hit) {
      hit.sources.add(item.source);
    } else {
      clusters.push({ keep: item, sources: new Set([item.source]), tokens });
    }
  }
  return clusters.map((c) => ({ keep: c.keep, merged: Math.max(1, c.sources.size) }));
}

export interface ScoreContext {
  prefs: DigestPrefs;
  /** 归一化后的关键词组（小写） */
  keywordGroups: string[][];
  /** 兴趣词（LLM 派生，可为空） */
  interestTerms: string[];
  /** 订阅源权重表（按 source 标签或 host） */
  weightOf: (item: NewsItem) => number;
  now: number;
}

export function buildScoreContext(prefs: DigestPrefs, opts: { interestTerms?: string[]; weightOf?: (item: NewsItem) => number; now?: number } = {}): ScoreContext {
  return {
    prefs,
    keywordGroups: prefs.keywords,
    interestTerms: opts.interestTerms || [],
    weightOf: opts.weightOf || (() => 1),
    now: opts.now || Date.now(),
  };
}

export interface ItemScore {
  itemId: string;
  score: number;
  reasons: string[];
}

/** 纯函数打分（不含跨源热度 —— 那个是簇级别的信息，由 buildDigestFromItems 叠加） */
export function scoreItem(item: NewsItem, ctx: ScoreContext, extra: { mergedFrom?: number } = {}): ItemScore {
  const reasons: string[] = [];
  const hay = `${item.title} ${item.summary || ''}`.toLowerCase();
  let base = 0;

  for (const group of ctx.keywordGroups) {
    const hit = group.find((w) => w && hay.includes(w));
    if (hit) {
      base += 3;
      reasons.push(`命中关键词「${hit}」`);
    }
  }
  for (const term of ctx.interestTerms) {
    if (term && hay.includes(term.toLowerCase())) {
      base += 1;
      reasons.push(`与近期关注「${term}」相关`);
      break;
    }
  }

  const merged = Math.max(1, Math.round(extra.mergedFrom || 1));
  if (merged > 1) {
    base += 1.5 * (merged - 1);
    reasons.push(`${merged} 个来源都在报`);
  }

  try {
    const rule = classifyByRule(item.title, item.summary || '');
    if (rule.sentiment === 'negative' && rule.confident) {
      base += 1;
      reasons.push('负面信号（需留意）');
    }
  } catch { /* 规则分类器异常不影响主打分 */ }

  const weight = clampWeight(ctx.weightOf(item));
  const weighted = base * weight;
  if (weight !== 1) reasons.push(`源权重 ×${weight.toFixed(1)}`);

  const ageHours = Math.max(0, (ctx.now - (item.publishedAt || ctx.now)) / 3_600_000);
  const decay = Math.exp(-ageHours / 12);
  const score = Math.round(weighted * decay * 100) / 100;
  if (decay < 0.999) reasons.push(`时效衰减 ×${decay.toFixed(2)}`);

  return { itemId: item.id, score, reasons };
}

function localDay(now = Date.now()): string {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export interface DigestBuildInput {
  items: NewsItem[];
  prefs: DigestPrefs;
  day?: string;
  interestTerms?: string[];
  weightOf?: (item: NewsItem) => number;
  now?: number;
  caps?: { picked?: number; hot?: number; watch?: number };
}

/** 从已取到的条目构建日报（不触网，便于单测） */
export function buildDigestFromItems(input: DigestBuildInput): NewsDigestPayload {
  const now = input.now || Date.now();
  const clusters = clusterNearDuplicates(input.items);
  const ctx = buildScoreContext(input.prefs, { interestTerms: input.interestTerms, weightOf: input.weightOf, now });

  const scored = clusters.map(({ keep, merged }) => ({
    keep,
    merged,
    score: scoreItem(keep, ctx, { mergedFrom: merged }),
  }));

  const byId = new Set<string>();
  const pick = (list: typeof scored, cap: number): NewsDigestItem[] => {
    const out: NewsDigestItem[] = [];
    for (const s of list) {
      if (byId.has(s.keep.id) || out.length >= cap) continue;
      byId.add(s.keep.id);
      out.push({
        itemId: s.keep.id,
        title: s.keep.title,
        url: s.keep.url,
        source: s.keep.source,
        category: s.keep.category,
        publishedAt: s.keep.publishedAt,
        score: s.score.score,
        reasons: s.score.reasons,
        mergedFrom: s.merged,
      });
    }
    return out;
  };

  const relevant = scored
    .filter((s) => s.score.score >= input.prefs.minScore)
    .sort((a, b) => b.score.score - a.score.score);
  const hot = scored
    .filter((s) => s.merged >= 2)
    .sort((a, b) => b.merged - a.merged || b.score.score - a.score.score);
  const watch = scored
    .filter((s) => s.score.reasons.some((r) => r.includes('负面信号')))
    .sort((a, b) => b.score.score - a.score.score);

  const sections: NewsDigestSection[] = [
    { label: '与我相关', items: pick(relevant, input.caps?.picked ?? 12) },
    { label: '多源热议', items: pick(hot, input.caps?.hot ?? 8) },
    { label: '需要留意', items: pick(watch, input.caps?.watch ?? 6) },
  ].filter((section) => section.items.length > 0);

  return {
    day: input.day || localDay(now),
    generatedAt: now,
    stats: {
      scanned: input.items.length,
      clusters: clusters.length,
      picked: sections.reduce((n, s) => n + s.items.length, 0),
    },
    sections,
  };
}

/**
 * 从近期笔记标题提炼兴趣词（useLlm=true 时才走）。
 * ★ 失败必须静默降级成空数组：日报的核心价值（多源聚合 + 关键词）不能绑在模型可用性上。
 */
export async function deriveInterestTerms(userId: string): Promise<string[]> {
  try {
    const rows = db.prepare(
      "SELECT title FROM note WHERE user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 20",
    ).all(userId) as Array<{ title: string }>;
    if (!rows.length) return [];
    const model = findDefaultModel(userId);
    if (!model) return [];
    const raw = await callModel(model, [
      {
        role: 'system',
        content: [
          '你在为一个中文资讯日报提炼「用户可能关心的话题词」。',
          '只输出 JSON 字符串数组，最多 8 个词，不要解释、不要代码块。',
          '只根据给定标题里出现过的信息归纳，不要臆测用户身份或隐私。',
        ].join('\n'),
      },
      { role: 'user', content: `近期笔记标题：\n${rows.map((r) => `- ${String(r.title || '').slice(0, 80)}`).join('\n')}` },
    ]);
    const text = String(raw || '').trim();
    const start = text.indexOf('[');
    const end = text.lastIndexOf(']');
    if (start < 0 || end <= start) return [];
    const parsed = JSON.parse(text.slice(start, end + 1));
    if (!Array.isArray(parsed)) return [];
    return parsed.map((x) => String(x || '').trim()).filter((x) => x && x.length <= 24).slice(0, 8);
  } catch (e: any) {
    logger.warn(`兴趣词提炼失败，降级为纯词面打分：${e?.message || e}`);
    return [];
  }
}

export function getStoredDigest(userId: string, day: string): NewsDigestPayload | null {
  const row = db.prepare('SELECT payload_json FROM news_digest WHERE user_id = ? AND day = ?').get(userId, day) as { payload_json: string } | undefined;
  if (!row?.payload_json) return null;
  try {
    return JSON.parse(row.payload_json) as NewsDigestPayload;
  } catch {
    return null;
  }
}

/** 编排：取数（走既有 feed，含用户源）→ 打分 → 落库（同天覆盖） */
export async function buildDailyDigest(userId: string, day?: string, opts: { force?: boolean } = {}): Promise<NewsDigestPayload> {
  const targetDay = day || localDay();
  const prefs = getDigestPrefs(userId);
  if (!opts.force) {
    const stored = getStoredDigest(userId, targetDay);
    if (stored) return stored;
  }

  const wanted = prefs.categories.length ? prefs.categories : ['top'];
  const buckets: NewsItem[][] = [];
  for (const category of wanted) {
    try {
      const feed = await getNewsFeed(category as any, false, userId);
      buckets.push(feed.items);
    } catch (e: any) {
      logger.warn(`日报取数失败 ${category}: ${e?.message || e}`);
    }
  }
  const items = buckets.flat();

  // 权重表：用户源用表里的 weight，再用 prefs.sourceWeights 覆盖（可按源名或 host）
  const userWeight = new Map<string, number>();
  try {
    for (const s of getUserFeedSources(userId)) userWeight.set(s.sourceName, clampWeight(s.weight));
  } catch { /* 无用户源 */ }
  const weightOf = (item: NewsItem): number => {
    const override = prefs.sourceWeights?.[item.source] ?? prefs.sourceWeights?.[safeHost(item.url)];
    if (override != null) return clampWeight(override);
    return userWeight.get(item.source) ?? 1;
  };

  const interestTerms = prefs.useLlm ? await deriveInterestTerms(userId) : [];
  const payload = buildDigestFromItems({ items, prefs, day: targetDay, interestTerms, weightOf });

  db.prepare(
    'INSERT INTO news_digest (id, user_id, day, payload_json, item_count, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, day) DO UPDATE SET payload_json = excluded.payload_json, item_count = excluded.item_count, created_at = excluded.created_at',
  ).run(uuid(), userId, targetDay, JSON.stringify(payload), payload.stats.picked, Date.now());
  return payload;
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** 稳定的日报指纹（前端判断「今天是否已生成过」时避免整包比较） */
export function digestFingerprint(payload: NewsDigestPayload): string {
  return createHash('sha1').update(`${payload.day}:${payload.stats.picked}:${payload.generatedAt}`).digest('hex').slice(0, 12);
}
