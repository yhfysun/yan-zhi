import { createHash } from 'node:crypto';
import type {
  CareerAutoSyncResult,
  CareerDiscoveryCategory,
  CareerDiscoveryCategoryCount,
  CareerDiscoveryResult,
  CareerDiscoverySort,
  CareerDiscoverySourceStatus,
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
  listAllCareerJobs,
  upsertCareerJob,
} from './service.js';
import { readPublicJobPage } from './url-import.js';

type FeedSourceId = 'ncss' | 'mohrss-public' | 'remotive' | 'jobicy' | 'himalayas';
type NonAllDiscoveryCategory = Exclude<CareerDiscoveryCategory, 'all'>;

const NCSS_SOURCE_ID = 'ncss' as const;
const NCSS_SOURCE_NAME = '国家大学生就业服务平台';
const NCSS_LIST_URL = 'https://job.ncss.cn/student/jobs/jobslist/ajax/';
const NCSS_DETAIL_BASE = 'https://job.ncss.cn/student/jobs';
const MOHRSS_SOURCE_ID = 'mohrss-public' as const;
const MOHRSS_SOURCE_NAME = '中国公共招聘网';
const MOHRSS_SEARCH_URL = 'http://job.mohrss.gov.cn/cjobs/jobinfolist/listJobinfolist';
const MOHRSS_DETAIL_BASE = 'http://job.mohrss.gov.cn/cjobs/jobinfolist/cb21/showgw';
const REMOTIVE_SOURCE_ID = 'remotive' as const;
const REMOTIVE_SOURCE_NAME = 'Remotive';
const REMOTIVE_API_URL = 'https://remotive.com/api/remote-jobs?limit=50';
const JOBICY_SOURCE_ID = 'jobicy' as const;
const JOBICY_SOURCE_NAME = 'Jobicy';
const JOBICY_API_URL = 'https://jobicy.com/api/jobs?count=50';
const HIMALAYAS_SOURCE_ID = 'himalayas' as const;
const HIMALAYAS_SOURCE_NAME = 'Himalayas';
const HIMALAYAS_API_URL = 'https://himalayas.app/jobs/api?limit=50';
const FEED_TTL_MS = 30 * 60_000;
const MAX_FEED_BYTES = 2 * 1024 * 1024;
const REMOTE_SOURCES: FeedSourceId[] = [REMOTIVE_SOURCE_ID, JOBICY_SOURCE_ID, HIMALAYAS_SOURCE_ID];
const DOMESTIC_SOURCES: FeedSourceId[] = [NCSS_SOURCE_ID, MOHRSS_SOURCE_ID];
const FEED_SOURCE_IDS: FeedSourceId[] = [...DOMESTIC_SOURCES, ...REMOTE_SOURCES];
const DAY_MS = 24 * 60 * 60_000;

export interface CareerFeedSourceMeta {
  id: FeedSourceId;
  name: string;
  access: 'public' | 'login' | 'portal';
  kind: 'domestic' | 'remote' | 'portal';
}

export const CAREER_FEED_SOURCE_META: Record<FeedSourceId, CareerFeedSourceMeta> = {
  [NCSS_SOURCE_ID]: {
    id: NCSS_SOURCE_ID,
    name: NCSS_SOURCE_NAME,
    access: 'public',
    kind: 'domestic',
  },
  [MOHRSS_SOURCE_ID]: {
    id: MOHRSS_SOURCE_ID,
    name: MOHRSS_SOURCE_NAME,
    access: 'public',
    kind: 'domestic',
  },
  [REMOTIVE_SOURCE_ID]: {
    id: REMOTIVE_SOURCE_ID,
    name: REMOTIVE_SOURCE_NAME,
    access: 'public',
    kind: 'remote',
  },
  [JOBICY_SOURCE_ID]: {
    id: JOBICY_SOURCE_ID,
    name: JOBICY_SOURCE_NAME,
    access: 'public',
    kind: 'remote',
  },
  [HIMALAYAS_SOURCE_ID]: {
    id: HIMALAYAS_SOURCE_ID,
    name: HIMALAYAS_SOURCE_NAME,
    access: 'public',
    kind: 'remote',
  },
};

export interface CareerDiscoveryCategoryDefinition {
  key: CareerDiscoveryCategory;
  label: string;
  queries: string[];
  keywords: string[];
}

/**
 * 岗位发现流使用与资讯频道相似的分类模型。
 * 这里的关键词只用于分类和本地过滤，不替代岗位 JD 的硬门槛判断。
 */
export const CAREER_DISCOVERY_CATEGORIES: CareerDiscoveryCategoryDefinition[] = [
  { key: 'all', label: '推荐', queries: [], keywords: [] },
  {
    key: 'tech',
    label: '互联网/技术',
    queries: ['工程师', '开发'],
    keywords: [
      '工程师', '开发', '算法', '软件', '前端', '后端', '全栈', 'java', 'python', 'ai',
      '人工智能', '数据', '测试', '运维', '架构', '产品经理', '网络安全', '程序员', '技术',
      'software', 'developer', 'engineer', 'data', 'devops', 'machine learning', 'ai/ml',
    ],
  },
  {
    key: 'sales',
    label: '销售/市场',
    queries: ['销售', '市场'],
    keywords: [
      '销售', '市场', '商务', '渠道', '客户经理', '品牌', '营销', '公关', 'bd',
      'sales', 'marketing', 'business development', 'account executive', 'growth',
    ],
  },
  {
    key: 'finance',
    label: '金融/财务',
    queries: ['财务', '会计'],
    keywords: [
      '财务', '会计', '审计', '金融', '税务', '出纳', '投资', '证券', '银行', '风控',
      'finance', 'accounting', 'audit', 'banking', 'fintech', 'tax', 'investment',
    ],
  },
  {
    key: 'design',
    label: '设计/创意',
    queries: ['设计'],
    keywords: [
      '设计', '视觉', 'ui', 'ux', '平面', '插画', '视频', '剪辑', '摄影', '美术', '创意',
      'design', 'creative', 'illustrator', 'video editor', 'graphic',
    ],
  },
  {
    key: 'operations',
    label: '运营/客服',
    queries: ['运营', '客服'],
    keywords: [
      '运营', '客服', '电商', '新媒体', '内容', '社群', '用户', '售后', '仓库客服',
      'operation', 'operations', 'customer support', 'customer service', 'community',
    ],
  },
  {
    key: 'education',
    label: '教育/医疗',
    queries: ['教师', '医生'],
    keywords: [
      '教师', '老师', '教育', '培训', '讲师', '医生', '护士', '医疗', '药学', '临床',
      'education', 'teacher', 'medical', 'healthcare', 'clinical', 'nurse', 'pharmacist',
    ],
  },
  {
    key: 'engineering',
    label: '制造/工程',
    queries: ['机械', '制造'],
    keywords: [
      '机械', '制造', '电气', '自动化', '工艺', '质量', '生产', '设备', '施工', '土建',
      '化工', '汽车', '钳工', '电工', 'manufacturing', 'mechanical', 'electrical',
      'maintenance', 'technician', 'construction',
    ],
  },
  {
    key: 'office',
    label: '行政/人力',
    queries: ['行政', '人事'],
    keywords: [
      '行政', '人事', '人力', '法务', '文员', '秘书', '前台', '助理', '办公室',
      'admin', 'administrative', 'human resources', 'recruiter', 'legal', 'assistant',
    ],
  },
  {
    key: 'remote',
    label: '远程/出海',
    queries: [],
    keywords: ['远程', 'remote', 'worldwide', 'anywhere'],
  },
];

