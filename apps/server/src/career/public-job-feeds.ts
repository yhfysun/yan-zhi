import type {
  CareerFeedJob,
  CareerFeedResult,
  CareerJob,
  CareerProfile,
} from '@yan-zhi/shared';
import { load } from 'cheerio';
import { db } from '../db.js';
import {
  ensureCareerSchema,
  evaluateCareerJob,
  getCareerProfile,
  upsertCareerJob,
} from './service.js';
import { readPublicJobPage } from './url-import.js';

const NCSS_SOURCE_ID = 'ncss';
const NCSS_SOURCE_NAME = '国家大学生就业服务平台';
const NCSS_LIST_URL = 'https://job.ncss.cn/student/jobs/jobslist/ajax/';
const NCSS_DETAIL_BASE = 'https://job.ncss.cn/student/jobs';
const MOHRSS_SOURCE_ID = 'mohrss-public';
const MOHRSS_SOURCE_NAME = '中国公共招聘网';
const MOHRSS_SEARCH_URL = 'http://job.mohrss.gov.cn/cjobs/jobinfolist/listJobinfolist';
const MOHRSS_DETAIL_BASE = 'http://job.mohrss.gov.cn/cjobs/jobinfolist/cb21/showgw';
const FEED_TTL_MS = 30 * 60_000;
const MAX_FEED_BYTES = 2 * 1024 * 1024;

interface NcssRow {
  jobId?: string;
  jobName?: string;
  recName?: string;
  areaCodeName?: string;
  lowMonthPay?: number | null;
  highMonthPay?: number | null;
  degreeName?: string;
  major?: string;
  recTags?: string;
  recProperty?: string;
  publishDate?: number;
  updateDate?: number;
}

interface MohrssRow {
  aab004?: string;
  aab302?: string;
  area_?: string;
  aca111_?: string;
  aca112?: string;
  acb200?: number | string;
  acb22a?: string;
  acb241?: number | string;
  acb242?: number | string;
  ace760?: string;
  org_?: string;
  s_aae397?: string;
  s_aae398?: string;
}

interface CachedFeedRow {
  job_json: string;
  fetched_at: number;
  expires_at: number;
}

