// LLM 交互日志 —— 查看每次与大模型交互的信息，并按 用户/会话/模型 聚合统计
// 交互口径：一条 assistant 消息 = 一次 LLM 调用（tokens 已在该消息上累计）。
// 支持跨用户查看（管理视角）；本地桌面单用户（guest）即为本人全部数据。
import { Router, Request, Response } from 'express';
import { authMiddleware, getAuthMode } from '../auth.js';
import { db } from '../db.js';
import { hydrateSnapshot } from '../services/context-snapshot.js';
import { userIsAdmin, userIsSuperAdmin } from '../rbac.js';
import {
  REQUEST_LOG_UNION_SQL,
  buildRequestLogQuery,
  buildRequestLogOverviewQuery,
  buildRequestLogWhere,
  deriveCacheRatios,
  mapRequestLogRow,
  type RequestLogFilters,
} from '../services/request-logs.js';
import { importExternalUsageIfDue } from '../services/external-usage-import.js';
import { REQUEST_LOG_RETENTION_DAYS } from '../services/request-log-retention.js';

const router = Router();
router.use(authMiddleware);

function canViewAllLogs(userId: string): boolean {
  return getAuthMode() === 'guest' || userIsSuperAdmin(userId) || userIsAdmin(userId);
}

/** 全局 LLM 日志含跨用户内容，只允许平台管理员查看；普通成员/Chat 轨迹只可看自己的消息。 */
function requireAdminLogs(req: Request, res: Response, next: () => void): void {
  if (canViewAllLogs(req.user!.userId)) {
    next();
    return;
  }
  res.status(403).json({ error: '只有平台管理员可以查看全局日志', code: 'ADMIN_REQUIRED' });
}

const PAGE_SIZE = 50;

interface Row {
  id: string;
  conversation_id: string;
  user_id: string;
  role: string;
  content: string | null;
  tool_calls_json: string | null;
  tool_call_id: string | null;
  reasoning_content: string | null;
  system_prompt_snapshot: string | null;
  tokens: number | null;
  parent_tool_call_id: string | null;
  sub_agent_id: string | null;
  sub_agent_name: string | null;
  sub_agent_depth: number | null;
  created_at: number;
  conv_title?: string;
  conv_model_id?: string;
  conv_platform_id?: string;
  username?: string;
  model_alias?: string;
  model_name?: string;
  platform_name?: string;
}

// 构建 where 条件（跨用户管理视角，可选 userId）
function buildWhere(userId?: string, conversationId?: string, modelId?: string,
  keyword?: string, from?: number, to?: number, subAgent?: string): { where: string; args: any[] } {
  const conds: string[] = ["m.role = 'assistant'"];
  const args: any[] = [];
  if (userId) { conds.push('m.user_id = ?'); args.push(userId); }
  if (conversationId) { conds.push('m.conversation_id = ?'); args.push(conversationId); }
  if (modelId) { conds.push('c.model_id = ?'); args.push(modelId); }
  if (from) { conds.push('m.created_at >= ?'); args.push(from); }
  if (to) { conds.push('m.created_at <= ?'); args.push(to); }
  if (subAgent === '1') { conds.push('m.sub_agent_id IS NOT NULL'); }
  if (subAgent === '0') { conds.push('m.sub_agent_id IS NULL'); }
  if (keyword) {
    conds.push('(m.content LIKE ? OR c.title LIKE ?)');
    args.push(`%${keyword}%`, `%${keyword}%`);
  }
  return { where: conds.join(' AND '), args };
}

const SELECT = `
  SELECT m.*,
    c.title AS conv_title,
    c.model_id AS conv_model_id,
    c.platform_id AS conv_platform_id,
    u.username AS username,
    mo.alias AS model_alias,
    mo.model_id AS model_name,
    p.name AS platform_name
  FROM message m
  LEFT JOIN conversation c ON c.id = m.conversation_id
  LEFT JOIN user u ON u.id = m.user_id
  LEFT JOIN model mo ON mo.id = c.model_id
  LEFT JOIN platform p ON p.id = c.platform_id
`;

// 从 system_prompt_snapshot 提取模型名兜底（会话 model_id 为空/模型被删时）
function modelNameFromSnapshot(snapshot: string | null): { alias?: string; name?: string; platform?: string } {
  if (!snapshot) return {};
  try {
    const p = JSON.parse(snapshot);
    const m = p && typeof p === 'object' ? p.model : null;
    if (!m) return {};
    return {
      alias: typeof m.alias === 'string' ? m.alias : undefined,
      name: typeof m.id === 'string' ? m.id : (typeof m.modelId === 'string' ? m.modelId : undefined),
      platform: typeof m.platform === 'string' ? m.platform : undefined,
    };
  } catch { return {}; }
}

