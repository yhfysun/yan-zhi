import crypto from 'node:crypto';
import { isIP } from 'node:net';
import type { GatewayClientKeyView, GatewayUsageToday } from '@yan-zhi/shared';
import type { YzSqliteDb } from './sqlite-driver.js';
import { normalizeRequestMonitorFields } from './request-log-fields.js';

const MAX_TOKENS_LIMIT = 10_000_000_000;
const MAX_COST_LIMIT_CNY = 1_000_000;
const MAX_RPM_LIMIT = 100_000;

export interface GatewayClientKeyRecord {
  id: string;
  userId: string;
  accountId: string | null;
  name: string;
  allowedModels: string[];
  allowedIps: string[];
  totalTokenLimit: number;
  totalCostLimitCny: number;
  dailyTokenLimit: number;
  dailyCostLimitCny: number;
  rpmLimit: number;
  expiresAt: number | null;
}

export interface GatewayLimitInput {
  totalTokenLimit?: number;
  totalCostLimitCny?: number;
  dailyTokenLimit: number;
  dailyCostLimitCny: number;
  rpmLimit: number;
}

function hashKey(key: string): string {
  return crypto.createHash('sha256').update(key).digest('hex');
}

function numberInRange(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function decimalInRange(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sanitizeAllowedModels(raw: unknown): string[] {
  if (!Array.isArray(raw)) return ['*'];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    if (typeof value !== 'string') continue;
    const item = value.trim();
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item.slice(0, 200));
    if (out.length >= 200) break;
  }
  return out.length ? out : ['*'];
}

function parseAllowedModels(raw: string | null | undefined): string[] {
  try {
    return sanitizeAllowedModels(JSON.parse(raw || '["*"]'));
  } catch {
    return ['*'];
  }
}

function sanitizeAllowedIps(raw: unknown): string[] {
  const input = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[\n,，\s]+/)
      : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of input) {
    if (typeof value !== 'string') continue;
    const item = value.trim();
    if (!item || seen.has(item)) continue;
    const [base, bits, extra] = item.split('/');
    if (extra !== undefined) continue;
    const family = isIP(base);
    if (!family) continue;
    if (bits !== undefined) {
      if (family !== 4) continue;
      const prefix = Number(bits);
      if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) continue;
    }
    seen.add(item);
    out.push(item);
    if (out.length >= 100) break;
  }
  return out;
}

function parseAllowedIps(raw: string | null | undefined): string[] {
  try {
    return sanitizeAllowedIps(JSON.parse(raw || '[]'));
  } catch {
    return [];
  }
}

