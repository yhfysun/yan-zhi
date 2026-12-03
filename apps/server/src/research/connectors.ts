import { load } from 'cheerio';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const USER_AGENT = 'YanZhi-Research/1.0 (+https://yanzhi.local)';

export const RESEARCH_LIMITS = {
  timeoutMs: 25_000,
  maxResponseBytes: 2 * 1024 * 1024,
  maxReadChars: 40_000,
  maxPerChannel: 10,
  maxSourcesPerSearch: 30,
  maxCallsPerMinute: {
    search: 20,
    read: 30,
    transcript: 20,
  },
  maxConversationCallsPerMinute: 60,
} as const;

export type ResearchAction = 'search' | 'read' | 'transcript';
export type ResearchErrorCode = 'BAD_INPUT' | 'UPSTREAM_BROKEN' | 'TIMEOUT' | 'RATE_LIMITED' | 'NOT_FOUND' | 'UNSUPPORTED' | 'AUTH_REQUIRED';

export interface ResearchChannel {
  key: string;
  name: string;
  tier: 'default' | 'optional';
  description: string;
  actions: string[];
  status: 'ready' | 'limited' | 'planned';
  limitation: string;
}

export interface ResearchStatus {
  available: true;
  provider: 'builtin';
  version: string;
  readOnly: true;
  message: string;
  limits: typeof RESEARCH_LIMITS;
}

export interface ResearchBudget {
  action: ResearchAction;
  used: number;
  limit: number;
  remaining: number;
  resetAt: number;
  maxSources: number;
  maxChars: number;
  timeoutMs: number;
  requestedSources?: number;
  truncated?: boolean;
}

export interface ResearchItem {
  id: string;
  sourceId: string;
  channel: string;
  title: string;
  url: string;
  author: string;
  publishedAt: string;
  text: string;
  images?: string[];
  comments?: ResearchComment[];
  warnings?: string[];
}

export interface ResearchComment {
  author: string;
  text: string;
  likes?: number;
  publishedAt?: string;
}

export interface ResearchFailure {
  channel: string;
  code: ResearchErrorCode;
  message: string;
  hint: string;
}

export interface ResearchSearchResult {
  ok: boolean;
  query: string;
  partial: boolean;
  items: ResearchItem[];
  failures: ResearchFailure[];
  budget: ResearchBudget;
}

export interface ResearchReadResult {
  ok: boolean;
  url: string;
  sourceId: string;
  items: ResearchItem[];
  budget: ResearchBudget;
}

export class ResearchError extends Error {
  readonly code: ResearchErrorCode;
  readonly hint: string;
  readonly details?: Record<string, unknown>;

  constructor(code: ResearchErrorCode, message: string, hint = '', details?: Record<string, unknown>) {
    super(message);
    this.name = 'ResearchError';
    this.code = code;
    this.hint = hint;
    this.details = details;
  }
}

export interface ResearchGuardScope {
  userId?: string;
  conversationId?: string;
  toolCallId?: string;
}

export interface ResearchCallOptions {
  scope?: ResearchGuardScope;
  guard?: ResearchCallGuard;
  auth?: {
    xiaohongshuCookie?: string;
  };
}

interface ResearchGuardLimits {
  windowMs: number;
  maxCallsPerMinute: Record<ResearchAction, number>;
  maxConversationCallsPerMinute: number;
}

export class ResearchCallGuard {
  private readonly userWindows = new Map<string, number[]>();
  private readonly conversationWindows = new Map<string, number[]>();
  private readonly limits: ResearchGuardLimits;

  constructor(limits: Partial<ResearchGuardLimits> = {}) {
    this.limits = {
      windowMs: limits.windowMs ?? 60_000,
      maxCallsPerMinute: {
        ...RESEARCH_LIMITS.maxCallsPerMinute,
        ...(limits.maxCallsPerMinute || {}),
      },
      maxConversationCallsPerMinute: limits.maxConversationCallsPerMinute
        ?? RESEARCH_LIMITS.maxConversationCallsPerMinute,
    };
  }

