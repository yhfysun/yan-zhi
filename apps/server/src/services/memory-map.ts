// 记忆地图：主题节点 + L0/L1 摘要（2026-12-08 自研，替代外部上下文数据库方案）。
// 设计约束：只做"先缩范围"，不改 memory-service 原有的 rel/rec/type 打分与预算逻辑。
// 节点路径是物化路径（/a/b），子树查询走 LIKE 前缀，不递归；存量 node_id=NULL 的记忆永远保底参与。
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { createLogger } from './logger.js';

const logger = createLogger('memory-map');

export type MemoryScopeType = 'global' | 'space' | 'agent' | 'task';
export type MemoryNodeKind = 'directory' | 'topic' | 'experience';
export type TraceLevel = 'L0' | 'L1';

export interface MemoryNodeRow {
  id: string;
  user_id: string;
  scope_type: MemoryScopeType;
  scope_id: string | null;
  parent_id: string | null;
  path: string;
  title: string;
  kind: MemoryNodeKind;
  abstract: string | null;
  overview: string | null;
  version: number;
  source_json: string | null;
  created_at: number;
  updated_at: number;
}

export interface MemoryScope {
  spaceId?: string;
  agentId?: string;
  nodePath?: string;
}

export interface MemoryTraceItem {
  nodeId: string;
  nodePath: string;
  nodeTitle: string;
  nodeScore: number;
  level: TraceLevel;
  matchedBy: 'vector' | 'keyword';
}

export interface NodeSelection {
  ids: string[];
  traces: MemoryTraceItem[];
}

export interface MemoryNodeInput {
  userId: string;
  title: string;
  scopeType?: MemoryScopeType;
  scopeId?: string | null;
  parentId?: string | null;
  path?: string;
  kind?: MemoryNodeKind;
  source?: Record<string, unknown>;
}

export interface SummaryUpdate {
  abstract: string;
  overview: string;
  vector?: number[] | null;
}

const MAX_DEPTH = 4;
const PATH_SEGMENT = /^[a-z0-9_-]{1,48}$/;

/** 路径规范化：统一前导 /、去重复斜杠；段只允许小写字母数字下划线连字符，深度 ≤4。 */
export function normalizePath(raw: string): string {
  const parts = String(raw || '')
    .split('/')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!parts.length) throw new Error('记忆节点路径不能为空');
  if (parts.length > MAX_DEPTH) throw new Error(`记忆节点路径深度不能超过 ${MAX_DEPTH}`);
  for (const part of parts) {
    if (!PATH_SEGMENT.test(part)) throw new Error(`记忆节点路径段非法: ${part}`);
  }
  return `/${parts.join('/')}`;
}

/** 从父路径和标题推导子路径；无父节点则从根开始。 */
export function derivePath(parentPath: string | null, title: string): string {
  const slug = String(title || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_\-\u4e00-\u9fff]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  // 中文标题无法直接进路径时，退化为稳定 hash 段
  const segment = PATH_SEGMENT.test(slug) ? slug : `n-${hashSegment(title)}`;
  return normalizePath(parentPath ? `${parentPath}/${segment}` : `/${segment}`);
}

function hashSegment(value: string): string {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).slice(0, 12);
}

export function escapeLike(value: string): string {
  return String(value).replace(/[\\%_]/g, (c) => `\\${c}`);
}

function fromRow(row: any): MemoryNodeRow {
  return {
    id: row.id,
    user_id: row.user_id,
    scope_type: row.scope_type || 'global',
    scope_id: row.scope_id || null,
    parent_id: row.parent_id || null,
    path: row.path,
    title: row.title,
    kind: row.kind || 'topic',
    abstract: row.abstract || null,
    overview: row.overview || null,
    version: Number(row.version || 0),
    source_json: row.source_json || null,
    created_at: Number(row.created_at || 0),
    updated_at: Number(row.updated_at || 0),
  };
}

function vecFromBlob(b: unknown): number[] | null {
  if (!b) return null;
  try {
    const buf = b as Buffer;
    return Array.from(new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4));
  } catch { return null; }
}

function vecToBlob(v: number[] | null | undefined): Buffer | null {
  if (!v?.length) return null;
  return Buffer.from(new Float32Array(v).buffer);
}

