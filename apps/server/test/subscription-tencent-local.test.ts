// 腾讯系（CodeBuddy / WorkBuddy）本机登录态接入守门。
//
// ★ 摸底来源：MIT 插件 evlon/dsh-codebuddy-models（协议按其实现重写）。
//   守门点：
//   ① *.info 解析（accessToken/uid/enterpriseId/domain），缺 token 报可行动错误；
//   ② 最新 mtime 文件优先；没有登录文件时 local-status 返回 found:false；
//   ③ ensureTencentFromLocal 全链路（mock 上游）：x-user-id/x-enterprise-id/x-domain
//      头透传到聊天请求；目录端点 /console/enterprises/{eid}/models 被调用并同步进模型表；
//   ④ 临期自动刷新：POST /v2/plugin/auth/token/refresh 带 x-refresh-token，新 token 写回原文件；
//   ⑤ 不做登录、不存密码——只读本机自己的登录态。

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';
import { db } from '../src/db.js';
import {
  buildTencentHeaders,
  ensureTencentFromLocal,
  findNewestAuthFile,
  parseAuthFile,
  readLocalTencentAuth,
  refreshTencentToken,
} from '../src/services/subscription-tencent-local.js';
import { streamSubscriptionChat } from '../src/services/subscription-chat.js';

const USER_ID = 'u_tencent_local_test';
let authDir = '';
let baseUrl = '';
let server: http.Server | null = null;
const seenHeaders: Array<Record<string, string>> = [];

function writeAuthFile(name: string, body: object, mtimeOffsetMs = 0): string {
  const file = path.join(authDir, name);
  fs.writeFileSync(file, JSON.stringify(body, null, 2), 'utf8');
  if (mtimeOffsetMs) {
    const past = new Date(Date.now() - mtimeOffsetMs);
    fs.utimesSync(file, past, past);
  }
  return file;
}

const VALID_AUTH = {
  auth: { accessToken: 'tok_local_1', refreshToken: 'rt_local_1', expiresAt: Date.now() + 3600_000, domain: 'www.codebuddy.cn' },
  account: { uid: 'u-123', enterpriseId: 'ent-9', nickname: '大哥' },
};

beforeAll(async () => {
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run(USER_ID, 'tencent_local_test', '!test-no-login', 0);
  db.prepare('DELETE FROM subscription_account WHERE user_id = ?').run(USER_ID);
  db.prepare('DELETE FROM model WHERE user_id = ?').run(USER_ID);
  db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER_ID);

  authDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-tencent-auth-'));

  server = http.createServer((req, res) => {
    const headers = req.headers as Record<string, string>;
    seenHeaders.push(headers);
    if (req.url?.startsWith('/console/enterprises/ent-9/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'hy-4.5' }, { id: 'glm-5.3-flash' }, { id: '' }] }));
      return;
    }
    if (req.url?.startsWith('/v2/plugin/auth/token/refresh')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ auth: { accessToken: 'tok_refreshed', refreshToken: 'rt_local_1', expiresAt: Date.now() + 7200_000, domain: 'www.codebuddy.cn' } }));
      return;
    }
    // 聊天：OpenAI 兼容 SSE
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '腾讯' } }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2, credit: 0.4 } })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  db.prepare('DELETE FROM subscription_account WHERE user_id = ?').run(USER_ID);
  db.prepare('DELETE FROM model WHERE user_id = ?').run(USER_ID);
  db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER_ID);
  db.prepare('DELETE FROM user WHERE id = ?').run(USER_ID);
  server?.close();
  fs.rmSync(authDir, { recursive: true, force: true });
});

describe('腾讯本机登录态解析', () => {
  it('解析 *.info：accessToken/uid/enterpriseId/domain/nickname', async () => {
    const file = writeAuthFile('a.info', VALID_AUTH);
    const auth = await parseAuthFile(file);
    expect(auth).toMatchObject({
      accessToken: 'tok_local_1',
      refreshToken: 'rt_local_1',
      uid: 'u-123',
      enterpriseId: 'ent-9',
      domain: 'www.codebuddy.cn',
      nickname: '大哥',
    });
  });

  it('缺 accessToken 报可行动错误（提示桌面端重新登录）', async () => {
    const file = writeAuthFile('bad.info', { auth: {}, account: {} });
    await expect(parseAuthFile(file)).rejects.toThrow(/重新登录/);
  });

  it('最新 mtime 的 *.info 优先；无登录文件返回 undefined', async () => {
    writeAuthFile('old.info', VALID_AUTH, 60_000);
    writeAuthFile('new.info', VALID_AUTH);
    const newest = await findNewestAuthFile([authDir]);
    expect(newest?.endsWith('new.info')).toBe(true);
    expect(await readLocalTencentAuth([path.join(os.tmpdir(), 'yz-not-exist-dir')])).toBeUndefined();
  });
});

