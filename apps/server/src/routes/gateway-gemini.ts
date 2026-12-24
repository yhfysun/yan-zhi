import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { LlmClient, chunkToGeminiResponse, fromGeminiRequest } from '@yan-zhi/core';
import { estimateTokens, isMissingUsage, type TokenUsageDetail } from '@yan-zhi/shared';
import { db } from '../db.js';
import {
  checkGatewayKeyLimits,
  consumeGatewayRate,
  gatewayUsageToday,
  gatewayUsageTotal,
  isGatewayIpAllowed,
  recordGatewayUsage,
  resolveGatewayClientKey,
  type GatewayClientKeyRecord,
} from '../services/gateway-client-keys.js';
import {
  listGatewayModels,
  resolveGatewayCandidates,
  type ResolvedGatewayModel,
} from '../services/gateway-model-resolver.js';
import { runGatewayCandidate, streamGatewayCandidates } from '../services/gateway-model-router.js';
import {
  GatewayBillingError,
  beginGatewayCallBilling,
  cancelGatewayCallBilling,
  computeGatewayCharges,
  finishGatewayCallBilling,
  type GatewayBillingSession,
} from '../services/gateway-billing.js';
import { estimateUsageDetail, recordStandaloneUsage } from '../services/usage-ledger.js';

const router = Router();

function isLoopback(address: string | undefined): boolean {
  const value = String(address || '').toLowerCase();
  return value === '127.0.0.1' || value === '::1' || value === '::ffff:127.0.0.1';
}

router.use((req: Request, res: Response, next: () => void) => {
  if (process.env.YZ_GATEWAY_ALLOW_REMOTE === '1') { next(); return; }
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0]?.trim();
  if (isLoopback(req.socket.remoteAddress) && (!forwarded || isLoopback(forwarded))) {
    next();
    return;
  }
  geminiError(res, 403, 'gateway_local_only', '本地模型网关默认只允许本机访问');
});

function geminiError(res: Response, status: number, code: string, message: string): void {
  res.status(status).json({
    error: {
      code: status,
      message,
      status: code.toUpperCase(),
    },
  });
}

function gatewayAuth(req: Request, res: Response, next: () => void): void {
  const queryKey = typeof req.query.key === 'string' ? req.query.key : '';
  const googKey = String(req.headers['x-goog-api-key'] || '');
  const authorization = req.headers.authorization || (googKey ? `Bearer ${googKey}` : queryKey ? `Bearer ${queryKey}` : '');
  const key = resolveGatewayClientKey(db, authorization);
  if (!key) {
    geminiError(res, 401, 'invalid_api_key', '网关密钥无效、已停用或已过期');
    return;
  }
  if (!isGatewayIpAllowed(key.allowedIps, req.socket.remoteAddress)) {
    geminiError(res, 403, 'ip_not_allowed', '当前来源 IP 不在该网关密钥的白名单内');
    return;
  }
  res.locals.gatewayKey = key;
  next();
}

function enforceGatewayLimits(_req: Request, res: Response, next: () => void): void {
  const key = res.locals.gatewayKey as GatewayClientKeyRecord;
  const rate = consumeGatewayRate(db, key.id, key.rpmLimit);
  if (!rate.ok) {
    res.setHeader('Retry-After', '60');
    geminiError(res, 429, rate.code, rate.message);
    return;
  }
  const limits = checkGatewayKeyLimits({
    totalTokenLimit: key.totalTokenLimit,
    totalCostLimitCny: key.totalCostLimitCny,
    dailyTokenLimit: key.dailyTokenLimit,
    dailyCostLimitCny: key.dailyCostLimitCny,
    rpmLimit: key.rpmLimit,
  }, gatewayUsageToday(db, key.id), gatewayUsageTotal(db, key.id));
  if (!limits.ok) {
    geminiError(res, limits.code.includes('cost') ? 402 : 429, limits.code, limits.message);
    return;
  }
  next();
}

function gatewayFailure(res: Response, error: unknown): void {
  if (res.headersSent) {
    try { res.end(); } catch { /* disconnected */ }
    return;
  }
  if (error instanceof GatewayBillingError) {
    geminiError(res, error.status, error.code, error.message);
    return;
  }
  const rawStatus = Number((error as any)?.status);
  const status = [400, 401, 402, 403, 409, 422, 429].includes(rawStatus) ? rawStatus : 502;
  geminiError(res, status, String((error as any)?.code || 'upstream_error'), String((error as any)?.message || '模型调用失败').slice(0, 1000));
}

function markSelectedRoute(res: Response, candidate: ResolvedGatewayModel, failovers: number): void {
  res.setHeader('X-Yanzhi-Model', encodeURIComponent(candidate.model.modelId));
  res.setHeader('X-Yanzhi-Platform', encodeURIComponent(candidate.platform.id));
  res.setHeader('X-Yanzhi-Failovers', String(failovers));
}

