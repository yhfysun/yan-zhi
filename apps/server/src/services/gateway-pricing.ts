import crypto from 'node:crypto';
import {
  type ModelPricing,
  normalizePricing,
  resolvePresetPricing,
} from '@yan-zhi/shared';
import type { YzSqliteDb } from './sqlite-driver.js';

export interface GatewayModelPriceView {
  id: string;
  platformId: string;
  modelId: string;
  salePricing: ModelPricing;
  costPricing: ModelPricing | null;
  updatedAt: number;
  createdAt: number;
}

export type GatewayPriceSource = 'gateway' | 'model' | 'preset' | 'none';

export interface ResolvedGatewayPrice {
  salePricing: ModelPricing | undefined;
  costPricing: ModelPricing | undefined;
  saleSource: GatewayPriceSource;
  costSource: GatewayPriceSource;
  priceId: string | null;
}

export class GatewayPricingError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = 'GatewayPricingError';
  }
}

function parsePricing(raw: unknown, field: string): ModelPricing | null {
  if (raw === null || raw === undefined || raw === '') return null;
  let value = raw;
  if (typeof raw === 'string') {
    try { value = JSON.parse(raw); } catch {
      throw new GatewayPricingError('invalid_pricing', `${field} 不是合法 JSON`);
    }
  }
  const normalized = normalizePricing(value);
  if (!normalized) throw new GatewayPricingError('invalid_pricing', `${field} 格式无效`);
  return { ...normalized, source: 'manual' };
}

function rowToView(row: any): GatewayModelPriceView {
  return {
    id: String(row.id),
    platformId: String(row.platform_id || '*'),
    modelId: String(row.model_id),
    salePricing: normalizePricing(JSON.parse(row.sale_pricing_json))!,
    costPricing: row.cost_pricing_json ? normalizePricing(JSON.parse(row.cost_pricing_json)) || null : null,
    updatedAt: Number(row.updated_at) || 0,
    createdAt: Number(row.created_at) || 0,
  };
}

export function listGatewayModelPrices(
  db: YzSqliteDb,
  opts: { platformId?: string; modelId?: string } = {},
): GatewayModelPriceView[] {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.platformId) {
    where.push('platform_id = ?');
    params.push(opts.platformId);
  }
  if (opts.modelId) {
    where.push('model_id = ?');
    params.push(opts.modelId);
  }
  const rows = db.prepare(`
    SELECT * FROM gateway_model_price
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY platform_id = '*', model_id, platform_id
  `).all(...params) as any[];
  return rows.map((row) => {
    try { return rowToView(row); } catch {
      return null;
    }
  }).filter(Boolean) as GatewayModelPriceView[];
}

export function upsertGatewayModelPrice(
  db: YzSqliteDb,
  input: {
    platformId?: unknown;
    modelId?: unknown;
    salePricing?: unknown;
    costPricing?: unknown;
  },
  now = Date.now(),
): GatewayModelPriceView {
  const platformId = String(input.platformId || '*').trim().slice(0, 200) || '*';
  const modelId = String(input.modelId || '').trim().slice(0, 240);
  if (!modelId) throw new GatewayPricingError('model_required', '模型 ID 不能为空');
  const sale = parsePricing(input.salePricing, '客户售价');
  if (!sale) throw new GatewayPricingError('sale_pricing_required', '客户售价不能为空');
  // 管理端显式保存的 0 价代表免费；未显式 configured 的价格表单在保存时也视为已确认。
  sale.configured = true;
  const cost = parsePricing(input.costPricing, '上游成本价');
  if (cost) cost.configured = true;
  const existing = db.prepare(
    'SELECT id, created_at FROM gateway_model_price WHERE platform_id = ? AND model_id = ?',
  ).get(platformId, modelId) as any;
  const id = existing?.id || `gmp_${crypto.randomUUID()}`;
  const createdAt = Number(existing?.created_at) || now;
  db.prepare(`
    INSERT INTO gateway_model_price
      (id, platform_id, model_id, sale_pricing_json, cost_pricing_json, updated_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(platform_id, model_id) DO UPDATE SET
      sale_pricing_json = excluded.sale_pricing_json,
      cost_pricing_json = excluded.cost_pricing_json,
      updated_at = excluded.updated_at
  `).run(
    id, platformId, modelId,
    JSON.stringify(sale),
    cost ? JSON.stringify(cost) : null,
    now, createdAt,
  );
  return rowToView(db.prepare('SELECT * FROM gateway_model_price WHERE id = ?').get(id));
}

