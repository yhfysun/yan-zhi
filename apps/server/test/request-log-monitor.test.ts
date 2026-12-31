import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openSqlite, type YzSqliteDb } from '../src/services/sqlite-driver.js';
import { CONVERSATION_USAGE_SCHEMA, USAGE_EVENT_SCHEMA, INSERT_USAGE_EVENT } from '../src/usage-ledger-sql.js';
import { normalizeRequestMonitorFields, computeSpeedTps } from '../src/services/request-log-fields.js';
import {
  buildRequestLogQuery,
  buildRequestLogOverviewQuery,  buildRequestLogWhere,
  mapRequestLogRow,
  deriveCacheRatios,
  deriveCostMetrics,
} from '../src/services/request-logs.js';
import { archiveAndPruneRequestLogs } from '../src/services/request-log-retention.js';
import { gatewayUsageTotal, recordGatewayUsage } from '../src/services/gateway-client-keys.js';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

async function mkDb(): Promise<YzSqliteDb> {
  const { db } = await openSqlite(':memory:');
  db.exec(CONVERSATION_USAGE_SCHEMA);
  db.exec(USAGE_EVENT_SCHEMA);
  db.exec(`
    CREATE TABLE platform (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE model (id TEXT PRIMARY KEY, alias TEXT, model_id TEXT);
    CREATE TABLE conversation (id TEXT PRIMARY KEY, user_id TEXT NOT NULL);
    CREATE TABLE message (
      id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, user_id TEXT NOT NULL,
      role TEXT NOT NULL, content TEXT, created_at INTEGER NOT NULL
    );
    CREATE TABLE gateway_client_key (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL,
      total_token_limit INTEGER DEFAULT 0, total_cost_limit_cny REAL DEFAULT 0
    );
    CREATE TABLE gateway_usage (
      id TEXT PRIMARY KEY, key_id TEXT NOT NULL, user_id TEXT NOT NULL,
      account_id TEXT, reservation_id TEXT, request_id TEXT NOT NULL,
      protocol TEXT NOT NULL, requested_model TEXT, platform_id TEXT, model_id TEXT,
      status TEXT NOT NULL, input_tokens INTEGER DEFAULT 0, cache_read_tokens INTEGER DEFAULT 0,
      cache_write_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0,
      cost_cny REAL DEFAULT 0, upstream_cost_cny REAL DEFAULT 0,
      sale_price_snapshot_json TEXT, cost_price_snapshot_json TEXT,
      estimated INTEGER DEFAULT 0, latency_ms INTEGER DEFAULT 0, error_code TEXT,
      first_token_ms INTEGER, status_code INTEGER, app TEXT, created_at INTEGER NOT NULL
    );
    CREATE TABLE gateway_usage_monthly (
      key_id TEXT NOT NULL, month TEXT NOT NULL,
      requests INTEGER NOT NULL DEFAULT 0, tokens INTEGER NOT NULL DEFAULT 0,
      cost_cny REAL NOT NULL DEFAULT 0, upstream_cost_cny REAL NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL, PRIMARY KEY (key_id, month)
    );
    CREATE TABLE external_usage_log (
      id TEXT PRIMARY KEY, app TEXT NOT NULL, model TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL DEFAULT 0, input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0, cache_read_tokens INTEGER NOT NULL DEFAULT 0,
      cache_write_tokens INTEGER NOT NULL DEFAULT 0, imported_at INTEGER NOT NULL DEFAULT 0
    );
  `);
  db.prepare('INSERT INTO platform VALUES (?, ?)').run('p1', '会话日志');
  db.prepare('INSERT INTO model VALUES (?, ?, ?)').run('m1', 'hy4.1-flash', 'hy4.1-flash');
  db.prepare('INSERT INTO gateway_client_key VALUES (?, ?, ?, 0, 0)').run('k1', 'u1', 'WorkBuddy');
  return db;
}

let db: YzSqliteDb;
beforeEach(async () => { db = await mkDb(); });
afterEach(() => db.close());

