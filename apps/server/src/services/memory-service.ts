// 记忆服务 —— 记忆子系统的单一事实来源：检索/注入/写入/压缩前抢救。
// 参考 OpenClaw（pre-compaction flush、标识符保全）与 Harness（recency×relevancy 检索、token 预算）设计。
// 分层：工作记忆=会话消息；短期记忆=daily/session；长期记忆=agent/profile + Dreaming 提拔。
import type { Message, Platform, Model } from '@yan-zhi/shared';
import { estimateTokens } from '@yan-zhi/shared';
import { LlmClient } from '@yan-zhi/core';
import { createHash, randomUUID } from 'node:crypto';
import { db } from '../db.js';
import * as dbMeta from '../db.js';
import { embedText } from './ollama-embed.js';
import { createLogger } from './logger.js';
import { submitMemoryCandidates, type MemoryCandidateInput } from './memory-candidates.js';
import { verifyMemoryEvidence } from './memory-evidence.js';
import { classifySensitiveMemoryContent, redactSensitiveMemoryData } from './memory-sensitive.js';
import {
  getMemoryMapVersion, getMemoryNode, selectMemoryNodes, type MemoryScope, type MemoryTraceItem,
} from './memory-map.js';
// 压缩前抢救的 todo 分流目标：待办必须进 task_plan（提示词「接力棒」会回注），
// 不能塞 memory 表 —— 见 flushMemoriesBeforeCompression 注释。
import { loadPlanJson, savePlanJson, writeTaskPlanFile, type TaskPlan } from './task-plan-file.js';
const logger = createLogger('memory-service');

// ── 向量工具 ──