// 统一补全模型名：会话模型缺失时从快照提取
function enrichRow(r: Row): Row {
  if (!r.model_alias && !r.model_name) {
    const sn = modelNameFromSnapshot(r.system_prompt_snapshot);
    if (sn.alias) r.model_alias = sn.alias;
    if (sn.name) r.model_name = sn.name;
    if (sn.platform && !r.platform_name) r.platform_name = sn.platform;
  }
  return r;
}

// GET /api/llm/logs  交互明细分页
router.get('/logs', requireAdminLogs, (req: Request, res: Response) => {
  const { userId, conversationId, modelId, keyword, from, to, subAgent } = (req.query || {}) as any;
  const limit = Math.min(parseInt(req.query.limit as string) || PAGE_SIZE, 200);
  const offset = parseInt(req.query.offset as string) || 0;

  const { where, args } = buildWhere(userId, conversationId, modelId, keyword, from && Number(from), to && Number(to), subAgent);
  const totalRow = db.prepare(`SELECT COUNT(*) AS c FROM message m LEFT JOIN conversation c ON c.id = m.conversation_id WHERE ${where}`).get(...args) as { c: number };
  const rows = (db.prepare(`${SELECT} WHERE ${where} ORDER BY m.created_at DESC, m.rowid DESC LIMIT ? OFFSET ?`).all(...args, limit, offset) as unknown as Row[]).map(enrichRow);
  res.json({ data: { items: rows, total: totalRow.c, limit, offset } });
});

// GET /api/llm/logs/options  筛选选项（用户/会话/模型）
router.get('/logs/options', requireAdminLogs, (_req: Request, res: Response) => {
  const users = db.prepare(`
    SELECT u.id, u.username, COUNT(m.id) AS cnt
    FROM user u LEFT JOIN message m ON m.user_id = u.id AND m.role = 'assistant'
    WHERE m.id IS NOT NULL
    GROUP BY u.id ORDER BY cnt DESC
  `).all() as Array<{ id: string; username: string; cnt: number }>;
  const conversations = db.prepare(`
    SELECT c.id, c.title, u.username, COUNT(m.id) AS cnt
    FROM conversation c
    LEFT JOIN message m ON m.conversation_id = c.id AND m.role = 'assistant'
    LEFT JOIN user u ON u.id = c.user_id
    WHERE m.id IS NOT NULL
    GROUP BY c.id ORDER BY cnt DESC
  `).all() as Array<{ id: string; title: string; username: string; cnt: number }>;
  const models = db.prepare(`
    SELECT c.model_id AS id, MAX(mo.alias) AS alias, MAX(mo.model_id) AS name, MAX(p.name) AS platform_name, COUNT(m.id) AS cnt
    FROM conversation c
    LEFT JOIN message m ON m.conversation_id = c.id AND m.role = 'assistant'
    LEFT JOIN model mo ON mo.id = c.model_id
    LEFT JOIN platform p ON p.id = c.platform_id
    WHERE m.id IS NOT NULL
    GROUP BY c.model_id ORDER BY cnt DESC
  `).all() as Array<{ id: string; alias: string; name: string; platform_name: string; cnt: number }>;
  res.json({ data: { users, conversations, models } });
});

// GET /api/llm/logs/stats  聚合统计（by=user|conversation|model）
router.get('/logs/stats', requireAdminLogs, (req: Request, res: Response) => {
  const by = (req.query.by as string) || 'user';
  const { userId, conversationId, modelId, from, to } = (req.query || {}) as any;
  const { where, args } = buildWhere(userId, conversationId, modelId, undefined, from && Number(from), to && Number(to), undefined);

  let groupBy: string;
  let select: string;
  if (by === 'conversation') {
    groupBy = 'c.id';
    select = `c.id AS key, c.title AS name, u.username, c.model_id AS modelId`;
  } else if (by === 'model') {
    groupBy = 'COALESCE(c.model_id, \'\')';
    select = `COALESCE(c.model_id, '') AS key, COALESCE(MAX(mo.alias), MAX(mo.model_id), '未知模型') AS name, MAX(p.name) AS platform_name`;
  } else {
    groupBy = 'm.user_id';
    select = `m.user_id AS key, u.username AS name`;
  }

  const rows = db.prepare(`
    SELECT ${select},
      COUNT(*) AS calls,
      COALESCE(SUM(m.tokens), 0) AS tokens,
      COALESCE(SUM(CASE WHEN m.sub_agent_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS subAgentCalls,
      MAX(m.created_at) AS lastAt
    FROM message m
    LEFT JOIN conversation c ON c.id = m.conversation_id
    LEFT JOIN user u ON u.id = m.user_id
    LEFT JOIN model mo ON mo.id = c.model_id
    LEFT JOIN platform p ON p.id = c.platform_id
    WHERE ${where}
    GROUP BY ${groupBy}
    ORDER BY calls DESC
  `).all(...args) as unknown as Array<any>;
  res.json({ data: rows });
});

