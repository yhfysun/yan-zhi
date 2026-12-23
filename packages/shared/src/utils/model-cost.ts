/**
 * 模型计价 —— **唯一实现处**（2026-10-17）。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * ★★★ 单位：为什么从「元/千 token」改成「元/百万 token」
 *
 * 现状字段是**元/千**，但**所有厂商的公开价目表都是元/百万**（DeepSeek / 智谱 / 阿里 / 火山一律如此）。
 * 差 1000 倍 ⇒ 用户照着官网抄数字填进来，算出来的钱**差三个数量级**，而且不报错 ——
 * 只会表现为"这软件算的费用跟我对不上"。
 *
 * ⇒ 新写入一律 `unit:'per_1m'`。旧数据靠 `normalizePricing()` **读时兜底**（×1000）。
 *
 * ---
 * ## ★★ `configured` 三态：免费 ≠ 没配价
 *
 * | 形态                                | 含义        | 处置                             |
 * | --------------------------------- | --------- | ------------------------------ |
 * | `configured:true, input:0`         | **免费模型**  | 正常计 0 元                        |
 * | `configured:false`                 | **没配价（未知）** | `unpriced:true`，元算 0 并**计数**，UI 提示 |
 * | 没有 pricing 字段                      | 同上，未知     | 同上                             |
 *
 * 为什么必须区分：把"未知"当 0 元，金额看起来会**很便宜**，而用户是拿这个数字做决策的
 * （"这个任务才花了 3 分钱，继续跑"）。实际上可能已经花了几块钱。
 * ⇒ 未知一律返回 `unpriced:true`，并在账本里累加 `unpriced_calls`，UI 恒定提示"另有 N 次未计价"。
 *
 * ---
 * ## 保守原则
 *
 * `cacheRead` / `cacheWrite` 缺省时**按 `input` 全价**计，不是按 0。
 * 宁可高估不要低估 —— 低估会让人敢于继续烧钱，高估最多是提醒早一点。
 */

import type { TokenUsageDetail } from './token-usage.js';

/** 单位（新写入一律 per_1m） */
export type PricingUnit = 'per_1m' | 'per_1k';
export type PricingCurrency = 'CNY' | 'USD';

/** 输入长度阶梯价；按本次总输入 token（含缓存读写）匹配，命中第一条 `upToInputTokens` 足够大的档位。 */
export interface ModelPricingTier {
  name?: string;
  /** 包含边界，单位 token；省略表示兜底档 */
  upToInputTokens?: number;
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  /** 每请求附加价，不是 token 单价，不随 1K/1M 单位缩放 */
  perRequest?: number;
}

export interface ModelPricing {
  unit: PricingUnit;
  currency: PricingCurrency;
  /** 未命中缓存的输入单价 */
  input: number;
  /** 输出单价 */
  output: number;
  /** 缓存命中读取单价；**缺省按 input**（保守上界） */
  cacheRead?: number;
  /** 缓存写入单价；**缺省按 input** */
  cacheWrite?: number;
  /** 每次成功请求的附加固定价；可为纯按次模型（token 价为 0） */
  perRequest?: number;
  /** 长上下文等长度阶梯；未命中时使用基础字段 */
  tiers?: ModelPricingTier[];
  /** 生图按张 */
  perImage?: number;
  /** 生视频按秒 */
  perVideoSecond?: number;
  /** ★ false = 「没配价」（不是「免费」） */
  configured: boolean;
  source?: 'builtin' | 'manual' | 'remote';
  updatedAt?: number;
}

/** 默认汇率（可配置；**历史按调用时汇率固化**，改汇率不重算历史） */
export const DEFAULT_USD_TO_CNY = 7.1;

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function optionalNum(v: unknown, k: number): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  return num(v) * k;
}