describe('腾讯头构造', () => {
  it('Bearer + x-user-id / x-enterprise-id / x-tenant-id / x-domain', () => {
    const auth = { ...VALID_AUTH.auth, uid: 'u-123', enterpriseId: 'ent-9', file: '' } as any;
    const headers = buildTencentHeaders({ ...auth, refreshToken: 'rt', expiresAt: Date.now() + 999_999 });
    expect(headers.authorization).toBe('Bearer tok_local_1');
    expect(headers['x-user-id']).toBe('u-123');
    expect(headers['x-enterprise-id']).toBe('ent-9');
    expect(headers['x-tenant-id']).toBe('ent-9');
    expect(headers['x-domain']).toBe('www.codebuddy.cn');
  });
});

describe('本机登录态全链路接入（mock 上游）', () => {
  it('ensureTencentFromLocal：目录同步 + x-* 头透传到聊天请求 + 平台启用', async () => {
    const infoFile = writeAuthFile('live.info', VALID_AUTH);
    const r = await ensureTencentFromLocal(USER_ID, 'codebuddy-subscription', { candidates: [authDir], fetchImpl: async (url, init) => {
      // 把聊天/目录/刷新都打到 mock 上游：仅替换 host
      const u = new URL(String(url));
      return fetch(`${baseUrl}${u.pathname}${u.search}`, init);
    } });
    expect(r.enabled).toBe(true);
    expect(r.models).toEqual(['hy-4.5', 'glm-5.3-flash']); // 空 id 被过滤
    expect(r.account).toBe('大哥');
    expect(r.refreshed).toBe(false); // 未临期不刷新

    const platform = db.prepare('SELECT llm_enabled, preset_key, api_url FROM platform WHERE id = ?').get(r.platformId) as any;
    expect(platform).toMatchObject({ llm_enabled: 1, preset_key: 'codebuddy-subscription', api_url: 'https://copilot.tencent.com' });

    // generic adapter 用 global fetch；测试里把 copilot.tencent.com 重定向到 mock 上游
    const originalFetch = global.fetch;
    global.fetch = (async (input: any, init?: any) => {
      const u = new URL(String(input));
      if (u.host === 'copilot.tencent.com') {
        return fetch(`${baseUrl}${u.pathname}${u.search}`, init);
      }
      return originalFetch(input, init);
    }) as typeof fetch;
    let chunks;
    try {
      chunks = [];
      for await (const chunk of streamSubscriptionChat({
        userId: USER_ID,
        platformId: r.platformId,
        model: 'hy-4.5',
        messages: [{ role: 'user', content: 'hi' }],
      })) chunks.push(chunk);
    } finally {
      global.fetch = originalFetch;
    }
    expect(chunks.filter((c) => c.delta?.content).map((c) => c.delta!.content).join('')).toBe('腾讯');
    // x-* 头到达聊天请求（透传自加密凭据）
    const last = seenHeaders[seenHeaders.length - 1];
    expect(last['x-user-id']).toBe('u-123');
    expect(last['x-domain']).toBe('www.codebuddy.cn');
    expect(last['x-enterprise-id']).toBe('ent-9');
    void infoFile;
  });

  it('临期自动刷新：调 /v2/plugin/auth/token/refresh 且新 token 原子写回原文件', async () => {
    const infoFile = writeAuthFile('expiring.info', {
      auth: { accessToken: 'tok_stale', refreshToken: 'rt_local_1', expiresAt: Date.now() + 10_000 },
      account: { uid: 'u-123', enterpriseId: 'ent-9' },
    });
    const auth = await parseAuthFile(infoFile);
    const refreshed = await refreshTencentToken(auth, false, async (url, init) => {
      const u = new URL(String(url));
      expect(u.pathname).toBe('/v2/plugin/auth/token/refresh');
      return fetch(`${baseUrl}${u.pathname}`, init);
    });
    expect(refreshed.accessToken).toBe('tok_refreshed');
    const onDisk = JSON.parse(fs.readFileSync(infoFile, 'utf8'));
    expect(onDisk.auth.accessToken).toBe('tok_refreshed'); // 原子写回，桌面端可读
  });
});