const CATEGORY_BY_KEY = new Map(CAREER_DISCOVERY_CATEGORIES.map((item) => [item.key, item]));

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
  sortPriority?: number;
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

interface RemotiveRow {
  id?: number | string;
  url?: string;
  title?: string;
  company_name?: string;
  category?: string;
  tags?: string[];
  job_type?: string;
  publication_date?: string;
  candidate_required_location?: string;
  salary?: string;
  description?: string;
}

interface JobicyRow {
  id?: number | string;
  url?: string;
  jobTitle?: string;
  companyName?: string;
  jobIndustry?: string[];
  jobType?: string[];
  jobGeo?: string;
  jobLevel?: string;
  pubDate?: string;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  salaryPeriod?: string;
  jobExcerpt?: string;
  jobDescription?: string;
}

interface HimalayasRow {
  title?: string;
  companyName?: string;
  employmentType?: string;
  minSalary?: number;
  maxSalary?: number;
  salaryPeriod?: string;
  seniority?: string[];
  currency?: string;
  locationRestrictions?: string[];
  categories?: string[];
  parentCategories?: string[];
  pubDate?: number | string;
  applicationLink?: string;
  guid?: string;
  description?: string;
  excerpt?: string;
}

interface CachedFeedRow {
  job_json: string;
  fetched_at: number;
  expires_at: number;
}

function clamp(value: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function uniqueStrings(values: Array<string | undefined | null>): string[] {
  return [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))];
}

function compactExternalId(value: string): string {
  const raw = String(value || '').trim();
  if (/^[a-zA-Z0-9._-]{1,64}$/.test(raw)) return raw;
  return `h-${createHash('sha1').update(raw).digest('hex').slice(0, 24)}`;
}

function keywordMatches(haystack: string, keyword: string): boolean {
  const needle = String(keyword || '').trim().toLowerCase();
  if (!needle) return false;
  if (/^[a-z0-9+#./-]+$/i.test(needle)) {
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(haystack);
  }
  return haystack.includes(needle);
}

const ROLE_TOKEN_SYNONYMS: Array<[string, string[]]> = [
  ['后端', ['backend', 'server']],
  ['前端', ['frontend']],
  ['全栈', ['fullstack', 'full-stack']],
  ['平台', ['platform']],
  ['算法', ['algorithm', 'ml']],
  ['机器学习', ['machine learning', 'ml']],
  ['数据', ['data']],
  ['产品', ['product']],
  ['运营', ['operations', 'operation']],
  ['销售', ['sales']],
  ['市场', ['marketing']],
  ['客户', ['customer']],
  ['设计', ['design']],
  ['测试', ['qa', 'test']],
  ['运维', ['devops', 'sre']],
  ['财务', ['finance', 'accounting']],
  ['招聘', ['talent', 'recruit']],
  ['人事', ['human resources', 'hr']],
  ['项目', ['project']],
  ['安全', ['security']],
];

function roleMatchTokens(role: string): string[] {
  const normalized = String(role || '')
    .toLowerCase()
    .replace(/高级|资深|初级|中级|负责人|工程师|开发|专员|助理|经理|分析师|设计师|主管|总监|顾问/g, ' ');
  const tokens = normalized
    .split(/[\s/·|,，-]+/)
    .map((item) => item.trim())
    .filter((item) => item.length >= 2)
    .filter((item) => item !== 'ai')
    .filter((item) => !/^(?:engineer|senior|junior|lead|manager|specialist|assistant|director|associate)$/i.test(item));
  for (const [term, aliases] of ROLE_TOKEN_SYNONYMS) {
    if (String(role || '').includes(term)) tokens.push(...aliases);
  }
  return uniqueStrings(tokens);
}

function queryForProfile(profile: CareerProfile, override?: string, allowEmpty = false): string {
  const explicit = String(override ?? '').trim();
  if (explicit) return explicit.slice(0, 60);
  if (allowEmpty) return '';
  return (
    profile.targetRoles[0]
    || profile.experiences?.find((item) => item.role.trim())?.role
    || profile.headline
    || profile.skills[0]
    || '工程师'
  ).slice(0, 60);
}

function queryKey(query: string): string {
  return query.trim().toLowerCase() || '__all__';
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

function formatMoney(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value >= 10000) return `${Math.round(value / 1000)}k`;
  return String(Math.round(value));
}

function formatRemoteSalary(
  low?: number | string | null,
  high?: number | string | null,
  currency?: string,
  period?: string,
): string {
  const lo = Number(low);
  const hi = Number(high);
  const unit = String(currency || 'USD').toUpperCase();
  const suffix = period ? `/${period}` : '';
  if (Number.isFinite(lo) && Number.isFinite(hi) && lo > 0 && hi > 0) {
    return lo === hi
      ? `${unit} ${formatMoney(lo)}${suffix}`
      : `${unit} ${formatMoney(lo)}-${formatMoney(hi)}${suffix}`;
  }
  if (Number.isFinite(lo) && lo > 0) return `${unit} ${formatMoney(lo)} 起${suffix}`;
  return '薪资面议';
}

function dateMs(value?: string): number {
  if (!value) return 0;
  const parsed = Date.parse(`${value}T00:00:00+08:00`);
  return Number.isFinite(parsed) ? parsed : 0;
}

function dateTimeMs(value?: string | number): number {
  if (value === undefined || value === null || value === '') return 0;
  if (typeof value === 'number' || /^\d+$/.test(String(value))) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric <= 0) return 0;
    return numeric > 1_000_000_000_000 ? numeric : numeric > 1_000_000_000 ? numeric * 1000 : 0;
  }
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function htmlToPlainText(html: unknown, maxLength = 12000): string {
  const raw = String(html || '');
  if (!raw.trim()) return '';
  try {
    return load(raw).text().replace(/\s+/g, ' ').trim().slice(0, maxLength);
  } catch {
    return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength);
  }
}

