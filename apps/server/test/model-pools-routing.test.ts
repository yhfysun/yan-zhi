import { describe, expect, it } from 'vitest';
import { openSqlite, type YzSqliteDb } from '../src/services/sqlite-driver.js';
import { parsePoolsJson, orderPoolEntries, type PoolEntry } from '../src/services/model-pools.js';

describe('model-pools routing contract', () => {
  it('旧池没有 routing 时保持顺序优先语义', () => {
    expect(parsePoolsJson('{"llm":["m1","m2"]}')).toEqual({
      llm: ['m1', 'm2'],
    });
  });

  it('保留合法 routing，忽略未知值', () => {
    expect(parsePoolsJson('{"llm":["m1"],"routing":"health"}').routing).toBe('health');
    expect(parsePoolsJson('{"llm":["m1"],"routing":"priority"}').routing).toBe('priority');
    expect(parsePoolsJson('{"llm":["m1"],"routing":"modelPriority"}').routing).toBe('modelPriority');
    expect(parsePoolsJson('{"llm":["m1"],"routing":"cost"}').routing).toBe('cost');
    expect(parsePoolsJson('{"llm":["m1"],"routing":"random"}').routing).toBeUndefined();
  });
});

// ===== 成本优先路由（cheap-ag 式分级分包）=====

async function mkCostDb() {
  const { db } = await openSqlite(':memory:');
  db.exec(`
    CREATE TABLE model (
      id TEXT PRIMARY KEY, platform_id TEXT NOT NULL, user_id TEXT NOT NULL,
      model_id TEXT NOT NULL, alias TEXT, pricing_json TEXT, created_at INTEGER
    );
    CREATE TABLE gateway_model_price (
      id TEXT PRIMARY KEY, platform_id TEXT NOT NULL, model_id TEXT NOT NULL,
      sale_pricing_json TEXT, cost_pricing_json TEXT, updated_at INTEGER, created_at INTEGER
    );
    CREATE TABLE model_health (
      user_id TEXT NOT NULL, model_id TEXT NOT NULL, platform_id TEXT NOT NULL,
      fail_count INTEGER NOT NULL DEFAULT 0, last_fail_at INTEGER, last_success_at INTEGER,
      cooldown_until INTEGER NOT NULL DEFAULT 0, last_error TEXT, updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, model_id)
    );
  `);
  const insM = db.prepare(
    'INSERT INTO model (id, platform_id, user_id, model_id, alias, pricing_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  insM.run('m-cheap', 'pf1', 'guest', 'cheap-local', null, null, 1);
  insM.run('m-mid', 'pf1', 'guest', 'mid-api', null, JSON.stringify({ unit: 'per_1m', currency: 'CNY', input: 2, output: 8 }), 2);
  insM.run('m-usd', 'pf1', 'guest', 'usd-api', null, JSON.stringify({ unit: 'per_1m', currency: 'USD', input: 1, output: 4 }), 3);
  insM.run('m-unknown', 'pf1', 'guest', 'no-price-model', null, null, 4);
  insM.run('m-cool', 'pf1', 'guest', 'cooled-cheap', null, null, 5);
  const insG = db.prepare(
    'INSERT INTO gateway_model_price (id, platform_id, model_id, sale_pricing_json, cost_pricing_json, updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  insG.run('gmp-cheap', 'pf1', 'cheap-local', '{}',
    JSON.stringify({ unit: 'per_1m', currency: 'CNY', input: 0.27, output: 1.1, configured: true }), 1, 1);
  insG.run('gmp-cool', 'pf1', 'cooled-cheap', '{}',
    JSON.stringify({ unit: 'per_1m', currency: 'CNY', input: 0.1, output: 0.2, configured: true }), 1, 1);
  // 同价对：走模型行手动价，验证稳定保序
  insM.run('m-tie-a', 'pf1', 'guest', 'tie-a', null, JSON.stringify({ unit: 'per_1m', currency: 'CNY', input: 1, output: 1 }), 6);
  insM.run('m-tie-b', 'pf1', 'guest', 'tie-b', null, JSON.stringify({ unit: 'per_1m', currency: 'CNY', input: 0.5, output: 1.5 }), 7);
  // m-cool 便宜但在冷却窗口内
  db.prepare(
    'INSERT INTO model_health (user_id, model_id, platform_id, cooldown_until, updated_at) VALUES (?, ?, ?, ?, ?)',
  ).run('guest', 'm-cool', 'pf1', Date.now() + 600_000, Date.now());
  return db as YzSqliteDb;
}

function entry(id: string, modelId: string): PoolEntry {
  return {
    source: 'global',
    platformId: 'pf1',
    platformName: '平台一',
    model: { id, platformId: 'pf1', modelId, type: 'llm' },
  } as unknown as PoolEntry;
}

const POOL = [
  entry('m-mid', 'mid-api'),
  entry('m-unknown', 'no-price-model'),
  entry('m-usd', 'usd-api'),
  entry('m-cheap', 'cheap-local'),
  entry('m-cool', 'cooled-cheap'),
];

describe('orderPoolEntries · cost 成本优先（分级分包）', () => {
  it('便宜在前；未配价排最后；冷却中的即使便宜也垫底；USD 按汇率折算', async () => {
    const db = await mkCostDb();
    const ordered = orderPoolEntries(db, 'guest', POOL, 'cost').map((e) => e.model.id);
    // m-cheap 1.37 < m-mid 10 < m-usd 5×7.1=35.5 < m-unknown ∞ < m-cool（冷却置底）
    expect(ordered).toEqual(['m-cheap', 'm-mid', 'm-usd', 'm-unknown', 'm-cool']);
  });

  it('同价保持池内原顺序（稳定排序，不猜用户意图）', async () => {
    const db = await mkCostDb();
    const pair = [entry('m-tie-b', 'tie-b'), entry('m-tie-a', 'tie-a')];
    // tie-a=2.0、tie-b=2.0（0.5+1.5）
    const ordered = orderPoolEntries(db, 'guest', pair, 'cost').map((e) => e.model.id);
    expect(ordered).toEqual(['m-tie-b', 'm-tie-a']);
  });

  it('未配置 cost 策略时顺序不变（默认行为零改动红线）', async () => {
    const db = await mkCostDb();
    const ids = POOL.map((e) => e.model.id);
    expect(orderPoolEntries(db, 'guest', POOL, undefined).map((e) => e.model.id)).toEqual(ids);
    expect(orderPoolEntries(db, 'guest', POOL, 'priority').map((e) => e.model.id)).toEqual(ids);
  });

  it('缺价格表/健康表的旧迷你库不炸：全部按未知价处理，保持原序', async () => {
    const { db } = await openSqlite(':memory:');
    const ordered = orderPoolEntries(db as YzSqliteDb, 'guest', POOL, 'cost').map((e) => e.model.id);
    expect(ordered).toEqual(POOL.map((e) => e.model.id));
  });
});