function normalizeTiers(raw: unknown, k: number): ModelPricingTier[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ModelPricingTier[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const t = item as Record<string, unknown>;
    const tier: ModelPricingTier = {};
    if (typeof t.name === 'string' && t.name.trim()) tier.name = t.name.trim().slice(0, 80);
    const limit = Number(t.upToInputTokens ?? t.up_to_input_tokens);
    if (Number.isFinite(limit) && limit > 0) tier.upToInputTokens = Math.floor(limit);
    if (t.input !== undefined) tier.input = num(t.input) * k;
    if (t.output !== undefined) tier.output = num(t.output) * k;
    if (t.cacheRead !== undefined || t.cache_read !== undefined) {
      tier.cacheRead = num(t.cacheRead ?? t.cache_read) * k;
    }
    if (t.cacheWrite !== undefined || t.cache_write !== undefined) {
      tier.cacheWrite = num(t.cacheWrite ?? t.cache_write) * k;
    }
    if (t.perRequest !== undefined || t.per_request !== undefined) {
      tier.perRequest = num(t.perRequest ?? t.per_request);
    }
    if (
      tier.input !== undefined
      || tier.output !== undefined
      || tier.cacheRead !== undefined
      || tier.cacheWrite !== undefined
      || tier.perRequest !== undefined
    ) out.push(tier);
    if (out.length >= 20) break;
  }
  if (!out.length) return undefined;
  return out.sort((a, b) => (a.upToInputTokens ?? Number.MAX_SAFE_INTEGER) - (b.upToInputTokens ?? Number.MAX_SAFE_INTEGER));
}

/**
 * 把任意形态的 pricing（旧「元/千」/ 新「元/百万」/ null）归一化。
 *
 * ★ **读时兜底**存在的理由：单位迁移是**落库**做的，但万一旧版本的程序又被跑起来、
 *   或某个端漏跑了迁移，读到的一定还是旧格式。没有这层兜底就会静默差 1000 倍。
 *
 * ★ 旧数据的 `configured` 判定：旧 UI 的价格框默认就是 `0 / 0`，所以
 *   「全是 0」无法区分"免费"与"没填" ⇒ **一律按未配价**（宁可被标未知，也不冒充免费）。
 *   有任一非零值 ⇒ 认为用户明确填过 ⇒ `configured:true`。
 */
export function normalizePricing(raw: unknown): ModelPricing | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const p = raw as Record<string, any>;

  const isPer1m = p.unit === 'per_1m';
  // 旧格式（无 unit，或显式 per_1k）→ 元/千 ⇒ × 1000 换成元/百万
  const k = isPer1m ? 1 : 1000;

  const input = num(p.input) * k;
  const output = num(p.output) * k;
  const cacheRead = optionalNum(p.cacheRead ?? p.cache_read, k);
  const cacheWrite = optionalNum(p.cacheWrite ?? p.cache_write, k);
  const perRequest = optionalNum(p.perRequest ?? p.per_request, 1);
  const perImage = optionalNum(p.perImage ?? p.per_image, 1);
  const perVideoSecond = optionalNum(p.perVideoSecond ?? p.per_video_second, 1);
  const tiers = normalizeTiers(p.tiers, k);

  const hasExplicitConfigured = typeof p.configured === 'boolean';
  const configured = hasExplicitConfigured
    ? p.configured
    : (input > 0 || output > 0 || (perRequest || 0) > 0 || (perImage || 0) > 0
      || (perVideoSecond || 0) > 0 || !!tiers); // 旧数据：非 0 才算配过

  return {
    unit: 'per_1m',
    currency: p.currency === 'USD' ? 'USD' : 'CNY',
    input,
    output,
    cacheRead,
    cacheWrite,
    perRequest,
    perImage,
    perVideoSecond,
    tiers,
    configured,
    source: p.source === 'builtin' || p.source === 'remote' || p.source === 'manual' ? p.source : undefined,
    updatedAt: num(p.updatedAt) || num(p.updated_at) || undefined,
  };
}

export interface CostResult {
  /** 人民币金额；`unpriced` 时为 0（**不是"免费"，是"未知"**） */
  cny: number;
  /** true = 这次调用没价可算，金额不可信 */
  unpriced: boolean;
}

