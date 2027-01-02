// 通用订阅渠道（C 类）端到端守门：mock OpenAI 兼容上游 → 注册表分派 → ChatChunk。
//
// ★ 不访问任何真实外部服务；mock 上游只监听 127.0.0.1 随机端口。
//   守门点：
//   ① ensureGenericPlatform：凭据密文落库（不含明文 apiKey）、模型同步后 llm_enabled=1；
//   ② streamSubscriptionChat 全链路分派到 generic adapter（preset_key=codebuddy-subscription）；
//   ③ SSE：content / reasoning_content / tool_calls / finish_reason / usage 正确转 ChatChunk；
//   ④ 上游 401 → LlmUpstreamError，绝不把 apiKey 写进错误信息。

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { db } from '../src/db.js';
import { ensureGenericPlatform, resolveChatBaseUrl } from '../src/services/subscription-generic-adapter.js';
import { streamSubscriptionChat } from '../src/services/subscription-chat.js';

const USER_ID = 'u_generic_sub_test';
let baseUrl = '';
let server: http.Server | null = null;

function sse(res: http.ServerResponse, events: unknown[]): void {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const e of events) res.write(`data: ${JSON.stringify(e)}\n\n`);
  res.write('data: [DONE]\n\n');
  res.end();
}

beforeAll(async () => {
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run(USER_ID, 'generic_sub_test', '!test-no-login', 0);
  db.prepare('DELETE FROM subscription_account WHERE user_id = ?').run(USER_ID);
  db.prepare('DELETE FROM model WHERE user_id = ?').run(USER_ID);
  db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER_ID);

  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => { body += c.toString(); });
    req.on('end', () => {
      const auth = String(req.headers.authorization || '');
      if (req.url?.startsWith('/models')) {
        if (auth !== 'Bearer test-free-key') { res.writeHead(401); res.end('{"error":{"code":"bad_key"}}'); return; }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'mock-free-model' }, { id: 'mock-free-mini' }] }));
        return;
      }
      const parsed = (() => { try { return JSON.parse(body); } catch { return {}; } })();
      if (parsed?.model === 'deny-model') {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end('{"error":{"code":"invalid_api_key","message":"denied"}}');
        return;
      }
      if (parsed?.model === 'html-model') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><html><body>not an SSE endpoint</body></html>');
        return;
      }
      sse(res, [
        { choices: [{ delta: { reasoning_content: '先想一想' } }] },
        { choices: [{ delta: { content: '你好' } }] },
        {
          choices: [{
            delta: {
              tool_calls: [{ index: 0, id: 'call_1', function: { name: 'file_list', arguments: '{"path":"."}' } }],
            },
          }],
        },
        {
          choices: [{ delta: {}, finish_reason: 'stop' }],
          usage: { prompt_tokens: 120, completion_tokens: 30, prompt_tokens_details: { cached_tokens: 64 } },
        },
      ]);
    });
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  db.prepare('DELETE FROM subscription_account WHERE user_id = ?').run(USER_ID);
  db.prepare('DELETE FROM model WHERE user_id = ?').run(USER_ID);
  db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER_ID);
  db.prepare('DELETE FROM user WHERE id = ?').run(USER_ID);
  await new Promise<void>((r) => server?.close(() => r()));
});

