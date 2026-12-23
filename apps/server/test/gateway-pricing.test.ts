import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openSqlite, type YzSqliteDb } from '../src/services/sqlite-driver.js';
import {
  listGatewayModelPrices,
  resolveGatewayPricePair,
  upsertGatewayModelPrice,
} from '../src/services/gateway-pricing.js';

async function mkDb(): Promise<YzSqliteDb> {
  const { db } = await openSqlite(':memory:');
  db.exec(`
    CREATE TABLE gateway_model_price (
      id TEXT PRIMARY KEY,
      platform_id TEXT NOT NULL DEFAULT '*',
      model_id TEXT NOT NULL,
      sale_pricing_json TEXT NOT NULL,
      cost_pricing_json TEXT,
      updated_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE(platform_id, model_id)
    );
    CREATE TABLE model (
      id TEXT PRIMARY KEY,
      platform_id TEXT,
      user_id TEXT,
      model_id TEXT,
      pricing_json TEXT,
      created_at INTEGER
    );
  `);
  return db;
}

let db: YzSqliteDb;
beforeEach(async () => { db = await mkDb(); });
afterEach(() => db.close());

describe('gateway-pricing：双账本与平台覆盖', () => {
  it('平台级售价优先于全局售价；成本未单独配置时沿用模型价格', () => {
    db.prepare(`
      INSERT INTO model (id, platform_id, user_id, model_id, pricing_json, created_at)
      VALUES ('m1', 'bailian', 'admin', 'qwen-plus', ?, 1)
    `).run(JSON.stringify({ unit: 'per_1m', currency: 'CNY', input: 1, output: 2, configured: true }));
    upsertGatewayModelPrice(db, {
      platformId: '*', modelId: 'qwen-plus',
      salePricing: { unit: 'per_1m', currency: 'CNY', input: 3, output: 6, configured: true },
    });
    upsertGatewayModelPrice(db, {
      platformId: 'bailian', modelId: 'qwen-plus',
      salePricing: { unit: 'per_1m', currency: 'CNY', input: 4, output: 8, configured: true },
    });
    const price = resolveGatewayPricePair(db, {
      platformId: 'bailian', modelIds: ['qwen-plus'], userId: 'customer',
    });
    expect(price.saleSource).toBe('gateway');
    expect(price.salePricing?.input).toBe(4);
    expect(price.costSource).toBe('model');
    expect(price.costPricing?.input).toBe(1);
    expect(listGatewayModelPrices(db)).toHaveLength(2);
  });

  it('全局价跨平台生效；模型别名也能命中并保留按次与阶梯字段', () => {
    upsertGatewayModelPrice(db, {
      platformId: '*', modelId: 'deepseek-v4-pro',
      salePricing: {
        unit: 'per_1m', currency: 'USD', input: 1, output: 4, perRequest: 0.002,
        configured: true,
        tiers: [{ upToInputTokens: 32_000, input: 1, output: 4 }],
      },
      costPricing: { unit: 'per_1m', currency: 'USD', input: 0.5, output: 2, configured: true },
    });
    const price = resolveGatewayPricePair(db, {
      platformId: 'deepseek-official', modelIds: ['alias-pro', 'deepseek-v4-pro'], userId: 'customer',
    });
    expect(price.salePricing).toMatchObject({
      currency: 'USD', input: 1, output: 4, perRequest: 0.002,
    });
    expect(price.salePricing?.tiers?.[0]).toMatchObject({ upToInputTokens: 32_000, input: 1 });
    expect(price.costPricing?.input).toBe(0.5);
  });

  it('都未配置时回落内置参考价，未知模型明确视为未配价', () => {
    const known = resolveGatewayPricePair(db, {
      platformId: 'p1', modelIds: ['deepseek-v4-flash'], userId: 'u1',
    });
    expect(known.saleSource).toBe('preset');
    expect(known.salePricing?.input).toBeCloseTo(3, 6);
    const unknown = resolveGatewayPricePair(db, {
      platformId: 'p1', modelIds: ['unknown-model-z'], userId: 'u1',
    });
    expect(unknown.salePricing).toBeUndefined();
    expect(unknown.saleSource).toBe('none');
  });
});
