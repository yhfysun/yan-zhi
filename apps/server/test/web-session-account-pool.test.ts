import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';

vi.mock('../src/auth.js', () => ({
  authMiddleware: (req: any, _res: any, next: any) => {
    req.user = { userId: 'pool-test-user', username: 'pool-test-user' };
    next();
  },
}));

import { db } from '../src/db.js';
import platformsRoutes from '../src/routes/platforms.js';
import { normalizeWebSessionConfig } from '../src/services/web-session-config.js';
import {
  getWebSessionQuotaUsage,
  selectWebSessionCredential,
} from '../src/services/web-session-chat.js';
import { encrypt } from '../src/utils/crypto.js';

const USER = 'pool-test-user';
let server: Server;
let baseUrl = '';
const platformIds = new Set<string>();

function webPayload(accounts: unknown[], overrides: Record<string, unknown> = {}) {
  return {
    name: '天材账号池',
    preset: 'tiancai',
    siteUrl: 'https://vip.tiancaiai.cn',
    loginUrl: 'https://vip.tiancaiai.cn/login',
    chatUrl: 'https://vip.tiancaiai.cn',
    accounts,
    responseTimeoutMs: 180000,
    quota: { dailyLimit: 30, hourlyLimit: 6 },
    ...overrides,
  };
}

function cleanupUser(): void {
  const ids = [...platformIds];
  if (ids.length) {
    for (const id of ids) {
      db.prepare('DELETE FROM web_session_account_quota_usage WHERE platform_id = ?').run(id);
      db.prepare('DELETE FROM web_session_account_health WHERE platform_id = ?').run(id);
      db.prepare('DELETE FROM web_session_quota_usage WHERE platform_id = ?').run(id);
    }
  }
  db.prepare('DELETE FROM model WHERE user_id = ?').run(USER);
  db.prepare('DELETE FROM platform_api_key WHERE user_id = ?').run(USER);
  db.prepare('DELETE FROM saved_password WHERE user_id = ?').run(USER);
  db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER);
  platformIds.clear();
}

beforeAll(async () => {
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run(USER, 'pool-test-user', '!test', Date.now());
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api/platforms', platformsRoutes);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const address = server.address();
      baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
      resolve();
    });
  });
});

beforeEach(() => {
  cleanupUser();
});

afterEach(() => {
  cleanupUser();
});