function selectTier(pricing: ModelPricing, detail: TokenUsageDetail): ModelPricingTier | undefined {
  const tiers = pricing.tiers;
  if (!tiers?.length) return undefined;
  const totalInput = num(detail.inputTokens) + num(detail.cacheReadTokens) + num(detail.cacheWriteTokens);
  return tiers.find((tier) => tier.upToInputTokens === undefined || totalInput <= tier.upToInputTokens)
    || tiers[tiers.length - 1];
}

/** 图片/视频等固定单位计费：每次附加 + 每张 + 每秒。 */
export function computeMediaCost(
  pricing: ModelPricing | undefined,
  units: { count?: number; seconds?: number },
  fx?: { usdToCny?: number },
): CostResult {
  if (!pricing || !pricing.configured) return { cny: 0, unpriced: true };
  const usdToCny = Number(fx?.usdToCny) > 0 ? Number(fx?.usdToCny) : DEFAULT_USD_TO_CNY;
  const rate = pricing.currency === 'USD' ? usdToCny : 1;
  const count = Math.max(0, Number(units.count) || 0);
  const seconds = Math.max(0, Number(units.seconds) || 0);
  const cost = num(pricing.perRequest)
    + count * num(pricing.perImage)
    + seconds * num(pricing.perVideoSecond);
  return { cny: cost * rate, unpriced: false };
}

/**
 * 计算一次调用的花费（**纯函数，等式可断言**）。
 *
 * ```
 * cny = (input × p.input + cacheRead × p.cacheRead + cacheWrite × p.cacheWrite + output × p.output) / 1e6
 * ```
 *
 * 缺省价：cacheRead / cacheWrite 取 `input`（保守上界）。
 * 美元平台：结果 × 汇率。
 */
export function computeCost(
  detail: TokenUsageDetail,
  pricing: ModelPricing | undefined,
  fx?: { usdToCny?: number },
): CostResult {
  if (!pricing || !pricing.configured) return { cny: 0, unpriced: true };
  if (!detail) return { cny: 0, unpriced: true };

  const tier = selectTier(pricing, detail);
  const inputPrice = num(tier?.input ?? pricing.input);
  const outputPrice = num(tier?.output ?? pricing.output);
  // ★ 缺省按 input 全价，不当作免费
  const configuredRead = tier?.cacheRead !== undefined ? tier.cacheRead : pricing.cacheRead;
  const configuredWrite = tier?.cacheWrite !== undefined ? tier.cacheWrite : pricing.cacheWrite;
  const readPrice = configuredRead === undefined ? inputPrice : num(configuredRead);
  const writePrice = configuredWrite === undefined ? inputPrice : num(configuredWrite);
  const perRequest = num(tier?.perRequest ?? pricing.perRequest);

  const usdToCny = Number(fx?.usdToCny) > 0 ? Number(fx?.usdToCny) : DEFAULT_USD_TO_CNY;
  const rate = pricing.currency === 'USD' ? usdToCny : 1;

  const tokenCost = (
    num(detail.inputTokens) * inputPrice
    + num(detail.cacheReadTokens) * readPrice
    + num(detail.cacheWriteTokens) * writePrice
    + num(detail.outputTokens) * outputPrice
  ) / 1e6;
  const cny = (tokenCost + perRequest) * rate;

  return { cny, unpriced: false };
}

/**
 * 金额显示格式：`<1` 元显示 4 位小数，`≥1` 元显示 2 位。
 *
 * ★ 为什么小额要多给两位：国产模型一次普通调用常在**厘**级（¥0.0032），
 *   统一 2 位会全部显示成 `¥0.00` ⇒ 用户以为没花钱（这条与"未配价显示 ¥0"是同一类误导）。
 */
export function formatCny(cny: number): string {
  const n = Number(cny);
  if (!Number.isFinite(n)) return '¥0.00';
  const abs = Math.abs(n);
  return `¥${abs < 1 ? n.toFixed(4) : n.toFixed(2)}`;
}
