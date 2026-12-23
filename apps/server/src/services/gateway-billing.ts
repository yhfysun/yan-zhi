import {
  computeCost,
  computeMediaCost,
  estimateTokens,
  type ModelPricing,
  type TokenUsageDetail,
} from '@yan-zhi/shared';
import type { YzSqliteDb } from './sqlite-driver.js';
import type { GatewayClientKeyRecord } from './gateway-client-keys.js';
import {
  GatewayAccountError,
  getGatewayAccount,
  recordGatewayMeteredUsage,
  releaseGatewayReservation,
  releaseStaleGatewayReservations,
  reserveGatewayFunds,
  settleGatewayReservation,
  type GatewayAccountView,
} from './gateway-accounts.js';
import {
  resolveGatewayPricePair,
  type ResolvedGatewayPrice,
} from './gateway-pricing.js';
import { getCostBudgetConfig } from './usage-ledger.js';
import type { ResolvedGatewayModel } from './gateway-model-resolver.js';

export class GatewayBillingError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 402,
  ) {
    super(message);
    this.name = 'GatewayBillingError';
  }
}

export interface GatewayBillingSession {
  reservationId: string | null;
  reservedCny: number;
  account: GatewayAccountView | null;
  enforceBalance: boolean;
}

export type GatewayMediaMode = 'image' | 'video' | 'audio';

function requestedOutputTokens(body: unknown, contextWindow = 32768): number {
  const b = (body || {}) as Record<string, unknown>;
  const explicit = Number(b.max_tokens ?? b.max_completion_tokens ?? b.max_output_tokens);
  if (Number.isFinite(explicit) && explicit > 0) return Math.min(2_000_000, Math.floor(explicit));
  return Math.min(4096, Math.max(256, Math.floor(contextWindow / 8)));
}

function estimateReserveCny(
  pricing: ModelPricing | undefined,
  body: unknown,
  contextWindow: number,
  mediaMode?: GatewayMediaMode,
): { cny: number; priced: boolean } {
  if (!pricing?.configured) return { cny: 0, priced: false };
  if (mediaMode) {
    const b = (body || {}) as Record<string, unknown>;
    const count = mediaMode === 'image'
      ? Math.max(1, Math.min(128, Math.floor(Number(b.n) || 1)))
      : 1;
    const seconds = mediaMode === 'video'
      ? Math.max(1, Math.min(3600, Number(b.seconds ?? b.duration ?? 5) || 5))
      : 0;
    const result = computeMediaCost(pricing, { count, seconds }, { usdToCny: getCostBudgetConfig().usdToCny });
    return { cny: Math.max(0, result.cny), priced: !result.unpriced };
  }
  let inputText = '';
  try { inputText = JSON.stringify(body ?? {}); } catch { inputText = ''; }
  const inputTokens = estimateTokens(inputText);
  const detail: TokenUsageDetail = {
    inputTokens,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: requestedOutputTokens(body, contextWindow),
    estimated: true,
  };
  const result = computeCost(detail, pricing, { usdToCny: getCostBudgetConfig().usdToCny });
  return { cny: Math.max(0, result.cny), priced: !result.unpriced };
}

/**
 * 调用前冻结。未强制余额的个人账户不冻结，保持旧本地网关零配置体验；
 * 对管理员创建的 API 客户账户，必须先有可结算售价且可用余额足够。
 */
