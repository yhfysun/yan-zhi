import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { LlmClient, mergeToolCallDeltas } from '@yan-zhi/core';
import { isMissingUsage, type DeltaToolCall, type TokenUsageDetail } from '@yan-zhi/shared';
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
import {
  runGatewayCandidate,
  streamGatewayCandidates,
} from '../services/gateway-model-router.js';
import {
  GatewayRequestError,
  normalizeGatewayChat,
  openAiError,
  type NormalizedGatewayChat,
} from '../services/gateway-openai-chat.js';
import { normalizeAnthropicRequest, normalizeResponsesRequest } from '../services/gateway-protocol-normalizers.js';
import {
  anthropicUsage,
  buildAnthropicMessage,
  buildResponsesResult,
  responsesUsage,
} from '../services/gateway-protocol-responses.js';
import { estimateUsageDetail, recordStandaloneUsage } from '../services/usage-ledger.js';
import {
  GatewayBillingError,
  beginGatewayCallBilling,
  cancelGatewayCallBilling,
  computeGatewayCharges,
  finishGatewayCallBilling,
  type GatewayBillingSession,
} from '../services/gateway-billing.js';
import { gatewayAccountUsage, getGatewayAccount } from '../services/gateway-accounts.js';
import { resolveGatewayPricePair } from '../services/gateway-pricing.js';

const router = Router();

function isLoopback(address: string | undefined): boolean {
  const value = String(address || '').toLowerCase();
  return value === '127.0.0.1'
    || value === '::1'
    || value === '::ffff:127.0.0.1';
}

router.use((req: Request, res: Response, next: () => void) => {
  if (process.env.YZ_GATEWAY_ALLOW_REMOTE === '1') {
    next();
    return;
  }
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0]?.trim();
  if (isLoopback(req.socket.remoteAddress) && (!forwarded || isLoopback(forwarded))) {
    next();
    return;
  }
  res.status(403).json(openAiError(403, 'gateway_local_only', '本地模型网关默认只允许本机访问'));
});