afterAll(async () => {
  cleanupUser();
  db.prepare('DELETE FROM user WHERE id = ?').run(USER);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('网页会话账号池', () => {
  it('API 厂商预设会保存用户选择的协议和自定义中转地址', async () => {
    const created = await fetch(`${baseUrl}/api/platforms/from-preset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        presetKey: 'openai',
        protocol: 'openai',
        apiUrl: 'https://relay.example.com/v1',
        apiKey: 'sk-test',
      }),
    });
    const body = await created.json();
    expect(created.status).toBe(200);
    const platformId = String(body.data.id);
    platformIds.add(platformId);
    const platform = db.prepare('SELECT protocol, api_url, preset_key FROM platform WHERE id = ?').get(platformId) as any;
    expect(platform).toEqual({
      protocol: 'openai',
      api_url: 'https://relay.example.com/v1',
      preset_key: 'openai',
    });
  });

  it('命名网页模板保存 preset_key 并自动生成本模板的默认模型', async () => {
    const created = await fetch(`${baseUrl}/api/platforms/web-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(webPayload([
        { username: 'deepseek@example.com', password: 'secret' },
      ], {
        name: 'DeepSeek 网页版黑话',
        preset: 'deepseek',
        siteUrl: 'https://chat.deepseek.com',
        loginUrl: 'https://chat.deepseek.com/sign_in',
        chatUrl: 'https://chat.deepseek.com/',
      })),
    });
    const body = await created.json();
    expect(created.status).toBe(200);
    const platformId = String(body.data.id);
    platformIds.add(platformId);

    const platform = db.prepare('SELECT preset_key, is_builtin FROM platform WHERE id = ?').get(platformId) as any;
    expect(platform).toMatchObject({ preset_key: 'deepseek-web', is_builtin: 1 });
    const model = db.prepare('SELECT model_id, type, is_default FROM model WHERE platform_id = ?').get(platformId) as any;
    expect(model).toEqual({ model_id: 'deepseek-web-default', type: 'llm', is_default: 1 });
  });

  it('创建时保存多个加密账号，编辑时可增删但至少保留一个，删除平台清空全部凭证', async () => {
    const created = await fetch(`${baseUrl}/api/platforms/web-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(webPayload([
        { username: 'one@example.com', password: 'secret-one' },
        { username: 'two@example.com', password: 'secret-two' },
      ])),
    });
    const createdBody = await created.json();
    expect(created.status).toBe(200);
    const platformId = String(createdBody.data.id);
    platformIds.add(platformId);
    expect(createdBody.data.accounts).toHaveLength(2);

    const platformRow = db.prepare('SELECT * FROM platform WHERE id = ?').get(platformId) as any;
    const headers = JSON.parse(platformRow.headers_json);
    expect(headers.webSessionCredentialIds).toHaveLength(2);
    expect(headers.webSessionCredentialId).toBe(headers.webSessionCredentialIds[0]);
    const firstId = String(headers.webSessionCredentialIds[0]);
    const secondId = String(headers.webSessionCredentialIds[1]);
    const firstPasswordBefore = (db.prepare('SELECT password_enc FROM saved_password WHERE id = ?').get(firstId) as any).password_enc;

    const loaded = await fetch(`${baseUrl}/api/platforms/${platformId}/web-session`);
    const loadedBody = await loaded.json();
    expect(loaded.status).toBe(200);
    expect(loadedBody.data.accounts.map((item: any) => item.username)).toEqual([
      'one@example.com',
      'two@example.com',
    ]);

    const patched = await fetch(`${baseUrl}/api/platforms/${platformId}/web-session`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(webPayload([
        { id: firstId, username: 'one@example.com', password: '' },
        { username: 'three@example.com', password: 'secret-three' },
      ])),
    });
    const patchedBody = await patched.json();
    expect(patched.status).toBe(200);
    expect(patchedBody.data.accounts.map((item: any) => item.username)).toEqual([
      'one@example.com',
      'three@example.com',
    ]);
    expect(db.prepare('SELECT id FROM saved_password WHERE id = ?').get(secondId)).toBeUndefined();
    expect((db.prepare('SELECT password_enc FROM saved_password WHERE id = ?').get(firstId) as any).password_enc)
      .toBe(firstPasswordBefore);

    const deleted = await fetch(`${baseUrl}/api/platforms/${platformId}`, { method: 'DELETE' });
    expect(deleted.status).toBe(200);
    expect(db.prepare('SELECT id FROM saved_password WHERE user_id = ?').all(USER)).toHaveLength(0);
    platformIds.delete(platformId);
  });

  it('账号按游标轮询；旧版平台额度迁移到首个账号，满额账号会被跳过', () => {
    const platformId = `pool-${Date.now()}`;
    platformIds.add(platformId);
    const config = normalizeWebSessionConfig({ preset: 'tiancai' });
    const ids = ['acc-one', 'acc-two'];
    const now = Date.now();
    db.prepare(
      `INSERT INTO platform
       (id, user_id, name, protocol, api_url, headers_json, status, is_builtin, created_at)
       VALUES (?, ?, '账号池', 'web-session', ?, ?, 1, 1, ?)`,
    ).run(
      platformId,
      USER,
      config.chatUrl,
      JSON.stringify({
        webSession: config,
        webSessionCredentialIds: ids,
        webSessionCredentialId: ids[0],
      }),
      now,
    );
    const insertCredential = db.prepare(
      `INSERT INTO saved_password
       (id, user_id, host, url, name, username, password_enc, created_at, updated_at)
       VALUES (?, ?, 'vip.tiancaiai.cn', ?, '账号池', ?, ?, ?, ?)`,
    );
    insertCredential.run(ids[0], USER, config.loginUrl, 'acc1@example.com', encrypt('pw1'), now, now);
    insertCredential.run(ids[1], USER, config.loginUrl, 'acc2@example.com', encrypt('pw2'), now, now);
    const platform = db.prepare('SELECT * FROM platform WHERE id = ?').get(platformId);

    expect(selectWebSessionCredential(platform, config).id).toBe(ids[0]);
    expect(selectWebSessionCredential(platform, config).id).toBe(ids[1]);

    const hourKey = (() => {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(new Date());
      const value = (type: string) => parts.find((part) => part.type === type)?.value || '00';
      return `${value('year')}-${value('month')}-${value('day')}T${value('hour')}`;
    })();
    db.prepare(
      `INSERT INTO web_session_quota_usage
       (platform_id, window_key, window_kind, used_count, updated_at)
       VALUES (?, ?, 'hour', 6, ?)`,
    ).run(platformId, hourKey, now);

    const usage = getWebSessionQuotaUsage(platformId, config);
    expect(usage).toMatchObject({ hourlyUsed: 6, hourlyLimit: 12 });
    expect(usage.accounts.find((item) => item.accountId === ids[0])?.hourlyUsed).toBe(6);
    expect(selectWebSessionCredential(platform, config).id).toBe(ids[1]);

    const cooldownUntil = Date.now() + 10 * 60_000;
    const upsertHealth = db.prepare(
      `INSERT INTO web_session_account_health
       (platform_id, account_id, cooldown_until, last_error, updated_at)
       VALUES (?, ?, ?, '频率限制', ?)`,
    );
    upsertHealth.run(platformId, ids[0], cooldownUntil, now);
    upsertHealth.run(platformId, ids[1], cooldownUntil, now);
    const cooled = getWebSessionQuotaUsage(platformId, config);
    expect(cooled.available).toBe(false);
    expect(cooled.unavailableReason).toContain('限频冷却');
    expect(() => selectWebSessionCredential(platform, config)).toThrow(/限频冷却/);
  });
});
