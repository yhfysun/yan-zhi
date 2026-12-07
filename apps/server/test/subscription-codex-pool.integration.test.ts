import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import { streamSubscriptionChat } from '../src/services/subscription-chat.js';
import {
  ensureCodexPlatform,
  persistCodexSession,
  saveCodexAccountUsage,
} from '../src/services/subscription-store.js';

const USER_ID = 'u_codex_pool_integration';
let platformId = '';
let previousApiUrl: string | undefined;

describe('Codex 订阅账号池故障转移', () => {
  beforeAll(() => {
    db.prepare(
      'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
    ).run(USER_ID, 'codex_pool_integration', '!test-no-login', 0);
    db.prepare('DELETE FROM subscription_account WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM model WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER_ID);
    const ensured = ensureCodexPlatform(USER_ID);
    platformId = ensured.id;
    previousApiUrl = process.env.YZ_CODEX_API_URL;
  });

  afterAll(() => {
    if (previousApiUrl === undefined) delete process.env.YZ_CODEX_API_URL;
    else process.env.YZ_CODEX_API_URL = previousApiUrl;
    db.prepare('DELETE FROM subscription_account WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM model WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM user WHERE id = ?').run(USER_ID);
  });

  it('首个账号 429 时在同轮请求内切到下一个账号', async () => {
    const first = persistCodexSession(USER_ID, platformId, {
      accessToken: 'access-pool-1',
      refreshToken: 'refresh-pool-1',
      expiresAt: Date.now() + 3600_000,
      accountId: 'pool-acct-1',
    });
    const second = persistCodexSession(USER_ID, platformId, {
      accessToken: 'access-pool-2',
      refreshToken: 'refresh-pool-2',
      expiresAt: Date.now() + 3600_000,
      accountId: 'pool-acct-2',
    });
    saveCodexAccountUsage(first.id, {
      windows: [{ kind: 'session', usedPercent: 10, resetsAt: Date.now() + 3_600_000 }],
      refreshedAt: Date.now(),
    });
    saveCodexAccountUsage(second.id, {
      windows: [{ kind: 'session', usedPercent: 80, resetsAt: Date.now() + 3_600_000 }],
      refreshedAt: Date.now(),
    });

    const seen: string[] = [];
    const server = createServer((req, res) => {
      seen.push(String(req.headers['chatgpt-account-id'] || ''));
      if (req.headers['chatgpt-account-id'] === 'pool-acct-1') {
        res.writeHead(429, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 'rate_limit', retry_after_seconds: 3600 } }));
        return;
      }
      req.resume();
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end([
        'event: response.output_text.delta',
        'data: {"type":"response.output_text.delta","delta":"second-ok"}',
        '',
        'event: response.completed',
        'data: {"type":"response.completed","response":{"usage":{"input_tokens":1,"output_tokens":1}}}',
        '',
      ].join('\n'));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no server port');
    process.env.YZ_CODEX_API_URL = `http://127.0.0.1:${address.port}/responses`;
    try {
      let text = '';
      for await (const chunk of streamSubscriptionChat({
        userId: USER_ID,
        platformId,
        model: 'mock-codex-fast',
        messages: [{ role: 'user', content: 'hello' }],
        options: { sessionId: 'pool-session-1' },
      })) {
        text += chunk.delta?.content || '';
      }
      expect(text).toBe('second-ok');
      expect(seen).toEqual(['pool-acct-1', 'pool-acct-2']);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
  });
});