/** 创建节点；同 user + 同 path 幂等返回既有节点。 */
export function createMemoryNode(input: MemoryNodeInput): MemoryNodeRow {
  const userId = String(input.userId || '');
  if (!userId) throw new Error('userId 必填');
  if (!input.title?.trim()) throw new Error('节点标题必填');
  let parent: MemoryNodeRow | undefined;
  if (input.parentId) {
    parent = getMemoryNode(input.parentId, userId);
    if (!parent) throw new Error('父节点不存在');
  }
  const path = normalizePath(input.path || derivePath(parent?.path || null, input.title));
  const existing = db.prepare('SELECT * FROM memory_node WHERE user_id = ? AND path = ?').get(userId, path) as any;
  if (existing) return fromRow(existing);
  const now = Date.now();
  const id = `memnode_${randomUUID()}`;
  db.prepare(
    `INSERT INTO memory_node
     (id, user_id, scope_type, scope_id, parent_id, path, title, kind, abstract, overview, embedding, version, source_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 0, ?, ?, ?)`,
  ).run(
    id,
    userId,
    input.scopeType || parent?.scope_type || 'global',
    input.scopeId ?? parent?.scope_id ?? null,
    input.parentId || parent?.id || null,
    path,
    input.title.trim(),
    input.kind || 'topic',
    JSON.stringify(input.source || {}),
    now,
    now,
  );
  return getMemoryNode(id, userId)!;
}

export function getMemoryNode(id: string, userId: string): MemoryNodeRow | undefined {
  const row = db.prepare('SELECT * FROM memory_node WHERE id = ? AND user_id = ?').get(id, userId) as any;
  return row ? fromRow(row) : undefined;
}

export function getMemoryNodeByPath(path: string, userId: string): MemoryNodeRow | undefined {
  const row = db.prepare('SELECT * FROM memory_node WHERE user_id = ? AND path = ?').get(userId, normalizePath(path)) as any;
  return row ? fromRow(row) : undefined;
}

export function listMemoryNodes(userId: string, scope?: MemoryScope): MemoryNodeRow[] {
  const where: string[] = ['user_id = ?'];
  const args: any[] = [userId];
  if (scope?.spaceId) { where.push("scope_type = 'space' AND scope_id = ?"); args.push(scope.spaceId); }
  if (scope?.agentId) { where.push("scope_type = 'agent' AND scope_id = ?"); args.push(scope.agentId); }
  if (scope?.nodePath) { where.push("path LIKE ? ESCAPE '\\'"); args.push(`${escapeLike(normalizePath(scope.nodePath))}%`); }
  const rows = db.prepare(`SELECT * FROM memory_node WHERE ${where.join(' AND ')} ORDER BY path`).all(...args) as any[];
  return rows.map(fromRow);
}

