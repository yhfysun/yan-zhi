import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { createServer, type Server } from 'node:http';
import { db } from '../src/db.js';
import { nodeAdapter } from '../src/node-adapter.js';
import localGatewayRouter from '../src/routes/local-gateway.js';
import { createGatewayClientKey } from '../src/services/gateway-client-keys.js';
import { createGatewayAccount, getGatewayAccount } from '../src/services/gateway-accounts.js';
import { upsertGatewayModelPrice } from '../src/services/gateway-pricing.js';
import { setPlatformAdapter } from '@yan-zhi/core';

const require = createRequire(import.meta.url);
const { createMockLlmServer, MOCK_MODEL_ID, MOCK_USAGE } = require('../../../tools/mock-llm-server.cjs') as {
  createMockLlmServer: () => Server;
  MOCK_MODEL_ID: string;
  MOCK_USAGE: { normalized: Record<string, number> };
};

let upstream: Server;
let failingUpstream: Server;
let gateway: Server;
let gatewayBase = '';
let upstreamBase = '';
let failingUpstreamBase = '';
let apiKey = '';
let keyId = '';
const PID = 'p_gateway_test';
const FAIL_PID = 'p_gateway_fail_test';
const MID = 'm_gateway_test';
const FAIL_MID = 'm_gateway_fail_test';
const EMBED_MID = 'm_gateway_embedding_test';
const EMBED_API_ID = 'mock-embedding-v1';

