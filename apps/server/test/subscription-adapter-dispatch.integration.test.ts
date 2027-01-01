// 订阅 adapter 真实分派守门（2027-01-01）。
//
// ★ 根因回归：1fecde0c 曾把 subscription-chat.ts 回退成 Codex 专属硬编码，
//   导致注册表里已接入的 C 类 / Trae 渠道建平台、同步模型后调用仍报「暂不支持」。
//   本测试用本地 SSE mock 真实跑通非 Codex 渠道，确认分派层按 registry 路由。

import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import { streamSubscriptionChat } from '../src/services/subscription-chat.js';
import { ensureGenericPlatform } from '../src/services/subscription-generic-adapter.js';

const USER_ID = 'u_sub_dispatch_integration';
let server: Server;
let baseUrl = '';
let platformId = '';
let seenAuth = '';

describe('订阅统一分派 · 非 Codex 渠道真实可达', () => {
  beforeAll(async () => {
    db.prepare(
      'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
    ).run(USER_ID, 'sub_dispatch_integration', '!test-no-login', 0);
    db.prepare('DELETE FROM subscription_account WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM model WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER_ID);

    server = createServer((req, res) => {
      seenAuth = String(req.headers.authorization || '');
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"choices":[{"delta":{"content":"from-workbuddy"}}]}\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;

    const ensured = await ensureGenericPlatform(USER_ID, 'workbuddy-subscription', {
      baseUrl, apiKey: 'dispatch-test-key',
    });
    platformId = ensured.platformId;
    db.prepare('UPDATE platform SET llm_enabled = 1 WHERE id = ? AND user_id = ?').run(platformId, USER_ID);
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    db.prepare('DELETE FROM subscription_account WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM model WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM user WHERE id = ?').run(USER_ID);
  });

  it('workbuddy-subscription 经注册表分派到 generic adapter 并返回流式内容', async () => {
    const chunks: string[] = [];
    for await (const chunk of streamSubscriptionChat({
      userId: USER_ID,
      platformId,
      model: 'test-model',
      messages: [{ role: 'user', content: 'hi' }],
    })) {
      if (chunk.delta?.content) chunks.push(chunk.delta.content);
    }
    expect(chunks.join('')).toBe('from-workbuddy');
    expect(seenAuth).toBe('Bearer dispatch-test-key');
  });

  it('未注册 preset_key 报可行动错误并列出已接入清单', async () => {
    db.prepare('UPDATE platform SET preset_key = ? WHERE id = ? AND user_id = ?')
      .run('unknown-subscription', platformId, USER_ID);
    try {
      const err = await streamSubscriptionChat({
        userId: USER_ID,
        platformId,
        model: 'test-model',
        messages: [],
      }).next().then(() => null, (e: unknown) => e as Error);
      expect(err).toBeInstanceOf(Error);
      expect(err?.message).toContain('暂不支持的订阅 provider');
      expect(err?.message).toContain('已接入：');
      expect(err?.message).toContain('codex-subscription');
    } finally {
      db.prepare('UPDATE platform SET preset_key = ? WHERE id = ? AND user_id = ?')
        .run('workbuddy-subscription', platformId, USER_ID);
    }
  });
});
