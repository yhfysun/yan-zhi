/**
 * 统一请求日志查询（2026-12-29）—— 对标「请求日志」监控页字段口径。
 *
 * 两张逐次调用明细表同源合并：
 *   · usage_event   = 言智内部会话 / 独立调用的逐次账本
 *   · gateway_usage = 外部客户端经 /gateway/v1 的逐请求账本
 * 只做只读查询；不记 Prompt 正文、工具参数或鉴权头（延续 Magpie 方案 §6.2）。
 */

import { computeSpeedTps } from './request-log-fields.js';

export interface RequestLogFilters {
  from?: number | null;
  to?: number | null;
  app?: string | null;
  platformId?: string | null;
  modelId?: string | null;
  statusCode?: number | null;
  keyword?: string | null;
  limit?: number;
  offset?: number;
}

export interface RequestLogRow {
  id: string;
  createdAt: number;
  app: string;
  platformId: string;
  platformName: string;
  modelId: string;
  modelName: string;
  status: string;
  statusCode: number | null;
  unpriced: boolean;
  costCny: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  firstTokenMs: number | null;
  latencyMs: number | null;
  speedTps: number | null;
  /** 未缓存输入 / (未缓存输入 + 缓存读取)，0~1；B5 成本归因 */
  uncachedInputRatio: number;
  /** 缓存读取 / (未缓存输入 + 缓存读取)，0~1 */
  cacheHitRatio: number;
  source: 'usage_event' | 'gateway_usage' | 'external_usage';
}

export interface RequestCostMetrics {
  requests: number;
  totalTokens: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  costCny: number;
  /** 未缓存输入占比（验收目标：同类任务 <10%） */
  uncachedInputRatio: number;
  /** 缓存命中率 */
  cacheHitRatio: number;
  /** 输出占总 token 比例（用于校验「输出不是账单大头」） */
  outputTokenRatio: number;
  avgTokensPerRequest: number;
}

/** 计算缓存命中/未缓存输入的比率（纯函数，口径：`input_tokens` 已排除 cached） */
export function deriveCacheRatios(inputTokens: number, cacheReadTokens: number): {
  uncachedInputRatio: number;
  cacheHitRatio: number;
} {
  const uncached = Math.max(0, Number(inputTokens) || 0);
  const cached = Math.max(0, Number(cacheReadTokens) || 0);
  const total = uncached + cached;
  if (total <= 0) return { uncachedInputRatio: 0, cacheHitRatio: 0 };
  return {
    uncachedInputRatio: Math.round((uncached / total) * 10000) / 10000,
    cacheHitRatio: Math.round((cached / total) * 10000) / 10000,
  };
}

/** 从一批请求日志行聚合成本归因指标（B5，复用现有字段、零新增采集点） */
export function deriveCostMetrics(rows: readonly RequestLogRow[]): RequestCostMetrics {
  const sum = (pick: (r: RequestLogRow) => number) =>
    rows.reduce((acc, r) => acc + (Number(pick(r)) || 0), 0);
  const inputTokens = sum((r) => r.inputTokens);
  const cacheReadTokens = sum((r) => r.cacheReadTokens);
  const cacheWriteTokens = sum((r) => r.cacheWriteTokens);
  const outputTokens = sum((r) => r.outputTokens);
  const costCny = Math.round(sum((r) => r.costCny) * 10000) / 10000;
  const totalTokens = inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens;
  const { uncachedInputRatio, cacheHitRatio } = deriveCacheRatios(inputTokens, cacheReadTokens);
  return {
    requests: rows.length,
    totalTokens,
    inputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    outputTokens,
    costCny,
    uncachedInputRatio,
    cacheHitRatio,
    outputTokenRatio: totalTokens > 0 ? Math.round((outputTokens / totalTokens) * 10000) / 10000 : 0,
    avgTokensPerRequest: rows.length > 0 ? Math.round(totalTokens / rows.length) : 0,
  };
}

interface RawRequestLogRow {
  id: string;
  created_at: number;
  app: string;
  platform_id: string | null;
  platform_name: string | null;
  model_id: string | null;
  model_name: string | null;
  status: string;
  status_code: number | null;
  unpriced: number;
  cost_cny: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
  cache_write_tokens: number | null;
  first_token_ms: number | null;
  latency_ms: number | null;
  source: string;
}