// GET /api/llm/logs/overview  顶部汇总
router.get('/logs/overview', requireAdminLogs, (req: Request, res: Response) => {
  const { userId, conversationId, modelId, from, to } = (req.query || {}) as any;
  const { where, args } = buildWhere(userId, conversationId, modelId, undefined, from && Number(from), to && Number(to), undefined);
  const row = db.prepare(`
    SELECT COUNT(*) AS calls, COALESCE(SUM(m.tokens), 0) AS tokens,
      COUNT(DISTINCT m.conversation_id) AS conversations,
      COUNT(DISTINCT m.user_id) AS users
    FROM message m LEFT JOIN conversation c ON c.id = m.conversation_id
    WHERE ${where}
  `).get(...args) as { calls: number; tokens: number; conversations: number; users: number };
  res.json({ data: row });
});

// ============================================================================
// ★ 统一请求日志（2026-12-29，对标截图「请求日志」监控字段）
//   时间 / 应用 / 供应商(平台) / 模型 / 成本(未定价) / 新增输入 / 输出 / 缓存命中 /
//   速度(tok/s) / 首字(TTFT) / 状态码，并按 90 天保留。
// ============================================================================

const DAY_MS = 86_400_000;
const RANGE_DAYS: Record<string, number> = {
  '24h': 1,
  '7d': 7,
  '30d': 30,
  '90d': REQUEST_LOG_RETENTION_DAYS,
};

function parseRequestLogFilters(query: any): RequestLogFilters {
  const from = Number(query.from) || 0;
  const to = Number(query.to) || 0;
  const days = RANGE_DAYS[String(query.range || '90d')] ?? REQUEST_LOG_RETENTION_DAYS;
  return {
    from: from || Date.now() - days * DAY_MS,
    to: to || undefined,
    app: typeof query.app === 'string' && query.app ? query.app : undefined,
    platformId: typeof query.platformId === 'string' && query.platformId ? query.platformId : undefined,
    modelId: typeof query.modelId === 'string' && query.modelId ? query.modelId : undefined,
    statusCode: query.statusCode ? Number(query.statusCode) : undefined,
    keyword: typeof query.keyword === 'string' && query.keyword.trim() ? query.keyword.trim() : undefined,
    limit: Math.min(parseInt(query.limit as string) || 50, 200),
    offset: Math.max(0, parseInt(query.offset as string) || 0),
  };
}

// GET /api/llm/request-logs  统一请求日志明细分页
router.get('/request-logs', requireAdminLogs, (req: Request, res: Response) => {
  // 外部应用会话日志（Claude Code / Codex / WorkBuddy）：60s 节流增量导入，失败静默
  importExternalUsageIfDue();
  const filters = parseRequestLogFilters(req.query || {});
  const { sql, args } = buildRequestLogQuery(filters);
  const { where, args: whereArgs } = buildRequestLogWhere(filters);
  const totalRow = db.prepare(
    `SELECT COUNT(*) AS c FROM (${REQUEST_LOG_UNION_SQL}) t ${where}`,
  ).get(...whereArgs) as { c: number };
  const rows = db.prepare(sql).all(...args) as unknown as any[];
  res.json({
    data: {
      items: rows.map(mapRequestLogRow),
      total: Number(totalRow?.c) || 0,
      limit: filters.limit,
      offset: filters.offset,
      retentionDays: REQUEST_LOG_RETENTION_DAYS,
    },
  });
});

// GET /api/llm/request-logs/overview  顶部汇总（请求数 / 应用 / 供应商 / 模型 / token / 成本）
router.get('/request-logs/overview', requireAdminLogs, (req: Request, res: Response) => {
  // 外部应用会话日志（Claude Code / Codex / WorkBuddy）：60s 节流增量导入，失败静默
  importExternalUsageIfDue();
  const { sql, args } = buildRequestLogOverviewQuery(parseRequestLogFilters(req.query || {}));
  const row = db.prepare(sql).get(...args) as any;
  res.json({
    data: {
      requests: Number(row?.requests) || 0,
      apps: Number(row?.apps) || 0,
      platforms: Number(row?.platforms) || 0,
      models: Number(row?.models) || 0,
      tokens: Number(row?.tokens) || 0,
      costCny: Number(row?.cost_cny) || 0,
      ...deriveCacheRatios(Number(row?.input_tokens) || 0, Number(row?.cache_read_tokens) || 0),
      outputTokenRatio: Number(row?.tokens) > 0
        ? Math.round((Number(row?.output_tokens || 0) / Number(row.tokens)) * 10000) / 10000
        : 0,
      retentionDays: REQUEST_LOG_RETENTION_DAYS,
    },
  });
});

