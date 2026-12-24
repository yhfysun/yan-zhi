import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { db } from '../src/db.js';
import publishingRoutes from '../src/routes/publishing.js';
import {
  resetPublishingAdapters,
  setPublishingAdapters,
} from '../src/services/publishing/orchestrator.js';
import {
  PublishOAuthService,
  setDefaultPublishOAuthService,
} from '../src/services/publishing/oauth.js';
import type { PublishAdapter } from '../src/services/publishing/types.js';

let server: Server;
let baseUrl = '';

beforeAll(async () => {
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run('guest', 'guest', '!test-no-login', 0);
  const app = express();
  app.use(express.json());
  app.use('/api/publishing', publishingRoutes);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

afterAll(async () => {
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
});

afterEach(() => {
  resetPublishingAdapters();
  setDefaultPublishOAuthService(null);
});

function fakeAdapter(): PublishAdapter {
  return {
    platform: 'kuaishou',
    capabilities: {
      platform: 'kuaishou',
      label: '快手',
      formats: ['video'],
      channels: ['official_api'],
      supportsAutoPublish: true,
      supportsQuery: true,
      supportsMetrics: true,
      credentialFields: [],
      notes: [],
    },
    validate: async () => ({ ok: true, errors: [], warnings: [] }),
    publish: vi.fn(async () => ({
      platformContentId: 'route-photo-1',
      status: 'under_review' as const,
      raw: { result: 1, access_token: 'must-not-be-logged' },
    })),
    query: vi.fn(async () => ({
      status: 'published' as const,
      platformUrl: 'https://example.test/route-photo-1',
      raw: { result: 1 },
    })),
    collectMetrics: async () => ({ views: 12, likes: 2, comments: 0, raw: {} }),
  };
}

async function json(pathname: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}${pathname}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
  return { status: res.status, body: await res.json() };
}

describe('发布中心路由', () => {
  it('账号连接 → 多目标内容 → 确认 → 异步发布 → 查询状态闭环', async () => {
    setPublishingAdapters({ kuaishou: fakeAdapter() });

    const account = await json('/api/publishing/accounts', {
      method: 'POST',
      body: JSON.stringify({
        platform: 'kuaishou',
        label: '路由测试快手号',
        credentials: { appId: 'app-route', accessToken: 'secret-route-token' },
      }),
    });
    expect(account.status).toBe(201);
    expect(JSON.stringify(account.body)).not.toContain('secret-route-token');
    const accountId = account.body.data.id;

    const created = await json('/api/publishing/contents', {
      method: 'POST',
      body: JSON.stringify({
        title: '路由测试内容',
        content: '正文',
        tags: '#AI',
        mediaPaths: ['C:/tmp/demo.mp4'],
        targets: [{ platform: 'kuaishou' }, { platform: 'bilibili' }],
      }),
    });
    expect(created.status).toBe(201);
    expect(created.body.data.targets).toHaveLength(2);
    const contentId = created.body.data.id;
    const targetId = created.body.data.targets.find((item: any) => item.platform === 'kuaishou').id;

    const assigned = await json(`/api/publishing/targets/${targetId}`, {
      method: 'PATCH',
      body: JSON.stringify({ accountId }),
    });
    expect(assigned.status).toBe(200);
    expect(assigned.body.data.accountId).toBe(accountId);

    const approved = await json(`/api/publishing/targets/${targetId}/approve`, { method: 'POST' });
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe('approved');

    const submitted = await json(`/api/publishing/targets/${targetId}/publish`, { method: 'POST' });
    expect(submitted.status).toBe(202);

    let status = '';
    for (let i = 0; i < 50; i++) {
      const content = await json(`/api/publishing/contents/${contentId}`);
      status = content.body.data.targets[0].status;
      if (status === 'under_review') break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(status).toBe('under_review');

    const queried = await json(`/api/publishing/targets/${targetId}/query`, { method: 'POST' });
    expect(queried.status).toBe(200);
    expect(queried.body.data.status).toBe('published');

    const attempts = await json(`/api/publishing/targets/${targetId}/attempts`);
    expect(attempts.status).toBe(200);
    expect(JSON.stringify(attempts.body)).not.toContain('must-not-be-logged');
    expect(attempts.body.data.length).toBeGreaterThanOrEqual(2);
  });

  it('OAuth 启动返回授权地址，回调无需 Bearer Token 并可完成账号连接', async () => {
    const oauthService = new PublishOAuthService({
      randomState: () => 'route-oauth-state',
      http: async (request) => {
        if (new URL(request.url).pathname === '/oauth2/access_token') {
          return {
            status: 200,
            text: '{}',
            json: {
              result: 1,
              access_token: 'route-oauth-token',
              refresh_token: 'route-refresh-token',
              expires_in: 172800,
              open_id: 'route-open-id',
              scopes: ['user_video_publish'],
            },
          };
        }
        return { status: 500, text: 'unexpected', json: { result: 0, error_msg: 'unexpected' } };
      },
    });
    setDefaultPublishOAuthService(oauthService);
    const started = await json('/api/publishing/oauth/kuaishou/start', {
      method: 'POST',
      body: JSON.stringify({
        label: '路由 OAuth 快手号',
        clientId: 'route-app',
        clientSecret: 'route-secret',
        redirectUri: 'https://example.test/api/publishing/oauth/kuaishou/callback',
      }),
    });
    expect(started.status).toBe(200);
    expect(started.body.data.authorizeUrl).toContain('open.kuaishou.com/oauth2/authorize');

    const callback = await fetch(
      `${baseUrl}/api/publishing/oauth/kuaishou/callback?code=route-code&state=${started.body.data.state}`,
    );
    expect(callback.status).toBe(200);
    expect(await callback.text()).toContain('授权完成');
    const accounts = await json('/api/publishing/accounts?platform=kuaishou');
    expect(accounts.body.data.some((item: any) => item.label === '路由 OAuth 快手号')).toBe(true);
  });
});