export const REQUEST_LOG_UNION_SQL = `
  SELECT u.id AS id, u.created_at AS created_at,
         COALESCE(NULLIF(TRIM(u.app), ''), '言智') AS app,
         COALESCE(u.platform_id, '') AS platform_id,
         COALESCE(p.name, u.platform_id, '') AS platform_name,
         COALESCE(u.model_id, '') AS model_id,
         COALESCE(mo.alias, mo.model_id, u.model_id, '') AS model_name,
         'ok' AS status,
         u.status_code AS status_code,
         CASE WHEN COALESCE(u.cost_cny, 0) = 0 AND u.price_snapshot_json IS NULL THEN 1 ELSE 0 END AS unpriced,
         COALESCE(u.cost_cny, 0) AS cost_cny,
         COALESCE(u.input_tokens, 0) AS input_tokens,
         COALESCE(u.output_tokens, 0) AS output_tokens,
         COALESCE(u.cache_read_tokens, 0) AS cache_read_tokens,
         COALESCE(u.cache_write_tokens, 0) AS cache_write_tokens,
         u.first_token_ms AS first_token_ms,
         u.latency_ms AS latency_ms,
         'usage_event' AS source
    FROM usage_event u
    LEFT JOIN platform p ON p.id = u.platform_id
    LEFT JOIN model mo ON mo.id = u.model_id
  UNION ALL
  SELECT g.id AS id, g.created_at AS created_at,
         COALESCE(NULLIF(TRIM(g.app), ''), NULLIF(TRIM(k.name), ''), '网关客户端') AS app,
         COALESCE(g.platform_id, '') AS platform_id,
         COALESCE(p.name, g.platform_id, '') AS platform_name,
         COALESCE(g.model_id, '') AS model_id,
         COALESCE(mo.alias, mo.model_id, g.model_id, '') AS model_name,
         g.status AS status,
         g.status_code AS status_code,
         CASE WHEN COALESCE(g.cost_cny, 0) = 0 AND g.sale_price_snapshot_json IS NULL THEN 1 ELSE 0 END AS unpriced,
         COALESCE(g.cost_cny, 0) AS cost_cny,
         COALESCE(g.input_tokens, 0) AS input_tokens,
         COALESCE(g.output_tokens, 0) AS output_tokens,
         COALESCE(g.cache_read_tokens, 0) AS cache_read_tokens,
         COALESCE(g.cache_write_tokens, 0) AS cache_write_tokens,
         g.first_token_ms AS first_token_ms,
         g.latency_ms AS latency_ms,
         'gateway_usage' AS source
    FROM gateway_usage g
    LEFT JOIN gateway_client_key k ON k.id = g.key_id
    LEFT JOIN platform p ON p.id = g.platform_id
    LEFT JOIN model mo ON mo.id = g.model_id
  UNION ALL
  SELECT e.id AS id, e.created_at AS created_at,
         e.app AS app,
         '' AS platform_id,
         '会话日志' AS platform_name,
         COALESCE(e.model, '') AS model_id,
         COALESCE(e.model, '') AS model_name,
         'ok' AS status,
         NULL AS status_code,
         1 AS unpriced,
         0 AS cost_cny,
         COALESCE(e.input_tokens, 0) AS input_tokens,
         COALESCE(e.output_tokens, 0) AS output_tokens,
         COALESCE(e.cache_read_tokens, 0) AS cache_read_tokens,
         COALESCE(e.cache_write_tokens, 0) AS cache_write_tokens,
         NULL AS first_token_ms,
         NULL AS latency_ms,
         'external_usage' AS source
    FROM external_usage_log e
`;