// GET /api/llm/request-logs/options  筛选选项（应用 / 供应商 / 模型 / 状态码）
router.get('/request-logs/options', requireAdminLogs, (req: Request, res: Response) => {
  // 外部应用会话日志（Claude Code / Codex / WorkBuddy）：60s 节流增量导入，失败静默
  importExternalUsageIfDue();
  const filters = parseRequestLogFilters(req.query || {});
  const { where, args } = buildRequestLogWhere({ from: filters.from, to: filters.to });
  const base = `FROM (${REQUEST_LOG_UNION_SQL}) t ${where}`;
  const and = (cond: string) => (where ? `${where} AND ${cond}` : `WHERE ${cond}`);
  const apps = db.prepare(`SELECT app AS value, COUNT(*) AS cnt ${base} GROUP BY app ORDER BY cnt DESC LIMIT 100`).all(...args);
  const platforms = db.prepare(
    `SELECT platform_id AS value, MAX(platform_name) AS label, COUNT(*) AS cnt ${base} ${and("platform_id <> ''")} GROUP BY platform_id ORDER BY cnt DESC LIMIT 100`,
  ).all(...args);
  const models = db.prepare(
    `SELECT model_id AS value, MAX(model_name) AS label, COUNT(*) AS cnt ${base} ${and("model_id <> ''")} GROUP BY model_id ORDER BY cnt DESC LIMIT 200`,
  ).all(...args);
  const statusCodes = db.prepare(
    `SELECT status_code AS value, COUNT(*) AS cnt ${base} ${and('status_code IS NOT NULL')} GROUP BY status_code ORDER BY cnt DESC LIMIT 50`,
  ).all(...args);
  res.json({ data: { apps, platforms, models, statusCodes } });
});

// GET /api/llm/logs/:id/detail  单条完整详情
router.get('/logs/:id/detail', (req: Request, res: Response) => {
  const id = req.params.id;
  const row = db.prepare(`${SELECT} WHERE m.id = ?`).get(id) as unknown as Row | undefined;
  if (!row) { res.status(404).json({ error: '记录不存在' }); return; }
  if (!canViewAllLogs(req.user!.userId) && row.user_id !== req.user!.userId) {
    res.status(403).json({ error: '无权查看该消息', code: 'FORBIDDEN' });
    return;
  }
  const enriched = enrichRow(row);
  let toolCalls: any[] = [];
  try { toolCalls = JSON.parse(row.tool_calls_json || '[]'); } catch {}
  res.json({
    data: {
      id: row.id,
      conversationId: row.conversation_id,
      conversationTitle: row.conv_title,
      userId: row.user_id,
      username: row.username,
      modelId: row.conv_model_id,
      modelAlias: enriched.model_alias,
      modelName: enriched.model_name,
      platformName: enriched.platform_name,
      subAgentId: row.sub_agent_id,
      subAgentName: row.sub_agent_name,
      subAgentDepth: row.sub_agent_depth,
      tokens: row.tokens || 0,
      createdAt: row.created_at,
      content: row.content,
      reasoningContent: row.reasoning_content,
      toolCalls,
      // ★ 2026-10-12 P2：回填（tools 等去重字段以内容哈希引用存储，直接返回会是哈希串）。
      systemPromptSnapshot: hydrateSnapshot(row.system_prompt_snapshot),
    },
  });
});

// ============================================================================
// ★ 会话轨迹视图（2026-12-10，对标 DSH「轨迹」页）
//   把一条会话按时间正序、跨 role 串成可读轨迹：user 输入 / assistant 叙述 /
//   tool 调用（与结果配对）/ 子智能体嵌套。只读，不影响现有 /logs 列表。
// ============================================================================

interface TrajRow {
  id: string;
  role: string;
  content: string | null;
  tool_calls_json: string | null;
  tool_call_id: string | null;
  reasoning_content: string | null;
  tokens: number | null;
  parent_tool_call_id: string | null;
  sub_agent_id: string | null;
  sub_agent_name: string | null;
  sub_agent_depth: number | null;
  duration_ms: number | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  cached_tokens: number | null;
  created_at: number;
  executed_model_id?: string | null;
  executed_model_alias?: string | null;
  executed_model_name?: string | null;
  executed_platform_name?: string | null;
  executed_platform_api_url?: string | null;
  executed_platform_protocol?: string | null;
}