  consume(action: ResearchAction, scope: ResearchGuardScope = {}, now = Date.now()): ResearchBudget {
    const userId = String(scope.userId || 'anonymous');
    const conversationId = String(scope.conversationId || '');
    const cutoff = now - this.limits.windowMs;
    const userKey = `${userId}:${action}`;
    const userCalls = (this.userWindows.get(userKey) || []).filter((at) => at > cutoff);
    const conversationCalls = (this.conversationWindows.get(conversationId) || []).filter((at) => at > cutoff);

    const limit = this.limits.maxCallsPerMinute[action];
    if (userCalls.length >= limit) {
      const resetAt = userCalls[0] + this.limits.windowMs;
      throw new ResearchError(
        'RATE_LIMITED',
        '联网调研调用过于频繁，请稍后再试。',
        `每个用户每分钟最多 ${limit} 次${action}调用。`,
        { action, limit, used: userCalls.length, resetAt },
      );
    }
    if (conversationId && conversationCalls.length >= this.limits.maxConversationCallsPerMinute) {
      const resetAt = conversationCalls[0] + this.limits.windowMs;
      throw new ResearchError(
        'RATE_LIMITED',
        '当前会话的联网调研调用过于频繁，请稍后再试。',
        `每个会话每分钟最多 ${this.limits.maxConversationCallsPerMinute} 次调研调用。`,
        {
          action,
          limit: this.limits.maxConversationCallsPerMinute,
          used: conversationCalls.length,
          resetAt,
        },
      );
    }

    userCalls.push(now);
    this.userWindows.set(userKey, userCalls);
    if (conversationId) {
      conversationCalls.push(now);
      this.conversationWindows.set(conversationId, conversationCalls);
    }
    return {
      action,
      used: userCalls.length,
      limit,
      remaining: Math.max(0, limit - userCalls.length),
      resetAt: now + this.limits.windowMs,
      maxSources: RESEARCH_LIMITS.maxSourcesPerSearch,
      maxChars: RESEARCH_LIMITS.maxReadChars,
      timeoutMs: RESEARCH_LIMITS.timeoutMs,
    };
  }

  reset(): void {
    this.userWindows.clear();
    this.conversationWindows.clear();
  }
}

export const researchCallGuard = new ResearchCallGuard();

const CHANNELS: ResearchChannel[] = [
  { key: 'web', name: '公开网页', tier: 'default', description: 'Bing RSS 搜索与正文提取', actions: ['search', 'read'], status: 'ready', limitation: '' },
  { key: 'bilibili', name: 'B 站', tier: 'default', description: '公开视频搜索、详情与已有字幕', actions: ['search', 'read', 'transcript'], status: 'ready', limitation: '未登录时只能读取公开字幕；风控时会明确失败。' },
  { key: 'github', name: 'GitHub', tier: 'default', description: '仓库搜索、README、Issue 与 PR 正文', actions: ['search', 'read'], status: 'ready', limitation: '匿名 API 有速率限制。' },
  { key: 'v2ex', name: 'V2EX', tier: 'optional', description: '公开索引搜索与网页正文读取', actions: ['search', 'read'], status: 'limited', limitation: '搜索依赖公开搜索索引，不读取登录内容。' },
  { key: 'youtube', name: 'YouTube', tier: 'optional', description: '公开索引搜索、视频详情与已有公开字幕', actions: ['search', 'read', 'transcript'], status: 'limited', limitation: '只读取无需登录即可访问的已有字幕；不自动转写视频音频。' },
  { key: 'xiaohongshu', name: '小红书', tier: 'optional', description: '公开索引搜索，以及用户授权后的笔记正文、图片和公开评论', actions: ['search', 'read'], status: 'limited', limitation: '必须由用户主动保存加密 Cookie；不提供发帖、点赞、私信或绕过风控。' },
  { key: 'xueqiu', name: '雪球', tier: 'optional', description: '公开索引搜索', actions: ['search'], status: 'limited', limitation: '不接入行情或登录接口。' },
];

const CHANNEL_MAP = new Map(CHANNELS.map((channel) => [channel.key, channel]));
const SITE_INDEX: Record<string, string> = {
  v2ex: 'site:v2ex.com',
  youtube: 'site:youtube.com',
  xiaohongshu: 'site:xiaohongshu.com',
  xueqiu: 'site:xueqiu.com',
};

function stripMarkup(value: string): string {
  if (!value) return '';
  const $ = load(`<div>${value}</div>`);
  return $.text().replace(/\s+/g, ' ').trim();
}