export function bytesToVec(b: Uint8Array | Buffer | null): number[] | null {
  if (!b) return null;
  try { return Array.from(new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4)); } catch { return null; }
}
export function vecToBytes(v: number[] | null): Buffer | null {
  if (!v || !v.length) return null;
  return Buffer.from(new Float32Array(v).buffer);
}
export function cosine(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < n; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

function memoryVectorDimension(): number {
  const value = Number((dbMeta as any).MEMORY_VECTOR_DIMENSION);
  return Number.isFinite(value) && value > 0 ? value : 1536;
}

export function memoryVectorEnabled(): boolean {
  return !!(dbMeta as any).hasSqliteVec && (dbMeta as any).hasMemoryVec !== false;
}

export function normalizeMemoryVector(v: number[] | null | undefined): number[] | null {
  if (!v?.length) return null;
  const dim = memoryVectorDimension();
  const out = new Array<number>(dim).fill(0);
  for (let i = 0; i < Math.min(dim, v.length); i++) {
    const n = Number(v[i]);
    out[i] = Number.isFinite(n) ? n : 0;
  }
  return out;
}

function memoryVectorBytes(v: number[] | null | undefined): Buffer | null {
  const normalized = normalizeMemoryVector(v);
  return normalized ? Buffer.from(new Float32Array(normalized).buffer) : null;
}

function syncMemoryVector(
  rowid: number,
  userId: string,
  type: string,
  agentId: string | null,
  metadata: Record<string, any>,
  vec: number[] | null,
): void {
  if (!memoryVectorEnabled() || !vec?.length) return;
  const bytes = memoryVectorBytes(vec);
  if (!bytes) return;
  try {
    db.prepare('DELETE FROM memory_vec WHERE memory_rowid = ?').run(BigInt(rowid));
    db.prepare(
      `INSERT INTO memory_vec
       (memory_rowid, user_id, memory_type, agent_key, conversation_key, embedding)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      BigInt(rowid),
      userId,
      type,
      agentId || '',
      String(metadata.conversationId || ''),
      bytes,
    );
  } catch (e: any) {
    logger.warn('[memory] memory_vec 同步失败，将在下次回填时修复:', e?.message || e);
  }
}

export function removeMemoryVectorByMemoryId(memoryId: string): void {
  if (!memoryVectorEnabled()) return;
  try {
    const row = db.prepare('SELECT rowid FROM memory WHERE id = ?').get(memoryId) as { rowid?: number } | undefined;
    if (row?.rowid !== undefined) {
      db.prepare('DELETE FROM memory_vec WHERE memory_rowid = ?').run(BigInt(row.rowid));
    }
  } catch { /* 索引是派生物，不阻塞正式记忆状态变更 */ }
}

export function syncMemoryVectorByMemoryId(memoryId: string): void {
  if (!memoryVectorEnabled()) return;
  try {
    const row = db.prepare(
      `SELECT rowid, id, user_id, agent_id, embedding, metadata_json, type
       FROM memory WHERE id = ? AND COALESCE(status, 'active') = 'active'`,
    ).get(memoryId) as any;
    if (!row || !row.embedding) return;
    const vec = bytesToVec(row.embedding);
    if (!vec) return;
    let meta: Record<string, any> = {};
    try { meta = JSON.parse(row.metadata_json || '{}'); } catch {}
    const type = (row.type || 'agent') === 'agent' && !row.agent_id ? 'profile' : (row.type || 'agent');
    syncMemoryVector(Number(row.rowid), row.user_id, type, row.agent_id || null, meta, vec);
  } catch { /* 索引回填失败时由后台回填修复 */ }
}

/**
 * 将存量 embedding 回填到 memory_vec。分批执行，避免 1 万条以上数据在启动时
 * 一次性占用事件循环。返回本批同步数量；仍有数据时调用方应继续下一批。
 */
export function backfillMemoryVectors(batchSize = 500): { synced: number; hasMore: boolean } {
  if (!memoryVectorEnabled()) return { synced: 0, hasMore: false };
  const limit = Math.max(1, Math.min(Number(batchSize) || 500, 2000));
  try {
    const rows = db.prepare(
      `SELECT m.rowid, m.id, m.user_id, m.agent_id, m.embedding, m.metadata_json, m.type
       FROM memory m
       WHERE m.embedding IS NOT NULL AND COALESCE(m.status, 'active') = 'active'
         AND NOT EXISTS (SELECT 1 FROM memory_vec v WHERE v.memory_rowid = m.rowid)
       ORDER BY m.rowid DESC LIMIT ?`,
    ).all(limit) as any[];
    let synced = 0;
    for (const r of rows) {
      const vec = bytesToVec(r.embedding);
      if (!vec) continue;
      let meta: Record<string, any> = {};
      try { meta = JSON.parse(r.metadata_json || '{}'); } catch {}
      const type = (r.type || 'agent') === 'agent' && !r.agent_id ? 'profile' : (r.type || 'agent');
      syncMemoryVector(r.rowid, r.user_id, type, r.agent_id || null, meta, vec);
      synced++;
    }
    const remaining = db.prepare(
      `SELECT COUNT(*) AS c FROM memory m
       WHERE m.embedding IS NOT NULL AND COALESCE(m.status, 'active') = 'active'
         AND NOT EXISTS (SELECT 1 FROM memory_vec v WHERE v.memory_rowid = m.rowid)`,
    ).get() as { c?: number } | undefined;
    return { synced, hasMore: Number(remaining?.c || 0) > 0 };
  } catch {
    return { synced: 0, hasMore: false };
  }
}

let memoryVectorBackfillTimer: NodeJS.Timeout | null = null;
export function startMemoryVectorBackfill(): void {
  if (!memoryVectorEnabled() || memoryVectorBackfillTimer) return;
  const tick = (): void => {
    const result = backfillMemoryVectors(500);
    if (result.hasMore) {
      memoryVectorBackfillTimer = setTimeout(tick, 250);
      memoryVectorBackfillTimer.unref?.();
    } else {
      memoryVectorBackfillTimer = null;
      if (result.synced) logger.info(`[memory] memory_vec 回填完成，本批 ${result.synced} 条`);
    }
  };
  memoryVectorBackfillTimer = setTimeout(tick, 5_000);
  memoryVectorBackfillTimer.unref?.();
}

function queryMemoryVectorCandidates(
  userId: string,
  agentId: string | null,
  conversationId: string | undefined,
  qVec: number[],
  limit: number,
): Map<number, number> | null {
  if (!memoryVectorEnabled()) return null;
  const bytes = memoryVectorBytes(qVec);
  if (!bytes) return null;
  const k = Math.min(Math.max(limit * 8, 80), 400);
  const hits = new Map<number, number>();
  try {
    const query = (type: string, agentKey?: string, conversationKey?: string): void => {
      let sql = `SELECT memory_rowid, distance FROM memory_vec
        WHERE embedding MATCH ? AND k = ? AND user_id = ? AND memory_type = ?`;
      const args: unknown[] = [bytes, k, userId, type];
      if (agentKey !== undefined) {
        sql += ' AND agent_key = ?';
        args.push(agentKey);
      }
      if (conversationKey !== undefined) {
        sql += ' AND conversation_key = ?';
        args.push(conversationKey);
      }
      const rows = db.prepare(sql).all(...args) as Array<{ memory_rowid: number; distance: number }>;
      for (const row of rows) {
        const sim = Math.max(0, Math.min(1, 1 - Number(row.distance || 0)));
        if (!hits.has(row.memory_rowid) || sim > hits.get(row.memory_rowid)!) hits.set(row.memory_rowid, sim);
      }
    };

    query('profile');
    if (agentId) query('agent', agentId);
    query('daily', '');
    if (agentId) query('daily', agentId);
    if (conversationId) query('session', '', conversationId);
    return hits;
  } catch {
    return null;
  }
}

/**
 * 修复模型偶尔**漏转义**的 JSON 字符串 —— ★ 只在严格解析失败后作为兜底调用。
 *
 * ★★★ 2026-10-14 实报（medium）：记忆抽取会**静默丢数据**，日志只留一行 INFO
 *   「模型输出无法解析为条目」。取回当时的原始输出，它是：
 *     {"facts":[{"type":"agent","content":"…项目根目录 C:\Users\yhfys\Desktop\小说推文\第一…"}]}
 *   —— **JSON 字符串里出现单个反斜杠 `\U` 是非法转义**，`JSON.parse` 必抛；而"从文本里抠
 *   出 [...] 再 parse"的兜底抠出来的还是同一份非法 JSON，于是**一起抛** ⇒ 0 条、无告警。
 *   本机用户的素材路径清一色 `C:\Users\...`，这类内容天然高频，不是偶发。
 *   ★ 为什么必须"失败后才修"：对合法 JSON 无差别加倍反斜杠会把 `"a\\nb"`（含字面反斜杠）
 *     改写成语义不同的串，反而制造错误 —— 严格解析成功时一律不动原文。
 */
function repairInvalidEscapes(s: string): string {
  // 保留合法转义 \" \\ \/ \b \f \n \r \t \uXXXX，其余单个反斜杠补成 \\
  return s.replace(/\\(?!["\\/bfnrtu])/g, '\\\\');
}

/** 严格解析优先；失败再用 repairInvalidEscapes 兜底（见其注释） */
function parseJsonTolerant(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return JSON.parse(repairInvalidEscapes(s));
  }
}

/**
 * 解析抽取类 LLM 的 JSON 输出，兼容三种形态：
 * - JSON 数组（prompt 期望的形态）；
 * - 包装对象 `{"items":[...]}` / `{"facts":[...]}` 等（模型在 response_format=json_object
 *   模式下习惯包一层，此前只认 items ⇒ `{"facts":[…]}` 被静默丢成 0 条）；
 * - 单对象 {"type":"session","content":"..."} / {"id":"...","action":"promote",...}——
 *   部分模型在 json_object 模式下会返回单个对象而非数组
 *   （此前只认数组，单对象被静默丢弃，导致抽取结果恒为 0 条）。
 * 解析失败时再尝试从文本中截取 [...] / {...} 片段。
 * ★ 全程走 parseJsonTolerant：模型输出 Windows 路径时漏转义反斜杠是常态，见其注释。
 */
export function parseExtractedItems(text: string): any[] {
  const t = String(text || '').trim();
  if (!t) return [];
  const fromObject = (obj: any): any[] | null => {
    if (Array.isArray(obj)) return obj;
    if (!obj || typeof obj !== 'object') return null;
    // 常见包装键（实测出现过 {"facts":[...]}）
    for (const k of ['items', 'facts', 'memories', 'data', 'result', 'list']) {
      if (Array.isArray(obj[k])) return obj[k];
    }
    if (typeof obj.content === 'string' || (obj.id && typeof obj.action === 'string')) return [obj];
    return null;
  };
  try {
    const arr = fromObject(parseJsonTolerant(t));
    if (arr) return arr;
  } catch { /* 尝试从文本截取 */ }
  const m = t.match(/\[[\s\S]*\]/);
  if (m) {
    try {
      const arr = parseJsonTolerant(m[0]);
      if (Array.isArray(arr)) return arr;
    } catch { /* 忽略 */ }
  }
  const om = t.match(/\{[\s\S]*\}/);
  if (om) {
    try {
      const arr = fromObject(parseJsonTolerant(om[0]));
      if (arr) return arr;
    } catch { /* 忽略 */ }
  }
  return [];
}

// ── 注入配置（app_config，仿 ollama-embed.ts 模式） ──

export interface MemoryInjectionConfig {
  enabled: boolean;
  tokenBudget: number;
  topK: number;
  weights: { rel: number; rec: number; type: number };
  taus: { session: number; daily: number; agent: number; profile: number };
  /**
   * ★ Octop 对照优化 ①（2026-12-11）：无向量降级路径的词法覆盖率下限。
   * 仅当候选既无向量命中、又无 embedding 可比（走词面命中率兜底打分）时生效：
   * 命中 query 分词的覆盖率 `hits/qTokens.length` 低于此值即判"字面凑数"直接丢弃，
   * 防止单个高频二元组撑出 rel=0.3 底分再叠加 recency 挤占 top-K。
   * 0 = 关闭（向后兼容旧行为）。
   */
  minTokenCoverage: number;
  /**
   * ★ Octop 对照优化 ④（2026-12-11）：注入侧字段级证据核验开关。
   * 当 query 明确索要某类有固定值形态的字段（电话/邮箱/链接/日期/数量）时，
   * 剔除正文不含该类型具体值的候选，压制"词面高重合但答非所问"的误注入。默认开启，可置 false 回退。
   */
  enableFieldVerify: boolean;
  /**
   * ★ 邪修AI融入 ③（2026-12-26，amp 结局反馈）：召回结局对打分的最大加成幅度。
   * 最终得分乘以 (1 - outcomeGain) + 2·outcomeGain·成功率(拉普拉斯平滑)；
   * 从未回写过结局的记忆乘子恒为 1（零行为变化）。0 = 整体关闭本回路。
   */
  outcomeGain: number;
}

const DEFAULT_INJECTION_CONFIG: MemoryInjectionConfig = {
  enabled: true,
  // ★ 2026-09-29：600 → 1200。600 token 对**开发/长任务**场景明显偏小 ——
  //   工程事实（结构/命令/约定/坑）与任务决策很容易超过 600 token，
  //   超限即按优先级丢弃最新内容（见 formatSpaceMemoryContext 的按行优先级选取），
  //   表现为"刚交代过的约定下一轮就忘了"。1200 仍远小于常见模型窗口，代价可接受。
  tokenBudget: 1200,
  topK: 12,
  weights: { rel: 0.55, rec: 0.30, type: 0.15 },
  taus: { session: 3, daily: 5, agent: 30, profile: 30 },
  // 保守默认：中文二元组下约要求命中 ≥2 个 query 分词，压掉单高频词撑底分；可回退 0 关闭。
  minTokenCoverage: 0.16,
  enableFieldVerify: true,
  // 幅度刻意小（±10%）：一次失败不误杀常用记忆，靠多次结局缓慢分化；0 可整体回滚。
  outcomeGain: 0.10,
};

/** 向量检索的最小相关性：余弦低于此值视为主题无关，不注入 */
const MIN_REL = 0.25;

export function getInjectionConfig(): MemoryInjectionConfig {
  try {
    const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get('memory_injection_config') as any;
    if (!row?.value) return { ...DEFAULT_INJECTION_CONFIG };
    const parsed = JSON.parse(row.value);
    return {
      ...DEFAULT_INJECTION_CONFIG,
      ...parsed,
      weights: { ...DEFAULT_INJECTION_CONFIG.weights, ...(parsed.weights || {}) },
      taus: { ...DEFAULT_INJECTION_CONFIG.taus, ...(parsed.taus || {}) },
    };
  } catch { return { ...DEFAULT_INJECTION_CONFIG }; }
}

export function setInjectionConfig(cfg: Partial<MemoryInjectionConfig>): MemoryInjectionConfig {
  const merged = getInjectionConfig();
  const next: MemoryInjectionConfig = {
    ...merged,
    ...cfg,
    weights: { ...merged.weights, ...(cfg.weights || {}) },
    taus: { ...merged.taus, ...(cfg.taus || {}) },
  };
  db.prepare('INSERT OR REPLACE INTO app_config (key, value, updated_at) VALUES (?, ?, ?)')
    .run('memory_injection_config', JSON.stringify(next), Date.now());
  return next;
}

// ── embedding 进程内缓存（避免每次检索全表扫描 + 每行反序列化） ──

interface CachedMemItem {
  rowid: number; id: string; type: string; agentId: string | null; content: string;
  vec: number[] | null; createdAt: number; lastUsedAt: number; useCount: number;
  metadata: any; kind: string; status: string; confidence: number;
  /** 邪修AI融入 ③：召回后任务成败回写计数（amp 结局反馈），参与打分乘子 */
  win: number; loss: number;
  /** 记忆地图节点；NULL = 存量未分类，始终保底参与召回 */
  nodeId: string | null;
  /**
   * ★ Octop 对照优化 ②：content + 近义检索短语，仅供词法命中判定，绝不回注为答案。
   * 无 phrases 时等于 content，向后兼容旧召回行为。
   */
  searchText: string;
}

/** 从 search_phrases 列（JSON 数组或空）拼出仅供词法命中用的检索文本 */
function buildSearchText(content: string, phrasesRaw: unknown): string {
  let phrases: string[] = [];
  if (Array.isArray(phrasesRaw)) phrases = phrasesRaw.map(String);
  else if (typeof phrasesRaw === 'string' && phrasesRaw.trim()) {
    try { const p = JSON.parse(phrasesRaw); if (Array.isArray(p)) phrases = p.map(String); } catch {}
  }
  const extra = phrases.map((s) => String(s || '').trim()).filter(Boolean).join(' ');
  return extra ? `${content} ${extra}` : content;
}
const embCache = new Map<string, { items: CachedMemItem[]; loadedAt: number }>();

export function bumpMemoryCache(userId: string): void {
  embCache.delete(userId);
}

/**
 * ★ Octop 对照优化 ⑥（2026-12-11）：L0 原始证据清理保护。
 * 当被「活跃记忆」引用为证据的原始消息被删除（单条删除 / 会话硬删 / 清回收站）时，
 * 把对应记忆的 `source_json.evidenceMessageId` 命中项标记 `evidenceLost`、撤回 `evidenceValidated`，
 * 并让召回层排除它（宁空勿错：无法回原文核对的记忆不再当作已核实注入）。软保留、可复核，不硬删记忆。
 * 只精确匹配 source_json.evidenceMessageId（非 snapshotMessageIds 整窗），避免误伤同窗其它记忆。
 */
export function markEvidenceLostForMessages(userId: string, messageIds: Array<string | null | undefined>): number {
  const ids = new Set((messageIds || []).map((x) => String(x || '')).filter(Boolean));
  if (!ids.size) return 0;
  let rows: any[] = [];
  try {
    rows = db.prepare(
      `SELECT id, metadata_json, source_json FROM memory
       WHERE user_id = ? AND COALESCE(status, 'active') = 'active'
         AND source_json IS NOT NULL AND source_json LIKE '%evidenceMessageId%'`,
    ).all(userId) as any[];
  } catch {
    return 0;
  }
  if (!rows.length) return 0;
  let touched = 0;
  const run = () => {
    for (const r of rows) {
      let src: any;
      try { src = JSON.parse(r.source_json || '{}'); } catch { continue; }
      const ev = String(src.evidenceMessageId || '');
      if (!ev || !ids.has(ev) || src.evidenceLost) continue;
      let meta: any = {};
      try { meta = JSON.parse(r.metadata_json || '{}'); } catch {}
      src = { ...src, evidenceLost: true, evidenceValidated: false, evidenceLostAt: Date.now() };
      meta = { ...meta, evidenceLost: true };
      db.prepare('UPDATE memory SET source_json = ?, metadata_json = ? WHERE id = ?')
        .run(JSON.stringify(src), JSON.stringify(meta), r.id);
      touched++;
    }
  };
  try {
    db.transaction(run)();
  } catch {
    return 0;
  }
  if (touched) bumpMemoryCache(userId);
  return touched;
}

function loadCachedItems(userId: string): CachedMemItem[] {
  const hit = embCache.get(userId);
  if (hit) return hit.items;
  const rows = db.prepare(
    `SELECT rowid, id, agent_id, content, embedding, metadata_json, created_at, last_used_at, type, node_id,
            COALESCE(use_count, 0) AS use_count, COALESCE(kind, 'fact') AS kind,
            COALESCE(status, 'active') AS status, COALESCE(confidence, 1) AS confidence,
                   COALESCE(win_count, 0) AS win_count, COALESCE(loss_count, 0) AS loss_count, search_phrases
     FROM memory WHERE user_id = ? AND COALESCE(status, 'active') = 'active'`,
  ).all(userId) as any[];
  const items: CachedMemItem[] = rows.map((r) => ({
    rowid: Number(r.rowid),
    id: r.id,
    // 归一化：DB 中 profile = type='agent' 且 agent_id 为空（routes/list 的维度映射约定）
    type: (r.type || 'agent') === 'agent' && !r.agent_id ? 'profile' : (r.type || 'agent'),
    agentId: r.agent_id || null,
    content: r.content || '',
    vec: bytesToVec(r.embedding),
    createdAt: r.created_at || 0,
    lastUsedAt: r.last_used_at || 0,
    useCount: r.use_count || 0,
    metadata: (() => { try { return JSON.parse(r.metadata_json || '{}'); } catch { return {}; } })(),
    kind: r.kind || 'fact',
    status: r.status || 'active',
    confidence: Number(r.confidence ?? 1),
    win: Number(r.win_count || 0),
    loss: Number(r.loss_count || 0),
    nodeId: r.node_id || null,
    searchText: buildSearchText(r.content || '', r.search_phrases),
  }));
  embCache.set(userId, { items, loadedAt: Date.now() });
  return items;
}

function cachedItemFromRow(r: any): CachedMemItem {
  let metadata: any = {};
  try { metadata = JSON.parse(r.metadata_json || '{}'); } catch {}
  return {
    rowid: Number(r.rowid),
    id: r.id,
    type: (r.type || 'agent') === 'agent' && !r.agent_id ? 'profile' : (r.type || 'agent'),
    agentId: r.agent_id || null,
    content: r.content || '',
    vec: bytesToVec(r.embedding),
    createdAt: Number(r.created_at || 0),
    lastUsedAt: Number(r.last_used_at || 0),
    useCount: Number(r.use_count || 0),
    metadata,
    kind: r.kind || 'fact',
    status: r.status || 'active',
    confidence: Number(r.confidence ?? 1),
    win: Number(r.win_count || 0),
    loss: Number(r.loss_count || 0),
    nodeId: r.node_id || null,
    searchText: buildSearchText(r.content || '', r.search_phrases),
  };
}

// ── 检索：recency × relevancy × type 加权 + 去重 + token 预算 ──

/** 简易分词：CJK 二元组 + 拉丁词（供 LIKE 降级与词面叠加分） */
function tokenize(text: string): string[] {
  const tokens: string[] = [];
  const latin = text.toLowerCase().match(/[a-z0-9_\-]{2,}/g) || [];
  tokens.push(...latin);
  const cjk = text.match(/[\u4e00-\u9fff]+/g) || [];
  for (const seg of cjk) {
    for (let i = 0; i < seg.length - 1; i++) tokens.push(seg.slice(i, i + 2));
  }
  return [...new Set(tokens)];
}

function typeBaseScore(type: string): number {
  return type === 'profile' ? 1.0 : type === 'agent' ? 0.9 : type === 'daily' ? 0.6 : 0.5;
}

export interface RetrievedMemory {
  id: string; type: string; agentId: string | null; content: string;
  score: number; rel: number; rec: number; typeBase: number;
  createdAt: number; lastUsedAt: number; kind: string; confidence: number;
  /** 记忆地图命中轨迹：筛中哪个节点、哪一层、向量还是词面。仅在 includeTrace 时填充 */
  trace?: MemoryTraceItem[];
}

export interface RetrieveOptions {
  tokenBudget?: number;
  topK?: number;
  conversationId?: string;
  excludeIds?: string[];
  /** 返回分项得分（调试端点用）；注入路径只需 content */
  withScores?: boolean;
  /** 目录化召回作用域；不传时也按节点摘要筛选，节点表为空则退化为原扁平召回 */
  scope?: MemoryScope;
  /** 返回命中轨迹（调试端点与 UI 用），默认关闭以免污染注入格式 */
  includeTrace?: boolean;
}

export interface MemoryRecallMetrics {
  total: number;
  withResults: number;
  zeroResults: number;
  resultRate: number;
  vectorCalls: number;
  fallbackCalls: number;
  fallbackRate: number;
  avgCandidates: number;
  avgDurationMs: number;
  p95DurationMs: number;
}

export interface MemoryVectorHealth {
  enabled: boolean;
  dimension: number;
  embedded: number;
  indexed: number;
  missing: number;
  coverage: number;
}

export interface PromptCacheMetrics {
  calls: number;
  cachedCalls: number;
  cachedCallRate: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  hitRate: number;
  costCny: number;
}

export function recordMemoryRecallMetric(input: {
  userId: string;
  conversationId?: string;
  agentId?: string | null;
  query: string;
  vectorAvailable: boolean;
  vectorHits: number;
  keywordHits: number;
  candidateCount: number;
  resultCount: number;
  durationMs: number;
  fallbackReason?: string | null;
  trace?: MemoryTraceItem[] | null;
  /** ★ 邪修AI融入 ③：本轮实际注入的记忆 id 清单（召回清单），任务收尾时按成败回写 win/loss */
  resultIds?: string[] | null;
  now?: number;
}): void {
  try {
    const queryHash = createHash('sha1').update(input.query).digest('hex');
    db.prepare(
      `INSERT INTO memory_recall_metric
       (id, user_id, conversation_id, agent_id, query_hash, vector_available, vector_hits,
        keyword_hits, candidate_count, result_count, duration_ms, fallback_reason, trace_json, created_at, result_ids_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      `memrecall_${randomUUID()}`,
      input.userId,
      input.conversationId || null,
      input.agentId || null,
      queryHash,
      input.vectorAvailable ? 1 : 0,
      Math.max(0, Math.round(input.vectorHits)),
      Math.max(0, Math.round(input.keywordHits)),
      Math.max(0, Math.round(input.candidateCount)),
      Math.max(0, Math.round(input.resultCount)),
      Math.max(0, Math.round(input.durationMs)),
      input.fallbackReason || null,
      input.trace?.length ? JSON.stringify(input.trace) : null,
      input.now || Date.now(),
      input.resultIds?.length ? JSON.stringify(input.resultIds.slice(0, 50)) : null,
    );
  } catch { /* 观测写入绝不影响召回 */ }
}

export function getMemoryRecallMetrics(userId: string, days = 7, now = Date.now()): MemoryRecallMetrics {
  const since = now - Math.max(1, Math.min(days, 365)) * 86_400_000;
  const rows = db.prepare(
    `SELECT result_count, duration_ms, vector_available, fallback_reason, candidate_count
     FROM memory_recall_metric WHERE user_id = ? AND created_at >= ?`,
  ).all(userId, since) as Array<{
    result_count: number;
    duration_ms: number;
    vector_available: number;
    fallback_reason: string | null;
    candidate_count: number;
  }>;
  const total = rows.length;
  const withResults = rows.filter((row) => Number(row.result_count) > 0).length;
  const fallbackCalls = rows.filter((row) => row.fallback_reason && row.fallback_reason !== 'none').length;
  const vectorCalls = rows.filter((row) => Number(row.vector_available) === 1).length;
  const durations = rows.map((row) => Number(row.duration_ms) || 0).sort((a, b) => a - b);
  const p95 = durations.length
    ? durations[Math.min(durations.length - 1, Math.ceil(durations.length * 0.95) - 1)]
    : 0;
  const candidates = rows.reduce((sum, row) => sum + Number(row.candidate_count || 0), 0);
  return {
    total,
    withResults,
    zeroResults: total - withResults,
    resultRate: total ? withResults / total : 0,
    vectorCalls,
    fallbackCalls,
    fallbackRate: total ? fallbackCalls / total : 0,
    avgCandidates: total ? candidates / total : 0,
    avgDurationMs: total ? durations.reduce((sum, value) => sum + value, 0) / total : 0,
    p95DurationMs: p95,
  };
}

/**
 * ★ 邪修AI融入 ③（2026-12-26，amp 结局反馈）：任务收尾时把成败回写给本轮实际注入过的记忆。
 * success → win_count+1；failure → loss_count+1；停滞/墙钟/中止等中性结局**不回写**（防误杀）。
 * 只处理时间窗内该会话的召回清单，同一记忆同次收尾去重只计一次；失败静默，绝不阻断收尾。
 */
export function applyRecallOutcomes(
  userId: string,
  conversationId: string,
  outcome: 'success' | 'failure',
  sinceMs: number,
  now = Date.now(),
): number {
  try {
    const rows = db.prepare(
      `SELECT result_ids_json FROM memory_recall_metric
       WHERE user_id = ? AND conversation_id = ? AND created_at >= ? AND created_at <= ?
         AND result_ids_json IS NOT NULL`,
    ).all(userId, conversationId, sinceMs, now) as Array<{ result_ids_json: string }>;
    const ids = new Set<string>();
    for (const row of rows) {
      try {
        const arr = JSON.parse(row.result_ids_json);
        if (Array.isArray(arr)) for (const id of arr) if (typeof id === 'string') ids.add(id);
      } catch { /* 坏 JSON 跳过 */ }
    }
    if (!ids.size) return 0;
    const column = outcome === 'success' ? 'win_count' : 'loss_count';
    const stmt = db.prepare(`UPDATE memory SET ${column} = COALESCE(${column}, 0) + 1 WHERE user_id = ? AND id = ?`);
    let touched = 0;
    db.transaction(() => {
      for (const id of ids) touched += stmt.run(userId, id).changes;
    })();
    if (touched) bumpMemoryCache(userId);
    return touched;
  } catch {
    return 0;
  }
}

export function getMemoryVectorHealth(userId: string): MemoryVectorHealth {
  const enabled = memoryVectorEnabled();
  const embedded = Number((db.prepare(
    `SELECT COUNT(*) AS c FROM memory
     WHERE user_id = ? AND embedding IS NOT NULL AND COALESCE(status, 'active') = 'active'`,
  ).get(userId) as { c?: number } | undefined)?.c || 0);
  let indexed = 0;
  if (enabled) {
    try {
      indexed = Number((db.prepare(
        `SELECT COUNT(*) AS c FROM memory m
         JOIN memory_vec v ON v.memory_rowid = m.rowid
         WHERE m.user_id = ? AND m.embedding IS NOT NULL AND COALESCE(m.status, 'active') = 'active'`,
      ).get(userId) as { c?: number } | undefined)?.c || 0);
    } catch { indexed = 0; }
  }
  return {
    enabled,
    dimension: memoryVectorDimension(),
    embedded,
    indexed,
    missing: Math.max(0, embedded - indexed),
    coverage: !enabled ? 0 : embedded ? indexed / embedded : 1,
  };
}

export function getPromptCacheMetrics(userId: string, days = 7, now = Date.now()): PromptCacheMetrics {
  const since = now - Math.max(1, Math.min(days, 365)) * 86_400_000;
  const row = db.prepare(
    `SELECT COUNT(*) AS calls,
            SUM(CASE WHEN cache_read_tokens > 0 THEN 1 ELSE 0 END) AS cached_calls,
            COALESCE(SUM(input_tokens), 0) AS input_tokens,
            COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
            COALESCE(SUM(cache_write_tokens), 0) AS cache_write_tokens,
            COALESCE(SUM(cost_cny), 0) AS cost_cny
     FROM usage_event WHERE user_id = ? AND created_at >= ?`,
  ).get(userId, since) as any;
  const calls = Number(row?.calls || 0);
  const cachedCalls = Number(row?.cached_calls || 0);
  const inputTokens = Number(row?.input_tokens || 0);
  const cacheReadTokens = Number(row?.cache_read_tokens || 0);
  return {
    calls,
    cachedCalls,
    cachedCallRate: calls ? cachedCalls / calls : 0,
    inputTokens,
    cacheReadTokens,
    cacheWriteTokens: Number(row?.cache_write_tokens || 0),
    hitRate: inputTokens + cacheReadTokens ? cacheReadTokens / (inputTokens + cacheReadTokens) : 0,
    costCny: Number(row?.cost_cny || 0),
  };
}

/**
 * 检索本轮相关记忆：
 * - sqlite-vec 可用时先按用户/类型/智能体/会话作用域做 KNN；
 * - 同时补一路关键词命中，再做时间、类型、词面混合排序；
 * - 向量不可用时保留原有全量余弦降级路径。
 *
 * status、已替代、跨会话和错误智能体作用域在进入打分层前硬过滤。
 */
export async function retrieveRelevantMemories(
  userId: string,
  agentId: string | null,
  query: string,
  opts: RetrieveOptions = {},
): Promise<RetrievedMemory[]> {
  const startedAt = Date.now();
  const cfg = getInjectionConfig();
  if (!cfg.enabled) {
    recordMemoryRecallMetric({
      userId, conversationId: opts.conversationId, agentId,
      query, vectorAvailable: false, vectorHits: 0, keywordHits: 0,
      candidateCount: 0, resultCount: 0, durationMs: Date.now() - startedAt,
      fallbackReason: 'disabled',
    });
    return [];
  }
  const q = String(query || '').trim();
  if (!q) return [];
  const topK = Math.min(opts.topK ?? cfg.topK, 30);
  const budget = opts.tokenBudget ?? cfg.tokenBudget;
  const now = Date.now();
  const excluded = new Set(opts.excludeIds || []);
  const qTokens = tokenize(q);
  const qVec = await embedText(q).catch(() => null);
  const vectorHits = qVec
    ? queryMemoryVectorCandidates(userId, agentId, opts.conversationId, qVec, topK)
    : null;
  const vectorSearchAvailable = vectorHits !== null;
  // ★ 记忆地图 Stage 1（2026-12-08 自研）：先按 scope + 节点摘要挑目录，Stage 2 原打分逻辑不动。
  // 节点表为空或本轮无命中时 allowedNodeIds = null，完全退化为改造前的扁平召回。
  let allowedNodeIds: Set<string> | null = null;
  let recallTrace: MemoryTraceItem[] = [];
  try {
    const selection = selectMemoryNodes(userId, qVec, q, opts.scope, 3);
    if (selection.ids.length) {
      allowedNodeIds = new Set(selection.ids);
      recallTrace = selection.traces;
    }
  } catch { /* 地图筛选失败不影响召回 */ }
  let candidateItems: CachedMemItem[] = [];
  let vectorHitCount = vectorHits?.size || 0;
  let keywordHitCount = 0;
  let fallbackReason: string | null = qVec ? (vectorHits ? 'none' : 'vector_unavailable') : 'embedding_unavailable';
  const finish = (items: RetrievedMemory[]): RetrievedMemory[] => {
    recordMemoryRecallMetric({
      userId,
      conversationId: opts.conversationId,
      agentId,
      query: q,
      vectorAvailable: vectorSearchAvailable,
      vectorHits: vectorHitCount,
      keywordHits: keywordHitCount,
      candidateCount: candidateItems?.length || 0,
      resultCount: items.length,
      durationMs: Date.now() - startedAt,
      fallbackReason,
      trace: recallTrace.length ? recallTrace : null,
      resultIds: items.map((item) => item.id),
    });
    return items;
  };

  let vectorDistanceById = new Map<string, number>();
  if (vectorHits) {
    const rowids = [...vectorHits.keys()];
    const keywordRows: any[] = [];
    if (qTokens.length) {
      try {
        const where = qTokens.slice(0, 6).map(() => '(content LIKE ? OR search_phrases LIKE ?)').join(' OR ');
        const args = qTokens.slice(0, 6).flatMap((t) => [`%${t}%`, `%${t}%`]);
        keywordRows.push(...db.prepare(
          `SELECT rowid, id, agent_id, content, embedding, metadata_json, created_at, last_used_at, type, node_id,
                  COALESCE(use_count, 0) AS use_count, COALESCE(kind, 'fact') AS kind,
                  COALESCE(status, 'active') AS status, COALESCE(confidence, 1) AS confidence,
                   COALESCE(win_count, 0) AS win_count, COALESCE(loss_count, 0) AS loss_count, search_phrases
           FROM memory
           WHERE user_id = ? AND COALESCE(status, 'active') = 'active' AND (${where})
           ORDER BY last_used_at DESC LIMIT 100`,
        ).all(userId, ...args) as any[]);
      } catch { /* 关键词召回失败不影响向量主路径 */ }
      keywordHitCount = keywordRows.length;
    }

    const byRowid = new Map<number, any>();
    if (rowids.length) {
      try {
        const ph = rowids.map(() => '?').join(',');
        const rows = db.prepare(
          `SELECT rowid, id, agent_id, content, embedding, metadata_json, created_at, last_used_at, type, node_id,
                  COALESCE(use_count, 0) AS use_count, COALESCE(kind, 'fact') AS kind,
                  COALESCE(status, 'active') AS status, COALESCE(confidence, 1) AS confidence,
                   COALESCE(win_count, 0) AS win_count, COALESCE(loss_count, 0) AS loss_count, search_phrases
           FROM memory WHERE user_id = ? AND rowid IN (${ph})`,
        ).all(userId, ...rowids) as any[];
        for (const row of rows) byRowid.set(Number(row.rowid), row);
      } catch { /* 回查失败则退回降级路径 */ }
    }
    for (const row of keywordRows) byRowid.set(Number(row.rowid), row);
    candidateItems = [...byRowid.values()].map(cachedItemFromRow);
    for (const item of candidateItems) {
      const sim = vectorHits.get(item.rowid);
      if (sim !== undefined) vectorDistanceById.set(item.id, sim);
    }
    if (!candidateItems.length) {
      candidateItems = loadCachedItems(userId);
      vectorDistanceById = new Map();
      fallbackReason = 'vector_candidates_empty';
    }
  } else {
    candidateItems = loadCachedItems(userId);
  }

  const candidates = candidateItems.filter((m) => {
    if (excluded.has(m.id)) return false;
    // 目录筛选：只过滤已挂节点的新记忆；存量 node_id=NULL 保底参与
    if (allowedNodeIds && m.nodeId && !allowedNodeIds.has(m.nodeId)) return false;
    if (m.status !== 'active' || m.metadata?.superseded_by) return false;
    // ★ Octop 对照优化 ⑥：证据来源已被删除的记忆（无法回原文核对）不再注入。
    if (m.metadata?.evidenceLost) return false;
    if (m.type === 'session') {
      return !!opts.conversationId && m.metadata?.conversationId === opts.conversationId;
    }
    if (m.type === 'daily') {
      return !m.agentId || (!!agentId && m.agentId === agentId);
    }
    if (m.type === 'profile') return true;
    if (m.type === 'agent') return agentId ? (m.agentId === agentId || m.agentId === null) : m.agentId === null;
    return false;
  });
  if (!candidates.length) return finish([]);

  const scored: RetrievedMemory[] = candidates.map((m): RetrievedMemory | null => {
    // relevancy
    let rel: number;
    const vectorRel = vectorDistanceById.get(m.id);
    if (vectorRel !== undefined) {
      rel = vectorRel;
    } else if (qVec && m.vec) {
      rel = Math.max(0, Math.min(1, cosine(qVec, m.vec)));
    } else {
      // 降级：词面命中率
      const hits = qTokens.filter((t) => m.searchText.toLowerCase().includes(t)).length;
      const coverage = qTokens.length ? hits / qTokens.length : 0;
      // ★ Octop 对照优化 ①：降级路径上覆盖率过低的候选直接出局，
      //   早于 recency/type 叠加，防止单个高频词撑出 rel 底分挤占 top-K。
      if (cfg.minTokenCoverage > 0 && coverage < cfg.minTokenCoverage) return null;
      rel = 0.3 + 0.4 * coverage;
    }
    // 相关性下限：向量余弦过低 = 主题无关；降级模式下词面零命中 = 无关。
    // 不过滤会让完全无关的查询也注入 top-K 噪声记忆。
    if (vectorRel !== undefined || (qVec && m.vec)) {
      if (rel < MIN_REL) return null;
    } else {
      const hits = qTokens.filter((t) => m.searchText.toLowerCase().includes(t)).length;
      if (hits === 0) return null;
    }
    // 词面叠加分（弱信号，最多 +0.1，帮助向量模型区分同义条目）
    const hits = qTokens.filter((t) => m.searchText.toLowerCase().includes(t)).length;
    if (qTokens.length && hits > 0) rel = Math.min(1, rel + 0.1 * Math.min(hits / qTokens.length, 1));

    // recency
    // ★ 邪修AI融入 ④（amp 永久记忆层）：metadata.neverDecay=true 的身份/长期偏好类记忆跳过时间衰减，
    //   也不会因结局反馈被降权；未标记的记忆行为完全不变。
    const permanent = m.metadata?.neverDecay === true;
    const tau = (cfg.taus as any)[m.type] ?? 30;
    const ageDays = permanent ? 0 : Math.max(0, (now - Math.max(m.lastUsedAt, m.createdAt)) / 86_400_000);
    const rec = Math.exp(-ageDays / tau);

    // type base
    let tb = typeBaseScore(m.type);

    let score = cfg.weights.rel * rel + cfg.weights.rec * rec + cfg.weights.type * tb;
    // ★ 邪修AI融入 ③（amp 结局反馈）：按历史召回成功率做有界乘子。
    // 拉普拉斯平滑防一次失败误杀；从未回写过（win+loss=0）乘子恒为 1，默认零行为变化。
    const n = m.win + m.loss;
    if (!permanent && n > 0 && cfg.outcomeGain > 0) {
      const rate = (m.win + 0.5) / (n + 1);
      score *= (1 - cfg.outcomeGain) + 2 * cfg.outcomeGain * rate;
    }
    return {
      id: m.id, type: m.type, agentId: m.agentId, content: m.content,
      score, rel, rec, typeBase: tb,
      createdAt: m.createdAt, lastUsedAt: m.lastUsedAt, kind: m.kind, confidence: m.confidence,
      ...(opts.includeTrace && recallTrace.length ? { trace: recallTrace } : {}),
    };
  }).filter((x): x is RetrievedMemory => x !== null);

  scored.sort((a, b) => b.score - a.score);

  // 去重：两两余弦 > 0.92 保留分高者；再按 content 精确去重
  const picked: RetrievedMemory[] = [];
  const pickedVecs: number[][] = [];
  const seenContent = new Set<string>();
  const vecById = new Map(candidateItems.map((m) => [m.id, m.vec]));
  for (const item of scored) {
    if (picked.length >= topK) break;
    const key = item.content.trim();
    if (seenContent.has(key)) continue;
    const v = vecById.get(item.id);
    if (v && pickedVecs.some((pv) => cosine(v, pv) > 0.92)) continue;
    seenContent.add(key);
    if (v) pickedVecs.push(v);
    picked.push(item);
  }

  // token 预算裁剪（含格式行开销），profile/agent 软配额 60%
  const longTermQuota = Math.floor(budget * 0.6);
  let longTermUsed = 0;
  let used = estimateTokens('## 相关记忆\n');
  const result: RetrievedMemory[] = [];
  for (const item of picked) {
    const lineTokens = estimateTokens(formatOne(item));
    if (used + lineTokens > budget) continue;
    if (item.type === 'profile' || item.type === 'agent') {
      if (longTermUsed + lineTokens > longTermQuota) continue;
      longTermUsed += lineTokens;
    }
    used += lineTokens;
    result.push(item);
  }
  return finish(result);
}

/**
 * 会话稳定记忆索引：只放跨轮次稳定、与查询无关的偏好/决策类画像和长期记忆。
 * 它进入 system prompt 的前缀；本轮相关事实走动态召回，避免每次用户输入都改写前缀。
 */
export function getStableMemoryIndex(
  userId: string,
  agentId: string | null,
  tokenBudget = 360,
): RetrievedMemory[] {
  try {
    const rows = db.prepare(
      `SELECT rowid, id, agent_id, content, embedding, metadata_json, created_at, last_used_at, type,
              COALESCE(use_count, 0) AS use_count, COALESCE(kind, 'fact') AS kind,
              COALESCE(status, 'active') AS status, COALESCE(confidence, 1) AS confidence
       FROM memory
       WHERE user_id = ? AND type = 'agent' AND COALESCE(status, 'active') = 'active'
         AND COALESCE(kind, 'fact') IN ('preference', 'decision')
         AND (agent_id IS NULL OR agent_id = ?)
       ORDER BY COALESCE(last_used_at, created_at) DESC LIMIT 30`,
    ).all(userId, agentId || '') as any[];
    const now = Date.now();
    const items: RetrievedMemory[] = [];
    let used = estimateTokens('## 会话稳定记忆索引\n');
    for (const row of rows) {
      const m = cachedItemFromRow(row);
      if (!['preference', 'decision'].includes(m.kind)) continue;
      if (m.metadata?.superseded_by) continue;
      const item: RetrievedMemory = {
        id: m.id,
        type: m.type,
        agentId: m.agentId,
        content: m.content,
        score: 0,
        rel: 0,
        rec: Math.exp(-Math.max(0, (now - Math.max(m.lastUsedAt, m.createdAt)) / 86_400_000) / 30),
        typeBase: typeBaseScore(m.type),
        createdAt: m.createdAt,
        lastUsedAt: m.lastUsedAt,
        kind: m.kind,
        confidence: m.confidence,
      };
      item.score = item.rec * 0.7 + item.typeBase * 0.3;
      const tokens = estimateTokens(formatOne(item));
      if (used + tokens > tokenBudget) continue;
      used += tokens;
      items.push(item);
    }
    items.sort((a, b) => b.score - a.score);
    return items;
  } catch {
    return [];
  }
}

export function formatStableMemoryContext(items: RetrievedMemory[]): string {
  if (!items.length) return '';
  return '## 会话稳定记忆索引\n'
    + '> 与本轮问题无关，仅保留跨轮次稳定的用户偏好与已确认决策；具体事实由本轮动态召回补充。\n'
    + items.map((m) => formatOne(m)).join('\n');
}

function typeLabel(type: string): string {
  return type === 'profile' ? '画像' : type === 'agent' ? '长期' : type === 'daily' ? '每日' : '会话';
}

function formatOne(item: RetrievedMemory): string {
  const agentTag = item.type === 'agent' && item.agentId ? `|${item.agentId.slice(0, 8)}` : '';
  const dateTag = item.type === 'daily' && item.createdAt
    ? `|${new Date(item.createdAt).toISOString().slice(0, 10)}` : '';
  return `[${typeLabel(item.type)}|${memoryKindLabel(item.kind)}${agentTag}${dateTag}] ${item.content}`;
}

function memoryKindLabel(kind: string): string {
  return ({
    preference: '偏好',
    decision: '决策',
    fact: '事实',
    experience: '经验',
    reference: '参考',
    episode: '事件',
  } as Record<string, string>)[kind] || '事实';
}

/**
 * 记忆地图 L0 索引：只放节点标题 + 一句话摘要，与 query 无关，可进 system 稳定前缀。
 * mapVersion 随节点/摘要变化写进段头 —— 上游前缀缓存按文本哈希，版本变化自然失效。
 * 预算硬上限 400 token，最多 12 条；节点无摘要时跳过，避免空段污染缓存。
 */
export function getMemoryMapIndex(userId: string, tokenBudget = 400, maxEntries = 12): string {
  // 进程内缓存（2026-12-08）：每轮 system prompt 都会调它；以 mapVersion 为键，
  // 节点/摘要变化时 version 变化自动失效，无需手动清理。
  const version = getMemoryMapVersion(userId);
  const cached = mapIndexCache.get(userId);
  if (cached && cached.version === version && cached.tokenBudget === tokenBudget && cached.maxEntries === maxEntries) {
    return cached.text;
  }
  try {
    const rows = db.prepare(
      `SELECT id, path, title, abstract, updated_at FROM memory_node
       WHERE user_id = ? AND abstract IS NOT NULL AND TRIM(abstract) != ''
       ORDER BY updated_at DESC LIMIT ?`,
    ).all(userId, Math.max(1, Math.min(maxEntries, 30))) as Array<{ id: string; path: string; title: string; abstract: string }>;
    if (!rows.length) return '';
    const header = `## 记忆地图\n> 版本 ${version}；先按主题判断是否相关，具体事实用工具按需读。\n`;
    let used = estimateTokens(header);
    const lines: string[] = [];
    for (const row of rows) {
      const line = `- ${row.path} ${row.title}：${String(row.abstract).replace(/\s+/g, ' ').slice(0, 120)}`;
      const tokens = estimateTokens(line);
      if (used + tokens > tokenBudget) break;
      used += tokens;
      lines.push(line);
    }
    const text = lines.length ? header + lines.join('\n') : '';
    mapIndexCache.set(userId, { version, tokenBudget, maxEntries, text });
    return text;
  } catch {
    return '';
  }
}

interface MapIndexCacheEntry { version: number; tokenBudget: number; maxEntries: number; text: string; }
const mapIndexCache = new Map<string, MapIndexCacheEntry>();

/**
 * 记忆地图 L1：本轮命中节点的概览，放动态段（与 query 相关）。
 * 最多 2 个节点、500 token；无命中或摘要缺失返回空串。
 */
export function formatNodeOverview(traces: MemoryTraceItem[] | undefined, userId: string, tokenBudget = 500): string {
  if (!traces?.length) return '';
  try {
    const seen = new Set<string>();
    const lines: string[] = [];
    let used = estimateTokens('## 命中主题概览\n');
    for (const trace of traces) {
      if (seen.has(trace.nodeId)) continue;
      seen.add(trace.nodeId);
      if (lines.length >= 2) break;
      const node = getMemoryNode(trace.nodeId, userId);
      if (!node?.overview) continue;
      const line = `- ${node.path} ${node.title}：${String(node.overview).replace(/\s+/g, ' ').slice(0, 400)}`;
      const tokens = estimateTokens(line);
      if (used + tokens > tokenBudget) break;
      used += tokens;
      lines.push(line);
    }
    return lines.length ? '## 命中主题概览\n' + lines.join('\n') : '';
  } catch {
    return '';
  }
}

/**
 * 记忆注入三层对齐（2026-12-27，对标 amp INDEX 分层）：
 * 指针（记忆地图 L0：主题/标题）→ 摘要（命中主题概览 L1）→ 正文（本轮相关记忆 L2）。
 * 固定顺序拼接，空层自动省略；不改变各层自身预算与内容。
 */
export function formatMemoryInjectionLayers(parts: { pointer?: string; summary?: string; body?: string }): string {
  return [parts.pointer, parts.summary, parts.body]
    .map((layer) => String(layer || '').trim())
    .filter(Boolean)
    .join('\n\n');
}

/** 生成注入 system prompt 的紧凑记忆段 */
export function formatMemoryContext(items: RetrievedMemory[]): string {
  if (!items.length) return '';
  return '## 相关记忆（本轮动态召回；仅供参考，若与用户当前说法冲突，以用户为准）\n'
    + items.map((m) => formatOne(m)).join('\n');
}

/** 命中反馈：刷新 last_used_at、use_count+1（recency 闭环） */
export function bumpMemoryUsage(ids: string[]): void {
  if (!ids.length) return;
  const placeholders = ids.map(() => '?').join(',');
  try {
    db.prepare(`UPDATE memory SET last_used_at = ?, use_count = COALESCE(use_count, 0) + 1 WHERE id IN (${placeholders})`)
      .run(Date.now(), ...ids);
    // 缓存中的条目数未变，不整体失效；只刷 useCount/lastUsedAt 不影响排序正确性（下次加载自然刷新）
  } catch {}
}

// ── 统一写入：去重 / 冲突标记 / daily 按天合并 / session 带会话 ──

export interface MemoryWriteItem {
  type: 'profile' | 'agent' | 'session' | 'daily';
  content: string;
  tags?: string[];
  metadata?: Record<string, any>;
  kind?: string;
  confidence?: number;
  sourceJson?: Record<string, unknown>;
  /** 与既有记忆语义冲突时，被取代的旧记忆 id（LLM 抽取标注） */
  conflictsWith?: string;
  /**
   * ★ Octop 对照优化 ②（2026-12-11）：抽取期顺手产的近义检索短语（≤3，口语改写）。
   * 仅写入词法索引（search_phrases 列）助召回，**绝不参与 content 答案回注**。
   */
  phrases?: string[];
}

export interface WriteResult {
  created: number; updated: number; superseded: number; merged: number; ids: string[];
}

const DEDUP_THRESHOLD = 0.92;

/**
 * 统一写入记忆。规则：
 * - daily：按自然天 + agent 归属合并（当天已有则追加）；
 * - 其余类型：与同 user 同 type 既有记忆余弦 > 0.92 → 更新原行（视为同一事实的复述）；
 * - conflictsWith 非空 → 新行写入 + 旧行 metadata 打 superseded_by 标记；
 * - session 统一带 metadata.conversationId。
 */
export async function writeMemoryItems(
  userId: string,
  agentId: string | null,
  items: MemoryWriteItem[],
  _source?: string,
): Promise<WriteResult> {
  const result: WriteResult = { created: 0, updated: 0, superseded: 0, merged: 0, ids: [] };
  const ts = Date.now();
  const date = new Date().toISOString().slice(0, 10);

  for (const item of items) {
    const sensitive = classifySensitiveMemoryContent(item.content);
    if (sensitive.sensitive) {
      throw new Error(`敏感内容不能写入记忆：${sensitive.reason}`);
    }
  }

  for (const item of items) {
    const content = String(item.content || '').trim();
    if (!content) continue;
    const type = (['profile', 'agent', 'session', 'daily'] as const).includes(item.type) ? item.type : 'agent';

    // daily：按天 + agent 归属合并（尊重调用方指定的日期，缺省今天）
    if (type === 'daily') {
      const day = String((item.metadata as any)?.date || date);
      const existing = db.prepare(
        `SELECT * FROM memory WHERE user_id = ? AND type = 'daily'
         AND COALESCE(status, 'active') = 'active'
         AND (? IS NULL OR agent_id IS NULL OR agent_id = ?) AND metadata_json LIKE ?
         ORDER BY last_used_at DESC LIMIT 1`,
      ).all(userId, agentId, agentId, `%"date":"${day}"%`)[0] as any;
      const meta = redactSensitiveMemoryData({ ...(item.metadata || {}), date: day });
      if (existing) {
        const mergedContent = existing.content.endsWith('\n')
          ? existing.content + content : existing.content + '\n' + content;
        const emb = vecToBytes(await embedText(mergedContent).catch(() => null));
        db.prepare('UPDATE memory SET content = ?, embedding = ?, last_used_at = ? WHERE id = ?')
          .run(mergedContent, emb, ts, existing.id);
        syncMemoryVectorByMemoryId(existing.id);
        result.merged++;
        result.ids.push(existing.id);
        continue;
      }
      const id = insertMemory(userId, agentId, content, item.tags, meta, type, undefined, item);
      result.created++;
      result.ids.push(id);
      continue;
    }

    // 语义去重：与同 user 同 type 既有记忆比余弦（profile 落库为 'agent'+空 agent_id）
    const emb = await embedText(content).catch(() => null);
    const storeType = type === 'profile' ? 'agent' : type;
    if (emb) {
      const sameType = db.prepare(
        type === 'profile'
          ? `SELECT * FROM memory WHERE user_id = ? AND type = 'agent' AND agent_id IS NULL AND embedding IS NOT NULL AND COALESCE(status, 'active') = 'active'`
          : `SELECT * FROM memory WHERE user_id = ? AND type = ? AND embedding IS NOT NULL AND COALESCE(status, 'active') = 'active'`,
      ).all(...(type === 'profile' ? [userId] : [userId, storeType])) as any[];
      let dup: any = null;
      let best = DEDUP_THRESHOLD;
      for (const row of sameType) {
        const v = bytesToVec(row.embedding);
        if (!v) continue;
        const sim = cosine(emb, v);
        if (sim > best) { best = sim; dup = row; }
      }
      if (dup) {
        // 同一事实的复述：更新原行（保留更长/更新的表述）
        const newContent = content.length >= (dup.content || '').length ? content : dup.content;
        const newEmb = newContent === content ? vecToBytes(emb) : dup.embedding;
        db.prepare('UPDATE memory SET content = ?, embedding = ?, last_used_at = ?, use_count = COALESCE(use_count,0)+1 WHERE id = ?')
          .run(newContent, newEmb, ts, dup.id);
        syncMemoryVectorByMemoryId(dup.id);
        result.updated++;
        result.ids.push(dup.id);
        continue;
      }
    }

    // 冲突标记：旧行打 superseded_by。
    // conflictsWith 可能是记忆 id，也可能是 LLM 描述的"被推翻的旧结论内容"——先按 id 查，查不到按内容/语义定位。
    if (item.conflictsWith) {
      try {
        let old = db.prepare('SELECT id, metadata_json FROM memory WHERE id = ? AND user_id = ?').get(item.conflictsWith, userId) as any;
        if (!old) {
          // 按内容定位：词面 LIKE 优先，其次 embedding 余弦最接近的
          const byLike = db.prepare(
            `SELECT id, metadata_json FROM memory WHERE user_id = ? AND content LIKE ? ORDER BY last_used_at DESC LIMIT 1`,
          ).get(userId, `%${String(item.conflictsWith).slice(0, 60)}%`) as any;
          if (byLike) {
            old = byLike;
          } else if (emb) {
            const rows = db.prepare(
              `SELECT id, metadata_json, embedding FROM memory WHERE user_id = ? AND embedding IS NOT NULL`,
            ).all(userId) as any[];
            let best = 0.75;
            for (const row of rows) {
              const v = bytesToVec(row.embedding);
              if (!v) continue;
              const sim = cosine(emb, v);
              if (sim > best) { best = sim; old = row; }
            }
          }
        }
        if (old) {
          const oldMeta = (() => { try { return JSON.parse(old.metadata_json || '{}'); } catch { return {}; } })();
          const newId = insertMemory(userId, agentId, content, item.tags, { ...(item.metadata || {}), supersedes: old.id }, type, emb, item);
          db.prepare(`UPDATE memory SET metadata_json = ?, status = 'superseded', superseded_at = ? WHERE id = ?`)
            .run(JSON.stringify({ ...oldMeta, superseded_by: newId, superseded_at: ts }), ts, old.id);
          removeMemoryVectorByMemoryId(old.id);
          result.created++;
          result.superseded++;
          result.ids.push(newId);
          bumpMemoryCache(userId);
          continue;
        }
      } catch { /* conflictsWith 非法时按普通写入 */ }
    }

    const id = insertMemory(userId, agentId, content, item.tags, item.metadata, type, emb, item);
    result.created++;
    result.ids.push(id);
  }

  if (result.created || result.updated || result.merged) bumpMemoryCache(userId);
  return result;
}

function insertMemory(
  userId: string, agentId: string | null, content: string,
  tags: string[] | undefined, metadata: Record<string, any> | undefined,
  type: string, emb?: number[] | null, options?: Pick<MemoryWriteItem, 'kind' | 'confidence' | 'sourceJson' | 'phrases'>,
): string {
  const id = 'mem_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const embBytes = emb !== undefined ? vecToBytes(emb) : null;
  // 存储归一化：profile 落库为 type='agent' 且 agent_id 为空
  const storeType = type === 'profile' ? 'agent' : type;
  const storeAgentId = type === 'profile' ? null : agentId;
  const meta = redactSensitiveMemoryData({ ...(metadata || {}) });
  const tagsJson = JSON.stringify(redactSensitiveMemoryData(Array.isArray(tags) ? tags : []));
  // ★ Octop 对照优化 ②：近义检索短语仅入词法索引，去重截断 ≤3，正文不含。
  const phrasesJson = (() => {
    const raw = Array.isArray(options?.phrases) ? options!.phrases! : [];
    const clean = [...new Set(raw.map((s) => String(s || '').trim()).filter(Boolean))].slice(0, 3);
    return clean.length ? JSON.stringify(clean) : null;
  })();
  if (type === 'daily' && !meta.date) meta.date = new Date().toISOString().slice(0, 10);
  db.prepare(
    `INSERT INTO memory
     (id, user_id, agent_id, content, tags_json, metadata_json, embedding, created_at, last_used_at,
      type, kind, status, confidence, source_json, search_phrases)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
  ).run(
    id,
    userId,
    storeAgentId,
    content,
    tagsJson,
    JSON.stringify(meta),
    embBytes,
    Date.now(),
    Date.now(),
    storeType,
    options?.kind || 'fact',
    Math.max(0, Math.min(1, Number(options?.confidence ?? 1))),
    options?.sourceJson ? JSON.stringify(redactSensitiveMemoryData(options.sourceJson)) : null,
    phrasesJson,
  );
  syncMemoryVectorByMemoryId(id);
  return id;
}

/** 手工编辑记忆正文后刷新语义向量与 memory_vec，避免旧向量继续参与召回。 */
export async function refreshMemoryEmbedding(userId: string, memoryId: string): Promise<void> {
  const row = db.prepare(
    `SELECT content FROM memory WHERE id = ? AND user_id = ? AND COALESCE(status, 'active') = 'active'`,
  ).get(memoryId, userId) as { content?: string } | undefined;
  if (!row?.content) return;
  const emb = vecToBytes(await embedText(row.content).catch(() => null));
  db.prepare('UPDATE memory SET embedding = ? WHERE id = ? AND user_id = ?').run(emb, memoryId, userId);
  syncMemoryVectorByMemoryId(memoryId);
  bumpMemoryCache(userId);
}

// ── 压缩前记忆抢救（pre-compaction flush，参考 OpenClaw） ──

export interface FlushParams {
  userId: string;
  conversationId: string;
  agentId?: string | null;
  platform: Platform;
  model: Model;
}

/**
 * 压缩前抢救：把即将被摘要吞掉的细节（关键数据/路径/ID/决定/用户纠正）写入记忆。
 * 静默执行：不插会话消息、不发聊天事件，失败仅打日志。
 *
 * ★★★ 2026-10-08 补强（本函数此前只覆盖"事实"，不覆盖"待办"）：
 *   原实现的结构化产出只有 `{"type":"daily|session","content":"一句话事实"}`，
 *   而 `writeMemoryItems` 的 type 白名单是 `['profile','agent','session','daily']` ——
 *   **没有任何类别承载"接下来该做什么"**。后果：若压缩时 `task_plan` 尚未建立
 *   （或建得不全），"下一步该干嘛"这个意图**只存在于即将被吞掉的对话里**，会被直接丢掉
 *   → 接力批次的模型不知道要接着做什么 → 要么从头再来、要么乱做。
 *
 * ★ 修法（两条独立的兜底，不互相依赖）：
 *   ① 抢救指令新增 `"type":"todo"` 类别，并在 prompt 里喂入**当前计划现状**（planText）——
 *      让 LLM 能判断"哪些待办是计划里还没有的"，只输出**增量待办**（避免与 plan 重复）。
 *   ② todo 条目**不写 memory 表**（那张表没有它的位置，见 writeMemoryItems 的 type 归一化），
 *      改为**追加进 task_plan**：新增的步骤进 task_plan_json + 镜像 plan.md，
 *      从而进入提示词的「接力棒」段落 → 下一步模型必然看得到。
 *   ★ 两条都做：① 保证 LLM 有产出能力，② 保证产出落到**模型真的会读到**的地方。
 */
export async function flushMemoriesBeforeCompression(params: FlushParams, toCompress: Message[]): Promise<void> {
  try {
    const msgs = toCompress.filter((m) => m.content || m.toolCalls?.length);
    if (msgs.length < 2) return;
    const transcript = msgs.slice(-20).map((m) => {
      const role = m.role === 'user' ? '用户' : m.role === 'assistant' ? '助手' : m.role;
      return `【${role}】【消息ID:${m.id}】\n${m.content || (m.toolCalls?.length ? '(调用工具)' : '')}`;
    }).join('\n\n---\n\n');

    // 当天 daily 现有内容（让 LLM 避免重复）
    const date = new Date().toISOString().slice(0, 10);
    const existingDaily = db.prepare(
      `SELECT content FROM memory WHERE user_id = ? AND type = 'daily' AND metadata_json LIKE ? ORDER BY last_used_at DESC LIMIT 1`,
    ).all(params.userId, `%"date":"${date}"%`)[0] as any;

    // ★ 计划现状：喂给 LLM 判"哪些待办是计划里还没有的"，避免把已登记的步骤重复输出成 todo。
    //   读不到（无计划）则留空 —— 此时抢救出的 todo 会被当作"计划还没立项"的补充步骤。
    const planText = (() => {
      try {
        const plan = loadPlanJson(params.conversationId);
        if (!plan?.steps?.length) return '';
        const lines = plan.steps.map((s: any, i: number) => {
          const mark = s.status === 'done' ? '[x]' : s.status === 'running' ? '[~]' : '[ ]';
          return `${i + 1}. ${mark} ${s.title}`;
        });
        return `## 当前任务计划（已登记，不要重复输出其中的步骤）\n${plan.title || '任务计划'}\n${lines.join('\n')}\n\n`;
      } catch { return ''; }
    })();

    const client = new LlmClient(params.platform, params.model);
    // ★ 必须显式标注 Message[]：内联数组字面量里的 role 会被推断为 string，
    //   而 chat() 形参要的是 Role 字面量联合 → 提成变量后类型不兼容（TS2345）。
    const reqMessages: Message[] = [
      {
        id: 'sys', conversationId: '', role: 'system', createdAt: 0,
        content: '你是记忆归档助手。以下对话片段即将被压缩丢失。请提取其中「尚未记录在现有记忆里」且后续步骤可能需要的信息，输出 JSON 数组。每项形如 {"type":"daily|session|todo","kind":"preference|decision|fact|experience|reference","sourceType":"user_statement|assistant_inference","evidenceMessageId":"对话里的消息ID","evidenceQuote":"该消息中的原文片段","risk":"low|medium|high","confidence":0.0,"content":"一句话事实，标识符原样保留"}。\n'
          + '· type=daily/session：关键数据、文件路径、ID、命令、决定、用户纠正/偏好等**事实**。\n'
          + '· type=todo：**尚未完成、且后续还要做的事**（下一步动作、待确认事项、待产出的文件）。\n'
          + '  只输出「当前任务计划」里**还没有的**待办；已在计划里的步骤不要重复输出。\n'
          + '  若对话已无未完成事项，不要输出 todo。\n'
          + '相对日期（如"昨天"）转为绝对日期。没有值得抢救的返回 []。只输出 JSON，不要解释。',
      },
      {
        id: 'usr', conversationId: '', role: 'user', createdAt: 0,
        content: (existingDaily ? `## 当天已记录（不要重复）\n${existingDaily.content}\n\n` : '')
          + planText
          + `## 即将压缩的对话\n${transcript}`,
      },
    ];
    // 优先用 json_object 模式；部分模型/网关（如 agnes 某些路径）会返回
    // 空 body 的 400 拒绝 response_format —— 此时去掉该参数重试一次，
    // parseExtractedItems 本就能从纯文本里抠出 JSON，不影响结果。
    let resp;
    try {
      resp = await client.chat(reqMessages, { temperature: 0.2, maxTokens: 1600, responseFormat: { type: 'json_object' } as any });
    } catch (e: any) {
      if (/LLM 请求失败: 400/.test(e?.message || '')) {
        logger.warn('[memory] 压缩前抢救: response_format=json_object 被拒(400)，去掉后重试');
        resp = await client.chat(reqMessages, { temperature: 0.2, maxTokens: 1600 });
      } else {
        throw e;
      }
    }

    const text = resp.delta?.content || '';
    const items = parseExtractedItems(text);
    if (!items.length && text.trim()) {
      // ★ 2026-10-14：INFO → WARN 并带长度/截断线索（此前静默丢数据时日志里翻不到痕迹）
      logger.warn(
        `[memory] 压缩前抢救: 模型输出无法解析为条目（len=${text.length}${text.length >= 1600 ? '，疑似被 maxTokens 截断' : ''}），本次抢救已丢弃。前120字:`,
        text.slice(0, 120),
      );
    }

    // ★ todo 与事实**分流**（2026-10-08）：
    //   · todo → 追加进 task_plan（提示词「接力棒」段会读到 → 下一步必然可见）。
    //     绝不能塞进 memory 表：writeMemoryItems 的 type 白名单是
    //     ['profile','agent','session','daily']，`todo` 会被**静默降级成 agent**，
    //     变成一条平铺事实混在记忆里，既不会被当计划执行、又污染记忆检索。
    //   · daily/session → 进入记忆候选；省心/平衡模式按来源和风险决定是否自动生效。
    const todoItems = items.filter((x) => x?.type === 'todo' && typeof x?.content === 'string' && x.content.trim());
    const factItems = items.filter((x) => x?.type !== 'todo');

    if (todoItems.length && params.conversationId) {
      try {
        const existing = loadPlanJson(params.conversationId);
        const known = new Set((existing?.steps || []).map((s: any) => String(s.title || '').trim()));
        const fresh = todoItems
          .map((x) => String(x.content).trim())
          .filter((t) => t && !known.has(t));
        if (fresh.length) {
          const steps = [
            ...((existing?.steps || []) as any[]),
            ...fresh.map((title) => ({ title, status: 'pending' })),
          ];
          // 展开原计划：createdAt / 计划级时间必须原样保留 ——
          // 重建对象会把它丢掉，之后 done 步骤的耗时兜底起点就退回"现在"。
          const plan = { ...(existing || {}), title: existing?.title || '任务计划（压缩前抢救）', steps };
          savePlanJson(params.conversationId, plan as any);
          await writeTaskPlanFile(params.conversationId, plan as any);
          logger.info(`[memory] 压缩前抢救: +${fresh.length} 条待办已并入任务计划`);
        }
      } catch (e: any) {
        logger.warn('[memory] 压缩前抢救: 待办并入计划失败:', e?.message || e);
      }
    }

    const sourceMessages = msgs.slice(-20).map((m) => ({ id: m.id, role: m.role, content: m.content || '' }));
    const candidatesToSubmit: MemoryCandidateInput[] = factItems
      .filter((x) => x?.content && typeof x.content === 'string')
      .slice(0, 8)
      .map((x) => {
        const claimedUser = x.sourceType === 'user_statement';
        const evidence = verifyMemoryEvidence({
          messageId: x.evidenceMessageId,
          quote: x.evidenceQuote,
          claimedUserStatement: claimedUser,
        }, sourceMessages, sourceMessages.map((m) => m.id));
        return {
          action: 'add',
          memoryType: x.type === 'daily' ? 'daily' : 'session',
          kind: typeof x.kind === 'string' ? x.kind : 'fact',
          scopeType: x.type === 'daily' ? 'user' : 'session',
          scopeId: params.conversationId,
          agentId: params.agentId ?? null,
          conversationId: params.conversationId,
          content: String(x.content),
          sourceType: claimedUser && evidence.valid && evidence.actualRole === 'user'
            ? 'user_statement'
            : 'flush',
          risk: evidence.valid
            ? (x.risk === 'low' || x.risk === 'high' ? x.risk : 'medium')
            : 'medium',
          confidence: evidence.valid
            ? Math.max(0, Math.min(1, Number(x.confidence ?? 0.7)))
            : Math.min(0.6, Math.max(0, Number(x.confidence ?? 0.7))),
          reasons: [
            '压缩前抢救：该信息即将离开上下文窗口，但后续任务可能仍需要。',
            ...(evidence.valid ? ['已核对对话原文引用。'] : [`证据校验未通过：${evidence.reason}。`]),
          ],
          source: {
            conversationId: params.conversationId,
            flush: true,
            sourceType: claimedUser && evidence.valid && evidence.actualRole === 'user' ? 'user_statement' : 'flush',
            evidenceMessageId: evidence.messageId || x.evidenceMessageId,
            evidenceQuote: evidence.quote || x.evidenceQuote,
            evidenceValidated: evidence.valid,
            evidenceReason: evidence.reason,
          },
        };
      });
    if (candidatesToSubmit.length) {
      const r = await submitMemoryCandidates(params.userId, candidatesToSubmit);
      logger.info(
        `[memory] 压缩前抢救: 候选 ${r.created} / 自动 ${r.autoApproved} / 待确认 ${r.pending} / 敏感跳过 ${r.skippedSensitive}`,
      );
    }
  } catch (e: any) {
    logger.error('[memory] 压缩前抢救失败:', e?.message || e);
  }
}
