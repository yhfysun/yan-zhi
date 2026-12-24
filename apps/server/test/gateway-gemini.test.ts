import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'node:http';
import { setPlatformAdapter } from '@yan-zhi/core';
import { db } from '../src/db.js';
import { nodeAdapter } from '../src/node-adapter.js';
import gatewayGeminiRouter from '../src/routes/gateway-gemini.js';
import { createGatewayAccount, getGatewayAccount } from '../src/services/gateway-accounts.js';
import { createGatewayClientKey } from '../src/services/gateway-client-keys.js';
import { upsertGatewayModelPrice } from '../src/services/gateway-pricing.js';

const PID = 'p_gateway_gemini_test';
const MID = 'm_gateway_gemini_test';
const MODEL = 'gemini-2.5-pro';

let upstream: Server;
let gateway: Server;
let base = '';
let apiKey = '';
let accountId = '';

function listen(server: Server): Promise<void> {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
}

beforeAll(async () => {
  setPlatformAdapter(nodeAdapter);
  const mock = express();
  mock.use(express.json());
  mock.get('/v1beta/models', (req, res) => {
    expect(req.headers['x-goog-api-key']).toBe('gm-upstream-key');
    res.json({ models: [{ name: `models/${MODEL}`, supportedGenerationMethods: ['generateContent'] }] });
  });
  mock.post(`/v1beta/models/${MODEL}\\:generateContent`, (req, res) => {
    expect(req.headers['x-goog-api-key']).toBe('gm-upstream-key');
    expect(req.body.contents[0].parts[0].text).toBe('你好');
    res.json({
      candidates: [{ content: { role: 'model', parts: [{ text: '你好呀' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount: 120 },
    });
  });
  mock.post(`/v1beta/models/${MODEL}\\:streamGenerateContent`, (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: '你' }] } }] })}\n\n`);
    res.write(`data: ${JSON.stringify({
      candidates: [{ content: { parts: [{ text: '好' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 },
    })}\n\n`);
    res.end();
  });
  upstream = createServer(mock);
  await listen(upstream);
  const upstreamBase = `http://127.0.0.1:${(upstream.address() as any).port}`;

  const app = express();
  app.use(express.json());
  app.use('/gateway', gatewayGeminiRouter);
  gateway = createServer(app);
  await listen(gateway);
  base = `http://127.0.0.1:${(gateway.address() as any).port}/gateway`;

  db.prepare("INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES ('guest','guest','x',?)")
    .run(Date.now());
  db.prepare(`
    INSERT INTO platform (id, user_id, name, protocol, api_url, api_key_enc, created_at, llm_enabled)
    VALUES (?, 'guest', 'Gemini 原生测试', 'gemini', ?, 'gm-upstream-key', ?, 1)
  `).run(PID, upstreamBase, Date.now());
  db.prepare(`
    INSERT INTO model
      (id, platform_id, user_id, model_id, alias, type, context_window, capabilities_json,
       enabled, visible, created_at)
    VALUES (?, ?, 'guest', ?, 'Gemini Test', 'llm', 1048576, '["reasoning"]', 1, 1, ?)
  `).run(MID, PID, MODEL, Date.now());
});

afterAll(async () => {
  await new Promise<void>((resolve) => gateway.close(() => resolve()));
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
  db.prepare('DELETE FROM model WHERE id = ?').run(MID);
  db.prepare('DELETE FROM platform WHERE id = ?').run(PID);
});

beforeEach(() => {
  db.prepare('DELETE FROM gateway_usage').run();
  db.prepare('DELETE FROM gateway_rate_bucket').run();
  db.prepare('DELETE FROM gateway_reservation').run();
  db.prepare('DELETE FROM gateway_account_entry').run();
  db.prepare('DELETE FROM gateway_client_key').run();
  db.prepare("DELETE FROM gateway_account WHERE name = 'Gemini 测试客户'").run();
  db.prepare('DELETE FROM gateway_model_price WHERE platform_id = ?').run(PID);
  const account = createGatewayAccount(db, 'guest', { name: 'Gemini 测试客户', balanceCny: 10 });
  accountId = account.id;
  const key = createGatewayClientKey(db, 'guest', {
    accountId, name: 'gemini-key', allowedModels: [MODEL], rpmLimit: 100,
  });
  apiKey = key.key;
  upsertGatewayModelPrice(db, {
    platformId: PID, modelId: MODEL,
    salePricing: { unit: 'per_1m', currency: 'CNY', input: 1, output: 2, configured: true },
    costPricing: { unit: 'per_1m', currency: 'CNY', input: 0.5, output: 1, configured: true },
  });
});

function headers(extra: Record<string, string> = {}): Record<string, string> {
  return { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey, ...extra };
}

describe('统一网关 Gemini v1beta 原生入口', () => {
  it('模型列表、非流式和流式 generateContent 均可用，并进入同一余额账本', async () => {
    let res = await fetch(`${base}/v1beta/models`, { headers: headers() });
    expect(res.status).toBe(200);
    const models = await res.json() as any;
    expect(models.models[0]).toMatchObject({
      name: `models/${MODEL}`,
      supportedGenerationMethods: expect.arrayContaining(['generateContent', 'streamGenerateContent']),
    });

    res = await fetch(`${base}/v1beta/models/${encodeURIComponent(MODEL)}:generateContent`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: '你好' }] }] }),
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const body = await res.json() as any;
    expect(body.candidates[0].content.parts[0].text).toBe('你好呀');
    expect(body.usageMetadata.totalTokenCount).toBe(120);

    res = await fetch(`${base}/v1beta/models/${encodeURIComponent(MODEL)}:streamGenerateContent?alt=sse`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: '你好' }] }] }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const sse = await res.text();
    expect(sse).toContain('"text":"你"');
    expect(sse).toContain('"finishReason":"STOP"');
    expect(sse).toContain('"usageMetadata"');

    const rows = db.prepare('SELECT cost_cny, upstream_cost_cny FROM gateway_usage ORDER BY created_at').all() as any[];
    expect(rows).toHaveLength(2);
    expect(rows[0].cost_cny).toBeCloseTo(0.00014, 8);
    expect(rows[0].upstream_cost_cny).toBeCloseTo(0.00007, 8);
    expect(getGatewayAccount(db, accountId)!.reservedCny).toBe(0);
    expect(getGatewayAccount(db, accountId)!.balanceCny).toBeCloseTo(9.99972, 7);
  });

  it('支持 query key 鉴权与 countTokens 本地估算', async () => {
    const res = await fetch(`${base}/v1beta/models/${encodeURIComponent(MODEL)}:countTokens?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hello world' }] }] }),
    });
    expect(res.status).toBe(200);
    expect((await res.json() as any).totalTokens).toBeGreaterThan(0);
  });
});
