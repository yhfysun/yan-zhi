import crypto from 'node:crypto';
import type { YzSqliteDb } from './sqlite-driver.js';

const ACCOUNT_STATUSES = new Set(['active', 'disabled']);
const STALE_RESERVATION_MS = 2 * 60 * 60 * 1000;

export interface GatewayAccountView {
  id: string;
  name: string;
  accountType: 'personal' | 'customer';
  ownerUserId: string;
  linkedUserId: string | null;
  balanceCny: number;
  reservedCny: number;
  availableCny: number;
  totalSpentCny: number;
  enforceBalance: boolean;
  status: 'active' | 'disabled';
  notes: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface GatewayAccountEntryView {
  id: string;
  accountId: string;
  kind: string;
  amountCny: number;
  balanceAfterCny: number;
  refId: string | null;
  note: string | null;
  createdAt: number;
}

export interface GatewayReservationView {
  id: string;
  accountId: string;
  keyId: string;
  requestId: string;
  reservedCny: number;
  status: 'reserved' | 'settled' | 'released';
  createdAt: number;
  updatedAt: number;
}

export class GatewayAccountError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
  ) {
    super(message);
    this.name = 'GatewayAccountError';
  }
}

function money(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 1e6) / 1e6;
}

function nonNegativeMoney(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? money(n) : fallback;
}