function addUsageEvent(opts: {
  id: string; createdAt: number; app?: string | null; platformId?: string; modelId?: string;
  input?: number; output?: number; read?: number; cost?: number | null;
  firstTokenMs?: number | null; statusCode?: number | null; latencyMs?: number | null;
}) {
  db.prepare(INSERT_USAGE_EVENT).run(
    opts.id, 'c1', null, 'u1', opts.platformId ?? 'p1', opts.modelId ?? 'm1', 'main', 'token', null,
    opts.input ?? 100, opts.read ?? 0, 0, opts.output ?? 50,
    opts.cost === null ? null : (opts.cost ?? 0.01),
    opts.cost == null ? null : '{"input":1}', 0,
    opts.firstTokenMs ?? null, opts.statusCode ?? null, opts.app ?? null, opts.latencyMs ?? null,
    opts.createdAt,
  );
}

describe('request-log-fields 纯函数', () => {
  it('非法首字/状态码/耗时归一为 null，应用名去空格并截断', () => {
    expect(normalizeRequestMonitorFields({
      firstTokenMs: -5, statusCode: 999, latencyMs: NaN, app: '   ',
    })).toEqual({ firstTokenMs: null, statusCode: null, latencyMs: null, app: null });
    expect(normalizeRequestMonitorFields({
      firstTokenMs: 123.4, statusCode: 429, latencyMs: 2000.6, app: '  WorkBuddy  ',
    })).toEqual({ firstTokenMs: 123, statusCode: 429, latencyMs: 2001, app: 'WorkBuddy' });
    expect(normalizeRequestMonitorFields({ app: 'x'.repeat(200) }).app?.length).toBe(100);
  });

  it('速度扣除首字延迟；无有效生成耗时返回 null', () => {
    expect(computeSpeedTps({ outputTokens: 100, latencyMs: 2000, firstTokenMs: 500 })).toBe(66.7);
    expect(computeSpeedTps({ outputTokens: 100, latencyMs: 400, firstTokenMs: 500 })).toBeNull();
    expect(computeSpeedTps({ outputTokens: 0, latencyMs: 2000 })).toBeNull();
  });
});

describe('request-logs 统一查询', () => {
  beforeEach(() => {
    addUsageEvent({
      id: 'u_recent', createdAt: NOW - 1000, app: '言智', input: 1483, output: 1218,
      read: 178000, cost: 0.8548, firstTokenMs: 420, statusCode: 200, latencyMs: 20_000,
    });
    addUsageEvent({
      id: 'u_unpriced', createdAt: NOW - 2000, app: '言智/子智能体', input: 729,
      output: 97, read: 177000, cost: null, firstTokenMs: null, statusCode: null, latencyMs: null,
    });
    recordGatewayUsage(db, {
      keyId: 'k1', userId: 'u1', requestId: 'g_req1', protocol: 'openai-chat',
      requestedModel: 'auto', platformId: 'p1', modelId: 'm1', status: 'error',
      inputTokens: 12, outputTokens: 0, costCny: 0, latencyMs: 300,
      firstTokenMs: null, statusCode: 429, app: 'WorkBuddy', createdAt: NOW - 3000,
    });
    db.prepare('UPDATE gateway_usage SET id = ? WHERE request_id = ?').run('g_req1', 'g_req1');
  });

  it('合并两表明细，按时间倒序并映射截图全部字段', () => {
    const { sql, args } = buildRequestLogQuery({ limit: 50 });
    const rows = (db.prepare(sql).all(...args) as any[]).map(mapRequestLogRow);
    expect(rows.length).toBe(3);
    expect(rows.map((r) => r.id)).toEqual(['u_recent', 'u_unpriced', 'g_req1']);
    expect(rows[0]).toMatchObject({
      app: '言智', platformName: '会话日志', modelName: 'hy4.1-flash', statusCode: 200,
      inputTokens: 1483, outputTokens: 1218, cacheReadTokens: 178000, firstTokenMs: 420,
      speedTps: 62.2, unpriced: false, source: 'usage_event',
    });
    expect(rows[1].unpriced).toBe(true);
    expect(rows[1].statusCode).toBeNull();
    expect(rows[2]).toMatchObject({
      app: 'WorkBuddy', status: 'error', statusCode: 429, source: 'gateway_usage',
    });
  });

  it('按状态码 / 应用 / 关键词精确筛选，概览计数与筛选同口径', () => {
    const code = buildRequestLogQuery({ statusCode: 429 });
    expect((db.prepare(code.sql).all(...code.args) as any[]).map((r) => r.id)).toEqual(['g_req1']);
    const app = buildRequestLogQuery({ app: '言智' });
    expect((db.prepare(app.sql).all(...app.args) as any[]).map((r) => r.id)).toEqual(['u_recent']);
    const kw = buildRequestLogQuery({ keyword: 'WorkBuddy' });
    expect((db.prepare(kw.sql).all(...kw.args) as any[]).map((r) => r.id)).toEqual(['g_req1']);
    const ov = buildRequestLogOverviewQuery({ statusCode: 200 });
    const row = db.prepare(ov.sql).get(...ov.args) as any;
    expect(row.requests).toBe(1);
    expect(row.apps).toBe(1);
    expect(row.platforms).toBe(1);
    expect(row.models).toBe(1);
    expect(buildRequestLogWhere({ from: NOW - 1500 }).args).toEqual([NOW - 1500]);
  });
});

