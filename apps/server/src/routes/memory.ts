// 多层记忆接口（daily=每日聚合 / session=会话 / agent=智能体长期）。
// 检索与写入统一走 memory-service（加权检索/去重/冲突处理），LLM 抽取在任务侧完成后调用写入。
import { Router } from 'express';
import { db } from '../db.js';
import { authMiddleware } from '../auth.js';
import {
  retrieveRelevantMemories, formatMemoryContext, bumpMemoryUsage,
  writeMemoryItems, bumpMemoryCache, refreshMemoryEmbedding, type MemoryWriteItem,
} from '../services/memory-service.js';
import { runDreamingForUser, getDreamingConfig, setDreamingConfig } from '../services/memory-dreaming.js';
import {
  decideMemoryCandidate,
  deleteMemoryWithRecovery,
  getMemoryGovernanceConfig,
  getMemoryGovernanceStats,
  listMemoryCandidates,
  listMemoryDecisions,
  listMemoryTombstones,
  recordManualMemoryDecision,
  restoreMemoryTombstone,
  setMemoryGovernanceConfig,
  undoMemoryDecision,
} from '../services/memory-candidates.js';
import { classifySensitiveMemoryContent } from '../services/memory-sensitive.js';
import {
  getMemoryNode, listMemoryNodes, type MemoryScope,
} from '../services/memory-map.js';
import { refreshNodeSummary } from '../services/memory-summary.js';
import {
  getMemoryObservability,
  getMemoryProductionObservability,
  memoryMetricsServiceTokenConfigured,
  renderMemoryPrometheusMetrics,
  retryMemoryExtractJob,
  verifyMemoryMetricsAuthorization,
} from '../services/memory-observability.js';

const router = Router();

// Prometheus/BI 拉取入口。配置 MEMORY_METRICS_TOKEN 后使用服务令牌；
// 未配置时降级为当前登录用户的可观测快照，避免默认暴露全系统数据。
router.get('/metrics', (_req, res, next) => {
  const days = Math.max(1, Math.min(Number(_req.query.days) || 7, 365));
  if (memoryMetricsServiceTokenConfigured()) {
    if (!verifyMemoryMetricsAuthorization(_req.headers.authorization)) {
      res.status(401).type('text/plain').send('unauthorized\n');
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(renderMemoryPrometheusMetrics(getMemoryProductionObservability(days)));
    return;
  }
  authMiddleware(_req, res, () => {
    const userId = _req.user?.userId;
    if (!userId) {
      res.status(401).type('text/plain').send('unauthorized\n');
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(renderMemoryPrometheusMetrics(getMemoryObservability(userId, days)));
  });
});

router.use(authMiddleware);

const VALID_TYPES = new Set(['daily', 'session', 'agent', 'pet']);

function normType(t: unknown): string {
  const v = String(t || 'agent');
  return VALID_TYPES.has(v) ? v : 'agent';
}

// GET /api/memory/search?query=&type=&agentId=&topK=&budget= —— 加权检索（recency×relevancy×type），命中刷新使用计数
router.get('/search', async (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const query = String(_req.query.query || '').trim();
    const type = normType(_req.query.type);
    const agentId = String(_req.query.agentId || '');
    const topK = Math.min(Number(_req.query.topK) || 5, 20);
    const budget = Number(_req.query.budget) || undefined;
    const items = await retrieveRelevantMemories(userId, agentId || null, query, { topK, tokenBudget: budget });
    const filtered = type ? items.filter((m) => m.type === type || (type === 'agent' && m.type === 'profile')) : items;
    if (filtered.length) bumpMemoryUsage(filtered.map((m) => m.id));
    const rows = filtered.map((m) => db.prepare('SELECT * FROM memory WHERE id = ?').get(m.id));
    res.json({ data: rows.filter(Boolean) });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    res.status(message.includes('敏感内容') ? 400 : 500).json({ error: message });
  }
});

// GET /api/memory/inject?query=&agentId=&conversationId= —— 调试端点：预览记忆注入效果（分项得分 + 格式化文本）
router.get('/inject', async (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const query = String(_req.query.query || '').trim();
    if (!query) { res.status(400).json({ error: 'query 为必填项' }); return; }
    const agentId = String(_req.query.agentId || '') || null;
    const conversationId = String(_req.query.conversationId || '') || undefined;
    const items = await retrieveRelevantMemories(userId, agentId, query, { conversationId, withScores: true });
    res.json({
      data: items,
      formatted: formatMemoryContext(items),
      count: items.length,
    });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    res.status(message.includes('敏感内容') ? 400 : 500).json({ error: message });
  }
});