function personalAccountId(userId: string): string {
  return `gwa_personal_${String(userId).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

function rowToAccount(row: any): GatewayAccountView {
  const balance = money(row.balance_cny);
  const reserved = money(row.reserved_cny);
  return {
    id: String(row.id),
    name: String(row.name || ''),
    accountType: row.account_type === 'personal' ? 'personal' : 'customer',
    ownerUserId: String(row.owner_user_id || ''),
    linkedUserId: row.linked_user_id ? String(row.linked_user_id) : null,
    balanceCny: balance,
    reservedCny: reserved,
    availableCny: money(balance - reserved),
    totalSpentCny: money(row.total_spent_cny),
    enforceBalance: Number(row.enforce_balance) !== 0,
    status: row.status === 'disabled' ? 'disabled' : 'active',
    notes: row.notes ? String(row.notes) : null,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

function rowToEntry(row: any): GatewayAccountEntryView {
  return {
    id: String(row.id),
    accountId: String(row.account_id),
    kind: String(row.kind),
    amountCny: money(row.amount_cny),
    balanceAfterCny: money(row.balance_after_cny),
    refId: row.ref_id ? String(row.ref_id) : null,
    note: row.note ? String(row.note) : null,
    createdAt: Number(row.created_at) || 0,
  };
}

function rowToReservation(row: any): GatewayReservationView {
  return {
    id: String(row.id),
    accountId: String(row.account_id),
    keyId: String(row.key_id),
    requestId: String(row.request_id),
    reservedCny: money(row.reserved_cny),
    status: row.status === 'settled' ? 'settled' : row.status === 'released' ? 'released' : 'reserved',
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

export function ensurePersonalGatewayAccount(
  db: YzSqliteDb,
  userId: string,
  displayName?: string,
  now = Date.now(),
): GatewayAccountView {
  const id = personalAccountId(userId);
  const existing = db.prepare('SELECT * FROM gateway_account WHERE id = ?').get(id) as any;
  if (existing) return rowToAccount(existing);
  const name = String(displayName || '').trim() || userId;
  db.prepare(`
    INSERT INTO gateway_account
      (id, name, account_type, owner_user_id, linked_user_id, balance_cny, reserved_cny,
       total_spent_cny, enforce_balance, status, notes, created_at, updated_at)
    VALUES (?, ?, 'personal', ?, ?, 0, 0, 0, 0, 'active', ?, ?, ?)
  `).run(id, `个人网关 · ${name}`, userId, userId, '个人本地网关；不强制余额', now, now);
  return rowToAccount(db.prepare('SELECT * FROM gateway_account WHERE id = ?').get(id));
}

export function getGatewayAccount(db: YzSqliteDb, id: string): GatewayAccountView | null {
  const row = db.prepare('SELECT * FROM gateway_account WHERE id = ?').get(id);
  return row ? rowToAccount(row) : null;
}

export function listGatewayAccounts(
  db: YzSqliteDb,
  opts: { includePersonal?: boolean; ownerUserId?: string } = {},
): GatewayAccountView[] {
  const where: string[] = [];
  const params: unknown[] = [];
  if (!opts.includePersonal) where.push("account_type = 'customer'");
  if (opts.ownerUserId) {
    where.push('owner_user_id = ?');
    params.push(opts.ownerUserId);
  }
  const sql = `SELECT * FROM gateway_account${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC`;
  return (db.prepare(sql).all(...params) as any[]).map(rowToAccount);
}

export function createGatewayAccount(
  db: YzSqliteDb,
  ownerUserId: string,
  input: {
    name?: unknown;
    balanceCny?: unknown;
    enforceBalance?: unknown;
    notes?: unknown;
  },
  now = Date.now(),
): GatewayAccountView {
  const name = String(input.name || '').trim().slice(0, 100);
  if (!name) throw new GatewayAccountError('invalid_account_name', 'API 客户名称不能为空');
  const initial = nonNegativeMoney(input.balanceCny, 0);
  const enforceBalance = input.enforceBalance === undefined ? true : Boolean(input.enforceBalance);
  const id = `gwa_${crypto.randomUUID()}`;
  db.transaction(() => {
    db.prepare(`
      INSERT INTO gateway_account
        (id, name, account_type, owner_user_id, linked_user_id, balance_cny, reserved_cny,
         total_spent_cny, enforce_balance, status, notes, created_at, updated_at)
      VALUES (?, ?, 'customer', ?, NULL, ?, 0, 0, ?, 'active', ?, ?, ?)
    `).run(id, name, ownerUserId, initial, enforceBalance ? 1 : 0, String(input.notes || '').trim() || null, now, now);
    if (initial > 0) {
      db.prepare(`
        INSERT INTO gateway_account_entry
          (id, account_id, kind, amount_cny, balance_after_cny, ref_id, note, created_at)
        VALUES (?, ?, 'recharge', ?, ?, NULL, ?, ?)
      `).run(`gwe_${crypto.randomUUID()}`, id, initial, initial, '开户充值', now);
    }
  })();
  return getGatewayAccount(db, id)!;
}

export function updateGatewayAccount(
  db: YzSqliteDb,
  id: string,
  patch: { name?: unknown; enforceBalance?: unknown; status?: unknown; notes?: unknown },
  now = Date.now(),
): GatewayAccountView | null {
  const existing = getGatewayAccount(db, id);
  if (!existing) return null;
  const sets: string[] = [];
  const params: unknown[] = [];
  if (patch.name !== undefined) {
    const name = String(patch.name || '').trim().slice(0, 100);
    if (!name) throw new GatewayAccountError('invalid_account_name', 'API 客户名称不能为空');
    sets.push('name = ?');
    params.push(name);
  }
  if (patch.enforceBalance !== undefined) {
    if (existing.accountType === 'personal') {
      throw new GatewayAccountError('personal_account_fixed', '个人网关账户的余额策略不可修改');
    }
    sets.push('enforce_balance = ?');
    params.push(patch.enforceBalance ? 1 : 0);
  }
  if (patch.status !== undefined) {
    const status = String(patch.status);
    if (!ACCOUNT_STATUSES.has(status)) throw new GatewayAccountError('invalid_status', '账户状态只能是 active 或 disabled');
    sets.push('status = ?');
    params.push(status);
  }
  if (patch.notes !== undefined) {
    sets.push('notes = ?');
    params.push(String(patch.notes || '').trim().slice(0, 500) || null);
  }
  if (!sets.length) return existing;
  sets.push('updated_at = ?');
  params.push(now, id);
  db.prepare(`UPDATE gateway_account SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  return getGatewayAccount(db, id);
}

export function adjustGatewayAccount(
  db: YzSqliteDb,
  id: string,
  input: { amountCny?: unknown; note?: unknown; kind?: unknown; refId?: unknown },
  now = Date.now(),
): { account: GatewayAccountView; entry: GatewayAccountEntryView } {
  const raw = Number(input.amountCny);
  if (!Number.isFinite(raw) || raw === 0) {
    throw new GatewayAccountError('invalid_amount', '调整金额必须是非零数字');
  }
  const amount = money(raw);
  const kind = String(input.kind || (amount > 0 ? 'recharge' : 'deduction')).slice(0, 32);
  let entryId = '';
  db.transaction(() => {
    const account = getGatewayAccount(db, id);
    if (!account) throw new GatewayAccountError('account_not_found', 'API 客户不存在', 404);
    if (amount < 0) {
      const debit = Math.abs(amount);
      const upd = db.prepare(`
        UPDATE gateway_account
           SET balance_cny = balance_cny - ?, updated_at = ?
         WHERE id = ? AND balance_cny - reserved_cny >= ?
      `).run(debit, now, id, debit);
      if (upd.changes === 0) {
        throw new GatewayAccountError('balance_in_use', '扣减后余额不能低于已冻结金额');
      }
    } else {
      db.prepare('UPDATE gateway_account SET balance_cny = balance_cny + ?, updated_at = ? WHERE id = ?')
        .run(amount, now, id);
    }
    const after = getGatewayAccount(db, id)!;
    entryId = `gwe_${crypto.randomUUID()}`;
    db.prepare(`
      INSERT INTO gateway_account_entry
        (id, account_id, kind, amount_cny, balance_after_cny, ref_id, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      entryId, id, kind, amount, after.balanceCny,
      input.refId ? String(input.refId).slice(0, 200) : null,
      input.note ? String(input.note).trim().slice(0, 500) : null,
      now,
    );
  })();
  return {
    account: getGatewayAccount(db, id)!,
    entry: rowToEntry(db.prepare('SELECT * FROM gateway_account_entry WHERE id = ?').get(entryId)),
  };
}

export function listGatewayAccountEntries(db: YzSqliteDb, accountId: string, limit = 100): GatewayAccountEntryView[] {
  const safe = Math.max(1, Math.min(500, Math.floor(limit) || 100));
  return (db.prepare(`
    SELECT * FROM gateway_account_entry
     WHERE account_id = ?
     ORDER BY created_at DESC
     LIMIT ?
  `).all(accountId, safe) as any[]).map(rowToEntry);
}

export function deleteGatewayAccount(db: YzSqliteDb, id: string): boolean {
  const account = getGatewayAccount(db, id);
  if (!account) return false;
  if (account.accountType === 'personal') {
    throw new GatewayAccountError('personal_account_protected', '个人网关账户不可删除');
  }
  const keyCount = Number((db.prepare('SELECT COUNT(*) AS n FROM gateway_client_key WHERE account_id = ?').get(id) as any)?.n || 0);
  if (keyCount > 0) {
    throw new GatewayAccountError('account_has_keys', '请先删除该客户名下的全部 API 密钥');
  }
  return db.prepare('DELETE FROM gateway_account WHERE id = ?').run(id).changes > 0;
}

export function reserveGatewayFunds(
  db: YzSqliteDb,
  input: { accountId: string; keyId: string; requestId: string; amountCny: number },
  now = Date.now(),
): GatewayReservationView {
  const amount = nonNegativeMoney(input.amountCny, 0);
  const id = `gwr_${crypto.randomUUID()}`;
  try {
    db.transaction(() => {
      const account = getGatewayAccount(db, input.accountId);
      if (!account) throw new GatewayAccountError('account_not_found', 'API 客户不存在', 404);
      if (account.status !== 'active') {
        throw new GatewayAccountError('account_disabled', 'API 客户已停用', 403);
      }
      if (account.enforceBalance && account.availableCny + 1e-9 < amount) {
        throw new GatewayAccountError(
          'insufficient_balance',
          `API 客户余额不足，本次最多需冻结 ¥${amount.toFixed(4)}，当前可用 ¥${account.availableCny.toFixed(4)}`,
          402,
        );
      }
      db.prepare(`
        UPDATE gateway_account
           SET reserved_cny = reserved_cny + ?, updated_at = ?
         WHERE id = ?
      `).run(amount, now, input.accountId);
      db.prepare(`
        INSERT INTO gateway_reservation
          (id, account_id, key_id, request_id, reserved_cny, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'reserved', ?, ?)
      `).run(id, input.accountId, input.keyId, input.requestId, amount, now, now);
    })();
  } catch (error) {
    if (error instanceof GatewayAccountError) throw error;
    throw new GatewayAccountError('reserve_failed', '冻结网关余额失败', 500);
  }
  return rowToReservation(db.prepare('SELECT * FROM gateway_reservation WHERE id = ?').get(id));
}

export function settleGatewayReservation(
  db: YzSqliteDb,
  input: { reservationId: string; actualCny: number; refId?: string; note?: string },
  now = Date.now(),
): { ok: boolean; status: string; chargedCny: number } {
  const actual = nonNegativeMoney(input.actualCny, 0);
  let changed = false;
  db.transaction(() => {
    const row = db.prepare('SELECT * FROM gateway_reservation WHERE id = ?').get(input.reservationId) as any;
    if (!row) throw new GatewayAccountError('reservation_not_found', '冻结记录不存在', 404);
    if (row.status !== 'reserved') return;
    const reserved = money(row.reserved_cny);
    const accountBefore = getGatewayAccount(db, String(row.account_id));
    const deductBalance = accountBefore?.enforceBalance ? 1 : 0;
    db.prepare(`
      UPDATE gateway_account
         SET reserved_cny = MAX(0, reserved_cny - ?),
             balance_cny = CASE WHEN ? = 1 THEN balance_cny - ? ELSE balance_cny END,
             total_spent_cny = total_spent_cny + ?,
             updated_at = ?
       WHERE id = ?
    `).run(reserved, deductBalance, actual, actual, now, row.account_id);
    const account = getGatewayAccount(db, String(row.account_id))!;
    db.prepare(`
      INSERT INTO gateway_account_entry
        (id, account_id, kind, amount_cny, balance_after_cny, ref_id, note, created_at)
      VALUES (?, ?, 'usage', ?, ?, ?, ?, ?)
    `).run(
      `gwe_${crypto.randomUUID()}`, row.account_id, deductBalance ? -actual : 0, account?.balanceCny ?? 0,
      input.refId || row.request_id,
      deductBalance ? (input.note || '模型调用结算') : `用量 ¥${actual.toFixed(6)}（不扣余额）${input.note ? ` · ${input.note}` : ''}`,
      now,
    );
    db.prepare(`
      UPDATE gateway_reservation
         SET status = 'settled', updated_at = ?
       WHERE id = ? AND status = 'reserved'
    `).run(now, input.reservationId);
    changed = true;
  })();
  const after = db.prepare('SELECT status FROM gateway_reservation WHERE id = ?').get(input.reservationId) as any;
  return { ok: true, status: String(after?.status || 'missing'), chargedCny: changed ? actual : 0 };
}

export function releaseGatewayReservation(
  db: YzSqliteDb,
  reservationId: string,
  now = Date.now(),
): boolean {
  let released = false;
  db.transaction(() => {
    const row = db.prepare('SELECT * FROM gateway_reservation WHERE id = ?').get(reservationId) as any;
    if (!row || row.status !== 'reserved') return;
    const reserved = money(row.reserved_cny);
    db.prepare(`
      UPDATE gateway_account
         SET reserved_cny = MAX(0, reserved_cny - ?), updated_at = ?
       WHERE id = ?
    `).run(reserved, now, row.account_id);
    db.prepare(`
      UPDATE gateway_reservation
         SET status = 'released', updated_at = ?
       WHERE id = ? AND status = 'reserved'
    `).run(now, reservationId);
    released = true;
  })();
  return released;
}

/** 不强制余额的账户（个人网关/后付费客户）只累计消费额，不产生逐请求冻结记录。 */
export function recordGatewayMeteredUsage(
  db: YzSqliteDb,
  accountId: string,
  actualCny: number,
  now = Date.now(),
): void {
  const actual = nonNegativeMoney(actualCny, 0);
  if (actual <= 0) return;
  db.prepare(`
    UPDATE gateway_account
       SET total_spent_cny = total_spent_cny + ?, updated_at = ?
     WHERE id = ?
  `).run(actual, now, accountId);
}

/** 进程崩溃留下的长期冻结在后续冻结时惰性释放，避免账户永久少可用余额。 */
export function releaseStaleGatewayReservations(db: YzSqliteDb, now = Date.now()): number {
  const rows = db.prepare(`
    SELECT id FROM gateway_reservation
     WHERE status = 'reserved' AND created_at < ?
     LIMIT 200
  `).all(now - STALE_RESERVATION_MS) as Array<{ id: string }>;
  let released = 0;
  for (const row of rows) {
    if (releaseGatewayReservation(db, row.id, now)) released++;
  }
  return released;
}

export function gatewayAccountUsage(
  db: YzSqliteDb,
  accountId: string,
  now = Date.now(),
): { requests: number; tokens: number; chargedCny: number; upstreamCostCny: number; todayChargedCny: number } {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const row = db.prepare(`
    SELECT COUNT(*) AS requests,
           COALESCE(SUM(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens), 0) AS tokens,
           COALESCE(SUM(cost_cny), 0) AS charged,
           COALESCE(SUM(upstream_cost_cny), 0) AS upstream,
           COALESCE(SUM(CASE WHEN created_at >= ? THEN cost_cny ELSE 0 END), 0) AS today_charged
      FROM gateway_usage
     WHERE account_id = ?
  `).get(start.getTime(), accountId) as any;
  return {
    requests: Number(row?.requests) || 0,
    tokens: Number(row?.tokens) || 0,
    chargedCny: money(row?.charged),
    upstreamCostCny: money(row?.upstream),
    todayChargedCny: money(row?.today_charged),
  };
}

export function resetStaleReservationsForTests(db: YzSqliteDb): void {
  db.prepare("UPDATE gateway_reservation SET status = 'released', updated_at = ? WHERE status = 'reserved'")
    .run(Date.now());
  db.prepare('UPDATE gateway_account SET reserved_cny = 0').run();
}
