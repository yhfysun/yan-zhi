/**
 * 网页游戏分析服务（2026-12-13）。
 *
 * 用 LLM 把「页面可见文本」分析成结构化卡片（PageGameAnalysis）/ 阵容建议（RosterAdvice），
 * 并按 host 缓存到数据目录（同站二次命中不重复烧 token）。
 * ★ 纯解析逻辑在 @yan-zhi/shared 的 page-game-analysis.ts，本服务只负责：取模型 → 拼提示词 → 调 LLM → 解析 → 落盘。
 * ★ 调用方（页面对话面板）传 workspaceDir，产物落在 <workspaceDir>/.yanzhi-game/<safeHost>.json。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  buildGameAnalysisPrompt,
  buildRosterPrompt,
  identifyGame,
  filterRelevantSources,
  normalizeSources,
  parseGameAnalysis,
  parseRosterAdvice,
  type GameIdentity,
  type GameSource,
  type PageGameAnalysis,
  type RosterAdvice,
} from '@yan-zhi/shared';
import { chatViaRow } from './llm-call.js';
import { loadModelRow } from './model-row.js';
import { createLogger } from './logger.js';

const logger = createLogger('page-game-analyzer');

const CACHE_DIR = '.yanzhi-game';
const ANALYSIS_TTL_MS = 24 * 60 * 60 * 1000; // 24 小时内同一游戏复用分析

/**
 * 缓存键（2026-12-20 修硬 bug）。
 * ★ 旧实现按 **host** 缓存：`wanyiwan.top/game/A` 与 `/game/B` 是两款不同游戏，
 *   却命中同一份分析结果 —— 用户看到的"分析不对/分析不出来"有一部分就是这个。
 *   现在键 = host + 游戏身份（识别到的名字或 URL slug），不同游戏互不污染。
 */
export function cacheKeyFor(host: string, identity?: GameIdentity, url = ''): string {
  const slug = (identity?.name || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5_-]/g, '').slice(0, 60);
  let pathHint = '';
  try { pathHint = new URL(url).pathname.replace(/[^a-zA-Z0-9/_-]/g, '').slice(-40); } catch { /* 非法 URL */ }
  return `${safeHostKey(host)}__${slug || pathHint.replace(/\//g, '_') || 'root'}`;
}

/** host → 安全文件名（拒绝路径穿越，只留 host 合法字符）。 */
export function safeHostKey(host: string): string {
  // ★ 先按 host 取 hostname（有 URL 时），再只保留 [a-z0-9.-]；
  //   关键：去掉开头的点（防 '..' / '...' 这种相对路径穿越），并把连续点折叠成单个点。
  let raw = String(host || '').toLowerCase().trim();
  try { raw = new URL(raw).hostname.toLowerCase(); } catch { /* 不是 URL，当作裸 host */ }
  const h = raw
    .replace(/[^a-z0-9.-]/g, '')
    .replace(/\.{2,}/g, '.')   // 折叠连续点，杜绝 '..'
    .replace(/^\.+/, '')       // 去掉前导点
    .slice(0, 120);
  return h || 'unknown';
}

function cachePath(workspaceDir: string, key: string, kind: 'analysis' | 'roster'): string {
  const dir = path.join(String(workspaceDir || ''), CACHE_DIR);
  // key 里可能含中文（游戏名），再洗一次文件名安全字符
  const safe = String(key || '').replace(/[^a-zA-Z0-9._\u4e00-\u9fa5-]/g, '_').slice(0, 140) || 'unknown';
  return path.join(dir, `${safe}.${kind}.json`);
}

function readCache<T extends { generatedAt?: number }>(file: string, ttlMs: number): T | null {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (raw?.generatedAt && Date.now() - Number(raw.generatedAt) > ttlMs) return null;
    return raw as T;
  } catch { return null; }
}

function writeCache(file: string, value: unknown): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  } catch (e) { logger.warn('缓存游戏分析失败', (e as Error)?.message); }
}

export interface AnalyzeInput {
  userId: string;
  platformId: string;
  modelId: string;
  url: string;
  host: string;
  pageText: string;
  /** 页面标题（识别游戏名的主信号之一，2026-12-20 新增） */
  title?: string;
  /** 用户手动指定的游戏名（识别错时纠错用，优先级最高） */
  gameName?: string;
  /** 是否联网查资料（默认 true；canvas 小游戏没正文，不联网就是瞎子） */
  useWeb?: boolean;
  workspaceDir?: string;
  force?: boolean;
}

/**
 * 联网查该游戏的公开资料。
 * ★ 复用仓库统一的搜索基座（`getSearchBackendWithFallback`：用户配置 → Playwright →
 *   DuckDuckGo → 外部 endpoint 自动降级），不在这里另写一套爬虫。
 * ★ 任何失败都吞掉返回空数组：没网/搜索后端挂了，分析仍要能基于页面文本继续跑，
 *   不能因为"查不到资料"就整体报错（用户已经因为"啥都分析不了"发过火）。
 */
async function gatherWebSources(name: string, host: string): Promise<GameSource[]> {
  const q = String(name || '').trim();
  if (!q) return [];
  const queries = [
    `"${q}" 小游戏 玩法 攻略`,
    `${q} 新手 资源 养成 建议`,
  ];
  try {
    const { getSearchBackendWithFallback } = await import('../mcp/search-backend.js');
    const backend = await getSearchBackendWithFallback();
    const buckets = await Promise.all(queries.map(qy => backend.search(qy, 5).catch(() => [] as any[])));
    const merged = ([] as any[]).concat(...buckets);
    // 过滤明显不相关的聚合站，避免把"xx小游戏大全"当资料喂给模型
    const junk = /(小游戏大全|游戏大全|下载中心|app下载|破解|私服|bt游戏)/i;
    const cleaned = merged.filter(r => !junk.test(String(r?.title || '') + String(r?.url || '')));
    // ★ 相关性闸：抓取型源（尤其必应）会把「咸鱼之王」召回成「闲鱼」，
    //   不拦住就会让模型顺着垃圾资料编玩法。
    return normalizeSources(filterRelevantSources(q, cleaned), 6);
  } catch (e: any) {
    logger.warn('联网查资料失败（不影响分析）', e?.message || e);
    return [];
  }
}

