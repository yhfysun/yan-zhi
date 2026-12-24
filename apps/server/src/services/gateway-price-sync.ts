import {
  type ModelPricing,
  type ModelPricingTier,
} from '@yan-zhi/shared';
import type { YzSqliteDb } from './sqlite-driver.js';
import {
  listGatewayModelPrices,
  upsertGatewayModelPrice,
} from './gateway-pricing.js';

export const MODELS_DEV_URL = 'https://models.dev/api.json';

type JsonFetcher = (url: string) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

interface ModelsDevCost {
  input?: unknown;
  output?: unknown;
  cache_read?: unknown;
  cache_write?: unknown;
  tiers?: unknown;
}

interface ModelsDevModel {
  id?: string;
  name?: string;
  cost?: ModelsDevCost;
}

interface ModelsDevProvider {
  id?: string;
  name?: string;
  models?: Record<string, ModelsDevModel>;
}

export interface ModelsDevCatalog {
  providers: Record<string, ModelsDevProvider>;
}

export interface GatewayPriceSyncPreviewEntry {
  key: string;
  platformId: string;
  platformName: string;
  presetKey: string | null;
  modelId: string;
  alias: string | null;
  providerKey: string;
  providerName: string;
  sourcePricing: ModelPricing;
  suggestedSalePricing: ModelPricing;
  currentSalePricing: ModelPricing | null;
  currentCostPricing: ModelPricing | null;
  hasExistingPrice: boolean;
}

export interface GatewayPriceSyncPreview {
  source: 'models.dev';
  fetchedAt: number;
  markupPercent: number;
  entries: GatewayPriceSyncPreviewEntry[];
  unmatched: Array<{ platformId: string; modelId: string; reason: string }>;
}

const PRESET_TO_PROVIDER: Record<string, string> = {
  deepseek: 'deepseek',
  'google-gemini': 'google',
  'aliyun-bailian': 'alibaba-cn',
  'volces-ark': 'volcengine',
  'byteplus-ark': 'byteplus',
  'minimax-cn': 'minimax-cn',
  'minimax-global': 'minimax',
  'zhipu-bigmodel': 'zhipuai',
  'z-ai': 'zai',
  'xiaomi-mimo': 'xiaomi',
  siliconflow: 'siliconflow',
  openrouter: 'openrouter',
  'moonshot-cn': 'moonshotai-cn',
  'moonshot-global': 'moonshotai',
  moark: 'moark',
  'hunyuan-cloud': 'tencent-tokenhub',
};

function finitePrice(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function roundPrice(value: number): number {
  return Math.round(value * 1e9) / 1e9;
}

function tierPricing(entry: Record<string, unknown>, base: ModelPricing): Partial<ModelPricingTier> {
  const input = finitePrice(entry.input);
  const output = finitePrice(entry.output);
  const cacheRead = finitePrice(entry.cache_read);
  const cacheWrite = finitePrice(entry.cache_write);
  return {
    ...(input !== undefined ? { input } : { input: base.input }),
    ...(output !== undefined ? { output } : { output: base.output }),
    ...(cacheRead !== undefined ? { cacheRead } : base.cacheRead !== undefined ? { cacheRead: base.cacheRead } : {}),
    ...(cacheWrite !== undefined ? { cacheWrite } : base.cacheWrite !== undefined ? { cacheWrite: base.cacheWrite } : {}),
  };
}

/**
 * models.dev 的 cost 是美元/百万 token。其 tiers 表达“超过该阈值后”的价格，
 * 转换为言智的“输入总量不超过 upToInputTokens 时命中”语义。
 */
export function pricingFromModelsDevCost(raw: unknown): ModelPricing | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const cost = raw as ModelsDevCost;
  const input = finitePrice(cost.input);
  const output = finitePrice(cost.output);
  if (input === undefined && output === undefined) return undefined;
  const base: ModelPricing = {
    unit: 'per_1m',
    currency: 'USD',
    input: input ?? 0,
    output: output ?? 0,
    ...(finitePrice(cost.cache_read) !== undefined ? { cacheRead: finitePrice(cost.cache_read) } : {}),
    ...(finitePrice(cost.cache_write) !== undefined ? { cacheWrite: finitePrice(cost.cache_write) } : {}),
    configured: true,
    source: 'remote',
  };

  const rawTiers = Array.isArray(cost.tiers)
    ? cost.tiers
      .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
      .map((item) => ({
        item,
        size: finitePrice((item.tier as any)?.size),
      }))
      .filter((entry) => entry.size !== undefined && entry.size > 0)
      .sort((a, b) => (a.size! - b.size!))
    : [];

  if (rawTiers.length) {
    const tiers: ModelPricingTier[] = [];
    tiers.push({
      name: `0-${rawTiers[0].size}`,
      upToInputTokens: Math.floor(rawTiers[0].size!),
      ...tierPricing({}, base),
    });
    for (let index = 0; index < rawTiers.length; index++) {
      const next = rawTiers[index + 1];
      tiers.push({
        name: next ? `${rawTiers[index].size}-${next.size}` : `>${rawTiers[index].size}`,
        ...(next ? { upToInputTokens: Math.floor(next.size!) } : {}),
        ...tierPricing(rawTiers[index].item, base),
      });
    }
    base.tiers = tiers;
  }
  return base;
}