describe('request-log-retention 90 天保留', () => {
  const OLD = NOW - 120 * DAY;
  const RECENT = NOW - 10 * DAY;

  beforeEach(() => {
    addUsageEvent({ id: 'u_old', createdAt: OLD, input: 500, output: 100, cost: 0.1 });
    addUsageEvent({ id: 'u_new', createdAt: RECENT, input: 200, output: 80, cost: 0.05 });
    recordGatewayUsage(db, {
      keyId: 'k1', userId: 'u1', requestId: 'g_old', protocol: 'openai-chat',
      platformId: 'p1', modelId: 'm1', status: 'ok', inputTokens: 1000, cacheReadTokens: 2000,
      outputTokens: 300, costCny: 0.6, upstreamCostCny: 0.4, app: 'WorkBuddy', createdAt: OLD,
    });
    recordGatewayUsage(db, {
      keyId: 'k1', userId: 'u1', requestId: 'g_new', protocol: 'openai-chat',
      platformId: 'p1', modelId: 'm1', status: 'ok', inputTokens: 50, outputTokens: 20,
      costCny: 0.02, app: 'WorkBuddy', createdAt: RECENT,
    });
    db.prepare('INSERT INTO conversation (id, user_id) VALUES (?, ?)').run('c1', 'u1');
    db.prepare('INSERT INTO message VALUES (?, ?, ?, ?, ?, ?)')
      .run('m_old', 'c1', 'u1', 'assistant', '历史正文', OLD);
    db.prepare(`INSERT INTO conversation_usage
      (conversation_id, user_id, input_tokens, cache_read_tokens, cache_write_tokens,
       output_tokens, cost_cny, unpriced_calls, cost_noticed_units, cost_warned_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .run('c1', 'u1', 500, 0, 0, 100, 0.1, 0, 0, 0, OLD);
  });

  it('删除超期明细、保留期内明细，并归档网关月度汇总保住总额度', () => {
    const before = gatewayUsageTotal(db, 'k1');
    expect(before).toEqual({ tokens: 3370, costCny: 0.62 });

    const r = archiveAndPruneRequestLogs(db, NOW, 90);
    expect(r.deletedUsageEvents).toBe(1);
    expect(r.deletedGatewayUsage).toBe(1);
    expect(r.archivedMonths).toBe(1);

    expect((db.prepare('SELECT id FROM usage_event').all() as any[]).map((x) => x.id)).toEqual(['u_new']);
    expect((db.prepare('SELECT request_id FROM gateway_usage').all() as any[]).map((x) => x.request_id)).toEqual(['g_new']);
    expect(gatewayUsageTotal(db, 'k1')).toEqual(before);

    const arc = db.prepare('SELECT * FROM gateway_usage_monthly').get() as any;
    expect(arc).toMatchObject({ key_id: 'k1', requests: 1, tokens: 3300, cost_cny: 0.6, upstream_cost_cny: 0.4 });
    // 聊天历史与会话累计金额绝不能被动
    expect((db.prepare('SELECT id FROM message').all() as any[]).map((x) => x.id)).toEqual(['m_old']);
    expect((db.prepare('SELECT cost_cny FROM conversation_usage').get() as any).cost_cny).toBe(0.1);
  });

  it('重复执行归档不双计总额度', () => {
    const before = gatewayUsageTotal(db, 'k1');
    archiveAndPruneRequestLogs(db, NOW, 90);
    const second = archiveAndPruneRequestLogs(db, NOW, 90);
    expect(second.deletedUsageEvents).toBe(0);
    expect(second.deletedGatewayUsage).toBe(0);
    expect(gatewayUsageTotal(db, 'k1')).toEqual(before);
  });
});

describe('B5 成本归因派生指标', () => {
  it('deriveCacheRatios：input_tokens 已排除 cached，口径与 12-29 实测账本一致', () => {
    // 12-29 实测：未缓存 184,052 / cache read 2,227,328
    expect(deriveCacheRatios(184052, 2227328)).toEqual({
      uncachedInputRatio: 0.0763,
      cacheHitRatio: 0.9237,
    });
    expect(deriveCacheRatios(0, 0)).toEqual({ uncachedInputRatio: 0, cacheHitRatio: 0 });
  });

  it('mapRequestLogRow 输出行级缓存命中/未缓存占比', () => {
    const row = mapRequestLogRow({
      id: 'u1', created_at: NOW, app: '言智', platform_id: 'p1', platform_name: null,
      model_id: 'm1', model_name: null, status: 'ok', status_code: 200, unpriced: 0,
      cost_cny: 0.1, input_tokens: 100, output_tokens: 10, cache_read_tokens: 900,
      cache_write_tokens: 0, first_token_ms: null, latency_ms: null, source: 'usage_event',
    });
    expect(row.uncachedInputRatio).toBe(0.1);
    expect(row.cacheHitRatio).toBe(0.9);
  });

  it('deriveCostMetrics 聚合多请求且输出占比可解释「输出不是账单大头」', () => {
    const mk = (inputTokens: number, cacheReadTokens: number, outputTokens: number, costCny: number) =>
      mapRequestLogRow({
        id: 'x', created_at: NOW, app: '言智', platform_id: 'p1', platform_name: null,
        model_id: 'm1', model_name: null, status: 'ok', status_code: 200, unpriced: 0,
        cost_cny: costCny, input_tokens: inputTokens, output_tokens: outputTokens,
        cache_read_tokens: cacheReadTokens, cache_write_tokens: 0,
        first_token_ms: null, latency_ms: null, source: 'usage_event',
      });
    const m = deriveCostMetrics([
      mk(100, 900, 10, 0.1),
      mk(84, 1327, 5, 0.2),
    ]);
    expect(m.requests).toBe(2);
    expect(m.inputTokens).toBe(184);
    expect(m.cacheReadTokens).toBe(2227);
    expect(m.outputTokens).toBe(15);
    expect(m.totalTokens).toBe(2426);
    expect(m.costCny).toBe(0.3);
    expect(m.uncachedInputRatio).toBe(0.0763);
    expect(m.cacheHitRatio).toBe(0.9237);
    expect(m.outputTokenRatio).toBeLessThan(0.01);
    expect(m.avgTokensPerRequest).toBe(1213);
  });

  it('overview SQL 含 input_tokens / cache_read_tokens / output_tokens 三列', () => {
    const { sql } = buildRequestLogOverviewQuery();
    expect(sql).toContain('AS input_tokens');
    expect(sql).toContain('AS cache_read_tokens');
    expect(sql).toContain('AS output_tokens');
  });
});
