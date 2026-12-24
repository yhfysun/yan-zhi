import crypto from 'node:crypto';
import express, { Router, type Request, type Response } from 'express';
import { LlmClient } from '@yan-zhi/core';
import type { TokenUsageDetail } from '@yan-zhi/shared';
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
import { resolveGatewayCandidates, type ResolvedGatewayModel } from '../services/gateway-model-resolver.js';
import { runGatewayCandidate } from '../services/gateway-model-router.js';
import { openAiError } from '../services/gateway-openai-chat.js';
import {
  GatewayBillingError,
  beginGatewayCallBilling,
  cancelGatewayCallBilling,
  computeGatewayCharges,
  computeGatewayMediaCharges,
  finishGatewayCallBilling,
  type GatewayBillingSession,
  type GatewayMediaMode,
} from '../services/gateway-billing.js';
import { estimateUsageDetail, recordStandaloneUsage, recordUsage } from '../services/usage-ledger.js';
import { generateDashscopeImageUrl } from '../services/dashscope-image.js';
import { isDashscopePlatform } from '../mcp/api-tool-executor.js';
import { pickToken } from '../services/token-pool.js';

const router = Router();

function isLoopback(address: string | undefined): boolean {
  const value = String(address || '').toLowerCase();
  return value === '127.0.0.1'
    || value === '::1'
    || value === '::ffff:127.0.0.1';
}

router.use((req: Request, res: Response, next: () => void) => {
  if (process.env.YZ_GATEWAY_ALLOW_REMOTE === '1') { next(); return; }
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0]?.trim();
  if (isLoopback(req.socket.remoteAddress) && (!forwarded || isLoopback(forwarded))) {
    next();
    return;
  }
  res.status(403).json(openAiError(403, 'gateway_local_only', '本地模型网关默认只允许本机访问'));
});

function gatewayAuth(req: Request, res: Response, next: () => void): void {
  const key = resolveGatewayClientKey(db, req.headers.authorization);
  if (!key) {
    res.setHeader('WWW-Authenticate', 'Bearer');
    res.status(401).json(openAiError(401, 'invalid_api_key', '网关密钥无效、已停用或已过期'));
    return;
  }
  if (!isGatewayIpAllowed(key.allowedIps, req.socket.remoteAddress)) {
    res.status(403).json(openAiError(403, 'ip_not_allowed', '当前来源 IP 不在该网关密钥的白名单内'));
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
    res.status(429).json(openAiError(429, rate.code, rate.message));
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
    const status = limits.code.includes('cost') ? 402 : 429;
    res.status(status).json(openAiError(status, limits.code, limits.message));
    return;
  }
  next();
}

function gatewayError(res: Response, error: unknown): void {
  if (res.headersSent) {
    try { res.end(); } catch { /* client disconnected */ }
    return;
  }
  if (error instanceof GatewayBillingError) {
    res.status(error.status).json(openAiError(error.status, error.code, error.message));
    return;
  }
  const status = Number((error as any)?.status);
  const safeStatus = status === 400 || status === 401 || status === 402 || status === 403 || status === 409
    || status === 422 || status === 429 ? status : 502;
  res.status(safeStatus).json(openAiError(
    safeStatus,
    String((error as any)?.code || (safeStatus === 502 ? 'upstream_error' : 'gateway_error')),
    String((error as any)?.message || '模型调用失败').slice(0, 1000),
  ));
}

function upstreamError(status: number, text: string, fallback: string): Error & { status: number } {
  const error = new Error(text.trim().slice(0, 1000) || `${fallback}（HTTP ${status}）`) as Error & { status: number };
  error.status = status || 502;
  return error;
}

function markSelectedRoute(res: Response, candidate: ResolvedGatewayModel, failovers: number): void {
  res.setHeader('X-Yanzhi-Model', encodeURIComponent(candidate.model.modelId));
  res.setHeader('X-Yanzhi-Platform', encodeURIComponent(candidate.platform.id));
  res.setHeader('X-Yanzhi-Failovers', String(failovers));
}