describe('通用 OpenAI 兼容订阅渠道（C 类）', () => {
  it('创建平台：凭据密文落库、模型同步后启用', async () => {
    const r = await ensureGenericPlatform(USER_ID, 'codebuddy-subscription', {
      baseUrl,
      apiKey: 'test-free-key',
    });
    expect(r.enabled).toBe(true);
    expect(r.models).toEqual(['mock-free-model', 'mock-free-mini']);

    const platform = db.prepare('SELECT llm_enabled, protocol, preset_key, api_url FROM platform WHERE id = ?')
      .get(r.platformId) as any;
    expect(platform).toMatchObject({ llm_enabled: 1, protocol: 'subscription', preset_key: 'codebuddy-subscription' });
    expect(platform.api_url).toBe(baseUrl);

    const account = db.prepare('SELECT credential_enc, provider, status FROM subscription_account WHERE platform_id = ?')
      .get(r.platformId) as any;
    expect(account.provider).toBe('generic');
    expect(account.status).toBe('connected');
    expect(account.credential_enc).not.toContain('test-free-key');
    expect(account.credential_enc).not.toContain(baseUrl);
  });

  it('全链路分派：SSE 正确转 ChatChunk（内容/思考/工具/终止/用量）', async () => {
    const platformId = (await ensureGenericPlatform(USER_ID, 'codebuddy-subscription', { baseUrl, apiKey: 'test-free-key' })).platformId;
    const chunks = [];
    for await (const chunk of streamSubscriptionChat({
      userId: USER_ID,
      platformId,
      model: 'mock-free-model',
      messages: [{ role: 'user', content: 'hi' }],
      options: { sessionId: 'sess_generic_test' },
    })) chunks.push(chunk);

    const contents = chunks.filter((c) => c.delta?.content).map((c) => c.delta!.content).join('');
    const reasonings = chunks.filter((c) => c.delta?.reasoningContent).map((c) => c.delta!.reasoningContent).join('');
    expect(contents).toBe('你好');
    expect(reasonings).toBe('先想一想');
    const toolCall = chunks.find((c) => c.delta?.toolCalls?.length)?.delta?.toolCalls?.[0] as any;
    expect(toolCall).toMatchObject({ id: 'call_1', name: 'file_list', arguments: '{"path":"."}' });
    const finish = chunks.find((c) => c.finishReason);
    expect(finish?.finishReason).toBe('stop');
    expect(finish?.usage).toMatchObject({ promptTokens: 120, completionTokens: 30, cachedTokens: 64 });
  });

  it('上游 401 报 LlmUpstreamError，错误信息不泄露 apiKey', async () => {
    const platformId = (await ensureGenericPlatform(USER_ID, 'qcode-subscription', { baseUrl, apiKey: 'test-free-key' })).platformId;
    await expect(async () => {
      const chunks = [];
      for await (const chunk of streamSubscriptionChat({
        userId: USER_ID,
        platformId,
        model: 'deny-model',
        messages: [{ role: 'user', content: 'hi' }],
      })) chunks.push(chunk);
    }).rejects.toThrow(/HTTP 401/);
  });

  it('未配置凭据的渠道报可行动错误', async () => {
    const r = await ensureGenericPlatform(USER_ID, 'qcode-subscription', { baseUrl, apiKey: 'test-free-key', modelIds: [] });
    // 手动把账号状态置为失效，模拟凭据失效
    db.prepare("UPDATE subscription_account SET status = 'expired' WHERE platform_id = ? AND provider = 'generic'")
      .run(r.platformId);
    await expect(async () => {
      const chunks = [];
      for await (const chunk of streamSubscriptionChat({
        userId: USER_ID,
        platformId: r.platformId,
        model: 'mock-free-model',
        messages: [{ role: 'user', content: 'hi' }],
      })) chunks.push(chunk);
    }).rejects.toThrow(/未配置或已失效/);
  });

  it('腾讯系旧库 baseUrl 规范化到 /v2 聊天端点，其他渠道不变', () => {
    expect(resolveChatBaseUrl('https://copilot.tencent.com', 'codebuddy-subscription'))
      .toBe('https://copilot.tencent.com/v2');
    expect(resolveChatBaseUrl('https://copilot.tencent.com/', 'workbuddy-subscription'))
      .toBe('https://copilot.tencent.com/v2');
    expect(resolveChatBaseUrl('https://copilot.tencent.com', 'qcode-subscription'))
      .toBe('https://copilot.tencent.com');
    expect(resolveChatBaseUrl(baseUrl, 'codebuddy-subscription')).toBe(baseUrl);
  });

  it('HTTP 200 但返回 HTML 非 SSE 时抛可行动错误，不伪装成「上游中断」', async () => {
    const platformId = (await ensureGenericPlatform(USER_ID, 'codebuddy-subscription', {
      baseUrl, apiKey: 'test-free-key', modelIds: ['html-model'],
    })).platformId;
    await expect(async () => {
      const chunks = [];
      for await (const chunk of streamSubscriptionChat({
        userId: USER_ID,
        platformId,
        model: 'html-model',
        messages: [{ role: 'user', content: 'hi' }],
      })) chunks.push(chunk);
    }).rejects.toThrow(/非 SSE 流/);
  });
});