// GET /api/llm/trajectory?conversationId=&limit=&offset=  单会话轨迹（正序）
// 汇总指标（对标 DSH 底部状态栏）。抽出成函数，供「完整轨迹」与「仅汇总」两条路径共用，
// 避免对话页只想拿底栏数字时还去组装上千步 steps（含逐条 JSON.parse + 工具结果配对）。
function buildTrajSummary(
  rows: TrajRow[],
  opts: { toolCalls: number; stepsCount: number; offset: number; limit: number; totalMessages: number },
) {
  return {
    totalMessages: opts.totalMessages,
    returnedSteps: opts.stepsCount,
    offset: opts.offset,
    limit: opts.limit,
    turns: rows.filter((r) => r.role === 'user').length,
    calls: rows.filter((r) => r.role === 'assistant').length,
    toolCalls: opts.toolCalls,
    totalTokens: rows.reduce((n, r) => n + (r.tokens || 0), 0),
    promptTokens: rows.reduce((n, r) => n + (r.prompt_tokens || 0), 0),
    completionTokens: rows.reduce((n, r) => n + (r.completion_tokens || 0), 0),
    cachedTokens: rows.reduce((n, r) => n + (r.cached_tokens || 0), 0),
    firstAt: rows.length ? rows[0].created_at : null,
    lastAt: rows.length ? rows[rows.length - 1].created_at : null,
    // 模型用时=各 assistant 轮次墙钟之和；工具用时=总墙钟-模型用时（无独立工具执行埋点，差值近似）；
    // 当前上下文=最后一次调用的 prompt_tokens（无模型窗口长度，故只给绝对值不给百分比）。
    modelMs: (() => { let n = 0; for (const r of rows) if (r.role === 'assistant') n += r.duration_ms || 0; return n; })(),
    toolMs: (() => {
      const wall = (rows.length && rows[0].created_at && rows[rows.length - 1].created_at)
        ? (rows[rows.length - 1].created_at - rows[0].created_at) : 0;
      let model = 0; for (const r of rows) if (r.role === 'assistant') model += r.duration_ms || 0;
      return Math.max(0, wall - model);
    })(),
    lastPromptTokens: (() => { for (let i = rows.length - 1; i >= 0; i--) if (rows[i].role === 'assistant') return rows[i].prompt_tokens || 0; return 0; })(),
    subAgents: (() => {
      const m = new Map<string, { id: string; name: string; calls: number; tokens: number }>();
      for (const r of rows) {
        if (!r.sub_agent_id) continue;
        const e = m.get(r.sub_agent_id) || { id: r.sub_agent_id, name: r.sub_agent_name || '子智能体', calls: 0, tokens: 0 };
        e.calls += 1; e.tokens += r.tokens || 0;
        m.set(r.sub_agent_id, e);
      }
      return Array.from(m.values());
    })(),
  };
}