function recordMedia(input: {
  key: GatewayClientKeyRecord;
  candidate: ResolvedGatewayModel;
  billing: GatewayBillingSession | null;
  requestId: string;
  protocol:
    | 'openai-images'
    | 'openai-videos'
    | 'openai-audio-speech'
    | 'openai-audio-transcriptions'
    | 'openai-audio-translations';
  requestedModel: string;
  status: 'ok' | 'error' | 'aborted';
  kind: 'image' | 'video' | 'audio';
  units: number;
  startedAt: number;
  errorCode?: string;
}): void {
  let chargedCny = 0;
  let upstreamCostCny = 0;
  let salePricing: unknown;
  let costPricing: unknown;
  let unpriced = true;
  if (input.status === 'ok') {
    const charges = computeGatewayMediaCharges(db, input.key, input.candidate, {
      count: input.kind === 'image' ? input.units : 0,
      seconds: input.kind === 'video' ? input.units : 0,
    });
    chargedCny = charges.chargedCny;
    upstreamCostCny = charges.upstreamCostCny;
    salePricing = charges.salePricing;
    costPricing = charges.costPricing;
    unpriced = charges.saleUnpriced;
    recordUsage({
      conversationId: '',
      userId: input.key.userId,
      platformId: input.candidate.platform.id,
      modelId: input.candidate.model.modelId,
      source: 'gateway',
      kind: input.kind,
      units: input.units,
      pricing: charges.costPricing,
    });
  }
  recordGatewayUsage(db, {
    keyId: input.key.id,
    userId: input.key.userId,
    accountId: input.key.accountId,
    reservationId: input.billing?.reservationId || null,
    requestId: input.requestId,
    protocol: input.protocol,
    requestedModel: input.requestedModel,
    platformId: input.candidate.platform.id,
    modelId: input.candidate.model.modelId,
    status: input.status,
    costCny: chargedCny,
    upstreamCostCny,
    salePriceSnapshot: salePricing,
    costPriceSnapshot: costPricing,
    estimated: unpriced,
    latencyMs: Date.now() - input.startedAt,
    errorCode: input.errorCode,
  });
  if (input.status === 'ok') {
    finishGatewayCallBilling(db, input.billing, chargedCny, input.requestId, `${input.protocol}:${input.candidate.model.modelId}`);
  } else {
    cancelGatewayCallBilling(db, input.billing);
  }
}

function recordRerank(input: {
  key: GatewayClientKeyRecord;
  candidate: ResolvedGatewayModel;
  billing: GatewayBillingSession | null;
  requestId: string;
  requestedModel: string;
  detail: TokenUsageDetail;
  requestBody: unknown;
  startedAt: number;
}): void {
  const upstream = recordStandaloneUsage({
    conversationId: '',
    userId: input.key.userId,
    platformId: input.candidate.platform.id,
    modelId: input.candidate.model.modelId,
    source: 'gateway',
    detail: input.detail,
    inputText: JSON.stringify(input.requestBody),
    outputText: '',
  });
  const charges = computeGatewayCharges(db, input.key, input.candidate, input.detail);
  recordGatewayUsage(db, {
    keyId: input.key.id,
    userId: input.key.userId,
    accountId: input.key.accountId,
    reservationId: input.billing?.reservationId || null,
    requestId: input.requestId,
    protocol: 'openai-rerank',
    requestedModel: input.requestedModel,
    platformId: input.candidate.platform.id,
    modelId: input.candidate.model.modelId,
    status: 'ok',
    inputTokens: input.detail.inputTokens,
    cacheReadTokens: input.detail.cacheReadTokens,
    cacheWriteTokens: input.detail.cacheWriteTokens,
    outputTokens: input.detail.outputTokens,
    costCny: charges.chargedCny,
    upstreamCostCny: charges.upstreamCostCny || upstream.costCny,
    salePriceSnapshot: charges.salePricing,
    costPriceSnapshot: charges.costPricing,
    estimated: charges.saleUnpriced,
    latencyMs: Date.now() - input.startedAt,
  });
  finishGatewayCallBilling(db, input.billing, charges.chargedCny, input.requestId, `openai-rerank:${input.candidate.model.modelId}`);
}

