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
  parseGameAnalysis,
  parseRosterAdvice,
  type PageGameAnalysis,
  type RosterAdvice,
} from '@yan-zhi/shared';
import { chatViaRow } from './llm-call.js';
import { loadModelRow } from './model-row.js';
import { createLogger } from './logger.js';

const logger = createLogger('page-game-analyzer');

const CACHE_DIR = '.yanzhi-game';
const ANALYSIS_TTL_MS = 24 * 60 * 60 * 1000; // 24 小时内同站复用分析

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

function cachePath(workspaceDir: string, host: string, kind: 'analysis' | 'roster'): string {
  const dir = path.join(String(workspaceDir || ''), CACHE_DIR);
  return path.join(dir, `${safeHostKey(host)}.${kind}.json`);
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
  workspaceDir?: string;
  force?: boolean;
}

/** 分析一个网页游戏；同站 24h 内命中缓存直接返回（除非 force）。 */
export async function analyzeGame(input: AnalyzeInput): Promise<{ ok: boolean; analysis?: PageGameAnalysis; cached?: boolean; error?: string }> {
  const workspace = String(input.workspaceDir || '');
  const file = workspace ? cachePath(workspace, input.host, 'analysis') : '';
  if (!input.force && file) {
    const cached = readCache<PageGameAnalysis>(file, ANALYSIS_TTL_MS);
    if (cached) return { ok: true, analysis: cached, cached: true };
  }
  const row = loadModelRow(input.userId, input.platformId, input.modelId);
  if (!row) return { ok: false, error: '模型未配置或已失效，请先在设置里选择平台与模型' };

  try {
    const prompt = buildGameAnalysisPrompt(input.pageText, input.url);
    const { content } = await chatViaRow(row, [{ role: 'user', content: prompt }], { maxTokens: 2000 });
    const analysis = parseGameAnalysis(content, input.host);
    if (!analysis) {
      return { ok: false, error: '模型没有返回可识别的分析结果，请重试或换一个模型' };
    }
    if (file) writeCache(file, analysis);
    return { ok: true, analysis };
  } catch (e: any) {
    logger.warn('分析游戏失败', e?.message || e);
    return { ok: false, error: `分析失败：${e?.message || e}` };
  }
}

export interface RosterInput extends AnalyzeInput {
  rosterText: string;
}

/** 阵容/英雄搭配建议；按 host 缓存。 */
export async function adviseRoster(input: RosterInput): Promise<{ ok: boolean; advice?: RosterAdvice; cached?: boolean; error?: string }> {
  const workspace = String(input.workspaceDir || '');
  const file = workspace ? cachePath(workspace, `${input.host}.roster-key`, 'roster') : '';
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
