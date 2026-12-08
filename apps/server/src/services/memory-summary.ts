// 记忆地图摘要生成：为每个主题节点产出 L0 一句话摘要与 L1 概览。
// 复用记忆整理（Dreaming）的同一模型与统一调用出口 chatViaRow，不新增配置、不新增 provider。
// 生成失败保留旧摘要；摘要只在节点变更累计到阈值或手动触发时重建。
import { estimateTokens } from '@yan-zhi/shared';
import { db } from '../db.js';
import { createLogger } from './logger.js';
import { embedText } from './ollama-embed.js';
import { callModel, findDefaultModel } from './memory-llm.js';
import { bumpMemoryCache } from './memory-service.js';
import { getMemoryNode, updateNodeSummary, type MemoryNodeRow, type SummaryUpdate } from './memory-map.js';

const logger = createLogger('memory-summary');

export const L0_MAX_TOKENS = 120;
export const L1_MAX_TOKENS = 500;
export const REBUILD_THRESHOLD = 3;

type CallFn = (messages: Array<{ role: string; content: string }>) => Promise<string>;

/** 按 token 预算裁剪文本：优先整句，超长时按字符硬切。 */
export function trimToTokens(text: string, maxTokens: number): string {
  const clean = String(text || '').trim();
  if (!clean || estimateTokens(clean) <= maxTokens) return clean;
  const sentences = clean.split(/(?<=[。！？；.!?;])/).filter(Boolean);
  const out: string[] = [];
  let used = 0;
  for (const s of sentences) {
    const t = estimateTokens(s);
    if (used + t > maxTokens) break;
    out.push(s);
    used += t;
  }
  let result = out.join('');
  if (!result) result = clean.slice(0, Math.max(1, Math.floor(maxTokens * 2)));
  while (estimateTokens(result) > maxTokens && result.length > 1) {
    result = result.slice(0, -1);
  }
  return result.trim();
}

function parseSummary(raw: string): { abstract: string; overview: string } | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1));
    if (typeof parsed?.abstract !== 'string' || typeof parsed?.overview !== 'string') return null;
    if (!parsed.abstract.trim() || !parsed.overview.trim()) return null;
    return { abstract: parsed.abstract.trim(), overview: parsed.overview.trim() };
  } catch { return null; }
}

/**
 * 生成 L0/L1。call 可注入（测试用）；生产由 refreshNodeSummary 传统一调用出口。
 * 解析失败重试一次；两次都失败返回 null，调用方保留旧摘要。
 */
export async function buildNodeSummary(
  title: string,
  items: string[],
  call: CallFn,
): Promise<SummaryUpdate | null> {
  const clean = items.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 40).map((s) => s.slice(0, 400));
  if (!clean.length) return null;
  const system = '你是记忆地图摘要器。把主题下若干条记忆整理为两层摘要，只输出 JSON，不要 Markdown 或解释。'
    + 'abstract 是一句话（≤60字），用于快速判断是否相关；overview 用 2-4 句说明这个主题包含什么、什么时候该读。';
  const user = `主题：${title}\n\n记忆条目：\n${clean.map((s, i) => `${i + 1}. ${s}`).join('\n')}`;
  let parsed = parseSummary(await call([
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]));
  if (!parsed) {
    parsed = parseSummary(await call([
      { role: 'system', content: system },
      { role: 'user', content: `${user}\n\n上次输出无法解析。只输出 {\"abstract\":\"...\",\"overview\":\"...\"}。` },
    ]));
  }
  if (!parsed) return null;
  return {
    abstract: trimToTokens(parsed.abstract, L0_MAX_TOKENS),
    overview: trimToTokens(parsed.overview, L1_MAX_TOKENS),
    vector: null,
  };
}

/** 节点下记忆在摘要生成后新增到阈值才需要重建。 */
export function shouldRebuild(userId: string, node: MemoryNodeRow, threshold = REBUILD_THRESHOLD): boolean {
  if (!node.abstract || !node.overview) return true;
  const row = db.prepare(
    'SELECT COUNT(*) AS n FROM memory WHERE user_id = ? AND node_id = ? AND created_at > ?',
  ).get(userId, node.id, node.updated_at) as any;
  return Number(row?.n || 0) >= threshold;
}

/** 生产入口：用记忆整理同款模型重建摘要，并同步摘要向量与缓存失效。失败只 warn。 */
export async function refreshNodeSummary(userId: string, nodeId: string, call?: CallFn): Promise<SummaryUpdate | null> {
  const node = getMemoryNode(nodeId, userId);
  if (!node) return null;
  const rows = db.prepare(
    `SELECT content FROM memory WHERE user_id = ? AND node_id = ? AND COALESCE(status,'active') = 'active'
     ORDER BY last_used_at DESC LIMIT 40`,
  ).all(userId, nodeId) as Array<{ content: string }>;
  if (!rows.length) return null;
  const invoke = call || (async (messages) => {
    const model = findDefaultModel(userId);
    if (!model) throw new Error('没有可用的记忆摘要模型');
    return callModel(model, messages);
  });
  let summary: SummaryUpdate | null = null;
  try {
    summary = await buildNodeSummary(node.title, rows.map((r) => r.content), invoke);
  } catch (e: any) {
    logger.warn('[memory-summary] 摘要生成失败，保留旧值:', e?.message || e);
    return null;
  }
  if (!summary) {
    logger.warn('[memory-summary] 摘要输出无法解析，保留旧值:', node.id);
    return null;
  }
  try {
    summary.vector = await embedText(`${node.title}\n${summary.abstract}\n${summary.overview}`).catch(() => null);
    updateNodeSummary(nodeId, userId, summary);
    bumpMemoryCache(userId);
  } catch (e: any) {
    logger.warn('[memory-summary] 摘要落库失败:', e?.message || e);
  }
  return summary;
}
