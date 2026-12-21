// web_search 后端集合 —— 纯 API 实现，不开浏览器（对齐豆包）。
//
// 设计原则：web_search 本来就不应该开浏览器。搜索是 API 调用，不是浏览器自动化。
// 默认 DuckDuckGo（纯 fetch 零依赖）→ Bing API（YANZHI_BING_API_KEY）→ 外部 endpoint（YANZHI_SEARCH_ENDPOINT）。
// 三者都是 HTTP fetch，零浏览器依赖，不会出现 Target.createTarget / chromium 未安装等问题。
//
// PlaywrightSearchBackend 已删除：抓搜索引擎结果页 DOM 是错误路径，反爬/验证码/改版都会崩，
// 且依赖宿主机 chromium 安装。需要 Bing/Baidu 结果请用 Bing API（YANZHI_BING_API_KEY）。
import { FetchSearchBackend, DuckDuckGoSearchBackend, BingApiSearchBackend, type SearchBackend, type SearchResult, type SearchSummarizer } from '@yan-zhi/core';
import { DEFAULT_CONTEXT_WINDOW } from '../constants.js';
import { createLogger } from '../services/logger.js';
const logger = createLogger('search-backend');

// Re-export 给 server 测试用（避免测试里 import @yan-zhi/core 后 instanceof 比对失败）
export { FetchSearchBackend, DuckDuckGoSearchBackend, BingApiSearchBackend };
export type { SearchBackend, SearchResult };

// TimeRange 内联定义（避免 core 构建产物未更新导致 import 失败）
type TimeRange = 'day' | 'week' | 'month' | 'year' | 'recent';

/**
 * 降级链 SearchBackend：依次尝试 primary → fallbacks，任一成功即用，全部失败抛聚合错误。
 */
/**
 * 百度网页搜索后端（免密钥，2026-12-20 新增）。
 *
 * ★ 为什么必须补这一条：本机实测 `html.duckduckgo.com` **直接超时**，而链上其它后端
 *   都要密钥/外部配置（YANZHI_BING_API_KEY / YANZHI_SEARCH_ENDPOINT），于是
 *   `getSearchBackendWithFallback()` 抛「web_search 后端全部不可用」——
 *   内置浏览器的"联网查资料"等于全废（用户报的"游戏啥都分析不了"第二根因）。
 *   百度对中文游戏名/攻略的召回也明显好于 DDG，正是这个场景该用的源。
 * ★ 只做纯 HTTP + 容错解析，不依赖 Playwright；解析函数单独导出以便真跑测试。
 */