export function deleteGatewayModelPrice(db: YzSqliteDb, id: string): boolean {
  return db.prepare('DELETE FROM gateway_model_price WHERE id = ?').run(id).changes > 0;
}

function resolveOne(
  db: YzSqliteDb,
  platformId: string,
  modelId: string,
): { row: any | null; matchedPlatform: boolean } {
  const exact = db.prepare(`
    SELECT * FROM gateway_model_price
     WHERE platform_id = ? AND model_id = ?
  `).get(platformId, modelId) as any;
  if (exact) return { row: exact, matchedPlatform: true };
  const global = db.prepare(`
    SELECT * FROM gateway_model_price
     WHERE platform_id = '*' AND model_id = ?
  `).get(modelId) as any;
  return { row: global || null, matchedPlatform: false };
}

function loadModelPricingRawFromDb(
  db: YzSqliteDb,
  userId: string | undefined,
  platformId: string,
  modelId: string,
): unknown {
  const row = (userId
    ? db.prepare(`
        SELECT pricing_json FROM model
         WHERE platform_id = ? AND model_id = ? AND user_id = ?
         ORDER BY created_at DESC LIMIT 1
      `).get(platformId, modelId, userId)
    : undefined)
    || db.prepare(`
      SELECT pricing_json FROM model
       WHERE platform_id = ? AND model_id = ?
       ORDER BY created_at DESC LIMIT 1
    `).get(platformId, modelId);
  const raw = (row as any)?.pricing_json;
  if (!raw) return undefined;
  try { return JSON.parse(raw); } catch { return undefined; }
}

/**
 * 统一取价顺序：
 * 1. 平台级/全局网关售价（管理员对外报价）；
 * 2. 模型行手动价格；
 * 3. 内置参考价。
 *
 * 成本价同样优先取网关成本表；未填时沿用模型行/内置参考价，因此不需要为已有模型重复录价。
 */
export function resolveGatewayPricePair(
  db: YzSqliteDb,
  input: {
    platformId: string;
    modelIds: Array<string | null | undefined>;
    userId?: string;
  },
): ResolvedGatewayPrice {
  const modelIds = Array.from(new Set(
    input.modelIds.map((id) => String(id || '').trim()).filter(Boolean),
  ));

  let priceRow: any | null = null;
  for (const modelId of modelIds) {
    const found = resolveOne(db, input.platformId, modelId);
    if (found.row) { priceRow = found.row; break; }
  }

  const explicitSale = priceRow ? normalizePricing(JSON.parse(priceRow.sale_pricing_json)) : undefined;
  const explicitCost = priceRow?.cost_pricing_json
    ? normalizePricing(JSON.parse(priceRow.cost_pricing_json))
    : undefined;

  let fallbackCost: ModelPricing | undefined;
  let fallbackSource: GatewayPriceSource = 'none';
  const primary = modelIds[0] || '';
  if (primary) {
    const manualRaw = loadModelPricingRawFromDb(db, input.userId, input.platformId, primary);
    const manual = normalizePricing(manualRaw);
    if (manual?.configured) {
      fallbackCost = manual;
      fallbackSource = 'model';
    } else {
      fallbackCost = resolvePresetPricing(primary)?.pricing;
      fallbackSource = fallbackCost ? 'preset' : 'none';
    }
  }

  const costPricing = explicitCost?.configured ? explicitCost : fallbackCost;
  const salePricing = explicitSale?.configured ? explicitSale : fallbackCost;
  return {
    salePricing,
    costPricing,
    saleSource: explicitSale?.configured ? 'gateway' : fallbackSource,
    costSource: explicitCost?.configured ? 'gateway' : fallbackSource,
    priceId: priceRow?.id ? String(priceRow.id) : null,
  };
}