// GET /api/memory/recent?type=&agentId=&limit= —— 拉取近期记忆（对话前注入用，可多 type 逗号分隔）
router.get('/recent', (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const typeRaw = String(_req.query.type || 'agent,daily,session');
    const types = typeRaw.split(',').map(normType).filter((t) => VALID_TYPES.has(t));
    const agentId = String(_req.query.agentId || '');
    const conversationId = String(_req.query.conversationId || '');
    const limit = Math.min(Number(_req.query.limit) || 10, 50);
    const placeholders = types.map(() => '?').join(',');
    const args: unknown[] = [userId, ...types];
    if (agentId) args.push(agentId);
    const whereAgent = agentId ? ' AND agent_id = ?' : '';
    // session 记忆按当前会话过滤（metadata.conversationId 匹配）；其余类型不受会话限制
    const whereSession = conversationId
      ? ` AND (type != 'session' OR metadata_json LIKE ?)`
      : '';
    if (conversationId) args.push(`%"conversationId":"${conversationId}"%`);
    const rows = db.prepare(
      `SELECT * FROM memory WHERE user_id = ? AND COALESCE(status, 'active') = 'active'
       AND type IN (${placeholders})${whereAgent}${whereSession}
       ORDER BY last_used_at DESC LIMIT ?`,
    ).all(...args, limit);
    res.json({ data: rows });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    res.status(message.includes('敏感内容') ? 400 : 500).json({ error: message });
  }
});

// POST /api/memory/create —— 写入一条记忆（UI 抽取结果或手动），统一走 writeMemoryItems（含语义去重）
router.post('/create', async (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const content = String(_req.body?.content || '').trim();
    if (!content) { res.status(400).json({ error: 'content 为必填项' }); return; }
    const type = normType(_req.body?.type);
    const agentId = _req.body?.agentId ? String(_req.body.agentId) : null;
    const tags = Array.isArray(_req.body?.tags) ? _req.body.tags : [];
    const metadata = _req.body?.metadata || {};
    const kind = String(_req.body?.kind || 'fact');
    const confidence = Math.max(0, Math.min(1, Number(_req.body?.confidence ?? 1)));
    const sourceJson = _req.body?.source && typeof _req.body.source === 'object' ? _req.body.source : {};
    const r = await writeMemoryItems(userId, agentId, [{
      type: type as MemoryWriteItem['type'],
      content,
      tags,
      metadata,
      kind,
      confidence,
      sourceJson,
    }]);
    recordManualMemoryDecision(userId, 'manual:create', userId, r.ids);
    // 去重更新时没有新行；返回最新一条该内容的记忆
    const row = r.ids.length
      ? db.prepare('SELECT * FROM memory WHERE id = ? AND user_id = ?').get(r.ids[r.ids.length - 1], userId)
      : db.prepare(
        `SELECT * FROM memory WHERE user_id = ? AND content = ?
         ORDER BY last_used_at DESC LIMIT 1`,
      ).get(userId, content);
    res.json({ data: row, ...r });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    res.status(message.includes('敏感内容') ? 400 : 500).json({ error: message });
  }
});

// POST /api/memory/upsert-daily —— 每日记忆：按自然天聚合（当天已存在 daily 则合并追加，否则新建）
router.post('/upsert-daily', async (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const content = String(_req.body?.content || '').trim();
    if (!content) { res.status(400).json({ error: 'content 为必填项' }); return; }
    const agentId = _req.body?.agentId ? String(_req.body.agentId) : null;
    const date = String(_req.body?.date || new Date().toISOString().slice(0, 10));
    const metadata = { ...(_req.body?.metadata || {}), date };
    // writeMemoryItems 内部对 daily 按自然天+agent 归属合并；指定历史日期时直接按 metadata 落库
    const r = await writeMemoryItems(userId, agentId, [{ type: 'daily', content, metadata }]);
    recordManualMemoryDecision(userId, 'manual:create', userId, r.ids);
    bumpMemoryCache(userId);
    const row = db.prepare(
      `SELECT * FROM memory WHERE user_id = ? AND type = 'daily' AND metadata_json LIKE ? ORDER BY last_used_at DESC LIMIT 1`,
    ).get(userId, `%"date":"${date}"%`);
    res.json({ data: row, merged: r.merged > 0 });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    res.status(message.includes('敏感内容') ? 400 : 500).json({ error: message });
  }
});

