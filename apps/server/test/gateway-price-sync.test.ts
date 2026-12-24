import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openSqlite, type YzSqliteDb } from '../src/services/sqlite-driver.js';
import {
  applyModelsDevPriceSync,
  buildModelsDevPriceSyncPreview,
  parseModelsDevCatalog,
  pricingFromModelsDevCost,
  providerKeyForPlatform,
} from '../src/services/gateway-price-sync.js';

const CATALOG = {
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek',
    models: {
      'deepseek-v4-pro': {
        id: 'deepseek-v4-pro',
        name: 'DeepSeek V4 Pro',
        cost: { input: 0.66, output: 1.98, cache_read: 0.022 },
      },
    },
  },
  'alibaba-cn': {
    id: 'alibaba-cn',
    name: 'Alibaba (China)',
    models: {
      'qwen-plus': {
        id: 'qwen-plus',
        name: 'Qwen Plus',
        cost: {
          input: 0.115,
          output: 0.287,
          cache_read: 0.023,
          tiers: [
            { input: 0.345, output: 2.868, tier: { type: 'context', size: 128000 } },
            { input: 0.689, output: 6.881, tier: { type: 'context', size: 256000 } },
          ],
        },
      },
    },
  },
};

async function mkDb(): Promise<YzSqliteDb> {
  const { db } = await openSqlite(':memory:');
  db.exec(`
    CREATE TABLE platform (
      id TEXT PRIMARY KEY, name TEXT, preset_key TEXT, api_url TEXT, llm_enabled INTEGER DEFAULT 1
    );
    CREATE TABLE model (
      id TEXT PRIMARY KEY, platform_id TEXT, user_id TEXT, model_id TEXT, alias TEXT,
      type TEXT, context_window INTEGER, pricing_json TEXT, enabled INTEGER, created_at INTEGER
    );
    CREATE TABLE gateway_model_price (
      id TEXT PRIMARY KEY, platform_id TEXT NOT NULL, model_id TEXT NOT NULL,
      sale_pricing_json TEXT NOT NULL, cost_pricing_json TEXT,
      updated_at INTEGER NOT NULL, created_at INTEGER NOT NULL,
      UNIQUE(platform_id, model_id)
    );
  `);
  db.prepare(`INSERT INTO platform VALUES ('p_ds', 'DeepSeek', 'deepseek', 'https://api.deepseek.com', 1)`).run();
  db.prepare(`INSERT INTO platform VALUES ('p_bl', '百炼', 'aliyun-bailian', 'https://dashscope.aliyuncs.com/compatible-mode/v1', 1)`).run();
  db.prepare(`INSERT INTO platform VALUES ('p_custom', '自定义', NULL, 'https://example.test/v1', 1)`).run();
  db.prepare(`INSERT INTO model VALUES ('m_ds','p_ds','u','deepseek-v4-pro','DS','llm',1,NULL,1,1)`).run();
  db.prepare(`INSERT INTO model VALUES ('m_bl','p_bl','u','qwen-plus','Qwen','llm',1,NULL,1,1)`).run();
  db.prepare(`INSERT INTO model VALUES ('m_custom','p_custom','u','unknown-z','X','llm',1,NULL,1,1)`).run();
  return db;
}

let db: YzSqliteDb;
beforeEach(async () => { db = await mkDb(); });
afterEach(() => db.close());

describe('models.dev 官方参考价同步', () => {
  it('转换美元/百万 token 与长上下文档位', () => {
    const p = pricingFromModelsDevCost({
      input: 0.115,
      output: 0.287,
      cache_read: 0.023,
      tiers: [
        { input: 0.345, output: 2.868, tier: { size: 128000 } },
        { input: 0.689, output: 6.881, tier: { size: 256000 } },
      ],
    })!;
    expect(p).toMatchObject({ currency: 'USD', input: 0.115, output: 0.287, cacheRead: 0.023 });
    expect(p.tiers).toHaveLength(3);
    expect(p.tiers?.[0]).toMatchObject({ upToInputTokens: 128000, input: 0.115 });
    expect(p.tiers?.[1]).toMatchObject({ upToInputTokens: 256000, input: 0.345 });
    expect(p.tiers?.[2].upToInputTokens).toBeUndefined();
    expect(p.tiers?.[2].input).toBe(0.689);
  });

  it('按平台预设和域名选择厂商；未知模型明确列入 unmatched', () => {
    expect(providerKeyForPlatform({ preset_key: 'aliyun-bailian', api_url: '' })).toBe('alibaba-cn');
    expect(providerKeyForPlatform({ preset_key: null, api_url: 'https://api.deepseek.com' })).toBe('deepseek');
    expect(providerKeyForPlatform({ preset_key: 'google-gemini', api_url: '' })).toBe('google');
    const preview = buildModelsDevPriceSyncPreview(db, parseModelsDevCatalog(CATALOG), { markupPercent: 20 });
    expect(preview.entries.map((e) => e.key).sort()).toEqual(['p_bl:qwen-plus', 'p_ds:deepseek-v4-pro']);
    expect(preview.entries.find((e) => e.modelId === 'qwen-plus')?.suggestedSalePricing.input)
      .toBeCloseTo(0.138, 8);
    expect(preview.unmatched).toEqual(expect.arrayContaining([
      expect.objectContaining({ platformId: 'p_custom', modelId: 'unknown-z' }),
    ]));
  });

  it('已有客户售价默认保留，只更新成本；可选择覆盖售价', async () => {
    db.prepare(`
      INSERT INTO gateway_model_price
        (id, platform_id, model_id, sale_pricing_json, cost_pricing_json, updated_at, created_at)
      VALUES ('price1','p_ds','deepseek-v4-pro',?,NULL,1,1)
    `).run(JSON.stringify({ unit: 'per_1m', currency: 'CNY', input: 9, output: 27, configured: true }));
    const fetcher = async () => ({ ok: true, status: 200, json: async () => CATALOG });
    let result = await applyModelsDevPriceSync(db, { markupPercent: 20 }, fetcher as any);
    expect(result.applied).toBe(2);
    let row = db.prepare("SELECT * FROM gateway_model_price WHERE platform_id='p_ds'").get() as any;
    expect(JSON.parse(row.sale_pricing_json).input).toBe(9);
    expect(JSON.parse(row.cost_pricing_json).input).toBe(0.66);

    await applyModelsDevPriceSync(db, {
      markupPercent: 20,
      overwriteSale: true,
      selectedKeys: ['p_ds:deepseek-v4-pro'],
    }, fetcher as any);
    row = db.prepare("SELECT * FROM gateway_model_price WHERE platform_id='p_ds'").get() as any;
    expect(JSON.parse(row.sale_pricing_json).input).toBeCloseTo(0.792, 8);
  });
});