async function resolveOrError(
  req: Request,
  res: Response,
  key: GatewayClientKeyRecord,
  purpose: 'image' | 'video' | 'rerank' | 'audio',
): Promise<{ requestedModel: string; candidates: ResolvedGatewayModel[] } | null> {
  const body = req.body as Record<string, unknown>;
  const requestedModel = String(body.model || 'auto');
  const resolved = resolveGatewayCandidates(db, key.userId, requestedModel, key.allowedModels, purpose);
  if ('error' in resolved) {
    const status = resolved.code === 'model_not_allowed' ? 403 : 404;
    res.status(status).json(openAiError(status, resolved.code, resolved.error));
    return null;
  }
  return { requestedModel, candidates: resolved.candidates };
}

router.post('/v1/images/generations', gatewayAuth, enforceGatewayLimits, async (req: Request, res: Response) => {
  const key = res.locals.gatewayKey as GatewayClientKeyRecord;
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();
  res.setHeader('X-Yanzhi-Request-Id', requestId);
  let billing: GatewayBillingSession | null = null;
  try {
    const body = req.body as Record<string, any>;
    const resolved = await resolveOrError(req, res, key, 'image');
    if (!resolved) return;
    billing = beginGatewayCallBilling(db, key, requestId, body, resolved.candidates, startedAt, 'image');
    const attempted = await runGatewayCandidate({
      db,
      userId: key.userId,
      candidates: resolved.candidates,
      run: async (candidate) => {
        if (isDashscopePlatform(candidate.platform.apiUrl)) {
          const token = pickToken(candidate.platform.id);
          const generated = await generateDashscopeImageUrl(
            candidate.platform.apiUrl,
            token?.apiKey || candidate.platform.apiKeyEnc || '',
            body,
          );
          if (!generated.ok || !generated.url) {
            throw upstreamError(generated.status || 502, generated.error || '', '百炼生图失败');
          }
          return { data: [{ url: generated.url }] };
        }
        const upstream = await new LlmClient(candidate.platform, candidate.model).rawRequest('images', body);
        const text = await upstream.text();
        if (!upstream.ok) throw upstreamError(upstream.status, text, '图片生成失败');
        try { return JSON.parse(text); } catch { throw upstreamError(502, text, '图片响应不是合法 JSON'); }
      },
    });
    markSelectedRoute(res, attempted.candidate, attempted.failovers);
    recordMedia({
      key,
      candidate: attempted.candidate,
      billing,
      requestId,
      protocol: 'openai-images',
      requestedModel: resolved.requestedModel,
      status: 'ok',
      kind: 'image',
      units: Math.max(1, Math.min(128, Math.floor(Number(body.n) || 1))),
      startedAt,
    });
    res.json(attempted.value);
  } catch (error) {
    cancelGatewayCallBilling(db, billing);
    gatewayError(res, error);
  }
});