// ===== 记忆治理：候选、决策、恢复与自动化配置 =====

router.get('/governance/stats', (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    res.json({ data: getMemoryGovernanceStats(userId) });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get('/observability', (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const days = Math.min(Math.max(Number(_req.query.days) || 7, 1), 365);
    res.json({ data: getMemoryObservability(userId, days) });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post('/extract-jobs/:id/retry', (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const retried = retryMemoryExtractJob(userId, String(_req.params.id || ''));
    if (!retried) { res.status(404).json({ error: '失败任务不存在或状态已变化' }); return; }
    res.json({ data: { retried: true, observability: getMemoryObservability(userId) } });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get('/candidates', (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const limit = Math.min(Number(_req.query.limit) || 50, 100);
    const page = Math.max(Number(_req.query.page) || 1, 1);
    const result = listMemoryCandidates(userId, {
      status: String(_req.query.status || 'pending'),
      risk: String(_req.query.risk || ''),
      keyword: String(_req.query.keyword || ''),
      limit,
      offset: (page - 1) * limit,
    });
    res.json({ data: result.rows, total: result.total, page, pageSize: limit });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post('/candidates/:id/decision', async (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const decision = String(_req.body?.decision || '');
    if (decision !== 'approve' && decision !== 'reject') {
      res.status(400).json({ error: 'decision 必须为 approve 或 reject' });
      return;
    }
    const result = await decideMemoryCandidate(
      userId,
      String(_req.params.id || ''),
      decision,
      userId,
      'human',
      String(_req.body?.note || ''),
      typeof _req.body?.content === 'string' ? _req.body.content : undefined,
    );
    bumpMemoryCache(userId);
    res.json({ data: result });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post('/candidates/bulk-decision', async (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const decision = String(_req.body?.decision || '');
    const ids = Array.isArray(_req.body?.ids) ? _req.body.ids.map(String).filter(Boolean) : [];
    if (decision !== 'approve' && decision !== 'reject') {
      res.status(400).json({ error: 'decision 必须为 approve 或 reject' });
      return;
    }
    if (!ids.length) {
      res.status(400).json({ error: 'ids 不能为空' });
      return;
    }
    const results: any[] = [];
    const errors: Array<{ id: string; error: string }> = [];
    for (const id of ids.slice(0, 50)) {
      try {
        results.push(await decideMemoryCandidate(userId, id, decision, userId, 'human', String(_req.body?.note || '')));
      } catch (e: unknown) {
        errors.push({ id, error: e instanceof Error ? e.message : String(e) });
      }
    }
    bumpMemoryCache(userId);
    res.json({ data: { processed: results.length, errors } });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get('/decisions', (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const page = Math.max(Number(_req.query.page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(_req.query.pageSize) || 20, 1), 100);
    const days = Math.min(Math.max(Number(_req.query.days) || 0, 0), 3650);
    const result = listMemoryDecisions(userId, {
      limit: pageSize,
      offset: (page - 1) * pageSize,
      category: String(_req.query.category || 'all'),
      keyword: String(_req.query.keyword || ''),
      from: days ? Date.now() - days * 86_400_000 : undefined,
    });
    res.json({ data: result.rows, total: result.total, page, pageSize });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post('/decisions/:id/undo', async (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const result = await undoMemoryDecision(userId, String(_req.params.id || ''), userId);
    bumpMemoryCache(userId);
    res.json({ data: result });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get('/tombstones', (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    res.json({ data: listMemoryTombstones(userId, Number(_req.query.limit) || 50) });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post('/tombstones/:id/restore', async (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const result = await restoreMemoryTombstone(userId, String(_req.params.id || ''), userId);
    bumpMemoryCache(userId);
    res.json({ data: result });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get('/governance-config', (_req, res) => {
  res.json({ data: getMemoryGovernanceConfig() });
});

router.patch('/governance-config', (_req, res) => {
  try {
    const cfg = setMemoryGovernanceConfig({
      mode: ['strict', 'balanced', 'effortless'].includes(String(_req.body?.mode))
        ? _req.body.mode
        : undefined,
      notifyThreshold: _req.body?.notifyThreshold,
      candidateExpireDays: _req.body?.candidateExpireDays,
      restoreDays: _req.body?.restoreDays,
    });
    res.json({ data: cfg });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// 维度映射（方案A）：前端 dimension → SQL 条件
//   daily    → type = 'daily'
//   session  → type = 'session'
//   agent    → type = 'agent' AND agent_id IS NOT NULL（智能体记忆）
//   profile  → type = 'agent' AND agent_id IS NULL（用户个人画像）
const VALID_DIMENSIONS = new Set(['profile', 'agent', 'session', 'daily', 'pet']);

// GET /api/memory/list?dimension=&agentId=&keyword=&page=&pageSize= —— 分页查询记忆（按维度/关键词过滤）
// 记忆地图（2026-12-08）：目录树 / 节点详情 / 命中轨迹，均按 user_id 隔离。
router.get('/nodes', (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const scope: MemoryScope = {
      spaceId: String(_req.query.spaceId || '').trim() || undefined,
      nodePath: String(_req.query.nodePath || '').trim() || undefined,
    };
    res.json({ data: listMemoryNodes(userId, scope) });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get('/nodes/:id', (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const node = getMemoryNode(String(_req.params.id || ''), userId);
    if (!node) { res.status(404).json({ error: '记忆节点不存在' }); return; }
    const memories = db.prepare(
      `SELECT id, content, kind, created_at, last_used_at FROM memory
       WHERE user_id = ? AND node_id = ? AND COALESCE(status, 'active') = 'active'
       ORDER BY last_used_at DESC LIMIT 100`,
    ).all(userId, node.id);
    res.json({ node, memories });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// 手动重建单个节点的 L0/L1 摘要（异步生成，失败保留旧值）
router.post('/nodes/:id/rebuild-summary', async (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const id = String(_req.params.id || '');
    if (!getMemoryNode(id, userId)) { res.status(404).json({ error: '记忆节点不存在' }); return; }
    const summary = await refreshNodeSummary(userId, id);
    res.json({ ok: true, rebuilt: !!summary, node: getMemoryNode(id, userId) });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get('/recall-trace', (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const conversationId = String(_req.query.conversationId || '').trim() || null;
    const rows = db.prepare(
      `SELECT id, query_hash, trace_json, result_count, created_at FROM memory_recall_metric
       WHERE user_id = ? AND trace_json IS NOT NULL AND (? IS NULL OR conversation_id = ?)
       ORDER BY rowid DESC LIMIT 30`,
    ).all(userId, conversationId, conversationId) as any[];
    res.json({
      data: rows.map((r) => ({
        id: r.id,
        queryHash: r.query_hash,
        resultCount: r.result_count,
        createdAt: r.created_at,
        trace: (() => { try { return JSON.parse(r.trace_json); } catch { return []; } })(),
      })),
    });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get('/list', (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const dimension = String(_req.query.dimension || '').trim();
    if (!VALID_DIMENSIONS.has(dimension)) {
      res.status(400).json({ error: 'dimension 取值必须为 profile|agent|session|daily|pet' });
      return;
    }
    const agentId = String(_req.query.agentId || '').trim();
    const keyword = String(_req.query.keyword || '').trim();
    const page = Math.max(Number(_req.query.page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(_req.query.pageSize) || 20, 1), 100);
    const offset = (page - 1) * pageSize;

    // 组装 WHERE 条件（user_id 必带，防越权）
    let whereClause = `user_id = ? AND COALESCE(status, 'active') = 'active'`;
    const args: unknown[] = [userId];
    if (dimension === 'daily') {
      whereClause += ` AND type = 'daily'`;
    } else if (dimension === 'session') {
      whereClause += ` AND type = 'session'`;
    } else if (dimension === 'agent') {
      whereClause += ` AND type = 'agent' AND agent_id IS NOT NULL`;
    } else if (dimension === 'pet') {
      whereClause += ` AND type = 'pet'`;
    } else {
      whereClause += ` AND type = 'agent' AND agent_id IS NULL`;
    }
    if (agentId) {
      whereClause += ` AND agent_id = ?`;
      args.push(agentId);
    }
    if (keyword) {
      whereClause += ` AND content LIKE ?`;
      args.push(`%${keyword}%`);
    }

    const total = (db.prepare(`SELECT COUNT(*) AS c FROM memory WHERE ${whereClause}`).get(...args) as { c: number }).c;
    const rows = db.prepare(
      `SELECT * FROM memory WHERE ${whereClause} ORDER BY last_used_at DESC LIMIT ? OFFSET ?`,
    ).all(...args, pageSize, offset);
    res.json({ data: rows, total, page, pageSize });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// PATCH /api/memory/:id —— 更新单条记忆（content/tags/metadata 任选），同步刷新 last_used_at
router.patch('/:id', async (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const id = String(_req.params.id || '');
    // WHERE 带 user_id 防越权改别人记忆
    const existing = db.prepare(
      `SELECT * FROM memory WHERE id = ? AND user_id = ? AND COALESCE(status, 'active') = 'active'`,
    ).get(id, userId) as any;
    if (!existing) { res.status(404).json({ error: '记忆不存在或不属于当前用户' }); return; }

    const sets: string[] = [];
    const args: unknown[] = [];
    if (_req.body?.content !== undefined) {
      const content = String(_req.body.content).trim();
      if (!content) { res.status(400).json({ error: 'content 不能为空' }); return; }
      const sensitive = classifySensitiveMemoryContent(content);
      if (sensitive.sensitive) {
        res.status(400).json({ error: `敏感内容不能写入记忆：${sensitive.reason}` });
        return;
      }
      sets.push('content = ?');
      args.push(content);
    }
    if (_req.body?.tags !== undefined) {
      sets.push('tags_json = ?');
      args.push(JSON.stringify(Array.isArray(_req.body.tags) ? _req.body.tags : []));
    }
    if (_req.body?.metadata !== undefined) {
      sets.push('metadata_json = ?');
      args.push(JSON.stringify(_req.body.metadata || {}));
    }
    if (sets.length === 0) {
      res.status(400).json({ error: '未提供要更新的字段（content/tags/metadata）' });
      return;
    }
    sets.push('last_used_at = ?');
    args.push(Date.now());
    args.push(id, userId);
    db.prepare(`UPDATE memory SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(...args);
    if (_req.body?.content !== undefined) await refreshMemoryEmbedding(userId, id);
    bumpMemoryCache(userId);
    recordManualMemoryDecision(userId, 'manual:update', userId, [id], {
      memories: [{ id, content: existing.content, status: existing.status || 'active', metadata_json: existing.metadata_json }],
    });
    res.json({ data: db.prepare('SELECT * FROM memory WHERE id = ?').get(id) });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// DELETE /api/memory/:id —— 删除单条记忆（WHERE 带 user_id 防越权）
router.delete('/:id', (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const id = String(_req.params.id || '');
    const existing = db.prepare(
      `SELECT id FROM memory WHERE id = ? AND user_id = ? AND COALESCE(status, 'active') = 'active'`,
    ).get(id, userId);
    if (!existing) { res.status(404).json({ error: '记忆不存在或不属于当前用户' }); return; }
    const result = deleteMemoryWithRecovery(userId, id, userId);
    bumpMemoryCache(userId);
    res.json({ data: { id, deleted: true, decisionId: result.decisionId, restoreDays: getMemoryGovernanceConfig().restoreDays } });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// ===== 记忆整理（Dreaming） =====

// POST /api/memory/dream-run —— 手动触发当前用户的记忆整理
router.post('/dream-run', async (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const r = await runDreamingForUser(userId, 'manual');
    res.json({ data: r });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// GET /api/memory/dream-log?page=&pageSize= —— 整理历史（时间线展示）
router.get('/dream-log', (_req, res) => {
  try {
    const userId = _req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const page = Math.max(Number(_req.query.page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(_req.query.pageSize) || 10, 1), 50);
    const offset = (page - 1) * pageSize;
    const total = (db.prepare('SELECT COUNT(*) AS c FROM memory_dream_log WHERE user_id = ?').get(userId) as { c: number }).c;
    const rows = db.prepare(
      `SELECT * FROM memory_dream_log WHERE user_id = ? ORDER BY started_at DESC LIMIT ? OFFSET ?`,
    ).all(userId, pageSize, offset);
    res.json({ data: rows, total, page, pageSize });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// GET /api/memory/dream-config —— 整理配置
router.get('/dream-config', (_req, res) => {
  const cfg = getDreamingConfig();
  res.json({ data: { enabled: cfg.enabled, hour: cfg.hour } });
});

// PATCH /api/memory/dream-config —— 更新整理配置（enabled/hour）
router.patch('/dream-config', (_req, res) => {
  try {
    const patch: { enabled?: boolean; hour?: number } = {};
    if (_req.body?.enabled !== undefined) patch.enabled = !!_req.body.enabled;
    if (_req.body?.hour !== undefined) {
      const h = Number(_req.body.hour);
      if (Number.isNaN(h) || h < 0 || h > 23) { res.status(400).json({ error: 'hour 取值 0-23' }); return; }
      patch.hour = h;
    }
    const cfg = setDreamingConfig(patch);
    res.json({ data: { enabled: cfg.enabled, hour: cfg.hour } });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// ── 记忆同步源管理（2026-12-19，OpenHuman O1 融入）──

import {
  listSyncSources, createSyncSource, updateSyncSource, deleteSyncSource,
  getSyncSource, triggerSyncNow, refreshMemorySyncScheduler, ensureMemorySyncSchema,
  type SyncSource,
} from '../services/memory-sync-scheduler.js';
// 同步处理器 side-effect 注册（导入即注册到 handlers）
import '../services/memory-sync-github.js';
import '../services/memory-sync-notion.js';

router.get('/sync-sources', (req, res) => {
  try {
    ensureMemorySyncSchema();
    res.json({ data: listSyncSources(req.user!.userId) });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post('/sync-sources', (req, res) => {
  try {
    const b = req.body || {};
    if (!b.type || !b.label) return res.status(400).json({ error: 'type 和 label 必填' });
    const VALID_TYPES = ['github', 'notion', 'calendar', 'gmail', 'custom'];
    const srcType = VALID_TYPES.includes(b.type) ? b.type : 'custom';
    const src = createSyncSource(req.user!.userId, {
      type: srcType as SyncSource['type'],
      label: String(b.label),
      connectorId: b.connectorId ? String(b.connectorId) : undefined,
      config: b.config && typeof b.config === 'object' ? b.config : {},
      intervalMs: Number(b.intervalMs) || undefined,
      enabled: b.enabled !== false,
    });
    refreshMemorySyncScheduler();
    res.json({ data: src });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.patch('/sync-sources/:id', (req, res) => {
  try {
    const existing = getSyncSource(req.params.id);
    if (!existing || existing.ownerUserId !== req.user!.userId) return res.status(404).json({ error: '不存在' });
    const b = req.body || {};
    const patch: Record<string, unknown> = {};
    if (b.enabled !== undefined) patch.enabled = !!b.enabled;
    if (b.intervalMs !== undefined) patch.intervalMs = Number(b.intervalMs);
    if (b.connectorId !== undefined) patch.connectorId = String(b.connectorId) || undefined;
    if (b.config !== undefined) patch.config = b.config;
    if (b.label !== undefined) patch.label = String(b.label);
    const updated = updateSyncSource(req.params.id, patch as any);
    refreshMemorySyncScheduler();
    res.json({ data: updated });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.delete('/sync-sources/:id', (req, res) => {
  try {
    deleteSyncSource(req.params.id, req.user!.userId);
    refreshMemorySyncScheduler();
    res.json({ data: { ok: true } });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post('/sync-sources/:id/trigger', async (req, res) => {
  try {
    const existing = getSyncSource(req.params.id);
    if (!existing || existing.ownerUserId !== req.user!.userId) return res.status(404).json({ error: '不存在' });
    const result = await triggerSyncNow(req.params.id);
    res.json({ data: result });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// ── Obsidian 兼容知识库导出（2026-12-19，OpenHuman O2）──
import {
  exportMemoryTreeAsObsidian, getObsidianExportConfig, setObsidianExportConfig,
} from '../services/memory-obsidian.js';

router.get('/obsidian/config', (req, res) => {
  res.json({ data: getObsidianExportConfig(req.user!.userId) });
});

router.post('/obsidian/config', (req, res) => {
  const b = req.body || {};
  const cfg = setObsidianExportConfig(req.user!.userId, {
    enabled: !!b.enabled,
    outDir: typeof b.outDir === 'string' ? b.outDir : undefined,
  });
  res.json({ data: cfg });
});

router.post('/obsidian/export', async (req, res) => {
  try {
    const cfg = getObsidianExportConfig(req.user!.userId);
    const outDir = String(req.body?.outDir || cfg.outDir);
    if (!outDir) return res.status(400).json({ error: '请先设置导出目录' });
    const result = await exportMemoryTreeAsObsidian({
      userId: req.user!.userId,
      outDir,
      includeMemories: req.body?.includeMemories !== false,
    });
    res.json({ data: result });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

export default router;