function truncate(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars)}\n\n[内容已截断：原长度 ${value.length} 字符]`;
}

function privateIpv4(address: string): boolean {
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 198 && (b === 18 || b === 19))
    || a >= 224;
}

function privateIpv6(address: string): boolean {
  const normalized = address.toLowerCase().split('%')[0];
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
  if (/^fe[89ab]/.test(normalized)) return true;
  if (normalized.startsWith('ff')) return true;
  const mapped = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  return mapped ? privateIpv4(mapped[1]) : false;
}

export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return privateIpv4(address);
  if (family === 6) return privateIpv6(address);
  return true;
}

export async function validateResearchUrl(raw: unknown): Promise<string> {
  const value = String(raw || '').trim();
  if (!value || value.length > 2_048) throw new ResearchError('BAD_INPUT', 'URL 不能为空且不能超过 2048 个字符。');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ResearchError('BAD_INPUT', 'URL 格式不正确。');
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new ResearchError('BAD_INPUT', '只允许 HTTP/HTTPS 地址。');
  if (url.username || url.password) throw new ResearchError('BAD_INPUT', 'URL 不能包含用户名或密码。');
  if ((url.port && !['80', '443'].includes(url.port)) || url.hostname === 'localhost' || /\.(local|internal)$/i.test(url.hostname)) {
    throw new ResearchError('BAD_INPUT', '拒绝访问本地、内网或非标准端口地址。');
  }
  const literalFamily = isIP(url.hostname);
  if (literalFamily && isPrivateAddress(url.hostname)) throw new ResearchError('BAD_INPUT', '拒绝访问本地或内网地址。');
  if (!literalFamily) {
    let addresses: Array<{ address: string }>;
    try {
      addresses = await lookup(url.hostname, { all: true, verbatim: true });
    } catch {
      throw new ResearchError('BAD_INPUT', '无法解析目标域名。');
    }
    if (!addresses.length || addresses.some((entry) => isPrivateAddress(entry.address))) {
      throw new ResearchError('BAD_INPUT', '拒绝访问解析到本地或内网地址的 URL。');
    }
  }
  return url.toString();
}

async function fetchText(
  rawUrl: string,
  options: { headers?: Record<string, string>; timeoutMs?: number; signal?: AbortSignal; maxBytes?: number; trusted?: boolean } = {},
): Promise<{ url: string; text: string; contentType: string }> {
  let url = options.trusted ? rawUrl : await validateResearchUrl(rawUrl);
  let response: Response | null = null;
  for (let redirect = 0; redirect < 5; redirect += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? RESEARCH_LIMITS.timeoutMs);
    const signal = options.signal
      ? AbortSignal.any([options.signal, controller.signal])
      : controller.signal;
    try {
      response = await fetch(url, {
        redirect: 'manual',
        signal,
        headers: {
          'user-agent': USER_AGENT,
          accept: 'text/html,application/xhtml+xml,application/xml,application/json,text/plain;q=0.9,*/*;q=0.5',
          ...options.headers,
        },
      });
    } catch (error) {
      clearTimeout(timeout);
      if ((error as Error).name === 'AbortError') throw new ResearchError('TIMEOUT', '联网请求超时。', '稍后重试。');
      throw new ResearchError('UPSTREAM_BROKEN', '联网请求失败。', error instanceof Error ? error.message : String(error));
    } finally {
      clearTimeout(timeout);
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) throw new ResearchError('UPSTREAM_BROKEN', '目标站点返回了无地址重定向。');
      url = await validateResearchUrl(new URL(location, url).toString());
      continue;
    }
    break;
  }
  if (!response) throw new ResearchError('UPSTREAM_BROKEN', '联网请求没有返回响应。');
  if (response.status === 404) throw new ResearchError('NOT_FOUND', '目标内容不存在。');
  if (response.status === 429) throw new ResearchError('RATE_LIMITED', '目标站点限流。', '稍后再试。');
  if (!response.ok) throw new ResearchError('UPSTREAM_BROKEN', `目标站点返回 HTTP ${response.status}。`);

  const declaredLength = Number(response.headers.get('content-length') || 0);
  const maxBytes = options.maxBytes ?? RESEARCH_LIMITS.maxResponseBytes;
  if (declaredLength > maxBytes) throw new ResearchError('UPSTREAM_BROKEN', '目标内容超过允许大小。');
  const reader = response.body?.getReader();
  if (!reader) return { url, text: '', contentType: response.headers.get('content-type') || '' };
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new ResearchError('UPSTREAM_BROKEN', '目标内容超过允许大小。');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const charset = response.headers.get('content-type')?.match(/charset=([^;]+)/i)?.[1]?.trim() || 'utf-8';
  let text: string;
  try {
    text = new TextDecoder(charset).decode(bytes);
  } catch {
    text = new TextDecoder('utf-8').decode(bytes);
  }
  return { url, text, contentType: response.headers.get('content-type') || '' };
}

async function fetchJson(url: string, options: { headers?: Record<string, string>; signal?: AbortSignal; trusted?: boolean } = {}): Promise<any> {
  const response = await fetchText(url, { ...options, headers: { accept: 'application/json', ...options.headers } });
  try {
    return JSON.parse(response.text);
  } catch {
    throw new ResearchError('UPSTREAM_BROKEN', '上游接口返回了无法解析的数据。');
  }
}

function webItem(
  title: string,
  url: string,
  text: string,
  channel = 'web',
  author = '',
  publishedAt = '',
  textLimit = 2_500,
): ResearchItem {
  return {
    id: `${channel}:${url || title}`.slice(0, 500),
    sourceId: '',
    channel,
    title: stripMarkup(title).slice(0, 500),
    url: url.slice(0, 2_048),
    author: stripMarkup(author).slice(0, 240),
    publishedAt: publishedAt.slice(0, 120),
    text: truncate(stripMarkup(text), textLimit),
  };
}

async function searchWebIndex(query: string, limit: number, signal?: AbortSignal): Promise<ResearchItem[]> {
  const url = `https://www.bing.com/search?format=rss&setlang=zh-Hans&cc=cn&q=${encodeURIComponent(query)}`;
  const response = await fetchText(url, { signal, trusted: true, headers: { accept: 'application/rss+xml,application/xml,text/xml' } });
  const $ = load(response.text, { xmlMode: true });
  const rssItems = $('item').slice(0, limit).map((_, element) => {
    const item = $(element);
    return webItem(
      item.find('title').first().text(),
      item.find('link').first().text(),
      item.find('description').first().text(),
      'web',
      item.find('author').first().text(),
      item.find('pubDate').first().text(),
    );
  }).get();
  if (rssItems.length) return rssItems;
  const html = load(response.text);
  return html('li.b_algo').slice(0, limit).map((_, element) => {
    const item = html(element);
    const link = item.find('h2 a').first();
    return webItem(link.text(), link.attr('href') || '', item.find('.b_caption p').text());
  }).get();
}