router.get('/trajectory', (req: Request, res: Response) => {
  const conversationId = req.query.conversationId as string;
  if (!conversationId) { res.status(400).json({ error: '缺少 conversationId' }); return; }
  const limit = Math.min(parseInt(req.query.limit as string) || 800, 3000);
  const offset = Math.max(parseInt(req.query.offset as string) || 0, 0);

  // 会话元信息
  const conv = db.prepare(`
    SELECT c.id, c.title, c.user_id, u.username,
      COALESCE(mo.alias, mo.model_id) AS model_alias, mo.model_id AS model_name, p.name AS platform_name,
      p.api_url AS platform_api_url, p.protocol AS platform_protocol
    FROM conversation c
    LEFT JOIN user u ON u.id = c.user_id
    LEFT JOIN model mo ON mo.id = c.model_id
    LEFT JOIN platform p ON p.id = c.platform_id
    WHERE c.id = ?
  `).get(conversationId) as { id: string; title: string; user_id?: string; username?: string; model_alias?: string; model_name?: string; platform_name?: string; platform_api_url?: string; platform_protocol?: string } | undefined;
  if (!conv) { res.status(404).json({ error: '会话不存在' }); return; }
  if (!canViewAllLogs(req.user!.userId) && conv.user_id !== req.user!.userId) {
    res.status(403).json({ error: '无权查看该会话轨迹', code: 'FORBIDDEN' });
    return;
  }

  const totalRow = db.prepare(
    `SELECT COUNT(*) AS c FROM message WHERE conversation_id = ?`,
  ).get(conversationId) as { c: number };

  const rows = db.prepare(`
    SELECT m.id, m.role, m.content, m.tool_calls_json, m.tool_call_id, m.reasoning_content, m.tokens,
      m.parent_tool_call_id, m.sub_agent_id, m.sub_agent_name, m.sub_agent_depth,
      m.duration_ms, m.prompt_tokens, m.completion_tokens, m.cached_tokens, m.created_at,
      m.model_id AS executed_model_id,
      COALESCE(mo.alias, mo.model_id) AS executed_model_alias, mo.model_id AS executed_model_name,
      p.name AS executed_platform_name, p.api_url AS executed_platform_api_url, p.protocol AS executed_platform_protocol
    FROM message m
    LEFT JOIN model mo ON mo.id = m.model_id
    LEFT JOIN platform p ON p.id = mo.platform_id
    WHERE m.conversation_id = ?
    ORDER BY m.created_at ASC, m.rowid ASC LIMIT ? OFFSET ?
  `).all(conversationId, limit, offset) as unknown as TrajRow[];

  // 工具结果索引：tool_call_id -> 结果文本（tool 消息不单独成步，回连到调用上）
  const toolResult = new Map<string, string>();
  const toolMsgId = new Map<string, string>();
  // 工具结果落库时间：前端时间轴用它把「工具执行窗」从「空闲/等待」里拆出来
  // （工具步的 duration_ms 只是模型生成调用的耗时，调用发出 → 结果落库才是执行时间）
  const toolMsgAt = new Map<string, number>();
  for (const r of rows) {
    if (r.role === 'tool' && r.tool_call_id) { toolResult.set(r.tool_call_id, r.content || ''); toolMsgId.set(r.tool_call_id, r.id); toolMsgAt.set(r.tool_call_id, r.created_at); }
  }

  const steps: any[] = [];
  for (const r of rows) {
    if (r.role === 'tool') continue; // 已并入对应 assistant 的 toolCalls
    const subAgent = r.sub_agent_id
      ? { id: r.sub_agent_id, name: r.sub_agent_name || '子智能体', depth: r.sub_agent_depth ?? 1, parentToolCallId: r.parent_tool_call_id || null }
      : null;
    const executedModel = r.executed_model_id || r.executed_model_alias || r.executed_model_name
      ? {
          id: r.executed_model_id || '',
          name: r.executed_model_alias || r.executed_model_name || r.executed_model_id || '',
          modelId: r.executed_model_name || '',
          platformName: r.executed_platform_name || '',
          apiUrl: r.executed_platform_api_url || '',
          protocol: r.executed_platform_protocol || '',
        }
      : null;
    const base = {
      id: r.id,
      createdAt: r.created_at,
      model: executedModel,
      tokens: r.tokens || 0,
      durationMs: r.duration_ms ?? null,
      promptTokens: r.prompt_tokens ?? null,
      completionTokens: r.completion_tokens ?? null,
      cachedTokens: r.cached_tokens ?? null,
      subAgent,
    };
    if (r.role === 'user') {
      steps.push({ ...base, type: 'user', text: r.content || '' });
      continue;
    }
    // assistant：可能同时有正文 + 工具调用
    let toolCalls: any[] = [];
    try { toolCalls = JSON.parse(r.tool_calls_json || '[]'); } catch {}
    const calls = (Array.isArray(toolCalls) ? toolCalls : []).map((tc: any) => {
      const fn = tc.function || tc;
      const cid = tc.id || '';
      const rawResult = cid ? toolResult.get(cid) ?? null : null;
      // ★ 性能（2026-12-10）：真实大会话单条工具结果可达 40KB+，全量返回会吐几 MB。
      //   列表只回预览（头 3000 + 尾 500），完整内容由前端点「查看完整结果」按需取。
      const rlen = rawResult == null ? 0 : rawResult.length;
      const truncated = rlen > 3500;
      const preview = truncated
        ? rawResult!.slice(0, 3000) + `\n\n…[已截断，共 ${rlen} 字符，点“查看完整结果”取全文]…\n` + rawResult!.slice(-500)
        : rawResult;
      const rawArgs = fn.arguments ?? tc.arguments ?? '';
      const argStr = typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs);
      const argsTrunc = argStr.length > 2000;
      return {
        id: cid,
        toolMsgId: cid ? toolMsgId.get(cid) ?? null : null,
        // 工具结果落库时间（轨迹时间轴拆「工具执行 / 空闲」用）
        resultAt: cid ? toolMsgAt.get(cid) ?? null : null,
        name: fn.name || tc.name || '工具',
        args: argsTrunc ? argStr.slice(0, 2000) + '…' : argStr,
        argsTruncated: argsTrunc,
        result: preview,
        resultLen: rlen,
        resultTruncated: truncated,
      };
    });
    steps.push({
      ...base,
      type: calls.length > 0 ? 'tool' : 'assistant',
      text: r.content || '',
      reasoning: r.reasoning_content || '',
      toolCalls: calls,
      hasSnapshot: !!r.role && true,
    });
  }

  // 汇总（基于本批拉取的行；前端按分页累加或一次性展示）
  const summary = {
    totalMessages: totalRow.c,
    returnedSteps: steps.length,
    offset,
    limit,
    turns: rows.filter((r) => r.role === 'user').length,
    calls: rows.filter((r) => r.role === 'assistant').length,
    toolCalls: steps.reduce((n, s) => n + (s.toolCalls ? s.toolCalls.length : 0), 0),
    totalTokens: rows.reduce((n, r) => n + (r.tokens || 0), 0),
    promptTokens: rows.reduce((n, r) => n + (r.prompt_tokens || 0), 0),
    completionTokens: rows.reduce((n, r) => n + (r.completion_tokens || 0), 0),
    cachedTokens: rows.reduce((n, r) => n + (r.cached_tokens || 0), 0),
    firstAt: rows.length ? rows[0].created_at : null,
    lastAt: rows.length ? rows[rows.length - 1].created_at : null,
    // 会话统计（对标 DSH 底部状态栏）：模型用时=各 assistant 轮次墙钟之和；
    // 工具用时=总墙钟-模型用时（无独立工具执行埋点，用差值近似）；
    // 当前上下文=最后一次调用的 prompt_tokens（无模型窗口长度，故只给绝对值不给百分比）。
    modelMs: (() => { let n = 0; for (const r of rows) if (r.role === 'assistant') n += r.duration_ms || 0; return n; })(),
    toolMs: (() => {
      const wall = (rows.length && rows[0].created_at && rows[rows.length - 1].created_at)
        ? (rows[rows.length - 1].created_at - rows[0].created_at) : 0;
      let model = 0; for (const r of rows) if (r.role === 'assistant') model += r.duration_ms || 0;
      return Math.max(0, wall - model);
    })(),
    lastPromptTokens: (() => { for (let i = rows.length - 1; i >= 0; i--) if (rows[i].role === 'assistant') return rows[i].prompt_tokens || 0; return 0; })(),
    subAgents: (() => {
      const m = new Map<string, { id: string; name: string; calls: number; tokens: number }>();
      for (const r of rows) {
        if (!r.sub_agent_id) continue;
        const e = m.get(r.sub_agent_id) || { id: r.sub_agent_id, name: r.sub_agent_name || '子智能体', calls: 0, tokens: 0 };
        e.calls += 1; e.tokens += r.tokens || 0;
        m.set(r.sub_agent_id, e);
      }
      return Array.from(m.values());
    })(),
  };

  res.json({ data: { conversation: conv, steps, summary } });
});