function clamp(value: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function queryForProfile(profile: CareerProfile, override?: string): string {
  const explicit = String(override || '').trim();
  if (explicit) return explicit.slice(0, 60);
  return (profile.targetRoles[0] || profile.headline || profile.skills[0] || '工程师').slice(0, 60);
}

function queryKey(query: string): string {
  return query.trim().toLowerCase();
}

function salaryText(low?: number | null, high?: number | null): string {
  const lo = Number(low);
  const hi = Number(high);
  if (Number.isFinite(lo) && Number.isFinite(hi) && lo > 0 && hi > 0) {
    return lo === hi ? `${lo}K` : `${lo}-${hi}K`;
  }
  if (Number.isFinite(lo) && lo > 0) return `${lo}K 起`;
  return '薪资面议';
}

function monthlyYuanToK(low?: number | string | null, high?: number | string | null): string {
  const lo = Number(low);
  const hi = Number(high);
  const toK = (value: number) => Math.round(value / 100) / 10;
  if (Number.isFinite(lo) && Number.isFinite(hi) && lo > 0 && hi > 0) {
    return lo === hi ? `${toK(lo)}K` : `${toK(lo)}-${toK(hi)}K`;
  }
  if (Number.isFinite(lo) && lo > 0) return `${toK(lo)}K 起`;
  return '薪资面议';
}

function dateMs(value?: string): number {
  if (!value) return 0;
  const parsed = Date.parse(`${value}T00:00:00+08:00`);
  return Number.isFinite(parsed) ? parsed : 0;
}

function salaryFloorOf(job: Pick<CareerFeedJob, 'salary'>): number | null {
  const hit = job.salary.match(/(\d+(?:\.\d+)?)\s*(?:-|~|至)?\s*(\d+(?:\.\d+)?)?\s*K/i);
  return hit ? Number(hit[1]) : null;
}

function scoreFeedJob(
  job: Omit<CareerFeedJob, 'matchScore' | 'matchReasons'>,
  profile: CareerProfile,
): { matchScore: number; matchReasons: string[] } {
  let score = 35;
  const reasons: string[] = [];
  const haystack = `${job.title} ${job.company} ${job.industry} ${job.tags.join(' ')}`.toLowerCase();
  const roleHits = profile.targetRoles.filter((role) => {
    const tokens = role.split(/[\s/·-]+/).filter((item) => item.length >= 2);
    return tokens.some((token) => haystack.includes(token.toLowerCase()));
  });
  if (roleHits.length) {
    score += 24;
    reasons.push(`岗位方向接近 ${roleHits[0]}`);
  }
  const skillHits = profile.skills.filter((skill) => (
    skill.length >= 2 && haystack.includes(skill.toLowerCase())
  ));
  if (skillHits.length) {
    score += Math.min(24, skillHits.length * 6);
    reasons.push(`命中 ${skillHits.slice(0, 3).join('、')}`);
  }
  const industryHits = (profile.industries || []).filter((industry) => (
    industry.length >= 2 && haystack.includes(industry.toLowerCase())
  ));
  if (industryHits.length) {
    score += Math.min(10, industryHits.length * 5);
    reasons.push(`行业接近 ${industryHits.slice(0, 2).join('、')}`);
  }
  const locations = profile.locations || [];
  if (!locations.length || locations.some((location) => job.location.includes(location))) {
    score += 10;
    if (locations.length) reasons.push(`地点匹配 ${job.location}`);
  }
  const salary = salaryFloorOf(job as CareerFeedJob);
  if (profile.salaryFloor == null || salary == null || salary >= profile.salaryFloor) {
    score += 8;
    if (salary != null && profile.salaryFloor != null) reasons.push('薪资下限符合偏好');
  } else {
    score -= 16;
    reasons.push(`薪资下限低于 ${profile.salaryFloor}K`);
  }
  const companyHit = (profile.preferredCompanies || []).find((company) => (
    company && job.company.includes(company)
  ));
  if (companyHit) {
    score += 8;
    reasons.push(`关注公司 ${companyHit}`);
  }
  if (/国有|央企|事业单位/.test(job.industry)) {
    score += 4;
    reasons.push('公共/国企岗位');
  }
  const educationRank: Record<string, number> = { 大专: 1, 本科: 2, 硕士: 3, 博士: 4 };
  const mine = educationRank[profile.educationLevel || ''] || 0;
  const required = /博士/.test(job.education)
    ? 4
    : /硕士/.test(job.education)
      ? 3
      : /本科/.test(job.education)
        ? 2
        : /大专/.test(job.education)
          ? 1
          : 0;
  if (mine && required && required > mine) {
    score -= 12;
    reasons.push(`学历要求 ${job.education}`);
  }
  return { matchScore: clamp(score), matchReasons: reasons.slice(0, 4) };
}

export function normalizeNcssRows(rows: NcssRow[], profile: CareerProfile, fetchedAt: number): CareerFeedJob[] {
  return rows
    .map((row): CareerFeedJob | null => {
      const externalId = String(row.jobId || '').trim();
      const title = String(row.jobName || '').replace(/\s+/g, ' ').trim();
      const company = String(row.recName || '').trim();
      if (!externalId || !title || !company) return null;
      const base: Omit<CareerFeedJob, 'matchScore' | 'matchReasons'> = {
        sourceId: NCSS_SOURCE_ID,
        sourceName: NCSS_SOURCE_NAME,
        externalId,
        company,
        title,
        location: String(row.areaCodeName || '全国'),
        salary: salaryText(row.lowMonthPay, row.highMonthPay),
        education: String(row.degreeName || '学历不限'),
        industry: String(row.recProperty || row.major || '公开招聘'),
        tags: String(row.recTags || '').split(/[，,]/).map((item) => item.trim()).filter(Boolean).slice(0, 8),
        publishedAt: Number(row.publishDate || row.updateDate) || fetchedAt,
        detailUrl: `${NCSS_DETAIL_BASE}/${encodeURIComponent(externalId)}/detail.html`,
        fetchedAt,
      };
      return { ...base, ...scoreFeedJob(base, profile) };
    })
    .filter((item): item is CareerFeedJob => Boolean(item))
    .sort((a, b) => b.matchScore - a.matchScore || b.publishedAt - a.publishedAt);
}

export function normalizeMohrssRows(
  rows: MohrssRow[],
  profile: CareerProfile,
  fetchedAt: number,
): CareerFeedJob[] {
  return rows
    .map((row): CareerFeedJob | null => {
      const externalId = String(row.acb200 || '').trim();
      const title = String(row.aca112 || '').replace(/\s+/g, ' ').trim();
      const company = String(row.aab004 || '').trim();
      if (!externalId || !title || !company) return null;
      const externalUrl = String(row.ace760 || '').replaceAll('&amp;', '&').trim();
      const detailUrl = externalUrl || `${MOHRSS_DETAIL_BASE}?id=${encodeURIComponent(externalId)}`;
      const base: Omit<CareerFeedJob, 'matchScore' | 'matchReasons'> = {
        sourceId: MOHRSS_SOURCE_ID,
        sourceName: MOHRSS_SOURCE_NAME,
        externalId,
        company,
        title,
        location: [row.area_, row.aab302].filter(Boolean).join(' '),
        salary: monthlyYuanToK(row.acb241, row.acb242),
        education: '学历待核验',
        industry: String(row.aca111_ || '公共招聘'),
        tags: [row.org_, row.aab302].map(String).filter(Boolean).slice(0, 4),
        description: String(row.acb22a || ''),
        publishedAt: dateMs(row.s_aae397) || fetchedAt,
        detailUrl,
        fetchedAt,
      };
      return { ...base, ...scoreFeedJob(base, profile) };
    })
    .filter((item): item is CareerFeedJob => Boolean(item))
    .sort((a, b) => b.matchScore - a.matchScore || b.publishedAt - a.publishedAt);
}

async function fetchNcssRows(query: string): Promise<NcssRow[]> {
  const url = new URL(NCSS_LIST_URL);
  url.searchParams.set('jobName', query);
  url.searchParams.set('offset', '1');
  url.searchParams.set('limit', '50');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        Referer: 'https://job.ncss.cn/student/jobs/index.html',
        'User-Agent': 'YanZhi-Career/1.0',
      },
    });
    if (!response.ok) throw new Error(`NCSS 返回 HTTP ${response.status}`);
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_FEED_BYTES) throw new Error('NCSS 返回内容过大');
    const payload = JSON.parse(text) as { data?: { list?: NcssRow[] } };
    const list = payload?.data?.list;
    if (!Array.isArray(list)) throw new Error('NCSS 返回结构异常');
    return list.slice(0, 50);
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw new Error('NCSS 岗位请求超时');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchMohrssRows(query: string): Promise<MohrssRow[]> {
  const url = new URL(MOHRSS_SEARCH_URL);
  url.searchParams.set('textfield', query);
  url.searchParams.set('pageNo', '1');
  url.searchParams.set('orderType', 'score');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'text/html',
        'User-Agent': 'YanZhi-Career/1.0',
      },
    });
    if (!response.ok) throw new Error(`中国公共招聘网返回 HTTP ${response.status}`);
    const html = await response.text();
    if (Buffer.byteLength(html, 'utf8') > MAX_FEED_BYTES) throw new Error('中国公共招聘网返回内容过大');
    const $ = load(html);
    const raw = $('#findjoblist').attr('value') || '[]';
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) throw new Error('中国公共招聘网返回结构异常');
    return parsed.slice(0, 50) as MohrssRow[];
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw new Error('中国公共招聘网岗位请求超时');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function readCachedFeed(userId: string, sourceId: string, key: string): CachedFeedRow[] {
  return db.prepare(`
    SELECT job_json, fetched_at, expires_at
    FROM career_job_feed
    WHERE user_id = ? AND source_id = ? AND query_key = ?
    ORDER BY job_json
  `).all(userId, sourceId, key) as CachedFeedRow[];
}