async function searchBilibili(query: string, limit: number, signal?: AbortSignal): Promise<ResearchItem[]> {
  try {
    const url = `https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent(query)}&page=1&page_size=${limit}`;
    const data = await fetchJson(url, {
      signal,
      trusted: true,
      headers: { referer: 'https://www.bilibili.com/', origin: 'https://www.bilibili.com' },
    });
    if (data?.code !== 0) throw new ResearchError('UPSTREAM_BROKEN', data?.message || 'B 站搜索接口失败。');
    return (data?.data?.result || []).slice(0, limit).map((item: any) => webItem(
      item.title,
      item.bvid ? `https://www.bilibili.com/video/${item.bvid}` : item.arcurl,
      item.description,
      'bilibili',
      item.author,
      item.pubdate ? new Date(Number(item.pubdate) * 1000).toISOString() : '',
    ));
  } catch (error) {
    try {
      return (await searchWebIndex(`${query} site:bilibili.com`, limit, signal))
        .map((item) => ({ ...item, channel: 'bilibili' }));
    } catch {
      throw error;
    }
  }
}

async function searchGithub(query: string, limit: number, signal?: AbortSignal): Promise<ResearchItem[]> {
  try {
    const headers: Record<string, string> = { accept: 'application/vnd.github+json' };
    if (process.env.YZ_GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.YZ_GITHUB_TOKEN}`;
    const data = await fetchJson(
      `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=${limit}`,
      { signal, trusted: true, headers },
    );
    return (data.items || []).slice(0, limit).map((item: any) => webItem(
      `${item.full_name} · ${item.description || ''}`,
      item.html_url,
      item.description || '',
      'github',
      item.owner?.login || '',
      item.updated_at || '',
    ));
  } catch (error) {
    try {
      return (await searchWebIndex(`${query} site:github.com`, limit, signal))
        .map((item) => ({ ...item, channel: 'github' }));
    } catch {
      throw error;
    }
  }
}

export function getResearchStatus(): ResearchStatus {
  return {
    available: true,
    provider: 'builtin',
    version: '1.1.0',
    readOnly: true,
    message: '言智内置联网调研已就绪。无需安装外部 CLI；公开渠道直接只读访问，小红书可经用户授权读取。',
    limits: RESEARCH_LIMITS,
  };
}

export function getResearchChannelCatalog(): ResearchChannel[] {
  return CHANNELS.map((channel) => ({ ...channel, actions: [...channel.actions] }));
}

export async function searchResearch(
  input: { query: unknown; channels?: unknown; limit?: unknown },
  signal?: AbortSignal,
  options: ResearchCallOptions = {},
): Promise<ResearchSearchResult> {
  const budget = (options.guard || researchCallGuard).consume('search', options.scope);
  const query = String(input.query || '').trim();
  if (!query) throw new ResearchError('BAD_INPUT', '检索词不能为空。');
  if (query.length > 200) throw new ResearchError('BAD_INPUT', '检索词不能超过 200 个字符。');
  const requested = Array.isArray(input.channels) ? input.channels.map(String) : [];
  const channels = requested.filter((key) => CHANNEL_MAP.get(key)?.actions.includes('search')).slice(0, 6);
  if (requested.length && !channels.length) {
    throw new ResearchError('BAD_INPUT', '所选渠道暂不支持搜索。');
  }
  const selected = channels.length ? channels : ['web', 'bilibili', 'github'];
  const requestedLimit = Math.max(1, Math.min(RESEARCH_LIMITS.maxPerChannel, Number(input.limit) || 5));
  const perChannelLimit = Math.max(
    1,
    Math.min(requestedLimit, Math.floor(RESEARCH_LIMITS.maxSourcesPerSearch / selected.length)),
  );
  const requestedSources = requestedLimit * selected.length;
  const items: ResearchItem[] = [];
  const failures: ResearchFailure[] = [];
  const settled = await Promise.all(selected.map(async (channel) => {
    try {
      let found: ResearchItem[] = [];
      if (channel === 'web') found = await searchWebIndex(query, perChannelLimit, signal);
      else if (channel === 'bilibili') found = await searchBilibili(query, perChannelLimit, signal);
      else if (channel === 'github') found = await searchGithub(query, perChannelLimit, signal);
      else if (SITE_INDEX[channel]) found = (await searchWebIndex(`${query} ${SITE_INDEX[channel]}`, perChannelLimit, signal))
        .map((item) => ({ ...item, channel }));
      else throw new ResearchError('UNSUPPORTED', `${channel} 暂不支持搜索。`);
      return { channel, found, failure: null as ResearchFailure | null };
    } catch (error) {
      const known = error instanceof ResearchError
        ? error
        : new ResearchError('UPSTREAM_BROKEN', error instanceof Error ? error.message : String(error));
      return {
        channel,
        found: [] as ResearchItem[],
        failure: { channel, code: known.code, message: known.message, hint: known.hint },
      };
    }
  }));
  for (const result of settled) {
    items.push(...result.found);
    if (result.failure) failures.push(result.failure);
  }
  const seen = new Set<string>();
  const deduped = items.filter((item) => {
    const key = item.url || item.id;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const limited = deduped
    .slice(0, RESEARCH_LIMITS.maxSourcesPerSearch)
    .map((item, index) => ({ ...item, sourceId: `S${index + 1}` }));
  return {
    ok: limited.length > 0 || failures.length === 0,
    query,
    partial: limited.length > 0 && failures.length > 0,
    items: limited,
    failures,
    budget: {
      ...budget,
      requestedSources,
      truncated: requestedSources > RESEARCH_LIMITS.maxSourcesPerSearch,
    },
  };
}

function extractReadableHtml(html: string, url: string, maxChars: number, channel = 'web'): ResearchItem {
  const $ = load(html);
  $('script,style,noscript,svg,canvas,iframe,nav,footer,header,aside,form,[aria-hidden="true"]').remove();
  const root = $('article').first().length ? $('article').first()
    : $('main').first().length ? $('main').first()
      : $('[role="main"]').first().length ? $('[role="main"]').first()
        : $('body');
  const blocks: string[] = [];
  root.find('h1,h2,h3,p,li,blockquote,pre').each((_, element) => {
    const text = $(element).text().replace(/\s+/g, ' ').trim();
    if (text.length >= 24 && !blocks.includes(text)) blocks.push(text);
  });
  const text = blocks.join('\n').trim() || root.text().replace(/\s+/g, ' ').trim();
  const title = $('meta[property="og:title"]').attr('content')
    || $('title').first().text().trim()
    || new URL(url).hostname;
  const author = $('meta[name="author"]').attr('content')
    || $('meta[property="article:author"]').attr('content')
    || '';
  const publishedAt = $('meta[property="article:published_time"]').attr('content')
    || $('time[datetime]').first().attr('datetime')
    || '';
  return webItem(title, url, text, channel, author, publishedAt, maxChars);
}

async function readGithub(url: string, maxChars: number, signal?: AbortSignal): Promise<ResearchItem> {
  const parsed = new URL(url);
  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length < 2) throw new ResearchError('BAD_INPUT', 'GitHub URL 缺少仓库信息。');
  const [owner, repo, kind, number] = parts;
  const headers: Record<string, string> = { accept: 'application/vnd.github+json' };
  if (process.env.YZ_GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.YZ_GITHUB_TOKEN}`;
  if ((kind === 'issues' || kind === 'pull') && number) {
    const data = await fetchJson(`https://api.github.com/repos/${owner}/${repo}/issues/${number}`, { headers, signal, trusted: true });
    const body = [data.title, data.body || '', `状态：${data.state}`, `作者：${data.user?.login || ''}`].join('\n');
    return webItem(`${owner}/${repo} #${number} · ${data.title}`, url, body, 'github', data.user?.login || '', data.created_at || '', maxChars);
  }
  const readme = await fetchJson(`https://api.github.com/repos/${owner}/${repo}/readme`, { headers, signal, trusted: true });
  const text = Buffer.from(String(readme.content || '').replace(/\s+/g, ''), 'base64').toString('utf8');
  return webItem(
    `${owner}/${repo} · README`,
    url,
    `${readme.name || 'README'}\n${text}`,
    'github',
    owner,
    '',
    maxChars,
  );
}

async function resolveBilibiliVideo(url: string): Promise<{ bvid: string; finalUrl: string }> {
  const parsed = new URL(url);
  if (parsed.hostname === 'b23.tv') {
    const response = await fetchText(url, { maxBytes: 256 * 1024 });
    const bvid = response.url.match(/\/video\/(BV[a-zA-Z0-9]+)/)?.[1] || '';
    return { bvid, finalUrl: response.url };
  }
  const bvid = parsed.pathname.match(/\/video\/(BV[a-zA-Z0-9]+)/)?.[1] || '';
  return { bvid, finalUrl: url };
}

async function readBilibili(url: string, maxChars: number, transcriptOnly: boolean, signal?: AbortSignal): Promise<ResearchItem> {
  const { bvid } = await resolveBilibiliVideo(url);
  if (!bvid) throw new ResearchError('BAD_INPUT', '无法从 B 站链接识别 BV 号。');
  const headers = { referer: 'https://www.bilibili.com/', origin: 'https://www.bilibili.com' };
  const view = await fetchJson(`https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`, { headers, signal, trusted: true });
  if (view?.code !== 0) throw new ResearchError('UPSTREAM_BROKEN', view?.message || 'B 站视频信息读取失败。');
  const data = view.data || {};
  if (!transcriptOnly) {
    return webItem(
      data.title,
      url,
      [data.desc, `UP 主：${data.owner?.name || ''}`, `播放：${data.stat?.view || 0}`].filter(Boolean).join('\n'),
      'bilibili',
      data.owner?.name || '',
      data.pubdate ? new Date(Number(data.pubdate) * 1000).toISOString() : '',
      maxChars,
    );
  }
  const cid = data.pages?.[0]?.cid || data.cid;
  if (!cid) throw new ResearchError('NOT_FOUND', '视频没有可读取的分P信息。');
  const player = await fetchJson(`https://api.bilibili.com/x/player/v2?cid=${cid}&aid=${data.aid}`, { headers, signal, trusted: true });
  const subtitles = player?.data?.subtitle?.subtitles || [];
  if (!subtitles.length) throw new ResearchError('NOT_FOUND', '该视频没有公开字幕轨道。', '可改用视频详情或官方内容继续核对。');
  const subtitleUrl = String(subtitles[0].subtitle_url || '');
  if (!subtitleUrl) throw new ResearchError('NOT_FOUND', '字幕地址为空。');
  const subtitle = await fetchJson(subtitleUrl.startsWith('//') ? `https:${subtitleUrl}` : subtitleUrl, { signal });
  const text = (subtitle.body || []).map((line: any) => String(line.content || '')).join('\n');
  return webItem(data.title, url, text, 'bilibili', data.owner?.name || '', '', maxChars);
}

function extractBalancedObject(source: string, marker: string): string {
  const markerIndex = source.indexOf(marker);
  if (markerIndex < 0) return '';
  const start = source.indexOf('{', markerIndex + marker.length);
  if (start < 0) return '';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < source.length; index += 1) {
    const char = source[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  return '';
}

function youtubeVideoId(rawUrl: string): string {
  const url = new URL(rawUrl);
  const host = url.hostname.toLowerCase();
  if (host === 'youtu.be') return url.pathname.split('/').filter(Boolean)[0] || '';
  if (!host.endsWith('youtube.com')) return '';
  const fromQuery = url.searchParams.get('v') || '';
  if (fromQuery) return fromQuery;
  return url.pathname.match(/\/(?:shorts|embed|live)\/([^/?#]+)/)?.[1] || '';
}

function youtubePlayerResponse(html: string): any | null {
  const json = extractBalancedObject(html, 'ytInitialPlayerResponse');
  if (!json) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

async function readYoutube(
  url: string,
  maxChars: number,
  transcriptOnly: boolean,
  signal?: AbortSignal,
): Promise<ResearchItem> {
  if (!youtubeVideoId(url)) throw new ResearchError('BAD_INPUT', '无法从 YouTube 链接识别视频 ID。');
  const response = await fetchText(url, {
    signal,
    headers: {
      accept: 'text/html,application/xhtml+xml',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.7',
    },
  });
  const player = youtubePlayerResponse(response.text);
  const details = player?.videoDetails || {};
  const title = String(details.title || '').trim();
  const author = String(details.author || '').trim();
  const publishedAt = String(
    player?.microformat?.playerMicroformatRenderer?.publishDate
    || player?.microformat?.playerMicroformatRenderer?.uploadDate
    || '',
  );
  if (!transcriptOnly) {
    const fallback = title ? null : extractReadableHtml(response.text, response.url, maxChars, 'youtube');
    if (fallback) return fallback;
    return webItem(
      title || 'YouTube 视频',
      url,
      [
        details.shortDescription || '',
        `频道：${author}`,
        details.lengthSeconds ? `时长：${details.lengthSeconds} 秒` : '',
      ].filter(Boolean).join('\n'),
      'youtube',
      author,
      publishedAt,
      maxChars,
    );
  }

  const tracks = player?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
  if (!Array.isArray(tracks) || !tracks.length) {
    throw new ResearchError('NOT_FOUND', '该 YouTube 视频没有公开字幕轨道。', '可打开原视频查看站点自动字幕或稍后重试。');
  }
  const track = tracks.find((item: any) => String(item?.languageCode || '').toLowerCase().startsWith('zh'))
    || tracks.find((item: any) => String(item?.languageCode || '').toLowerCase().startsWith('en'))
    || tracks[0];
  const baseUrl = String(track?.baseUrl || '').trim();
  if (!baseUrl) throw new ResearchError('NOT_FOUND', 'YouTube 字幕地址为空。');
  const captionUrl = new URL(baseUrl);
  captionUrl.searchParams.set('fmt', 'json3');
  const caption = await fetchJson(captionUrl.toString(), {
    signal,
    trusted: true,
    headers: {
      referer: 'https://www.youtube.com/',
      origin: 'https://www.youtube.com',
      accept: 'application/json',
    },
  });
  const text = (caption?.events || [])
    .map((event: any) => (event?.segs || []).map((seg: any) => String(seg?.utf8 || '')).join(''))
    .filter(Boolean)
    .join('\n');
  if (!text.trim()) throw new ResearchError('NOT_FOUND', 'YouTube 公开字幕没有可读取文本。');
  return webItem(
    title || 'YouTube 视频字幕',
    url,
    text,
    'youtube',
    author,
    publishedAt,
    maxChars,
  );
}

function xiaohongshuNoteId(rawUrl: string): string {
  const url = new URL(rawUrl);
  return url.pathname.match(/\/(?:explore|discovery\/item)\/([^/?#]+)/)?.[1] || '';
}

function xiaohongshuInitialState(html: string): any | null {
  const json = extractBalancedObject(html, '__INITIAL_STATE__');
  if (!json) return null;
  try {
    return JSON.parse(json);
  } catch {
    try {
      return JSON.parse(json.replace(/:\s*undefined(?=\s*[,}])/g, ':null'));
    } catch {
      return null;
    }
  }
}

function xiaohongshuNoteFromState(state: any, noteId: string): any | null {
  const map = state?.note?.noteDetailMap || state?.noteDetailMap;
  if (map && typeof map === 'object') {
    const direct = map[noteId]?.note || map[noteId];
    if (direct && typeof direct === 'object') return direct;
    for (const entry of Object.values(map)) {
      const candidate = (entry as any)?.note || entry;
      if (candidate && typeof candidate === 'object') return candidate;
    }
  }
  const stack = [state];
  while (stack.length) {
    const current = stack.pop();
    if (!current || typeof current !== 'object') continue;
    if (
      (current.noteId === noteId || current.note_id === noteId || current.id === noteId)
      && (typeof current.desc === 'string' || typeof current.title === 'string')
    ) {
      return current;
    }
    for (const value of Object.values(current)) {
      if (value && typeof value === 'object') stack.push(value);
    }
  }
  return null;
}

function xiaohongshuImages(note: any): string[] {
  const list = Array.isArray(note?.imageList) ? note.imageList : [];
  const urls: string[] = list
    .map((image: any) => image?.urlDefault || image?.urlPre || image?.infoList?.[0]?.url || '')
    .map((value: unknown) => String(value || '').trim())
    .filter((value: string) => /^https?:\/\//i.test(value));
  return [...new Set(urls)].slice(0, 12);
}

function xiaohongshuComments(note: any): ResearchComment[] {
  const list = Array.isArray(note?.comments?.list)
    ? note.comments.list
    : Array.isArray(note?.commentList)
      ? note.commentList
      : [];
  return list.slice(0, 30).map((comment: any) => ({
    author: stripMarkup(String(comment?.userInfo?.nickname || comment?.user?.nickname || '')).slice(0, 120),
    text: stripMarkup(String(comment?.content || comment?.text || '')).slice(0, 1_000),
    likes: Number(comment?.likeCount || comment?.likes || 0) || undefined,
    publishedAt: comment?.createTime ? new Date(Number(comment.createTime)).toISOString() : '',
  })).filter((comment: ResearchComment) => !!comment.text);
}

async function readXiaohongshu(
  url: string,
  maxChars: number,
  cookie: string,
  signal?: AbortSignal,
): Promise<ResearchItem> {
  const noteId = xiaohongshuNoteId(url);
  if (!noteId) throw new ResearchError('BAD_INPUT', '无法从链接识别小红书笔记 ID。');
  const response = await fetchText(url, {
    trusted: true,
    signal,
    headers: {
      ...(cookie ? { cookie } : {}),
      referer: 'https://www.xiaohongshu.com/',
      'accept-language': 'zh-CN,zh;q=0.9',
    },
  });
  const state = xiaohongshuInitialState(response.text);
  const note = state ? xiaohongshuNoteFromState(state, noteId) : null;
  if (!note) {
    const loginWall = /登录后查看|扫码登录|登录\/注册/i.test(response.text.slice(0, 200_000));
    if (!cookie || loginWall) {
      throw new ResearchError(
        'AUTH_REQUIRED',
        '该小红书内容需要登录，请先在联网调研中连接小红书账号。',
        '保存小红书 Cookie 后会加密存放，模型无法读取。',
      );
    }
    throw new ResearchError('UPSTREAM_BROKEN', '小红书页面结构发生变化，暂时无法解析笔记。', '可尝试重新连接账号或打开原始链接。');
  }
  const images = xiaohongshuImages(note);
  const comments = xiaohongshuComments(note);
  const tags = (Array.isArray(note?.tagList) ? note.tagList : [])
    .map((tag: any) => String(tag?.name || tag || '').replace(/^#/, '').trim())
    .filter(Boolean);
  const body = String(note?.desc || note?.description || note?.title || '').trim();
  const lines = [
    body,
    tags.length ? `标签：${tags.map((tag: string) => `#${tag}`).join(' ')}` : '',
    images.length ? `图片：${images.length} 张` : '',
    comments.length
      ? `公开评论：\n${comments.map((comment) => `- ${comment.author || '匿名用户'}：${comment.text}${comment.likes ? `（${comment.likes} 赞）` : ''}`).join('\n')}`
      : '公开评论：当前页面未返回可读评论。',
  ].filter(Boolean);
  const item = webItem(
    String(note?.title || '小红书笔记'),
    url,
    lines.join('\n\n'),
    'xiaohongshu',
    String(note?.user?.nickname || note?.user?.name || ''),
    note?.time ? new Date(Number(note.time)).toISOString() : '',
    maxChars,
  );
  return {
    ...item,
    images,
    comments,
    warnings: comments.length ? [] : ['公开评论为空；平台可能要求登录后继续加载。'],
  };
}

export async function readResearch(
  input: { url: unknown; maxChars?: unknown; transcriptOnly?: unknown; sourceId?: unknown },
  signal?: AbortSignal,
  options: ResearchCallOptions = {},
): Promise<ResearchReadResult> {
  const action: ResearchAction = input.transcriptOnly === true ? 'transcript' : 'read';
  const budget = (options.guard || researchCallGuard).consume(action, options.scope);
  const url = await validateResearchUrl(input.url);
  const maxChars = Math.max(500, Math.min(RESEARCH_LIMITS.maxReadChars, Number(input.maxChars) || 12_000));
  const host = new URL(url).hostname.toLowerCase();
  const transcriptOnly = input.transcriptOnly === true;
  const requestedSourceId = String(input.sourceId || '').trim().toUpperCase();
  const sourceId = /^S\d+$/.test(requestedSourceId) ? requestedSourceId : '';
  let item: ResearchItem;
  if (host === 'bilibili.com' || host.endsWith('.bilibili.com') || host === 'b23.tv') {
    item = await readBilibili(url, maxChars, transcriptOnly, signal);
  } else if (host === 'github.com' || host === 'www.github.com') {
    if (transcriptOnly) throw new ResearchError('UNSUPPORTED', 'GitHub 链接不支持字幕转写。');
    item = await readGithub(url, maxChars, signal);
  } else if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be') {
    item = await readYoutube(url, maxChars, transcriptOnly, signal);
  } else if (host === 'xiaohongshu.com' || host.endsWith('.xiaohongshu.com')) {
    if (transcriptOnly) throw new ResearchError('UNSUPPORTED', '小红书链接不支持字幕读取。');
    item = await readXiaohongshu(url, maxChars, String(options.auth?.xiaohongshuCookie || ''), signal);
  } else {
    if (transcriptOnly) throw new ResearchError('UNSUPPORTED', '首版仅支持 B 站与 YouTube 公开字幕读取。');
    const response = await fetchText(url, { signal });
    if (response.contentType.includes('application/json')) {
      item = webItem(url, response.url, JSON.stringify(JSON.parse(response.text), null, 2), 'web', '', '', maxChars);
    } else {
      item = extractReadableHtml(response.text, response.url, maxChars);
    }
  }
  item = { ...item, sourceId };
  return {
    ok: true,
    url,
    sourceId,
    items: [item],
    budget: { ...budget, maxChars },
  };
}