export function parseModelsDevCatalog(payload: unknown): ModelsDevCatalog {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('models.dev 返回格式无效');
  }
  const providers: Record<string, ModelsDevProvider> = {};
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const provider = value as ModelsDevProvider;
    if (!provider.models || typeof provider.models !== 'object') continue;
    providers[key] = provider;
  }
  return { providers };
}

export function providerKeyForPlatform(row: {
  preset_key?: string | null;
  api_url?: string | null;
}): string | undefined {
  const preset = String(row.preset_key || '').trim();
  if (preset && PRESET_TO_PROVIDER[preset]) return PRESET_TO_PROVIDER[preset];
  const url = String(row.api_url || '').toLowerCase();
  if (url.includes('api.deepseek.com')) return 'deepseek';
  if (url.includes('generativelanguage.googleapis.com')) return 'google';
  if (url.includes('dashscope.aliyuncs.com')) return 'alibaba-cn';
  if (url.includes('volces.com')) return 'volcengine';
  if (url.includes('byteplus')) return 'byteplus';
  if (url.includes('minimax.cn')) return 'minimax-cn';
  if (url.includes('minimax.io')) return 'minimax';
  if (url.includes('bigmodel.cn')) return 'zhipuai';
  if (url.includes('z.ai')) return 'zai';
  if (url.includes('xiaomimimo.com')) return 'xiaomi';
  if (url.includes('siliconflow.cn')) return 'siliconflow-cn';
  if (url.includes('siliconflow.com')) return 'siliconflow';
  if (url.includes('openrouter.ai')) return 'openrouter';
  if (url.includes('moonshot.cn')) return 'moonshotai-cn';
  if (url.includes('moonshot.ai')) return 'moonshotai';
  if (url.includes('tokenhub')) return 'tencent-tokenhub';
  return undefined;
}

function findModel(
  provider: ModelsDevProvider | undefined,
  modelId: string,
): ModelsDevModel | undefined {
  if (!provider?.models) return undefined;
  const exact = provider.models[modelId];
  if (exact) return exact;
  const lower = modelId.toLowerCase();
  return Object.entries(provider.models).find(([id]) => id.toLowerCase() === lower)?.[1];
}

function scalePricing(pricing: ModelPricing, markupPercent: number): ModelPricing {
  const factor = 1 + Math.max(0, markupPercent) / 100;
  const scale = (value: number | undefined) => value === undefined ? undefined : roundPrice(value * factor);
  return {
    ...pricing,
    input: scale(pricing.input) ?? 0,
    output: scale(pricing.output) ?? 0,
    cacheRead: scale(pricing.cacheRead),
    cacheWrite: scale(pricing.cacheWrite),
    perRequest: scale(pricing.perRequest),
    perImage: scale(pricing.perImage),
    perVideoSecond: scale(pricing.perVideoSecond),
    tiers: pricing.tiers?.map((tier) => ({
      ...tier,
      input: scale(tier.input),
      output: scale(tier.output),
      cacheRead: scale(tier.cacheRead),
      cacheWrite: scale(tier.cacheWrite),
      perRequest: scale(tier.perRequest),
    })),
    source: 'manual',
  };
}

function loadPlatformModels(db: YzSqliteDb): Array<{
  platformId: string;
  platformName: string;
  presetKey: string | null;
  apiUrl: string | null;
  modelId: string;
  alias: string | null;
}> {
  const rows = db.prepare(`
    SELECT m.platform_id, m.model_id, m.alias,
           p.name AS platform_name, p.preset_key, p.api_url
      FROM model m
      JOIN platform p ON p.id = m.platform_id
     WHERE m.enabled = 1 AND p.llm_enabled = 1
       AND m.type IN ('llm', 'embedding', 'rerank', 'image', 'video', 'audio', 'tts')
     ORDER BY p.name, m.model_id
  `).all() as any[];
  return rows.map((row) => ({
    platformId: String(row.platform_id),
    platformName: String(row.platform_name || ''),
    presetKey: row.preset_key ? String(row.preset_key) : null,
    apiUrl: row.api_url ? String(row.api_url) : null,
    modelId: String(row.model_id || ''),
    alias: row.alias ? String(row.alias) : null,
  }));
}