export function beginGatewayCallBilling(
  db: YzSqliteDb,
  key: GatewayClientKeyRecord,
  requestId: string,
  body: unknown,
  candidates: ResolvedGatewayModel[],
  now = Date.now(),
  mediaMode?: GatewayMediaMode,
): GatewayBillingSession {
  if (!key.accountId) {
    return { reservationId: null, reservedCny: 0, account: null, enforceBalance: false };
  }
  releaseStaleGatewayReservations(db, now);
  const account = getGatewayAccount(db, key.accountId);
  if (!account) return { reservationId: null, reservedCny: 0, account: null, enforceBalance: false };
  if (account.status !== 'active') {
    throw new GatewayBillingError('account_disabled', 'API 客户已停用', 403);
  }
  if (!account.enforceBalance) {
    return { reservationId: null, reservedCny: 0, account, enforceBalance: false };
  }

  let reserve = 0;
  let priced = false;
  for (const candidate of candidates) {
    const price = resolveGatewayPricePair(db, {
      platformId: candidate.platform.id,
      modelIds: [candidate.model.modelId, candidate.model.alias, candidate.model.id],
      userId: key.userId,
    });
    const estimate = estimateReserveCny(
      price.salePricing,
      body,
      Number(candidate.model.contextWindow) || 32768,
      mediaMode,
    );
    if (estimate.priced) {
      priced = true;
      reserve = Math.max(reserve, estimate.cny);
    }
  }
  if (!priced) {
    throw new GatewayBillingError(
      'model_price_not_configured',
      '该模型尚未配置客户售价，请管理员先在网关价格表中设置价格',
      402,
    );
  }

  try {
    const reservation = reserveGatewayFunds(db, {
      accountId: account.id,
      keyId: key.id,
      requestId,
      amountCny: reserve,
    }, now);
    return {
      reservationId: reservation.id,
      reservedCny: reservation.reservedCny,
      account,
      enforceBalance: true,
    };
  } catch (error) {
    if (error instanceof GatewayAccountError) {
      throw new GatewayBillingError(error.code, error.message, error.status);
    }
    throw new GatewayBillingError('reserve_failed', '冻结网关余额失败', 500);
  }
}

export function resolveCandidateGatewayPrice(
  db: YzSqliteDb,
  key: GatewayClientKeyRecord,
  candidate: ResolvedGatewayModel,
): ResolvedGatewayPrice {
  return resolveGatewayPricePair(db, {
    platformId: candidate.platform.id,
    modelIds: [candidate.model.modelId, candidate.model.alias, candidate.model.id],
    userId: key.userId,
  });
}

export function computeGatewayCharges(
  db: YzSqliteDb,
  key: GatewayClientKeyRecord,
  candidate: ResolvedGatewayModel,
  detail: TokenUsageDetail,
): {
  chargedCny: number;
  upstreamCostCny: number;
  saleUnpriced: boolean;
  costUnpriced: boolean;
  salePricing: ModelPricing | undefined;
  costPricing: ModelPricing | undefined;
} {
  const price = resolveCandidateGatewayPrice(db, key, candidate);
  const fx = { usdToCny: getCostBudgetConfig().usdToCny };
  const sale = computeCost(detail, price.salePricing, fx);
  const cost = computeCost(detail, price.costPricing, fx);
  return {
    chargedCny: Math.max(0, sale.cny),
    upstreamCostCny: Math.max(0, cost.cny),
    saleUnpriced: sale.unpriced,
    costUnpriced: cost.unpriced,
    salePricing: price.salePricing,
    costPricing: price.costPricing,
  };
}

export function computeGatewayMediaCharges(
  db: YzSqliteDb,
  key: GatewayClientKeyRecord,
  candidate: ResolvedGatewayModel,
  units: { count?: number; seconds?: number },
): {
  chargedCny: number;
  upstreamCostCny: number;
  saleUnpriced: boolean;
  costUnpriced: boolean;
  salePricing: ModelPricing | undefined;
  costPricing: ModelPricing | undefined;
} {
  const price = resolveCandidateGatewayPrice(db, key, candidate);
  const fx = { usdToCny: getCostBudgetConfig().usdToCny };
  const sale = computeMediaCost(price.salePricing, units, fx);
  const cost = computeMediaCost(price.costPricing, units, fx);
  return {
    chargedCny: Math.max(0, sale.cny),
    upstreamCostCny: Math.max(0, cost.cny),
    saleUnpriced: sale.unpriced,
    costUnpriced: cost.unpriced,
    salePricing: price.salePricing,
    costPricing: price.costPricing,
  };
}

export function finishGatewayCallBilling(
  db: YzSqliteDb,
  session: GatewayBillingSession | null,
  actualCny: number,
  requestId: string,
  note?: string,
  now = Date.now(),
): void {
  if (session?.reservationId) {
    settleGatewayReservation(db, {
      reservationId: session.reservationId,
      actualCny,
      refId: requestId,
      note,
    }, now);
  } else if (session?.account && !session.enforceBalance) {
    recordGatewayMeteredUsage(db, session.account.id, actualCny, now);
  }
}

export function cancelGatewayCallBilling(
  db: YzSqliteDb,
  session: GatewayBillingSession | null,
  now = Date.now(),
): void {
  if (!session?.reservationId) return;
  releaseGatewayReservation(db, session.reservationId, now);
}