function recordGeminiCall(input: {
  key: GatewayClientKeyRecord;
  candidate: ResolvedGatewayModel;
  billing: GatewayBillingSession | null;
  requestId: string;
  requestedModel: string;
  status: 'ok' | 'error' | 'aborted';
  detail?: TokenUsageDetail;
  requestBody: unknown;
  outputText: string;
  startedAt: number;
  errorCode?: string;
}): { detail: TokenUsageDetail; costCny: number; estimated: boolean } {
  const detail = input.detail && !isMissingUsage(input.detail)
    ? input.detail
    : estimateUsageDetail({ inputText: JSON.stringify(input.requestBody), outputText: input.outputText });
  const billable = input.status === 'ok' || (input.status === 'aborted' && !isMissingUsage(detail));
  let costCny = 0;
  let upstreamCostCny = 0;
  let salePricing: unknown;
  let costPricing: unknown;
  let unpriced = true;
  if (billable) {
    const upstream = recordStandaloneUsage({
      conversationId: '',
      userId: input.key.userId,
      platformId: input.candidate.platform.id,
      modelId: input.candidate.model.modelId,
      source: 'gateway',
      detail,
      inputText: JSON.stringify(input.requestBody),
      outputText: input.outputText,
    });
    const charges = computeGatewayCharges(db, input.key, input.candidate, detail);
    costCny = charges.chargedCny;
    upstreamCostCny = charges.upstreamCostCny || upstream.costCny;
    salePricing = charges.salePricing;
    costPricing = charges.costPricing;
    unpriced = charges.saleUnpriced;
  }
  recordGatewayUsage(db, {
    keyId: input.key.id,
    userId: input.key.userId,
    accountId: input.key.accountId,
    reservationId: input.billing?.reservationId || null,
    requestId: input.requestId,
    protocol: 'gemini-generate-content',
    requestedModel: input.requestedModel,
    platformId: input.candidate.platform.id,
    modelId: input.candidate.model.modelId,
    status: input.status,
    inputTokens: detail.inputTokens,
    cacheReadTokens: detail.cacheReadTokens,
    cacheWriteTokens: detail.cacheWriteTokens,
    outputTokens: detail.outputTokens,
    costCny,
    upstreamCostCny,
    salePriceSnapshot: salePricing,
    costPriceSnapshot: costPricing,
    estimated: detail.estimated || unpriced,
    latencyMs: Date.now() - input.startedAt,
    errorCode: input.errorCode,
  });
  if (billable) {
    finishGatewayCallBilling(db, input.billing, costCny, input.requestId, `gemini:${input.candidate.model.modelId}`);
  } else {
    cancelGatewayCallBilling(db, input.billing);
  }
  return { detail, costCny, estimated: detail.estimated || unpriced };
}

function responseWithUsage(
  chunk: Parameters<typeof chunkToGeminiResponse>[0],
  detail: TokenUsageDetail,
  model: string,
): Record<string, unknown> {
  const response = chunkToGeminiResponse(chunk, model) as Record<string, any>;
  response.usageMetadata = {
    promptTokenCount: detail.inputTokens + detail.cacheReadTokens + detail.cacheWriteTokens,
    candidatesTokenCount: detail.outputTokens,
    totalTokenCount: detail.inputTokens + detail.cacheReadTokens + detail.cacheWriteTokens + detail.outputTokens,
    ...(detail.cacheReadTokens ? { cachedContentTokenCount: detail.cacheReadTokens } : {}),
  };
  return response;
}

router.get('/v1beta/models', gatewayAuth, (req: Request, res: Response) => {
  const key = res.locals.gatewayKey as GatewayClientKeyRecord;
  res.json({
    models: listGatewayModels(db, key.userId, key.allowedModels).map((model) => ({
      name: `models/${model.id}`,
      displayName: model.id,
      supportedGenerationMethods: ['generateContent', 'streamGenerateContent', 'countTokens'],
    })),
  });
});