export function buildModelsDevPriceSyncPreview(
  db: YzSqliteDb,
  catalog: ModelsDevCatalog,
  opts: {
    platformId?: string;
    providerKey?: string;
    markupPercent?: number;
    fetchedAt?: number;
  } = {},
): GatewayPriceSyncPreview {
  const markupPercent = Math.max(0, Math.min(10000, Number(opts.markupPercent) || 0));
  const rows = loadPlatformModels(db).filter((row) => !opts.platformId || row.platformId === opts.platformId);
  const existingRows = listGatewayModelPrices(db);
  const existing = new Map(existingRows.map((row) => [`${row.platformId}:${row.modelId}`, row]));
  const entries: GatewayPriceSyncPreviewEntry[] = [];
  const unmatched: GatewayPriceSyncPreview['unmatched'] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    const providerKey = opts.providerKey || providerKeyForPlatform({
      preset_key: row.presetKey,
      api_url: row.apiUrl,
    });
    if (!providerKey) {
      unmatched.push({ platformId: row.platformId, modelId: row.modelId, reason: '无法识别对应的价格源厂商' });
      continue;
    }
    const provider = catalog.providers[providerKey];
    if (!provider) {
      unmatched.push({ platformId: row.platformId, modelId: row.modelId, reason: `价格源缺少厂商 ${providerKey}` });
      continue;
    }
    const model = findModel(provider, row.modelId);
    if (!model) {
      unmatched.push({ platformId: row.platformId, modelId: row.modelId, reason: `厂商 ${providerKey} 未收录该模型` });
      continue;
    }
    const sourcePricing = pricingFromModelsDevCost(model.cost);
    if (!sourcePricing) {
      unmatched.push({ platformId: row.platformId, modelId: row.modelId, reason: '价格源未给出输入/输出价格' });
      continue;
    }
    const key = `${row.platformId}:${row.modelId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const current = existing.get(key);
    entries.push({
      key,
      platformId: row.platformId,
      platformName: row.platformName,
      presetKey: row.presetKey,
      modelId: row.modelId,
      alias: row.alias,
      providerKey,
      providerName: String(provider.name || providerKey),
      sourcePricing,
      suggestedSalePricing: scalePricing(sourcePricing, markupPercent),
      currentSalePricing: current?.salePricing || null,
      currentCostPricing: current?.costPricing || null,
      hasExistingPrice: !!current,
    });
  }
  return {
    source: 'models.dev',
    fetchedAt: opts.fetchedAt || Date.now(),
    markupPercent,
    entries,
    unmatched,
  };
}

export async function fetchModelsDevCatalog(
  fetcher: JsonFetcher = fetch as unknown as JsonFetcher,
): Promise<ModelsDevCatalog> {
  const res = await fetcher(MODELS_DEV_URL);
  if (!res.ok) throw new Error(`价格源请求失败：HTTP ${res.status}`);
  return parseModelsDevCatalog(await res.json());
}

export async function previewModelsDevPriceSync(
  db: YzSqliteDb,
  opts: {
    platformId?: string;
    providerKey?: string;
    markupPercent?: number;
  } = {},
  fetcher: JsonFetcher = fetch as unknown as JsonFetcher,
): Promise<GatewayPriceSyncPreview> {
  const catalog = await fetchModelsDevCatalog(fetcher);
  return buildModelsDevPriceSyncPreview(db, catalog, opts);
}

export async function applyModelsDevPriceSync(
  db: YzSqliteDb,
  input: {
    platformId?: string;
    providerKey?: string;
    markupPercent?: number;
    overwriteSale?: boolean;
    selectedKeys?: string[];
  },
  fetcher: JsonFetcher = fetch as unknown as JsonFetcher,
): Promise<{ applied: number; preview: GatewayPriceSyncPreview }> {
  const catalog = await fetchModelsDevCatalog(fetcher);
  const preview = buildModelsDevPriceSyncPreview(db, catalog, {
    platformId: input.platformId,
    providerKey: input.providerKey,
    markupPercent: input.markupPercent,
  });
  const selected = input.selectedKeys?.length ? new Set(input.selectedKeys) : null;
  let applied = 0;
  for (const entry of preview.entries) {
    if (selected && !selected.has(entry.key)) continue;
    const sale = !input.overwriteSale && entry.currentSalePricing
      ? entry.currentSalePricing
      : entry.suggestedSalePricing;
    upsertGatewayModelPrice(db, {
      platformId: entry.platformId,
      modelId: entry.modelId,
      salePricing: sale,
      costPricing: entry.sourcePricing,
    });
    applied++;
  }
  return { applied, preview };
}