router.get('/health', (_req: Request, res: Response) => {
  res.json({ ok: true, service: 'yan-zhi-local-gateway', version: 1 });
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

function enforceGatewayLimits(req: Request, res: Response, next: () => void): void {
  const key = res.locals.gatewayKey as GatewayClientKeyRecord;
  const rate = consumeGatewayRate(db, key.id, key.rpmLimit);
  if (!rate.ok) {
    res.setHeader('Retry-After', '60');
    res.status(429).json(openAiError(429, rate.code, rate.message));
    return;
  }
  const usage = gatewayUsageToday(db, key.id);
  const total = gatewayUsageTotal(db, key.id);
  const limits = checkGatewayKeyLimits({
    totalTokenLimit: key.totalTokenLimit,
    totalCostLimitCny: key.totalCostLimitCny,
    dailyTokenLimit: key.dailyTokenLimit,
    dailyCostLimitCny: key.dailyCostLimitCny,
    rpmLimit: key.rpmLimit,
  }, usage, total);
  if (!limits.ok) {
    res.status(limits.code === 'daily_cost_limit' ? 402 : 429)
      .json(openAiError(limits.code === 'daily_cost_limit' ? 402 : 429, limits.code, limits.message));
    return;
  }
  next();
}

function gatewayError(res: Response, error: unknown): void {
  if (res.headersSent) {
    try {
      res.write(`data: ${JSON.stringify(openAiError(502, 'gateway_error', '模型调用中断'))}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    } catch { /* client disconnected */ }
    return;
  }
  if (error instanceof GatewayRequestError) {
    res.status(error.status).json(openAiError(error.status, error.code, error.message));
    return;
  }
  if (error instanceof GatewayBillingError) {
    res.status(error.status).json(openAiError(error.status, error.code, error.message));
    return;
  }
  const status = Number((error as any)?.status);
  // 上游鉴权/模型不存在不能伪装成“网关密钥无效”，否则 OpenAI 客户端会直接停止重试。
  const safeStatus = status === 400 || status === 409 || status === 422 || status === 429
    ? status
    : 502;
  const code = String((error as any)?.code || (safeStatus === 502 ? 'upstream_error' : 'gateway_error'));
  const message = String((error as any)?.message || '模型调用失败').slice(0, 1_000);
  res.status(safeStatus).json(openAiError(safeStatus, code, message));
}

function usageDetail(
  detail: TokenUsageDetail | undefined,
  requestBody: unknown,
  outputText: string,
): { detail: TokenUsageDetail; estimated: boolean } {
  if (detail && !isMissingUsage(detail)) return { detail, estimated: false };
  return {
    detail: estimateUsageDetail({ inputText: JSON.stringify(requestBody), outputText }),
    estimated: true,
  };
}

function usagePayload(detail: TokenUsageDetail): Record<string, unknown> {
  const prompt = detail.inputTokens;
  const completion = detail.outputTokens;
  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: prompt + completion,
    prompt_tokens_details: {
      cached_tokens: detail.cacheReadTokens,
    },
  };
}

function chatOptions(normalized: NormalizedGatewayChat) {
  return {
    tools: normalized.tools,
    temperature: normalized.temperature,
    maxTokens: normalized.maxTokens,
    topP: normalized.topP,
    frequencyPenalty: normalized.frequencyPenalty,
    presencePenalty: normalized.presencePenalty,
    toolChoice: normalized.toolChoice,
    responseFormat: normalized.responseFormat,
  };
}

function writeSse(res: Response, payload: unknown): void {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function markSelectedRoute(
  res: Response,
  candidate: ResolvedGatewayModel,
  failovers: number,
): void {
  res.setHeader('X-Yanzhi-Model', encodeURIComponent(candidate.model.modelId));
  res.setHeader('X-Yanzhi-Platform', encodeURIComponent(candidate.platform.id));
  res.setHeader('X-Yanzhi-Failovers', String(failovers));
}

function recordGatewayCall(input: {
  key: GatewayClientKeyRecord;
  candidate: ResolvedGatewayModel;
  billing?: GatewayBillingSession | null;
  requestId: string;
  protocol:
    | 'openai-chat'
    | 'openai-responses'
    | 'anthropic-messages'
    | 'openai-embeddings'
    | 'openai-rerank'
    | 'openai-images'
    | 'openai-videos'
    | 'openai-audio-speech';
  requestedModel: string;
  platformId: string;
  apiModelId: string;
  status: 'ok' | 'error' | 'aborted';
  detail?: TokenUsageDetail;
  requestBody: unknown;
  outputText: string;
  startedAt: number;
  errorCode?: string;
  firstTokenMs?: number | null;
  statusCode?: number | null;
  app?: string | null;
}): { detail: TokenUsageDetail; costCny: number; estimated: boolean } {
  const monitor = {
    firstTokenMs: input.firstTokenMs ?? null,
    statusCode: input.statusCode ?? (input.status === 'ok' ? 200 : input.status === 'aborted' ? 499 : 502),
    app: input.app ?? input.key.name ?? null,
  };
  const normalized = usageDetail(input.detail, input.requestBody, input.outputText);
  const hasUsage = normalized.detail.inputTokens + normalized.detail.cacheReadTokens
    + normalized.detail.cacheWriteTokens + normalized.detail.outputTokens > 0;
  const billable = input.status === 'ok' || (input.status === 'aborted' && hasUsage);
  let upstreamCostCny = 0;
  let chargedCny = 0;
  let salePricing: unknown;
  let costPricing: unknown;
  let saleUnpriced = false;
  try {
    if (billable) {
      const upstream = recordStandaloneUsage({
        conversationId: '',
        userId: input.key.userId,
        platformId: input.platformId,
        modelId: input.apiModelId,
        source: 'gateway',
        detail: normalized.detail,
        inputText: JSON.stringify(input.requestBody),
        outputText: input.outputText,
        firstTokenMs: monitor.firstTokenMs,
        statusCode: monitor.statusCode,
        app: monitor.app,
        latencyMs: Date.now() - input.startedAt,
      });
      const charges = computeGatewayCharges(db, input.key, input.candidate, normalized.detail);
      upstreamCostCny = charges.upstreamCostCny || upstream.costCny;
      chargedCny = charges.chargedCny;
      salePricing = charges.salePricing;
      costPricing = charges.costPricing;
      saleUnpriced = charges.saleUnpriced;
    }
  } catch {
    /* 计价失败不能吞掉上游响应；保留 0 并标记 unpriced，之后由价格配置修复。 */
    saleUnpriced = true;
  }
  recordGatewayUsage(db, {
    keyId: input.key.id,
    userId: input.key.userId,
    accountId: input.key.accountId,
    reservationId: input.billing?.reservationId || null,
    requestId: input.requestId,
    protocol: input.protocol,
    requestedModel: input.requestedModel,
    platformId: input.platformId,
    modelId: input.apiModelId,
    status: input.status,
    inputTokens: normalized.detail.inputTokens,
    cacheReadTokens: normalized.detail.cacheReadTokens,
    cacheWriteTokens: normalized.detail.cacheWriteTokens,
    outputTokens: normalized.detail.outputTokens,
    costCny: chargedCny,
    upstreamCostCny,
    salePriceSnapshot: salePricing,
    costPriceSnapshot: costPricing,
    estimated: normalized.estimated || saleUnpriced,
    latencyMs: Date.now() - input.startedAt,
    errorCode: input.errorCode,
    firstTokenMs: monitor.firstTokenMs,
    statusCode: monitor.statusCode,
    app: monitor.app,
  });
  if (billable) {
    finishGatewayCallBilling(db, input.billing || null, chargedCny, input.requestId, `${input.protocol}:${input.apiModelId}`);
  } else {
    cancelGatewayCallBilling(db, input.billing || null);
  }
  return { detail: normalized.detail, costCny: chargedCny, estimated: normalized.estimated || saleUnpriced };
}

router.get('/v1/models', gatewayAuth, (req: Request, res: Response) => {
  const key = res.locals.gatewayKey as GatewayClientKeyRecord;
  res.json({
    object: 'list',
    data: listGatewayModels(db, key.userId, key.allowedModels),
  });
});

router.get('/v1/pricing', gatewayAuth, (req: Request, res: Response) => {
  const key = res.locals.gatewayKey as GatewayClientKeyRecord;
  const rows = db.prepare(`
    SELECT m.id, m.model_id, m.alias, p.id AS platform_id, p.name AS platform_name
      FROM model m
      JOIN platform p ON p.id = m.platform_id
     WHERE m.enabled = 1 AND m.visible = 1 AND p.llm_enabled = 1
       AND p.protocol <> 'web-session'
       AND (m.user_id = ? OR p.is_public = 1 OR m.is_public = 1)
     ORDER BY m.model_id, p.name
  `).all(key.userId) as any[];
  const allowed = new Set(key.allowedModels);
  const byModel = new Map<string, Array<Record<string, unknown>>>();
  for (const row of rows) {
    const publicId = String(row.model_id || row.id);
    if (!allowed.has('*') && !allowed.has(row.id) && !allowed.has(row.model_id) && !allowed.has(row.alias || '')) {
      continue;
    }
    const price = resolveGatewayPricePair(db, {
      platformId: String(row.platform_id),
      modelIds: [row.model_id, row.alias, row.id],
      userId: key.userId,
    });
    if (!price.salePricing) continue;
    const offers = byModel.get(publicId) || [];
    if (!offers.some((item) => item.platformId === row.platform_id)) {
      offers.push({
        platformId: String(row.platform_id),
        platformName: String(row.platform_name || ''),
        source: price.saleSource,
        pricing: price.salePricing,
      });
    }
    byModel.set(publicId, offers);
  }
  res.json({
    object: 'gateway_pricing',
    data: [...byModel.entries()].map(([modelId, offers]) => ({ modelId, offers })),
  });
});

router.get('/v1/usage', gatewayAuth, (req: Request, res: Response) => {
  const key = res.locals.gatewayKey as GatewayClientKeyRecord;
  const account = key.accountId ? getGatewayAccount(db, key.accountId) : null;
  const today = gatewayUsageToday(db, key.id);
  const total = gatewayUsageTotal(db, key.id);
  res.json({
    object: 'gateway_usage',
    key: {
      id: key.id,
      name: key.name,
      totalTokenLimit: key.totalTokenLimit,
      totalCostLimitCny: key.totalCostLimitCny,
      dailyTokenLimit: key.dailyTokenLimit,
      dailyCostLimitCny: key.dailyCostLimitCny,
      rpmLimit: key.rpmLimit,
      expiresAt: key.expiresAt,
    },
    account: account ? {
      id: account.id,
      name: account.name,
      balanceCny: account.balanceCny,
      reservedCny: account.reservedCny,
      availableCny: account.availableCny,
      totalSpentCny: account.totalSpentCny,
      status: account.status,
    } : null,
    today,
    total,
    accountUsage: account ? gatewayAccountUsage(db, account.id) : null,
  });
});

router.post('/v1/chat/completions', gatewayAuth, enforceGatewayLimits, async (req: Request, res: Response) => {
  const key = res.locals.gatewayKey as GatewayClientKeyRecord;
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();
  res.setHeader('X-Yanzhi-Request-Id', requestId);
  let billing: GatewayBillingSession | null = null;
  try {
    const body = req.body as Record<string, unknown>;
    const normalized = normalizeGatewayChat(body);
    const requestedModel = String(body.model || 'auto');
    const resolved = resolveGatewayCandidates(db, key.userId, requestedModel, key.allowedModels);
    if ('error' in resolved) {
      const status = resolved.code === 'model_not_allowed' ? 403 : 404;
      res.status(status).json(openAiError(status, resolved.code, resolved.error));
      return;
    }
    billing = beginGatewayCallBilling(db, key, requestId, body, resolved.candidates, startedAt);

    const stream = body.stream === true;
    const options = chatOptions(normalized);

    if (!stream) {
      const attempted = await runGatewayCandidate({
        db,
        userId: key.userId,
        candidates: resolved.candidates,
        run: (candidate) => new LlmClient(candidate.platform, candidate.model)
          .chat(normalized.messages, options),
      });
      const chunk = attempted.value;
      const selected = attempted.candidate;
      markSelectedRoute(res, selected, attempted.failovers);
      const outputText = `${chunk.delta?.content || ''}${chunk.delta?.reasoningContent || ''}`;
      const recorded = recordGatewayCall({
        key, candidate: selected, billing, requestId, protocol: 'openai-chat', requestedModel, platformId: selected.platform.id,
        apiModelId: selected.model.modelId, status: 'ok', detail: chunk.usage?.detail,
        requestBody: body, outputText, startedAt, firstTokenMs: Date.now() - startedAt,
      });
      res.json({
        id: `chatcmpl_${requestId}`,
        object: 'chat.completion',
        created: Math.floor(startedAt / 1000),
        model: requestedModel,
        choices: [{
          index: 0,
          message: {
            role: 'assistant',
            content: chunk.delta?.content || '',
            ...(chunk.delta?.reasoningContent ? { reasoning_content: chunk.delta.reasoningContent } : {}),
            ...(chunk.delta?.toolCalls?.length ? { tool_calls: chunk.delta.toolCalls } : {}),
          },
          finish_reason: chunk.finishReason || 'stop',
        }],
        usage: usagePayload(recorded.detail),
      });
      return;
    }

    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abort.abort();
    });
    const chunkId = `chatcmpl_${requestId}`;
    const created = Math.floor(startedAt / 1000);
    let selectedCandidate: ResolvedGatewayModel | undefined;
    let outputText = '';
    let lastDetail: TokenUsageDetail | undefined;
    let finishReason = 'stop';
    let failed = false;
    let firstTokenMs: number | null = null;
    try {
      const gatewayStream = streamGatewayCandidates({
        db,
        userId: key.userId,
        candidates: resolved.candidates,
        signal: abort.signal,
        run: (candidate, signal) => new LlmClient(candidate.platform, candidate.model)
          .chatStream(normalized.messages, { ...options, signal }),
        onSelected: (candidate, failovers) => {
          selectedCandidate = candidate;
          markSelectedRoute(res, candidate, failovers);
          res.status(200);
          res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache, no-transform');
          res.setHeader('Connection', 'keep-alive');
          res.flushHeaders();
          writeSse(res, {
            id: chunkId, object: 'chat.completion.chunk', created, model: requestedModel,
            choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }],
          });
        },
      });
      for await (const chunk of gatewayStream) {
        if (chunk.usage?.detail) lastDetail = chunk.usage.detail;
        if (chunk.delta?.content) outputText += chunk.delta.content;
        if (chunk.delta?.reasoningContent) outputText += chunk.delta.reasoningContent;
        if (chunk.delta?.content || chunk.delta?.reasoningContent || chunk.delta?.toolCalls?.length) {
          if (firstTokenMs === null) firstTokenMs = Date.now() - startedAt;
          writeSse(res, {
            id: chunkId, object: 'chat.completion.chunk', created, model: requestedModel,
            choices: [{
              index: 0,
              delta: {
                ...(chunk.delta?.content ? { content: chunk.delta.content } : {}),
                ...(chunk.delta?.reasoningContent ? { reasoning_content: chunk.delta.reasoningContent } : {}),
                ...(chunk.delta?.toolCalls?.length ? { tool_calls: chunk.delta.toolCalls } : {}),
              },
              finish_reason: null,
            }],
          });
        }
        if (chunk.finishReason) finishReason = chunk.finishReason;
      }
    } catch (error) {
      if (abort.signal.aborted) {
        if (selectedCandidate) {
          recordGatewayCall({
            key, candidate: selectedCandidate, billing, requestId, protocol: 'openai-chat', requestedModel,
            platformId: selectedCandidate.platform.id,
            apiModelId: selectedCandidate.model.modelId, status: 'aborted', detail: lastDetail,
            requestBody: body, outputText, startedAt, firstTokenMs, errorCode: 'client_disconnected',
          });
        }
        cancelGatewayCallBilling(db, billing);
        return;
      }
      failed = true;
      if (selectedCandidate) {
        recordGatewayCall({
          key, candidate: selectedCandidate, billing, requestId, protocol: 'openai-chat', requestedModel,
          platformId: selectedCandidate.platform.id,
          apiModelId: selectedCandidate.model.modelId, status: 'error', detail: lastDetail,
          requestBody: body, outputText, startedAt, firstTokenMs,
          errorCode: String((error as any)?.code || 'upstream_error'),
        });
      }
      cancelGatewayCallBilling(db, billing);
      gatewayError(res, error);
      return;
    }
    if (!failed && selectedCandidate) {
      const recorded = recordGatewayCall({
        key, candidate: selectedCandidate, billing, requestId, protocol: 'openai-chat', requestedModel,
        platformId: selectedCandidate.platform.id,
        apiModelId: selectedCandidate.model.modelId, status: 'ok', detail: lastDetail,
        requestBody: body, outputText, startedAt, firstTokenMs,
      });
      writeSse(res, {
        id: chunkId, object: 'chat.completion.chunk', created, model: requestedModel,
        choices: [{ index: 0, delta: {}, finish_reason: finishReason }],
        usage: usagePayload(recorded.detail),
      });
      res.write('data: [DONE]\n\n');
      res.end();
    }
  } catch (error) {
    cancelGatewayCallBilling(db, billing);
    gatewayError(res, error);
  }
});

function writeProtocolEvent(res: Response, event: string, payload: unknown): void {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

router.post('/v1/responses', gatewayAuth, enforceGatewayLimits, async (req: Request, res: Response) => {
  const key = res.locals.gatewayKey as GatewayClientKeyRecord;
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();
  res.setHeader('X-Yanzhi-Request-Id', requestId);
  let billing: GatewayBillingSession | null = null;
  try {
    const body = req.body as Record<string, unknown>;
    const normalized = normalizeResponsesRequest(body);
    const requestedModel = String(body.model || 'auto');
    const resolved = resolveGatewayCandidates(db, key.userId, requestedModel, key.allowedModels);
    if ('error' in resolved) {
      const status = resolved.code === 'model_not_allowed' ? 403 : 404;
      res.status(status).json(openAiError(status, resolved.code, resolved.error));
      return;
    }
    billing = beginGatewayCallBilling(db, key, requestId, body, resolved.candidates, startedAt);
    const options = chatOptions(normalized);
    const stream = body.stream === true;
    const responseId = `resp_${requestId}`;
    if (!stream) {
      const attempted = await runGatewayCandidate({
        db,
        userId: key.userId,
        candidates: resolved.candidates,
        run: (candidate) => new LlmClient(candidate.platform, candidate.model)
          .chat(normalized.messages, options),
      });
      const chunk = attempted.value;
      const selected = attempted.candidate;
      markSelectedRoute(res, selected, attempted.failovers);
      const outputText = `${chunk.delta?.content || ''}${chunk.delta?.reasoningContent || ''}`;
      const recorded = recordGatewayCall({
        key, candidate: selected, billing, requestId, protocol: 'openai-responses', requestedModel,
        platformId: selected.platform.id, apiModelId: selected.model.modelId,
        status: 'ok', detail: chunk.usage?.detail, requestBody: body,
        outputText, startedAt,
      });
      res.json(buildResponsesResult(responseId, requestedModel, chunk, recorded.detail, startedAt));
      return;
    }

    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abort.abort();
    });
    const itemId = `msg_${requestId}`;
    let selectedCandidate: ResolvedGatewayModel | undefined;
    let outputText = '';
    let lastDetail: TokenUsageDetail | undefined;
    let finishReason = 'stop';
    const toolCalls: DeltaToolCall[] = [];
    try {
      const gatewayStream = streamGatewayCandidates({
        db,
        userId: key.userId,
        candidates: resolved.candidates,
        signal: abort.signal,
        run: (candidate, signal) => new LlmClient(candidate.platform, candidate.model)
          .chatStream(normalized.messages, { ...options, signal }),
        onSelected: (candidate, failovers) => {
          selectedCandidate = candidate;
          markSelectedRoute(res, candidate, failovers);
          res.status(200);
          res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache, no-transform');
          res.setHeader('Connection', 'keep-alive');
          res.flushHeaders();
          writeProtocolEvent(res, 'response.created', {
            type: 'response.created',
            response: {
              id: responseId, object: 'response', created_at: Math.floor(startedAt / 1000),
              status: 'in_progress', model: requestedModel, output: [],
            },
          });
        },
      });
      for await (const chunk of gatewayStream) {
        if (chunk.usage?.detail) lastDetail = chunk.usage.detail;
        if (chunk.delta?.content) {
          outputText += chunk.delta.content;
          writeProtocolEvent(res, 'response.output_text.delta', {
            type: 'response.output_text.delta',
            response_id: responseId,
            item_id: itemId,
            output_index: 0,
            content_index: 0,
            delta: chunk.delta.content,
          });
        }
        if (chunk.delta?.toolCalls?.length) mergeToolCallDeltas(toolCalls, chunk.delta.toolCalls);
        if (chunk.finishReason) finishReason = chunk.finishReason;
      }
    } catch (error) {
      if (!abort.signal.aborted) {
        if (selectedCandidate) {
          recordGatewayCall({
            key, candidate: selectedCandidate, billing, requestId, protocol: 'openai-responses', requestedModel,
            platformId: selectedCandidate.platform.id,
            apiModelId: selectedCandidate.model.modelId,
            status: 'error', detail: lastDetail, requestBody: body, outputText, startedAt,
            errorCode: String((error as any)?.code || 'upstream_error'),
          });
          writeProtocolEvent(res, 'response.failed', {
            type: 'response.failed',
            response: {
              id: responseId, object: 'response', status: 'failed', model: requestedModel,
              error: {
                code: String((error as any)?.code || 'upstream_error'),
                message: '模型调用失败',
              },
            },
          });
        } else {
          gatewayError(res, error);
        }
      }
      cancelGatewayCallBilling(db, billing);
      res.end();
      return;
    }
    if (abort.signal.aborted) {
      if (selectedCandidate) {
        recordGatewayCall({
          key, candidate: selectedCandidate, billing, requestId, protocol: 'openai-responses', requestedModel,
          platformId: selectedCandidate.platform.id,
          apiModelId: selectedCandidate.model.modelId,
          status: 'aborted', detail: lastDetail, requestBody: body, outputText, startedAt,
          errorCode: 'client_disconnected',
        });
      }
      cancelGatewayCallBilling(db, billing);
      return;
    }
    if (!selectedCandidate) {
      cancelGatewayCallBilling(db, billing);
      gatewayError(res, new Error('模型未返回可用结果'));
      return;
    }
    const chunk: any = {
      delta: { content: outputText, toolCalls },
      finishReason,
    };
    const recorded = recordGatewayCall({
      key, candidate: selectedCandidate, billing, requestId, protocol: 'openai-responses', requestedModel,
      platformId: selectedCandidate.platform.id, apiModelId: selectedCandidate.model.modelId,
      status: 'ok', detail: lastDetail, requestBody: body, outputText, startedAt,
    });
    const response = buildResponsesResult(responseId, requestedModel, chunk, recorded.detail, startedAt);
    if (outputText) {
      writeProtocolEvent(res, 'response.output_text.done', {
        type: 'response.output_text.done',
        response_id: responseId,
        item_id: itemId,
        output_index: 0,
        content_index: 0,
        text: outputText,
      });
    }
    for (const item of response.output as Array<Record<string, any>>) {
      if (item.type !== 'function_call') continue;
      writeProtocolEvent(res, 'response.output_item.added', {
        type: 'response.output_item.added',
        response_id: responseId,
        output_index: 0,
        item,
      });
      writeProtocolEvent(res, 'response.output_item.done', {
        type: 'response.output_item.done',
        response_id: responseId,
        output_index: 0,
        item,
      });
    }
    writeProtocolEvent(res, 'response.completed', { type: 'response.completed', response });
    res.end();
  } catch (error) {
    cancelGatewayCallBilling(db, billing);
    gatewayError(res, error);
  }
});

router.post('/v1/messages', gatewayAuth, enforceGatewayLimits, async (req: Request, res: Response) => {
  const key = res.locals.gatewayKey as GatewayClientKeyRecord;
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();
  res.setHeader('X-Yanzhi-Request-Id', requestId);
  let billing: GatewayBillingSession | null = null;
  try {
    const body = req.body as Record<string, unknown>;
    const normalized = normalizeAnthropicRequest(body);
    const requestedModel = String(body.model || 'auto');
    const resolved = resolveGatewayCandidates(db, key.userId, requestedModel, key.allowedModels);
    if ('error' in resolved) {
      const status = resolved.code === 'model_not_allowed' ? 403 : 404;
      res.status(status).json(openAiError(status, resolved.code, resolved.error));
      return;
    }
    billing = beginGatewayCallBilling(db, key, requestId, body, resolved.candidates, startedAt);
    const options = chatOptions(normalized);
    const stream = body.stream === true;
    const messageId = `msg_${requestId}`;
    if (!stream) {
      const attempted = await runGatewayCandidate({
        db,
        userId: key.userId,
        candidates: resolved.candidates,
        run: (candidate) => new LlmClient(candidate.platform, candidate.model)
          .chat(normalized.messages, options),
      });
      const chunk = attempted.value;
      const selected = attempted.candidate;
      markSelectedRoute(res, selected, attempted.failovers);
      const outputText = `${chunk.delta?.content || ''}${chunk.delta?.reasoningContent || ''}`;
      const recorded = recordGatewayCall({
        key, candidate: selected, billing, requestId, protocol: 'anthropic-messages', requestedModel,
        platformId: selected.platform.id, apiModelId: selected.model.modelId,
        status: 'ok', detail: chunk.usage?.detail, requestBody: body,
        outputText, startedAt,
      });
      res.json(buildAnthropicMessage(messageId, requestedModel, chunk, recorded.detail));
      return;
    }

    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abort.abort();
    });
    let selectedCandidate: ResolvedGatewayModel | undefined;
    let outputText = '';
    let lastDetail: TokenUsageDetail | undefined;
    let finishReason = 'stop';
    let textBlockOpen = false;
    const openToolBlocks = new Set<number>();
    let nextBlockIndex = 0;
    try {
      const gatewayStream = streamGatewayCandidates({
        db,
        userId: key.userId,
        candidates: resolved.candidates,
        signal: abort.signal,
        run: (candidate, signal) => new LlmClient(candidate.platform, candidate.model)
          .chatStream(normalized.messages, { ...options, signal }),
        onSelected: (candidate, failovers) => {
          selectedCandidate = candidate;
          markSelectedRoute(res, candidate, failovers);
          res.status(200);
          res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache, no-transform');
          res.setHeader('Connection', 'keep-alive');
          res.flushHeaders();
          writeProtocolEvent(res, 'message_start', {
            type: 'message_start',
            message: {
              id: messageId, type: 'message', role: 'assistant', model: requestedModel,
              content: [], stop_reason: null, stop_sequence: null,
              usage: { input_tokens: 0, output_tokens: 0 },
            },
          });
        },
      });
      for await (const chunk of gatewayStream) {
        if (chunk.usage?.detail) lastDetail = chunk.usage.detail;
        if (chunk.delta?.content) {
          if (!textBlockOpen) {
            textBlockOpen = true;
            writeProtocolEvent(res, 'content_block_start', {
              type: 'content_block_start',
              index: nextBlockIndex,
              content_block: { type: 'text', text: '' },
            });
            nextBlockIndex++;
          }
          outputText += chunk.delta.content;
          writeProtocolEvent(res, 'content_block_delta', {
            type: 'content_block_delta',
            index: textBlockOpen ? Math.max(0, nextBlockIndex - 1) : 0,
            delta: { type: 'text_delta', text: chunk.delta.content },
          });
        }
        for (const delta of chunk.delta?.toolCalls || []) {
          const deltaIndex = Number.isInteger(delta.index) ? Number(delta.index) : 0;
          const blockIndex = nextBlockIndex + deltaIndex;
          if (!openToolBlocks.has(blockIndex)) {
            openToolBlocks.add(blockIndex);
            writeProtocolEvent(res, 'content_block_start', {
              type: 'content_block_start',
              index: blockIndex,
              content_block: {
                type: 'tool_use',
                id: String(delta.id || `toolu_${blockIndex}`),
                name: String(delta.function?.name || ''),
                input: {},
              },
            });
          }
          if (delta.function?.arguments) {
            writeProtocolEvent(res, 'content_block_delta', {
              type: 'content_block_delta',
              index: blockIndex,
              delta: { type: 'input_json_delta', partial_json: delta.function.arguments },
            });
          }
        }
        if (chunk.finishReason) finishReason = chunk.finishReason;
      }
    } catch (error) {
      if (!abort.signal.aborted) {
        if (selectedCandidate) {
          recordGatewayCall({
            key, candidate: selectedCandidate, billing, requestId, protocol: 'anthropic-messages', requestedModel,
            platformId: selectedCandidate.platform.id,
            apiModelId: selectedCandidate.model.modelId,
            status: 'error', detail: lastDetail, requestBody: body, outputText, startedAt,
            errorCode: String((error as any)?.code || 'upstream_error'),
          });
          writeProtocolEvent(res, 'error', {
            type: 'error',
            error: { type: 'api_error', message: '模型调用失败' },
          });
        } else {
          gatewayError(res, error);
        }
      }
      cancelGatewayCallBilling(db, billing);
      res.end();
      return;
    }
    if (abort.signal.aborted) {
      if (selectedCandidate) {
        recordGatewayCall({
          key, candidate: selectedCandidate, billing, requestId, protocol: 'anthropic-messages', requestedModel,
          platformId: selectedCandidate.platform.id,
          apiModelId: selectedCandidate.model.modelId,
          status: 'aborted', detail: lastDetail, requestBody: body, outputText, startedAt,
          errorCode: 'client_disconnected',
        });
      }
      cancelGatewayCallBilling(db, billing);
      return;
    }
    if (!selectedCandidate) {
      cancelGatewayCallBilling(db, billing);
      gatewayError(res, new Error('模型未返回可用结果'));
      return;
    }
    for (let index = 0; index < nextBlockIndex + openToolBlocks.size; index++) {
      writeProtocolEvent(res, 'content_block_stop', { type: 'content_block_stop', index });
    }
    const recorded = recordGatewayCall({
      key, candidate: selectedCandidate, billing, requestId, protocol: 'anthropic-messages', requestedModel,
      platformId: selectedCandidate.platform.id, apiModelId: selectedCandidate.model.modelId,
      status: 'ok', detail: lastDetail, requestBody: body, outputText, startedAt,
    });
    writeProtocolEvent(res, 'message_delta', {
      type: 'message_delta',
      delta: {
        stop_reason: finishReason === 'tool_calls' ? 'tool_use' : finishReason === 'length' ? 'max_tokens' : 'end_turn',
        stop_sequence: null,
      },
      usage: anthropicUsage(recorded.detail),
    });
    writeProtocolEvent(res, 'message_stop', { type: 'message_stop' });
    res.end();
  } catch (error) {
    cancelGatewayCallBilling(db, billing);
    gatewayError(res, error);
  }
});

router.post('/v1/embeddings', gatewayAuth, enforceGatewayLimits, async (req: Request, res: Response) => {
  const key = res.locals.gatewayKey as GatewayClientKeyRecord;
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();
  res.setHeader('X-Yanzhi-Request-Id', requestId);
  let billing: GatewayBillingSession | null = null;
  try {
    const body = req.body as Record<string, any>;
    const requestedModel = String(body.model || 'auto');
    const rawInput = body.input;
    const input = typeof rawInput === 'string'
      ? [rawInput]
      : Array.isArray(rawInput) && rawInput.every((item) => typeof item === 'string')
        ? rawInput as string[]
        : null;
    if (!input || input.length === 0 || input.length > 128) {
      throw new GatewayRequestError(422, 'invalid_input', 'input 必须是字符串或 1~128 个字符串数组');
    }
    const resolved = resolveGatewayCandidates(
      db,
      key.userId,
      requestedModel,
      key.allowedModels,
      'embedding',
    );
    if ('error' in resolved) {
      const status = resolved.code === 'model_not_allowed' ? 403 : 404;
      res.status(status).json(openAiError(status, resolved.code, resolved.error));
      return;
    }
    billing = beginGatewayCallBilling(db, key, requestId, body, resolved.candidates, startedAt);
    const attempted = await runGatewayCandidate({
      db,
      userId: key.userId,
      candidates: resolved.candidates,
      run: (candidate) => new LlmClient(candidate.platform, candidate.model).embeddings(input),
    });
    const vectors = attempted.value;
    const selected = attempted.candidate;
    const detail = estimateUsageDetail({ inputText: input.join('\n'), outputText: '' });
    const recorded = recordGatewayCall({
      key, candidate: selected, billing, requestId, protocol: 'openai-embeddings', requestedModel,
      platformId: selected.platform.id, apiModelId: selected.model.modelId,
      status: 'ok', detail, requestBody: body, outputText: '', startedAt,
    });
    markSelectedRoute(res, selected, attempted.failovers);
    res.json({
      object: 'list',
      data: vectors.map((embedding, index) => ({ object: 'embedding', index, embedding })),
      model: requestedModel,
      usage: {
        prompt_tokens: recorded.detail.inputTokens,
        total_tokens: recorded.detail.inputTokens,
      },
    });
  } catch (error) {
    cancelGatewayCallBilling(db, billing);
    gatewayError(res, error);
  }
});

export default router;