function cosine(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < n; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

/** 更新 L0/L1 与摘要向量，version 递增驱动缓存失效。 */
export function updateNodeSummary(id: string, userId: string, summary: SummaryUpdate): MemoryNodeRow | undefined {
  const node = getMemoryNode(id, userId);
  if (!node) return undefined;
  db.prepare(
    `UPDATE memory_node SET abstract = ?, overview = ?, embedding = ?, version = version + 1, updated_at = ?
     WHERE id = ? AND user_id = ?`,
  ).run(summary.abstract, summary.overview, vecToBlob(summary.vector), Date.now(), id, userId);
  return getMemoryNode(id, userId);
}

/** 把一条记忆挂到节点；node_id 为空表示退回未分类。 */
export function attachMemoryToNode(memoryId: string, nodeId: string | null, userId: string): boolean {
  const info = nodeId
    ? db.prepare('UPDATE memory SET node_id = ? WHERE id = ? AND user_id = ?').run(nodeId, memoryId, userId)
    : db.prepare('UPDATE memory SET node_id = NULL WHERE id = ? AND user_id = ?').run(memoryId, userId);
  return Number(info.changes) > 0;
}

/** 一次取出节点摘要向量（2026-12-08）：此前在循环里逐节点 SELECT，节点多时是 N 次查询。 */
function loadNodeEmbeddings(userId: string, ids: string[]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  if (!ids.length) return out;
  const ph = ids.map(() => '?').join(',');
  const rows = db.prepare(`SELECT id, embedding FROM memory_node WHERE user_id = ? AND id IN (${ph})`).all(userId, ...ids) as any[];
  for (const row of rows) {
    const vec = vecFromBlob(row.embedding);
    if (vec) out.set(String(row.id), vec);
  }
  return out;
}

/** 选中节点的自身 id + 所有子孙 id（按物化路径前缀，含边界保护）。 */
export function descendantNodeIds(userId: string, rootIds: string[]): string[] {
  if (!rootIds.length) return [];
  const roots = db.prepare(`SELECT id, path FROM memory_node WHERE user_id = ?`).all(userId) as Array<{ id: string; path: string }>;
  const byId = new Map(roots.map((r) => [r.id, r.path]));
  const prefixes = rootIds.map((id) => byId.get(id)).filter((p): p is string => !!p);
  if (!prefixes.length) return [];
  const out = roots
    .filter((r) => prefixes.some((p) => r.path === p || r.path.startsWith(`${p}/`)))
    .map((r) => r.id);
  return [...new Set([...rootIds, ...out])];
}

/** 摘要词面：中文二元组 + 拉丁词，与 memory-service 的 tokenize 同思路但独立，避免循环依赖。 */
function nodeTokens(text: string): string[] {
  const tokens: string[] = [];
  tokens.push(...(text.toLowerCase().match(/[a-z0-9_\-]{2,}/g) || []));
  for (const seg of text.match(/[\u4e00-\u9fff]+/g) || []) {
    for (let i = 0; i < seg.length - 1; i++) tokens.push(seg.slice(i, i + 2));
  }
  return [...new Set(tokens)];
}

const MIN_NODE_REL = 0.2;

/**
 * Stage 1：按 scope + 摘要相关性挑出 top N 节点及其子孙。
 * 不调 LLM；有向量走余弦，无向量退词面。无命中时 ids 为空，由调用方回退全量。
 */
export function selectMemoryNodes(
  userId: string,
  queryVec: number[] | null,
  query: string,
  scope: MemoryScope | undefined,
  limit = 3,
): NodeSelection {
  const nodes = listMemoryNodes(userId, scope);
  if (!nodes.length) return { ids: [], traces: [] };
  const qTokens = nodeTokens(query);
  const embeddings = loadNodeEmbeddings(userId, nodes.map((n) => n.id));
  const scored = nodes.map((node): MemoryTraceItem | null => {
    let score = 0;
    let level: TraceLevel = 'L1';
    let matchedBy: 'vector' | 'keyword' = 'keyword';
    const nodeVec = embeddings.get(node.id) || null;
    if (queryVec && nodeVec) {
      score = Math.max(0, Math.min(1, cosine(queryVec, nodeVec)));
      matchedBy = 'vector';
      if (score < MIN_NODE_REL) return null;
      // 摘要层级：L0 命中优先标 L0，便于 UI 展示"看了一句话就命中"
      const aTokens = nodeTokens(node.abstract || '');
      if (qTokens.length && aTokens.some((t) => qTokens.includes(t))) level = 'L0';
    } else {
      const text = `${node.title} ${node.abstract || ''} ${node.overview || ''}`.toLowerCase();
      const hits = qTokens.filter((t) => text.includes(t)).length;
      if (!hits) return null;
      score = Math.min(1, 0.3 + 0.5 * (hits / qTokens.length));
      if (node.abstract && qTokens.some((t) => node.abstract!.toLowerCase().includes(t))) level = 'L0';
    }
    return { nodeId: node.id, nodePath: node.path, nodeTitle: node.title, nodeScore: Number(score.toFixed(4)), level, matchedBy };
  }).filter((x): x is MemoryTraceItem => !!x);
  scored.sort((a, b) => b.nodeScore - a.nodeScore);
  const picked = scored.slice(0, Math.max(1, Math.min(limit, 10)));
  try {
    return { ids: descendantNodeIds(userId, picked.map((p) => p.nodeId)), traces: picked };
  } catch (e) {
    logger.warn('[memory-map] 子树展开失败，退回当前节点:', e);
    return { ids: picked.map((p) => p.nodeId), traces: picked };
  }
}

/** 摘要版本汇总：参与 system prompt 稳定前缀的缓存键。 */
export function getMemoryMapVersion(userId: string): number {
  const row = db.prepare('SELECT COALESCE(SUM(version), 0) AS v, COUNT(*) AS n FROM memory_node WHERE user_id = ?').get(userId) as any;
  return Number(row?.v || 0) + Number(row?.n || 0);
}

/** 重建某节点摘要时，清空进程内缓存由调用方负责（memory-service.bumpMemoryCache）。 */
export function touchMemoryMap(userId: string, nodeId: string): void {
  db.prepare('UPDATE memory_node SET version = version + 1, updated_at = ? WHERE id = ? AND user_id = ?').run(Date.now(), nodeId, userId);
}