/** 构建筛选 WHERE 条件（白名单，不接受任意列名） */
export function buildRequestLogWhere(filters: RequestLogFilters = {}): { where: string; args: unknown[] } {
  const conds: string[] = [];
  const args: unknown[] = [];
  if (Number.isFinite(Number(filters.from)) && Number(filters.from) > 0) {
    conds.push('created_at >= ?');
    args.push(Number(filters.from));
  }
  if (Number.isFinite(Number(filters.to)) && Number(filters.to) > 0) {
    conds.push('created_at <= ?');
    args.push(Number(filters.to));
  }
  if (filters.app) { conds.push('app = ?'); args.push(String(filters.app).slice(0, 100)); }
  if (filters.platformId) { conds.push('platform_id = ?'); args.push(String(filters.platformId).slice(0, 120)); }
  if (filters.modelId) { conds.push('model_id = ?'); args.push(String(filters.modelId).slice(0, 120)); }
  const code = Number(filters.statusCode);
  if (Number.isInteger(code) && code >= 100 && code <= 599) {
    conds.push('status_code = ?');
    args.push(code);
  }
  if (filters.keyword) {
    const kw = `%${String(filters.keyword).trim().slice(0, 100)}%`;
    conds.push('(app LIKE ? OR platform_name LIKE ? OR model_name LIKE ? OR status = ?)');
    args.push(kw, kw, kw, String(filters.keyword).trim());
  }
  return { where: conds.length ? 'WHERE ' + conds.join(' AND ') : '', args };
}

export function buildRequestLogQuery(filters: RequestLogFilters = {}): { sql: string; args: unknown[] } {
  const { where, args } = buildRequestLogWhere(filters);
  const limit = Math.min(Math.max(1, Math.floor(Number(filters.limit) || 50)), 200);
  const offset = Math.max(0, Math.floor(Number(filters.offset) || 0));
  return {
    sql: `SELECT * FROM (${REQUEST_LOG_UNION_SQL}) t ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
    args: [...args, limit, offset],
  };
}

export function buildRequestLogOverviewQuery(filters: RequestLogFilters = {}): { sql: string; args: unknown[] } {
  const { where, args } = buildRequestLogWhere(filters);
  return {
    sql: `
      SELECT COUNT(*) AS requests,
             COUNT(DISTINCT app) AS apps,
             COUNT(DISTINCT CASE WHEN platform_id <> '' THEN platform_id END) AS platforms,
             COUNT(DISTINCT CASE WHEN model_id <> '' THEN model_id END) AS models,
             COALESCE(SUM(input_tokens + output_tokens + cache_read_tokens + cache_write_tokens), 0) AS tokens,
             COALESCE(SUM(input_tokens), 0) AS input_tokens,
             COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
             COALESCE(SUM(output_tokens), 0) AS output_tokens,
             COALESCE(SUM(cost_cny), 0) AS cost_cny
        FROM (${REQUEST_LOG_UNION_SQL}) t
        ${where}
    `,
    args,
  };
}

export function mapRequestLogRow(raw: RawRequestLogRow): RequestLogRow {
  const inputTokens = Number(raw.input_tokens) || 0;
  const outputTokens = Number(raw.output_tokens) || 0;
  const cacheReadTokens = Number(raw.cache_read_tokens) || 0;
  const cacheWriteTokens = Number(raw.cache_write_tokens) || 0;
  const latencyMs = raw.latency_ms == null ? null : Math.max(0, Number(raw.latency_ms) || 0);
  const firstTokenMs = raw.first_token_ms == null ? null : Math.max(0, Number(raw.first_token_ms) || 0);
  const statusCode = raw.status_code == null ? null : Number(raw.status_code) || null;
  return {
    id: String(raw.id),
    createdAt: Number(raw.created_at) || 0,
    app: raw.app || '未知应用',
    platformId: raw.platform_id || '',
    platformName: raw.platform_name || raw.platform_id || '未知供应商',
    modelId: raw.model_id || '',
    modelName: raw.model_name || raw.model_id || '未知模型',
    status: raw.status || 'ok',
    statusCode,
    unpriced: Number(raw.unpriced) === 1,
    costCny: Number(raw.cost_cny) || 0,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    firstTokenMs,
    latencyMs,
    speedTps: computeSpeedTps({ outputTokens, latencyMs, firstTokenMs }),
    ...deriveCacheRatios(inputTokens, cacheReadTokens),
    source: raw.source === 'gateway_usage' ? 'gateway_usage' : raw.source === 'external_usage' ? 'external_usage' : 'usage_event',
  };
}