router.post('/v1/videos', gatewayAuth, enforceGatewayLimits, async (req: Request, res: Response) => {
  const key = res.locals.gatewayKey as GatewayClientKeyRecord;
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();
  res.setHeader('X-Yanzhi-Request-Id', requestId);
  let billing: GatewayBillingSession | null = null;
  try {
    const body = req.body as Record<string, any>;
    const resolved = await resolveOrError(req, res, key, 'video');
    if (!resolved) return;
    billing = beginGatewayCallBilling(db, key, requestId, body, resolved.candidates, startedAt, 'video');
    const attempted = await runGatewayCandidate({
      db,
      userId: key.userId,
      candidates: resolved.candidates,
      run: async (candidate) => {
        const upstream = await new LlmClient(candidate.platform, candidate.model).rawRequest('videos', body);
        const text = await upstream.text();
        if (!upstream.ok) throw upstreamError(upstream.status, text, '视频任务提交失败');
        try { return JSON.parse(text); } catch { throw upstreamError(502, text, '视频响应不是合法 JSON'); }
      },
    });
    markSelectedRoute(res, attempted.candidate, attempted.failovers);
    recordMedia({
      key,
      candidate: attempted.candidate,
      billing,
      requestId,
      protocol: 'openai-videos',
      requestedModel: resolved.requestedModel,
      status: 'ok',
      kind: 'video',
      units: Math.max(1, Math.min(3600, Number(body.seconds ?? body.duration ?? 5) || 5)),
      startedAt,
    });
    res.json(attempted.value);
  } catch (error) {
    cancelGatewayCallBilling(db, billing);
    gatewayError(res, error);
  }
});

router.post('/v1/rerank', gatewayAuth, enforceGatewayLimits, async (req: Request, res: Response) => {
  const key = res.locals.gatewayKey as GatewayClientKeyRecord;
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();
  res.setHeader('X-Yanzhi-Request-Id', requestId);
  let billing: GatewayBillingSession | null = null;
  try {
    const body = req.body as Record<string, unknown>;
    const resolved = await resolveOrError(req, res, key, 'rerank');
    if (!resolved) return;
    billing = beginGatewayCallBilling(db, key, requestId, body, resolved.candidates, startedAt);
    const attempted = await runGatewayCandidate({
      db,
      userId: key.userId,
      candidates: resolved.candidates,
      run: async (candidate) => {
        const upstream = await new LlmClient(candidate.platform, candidate.model).rawRequest('rerank', body);
        const text = await upstream.text();
        if (!upstream.ok) throw upstreamError(upstream.status, text, 'Rerank 请求失败');
        try { return JSON.parse(text); } catch { throw upstreamError(502, text, 'Rerank 响应不是合法 JSON'); }
      },
    });
    markSelectedRoute(res, attempted.candidate, attempted.failovers);
    const rawUsage = (attempted.value as any)?.usage;
    const reported = Number(rawUsage?.prompt_tokens ?? rawUsage?.total_tokens ?? 0);
    const detail: TokenUsageDetail = reported > 0
      ? { inputTokens: reported, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 }
      : estimateUsageDetail({ inputText: JSON.stringify(body), outputText: '' });
    recordRerank({
      key,
      candidate: attempted.candidate,
      billing,
      requestId,
      requestedModel: resolved.requestedModel,
      detail,
      requestBody: body,
      startedAt,
    });
    res.json(attempted.value);
  } catch (error) {
    cancelGatewayCallBilling(db, billing);
    gatewayError(res, error);
  }
});

router.post('/v1/audio/speech', gatewayAuth, enforceGatewayLimits, async (req: Request, res: Response) => {
  const key = res.locals.gatewayKey as GatewayClientKeyRecord;
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();
  res.setHeader('X-Yanzhi-Request-Id', requestId);
  let billing: GatewayBillingSession | null = null;
  try {
    const body = req.body as Record<string, unknown>;
    const resolved = await resolveOrError(req, res, key, 'audio');
    if (!resolved) return;
    billing = beginGatewayCallBilling(db, key, requestId, body, resolved.candidates, startedAt, 'audio');
    const attempted = await runGatewayCandidate({
      db,
      userId: key.userId,
      candidates: resolved.candidates,
      run: async (candidate) => {
        const upstream = await new LlmClient(candidate.platform, candidate.model).rawRequest('audioSpeech', body);
        if (!upstream.ok) {
          const text = await upstream.text().catch(() => '');
          throw upstreamError(upstream.status, text, '语音合成失败');
        }
        return {
          bytes: Buffer.from(await upstream.arrayBuffer()),
          contentType: upstream.headers.get('content-type') || 'audio/mpeg',
        };
      },
    });
    markSelectedRoute(res, attempted.candidate, attempted.failovers);
    recordMedia({
      key,
      candidate: attempted.candidate,
      billing,
      requestId,
      protocol: 'openai-audio-speech',
      requestedModel: resolved.requestedModel,
      status: 'ok',
      kind: 'audio',
      units: 1,
      startedAt,
    });
    res.setHeader('Content-Type', attempted.value.contentType);
    res.send(attempted.value.bytes);
  } catch (error) {
    cancelGatewayCallBilling(db, billing);
    gatewayError(res, error);
  }
});