// GET /api/llm/trajectory/summary?conversationId=  仅返回整会话汇总（不含 steps）。
// 用途：聊天页底部状态栏要在「对话」「轨迹」两个页签都常驻显示（对标 DSH：任何大模型任务都有轮/步/
// token/缓存命中），而「对话」页签下并没有挂载 TrajectoryView，拿不到 /trajectory 的 summary。
// 这里用 SQL 聚合整会话（不受 /trajectory 的分页批次影响），既省 payload 又是全量口径。
router.get('/trajectory/summary', (req: Request, res: Response) => {
  const conversationId = req.query.conversationId as string;
  if (!conversationId) { res.status(400).json({ error: '缺少 conversationId' }); return; }
  const conv = db.prepare('SELECT user_id FROM conversation WHERE id = ?').get(conversationId) as { user_id?: string } | undefined;
  if (!conv) { res.status(404).json({ error: '会话不存在' }); return; }
  if (!canViewAllLogs(req.user!.userId) && conv.user_id !== req.user!.userId) {
    res.status(403).json({ error: '无权查看该会话轨迹', code: 'FORBIDDEN' });
    return;
  }

  const agg = db.prepare(`
    SELECT
      COUNT(*) AS totalMessages,
      SUM(CASE WHEN role = 'user' THEN 1 ELSE 0 END) AS turns,
      SUM(CASE WHEN role = 'assistant' THEN 1 ELSE 0 END) AS calls,
      SUM(CASE WHEN role = 'tool' THEN 1 ELSE 0 END) AS toolMsgs,
      SUM(COALESCE(tokens, 0)) AS totalTokens,
      SUM(COALESCE(prompt_tokens, 0)) AS promptTokens,
      SUM(COALESCE(completion_tokens, 0)) AS completionTokens,
      SUM(COALESCE(cached_tokens, 0)) AS cachedTokens,
      SUM(CASE WHEN role = 'assistant' THEN COALESCE(duration_ms, 0) ELSE 0 END) AS modelMs,
      MIN(created_at) AS firstAt,
      MAX(created_at) AS lastAt,
      COUNT(DISTINCT CASE WHEN sub_agent_id IS NOT NULL THEN sub_agent_id END) AS subAgents
    FROM message WHERE conversation_id = ?
  `).get(conversationId) as any;

  const toolMsgs = agg.toolMsgs || 0;
  const wall = (agg.firstAt && agg.lastAt) ? (agg.lastAt - agg.firstAt) : 0;
  const lastPromptRow = db.prepare(`
    SELECT prompt_tokens FROM message
    WHERE conversation_id = ? AND role = 'assistant'
    ORDER BY created_at DESC, rowid DESC LIMIT 1
  `).get(conversationId) as { prompt_tokens: number | null } | undefined;

  res.json({
    data: {
      conversationId,
      summary: {
        totalMessages: agg.totalMessages || 0,
        // steps 口径与 /trajectory 一致：tool 行并入调用，不单独成步
        steps: Math.max(0, (agg.totalMessages || 0) - toolMsgs),
        turns: agg.turns || 0,
        calls: agg.calls || 0,
        toolCalls: toolMsgs,
        totalTokens: agg.totalTokens || 0,
        promptTokens: agg.promptTokens || 0,
        completionTokens: agg.completionTokens || 0,
        cachedTokens: agg.cachedTokens || 0,
        modelMs: agg.modelMs || 0,
        toolMs: Math.max(0, wall - (agg.modelMs || 0)),
        lastPromptTokens: lastPromptRow?.prompt_tokens || 0,
        firstAt: agg.firstAt || null,
        lastAt: agg.lastAt || null,
        subAgents: agg.subAgents || 0,
      },
    },
  });
});