router.post('/v1beta/models/:modelAction', gatewayAuth, enforceGatewayLimits, async (req: Request, res: Response) => {
  const key = res.locals.gatewayKey as GatewayClientKeyRecord;
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();
  res.setHeader('X-Yanzhi-Request-Id', requestId);
  let billing: GatewayBillingSession | null = null;
  let selectedCandidate: ResolvedGatewayModel | undefined;
  let outputText = '';
  let lastDetail: TokenUsageDetail | undefined;
  let finishReason = 'stop';
  try {
    const rawModelAction = decodeURIComponent(String(req.params.modelAction || ''));
    const split = rawModelAction.lastIndexOf(':');
    if (split <= 0) {
      geminiError(res, 404, 'invalid_gemini_path', 'Gemini 模型路径必须包含 :generateContent 或 :streamGenerateContent');
      return;
    }
    const requestedModel = rawModelAction.slice(0, split).replace(/^models\//, '');
    const action = rawModelAction.slice(split + 1);
    const inbound = fromGeminiRequest(req.body);
    if (action === 'countTokens') {
      res.json({ totalTokens: estimateTokens(JSON.stringify(inbound.messages)) });
      return;
    }
    if (action !== 'generateContent' && action !== 'streamGenerateContent') {
      geminiError(res, 404, 'unsupported_gemini_action', `不支持 Gemini 操作: ${action}`);
      return;
    }
    const resolved = resolveGatewayCandidates(db, key.userId, requestedModel, key.allowedModels);
    if ('error' in resolved) {
      geminiError(res, resolved.code === 'model_not_allowed' ? 403 : 404, resolved.code, resolved.error);
      return;
    }
    billing = beginGatewayCallBilling(db, key, requestId, req.body, resolved.candidates, startedAt);
    if (action === 'generateContent') {
      const attempted = await runGatewayCandidate({
        db,
        userId: key.userId,
        candidates: resolved.candidates,
        run: (candidate) => new LlmClient(candidate.platform, candidate.model).chat(inbound.messages, inbound.options),
      });
      const chunk = attempted.value;
      selectedCandidate = attempted.candidate;
      markSelectedRoute(res, selectedCandidate, attempted.failovers);
      outputText = `${chunk.delta?.content || ''}${chunk.delta?.reasoningContent || ''}`;
      const recorded = recordGeminiCall({
        key,
        candidate: selectedCandidate,
        billing,
        requestId,
        requestedModel,
        status: 'ok',
        detail: chunk.usage?.detail,
        requestBody: req.body,
        outputText,
        startedAt,
      });
      res.json(responseWithUsage(chunk, recorded.detail, requestedModel));
      return;
    }

    const abort = new AbortController();
    res.on('close', () => { if (!res.writableEnded) abort.abort(); });
    try {
      const stream = streamGatewayCandidates({
        db,
        userId: key.userId,
        candidates: resolved.candidates,
        signal: abort.signal,
        run: (candidate, signal) => new LlmClient(candidate.platform, candidate.model).chatStream(
          inbound.messages,
          { ...inbound.options, signal },
        ),
        onSelected: (candidate, failovers) => {
          selectedCandidate = candidate;
          markSelectedRoute(res, candidate, failovers);
          res.status(200);
          res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache, no-transform');
          res.setHeader('Connection', 'keep-alive');
          res.flushHeaders();
        },
      });
      for await (const chunk of stream) {
        if (chunk.usage?.detail) lastDetail = chunk.usage.detail;
        if (chunk.delta?.content) outputText += chunk.delta.content;
        if (chunk.delta?.reasoningContent) outputText += chunk.delta.reasoningContent;
        if (chunk.finishReason) finishReason = chunk.finishReason;
        if (chunk.delta?.content || chunk.delta?.reasoningContent || chunk.delta?.toolCalls?.length) {
          res.write(`data: ${JSON.stringify(chunkToGeminiResponse(chunk, requestedModel))}\n\n`);
        }
      }
    } catch (error) {
      if (abort.signal.aborted) {
        if (selectedCandidate) {
          recordGeminiCall({
            key,
            candidate: selectedCandidate,
            billing,
            requestId,
            requestedModel,
            status: 'aborted',
            detail: lastDetail,
            requestBody: req.body,
            outputText,
            startedAt,
            errorCode: 'client_disconnected',
          });
        } else {
          cancelGatewayCallBilling(db, billing);
        }
        return;
      }
      if (selectedCandidate) {
        recordGeminiCall({
          key,
          candidate: selectedCandidate,
          billing,
          requestId,
          requestedModel,
          status: 'error',
          detail: lastDetail,
          requestBody: req.body,
          outputText,
          startedAt,
          errorCode: String((error as any)?.code || 'upstream_error'),
        });
        res.write(`data: ${JSON.stringify({
          error: { code: 502, message: 'Gemini 流式调用中断', status: 'INTERNAL' },
        })}\n\n`);
        res.end();
      } else {
        cancelGatewayCallBilling(db, billing);
        gatewayFailure(res, error);
      }
      return;
    }
    if (!selectedCandidate) {
      cancelGatewayCallBilling(db, billing);
      gatewayFailure(res, new Error('模型未返回可用结果'));
      return;
    }
    const recorded = recordGeminiCall({
      key,
      candidate: selectedCandidate,
      billing,
      requestId,
      requestedModel,
      status: 'ok',
      detail: lastDetail,
      requestBody: req.body,
      outputText,
      startedAt,
    });
    const finalChunk = {
      delta: {},
      finishReason,
      usage: {
        promptTokens: recorded.detail.inputTokens + recorded.detail.cacheReadTokens,
        completionTokens: recorded.detail.outputTokens,
        detail: recorded.detail,
      },
    };
    res.write(`data: ${JSON.stringify(responseWithUsage(finalChunk, recorded.detail, requestedModel))}\n\n`);
    res.end();
  } catch (error) {
    cancelGatewayCallBilling(db, billing);
    gatewayFailure(res, error);
  }
});

export default router;