function ipv4ToInt(value: string): number | null {
  if (isIP(value) !== 4) return null;
  const parts = value.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return null;
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function ipAllowedByRule(ip: string, rule: string): boolean {
  const normalized = String(ip || '').replace(/^::ffff:/, '');
  if (normalized === rule) return true;
  const slash = rule.indexOf('/');
  if (slash < 0) return false;
  const base = rule.slice(0, slash);
  const prefix = Number(rule.slice(slash + 1));
  const ipValue = ipv4ToInt(normalized);
  const baseValue = ipv4ToInt(base);
  if (ipValue === null || baseValue === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ipValue & mask) === (baseValue & mask);
}

export function isGatewayIpAllowed(allowedIps: string[], remoteAddress: string | undefined): boolean {
  if (!allowedIps.length) return true;
  const ip = String(remoteAddress || '').trim();
  if (!ip) return false;
  return allowedIps.some((rule) => ipAllowedByRule(ip, rule));
}

function rowToView(row: any): GatewayClientKeyView {
  return {
    id: String(row.id),
    accountId: row.account_id ? String(row.account_id) : null,
    name: String(row.name || ''),
    keyPrefix: String(row.key_prefix || ''),
    allowedModels: parseAllowedModels(row.allowed_models_json),
    allowedIps: parseAllowedIps(row.allowed_ips_json),
    totalTokenLimit: Number(row.total_token_limit) || 0,
    totalCostLimitCny: Number(row.total_cost_limit_cny) || 0,
    dailyTokenLimit: Number(row.daily_token_limit) || 0,
    dailyCostLimitCny: Number(row.daily_cost_limit_cny) || 0,
    rpmLimit: Number(row.rpm_limit) || 0,
    enabled: Number(row.enabled) !== 0,
    expiresAt: row.expires_at == null ? null : Number(row.expires_at),
    lastUsedAt: row.last_used_at == null ? null : Number(row.last_used_at),
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

export function createGatewayClientKey(
  db: YzSqliteDb,
  userId: string,
  input: {
    name?: unknown;
    accountId?: unknown;
    allowedModels?: unknown;
    allowedIps?: unknown;
    totalTokenLimit?: unknown;
    totalCostLimitCny?: unknown;
    dailyTokenLimit?: unknown;
    dailyCostLimitCny?: unknown;
    rpmLimit?: unknown;
    expiresAt?: unknown;
  },
  now = Date.now(),
): { view: GatewayClientKeyView; key: string } {
  const id = crypto.randomUUID();
  const key = `yzg_${crypto.randomBytes(24).toString('hex')}`;
  const name = String(input.name || '').trim().slice(0, 100) || '本地网关密钥';
  const accountId = input.accountId ? String(input.accountId).slice(0, 200) : null;
  const allowedModels = sanitizeAllowedModels(input.allowedModels);
  const allowedIps = sanitizeAllowedIps(input.allowedIps);
  const totalTokenLimit = numberInRange(input.totalTokenLimit, 0, MAX_TOKENS_LIMIT, 0);
  const totalCostLimitCny = decimalInRange(input.totalCostLimitCny, 0, MAX_COST_LIMIT_CNY, 0);
  const dailyTokenLimit = numberInRange(input.dailyTokenLimit, 0, MAX_TOKENS_LIMIT, 0);
  const dailyCostLimitCny = decimalInRange(input.dailyCostLimitCny, 0, MAX_COST_LIMIT_CNY, 0);
  const rpmLimit = numberInRange(input.rpmLimit, 1, MAX_RPM_LIMIT, 60);
  const expiresAt = Number(input.expiresAt) > 0 ? Number(input.expiresAt) : null;
  db.prepare(`
    INSERT INTO gateway_client_key
      (id, user_id, account_id, name, key_hash, key_prefix, allowed_models_json, allowed_ips_json,
       total_token_limit, total_cost_limit_cny,
       daily_token_limit, daily_cost_limit_cny, rpm_limit, enabled,
       expires_at, last_used_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL, ?, ?)
  `).run(
    id, userId, accountId, name, hashKey(key), key.slice(0, 12), JSON.stringify(allowedModels),
    JSON.stringify(allowedIps), totalTokenLimit, totalCostLimitCny,
    dailyTokenLimit, dailyCostLimitCny, rpmLimit, expiresAt, now, now,
  );
  const row = db.prepare('SELECT * FROM gateway_client_key WHERE id = ?').get(id);
  return { view: rowToView(row), key };
}

export function listGatewayClientKeys(
  db: YzSqliteDb,
  userId: string,
  accountId?: string,
): GatewayClientKeyView[] {
  const rows = accountId
    ? db.prepare('SELECT * FROM gateway_client_key WHERE account_id = ? ORDER BY created_at DESC').all(accountId)
    : db.prepare('SELECT * FROM gateway_client_key WHERE user_id = ? ORDER BY created_at DESC').all(userId);
  return (rows as any[]).map(rowToView);
}

function updateGatewayClientKeyWhere(
  db: YzSqliteDb,
  keyId: string,
  patch: {
    name?: unknown;
    allowedModels?: unknown;
    allowedIps?: unknown;
    totalTokenLimit?: unknown;
    totalCostLimitCny?: unknown;
    dailyTokenLimit?: unknown;
    dailyCostLimitCny?: unknown;
    rpmLimit?: unknown;
    enabled?: unknown;
    expiresAt?: unknown;
  },
  owner: { column: 'user_id' | 'account_id'; value: string },
  now = Date.now(),
): GatewayClientKeyView | null {
  const existing = db.prepare(
    `SELECT * FROM gateway_client_key WHERE id = ? AND ${owner.column} = ?`,
  ).get(keyId, owner.value) as any;
  if (!existing) return null;
  const sets: string[] = [];
  const values: unknown[] = [];
  if (patch.name !== undefined) {
    sets.push('name = ?');
    values.push(String(patch.name || '').trim().slice(0, 100) || existing.name);
  }
  if (patch.allowedModels !== undefined) {
    sets.push('allowed_models_json = ?');
    values.push(JSON.stringify(sanitizeAllowedModels(patch.allowedModels)));
  }
  if (patch.allowedIps !== undefined) {
    sets.push('allowed_ips_json = ?');
    values.push(JSON.stringify(sanitizeAllowedIps(patch.allowedIps)));
  }
  if (patch.totalTokenLimit !== undefined) {
    sets.push('total_token_limit = ?');
    values.push(numberInRange(patch.totalTokenLimit, 0, MAX_TOKENS_LIMIT, Number(existing.total_token_limit) || 0));
  }
  if (patch.totalCostLimitCny !== undefined) {
    sets.push('total_cost_limit_cny = ?');
    values.push(decimalInRange(patch.totalCostLimitCny, 0, MAX_COST_LIMIT_CNY, Number(existing.total_cost_limit_cny) || 0));
  }
  if (patch.dailyTokenLimit !== undefined) {
    sets.push('daily_token_limit = ?');
    values.push(numberInRange(patch.dailyTokenLimit, 0, MAX_TOKENS_LIMIT, existing.daily_token_limit));
  }
  if (patch.dailyCostLimitCny !== undefined) {
    sets.push('daily_cost_limit_cny = ?');
    values.push(decimalInRange(patch.dailyCostLimitCny, 0, MAX_COST_LIMIT_CNY, existing.daily_cost_limit_cny));
  }
  if (patch.rpmLimit !== undefined) {
    sets.push('rpm_limit = ?');
    values.push(numberInRange(patch.rpmLimit, 1, MAX_RPM_LIMIT, existing.rpm_limit));
  }
  if (patch.enabled !== undefined) {
    sets.push('enabled = ?');
    values.push(patch.enabled ? 1 : 0);
  }
  if (patch.expiresAt !== undefined) {
    sets.push('expires_at = ?');
    const expiresAt = Number(patch.expiresAt);
    values.push(expiresAt > 0 ? expiresAt : null);
  }
  if (sets.length === 0) return rowToView(existing);
  sets.push('updated_at = ?');
  values.push(now, keyId, owner.value);
  db.prepare(`UPDATE gateway_client_key SET ${sets.join(', ')} WHERE id = ? AND ${owner.column} = ?`).run(...values);
  return rowToView(db.prepare('SELECT * FROM gateway_client_key WHERE id = ?').get(keyId));
}

export function updateGatewayClientKey(
  db: YzSqliteDb,
  userId: string,
  keyId: string,
  patch: Parameters<typeof updateGatewayClientKeyWhere>[2],
  now = Date.now(),
): GatewayClientKeyView | null {
  return updateGatewayClientKeyWhere(db, keyId, patch, { column: 'user_id', value: userId }, now);
}

export function updateGatewayClientKeyByAccount(
  db: YzSqliteDb,
  accountId: string,
  keyId: string,
  patch: Parameters<typeof updateGatewayClientKeyWhere>[2],
  now = Date.now(),
): GatewayClientKeyView | null {
  return updateGatewayClientKeyWhere(db, keyId, patch, { column: 'account_id', value: accountId }, now);
}

export function deleteGatewayClientKey(db: YzSqliteDb, userId: string, keyId: string): boolean {
  return db.prepare('DELETE FROM gateway_client_key WHERE id = ? AND user_id = ?').run(keyId, userId).changes > 0;
}

export function deleteGatewayClientKeyByAccount(db: YzSqliteDb, accountId: string, keyId: string): boolean {
  return db.prepare('DELETE FROM gateway_client_key WHERE id = ? AND account_id = ?').run(keyId, accountId).changes > 0;
}

export function resolveGatewayClientKey(
  db: YzSqliteDb,
  authorization: string | null | undefined,
  now = Date.now(),
): GatewayClientKeyRecord | null {
  const match = /^Bearer\s+(.+)$/i.exec(String(authorization || '').trim());
  if (!match?.[1]) return null;
  const row = db.prepare(`
    SELECT k.*, a.status AS account_status
      FROM gateway_client_key k
      LEFT JOIN gateway_account a ON a.id = k.account_id
     WHERE k.key_hash = ? AND k.enabled = 1
  `).get(hashKey(match[1].trim())) as any;
  if (!row) return null;
  if (row.account_id && row.account_status && row.account_status !== 'active') return null;
  if (row.expires_at != null && Number(row.expires_at) <= now) return null;
  db.prepare('UPDATE gateway_client_key SET last_used_at = ? WHERE id = ?').run(now, row.id);
  const view = rowToView(row);
  return {
    id: view.id,
    userId: String(row.user_id),
    accountId: view.accountId,
    name: view.name,
    allowedModels: view.allowedModels,
    allowedIps: view.allowedIps,
    totalTokenLimit: view.totalTokenLimit,
    totalCostLimitCny: view.totalCostLimitCny,
    dailyTokenLimit: view.dailyTokenLimit,
    dailyCostLimitCny: view.dailyCostLimitCny,
    rpmLimit: view.rpmLimit,
    expiresAt: view.expiresAt,
  };
}

export function gatewayUsageToday(db: YzSqliteDb, keyId: string, now = Date.now()): GatewayUsageToday {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const row = db.prepare(`
    SELECT COUNT(*) AS requests,
           COALESCE(SUM(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens), 0) AS tokens,
           COALESCE(SUM(cost_cny), 0) AS cost_cny,
           COALESCE(SUM(upstream_cost_cny), 0) AS upstream_cost_cny
      FROM gateway_usage
     WHERE key_id = ? AND created_at >= ?
  `).get(keyId, start.getTime()) as any;
  return {
    requests: Number(row?.requests) || 0,
    tokens: Number(row?.tokens) || 0,
    costCny: Number(row?.cost_cny) || 0,
    upstreamCostCny: Number(row?.upstream_cost_cny) || 0,
  };
}

export function gatewayUsageTotal(
  db: YzSqliteDb,
  keyId: string,
): { tokens: number; costCny: number } {
  const row = db.prepare(`
    SELECT COALESCE(SUM(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens), 0) AS tokens,
           COALESCE(SUM(cost_cny), 0) AS cost_cny
      FROM gateway_usage
     WHERE key_id = ?
  `).get(keyId) as any;
  // 明细 90 天滚动清理后，累计额度由月度汇总兜底（表不存在时静默降级，兼容精简测试库）
  let archivedTokens = 0;
  let archivedCost = 0;
  try {
    const arc = db.prepare(`
      SELECT COALESCE(SUM(tokens), 0) AS tokens, COALESCE(SUM(cost_cny), 0) AS cost_cny
        FROM gateway_usage_monthly
       WHERE key_id = ?
    `).get(keyId) as any;
    archivedTokens = Number(arc?.tokens) || 0;
    archivedCost = Number(arc?.cost_cny) || 0;
  } catch {}
  return {
    tokens: (Number(row?.tokens) || 0) + archivedTokens,
    costCny: (Number(row?.cost_cny) || 0) + archivedCost,
  };
}

export function checkGatewayKeyLimits(
  limits: GatewayLimitInput,
  usage: GatewayUsageToday,
  total: { tokens: number; costCny: number } = { tokens: 0, costCny: 0 },
): { ok: true } | { ok: false; code: string; message: string } {
  if (Number(limits.totalTokenLimit) > 0 && total.tokens >= Number(limits.totalTokenLimit)) {
    return { ok: false, code: 'total_token_limit', message: '令牌总额度已用尽' };
  }
  if (Number(limits.totalCostLimitCny) > 0 && total.costCny >= Number(limits.totalCostLimitCny)) {
    return { ok: false, code: 'total_cost_limit', message: '令牌总费用额度已用尽' };
  }
  if (limits.dailyTokenLimit > 0 && usage.tokens >= limits.dailyTokenLimit) {
    return { ok: false, code: 'daily_token_limit', message: '今日 token 额度已用尽' };
  }
  if (limits.dailyCostLimitCny > 0 && usage.costCny >= limits.dailyCostLimitCny) {
    return { ok: false, code: 'daily_cost_limit', message: '今日费用额度已用尽' };
  }
  return { ok: true };
}

/** 数据库共享限流窗：同一账号库上的多个服务节点共享 RPM，避免各节点各算一份。 */
export function consumeGatewayRate(
  db: YzSqliteDb,
  keyId: string,
  limit: number,
  now = Date.now(),
): { ok: true } | { ok: false; code: 'rpm_limit'; message: string } {
  const minute = Math.floor(now / 60_000);
  const safeLimit = Math.max(1, Math.floor(limit) || 1);
  let ok = false;
  db.transaction(() => {
    db.prepare('DELETE FROM gateway_rate_bucket WHERE minute < ?').run(minute - 2);
    const current = db.prepare(
      'SELECT count FROM gateway_rate_bucket WHERE key_id = ? AND minute = ?',
    ).get(keyId, minute) as { count?: number } | undefined;
    if (!current) {
      db.prepare(`
        INSERT INTO gateway_rate_bucket (key_id, minute, count, updated_at)
        VALUES (?, ?, 1, ?)
      `).run(keyId, minute, now);
      ok = true;
      return;
    }
    if (Number(current.count) >= safeLimit) return;
    const updated = db.prepare(`
      UPDATE gateway_rate_bucket
         SET count = count + 1, updated_at = ?
       WHERE key_id = ? AND minute = ? AND count < ?
    `).run(now, keyId, minute, safeLimit);
    ok = updated.changes > 0;
  })();
  return ok ? { ok: true } : { ok: false, code: 'rpm_limit', message: '每分钟请求数已超限' };
}

export function resetGatewayRateLimitForTests(db?: YzSqliteDb): void {
  if (db) db.prepare('DELETE FROM gateway_rate_bucket').run();
}

export interface GatewayUsageInput {
  keyId: string;
  userId: string;
  accountId?: string | null;
  reservationId?: string | null;
  requestId: string;
  protocol: string;
  requestedModel?: string | null;
  platformId?: string | null;
  modelId?: string | null;
  status: 'ok' | 'error' | 'aborted';
  inputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  outputTokens?: number;
  costCny?: number;
  upstreamCostCny?: number;
  salePriceSnapshot?: unknown;
  costPriceSnapshot?: unknown;
  estimated?: boolean;
  latencyMs?: number;
  errorCode?: string | null;
  createdAt?: number;
  firstTokenMs?: number | null;
  statusCode?: number | null;
  app?: string | null;
}

export function recordGatewayUsage(db: YzSqliteDb, input: GatewayUsageInput): void {
  try {
    let app = input.app ?? null;
    if (!app) {
      try {
        const k = db.prepare('SELECT name FROM gateway_client_key WHERE id = ?').get(input.keyId) as any;
        app = k?.name ?? null;
      } catch {}
    }
    const monitor = normalizeRequestMonitorFields({
      firstTokenMs: input.firstTokenMs,
      statusCode: input.statusCode ?? (input.status === 'ok' ? 200 : input.status === 'aborted' ? 499 : 502),
      app,
      latencyMs: input.latencyMs,
    });
    db.prepare(`
      INSERT INTO gateway_usage
        (id, key_id, user_id, account_id, reservation_id, request_id, protocol, requested_model, platform_id,
         model_id, status, input_tokens, cache_read_tokens, cache_write_tokens,
         output_tokens, cost_cny, upstream_cost_cny, sale_price_snapshot_json,
         cost_price_snapshot_json, estimated, latency_ms, error_code,
         first_token_ms, status_code, app, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(), input.keyId, input.userId, input.accountId || null,
      input.reservationId || null, input.requestId, input.protocol,
      input.requestedModel || null, input.platformId || null, input.modelId || null,
      input.status, Math.max(0, input.inputTokens || 0), Math.max(0, input.cacheReadTokens || 0),
      Math.max(0, input.cacheWriteTokens || 0), Math.max(0, input.outputTokens || 0),
      Math.max(0, input.costCny || 0), Math.max(0, input.upstreamCostCny || 0),
      input.salePriceSnapshot ? JSON.stringify(input.salePriceSnapshot) : null,
      input.costPriceSnapshot ? JSON.stringify(input.costPriceSnapshot) : null,
      input.estimated ? 1 : 0,
      Math.max(0, input.latencyMs || 0), input.errorCode || null,
      monitor.firstTokenMs, monitor.statusCode, monitor.app, input.createdAt || Date.now(),
    );
  } catch {
    // 网关审计旁路不能阻断模型调用本身。
  }
}