// GET /api/llm/logs/message/:id/content  按需取单条消息全文（轨迹里被截断的工具结果/参数展开时用）
router.get('/logs/message/:id/content', (req: Request, res: Response) => {
  const row = db.prepare(
    `SELECT m.id, m.role, m.content, COALESCE(m.user_id, c.user_id) AS owner_user_id
     FROM message m LEFT JOIN conversation c ON c.id = m.conversation_id WHERE m.id = ?`,
  ).get(req.params.id) as
    | { id: string; role: string; content: string | null; owner_user_id?: string } | undefined;
  if (!row) { res.status(404).json({ error: '消息不存在' }); return; }
  if (!canViewAllLogs(req.user!.userId) && row.owner_user_id !== req.user!.userId) {
    res.status(403).json({ error: '无权查看该消息', code: 'FORBIDDEN' });
    return;
  }
  res.json({ data: { id: row.id, role: row.role, content: row.content ?? '' } });
});

// GET /api/llm/logs/conversations  会话级列表（轨迹视图下钻入口）
router.get('/logs/conversations', requireAdminLogs, (req: Request, res: Response) => {
  const { userId, keyword } = (req.query || {}) as any;
  const limit = Math.min(parseInt(req.query.limit as string) || 100, 500);
  const offset = Math.max(parseInt(req.query.offset as string) || 0, 0);
  const conds: string[] = [];
  const args: any[] = [];
  if (userId) { conds.push('c.user_id = ?'); args.push(userId); }
  if (keyword) { conds.push('c.title LIKE ?'); args.push(`%${keyword}%`); }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';

  const rows = db.prepare(`
    SELECT c.id, c.title, u.username,
      COALESCE(mo.alias, mo.model_id, '未知模型') AS model_name,
      SUM(CASE WHEN m.role = 'assistant' THEN 1 ELSE 0 END) AS calls,
      SUM(CASE WHEN m.role = 'user' THEN 1 ELSE 0 END) AS turns,
      SUM(CASE WHEN m.role = 'assistant' AND m.sub_agent_id IS NOT NULL THEN 1 ELSE 0 END) AS sub_calls,
      COALESCE(SUM(CASE WHEN m.role = 'assistant' THEN m.tokens ELSE 0 END), 0) AS tokens,
      MIN(m.created_at) AS firstAt, MAX(m.created_at) AS lastAt
    FROM conversation c
    LEFT JOIN user u ON u.id = c.user_id
    LEFT JOIN model mo ON mo.id = c.model_id
    LEFT JOIN message m ON m.conversation_id = c.id
    ${where}
    GROUP BY c.id
    HAVING calls > 0
    ORDER BY lastAt DESC LIMIT ? OFFSET ?
  `).all(...args, limit, offset) as unknown as any[];
  res.json({ data: rows });
});

export default router;
