import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openSqlite, type YzSqliteDb } from '../src/services/sqlite-driver.js';
import {
  GatewayAccountError,
  adjustGatewayAccount,
  createGatewayAccount,
  ensurePersonalGatewayAccount,
  gatewayAccountUsage,
  getGatewayAccount,
  listGatewayAccountEntries,
  releaseGatewayReservation,
  reserveGatewayFunds,
  settleGatewayReservation,
} from '../src/services/gateway-accounts.js';

const NOW = 1_800_000_000_000;

async function mkDb(): Promise<YzSqliteDb> {
  const { db } = await openSqlite(':memory:');
  db.exec(`
    CREATE TABLE gateway_account (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      account_type TEXT NOT NULL,
      owner_user_id TEXT NOT NULL,
      linked_user_id TEXT,
      balance_cny REAL NOT NULL DEFAULT 0,
      reserved_cny REAL NOT NULL DEFAULT 0,
      total_spent_cny REAL NOT NULL DEFAULT 0,
      enforce_balance INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active',
      notes TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE gateway_account_entry (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      amount_cny REAL NOT NULL DEFAULT 0,
      balance_after_cny REAL NOT NULL DEFAULT 0,
      ref_id TEXT,
      note TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE gateway_reservation (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      key_id TEXT NOT NULL,
      request_id TEXT NOT NULL,
      reserved_cny REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'reserved',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
  return db;
}

let db: YzSqliteDb;
beforeEach(async () => { db = await mkDb(); });
afterEach(() => db.close());

describe('gateway-accounts：冻结、结算与余额流水', () => {
  it('开户充值后原子冻结；并发式超额冻结被拒绝', () => {
    const account = createGatewayAccount(db, 'admin', { name: '客户 A', balanceCny: 10 }, NOW);
    const reservation = reserveGatewayFunds(db, {
      accountId: account.id, keyId: 'k1', requestId: 'r1', amountCny: 3,
    }, NOW);
    expect(reservation.reservedCny).toBe(3);
    expect(getGatewayAccount(db, account.id)).toMatchObject({
      balanceCny: 10, reservedCny: 3, availableCny: 7,
    });
    expect(() => reserveGatewayFunds(db, {
      accountId: account.id, keyId: 'k1', requestId: 'r2', amountCny: 7.5,
    }, NOW)).toThrowError(/余额不足/);
    expect(getGatewayAccount(db, account.id)?.reservedCny).toBe(3);
  });

  it('按真实金额结算并退回多冻结部分；重复结算幂等', () => {
    const account = createGatewayAccount(db, 'admin', { name: '客户 A', balanceCny: 10 }, NOW);
    const reservation = reserveGatewayFunds(db, {
      accountId: account.id, keyId: 'k1', requestId: 'r1', amountCny: 4,
    }, NOW);
    const first = settleGatewayReservation(db, {
      reservationId: reservation.id, actualCny: 1.25, refId: 'usage-1',
    }, NOW + 1);
    const second = settleGatewayReservation(db, {
      reservationId: reservation.id, actualCny: 1.25, refId: 'usage-1',
    }, NOW + 2);
    expect(first).toMatchObject({ status: 'settled', chargedCny: 1.25 });
    expect(second.chargedCny).toBe(0);
    expect(getGatewayAccount(db, account.id)).toMatchObject({
      balanceCny: 8.75, reservedCny: 0, totalSpentCny: 1.25, availableCny: 8.75,
    });
    expect(listGatewayAccountEntries(db, account.id).filter((e) => e.kind === 'usage')).toHaveLength(1);
  });

  it('失败释放不扣本金；实际费用超出冻结额时按真实费用结算并形成欠款', () => {
    const account = createGatewayAccount(db, 'admin', { name: '客户 B', balanceCny: 1 }, NOW);
    const released = reserveGatewayFunds(db, {
      accountId: account.id, keyId: 'k1', requestId: 'r1', amountCny: 0.6,
    }, NOW);
    expect(releaseGatewayReservation(db, released.id, NOW + 1)).toBe(true);
    expect(getGatewayAccount(db, account.id)).toMatchObject({ balanceCny: 1, reservedCny: 0 });

    const overrun = reserveGatewayFunds(db, {
      accountId: account.id, keyId: 'k1', requestId: 'r2', amountCny: 0.6,
    }, NOW + 2);
    settleGatewayReservation(db, { reservationId: overrun.id, actualCny: 1.4 }, NOW + 3);
    expect(getGatewayAccount(db, account.id)).toMatchObject({
      balanceCny: -0.4, reservedCny: 0, totalSpentCny: 1.4, availableCny: -0.4,
    });
    expect(() => reserveGatewayFunds(db, {
      accountId: account.id, keyId: 'k1', requestId: 'r3', amountCny: 0.01,
    }, NOW + 4)).toThrowError(/余额不足/);
  });

  it('扣减余额不能动用已冻结资金；个人账户不强制余额', () => {
    const account = createGatewayAccount(db, 'admin', { name: '客户 C', balanceCny: 5 }, NOW);
    reserveGatewayFunds(db, {
      accountId: account.id, keyId: 'k1', requestId: 'r1', amountCny: 4,
    }, NOW);
    expect(() => adjustGatewayAccount(db, account.id, { amountCny: -2, note: '退款' }, NOW))
      .toThrowError(GatewayAccountError);
    const personal = ensurePersonalGatewayAccount(db, 'guest');
    const held = reserveGatewayFunds(db, {
      accountId: personal.id, keyId: 'k2', requestId: 'r2', amountCny: 100,
    }, NOW);
    expect(held.reservedCny).toBe(100);
    expect(getGatewayAccount(db, personal.id)?.availableCny).toBe(-100);
  });

  it('账户用量区分客户收费与上游成本', () => {
    db.exec(`
      CREATE TABLE gateway_usage (
        id TEXT PRIMARY KEY, account_id TEXT, input_tokens INTEGER, cache_read_tokens INTEGER,
        cache_write_tokens INTEGER, output_tokens INTEGER, cost_cny REAL, upstream_cost_cny REAL,
        created_at INTEGER
      );
    `);
    db.prepare(`
      INSERT INTO gateway_usage VALUES ('u1', 'a1', 100, 0, 0, 20, 0.02, 0.01, ?)
    `).run(NOW);
    expect(gatewayAccountUsage(db, 'a1', NOW + 10)).toMatchObject({
      requests: 1, tokens: 120, chargedCny: 0.02, upstreamCostCny: 0.01, todayChargedCny: 0.02,
    });
  });
});
