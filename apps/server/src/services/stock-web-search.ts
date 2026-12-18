// 股票分析联网检索：优先东方财富新闻搜索（财经相关性高、JSON 稳定），
// 失败时回退项目统一 SearchBackend。联网失败不阻断研判，返回明确状态。
import { getSearchBackendWithFallback } from '../mcp/search-backend.js';
import { createLogger } from './logger.js';
import type { AnalysisWebSearch, AnalysisWebSource } from './sentiment-analysis.js';

const logger = createLogger('sentiment-web-search');
const EASTMONEY_SEARCH_API = 'https://search-api-web.eastmoney.com/search/jsonp';

export interface StockWebSearchInput {
  name: string;
  stockName?: string | null;
  stockCode: string;
}

function stripHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function validHttpUrl(value: unknown): string {
  try {
    const url = new URL(String(value || ''));
    return /^https?:$/.test(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

/** 去掉港股/A股常见的 -W/-SW/-R 等证券后缀，避免搜索词过窄。 */
export function buildStockWebSearchQuery(input: StockWebSearchInput): string {
  const securityName = String(input.stockName || input.name || '')
    .replace(/[-－](?:W|WR|SW|R|S|B|USD)$/i, '')
    .trim();
  const coreName = String(input.name || '').trim();
  const codeNumber = String(input.stockCode || '').replace(/^(?:sh|sz|hk|us)/i, '').trim();
  const name = securityName || coreName;
  return [name, codeNumber].filter(Boolean).join(' ').trim();
}

/** 东方财富 JSONP 搜索响应 → 结构化联网资料（纯函数，便于单测）。 */
export function parseEastmoneyNewsSearch(payload: string, limit = 6): AnalysisWebSource[] {
  const raw = String(payload || '').trim();
  const start = raw.indexOf('(');
  const end = raw.lastIndexOf(')');
  const jsonText = start >= 0 && end > start ? raw.slice(start + 1, end) : raw;
  const parsed = JSON.parse(jsonText) as {
    result?: { cmsArticleWebOld?: Array<Record<string, unknown>> };
  };
  const rows = Array.isArray(parsed?.result?.cmsArticleWebOld)
    ? parsed.result!.cmsArticleWebOld!
    : [];
  const out: AnalysisWebSource[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const title = stripHtml(row.title).slice(0, 240);
    const url = validHttpUrl(row.url);
    if (!title || !url || seen.has(url)) continue;
    seen.add(url);
    out.push({
      title,
      url,
      snippet: stripHtml(row.content).slice(0, 360),
      source: stripHtml(row.mediaName) || '东方财富',
      publishedAt: stripHtml(row.date).slice(0, 40),
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function searchEastmoney(query: string, limit: number): Promise<AnalysisWebSource[]> {
  const param = {
    uid: '',
    keyword: query,
    type: ['cmsArticleWebOld'],
    client: 'web',
    clientType: 'web',
    clientVersion: 'curr',
    param: {
      cmsArticleWebOld: {
        searchScope: 'default',
        sort: 'time',
        pageIndex: 1,
        pageSize: Math.min(Math.max(limit * 2, 8), 12),
        preTag: '',
        postTag: '',
      },
    },
  };
  const url = `${EASTMONEY_SEARCH_API}?cb=jQuery&param=${encodeURIComponent(JSON.stringify(param))}`;
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36',
      Accept: 'application/javascript,application/json,text/plain,*/*',
      Referer: 'https://so.eastmoney.com/',
    },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`东方财富搜索返回 HTTP ${response.status}`);
  return parseEastmoneyNewsSearch(await response.text(), limit);
}

function sourceFromUrl(url: string, fallback: string): string {
  try { return new URL(url).hostname.replace(/^www\./, '') || fallback; } catch { return fallback; }
}

/** 联网查询股票最新资讯；失败时返回 unavailable，由上层继续做规则/模型研判。 */
export async function searchStockWebContext(input: StockWebSearchInput): Promise<AnalysisWebSearch> {
  const query = buildStockWebSearchQuery(input);
  const fetchedAt = Date.now();
  if (!query) return { query, status: 'unavailable', results: [], fetchedAt };

  let hadSuccessfulResponse = false;
  try {
    const results = await searchEastmoney(query, 6);
    hadSuccessfulResponse = true;
    if (results.length) return { query, status: 'ok', results, fetchedAt };
  } catch (error) {
    logger.warn(`东方财富检索失败 ${query}: ${error instanceof Error ? error.message : String(error)}`);
  }

  try {
    const backend = await getSearchBackendWithFallback();
    const raw = await backend.search(query, 6, 'month');
    hadSuccessfulResponse = true;
    const seen = new Set<string>();
    const results: AnalysisWebSource[] = [];
    for (const item of raw) {
      const url = validHttpUrl(item.url);
      const title = stripHtml(item.title).slice(0, 240);
      if (!url || !title || seen.has(url)) continue;
      seen.add(url);
      results.push({
        title,
        url,
        snippet: stripHtml(item.snippet).slice(0, 360),
        source: sourceFromUrl(url, '联网搜索'),
        publishedAt: '',
      });
      if (results.length >= 6) break;
    }
    if (results.length) return { query, status: 'ok', results, fetchedAt };
  } catch (error) {
    logger.warn(`通用联网检索失败 ${query}: ${error instanceof Error ? error.message : String(error)}`);
  }

  return {
    query,
    status: hadSuccessfulResponse ? 'empty' : 'unavailable',
    results: [],
    fetchedAt,
  };
}