function salaryFloorOf(job: Pick<CareerFeedJob, 'salary'>): number | null {
  const text = String(job.salary || '');
  const kHit = text.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*(?:-|~|至)?\s*(\d+(?:\.\d+)?)?\s*K/i);
  if (kHit) return Number(kHit[1]);
  const dollarHit = text.replace(/,/g, '').match(/\$\s*(\d+(?:\.\d+)?)\s*k/i);
  if (dollarHit) return Number(dollarHit[1]);
  const unitHit = text.replace(/,/g, '').match(/(?:USD|CNY|RMB)\s*(\d+(?:\.\d+)?)\s*k/i);
  return unitHit ? Number(unitHit[1]) : null;
}

export function isCareerProfileConfigured(profile: CareerProfile | null | undefined): boolean {
  if (!profile) return false;
  return Boolean(
    profile.targetRoles?.some((role) => role.trim())
    || profile.experiences?.some((item) => String(item?.company || '').trim() && String(item?.role || '').trim())
    || profile.skills?.some((skill) => skill.trim())
    || String(profile.headline || '').trim()
    || String(profile.masterResumeText || '').trim(),
  );
}

function scoreFeedJob(
  job: Omit<CareerFeedJob, 'matchScore' | 'matchReasons'>,
  profile: CareerProfile,
): { matchScore: number; matchReasons: string[] } {
  let score = 35;
  const reasons: string[] = [];
  const jobText = `${job.title} ${job.company} ${job.industry} ${job.workMode || ''} ${job.tags.join(' ')} ${String(job.description || '').slice(0, 800)}`.toLowerCase();
  const roleText = `${job.title} ${job.tags.join(' ')}`.toLowerCase();
  const rolePool = [
    ...(profile.targetRoles || []),
    ...(profile.experiences || []).map((item) => item.role),
  ].map((item) => item.trim()).filter(Boolean);
  const roleHits = [...new Set(rolePool)].filter((role) => {
    const tokens = roleMatchTokens(role);
    return tokens.some((token) => keywordMatches(roleText, token));
  });
  if (roleHits.length) {
    score += 24;
    reasons.push(`岗位方向接近 ${roleHits[0]}`);
  }
  const skillHits = (profile.skills || []).filter((skill) => (
    skill.length >= 2 && keywordMatches(jobText, skill)
  ));
  if (skillHits.length) {
    score += Math.min(24, skillHits.length * 6);
    reasons.push(`命中 ${skillHits.slice(0, 3).join('、')}`);
  }
  const industryHits = (profile.industries || []).filter((industry) => (
    industry.length >= 2 && keywordMatches(jobText, industry)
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
  const workModes = profile.workModes || [];
  if (workModes.length && workModes.some((mode) => keywordMatches(`${job.workMode || ''} ${job.location}`, mode))) {
    score += 6;
    reasons.push(`工作方式符合 ${job.workMode || '偏好'}`);
  }
  const excluded = (profile.exclusions || []).find((item) => (
    item.length >= 2 && keywordMatches(jobText, item)
  ));
  if (excluded) {
    score -= 28;
    reasons.push(`命中排除条件 ${excluded}`);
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

export function classifyCareerFeedJob(
  job: Pick<CareerFeedJob, 'title' | 'industry' | 'tags' | 'description'>,
): NonAllDiscoveryCategory | undefined {
  const title = String(job.title || '').toLowerCase();
  const context = `${job.industry || ''} ${(job.tags || []).join(' ')}`.toLowerCase();
  const description = String(job.description || '').slice(0, 800).toLowerCase();
  let best: { key: NonAllDiscoveryCategory; score: number } | null = null;
  for (const definition of CAREER_DISCOVERY_CATEGORIES) {
    if (definition.key === 'all') continue;
    let score = 0;
    for (const keyword of definition.keywords) {
      const weight = keyword.length >= 3 ? 2 : 1;
      if (keywordMatches(title, keyword)) score += weight * 4;
      if (keywordMatches(context, keyword)) score += weight * 2;
      if (keywordMatches(description, keyword)) score += weight;
    }
    if (!best || score > best.score) {
      best = { key: definition.key as NonAllDiscoveryCategory, score };
    }
  }
  return best && best.score > 0 ? best.key : undefined;
}

export function computeCareerJobHeat(
  job: Omit<CareerFeedJob, 'heatScore' | 'isNew'>,
  now = Date.now(),
): number {
  const publishedAt = Number(job.publishedAt) || now;
  const ageDays = Math.max(0, now - publishedAt) / DAY_MS;
  let score = ageDays <= 1
    ? 46
    : ageDays <= 3
      ? 40
      : ageDays <= 7
        ? 33
        : ageDays <= 14
          ? 24
          : ageDays <= 30
            ? 14
            : 6;
  const salary = salaryFloorOf(job as CareerFeedJob);
  if (salary != null) score += salary >= 20 ? 16 : salary >= 10 ? 10 : 4;
  else if (/面议/.test(job.salary)) score += 2;
  if (job.sourceId === NCSS_SOURCE_ID || job.sourceId === MOHRSS_SOURCE_ID) score += 4;
  if (/五险一金|六险一金|双休|央企|国企|事业编|remote|远程/i.test(
    `${job.title} ${job.industry} ${job.tags.join(' ')}`,
  )) {
    score += 4;
  }
  return clamp(score);
}

function enrichFeedJob<T extends Omit<CareerFeedJob, 'category' | 'heatScore' | 'isNew'>>(
  job: T,
  now = Date.now(),
): T & Pick<CareerFeedJob, 'category' | 'heatScore' | 'isNew'> {
  const publishedAt = Number(job.publishedAt) || now;
  const category = classifyCareerFeedJob(job);
  const withDate = { ...job, publishedAt };
  return {
    ...withDate,
    category,
    heatScore: computeCareerJobHeat(withDate, now),
    isNew: publishedAt > 0 && now - publishedAt <= 7 * DAY_MS,
  };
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
        workMode: /远程/.test(title) ? '远程' : '待核验',
        salary: salaryText(row.lowMonthPay, row.highMonthPay),
        education: String(row.degreeName || '学历不限'),
        industry: String(row.recProperty || row.major || '公开招聘'),
        tags: String(row.recTags || '').split(/[，,]/).map((item) => item.trim()).filter(Boolean).slice(0, 8),
        publishedAt: Number(row.publishDate || row.updateDate) || fetchedAt,
        detailUrl: `${NCSS_DETAIL_BASE}/${encodeURIComponent(externalId)}/detail.html`,
        fetchedAt,
      };
      return enrichFeedJob({ ...base, ...scoreFeedJob(base, profile) }, fetchedAt);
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
      const description = htmlToPlainText(row.acb22a, 12000);
      const base: Omit<CareerFeedJob, 'matchScore' | 'matchReasons'> = {
        sourceId: MOHRSS_SOURCE_ID,
        sourceName: MOHRSS_SOURCE_NAME,
        externalId,
        company,
        title,
        location: [...new Set([row.area_, row.aab302].filter(Boolean))].join(' ') || '全国',
        workMode: /远程/.test(`${title} ${description}`) ? '远程' : '待核验',
        salary: monthlyYuanToK(row.acb241, row.acb242),
        education: '学历待核验',
        industry: String(row.aca111_ || '公共招聘'),
        tags: [row.org_, row.aab302].map(String).filter(Boolean).slice(0, 4),
        description,
        publishedAt: dateMs(row.s_aae397) || fetchedAt,
        detailUrl,
        fetchedAt,
      };
      return enrichFeedJob({ ...base, ...scoreFeedJob(base, profile) }, fetchedAt);
    })
    .filter((item): item is CareerFeedJob => Boolean(item))
    .sort((a, b) => b.matchScore - a.matchScore || b.publishedAt - a.publishedAt);
}

export function normalizeRemotiveRows(
  rows: RemotiveRow[],
  profile: CareerProfile,
  fetchedAt: number,
): CareerFeedJob[] {
  return rows
    .map((row): CareerFeedJob | null => {
      const externalId = String(row.id || '').trim();
      const title = String(row.title || '').replace(/\s+/g, ' ').trim();
      const company = String(row.company_name || '').trim();
      if (!externalId || !title || !company) return null;
      const description = htmlToPlainText(row.description, 12000);
      const base: Omit<CareerFeedJob, 'matchScore' | 'matchReasons'> = {
        sourceId: REMOTIVE_SOURCE_ID,
        sourceName: REMOTIVE_SOURCE_NAME,
        externalId,
        company,
        title,
        location: `远程 · ${String(row.candidate_required_location || '全球').trim()}`,
        workMode: '远程',
        salary: String(row.salary || '').trim() || '薪资面议',
        education: '不限',
        industry: String(row.category || '远程岗位'),
        tags: (Array.isArray(row.tags) ? row.tags : []).map(String).slice(0, 8),
        description,
        publishedAt: dateTimeMs(row.publication_date) || fetchedAt,
        detailUrl: String(row.url || '').trim(),
        fetchedAt,
      };
      return enrichFeedJob({ ...base, ...scoreFeedJob(base, profile) }, fetchedAt);
    })
    .filter((item): item is CareerFeedJob => Boolean(item && item.detailUrl))
    .sort((a, b) => b.matchScore - a.matchScore || b.publishedAt - a.publishedAt);
}

export function normalizeJobicyRows(
  rows: JobicyRow[],
  profile: CareerProfile,
  fetchedAt: number,
): CareerFeedJob[] {
  return rows
    .map((row): CareerFeedJob | null => {
      const externalId = String(row.id || '').trim();
      const title = String(row.jobTitle || '').replace(/\s+/g, ' ').trim();
      const company = String(row.companyName || '').trim();
      if (!externalId || !title || !company) return null;
      const description = htmlToPlainText(row.jobDescription || row.jobExcerpt, 12000);
      const base: Omit<CareerFeedJob, 'matchScore' | 'matchReasons'> = {
        sourceId: JOBICY_SOURCE_ID,
        sourceName: JOBICY_SOURCE_NAME,
        externalId,
        company,
        title,
        location: `远程 · ${String(row.jobGeo || '全球').trim()}`,
        workMode: '远程',
        salary: formatRemoteSalary(row.salaryMin, row.salaryMax, row.salaryCurrency, row.salaryPeriod),
        education: '不限',
        industry: (row.jobIndustry || []).join(' / ') || '远程岗位',
        tags: uniqueStrings([...(row.jobType || []), ...(row.jobIndustry || []), row.jobLevel]).slice(0, 8),
        description,
        publishedAt: dateTimeMs(row.pubDate) || fetchedAt,
        detailUrl: String(row.url || '').trim(),
        fetchedAt,
      };
      return enrichFeedJob({ ...base, ...scoreFeedJob(base, profile) }, fetchedAt);
    })
    .filter((item): item is CareerFeedJob => Boolean(item && item.detailUrl))
    .sort((a, b) => b.matchScore - a.matchScore || b.publishedAt - a.publishedAt);
}

export function normalizeHimalayasRows(
  rows: HimalayasRow[],
  profile: CareerProfile,
  fetchedAt: number,
): CareerFeedJob[] {
  return rows
    .map((row): CareerFeedJob | null => {
      const detailUrl = String(row.applicationLink || row.guid || '').trim();
      const externalId = compactExternalId(String(row.guid || detailUrl || row.title || ''));
      const title = String(row.title || '').replace(/\s+/g, ' ').trim();
      const company = String(row.companyName || '').trim();
      if (!externalId || !title || !company) return null;
      const description = htmlToPlainText(row.description || row.excerpt, 12000);
      const location = (row.locationRestrictions || []).filter(Boolean).join(', ') || '全球';
      const base: Omit<CareerFeedJob, 'matchScore' | 'matchReasons'> = {
        sourceId: HIMALAYAS_SOURCE_ID,
        sourceName: HIMALAYAS_SOURCE_NAME,
        externalId,
        company,
        title,
        location: `远程 · ${location}`,
        workMode: '远程',
        salary: formatRemoteSalary(row.minSalary, row.maxSalary, row.currency, row.salaryPeriod),
        education: '不限',
        industry: uniqueStrings([...(row.parentCategories || []), ...(row.categories || [])]).slice(0, 2).join(' / ') || '远程岗位',
        tags: uniqueStrings([...(row.categories || []), ...(row.seniority || []), row.employmentType]).slice(0, 8),
        description,
        publishedAt: dateTimeMs(row.pubDate) || fetchedAt,
        detailUrl,
        fetchedAt,
      };
      return enrichFeedJob({ ...base, ...scoreFeedJob(base, profile) }, fetchedAt);
    })
    .filter((item): item is CareerFeedJob => Boolean(item && item.detailUrl))
    .sort((a, b) => b.matchScore - a.matchScore || b.publishedAt - a.publishedAt);
}

async function fetchNcssRows(query: string): Promise<NcssRow[]> {
  const url = new URL(NCSS_LIST_URL);
  if (query) url.searchParams.set('jobName', query);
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
  if (query) url.searchParams.set('textfield', query);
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

async function fetchJsonRows<T>(
  url: string,
  label: string,
  pick: (payload: unknown) => unknown,
): Promise<T[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'YanZhi-Career/1.0',
      },
    });
    if (!response.ok) throw new Error(`${label} 返回 HTTP ${response.status}`);
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_FEED_BYTES) throw new Error(`${label} 返回内容过大`);
    const payload = JSON.parse(text) as unknown;
    const list = pick(payload);
    if (!Array.isArray(list)) throw new Error(`${label} 返回结构异常`);
    return list.slice(0, 50) as T[];
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw new Error(`${label} 请求超时`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRemotiveRows(): Promise<RemotiveRow[]> {
  return fetchJsonRows<RemotiveRow>(
    REMOTIVE_API_URL,
    'Remotive',
    (payload) => (payload as { jobs?: unknown })?.jobs,
  );
}

async function fetchJobicyRows(): Promise<JobicyRow[]> {
  return fetchJsonRows<JobicyRow>(
    JOBICY_API_URL,
    'Jobicy',
    (payload) => (payload as { jobs?: unknown })?.jobs,
  );
}

async function fetchHimalayasRows(): Promise<HimalayasRow[]> {
  return fetchJsonRows<HimalayasRow>(
    HIMALAYAS_API_URL,
    'Himalayas',
    (payload) => (payload as { jobs?: unknown })?.jobs,
  );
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
  const now = Date.now();
  const jobs = rows
    .map((row) => {
      try {
        return JSON.parse(row.job_json) as CareerFeedJob;
      } catch {
        return null;
      }
    })
    .filter((item): item is CareerFeedJob => Boolean(item))
    .map((job) => enrichFeedJob({ ...job, ...scoreFeedJob(job, profile) }, now))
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

function broadRoleQueries(value: string): string[] {
  const raw = String(value || '').trim().slice(0, 60);
  if (!raw) return [];
  const stripped = raw
    .replace(/高级|资深|中级|初级|首席|专家|负责人|经理|主管|工程师|开发|架构师|专员|助理|实习|校招|社招/g, ' ')
    .replace(/[\/·_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const tokens = raw.split(/[\s/·_-]+/).map((token) => token.trim()).filter((token) => token.length >= 2);
  return [...new Set([raw, stripped, ...tokens])].filter((item) => item.length >= 2);
}

function feedCandidates(query: string, profile: CareerProfile): string[] {
  const roleCandidates = (profile.targetRoles || []).flatMap(broadRoleQueries);
  return uniqueStrings([
    query,
    ...roleCandidates.slice(0, 6),
    ...(profile.skills || []).slice(0, 6),
    profile.headline,
    '工程师',
  ]).slice(0, 10);
}

export async function getPublicCareerFeed(
  userId: string,
  options: { query?: string; refresh?: boolean; allowEmptyQuery?: boolean } = {},
): Promise<CareerFeedResult> {
  ensureCareerSchema();
  const profile = getCareerProfile(userId);
  const query = queryForProfile(profile, options.query, options.allowEmptyQuery);
  const key = queryKey(query);
  const now = Date.now();
  const rows = readCachedFeed(userId, NCSS_SOURCE_ID, key);
  const fresh = rows.length > 0 && rows.every((row) => row.expires_at > now);
  const recentlyFetched = rows.length > 0 && now - rows[0].fetched_at < 60_000;
  if (fresh && (!options.refresh || recentlyFetched)) {
    return cachedResult(NCSS_SOURCE_ID, NCSS_SOURCE_NAME, query, rows, profile, true);
  }
  try {
    const candidates = query ? feedCandidates(query, profile) : [''];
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
  options: { query?: string; refresh?: boolean; allowEmptyQuery?: boolean } = {},
): Promise<CareerFeedResult> {
  ensureCareerSchema();
  const profile = getCareerProfile(userId);
  const query = queryForProfile(profile, options.query, options.allowEmptyQuery);
  const key = queryKey(query);
  const now = Date.now();
  const rows = readCachedFeed(userId, MOHRSS_SOURCE_ID, key);
  const fresh = rows.length > 0 && rows.every((row) => row.expires_at > now);
  const recentlyFetched = rows.length > 0 && now - rows[0].fetched_at < 60_000;
  if (fresh && (!options.refresh || recentlyFetched)) {
    return cachedResult(MOHRSS_SOURCE_ID, MOHRSS_SOURCE_NAME, query, rows, profile, true);
  }
  try {
    const candidates = query ? feedCandidates(query, profile) : [''];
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

async function getRemoteCareerFeed(
  userId: string,
  sourceId: 'remotive' | 'jobicy' | 'himalayas',
  options: { refresh?: boolean } = {},
): Promise<CareerFeedResult> {
  ensureCareerSchema();
  const profile = getCareerProfile(userId);
  const meta = CAREER_FEED_SOURCE_META[sourceId];
  const key = '__latest__';
  const now = Date.now();
  const rows = readCachedFeed(userId, sourceId, key);
  const fresh = rows.length > 0 && rows.every((row) => row.expires_at > now);
  const recentlyFetched = rows.length > 0 && now - rows[0].fetched_at < 60_000;
  if (fresh && (!options.refresh || recentlyFetched)) {
    return cachedResult(sourceId, meta.name, '', rows, profile, true);
  }
  try {
    const fetchedAt = Date.now();
    const raw = sourceId === REMOTIVE_SOURCE_ID
      ? await fetchRemotiveRows()
      : sourceId === JOBICY_SOURCE_ID
        ? await fetchJobicyRows()
        : await fetchHimalayasRows();
    const jobs = sourceId === REMOTIVE_SOURCE_ID
      ? normalizeRemotiveRows(raw as RemotiveRow[], profile, fetchedAt)
      : sourceId === JOBICY_SOURCE_ID
        ? normalizeJobicyRows(raw as JobicyRow[], profile, fetchedAt)
        : normalizeHimalayasRows(raw as HimalayasRow[], profile, fetchedAt);
    const expiresAt = fetchedAt + FEED_TTL_MS;
    saveFeed(userId, sourceId, key, jobs, fetchedAt, expiresAt);
    return {
      sourceId,
      sourceName: meta.name,
      query: '',
      jobs,
      cached: false,
      fetchedAt,
      expiresAt,
      total: jobs.length,
    };
  } catch (error) {
    if (rows.length) return cachedResult(sourceId, meta.name, '', rows, profile, true);
    throw error;
  }
}

export function isCareerFeedSourceId(value: string): value is FeedSourceId {
  return FEED_SOURCE_IDS.includes(value as FeedSourceId);
}

export async function getCareerFeedBySource(
  userId: string,
  sourceId: string,
  options: { query?: string; refresh?: boolean; allowEmptyQuery?: boolean } = {},
): Promise<CareerFeedResult> {
  if (!isCareerFeedSourceId(sourceId)) throw new Error('不支持的岗位来源');
  if (sourceId === NCSS_SOURCE_ID) return getPublicCareerFeed(userId, options);
  if (sourceId === MOHRSS_SOURCE_ID) return getMohrssCareerFeed(userId, options);
  const result = await getRemoteCareerFeed(userId, sourceId, { refresh: options.refresh });
  const rawQuery = String(options.query || '').trim();
  if (!rawQuery) return result;
  const jobs = filterJobsByQuery(result.jobs, rawQuery);
  return { ...result, query: rawQuery, jobs, total: jobs.length };
}

async function fetchNcssDetailMap(
  feedById: Map<string, CareerFeedJob>,
  ids: string[],
): Promise<Map<string, Awaited<ReturnType<typeof readPublicJobPage>>>> {
  const details = new Map<string, Awaited<ReturnType<typeof readPublicJobPage>>>();
  const candidates = ids.filter((id) => feedById.has(id));
  for (let index = 0; index < candidates.length; index += 4) {
    const batch = candidates.slice(index, index + 4);
    const settled = await Promise.allSettled(batch.map(async (id) => {
      const feed = feedById.get(id)!;
      const detail = await readPublicJobPage(feed.detailUrl, { trustedPublicHosts: ['job.ncss.cn'] });
      return { id, detail };
    }));
    for (const item of settled) {
      if (item.status === 'fulfilled') details.set(item.value.id, item.value.detail);
    }
  }
  return details;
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
  const details = sourceId === NCSS_SOURCE_ID
    ? await fetchNcssDetailMap(feedById, ids)
    : new Map<string, Awaited<ReturnType<typeof readPublicJobPage>>>();
  const jobs: CareerJob[] = [];
  const errors: Array<{ id: string; error: string }> = [];
  for (const id of ids) {
    const feed = feedById.get(id);
    if (!feed) {
      errors.push({ id, error: '岗位缓存已失效，请刷新岗位库后重试' });
      continue;
    }
    try {
      const detail = details.get(id);
      const now = new Date();
      const created = upsertCareerJob(userId, {
        id: `${sourceId}-${feed.externalId}`,
        company: feed.company,
        title: feed.title,
        location: feed.location,
        workMode: feed.workMode || '待核验',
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

function dedupText(value: string): string {
  return String(value || '').toLowerCase().replace(/[\s·,，.。()（）/\\|-]+/g, '');
}

function careerJobSignature(job: Pick<CareerFeedJob | CareerJob, 'company' | 'title' | 'location'>): string {
  return [job.company, job.title, job.location].map(dedupText).join('|');
}

export function dedupeCareerFeedJobs(
  jobs: CareerFeedJob[],
  existing: CareerJob[] = [],
): { jobs: CareerFeedJob[]; duplicates: number } {
  const existingIds = new Set(existing.map((job) => job.id));
  const existingSignatures = new Set(existing.map(careerJobSignature));
  const seenIds = new Set<string>();
  const seenSignatures = new Set<string>();
  const unique: CareerFeedJob[] = [];
  let duplicates = 0;

  for (const job of jobs) {
    const id = `${job.sourceId}-${job.externalId}`;
    const signature = careerJobSignature(job);
    if (
      existingIds.has(id)
      || existingSignatures.has(signature)
      || seenIds.has(id)
      || seenSignatures.has(signature)
    ) {
      duplicates += 1;
      continue;
    }
    seenIds.add(id);
    seenSignatures.add(signature);
    unique.push(job);
  }
  return { jobs: unique, duplicates };
}

function filterJobsByQuery(jobs: CareerFeedJob[], rawQuery: string): CareerFeedJob[] {
  const splitTokens = (value: string) => value
    .toLowerCase()
    .split(/[\s,，、/|]+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2);
  const tokens = splitTokens(String(rawQuery || ''));
  if (!tokens.length) return jobs;
  const fallbackTokens = uniqueStrings(
    broadRoleQueries(rawQuery).slice(1).flatMap(splitTokens),
  );
  return jobs.filter((job) => {
    const haystack = `${job.title} ${job.company} ${job.location} ${job.industry} ${job.tags.join(' ')} ${String(job.description || '').slice(0, 600)}`.toLowerCase();
    if (tokens.every((token) => haystack.includes(token))) return true;
    return fallbackTokens.some((token) => haystack.includes(token));
  });
}

function normalizeDiscoveryCategory(value?: string): CareerDiscoveryCategory {
  return CATEGORY_BY_KEY.has(value as CareerDiscoveryCategory)
    ? value as CareerDiscoveryCategory
    : 'all';
}

function normalizeDiscoverySort(value: string | undefined, configured: boolean): CareerDiscoverySort {
  if (value === 'latest' || value === 'hot') return value;
  if (value === 'match' && configured) return 'match';
  return 'recommended';
}

function rotatingCategoryQueries(count: number, seed = Date.now()): string[] {
  const categories = CAREER_DISCOVERY_CATEGORIES.filter((item) => item.key !== 'all' && item.key !== 'remote');
  if (!categories.length) return [];
  const windowIndex = Math.floor(seed / (15 * 60_000));
  const offset = windowIndex % categories.length;
  const stride = 3;
  const queries: string[] = [];
  for (let index = 0; index < categories.length && queries.length < count; index += 1) {
    const category = categories[(offset + index * stride) % categories.length];
    const query = category.queries[0];
    if (query && !queries.includes(query)) queries.push(query);
  }
  return queries;
}

function buildDomesticQueries(
  profile: CareerProfile,
  configured: boolean,
  category: CareerDiscoveryCategory,
  explicitQuery: string,
): string[] {
  if (explicitQuery) return [explicitQuery];
  if (category === 'remote') return [];
  if (category !== 'all') {
    const definition = CATEGORY_BY_KEY.get(category);
    return (definition?.queries || []).slice(0, 2);
  }
  if (configured) {
    const roleQueries = [
      ...(profile.targetRoles || []).flatMap(broadRoleQueries),
      ...(profile.skills || []).slice(0, 2),
      profile.headline,
    ].filter((item) => item.length >= 2);
    return uniqueStrings([...roleQueries.slice(0, 2), '', ...rotatingCategoryQueries(1)]).slice(0, 4);
  }
  return uniqueStrings(['', ...rotatingCategoryQueries(4)]).slice(0, 5);
}

function jobMatchesCategory(job: CareerFeedJob, category: CareerDiscoveryCategory): boolean {
  if (category === 'all') return true;
  if (category === 'remote') {
    return job.sourceId === REMOTIVE_SOURCE_ID
      || job.sourceId === JOBICY_SOURCE_ID
      || job.sourceId === HIMALAYAS_SOURCE_ID
      || /远程/.test(job.workMode || '')
      || job.category === 'remote';
  }
  if (job.category === category) return true;
  const definition = CATEGORY_BY_KEY.get(category);
  if (!definition) return false;
  const haystack = `${job.title} ${job.industry} ${job.tags.join(' ')} ${String(job.description || '').slice(0, 800)}`.toLowerCase();
  return definition.keywords.some((keyword) => keywordMatches(haystack, keyword));
}

function discoveryComparator(sort: CareerDiscoverySort, configured: boolean) {
  return (a: CareerFeedJob, b: CareerFeedJob): number => {
    const aHeat = a.heatScore ?? 0;
    const bHeat = b.heatScore ?? 0;
    if (sort === 'latest') return b.publishedAt - a.publishedAt;
    if (sort === 'hot') return bHeat - aHeat || b.publishedAt - a.publishedAt;
    if (sort === 'match' && configured) {
      return b.matchScore - a.matchScore || bHeat - aHeat || b.publishedAt - a.publishedAt;
    }
    if (configured) {
      const aRank = a.matchScore * 0.6 + aHeat * 0.4;
      const bRank = b.matchScore * 0.6 + bHeat * 0.4;
      return bRank - aRank || b.publishedAt - a.publishedAt;
    }
    return bHeat - aHeat || b.publishedAt - a.publishedAt;
  };
}

function interleaveByKey(
  jobs: CareerFeedJob[],
  keyOf: (job: CareerFeedJob) => string,
  comparator: (a: CareerFeedJob, b: CareerFeedJob) => number,
): CareerFeedJob[] {
  const groups = new Map<string, CareerFeedJob[]>();
  for (const job of jobs) {
    const key = keyOf(job) || 'other';
    const list = groups.get(key) || [];
    list.push(job);
    groups.set(key, list);
  }
  const queues = [...groups.values()]
    .map((list) => list.sort(comparator))
    .sort((a, b) => comparator(a[0], b[0]));
  const result: CareerFeedJob[] = [];
  let added = true;
  while (added) {
    added = false;
    for (const queue of queues) {
      const next = queue.shift();
      if (!next) continue;
      result.push(next);
      added = true;
    }
  }
  return result;
}

function diversifyFeedJobs(
  jobs: CareerFeedJob[],
  category: CareerDiscoveryCategory,
  comparator: (a: CareerFeedJob, b: CareerFeedJob) => number,
): CareerFeedJob[] {
  const bySource = new Map<string, CareerFeedJob[]>();
  for (const job of jobs) {
    const list = bySource.get(job.sourceId) || [];
    list.push(job);
    bySource.set(job.sourceId, list);
  }
  const sourceQueues = [...bySource.entries()].map(([sourceId, list]) => [
    sourceId,
    category === 'all'
      ? interleaveByKey(list, (job) => job.category || 'other', comparator)
      : list.sort(comparator),
  ] as const);
  sourceQueues.sort((a, b) => comparator(a[1][0], b[1][0]));
  const result: CareerFeedJob[] = [];
  let added = true;
  while (added) {
    added = false;
    for (const [, queue] of sourceQueues) {
      const next = queue.shift();
      if (!next) continue;
      result.push(next);
      added = true;
    }
  }
  return result;
}

export interface CareerAutoSyncOptions {
  query?: string;
  sourceId?: string;
  refresh?: boolean;
  maxJobs?: number;
  minimumScore?: number;
}

export interface CareerDiscoveryOptions extends CareerAutoSyncOptions {
  category?: string;
  sort?: string;
  limit?: number;
}

export function careerAutoSyncQueries(profile: CareerProfile, explicit?: string): string[] {
  const explicitQuery = String(explicit || '').trim().slice(0, 60);
  if (explicitQuery) return [explicitQuery];
  const configuredRoles = (profile.targetRoles || [])
    .map((item) => String(item || '').trim())
    .filter((item) => item.length >= 2);
  const fallbackQueries = [
    ...(profile.experiences || []).map((item) => item.role),
    profile.headline,
    ...(profile.skills || []).slice(0, 2),
  ].map((item) => String(item || '').trim()).filter((item) => item.length >= 2);
  const queries = [...new Set(configuredRoles.length ? configuredRoles : fallbackQueries)].slice(0, 3);
  return queries.length ? queries : ['工程师'];
}

interface DiscoveryBuildResult {
  result: CareerDiscoveryResult;
  queries: string[];
  errors: Array<{ sourceId: string; query: string; message: string }>;
}

async function buildDiscovery(
  userId: string,
  options: CareerDiscoveryOptions,
  restrictSources = false,
): Promise<DiscoveryBuildResult> {
  ensureCareerSchema();
  const profile = getCareerProfile(userId);
  const configured = isCareerProfileConfigured(profile);
  const category = normalizeDiscoveryCategory(options.category);
  const sort = normalizeDiscoverySort(options.sort, configured);
  const explicitQuery = String(options.query || '').trim().slice(0, 60);
  const sourceFilter = isCareerFeedSourceId(String(options.sourceId || ''))
    ? String(options.sourceId) as FeedSourceId
    : undefined;
  const fetchSourceIds = restrictSources && sourceFilter ? [sourceFilter] : FEED_SOURCE_IDS;
  const domesticQueries = buildDomesticQueries(profile, configured, category, explicitQuery);

  const tasks: Array<{
    sourceId: FeedSourceId;
    query: string;
    promise: Promise<CareerFeedResult>;
  }> = [];

  for (const sourceId of fetchSourceIds) {
    if (sourceId === NCSS_SOURCE_ID || sourceId === MOHRSS_SOURCE_ID) {
      for (const query of domesticQueries) {
        tasks.push({
          sourceId,
          query,
          promise: sourceId === NCSS_SOURCE_ID
            ? getPublicCareerFeed(userId, {
              query,
              refresh: options.refresh,
              allowEmptyQuery: query === '',
            })
            : getMohrssCareerFeed(userId, {
              query,
              refresh: options.refresh,
              allowEmptyQuery: query === '',
            }),
        });
      }
      continue;
    }
    tasks.push({
      sourceId,
      query: '',
      promise: getRemoteCareerFeed(userId, sourceId, { refresh: options.refresh }),
    });
  }

  const settled = await Promise.allSettled(tasks.map((task) => task.promise));
  const sourceState = new Map<FeedSourceId, {
    ok: boolean;
    cached: boolean;
    fetchedAt: number;
    error: string;
  }>();
  for (const sourceId of FEED_SOURCE_IDS) {
    sourceState.set(sourceId, { ok: false, cached: true, fetchedAt: 0, error: '' });
  }
  const errors: Array<{ sourceId: string; query: string; message: string }> = [];
  const allJobs: CareerFeedJob[] = [];
  settled.forEach((item, index) => {
    const task = tasks[index];
    const state = sourceState.get(task.sourceId)!;
    if (item.status === 'fulfilled') {
      state.ok = true;
      state.cached = state.cached && item.value.cached;
      state.fetchedAt = Math.max(state.fetchedAt, item.value.fetchedAt);
      allJobs.push(...item.value.jobs);
      return;
    }
    const message = item.reason instanceof Error ? item.reason.message : String(item.reason);
    state.error = state.error || message;
    errors.push({ sourceId: task.sourceId, query: task.query, message });
  });

  const sortedAll = allJobs.sort((a, b) => (
    b.matchScore - a.matchScore
    || (b.heatScore ?? 0) - (a.heatScore ?? 0)
    || b.publishedAt - a.publishedAt
  ));
  const unique = dedupeCareerFeedJobs(sortedAll, []).jobs;
  const existingJobs = listAllCareerJobs(userId);
  const existingById = new Map(existingJobs.map((job) => [job.id, job]));
  const existingBySignature = new Map(existingJobs.map((job) => [careerJobSignature(job), job]));
  const now = Date.now();
  const enriched = unique.map((job): CareerFeedJob => {
    const match = scoreFeedJob(job, profile);
    const next = enrichFeedJob({ ...job, ...match }, now);
    const funnelJob = existingById.get(`${next.sourceId}-${next.externalId}`)
      || existingBySignature.get(careerJobSignature(next));
    return {
      ...next,
      inFunnel: Boolean(funnelJob),
      existingJobId: funnelJob?.id,
    };
  });
  const queryFiltered = explicitQuery ? filterJobsByQuery(enriched, explicitQuery) : enriched;
  const sourceFiltered = sourceFilter
    ? queryFiltered.filter((job) => job.sourceId === sourceFilter)
    : queryFiltered;

  const categories: CareerDiscoveryCategoryCount[] = CAREER_DISCOVERY_CATEGORIES.map((definition) => ({
    key: definition.key,
    label: definition.label,
    count: definition.key === 'all'
      ? sourceFiltered.length
      : sourceFiltered.filter((job) => jobMatchesCategory(job, definition.key)).length,
  }));

  const categoryFiltered = sourceFiltered.filter((job) => jobMatchesCategory(job, category));
  const comparator = discoveryComparator(sort, configured);
  const diversified = diversifyFeedJobs(categoryFiltered, category, comparator);
  const limit = Math.max(1, Math.min(120, Number(options.limit) || 80));
  const jobs = diversified.slice(0, limit);

  const sources: CareerDiscoverySourceStatus[] = FEED_SOURCE_IDS.map((sourceId) => {
    const meta = CAREER_FEED_SOURCE_META[sourceId];
    const state = sourceState.get(sourceId)!;
    const fetched = queryFiltered.filter((job) => job.sourceId === sourceId);
    const attempted = tasks.some((task) => task.sourceId === sourceId);
    const errored = attempted && !state.ok;
    return {
      id: meta.id,
      name: meta.name,
      status: errored ? 'error' : 'ok',
      count: fetched.length,
      cached: state.cached,
      fetchedAt: state.fetchedAt,
      access: meta.access,
      kind: meta.kind,
      ...(errored && state.error ? { error: state.error } : {}),
    };
  });

  return {
    result: {
      jobs,
      sources,
      categories,
      category,
      sort,
      query: explicitQuery,
      profileConfigured: configured,
      updatedAt: Date.now(),
      total: categoryFiltered.length,
    },
    queries: uniqueStrings(domesticQueries.length ? domesticQueries : ['latest']),
    errors,
  };
}

export async function getCareerDiscovery(
  userId: string,
  options: CareerDiscoveryOptions = {},
): Promise<CareerDiscoveryResult> {
  const built = await buildDiscovery(userId, options, false);
  return built.result;
}

export async function autoSyncCareerJobs(
  userId: string,
  options: CareerAutoSyncOptions = {},
): Promise<CareerAutoSyncResult> {
  ensureCareerSchema();
  const profile = getCareerProfile(userId);
  const configured = isCareerProfileConfigured(profile);
  const explicitQuery = String(options.query || '').trim().slice(0, 60);
  const sourceId = isCareerFeedSourceId(String(options.sourceId || ''))
    ? String(options.sourceId) as FeedSourceId
    : undefined;
  const built = await buildDiscovery(userId, {
    category: 'all',
    sort: configured ? 'match' : 'recommended',
    sourceId,
    query: explicitQuery || undefined,
    refresh: options.refresh,
    limit: 120,
  }, Boolean(sourceId));
  const discovery = built.result;
  const existing = listAllCareerJobs(userId);
  const deduped = dedupeCareerFeedJobs(discovery.jobs, existing);
  const shouldImport = Boolean(explicitQuery || sourceId || configured);
  const defaultMax = explicitQuery || sourceId ? 20 : configured ? 10 : 0;
  const maxJobs = Math.max(0, Math.min(50, Number(options.maxJobs ?? defaultMax)));
  const minimumScore = options.minimumScore !== undefined && explicitQuery
    ? Number(options.minimumScore)
    : configured
      ? Math.max(0, Number(options.minimumScore ?? 35))
      : 0;
  const candidates = shouldImport
    ? deduped.jobs.filter((job) => job.matchScore >= minimumScore).slice(0, maxJobs)
    : [];
  const selectedBySource = new Map<FeedSourceId, CareerFeedJob[]>();
  for (const job of candidates) {
    if (!isCareerFeedSourceId(job.sourceId)) continue;
    const list = selectedBySource.get(job.sourceId) || [];
    list.push(job);
    selectedBySource.set(job.sourceId, list);
  }

  const importedJobs: CareerJob[] = [];
  const errors = [...built.errors];
  for (const [sourceIdOfJobs, sourceJobs] of selectedBySource) {
    try {
      const imported = await importPublicFeedJobs(
        userId,
        sourceIdOfJobs,
        sourceJobs.map((job) => job.externalId),
      );
      importedJobs.push(...imported.jobs);
      for (const error of imported.errors) {
        errors.push({
          sourceId: sourceIdOfJobs,
          query: sourceJobs.find((job) => job.externalId === error.id)?.externalId || '',
          message: error.error,
        });
      }
    } catch (error) {
      errors.push({
        sourceId: sourceIdOfJobs,
        query: sourceJobs[0]?.externalId || '',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const importedIds = new Set(importedJobs.map((job) => job.id));
  const refreshedDiscoveries = discovery.jobs.map((job) => (
    importedIds.has(`${job.sourceId}-${job.externalId}`)
      ? {
        ...job,
        inFunnel: true,
        existingJobId: job.existingJobId || `${job.sourceId}-${job.externalId}`,
      }
      : job
  ));

  return {
    jobs: importedJobs.sort((a, b) => b.score - a.score || (b.updatedAt || 0) - (a.updatedAt || 0)),
    discoveries: refreshedDiscoveries,
    discovery: { ...discovery, jobs: refreshedDiscoveries },
    profileConfigured: configured,
    imported: importedJobs.length,
    duplicates: deduped.duplicates,
    skipped: Math.max(0, deduped.jobs.length - candidates.length),
    queries: built.queries,
    sourceIds: sourceId ? [sourceId] : FEED_SOURCE_IDS,
    errors,
    syncedAt: Date.now(),
  };
}