function saveFeed(
  userId: string,
  sourceId: string,
  key: string,
  jobs: CareerFeedJob[],
  fetchedAt: number,
  expiresAt: number,
): void {
  const transaction = db.transaction(() => {
    db.prepare(
      'DELETE FROM career_job_feed WHERE user_id = ? AND source_id = ? AND query_key = ?',
    ).run(userId, sourceId, key);
    const insert = db.prepare(`
      INSERT INTO career_job_feed (
        user_id, source_id, query_key, external_id, job_json, fetched_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const job of jobs) {
      insert.run(
        userId,
        sourceId,
        key,
        job.externalId,
        JSON.stringify(job),
        fetchedAt,
        expiresAt,
      );
    }
  });
  transaction();
}

function cachedResult(
  sourceId: string,
  sourceName: string,
  query: string,
  rows: CachedFeedRow[],
  profile: CareerProfile,
  cached: boolean,
): CareerFeedResult {
  const jobs = rows
    .map((row) => {
      try {
        return JSON.parse(row.job_json) as CareerFeedJob;
      } catch {
        return null;
      }
    })
    .filter((item): item is CareerFeedJob => Boolean(item))
    .map((job) => ({ ...job, ...scoreFeedJob(job, profile) }))
    .sort((a, b) => b.matchScore - a.matchScore || b.publishedAt - a.publishedAt);
  return {
    sourceId,
    sourceName,
    query,
    jobs,
    cached,
    fetchedAt: rows[0]?.fetched_at || 0,
    expiresAt: rows[0]?.expires_at || 0,
    total: jobs.length,
  };
}

export async function getPublicCareerFeed(
  userId: string,
  options: { query?: string; refresh?: boolean } = {},
): Promise<CareerFeedResult> {
  ensureCareerSchema();
  const profile = getCareerProfile(userId);
  const query = queryForProfile(profile, options.query);
  const key = queryKey(query);
  const now = Date.now();
  const rows = readCachedFeed(userId, NCSS_SOURCE_ID, key);
  const fresh = rows.length > 0 && rows.every((row) => row.expires_at > now);
  const recentlyFetched = rows.length > 0 && now - rows[0].fetched_at < 60_000;
  if (fresh && (!options.refresh || recentlyFetched)) {
    return cachedResult(NCSS_SOURCE_ID, NCSS_SOURCE_NAME, query, rows, profile, true);
  }
  try {
    const candidates = [...new Set([
      query,
      ...(profile.skills || []).slice(0, 6),
      ...(profile.targetRoles || []).map((role) => role
        .replace(/高级|资深|中级|初级|工程师|开发|专家|负责人/g, '')
        .trim()),
      '工程师',
    ].map((item) => item.trim()).filter((item) => item.length >= 2))].slice(0, 8);
    let raw: NcssRow[] = [];
    let actualQuery = query;
    for (const candidate of candidates) {
      raw = await fetchNcssRows(candidate);
      actualQuery = candidate;
      if (raw.length) break;
    }
    const fetchedAt = Date.now();
    const jobs = normalizeNcssRows(raw, profile, fetchedAt);
    const expiresAt = fetchedAt + FEED_TTL_MS;
    saveFeed(userId, NCSS_SOURCE_ID, key, jobs, fetchedAt, expiresAt);
    return {
      sourceId: NCSS_SOURCE_ID,
      sourceName: NCSS_SOURCE_NAME,
      query: actualQuery,
      jobs,
      cached: false,
      fetchedAt,
      expiresAt,
      total: jobs.length,
    };
  } catch (error) {
    if (rows.length) return cachedResult(NCSS_SOURCE_ID, NCSS_SOURCE_NAME, query, rows, profile, true);
    throw error;
  }
}

export async function getMohrssCareerFeed(
  userId: string,
  options: { query?: string; refresh?: boolean } = {},
): Promise<CareerFeedResult> {
  ensureCareerSchema();
  const profile = getCareerProfile(userId);
  const query = queryForProfile(profile, options.query);
  const key = queryKey(query);
  const now = Date.now();
  const rows = readCachedFeed(userId, MOHRSS_SOURCE_ID, key);
  const fresh = rows.length > 0 && rows.every((row) => row.expires_at > now);
  const recentlyFetched = rows.length > 0 && now - rows[0].fetched_at < 60_000;
  if (fresh && (!options.refresh || recentlyFetched)) {
    return cachedResult(MOHRSS_SOURCE_ID, MOHRSS_SOURCE_NAME, query, rows, profile, true);
  }
  try {
    const candidates = [...new Set([
      query,
      ...(profile.skills || []).slice(0, 6),
      ...(profile.targetRoles || []).map((role) => role
        .replace(/高级|资深|中级|初级|工程师|开发|专家|负责人/g, '')
        .trim()),
      '工程师',
    ].map((item) => item.trim()).filter((item) => item.length >= 2))].slice(0, 8);
    let raw: MohrssRow[] = [];
    let actualQuery = query;
    for (const candidate of candidates) {
      raw = await fetchMohrssRows(candidate);
      actualQuery = candidate;
      if (raw.length) break;
    }
    const fetchedAt = Date.now();
    const jobs = normalizeMohrssRows(raw, profile, fetchedAt);
    const expiresAt = fetchedAt + FEED_TTL_MS;
    saveFeed(userId, MOHRSS_SOURCE_ID, key, jobs, fetchedAt, expiresAt);
    return {
      sourceId: MOHRSS_SOURCE_ID,
      sourceName: MOHRSS_SOURCE_NAME,
      query: actualQuery,
      jobs,
      cached: false,
      fetchedAt,
      expiresAt,
      total: jobs.length,
    };
  } catch (error) {
    if (rows.length) return cachedResult(MOHRSS_SOURCE_ID, MOHRSS_SOURCE_NAME, query, rows, profile, true);
    throw error;
  }
}

export async function importPublicFeedJobs(
  userId: string,
  sourceId: string,
  externalIds: string[],
): Promise<{ jobs: CareerJob[]; errors: Array<{ id: string; error: string }> }> {
  ensureCareerSchema();
  const ids = [...new Set(externalIds.map(String).filter(Boolean))].slice(0, 20);
  if (!ids.length) return { jobs: [], errors: [] };
  const rows = db.prepare(`
    SELECT job_json
    FROM career_job_feed
    WHERE user_id = ? AND source_id = ? AND external_id IN (${ids.map(() => '?').join(',')})
    GROUP BY external_id
  `).all(userId, sourceId, ...ids) as Array<{ job_json: string }>;
  const feedById = new Map<string, CareerFeedJob>();
  for (const row of rows) {
    try {
      const job = JSON.parse(row.job_json) as CareerFeedJob;
      feedById.set(job.externalId, job);
    } catch {
      // Ignore a damaged cache row; the remaining jobs can still import.
    }
  }
  const jobs: CareerJob[] = [];
  const errors: Array<{ id: string; error: string }> = [];
  for (const id of ids) {
    const feed = feedById.get(id);
    if (!feed) {
      errors.push({ id, error: '岗位缓存已失效，请刷新岗位库后重试' });
      continue;
    }
    try {
      const detail = sourceId === NCSS_SOURCE_ID
        ? await readPublicJobPage(feed.detailUrl, {
          trustedPublicHosts: ['job.ncss.cn'],
        })
        : null;
      const now = new Date();
      const created = upsertCareerJob(userId, {
        id: `${sourceId}-${feed.externalId}`,
        company: feed.company,
        title: feed.title,
        location: feed.location,
        workMode: '待核验',
        salary: feed.salary,
        level: feed.education,
        source: `${feed.sourceName} · 公开职位`,
        sourceUrl: feed.detailUrl,
        availability: 'open',
        lastCheckedAt: now.getTime(),
        verifiedAt: now.toISOString().slice(0, 10),
        capturedAt: now.toISOString(),
        jdText: detail?.jdText || feed.description || `${feed.title}\n${feed.tags.join('、')}`,
        score: 0,
        confidence: 'low',
        recommendation: 'observe',
        summary: '已从公开岗位库导入，等待按职业档案和履历证据评估。',
        status: 'review',
        needsEvidence: true,
        applied: false,
        dimensions: [],
        gates: [],
        requirements: [],
        risks: [],
        evidence: [],
        evaluationVersion: 'pending',
      });
      jobs.push(evaluateCareerJob(userId, created.id));
    } catch (error) {
      errors.push({ id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { jobs, errors };
}