async function handleAudioFile(
  req: Request,
  res: Response,
  kind: 'transcriptions' | 'translations',
): Promise<void> {
  const key = res.locals.gatewayKey as GatewayClientKeyRecord;
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();
  res.setHeader('X-Yanzhi-Request-Id', requestId);
  let billing: GatewayBillingSession | null = null;
  try {
    if (!Buffer.isBuffer(req.body)) {
      throw upstreamError(400, '音频上传请求体无效', '音频上传请求体无效');
    }
    const prefix = req.body.subarray(0, Math.min(req.body.length, 64 * 1024)).toString('latin1');
    const modelMatch = /name="model"\r?\n\r?\n([^\r\n]+)/.exec(prefix);
    const requestedModel = String(req.query.model || modelMatch?.[1] || 'auto').trim();
    const resolved = resolveGatewayCandidates(db, key.userId, requestedModel, key.allowedModels, 'audio');
    if ('error' in resolved) {
      const status = resolved.code === 'model_not_allowed' ? 403 : 404;
      res.status(status).json(openAiError(status, resolved.code, resolved.error));
      return;
    }
    billing = beginGatewayCallBilling(db, key, requestId, {
      model: requestedModel,
      file: 'multipart-audio',
    }, resolved.candidates, startedAt, 'audio');
    const contentType = String(req.headers['content-type'] || 'multipart/form-data');
    const attempted = await runGatewayCandidate({
      db,
      userId: key.userId,
      candidates: resolved.candidates,
      run: async (candidate) => {
        const upstream = await new LlmClient(candidate.platform, candidate.model).rawBodyRequest(
          kind === 'transcriptions' ? 'audioTranscriptions' : 'audioTranslations',
          new Uint8Array(req.body).buffer,
          contentType,
          { signal: AbortSignal.timeout(5 * 60 * 1000) },
        );
        const text = await upstream.text();
        if (!upstream.ok) throw upstreamError(upstream.status, text, `音频 ${kind} 失败`);
        try { return JSON.parse(text); } catch { throw upstreamError(502, text, '音频响应不是合法 JSON'); }
      },
    });
    markSelectedRoute(res, attempted.candidate, attempted.failovers);
    recordMedia({
      key,
      candidate: attempted.candidate,
      billing,
      requestId,
      protocol: kind === 'transcriptions'
        ? 'openai-audio-transcriptions'
        : 'openai-audio-translations',
      requestedModel,
      status: 'ok',
      kind: 'audio',
      units: 1,
      startedAt,
    });
    res.json(attempted.value);
  } catch (error) {
    cancelGatewayCallBilling(db, billing);
    gatewayError(res, error);
  }
}

router.post(
  '/v1/audio/transcriptions',
  gatewayAuth,
  enforceGatewayLimits,
  express.raw({ type: 'multipart/form-data', limit: '100mb' }),
  (req: Request, res: Response) => { void handleAudioFile(req, res, 'transcriptions'); },
);

router.post(
  '/v1/audio/translations',
  gatewayAuth,
  enforceGatewayLimits,
  express.raw({ type: 'multipart/form-data', limit: '100mb' }),
  (req: Request, res: Response) => { void handleAudioFile(req, res, 'translations'); },
);

export default router;