/** 分析一个网页游戏；按「host + 游戏身份」缓存，24h 内命中直接返回（除非 force）。 */
export async function analyzeGame(input: AnalyzeInput): Promise<{
  ok: boolean; analysis?: PageGameAnalysis; cached?: boolean; sources?: GameSource[]; error?: string; reason?: string;
}> {
  const workspace = String(input.workspaceDir || '');
  // ① 先确定性识别游戏名（不花钱、可解释）
  const identified = identifyGame({ url: input.url, title: input.title, pageText: input.pageText });
  const identity: GameIdentity = String(input.gameName || '').trim()
    ? { name: String(input.gameName).trim(), confidence: 1, evidence: ['用户手动指定'] }
    : identified;
  const key = cacheKeyFor(input.host, identity, input.url);
  const file = workspace ? cachePath(workspace, key, 'analysis') : '';
  if (!input.force && file) {
    const cached = readCache<PageGameAnalysis>(file, ANALYSIS_TTL_MS);
    if (cached) return { ok: true, analysis: cached, cached: true, sources: cached.sources };
  }
  const row = loadModelRow(input.userId, input.platformId, input.modelId);
  if (!row) return { ok: false, error: '模型未配置或已失效，请先在设置里选择平台与模型', reason: 'no-model' };

  // ② 没正文 / 低置信 → 联网补资料（canvas 小游戏的唯一可行路径）
  const thinText = String(input.pageText || '').trim().length < 80;
  let sources: GameSource[] = [];
  if (input.useWeb !== false && identity.name && (thinText || identity.confidence < 0.8)) {
    sources = await gatherWebSources(identity.name, input.host);
  }

  try {
    const prompt = buildGameAnalysisPrompt({
      pageText: input.pageText, url: input.url, title: input.title, identity, webResults: sources,
    });
    const { content } = await chatViaRow(row, [{ role: 'user', content: prompt }], { maxTokens: 2000 });
    const analysis = parseGameAnalysis(content, input.host, identity);
    if (!analysis) {
      // 诚实归因：区分"模型没吐 JSON"与"根本没识别到游戏"，前端才能给对应的下一步
      const noSignal = !identity.name && thinText;
      const peek = String(content || '').replace(/\s+/g, ' ').slice(0, 240);
      return {
        ok: false,
        reason: noSignal ? 'no-identity' : 'empty-parse',
        // ★ 带上模型原文片段：此前"分析不了"完全无从排查（是模型返回空？还是格式不对？），
        //   用户只能干瞪眼。这一小段是排障命门，不是装饰。
        error: noSignal
          ? '这个页面的地址、标题和正文里都认不出游戏名。把游戏名告诉我（或在页面里选中它的名字）我就能查资料分析。'
          : `模型没有返回可解析的 JSON${peek ? `（返回开头：${peek}）` : '（返回为空——该模型可能不支持当前调用方式，换一个模型试试）'}`,
      };
    }
    analysis.sources = sources;
    if (file) writeCache(file, analysis);
    return { ok: true, analysis, sources };
  } catch (e: any) {
    logger.warn('分析游戏失败', e?.message || e);
    return { ok: false, error: `分析失败：${e?.message || e}`, reason: 'llm-error' };
  }
}

export interface RosterInput extends AnalyzeInput {
  rosterText: string;
}

/** 阵容/英雄搭配建议；按 host 缓存。 */
export async function adviseRoster(input: RosterInput): Promise<{ ok: boolean; advice?: RosterAdvice; cached?: boolean; error?: string }> {
  const workspace = String(input.workspaceDir || '');
  const identity = String(input.gameName || '').trim()
    ? { name: String(input.gameName).trim(), confidence: 1, evidence: ['用户手动指定'] }
    : identifyGame({ url: input.url, title: input.title, pageText: input.pageText });
  const file = workspace ? cachePath(workspace, cacheKeyFor(input.host, identity, input.url) + '.roster', 'roster') : '';
  // 阵容缓存键带上 rosterText 指纹，避免换了一批英雄还用旧建议
  const fingerprint = String(input.rosterText || '').slice(0, 500);
  if (file) {
    const cached = readCache<RosterAdvice & { fingerprint?: string }>(file, ANALYSIS_TTL_MS);
    if (cached && cached.fingerprint === fingerprint) return { ok: true, advice: cached, cached: true };
  }
  const row = loadModelRow(input.userId, input.platformId, input.modelId);
  if (!row) return { ok: false, error: '模型未配置或已失效' };

  try {
    const prompt = buildRosterPrompt(input.rosterText, input.pageText);
    const { content } = await chatViaRow(row, [{ role: 'user', content: prompt }], { maxTokens: 2000 });
    const advice = parseRosterAdvice(content, input.host);
    if (!advice) return { ok: false, error: '模型没有返回可识别的阵容建议' };
    if (file) writeCache(file, { ...advice, fingerprint });
    return { ok: true, advice };
  } catch (e: any) {
    logger.warn('阵容分析失败', e?.message || e);
    return { ok: false, error: `阵容分析失败：${e?.message || e}` };
  }
}