beforeAll(async () => {
  setPlatformAdapter(nodeAdapter);
  upstream = createMockLlmServer();
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  upstreamBase = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  failingUpstream = createServer((_req, res) => {
    const payload = JSON.stringify({
      error: { message: 'test quota exhausted', type: 'insufficient_quota', code: 'quota_exhausted' },
    });
    res.writeHead(403, {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(payload),
      Connection: 'close',
    });
    res.end(payload);
  });
  await new Promise<void>((resolve) => failingUpstream.listen(0, '127.0.0.1', resolve));
  failingUpstreamBase = `http://127.0.0.1:${(failingUpstream.address() as AddressInfo).port}`;

  const app = express();
  app.use(express.json());
  app.use('/gateway', localGatewayRouter);
  await new Promise<void>((resolve) => {
    gateway = app.listen(0, '127.0.0.1', resolve);
  });
  gatewayBase = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/gateway`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => gateway.close(() => resolve()));
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
  await new Promise<void>((resolve) => failingUpstream.close(() => resolve()));
});

beforeEach(() => {
  db.prepare('DELETE FROM gateway_usage').run();
  db.prepare('DELETE FROM gateway_rate_bucket').run();
  db.prepare('DELETE FROM gateway_reservation').run();
  db.prepare('DELETE FROM gateway_account_entry').run();
  db.prepare('DELETE FROM gateway_client_key').run();
  db.prepare("DELETE FROM gateway_account WHERE account_type = 'customer'").run();
  db.prepare('DELETE FROM gateway_model_price').run();
  db.prepare("DELETE FROM model_health WHERE user_id = 'guest'").run();
  db.prepare('DELETE FROM model WHERE id = ?').run(MID);
  db.prepare('DELETE FROM model WHERE id = ?').run(FAIL_MID);
  db.prepare('DELETE FROM model WHERE id = ?').run(EMBED_MID);
  db.prepare('UPDATE model SET pricing_json = NULL WHERE id = ?').run(MID);
  db.prepare('DELETE FROM platform WHERE id = ?').run(PID);
  db.prepare('DELETE FROM platform WHERE id = ?').run(FAIL_PID);
  db.prepare("INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES ('guest', 'guest', 'x', ?)").run(Date.now());
  db.prepare(`
    INSERT INTO platform (id, user_id, name, protocol, api_url, api_key_enc, created_at, llm_enabled)
    VALUES (?, 'guest', 'gateway测试平台', 'openai', ?, '', ?, 1)
  `).run(PID, upstreamBase, Date.now());
  db.prepare(`
    INSERT INTO platform (id, user_id, name, protocol, api_url, api_key_enc, created_at, llm_enabled)
    VALUES (?, 'guest', 'gateway失败平台', 'openai', ?, '', ?, 1)
  `).run(FAIL_PID, failingUpstreamBase, Date.now());
  db.prepare(`
    INSERT INTO model (id, platform_id, user_id, model_id, alias, type, context_window, capabilities_json, enabled, visible, created_at)
    VALUES (?, ?, 'guest', ?, 'Gateway Mock', 'llm', 32768, '[]', 1, 1, ?)
  `).run(MID, PID, MOCK_MODEL_ID, Date.now());
  db.prepare(`
    INSERT INTO model (id, platform_id, user_id, model_id, alias, type, context_window, capabilities_json, enabled, visible, created_at)
    VALUES (?, ?, 'guest', ?, 'Gateway Failing', 'llm', 32768, '[]', 1, 1, ?)
  `).run(FAIL_MID, FAIL_PID, 'quota-exhausted-model', Date.now());
  db.prepare(`
    INSERT INTO model (id, platform_id, user_id, model_id, alias, type, context_window, capabilities_json, enabled, visible, created_at)
    VALUES (?, ?, 'guest', ?, 'Gateway Embedding', 'embedding', 8192, '[]', 1, 1, ?)
  `).run(EMBED_MID, PID, EMBED_API_ID, Date.now());
  db.prepare(`
    INSERT INTO app_config (key, value, updated_at)
    VALUES ('model_pools', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(JSON.stringify({ llm: [MID], routing: 'priority' }), Date.now());
  const created = createGatewayClientKey(db, 'guest', { name: 'test-gateway', rpmLimit: 100 });
  apiKey = created.key;
  keyId = created.view.id;
});

function useFailoverPool(): void {
  db.prepare('UPDATE app_config SET value = ? WHERE key = ?')
    .run(JSON.stringify({ llm: [FAIL_MID, MID], routing: 'priority' }), 'model_pools');
}

async function request(path: string, body?: unknown, auth = true): Promise<Response> {
  return fetch(`${gatewayBase}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(auth ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe('local-gateway', () => {
  it('缺失或错误密钥返回 OpenAI 兼容 401', async () => {
    const res = await request('/v1/models', undefined, false);
    expect(res.status).toBe(401);
    const body = await res.json() as any;
    expect(body.error.code).toBe('invalid_api_key');
  });

  it('本地反向代理若标记了远端来源，默认拒绝访问', async () => {
    const res = await fetch(`${gatewayBase}/v1/models`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'X-Forwarded-For': '203.0.113.10',
      },
    });
    expect(res.status).toBe(403);
    expect((await res.json() as any).error.code).toBe('gateway_local_only');
  });

  it('模型列表只返回账号可用模型，并包含 auto', async () => {
    const res = await request('/v1/models');
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    const body = await res.json() as any;
    expect(body.data.some((m: any) => m.id === 'auto')).toBe(true);
    expect(body.data.some((m: any) => m.id === MOCK_MODEL_ID)).toBe(true);
  });

  it('密钥模型白名单在请求边界生效', async () => {
    db.prepare('UPDATE gateway_client_key SET allowed_models_json = ? WHERE id = ?')
      .run(JSON.stringify(['other-model']), keyId);
    const res = await request('/v1/chat/completions', {
      model: MOCK_MODEL_ID,
      messages: [{ role: 'user', content: 'ping' }],
      stream: false,
    });
    expect(res.status).toBe(403);
    expect((await res.json() as any).error.code).toBe('model_not_allowed');
  });

  it('客户可查询本密钥可见模型的售价与自身额度用量', async () => {
    upsertGatewayModelPrice(db, {
      platformId: '*', modelId: MOCK_MODEL_ID,
      salePricing: { unit: 'per_1m', currency: 'CNY', input: 10, output: 20, configured: true },
    });
    let res = await request('/v1/pricing');
    expect(res.status).toBe(200);
    const pricing = await res.json() as any;
    const row = pricing.data.find((item: any) => item.modelId === MOCK_MODEL_ID);
    expect(row.offers[0]).toMatchObject({
      platformId: PID,
      source: 'gateway',
      pricing: { currency: 'CNY', input: 10, output: 20 },
    });
    res = await request('/v1/usage');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      object: 'gateway_usage',
      key: { id: keyId, rpmLimit: 100 },
    });
  });

  it('非流式 chat 经统一模型链路返回，并写入网关用量与主费用账本', async () => {
    const res = await request('/v1/chat/completions', {
      model: 'auto',
      messages: [{ role: 'user', content: 'ping' }],
      stream: false,
      max_tokens: 32,
    });
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    const body = await res.json() as any;
    expect(body.choices?.[0]?.message?.content).toBeTruthy();
    const usage = db.prepare('SELECT * FROM gateway_usage WHERE key_id = ?').get(keyId) as any;
    expect(usage).toBeTruthy();
    expect(usage.input_tokens).toBe(MOCK_USAGE.normalized.inputTokens);
    expect(usage.output_tokens).toBe(MOCK_USAGE.normalized.outputTokens);
    expect(db.prepare("SELECT COUNT(*) AS n FROM usage_event WHERE source = 'gateway'").get()).toMatchObject({ n: 1 });
  });

  it('流式 chat 返回标准 SSE，最终包含 usage 与 [DONE]', async () => {
    const res = await request('/v1/chat/completions', {
      model: 'auto',
      messages: [{ role: 'user', content: 'ping' }],
      stream: true,
      max_tokens: 32,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const text = await res.text();
    expect(text).toContain('data: ');
    expect(text).toContain('"usage"');
    expect(text.trim().endsWith('data: [DONE]')).toBe(true);
  });

  it.each([
    ['/v1/chat/completions', {
      model: 'auto', messages: [{ role: 'user', content: 'ping' }], stream: false, max_tokens: 32,
    }],
    ['/v1/responses', {
      model: 'auto', input: 'ping', stream: false, max_output_tokens: 32,
    }],
    ['/v1/messages', {
      model: 'auto', messages: [{ role: 'user', content: 'ping' }], stream: false, max_tokens: 32,
    }],
  ])('%s 非流式在首候选额度耗尽时无感接力', async (path, body) => {
    useFailoverPool();
    const res = await request(path, body);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(res.headers.get('x-yanzhi-model')).toBe(encodeURIComponent(MOCK_MODEL_ID));
    expect(res.headers.get('x-yanzhi-platform')).toBe(encodeURIComponent(PID));
    expect(res.headers.get('x-yanzhi-failovers')).toBe('1');
    const failedHealth = db.prepare(
      "SELECT fail_count, last_error FROM model_health WHERE user_id = 'guest' AND model_id = ?",
    ).get(FAIL_MID) as any;
    expect(failedHealth?.fail_count).toBe(1);
    expect(String(failedHealth?.last_error)).toContain('403');
    const succeededHealth = db.prepare(
      "SELECT fail_count, last_success_at FROM model_health WHERE user_id = 'guest' AND model_id = ?",
    ).get(MID) as any;
    expect(succeededHealth?.fail_count).toBe(0);
    expect(Number(succeededHealth?.last_success_at)).toBeGreaterThan(0);
    const usage = db.prepare('SELECT * FROM gateway_usage WHERE key_id = ?').get(keyId) as any;
    expect(usage).toMatchObject({ platform_id: PID, model_id: MOCK_MODEL_ID, status: 'ok' });
  });

  it.each([
    ['/v1/chat/completions', {
      model: 'auto', messages: [{ role: 'user', content: 'ping' }], stream: true, max_tokens: 32,
    }],
    ['/v1/responses', {
      model: 'auto', input: 'ping', stream: true, max_output_tokens: 32,
    }],
    ['/v1/messages', {
      model: 'auto', messages: [{ role: 'user', content: 'ping' }], stream: true, max_tokens: 32,
    }],
  ])('%s 流式在首包前完成接力，外部看不到首个候选的 403', async (path, body) => {
    useFailoverPool();
    const res = await request(path, body);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(res.headers.get('x-yanzhi-model')).toBe(encodeURIComponent(MOCK_MODEL_ID));
    expect(res.headers.get('x-yanzhi-failovers')).toBe('1');
    const text = await res.text();
    expect(text.length).toBeGreaterThan(0);
    expect(text).not.toContain('quota_exhausted');
    expect(db.prepare(
      "SELECT COUNT(*) AS n FROM gateway_usage WHERE key_id = ? AND status = 'ok'",
    ).get(keyId)).toMatchObject({ n: 1 });
  });

  it('Chat Completions 工具调用保持 OpenAI tool_calls 形状', async () => {
    const res = await request('/v1/chat/completions', {
      model: 'auto',
      messages: [{ role: 'user', content: '现在几点？' }],
      tools: [{
        type: 'function',
        function: {
          name: 'get_time',
          description: '获取时间',
          parameters: { type: 'object', properties: { tz: { type: 'string' } } },
        },
      }],
      stream: false,
    });
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.choices[0].message.tool_calls[0].function.name).toBe('get_time');
  });

  it('OpenAI Responses 非流式返回 output_text 与 response usage', async () => {
    const res = await request('/v1/responses', {
      model: 'auto',
      input: 'ping',
      max_output_tokens: 32,
      stream: false,
    });
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.object).toBe('response');
    expect(body.output[0].content[0].text).toBeTruthy();
    expect(body.usage.input_tokens).toBe(MOCK_USAGE.normalized.inputTokens);
  });

  it('OpenAI Responses 流式输出标准事件', async () => {
    const res = await request('/v1/responses', {
      model: 'auto',
      input: 'ping',
      max_output_tokens: 32,
      stream: true,
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('event: response.created');
    expect(text).toContain('event: response.output_text.delta');
    expect(text).toContain('event: response.completed');
  });

  it('OpenAI Responses 工具调用转换为 function_call output item', async () => {
    const res = await request('/v1/responses', {
      model: 'auto',
      input: '现在几点？',
      tools: [{
        type: 'function',
        name: 'get_time',
        description: '获取时间',
        parameters: { type: 'object', properties: { tz: { type: 'string' } } },
      }],
      stream: false,
    });
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    const item = body.output.find((entry: any) => entry.type === 'function_call');
    expect(item?.name).toBe('get_time');
  });

  it('Anthropic Messages 非流式返回 content blocks 与 Anthropic usage', async () => {
    const res = await request('/v1/messages', {
      model: 'auto',
      max_tokens: 32,
      messages: [{ role: 'user', content: 'ping' }],
      stream: false,
    });
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.type).toBe('message');
    expect(body.content[0].type).toBe('text');
    expect(body.usage.input_tokens).toBe(MOCK_USAGE.normalized.inputTokens);
  });

  it('Anthropic Messages 流式输出标准事件', async () => {
    const res = await request('/v1/messages', {
      model: 'auto',
      max_tokens: 32,
      messages: [{ role: 'user', content: 'ping' }],
      stream: true,
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('event: message_start');
    expect(text).toContain('event: content_block_delta');
    expect(text).toContain('event: message_stop');
  });

  it('Anthropic Messages 工具调用转换为 tool_use block', async () => {
    const res = await request('/v1/messages', {
      model: 'auto',
      max_tokens: 32,
      messages: [{ role: 'user', content: '现在几点？' }],
      tools: [{
        name: 'get_time',
        description: '获取时间',
        input_schema: { type: 'object', properties: { tz: { type: 'string' } } },
      }],
      stream: false,
    });
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    const block = body.content.find((entry: any) => entry.type === 'tool_use');
    expect(block?.name).toBe('get_time');
  });

  it('Embeddings 返回 OpenAI embeddings 形状并记录网关用量', async () => {
    const res = await request('/v1/embeddings', {
      model: EMBED_API_ID,
      input: ['one'],
    });
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.object).toBe('list');
    expect(body.data).toHaveLength(1);
    expect(body.data[0].embedding.length).toBeGreaterThan(0);
    const usage = db.prepare("SELECT * FROM gateway_usage WHERE protocol = 'openai-embeddings'").get() as any;
    expect(usage).toBeTruthy();
  });

  it('每日 token 上限在请求上游前拦截', async () => {
    db.prepare(`
      INSERT INTO gateway_usage
        (id, key_id, user_id, request_id, protocol, status, input_tokens, output_tokens, cost_cny, created_at)
      VALUES ('u_used', ?, 'guest', 'r0', 'openai-chat', 'ok', 100, 1, 0, ?)
    `).run(keyId, Date.now());
    db.prepare('UPDATE gateway_client_key SET daily_token_limit = 100 WHERE id = ?').run(keyId);
    const res = await request('/v1/chat/completions', {
      model: 'auto',
      messages: [{ role: 'user', content: 'ping' }],
      stream: false,
    });
    expect(res.status).toBe(429);
    expect((await res.json() as any).error.code).toBe('daily_token_limit');
  });

  it('API 客户按客户售价扣款、按上游成本记账，冻结在成功后归零', async () => {
    db.prepare('UPDATE model SET pricing_json = ? WHERE id = ?').run(JSON.stringify({
      unit: 'per_1m', currency: 'CNY', input: 1, output: 2, configured: true,
    }), MID);
    upsertGatewayModelPrice(db, {
      platformId: '*', modelId: MOCK_MODEL_ID,
      salePricing: { unit: 'per_1m', currency: 'CNY', input: 10, output: 20, configured: true },
    });
    const account = createGatewayAccount(db, 'guest', { name: '计费客户', balanceCny: 2 });
    const created = createGatewayClientKey(db, 'guest', {
      accountId: account.id, name: '计费密钥', rpmLimit: 100,
    });
    apiKey = created.key;
    keyId = created.view.id;

    const res = await request('/v1/chat/completions', {
      model: MOCK_MODEL_ID,
      messages: [{ role: 'user', content: 'ping' }],
      stream: false,
      max_tokens: 32,
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const usage = db.prepare('SELECT * FROM gateway_usage WHERE key_id = ?').get(keyId) as any;
    expect(usage.cost_cny).toBeGreaterThan(usage.upstream_cost_cny);
    expect(usage.account_id).toBe(account.id);
    const after = getGatewayAccount(db, account.id)!;
    expect(after.reservedCny).toBe(0);
    expect(after.balanceCny).toBeCloseTo(2 - usage.cost_cny, 8);
    expect(after.totalSpentCny).toBeCloseTo(usage.cost_cny, 8);
    expect(db.prepare("SELECT status FROM gateway_reservation WHERE account_id = ?").get(account.id))
      .toMatchObject({ status: 'settled' });
  });

  it('余额不足和未配置客户售价都在请求上游前返回 402', async () => {
    const empty = createGatewayAccount(db, 'guest', { name: '零余额', balanceCny: 0 });
    const emptyKey = createGatewayClientKey(db, 'guest', {
      accountId: empty.id, name: '零余额密钥', rpmLimit: 100,
    });
    apiKey = emptyKey.key;
    upsertGatewayModelPrice(db, {
      platformId: '*', modelId: MOCK_MODEL_ID,
      salePricing: { unit: 'per_1m', currency: 'CNY', input: 10, output: 20, configured: true },
    });
    let res = await request('/v1/chat/completions', {
      model: MOCK_MODEL_ID, messages: [{ role: 'user', content: 'ping' }], max_tokens: 32,
    });
    expect(res.status).toBe(402);
    expect((await res.json() as any).error.code).toBe('insufficient_balance');

    db.prepare('DELETE FROM gateway_model_price').run();
    db.prepare('UPDATE gateway_account SET balance_cny = 5 WHERE id = ?').run(empty.id);
    db.prepare('UPDATE model SET pricing_json = NULL WHERE id = ?').run(MID);
    res = await request('/v1/chat/completions', {
      model: MOCK_MODEL_ID, messages: [{ role: 'user', content: 'ping' }], max_tokens: 32,
    });
    expect(res.status).toBe(402);
    expect((await res.json() as any).error.code).toBe('model_price_not_configured');
  });

  it('上游失败不扣客户余额并释放冻结', async () => {
    upsertGatewayModelPrice(db, {
      platformId: '*', modelId: 'quota-exhausted-model',
      salePricing: { unit: 'per_1m', currency: 'CNY', input: 10, output: 20, configured: true },
    });
    const account = createGatewayAccount(db, 'guest', { name: '失败释放', balanceCny: 1 });
    const created = createGatewayClientKey(db, 'guest', {
      accountId: account.id, name: '失败密钥', allowedModels: ['quota-exhausted-model'], rpmLimit: 100,
    });
    apiKey = created.key;
    keyId = created.view.id;
    const res = await request('/v1/chat/completions', {
      model: 'quota-exhausted-model',
      messages: [{ role: 'user', content: 'ping' }],
      max_tokens: 32,
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(getGatewayAccount(db, account.id)).toMatchObject({
      balanceCny: 1, reservedCny: 0, totalSpentCny: 0, availableCny: 1,
    });
    expect(db.prepare('SELECT status FROM gateway_reservation WHERE account_id = ?').get(account.id))
      .toMatchObject({ status: 'released' });
  });
});