export function parseBaiduHtml(html: string, limit: number): SearchResult[] {
  const out: SearchResult[] = [];
  const seen = new Set<string>();
  // 标题：百度结果块里 <h3 ...><a href="..." ...>标题</a></h3>（class 名常年变，只锚 h3>a）
  const headRe = /<h3[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/h3>/gi;
  for (const m of [...String(html || '').matchAll(headRe)]) {
    if (out.length >= limit) break;
    const url = decodeEntities(m[1]).trim();
    const title = stripTags(decodeEntities(m[2])).replace(/\s+/g, ' ').trim();
    if (!title || !/^https?:\/\//i.test(url)) continue;
    // 丢掉百度搜索页自身的链接（跳转壳 /link?url= 是有效结果，保留）
    if (/^https?:\/\/[^/]*baidu\.com\/s\?/i.test(url)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    const idx = (m.index || 0) + m[0].length;
    const tail = String(html || '').slice(idx, idx + 900);
    // 摘要 class 名在百度各版本里飘忽（c-abstract / content-right_8Zs40 / c-color-text …），
    // 匹配不到就退而取结果块后的一段纯文本 —— 有摘要比没有对模型有用得多。
    const snipRe = /class="[^"]*(?:c-abstract|content-right|c-color-text|c-span-last)[^"]*"[^>]*>([\s\S]*?)<\/(?:span|div|p)>/i;
    const sm = tail.match(snipRe);
    const fallback = stripTags(tail).replace(/\s+/g, ' ').trim().slice(0, 220);
    const picked = (sm ? stripTags(decodeEntities(sm[1])).replace(/\s+/g, ' ').trim() : '') || fallback;
    // 兜底文本可能是脚本/JSON 残片，含这些特征的一律丢弃（宁可不给摘要，也别喂垃圾给模型）
    const junk = /^[{<[]|s-data|function\s*\(|"summaryData"/i.test(picked);
    const snippet = junk ? '' : decodeEntities(picked).slice(0, 300);
    out.push({ title, url, snippet });
  }
  return out;
}

function stripTags(s: string): string {
  return String(s || '')
    // 先去掉脚本/样式/内联 JSON 数据块，否则"纯文本"里会混进 <!--s-data:{...}--> 这种垃圾
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]*>/g, '');
}
function decodeEntities(s: string): string {
  // 百度把 &nbsp; 二次转义成 &amp;nbsp;，所以解一遍后还要再清一次命名实体
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&nbsp;/gi, ' ').replace(/&#(\d+);/g, (_m, d) => String.fromCharCode(Number(d) || 32))
    .replace(/\s+/g, ' ');
}

export class BaiduSearchBackend implements SearchBackend {
  constructor(private defaultMaxResults = 5) {}

  async search(query: string, maxResults: number): Promise<SearchResult[]> {
    const limit = Math.min(maxResults || this.defaultMaxResults, 10);
    const url = `https://www.baidu.com/s?wd=${encodeURIComponent(String(query || '').trim())}&rn=${limit + 2}`;
    const res = await fetch(url, {
      redirect: 'follow',                 // 百度对无 cookie 请求会 302，必须跟随
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
      // 挂死会拖慢整条分析链：12s 放弃，交给下一级后端（Fallback 会记录原因）
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) throw new Error(`百度返回 HTTP ${res.status}`);
    const html = await res.text();
    // 抓取型后端必须能区分"没结果"与"被风控"：后者要显式说清，否则用户只看到"解析为空"，
    // 排查方向完全错（实测连查几次就返回 3KB 的《安全验证码-独立验证》页）。
    if (html.length < 20000 && /安全验证|独立验证|验证码/.test(html)) {
      throw new Error('百度触发安全验证（请求过密），已跳过该后端');
    }
    const results = parseBaiduHtml(html, limit);
    if (!results.length) throw new Error('百度结果解析为空（页面结构变更或被风控拦截）');
    return results;
  }
}

/**
 * 必应网页搜索后端（免密钥，2026-12-20）。
 * ★ 与百度并列而不是替代：两家都是抓取型，单家随时会被验证码掐掉；
 *   多一级冗余才能让"联网查资料"不至于整体不可用（本机实测：百度连查即触发安全验证）。
 */
export function parseBingHtml(html: string, limit: number): SearchResult[] {
  const out: SearchResult[] = [];
  const seen = new Set<string>();
  const re = /<li class="b_algo[\s\S]*?<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<p[^>]*>([\s\S]*?)<\/p>|)/gi;
  for (const m of [...String(html || '').matchAll(re)]) {
    if (out.length >= limit) break;
    const url = decodeEntities(m[1]).trim();
    const title = stripTags(decodeEntities(m[2])).replace(/\s+/g, ' ').trim();
    if (!title || !/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    const snippet = decodeEntities(stripTags(m[3] || '')).replace(/\s+/g, ' ').trim().slice(0, 300);
    out.push({ title, url, snippet });
  }
  return out;
}

export class BingHtmlSearchBackend implements SearchBackend {
  constructor(private defaultMaxResults = 5) {}

  async search(query: string, maxResults: number): Promise<SearchResult[]> {
    const limit = Math.min(maxResults || this.defaultMaxResults, 10);
    const res = await fetch(`https://www.bing.com/search?q=${encodeURIComponent(String(query || '').trim())}&count=${limit + 2}`, {
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) throw new Error(`必应返回 HTTP ${res.status}`);
    const results = parseBingHtml(await res.text(), limit);
    if (!results.length) throw new Error('必应结果解析为空（页面结构变更或被风控拦截）');
    return results;
  }
}

export class FallbackSearchBackend implements SearchBackend {
  constructor(private chain: Array<{ name: string; backend: SearchBackend }>) {}

  async search(query: string, maxResults: number, timeRange?: any): Promise<SearchResult[]> {
    const errors: string[] = [];
    for (const { name, backend } of this.chain) {
      try {
        const results = await backend.search(query, maxResults, timeRange);
        if (results && results.length > 0) return results;
        errors.push(`${name}: 空结果`);
      } catch (e: any) {
        errors.push(`${name}: ${e?.message || String(e)}`);
      }
    }
    throw new Error(
      `web_search 后端全部不可用：\n${errors.map((e) => `  - ${e}`).join('\n')}\n` +
        `建议：\n` +
        `  1. 配置 Bing Search API：YANZHI_BING_API_KEY=<your-key>（https://www.microsoft.com/en-us/bing/apis/bing-web-search-api）\n` +
        `  2. 或配置外部搜索 API：YANZHI_SEARCH_ENDPOINT=https://your-search-api?q={query}\n` +
        `  3. 或确认网络可达 html.duckduckgo.com`,
    );
  }
}

/**
 * 解析 web_search 后端（同步版本，保留向后兼容）：
 * - 默认 DuckDuckGo（纯 fetch 零依赖，不开浏览器）
 * - duckduckgo → DuckDuckGo HTML 端点（零依赖）
 * - endpoint=<URL> → 外部 API（带占位符 {query}/{maxResults}/{timeRange}）
 *
 * 注意：bing/baidu 引擎已移除（PlaywrightSearchBackend 已删）。需要 Bing 结果请用 Bing API。
 */
export function resolveSearchBackend(): SearchBackend {
  const engine = (process.env.YANZHI_SEARCH_ENGINE || '').toLowerCase();
  if (engine === 'duckduckgo') {
    return new DuckDuckGoSearchBackend();
  }
  const endpoint = process.env.YANZHI_SEARCH_ENDPOINT;
  if (endpoint) {
    return new FetchSearchBackend({
      endpoint,
      extractResults: (data: unknown) => (data as { results?: Array<{ title?: string; url?: string; snippet?: string }> })?.results?.map((r) => ({
        title: r.title || '',
        url: r.url || '',
        snippet: r.snippet || '',
      })) || [],
    });
  }
  // 默认：DuckDuckGo（零依赖纯 fetch，不开浏览器，对齐豆包）
  return new DuckDuckGoSearchBackend();
}

/**
 * 构造降级链 SearchBackend（不探测，运行时 FallbackSearchBackend 依次试错）：
 * - 默认（未配置）：DuckDuckGo → BingApi(若有 key) → ExternalEndpoint(若有)
 * - engine=duckduckgo → DuckDuckGo
 * - engine=bing/baidu/sogou/auto/multi → 已废弃，回退到默认链（Bing API 优先于 DuckDuckGo）
 *
 * web_search 永远不开浏览器。PlaywrightSearchBackend 已删除。
 */
export async function resolveSearchBackendWithFallback(): Promise<SearchBackend> {
  const engine = (process.env.YANZHI_SEARCH_ENGINE || '').toLowerCase();
  const endpoint = process.env.YANZHI_SEARCH_ENDPOINT;
  const bingApiKey = process.env.YANZHI_BING_API_KEY;
  const chain: Array<{ name: string; backend: SearchBackend }> = [];

  // 1) 用户显式配置 duckduckgo
  if (engine === 'duckduckgo') {
    chain.push({ name: 'DuckDuckGo', backend: new DuckDuckGoSearchBackend() });
  }

  // 2) Bing API（零浏览器依赖，对齐豆包搜索 API 路径）
  if (bingApiKey) {
    chain.push({ name: 'BingApi', backend: new BingApiSearchBackend(bingApiKey) });
  }

  // 3) 外部 endpoint
  if (endpoint) {
    chain.push({
      name: `ExternalEndpoint(${endpoint.slice(0, 40)})`,
      backend: new FetchSearchBackend({
        endpoint,
        extractResults: (data: unknown) => (data as { results?: Array<{ title?: string; url?: string; snippet?: string }> })?.results?.map((r) => ({
          title: r.title || '',
          url: r.url || '',
          snippet: r.snippet || '',
        })) || [],
      }),
    });
  }

  // 4) 免密钥网页抓取双源（百度 + 必应）：本机实测 DuckDuckGo 直接超时，而两家任一随时可能
  //    触发验证码，所以并列两级而不是只挂一家。
  chain.push({ name: 'BaiduHtml', backend: new BaiduSearchBackend() });
  chain.push({ name: 'BingHtml', backend: new BingHtmlSearchBackend() });

  // 5) DuckDuckGo 兜底（若未显式配置且无 Bing API key）
  if (!chain.find((c) => c.name === 'DuckDuckGo')) {
    chain.push({ name: 'DuckDuckGo', backend: new DuckDuckGoSearchBackend() });
  }

  // bing/sogou/auto/multi 引擎已废弃（PlaywrightSearchBackend 已删）；baidu 现在由
  // BaiduSearchBackend（纯 HTTP 免密钥）真实支持，无需浏览器。
  if (engine && engine !== 'duckduckgo' && engine !== 'bingapi' && engine !== 'baidu') {
    logger.warn(`[search] YANZHI_SEARCH_ENGINE=${engine} 已废弃（PlaywrightSearchBackend 已删，web_search 不再开浏览器），回退到 API 降级链`);
  }

  return new FallbackSearchBackend(chain);
}

/**
 * 单例：异步等待降级链解析完成后返回 backend。
 */
let _fallbackBackend: SearchBackend | null = null;
let _fallbackPromise: Promise<SearchBackend> | null = null;
export async function getSearchBackendWithFallback(): Promise<SearchBackend> {
  if (_fallbackBackend) return _fallbackBackend;
  if (!_fallbackPromise) {
    _fallbackPromise = resolveSearchBackendWithFallback().then((b) => {
      _fallbackBackend = b;
      return b;
    });
  }
  return _fallbackPromise;
}

/** 同步单例（保留向后兼容） */
let _searchBackend: SearchBackend | null = null;
export function getSearchBackend(): SearchBackend {
  if (!_searchBackend) _searchBackend = resolveSearchBackend();
  return _searchBackend;
}

/**
 * 同步获取降级链 backend：优先返回已异步解析缓存的 fallback backend，
 * 未就绪时回退到 getSearchBackend()（默认 DuckDuckGo，不开浏览器）。
 */
export function getSearchBackendSync(): SearchBackend {
  return _fallbackBackend || getSearchBackend();
}

// ===== Layer 3：LLM 结果总结 =====
// 挑便宜快速模型（flash/mini/haiku/lite/free 优先，否则第一个 llm 模型）做单轮总结。
// 一切失败（无模型/无平台/调用失败）返回 null，web_search 静默退回原始结果列表。
const CHEAP_MODEL_RE = /flash|mini|haiku|lite|free|turbo/i;

/** 抽取为纯函数便于测试：从模型行列表挑出总结用模型 */
export function pickSummarizerModel(models: Array<{ model_id?: string; alias?: string }>): number {
  const idx = models.findIndex((m) => CHEAP_MODEL_RE.test(m.model_id || '') || CHEAP_MODEL_RE.test(m.alias || ''));
  return idx >= 0 ? idx : 0;
}

export function createLlmSummarizer(): SearchSummarizer {
  return async (query, results) => {
    try {
      const [{ db }, { LlmClient }] = await Promise.all([import('../db.js'), import('@yan-zhi/core')]);
      const models = db.prepare("SELECT id, platform_id, model_id, alias FROM model WHERE type = 'llm' OR type IS NULL").all() as any[];
      if (models.length === 0) return null;
      const picked = models[pickSummarizerModel(models)];
      const prow = db.prepare('SELECT * FROM platform WHERE id = ?').get(picked.platform_id) as any;
      if (!prow?.api_url) return null;

      const platform = {
        id: prow.id,
        name: prow.name,
        protocol: prow.protocol || 'openai',
        apiUrl: prow.api_url,
        headers: (() => { try { return JSON.parse(prow.headers_json || '{}'); } catch { return {}; } })(),
      };
      const model = {
        id: picked.id,
        platformId: picked.platform_id,
        modelId: picked.model_id,
        alias: picked.alias,
        type: 'llm',
        contextWindow: DEFAULT_CONTEXT_WINDOW,
        capabilities: [],
      };
      const client = new LlmClient(platform as any, model as any);

      const list = results.slice(0, 5)
        .map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${(r.snippet || '').slice(0, 300)}`)
        .join('\n');
      const messages = [
        { id: 'sys', conversationId: '', role: 'system' as const, content: '你是搜索结果摘要助手。只基于给定结果输出简明中文摘要，不编造结果里没有的信息。', createdAt: 0 },
        {
          id: 'u', conversationId: '', role: 'user' as const, createdAt: 0,
          content: `搜索词：${query}\n\n结果列表：\n${list}\n\n请输出：每条结果用一句话概括内容要点（保持编号）；最后一行以「总体结论：」开头给一句综合判断。`,
        },
      ];
      const out = await client.chat(messages as any, { maxTokens: 500 });
      const text = String(out?.delta?.content || '').trim();
      return text || null;
    } catch {
      return null;
    }
  };
}
