import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'node:http';
import { setPlatformAdapter } from '@yan-zhi/core';
import { db } from '../src/db.js';
import mediaGatewayRouter from '../src/routes/gateway-media.js';
import { nodeAdapter } from '../src/node-adapter.js';
import { createGatewayAccount, getGatewayAccount } from '../src/services/gateway-accounts.js';
import { createGatewayClientKey } from '../src/services/gateway-client-keys.js';
import { upsertGatewayModelPrice } from '../src/services/gateway-pricing.js';
import { nodeAdapter } from '../src/node-adapter.js';
import { setPlatformAdapter } from '@yan-zhi/core';

const PID = 'p_gateway_media_test';
const MODELS = {
  image: ['m_media_image', 'image-test'],
  video: ['m_media_video', 'video-test'],
  rerank: ['m_media_rerank', 'rerank-test'],
  audio: ['m_media_audio', 'tts-test'],
} as const;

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
  setPlatformAdapter(nodeAdapter);
  const mock = express();
  mock.use(express.json());
  mock.post('/v1/images/generations', (_req, res) => res.json({ data: [{ url: 'https://example.test/image.png' }] }));
  mock.post('/v1/videos', (req, res) => res.json({ id: 'video-task-1', status: 'queued', seconds: req.body.seconds }));
  mock.post('/v1/rerank', (_req, res) => res.json({
    results: [{ index: 0, relevance_score: 0.9 }],
    usage: { total_tokens: 100 },
  }));
  mock.post('/v1/audio/speech', (_req, res) => {
    res.setHeader('Content-Type', 'audio/mpeg');
    res.send(Buffer.from('fake-mp3'));
  });
  mock.post('/v1/audio/transcriptions', (_req, res) => res.json({ text: 'transcribed' }));
  mock.post('/v1/audio/translations', (_req, res) => res.json({ text: 'translated' }));
  upstream = createServer(mock);
  await listen(upstream);
  const upstreamBase = `http://127.0.0.1:${(upstream.address() as any).port}`;

  const app = express();
  app.use(express.json());
  app.use('/gateway', mediaGatewayRouter);
  gateway = createServer(app);
  await listen(gateway);
  base = `http://127.0.0.1:${(gateway.address() as any).port}/gateway`;

  db.prepare("INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES ('guest','guest','x',?)")
    .run(Date.now());
  db.prepare(`
    INSERT INTO platform (id, user_id, name, protocol, api_url, api_key_enc, created_at, llm_enabled)
    VALUES (?, 'guest', '媒体网关测试', 'openai', ?, 'sk-test', ?, 1)
  `).run(PID, upstreamBase, Date.now());
  for (const [type, [id, modelId]] of Object.entries(MODELS)) {
    db.prepare(`
      INSERT INTO model
        (id, platform_id, user_id, model_id, alias, type, context_window, capabilities_json,
         enabled, visible, created_at)
      VALUES (?, ?, 'guest', ?, ?, ?, 32768, '[]', 1, 1, ?)
    `).run(id, PID, modelId, modelId, type, Date.now());
  }
});

afterAll(async () => {
  await new Promise<void>((resolve) => gateway.close(() => resolve()));
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
  for (const [id] of Object.values(MODELS)) db.prepare('DELETE FROM model WHERE id = ?').run(id);
  db.prepare('DELETE FROM platform WHERE id = ?').run(PID);
});

beforeEach(() => {
  db.prepare('DELETE FROM gateway_usage').run();
  db.prepare('DELETE FROM gateway_rate_bucket').run();
  db.prepare('DELETE FROM gateway_reservation').run();
  db.prepare('DELETE FROM gateway_account_entry').run();
  db.prepare('DELETE FROM gateway_client_key').run();
  db.prepare("DELETE FROM gateway_account WHERE name = '媒体测试客户'").run();
  db.prepare("DELETE FROM gateway_model_price WHERE model_id LIKE '%-test'").run();

  const account = createGatewayAccount(db, 'guest', { name: '媒体测试客户', balanceCny: 10 });
  accountId = account.id;
  const key = createGatewayClientKey(db, 'guest', { accountId, name: 'media-key', rpmLimit: 100 });
  apiKey = key.key;

  const insertPrice = (modelId: string, sale: Record<string, unknown>, cost = sale) => {
    upsertGatewayModelPrice(db, { platformId: PID, modelId, salePricing: sale, costPricing: cost });
  };
  insertPrice('image-test', { unit: 'per_1m', currency: 'CNY', input: 0, output: 0, perImage: 0.5, configured: true });
  insertPrice('video-test', { unit: 'per_1m', currency: 'CNY', input: 0, output: 0, perVideoSecond: 0.1, configured: true });
  insertPrice('rerank-test', { unit: 'per_1m', currency: 'CNY', input: 1, output: 0, configured: true });
  insertPrice('tts-test', { unit: 'per_1m', currency: 'CNY', input: 0, output: 0, perRequest: 0.2, configured: true });
});

async function call(path: string, body: unknown): Promise<Response> {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
  });
}

async function upload(path: string): Promise<Response> {
  const form = new FormData();
  form.append('model', 'tts-test');
  form.append('file', new Blob(['fake-audio'], { type: 'audio/mpeg' }), 'audio.mp3');
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
}

describe('统一网关媒体与扩展接口', () => {
  it('图片、视频、Rerank、语音共用客户令牌并按各自价格扣款', async () => {
    let res = await call('/v1/images/generations', { model: 'image-test', prompt: 'cat', n: 2 });
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await res.json()).data[0].url).toContain('image.png');

    res = await call('/v1/videos', { model: 'video-test', prompt: 'cat', seconds: 5 });
    expect(res.status).toBe(200);
    expect((await res.json()).id).toBe('video-task-1');

    res = await call('/v1/rerank', { model: 'rerank-test', query: 'q', documents: ['a', 'b'] });
    expect(res.status).toBe(200);
    expect((await res.json()).results[0].relevance_score).toBe(0.9);

    res = await call('/v1/audio/speech', { model: 'tts-test', input: 'hello', voice: 'alloy' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('audio/mpeg');
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('fake-mp3');

    res = await upload('/v1/audio/transcriptions');
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await res.json()).text).toBe('transcribed');
    res = await upload('/v1/audio/translations');
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await res.json()).text).toBe('translated');

    const rows = db.prepare('SELECT protocol, cost_cny FROM gateway_usage ORDER BY created_at').all() as any[];
    const costs = Object.fromEntries(rows.map((row) => [row.protocol, Number(row.cost_cny)]));
    expect(costs['openai-images']).toBeCloseTo(1, 8);
    expect(costs['openai-videos']).toBeCloseTo(0.5, 8);
    expect(costs['openai-rerank']).toBeCloseTo(0.0001, 8);
    expect(costs['openai-audio-speech']).toBeCloseTo(0.2, 8);
    expect(costs['openai-audio-transcriptions']).toBeCloseTo(0.2, 8);
    expect(costs['openai-audio-translations']).toBeCloseTo(0.2, 8);
    expect(getGatewayAccount(db, accountId)).toMatchObject({ reservedCny: 0, totalSpentCny: expect.any(Number) });
    expect(getGatewayAccount(db, accountId)!.balanceCny).toBeCloseTo(7.8999, 6);
  });
});
