/**
 * 平台编辑弹窗内的两条连通性测试路径：
 *   · 单 Token 测试必须按平台 base 解析版本段，不能硬编码 /v1/models；
 *   · 编辑已有平台时没有明文 Key，preview-models 必须回退已保存 Token 池。
 *
 * 讯飞星辰 MaaS 的 base 本身带 /v2：错误拼成 /v2/v1/models 时 Kong 返回
 * 404 {"message":"no Route matched with those values"}，看起来像“外面正常里面坏”。
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { db } from '../src/db.js';
import platformsRouter from '../src/routes/platforms.js';
import llmProxyRouter from '../src/routes/llm-proxy.js';

const PID = 'p-edit-connectivity-test';
const KID = 'k-edit-connectivity-test';
const TOKEN = 'ak-v2-test-token';

let upstream: Server | null = null;
let server: Server | null = null;
let base = '';
let upstreamBase = '';
let seen: Array<{ url: string; authorization: string; apiKey: string }> = [];

async function listen(app: express.Express): Promise<{ server: Server; base: string }> {
  const instance = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return {
    server: instance,
    base: `http://127.0.0.1:${(instance.address() as AddressInfo).port}`,
  };
}

beforeAll(async () => {
  const upstreamApp = express();
  upstreamApp.get('*', (req, res) => {
    seen.push({
      url: req.originalUrl,
      authorization: String(req.headers.authorization || ''),
      apiKey: String(req.headers['x-api-key'] || ''),
    });
    if (req.originalUrl !== '/v2/models') {
      res.status(404).json({ message: 'no Route matched with those values' });
      return;
    }
    if (req.headers.authorization === 'Bearer ak-forbidden') {
      res.status(403).json({ message: 'token 无模型列表权限' });
      return;
    }
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }
    res.json({ object: 'list', data: [{ id: 'spark-test-model' }] });
  });
  const upstreamStarted = await listen(upstreamApp);
  upstream = upstreamStarted.server;
  upstreamBase = upstreamStarted.base;

  const app = express();
  app.use(express.json());
  app.use('/api/platforms', platformsRouter);
  app.use('/api/llm', llmProxyRouter);
  const started = await listen(app);
  server = started.server;
  base = started.base;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server!.close(() => resolve()));
  await new Promise<void>((resolve) => upstream!.close(() => resolve()));
});

beforeEach(() => {
  seen = [];
  db.prepare('DELETE FROM platform_api_key WHERE platform_id = ?').run(PID);
  db.prepare('DELETE FROM platform WHERE id = ?').run(PID);
  db.prepare(
    `INSERT INTO platform
      (id, user_id, name, protocol, api_url, api_key_enc, headers_json, status, is_builtin, preset_key, pause_min_ms, pause_max_ms, created_at)
     VALUES (?, 'guest', '测试 /v2 平台', 'openai', ?, '', '{}', 1, 0, NULL, 0, 0, ?)`,
  ).run(PID, `${upstreamBase}/v2`, Date.now());
  db.prepare(
    `INSERT INTO platform_api_key
      (id, platform_id, user_id, api_key, label, fail_count, enabled, created_at)
     VALUES (?, ?, 'guest', ?, '默认Key', 0, 1, ?)`,
  ).run(KID, PID, TOKEN, Date.now());
});

describe('平台编辑弹窗连通性测试', () => {
  it('单 Token 测试按 base 拼 /v2/models，不再误拼 /v2/v1/models', async () => {
    const res = await fetch(`${base}/api/platforms/keys/${KID}/test`, { method: 'POST' });
    const json = await res.json() as any;

    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(seen).toEqual([{ url: '/v2/models', authorization: `Bearer ${TOKEN}`, apiKey: '' }]);
  });

  it('编辑已有平台的 preview-models 在无明文 Key 时回退 Token 池', async () => {
    const res = await fetch(`${base}/api/llm/preview-models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiUrl: `${upstreamBase}/v2`, apiKey: '', platformId: PID }),
    });
    const json = await res.json() as any;

    expect(res.status).toBe(200);
    expect(json.data?.[0]?.id).toBe('spark-test-model');
    expect(seen).toEqual([{ url: '/v2/models', authorization: `Bearer ${TOKEN}`, apiKey: '' }]);
  });

  it('新增平台时显式传入的 Key 仍然生效', async () => {
    const explicit = 'ak-explicit-preview-token';
    const res = await fetch(`${base}/api/llm/preview-models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiUrl: `${upstreamBase}/v2`, apiKey: explicit }),
    });

    expect(res.status).toBe(401);
    expect(seen).toEqual([{ url: '/v2/models', authorization: `Bearer ${explicit}`, apiKey: '' }]);
  });

  it('表单里尚未保存的协议用于 preview-models 鉴权头（选 Anthropic 就发 x-api-key）', async () => {
    const explicit = 'ak-form-anthropic';
    const res = await fetch(`${base}/api/llm/preview-models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiUrl: `${upstreamBase}/v2`, apiKey: explicit, platformId: PID, protocol: 'anthropic' }),
    });

    expect(res.status).toBe(401);
    expect(seen).toEqual([{ url: '/v2/models', authorization: '', apiKey: explicit }]);
  });

  it('上游 403 的具体原因透出，不再伪装成本地登录/授权失败', async () => {
    const res = await fetch(`${base}/api/llm/preview-models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiUrl: `${upstreamBase}/v2`, apiKey: 'ak-forbidden', platformId: PID }),
    });
    const json = await res.json() as any;

    expect(res.status).toBe(403);
    expect(json.error).toContain('上游模型平台返回 403');
    expect(json.error).toContain('token 无模型列表权限');
  });
});
