import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import { executeApiTool } from '../src/mcp/api-tool-executor.js';
import {
  generateCodexSubscriptionImage,
  normalizeCodexSearchResponse,
  searchCodexSubscription,
} from '../src/services/subscription-codex-tools.js';
import {
  ensureCodexPlatform,
  persistCodexSession,
  saveCodexAccountUsage,
} from '../src/services/subscription-store.js';

const USER_ID = 'u_codex_tools';
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

let platformId = '';

beforeEach(() => {
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run(USER_ID, 'codex_tools', '!test-no-login', 0);
  db.prepare('DELETE FROM subscription_account WHERE user_id = ?').run(USER_ID);
  db.prepare('DELETE FROM model WHERE user_id = ?').run(USER_ID);
  db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER_ID);
  platformId = ensureCodexPlatform(USER_ID).id;
  db.prepare('UPDATE platform SET llm_enabled = 1 WHERE id = ?').run(platformId);
});

afterEach(() => {
  db.prepare('DELETE FROM subscription_account WHERE user_id = ?').run(USER_ID);
  db.prepare('DELETE FROM model WHERE user_id = ?').run(USER_ID);
  db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER_ID);
  db.prepare('DELETE FROM user WHERE id = ?').run(USER_ID);
});

function addAccount(accountId: string, usedPercent = 20): void {
  const account = persistCodexSession(USER_ID, platformId, {
    accessToken: `access-${accountId}`,
    refreshToken: `refresh-${accountId}`,
    expiresAt: Date.now() + 3_600_000,
    accountId,
  });
  saveCodexAccountUsage(account.id, {
    windows: [{
      kind: 'session',
      usedPercent,
      resetsAt: Date.now() + 3_600_000,
    }],
    refreshedAt: Date.now(),
  });
}

describe('Codex 订阅托管搜索', () => {
  it('发送 alpha/search 请求并过滤非 HTTP 来源', async () => {
    addAccount('search-main');
    let requestBody: any;
    let requestHeaders = new Headers();
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      requestBody = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      requestHeaders = new Headers(req.headers as Record<string, string>);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        output: '找到三条结果，其中一条链接不安全。',
        results: [
          {
            title: '安全结果',
            url: 'https://example.com/doc?q=1',
            snippet: '来自 HTTPS 的摘要',
          },
          {
            title: '重复结果',
            source_url: 'https://example.com/doc?q=1',
            text: '重复地址应被去掉',
          },
          {
            title: '危险协议',
            url: 'javascript:alert(1)',
            snippet: '不能透传给前端',
          },
        ],
      }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('fake server has no port');
    try {
      const result = await searchCodexSubscription({
        userId: USER_ID,
        query: '言智订阅搜索',
        maxResults: 8,
        sessionKey: 'search-success',
        searchUrl: `http://127.0.0.1:${address.port}/alpha/search`,
      });
      expect(requestHeaders.get('authorization')).toBe('Bearer access-search-main');
      expect(requestHeaders.get('chatgpt-account-id')).toBe('search-main');
      expect(requestBody).toMatchObject({
        model: 'gpt-5.6-terra',
        input: '言智订阅搜索',
        commands: { search_query: [{ q: '言智订阅搜索' }] },
        settings: {
          search_context_size: 'medium',
          allowed_callers: ['direct'],
          external_web_access: 'live',
        },
        max_output_tokens: 2048,
      });
      expect(result.content).toContain('找到三条结果');
      expect(result.sources).toEqual([{
        title: '安全结果',
        url: 'https://example.com/doc?q=1',
        snippet: '来自 HTTPS 的摘要',
      }]);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
  });

  it('搜索被 429 时在同一轮切到下一个账号', async () => {
    addAccount('search-rate-limited', 10);
    addAccount('search-fallback', 80);
    const seen: string[] = [];
    const server = createServer((req, res) => {
      const accountId = String(req.headers['chatgpt-account-id'] || '');
      seen.push(accountId);
      req.resume();
      if (accountId === 'search-rate-limited') {
        res.writeHead(429, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          error: {
            code: 'rate_limit_exceeded',
            retry_after_seconds: 3600,
          },
        }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        output: '第二个账号完成搜索',
        results: [{ title: '结果', url: 'https://example.com/fallback' }],
      }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('fake server has no port');
    try {
      const result = await searchCodexSubscription({
        userId: USER_ID,
        query: '失败转移',
        sessionKey: 'search-failover',
        searchUrl: `http://127.0.0.1:${address.port}/alpha/search`,
      });
      expect(result.content).toBe('第二个账号完成搜索');
      expect(seen).toEqual(['search-rate-limited', 'search-fallback']);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
  });

  it('响应结构不可用时拒绝返回伪搜索结果', () => {
    expect(() => normalizeCodexSearchResponse({ results: [] })).toThrow(/不可用/);
  });
});

describe('Codex 订阅生图', () => {
  it('调用 gpt-image-2 并解析 base64 PNG', async () => {
    addAccount('image-main');
    let requestBody: any;
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      requestBody = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        data: [{
          b64_json: PNG_BASE64,
          revised_prompt: 'A crisp product photo on a warm desk',
        }],
      }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('fake server has no port');
    try {
      const result = await generateCodexSubscriptionImage({
        userId: USER_ID,
        prompt: '桌面上的一杯咖啡',
        size: '1024x1024',
        quality: 'high',
        sessionKey: 'image-success',
        imageUrl: `http://127.0.0.1:${address.port}/images/generations`,
      });
      expect(requestBody).toEqual({
        prompt: '桌面上的一杯咖啡',
        model: 'gpt-image-2',
        size: '1024x1024',
        quality: 'high',
      });
      expect(result.model).toBe('gpt-image-2');
      expect(result.images[0]).toMatchObject({
        mediaType: 'image/png',
        revisedPrompt: 'A crisp product photo on a warm desk',
      });
      expect(result.images[0].data.subarray(0, 8).equals(Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ]))).toBe(true);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
  });

  it('生图 429 时切换到下一个订阅账号', async () => {
    addAccount('image-rate-limited', 10);
    addAccount('image-fallback', 80);
    const seen: string[] = [];
    const server = createServer((req, res) => {
      const accountId = String(req.headers['chatgpt-account-id'] || '');
      seen.push(accountId);
      req.resume();
      if (accountId === 'image-rate-limited') {
        res.writeHead(429, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 'rate_limit_exceeded' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ b64_json: PNG_BASE64 }] }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('fake server has no port');
    try {
      const result = await generateCodexSubscriptionImage({
        userId: USER_ID,
        prompt: '故障转移后的图片',
        sessionKey: 'image-failover',
        imageUrl: `http://127.0.0.1:${address.port}/images/generations`,
      });
      expect(result.images).toHaveLength(1);
      expect(seen).toEqual(['image-rate-limited', 'image-fallback']);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
  });
});

describe('Codex 订阅工具执行器', () => {
  it('从 executeApiTool 分发搜索与生图，并把图片写入会话外回退目录', async () => {
    addAccount('executor-main');
    const dataDir = await mkdtemp(path.join(tmpdir(), 'yz-codex-tools-'));
    const previousDataDir = process.env.DATA_DIR;
    const previousSearchUrl = process.env.YZ_CODEX_SEARCH_URL;
    const previousImageUrl = process.env.YZ_CODEX_IMAGE_GENERATE_URL;
    const server = createServer(async (req, res) => {
      await new Promise<void>((resolve) => {
        req.on('data', () => {});
        req.on('end', resolve);
      });
      if (req.url === '/alpha/search') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          output: '执行器搜索成功',
          results: [{ title: '来源', url: 'https://example.com/executor' }],
        }));
        return;
      }
      if (req.url === '/images/generations') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [{ b64_json: PNG_BASE64 }] }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('fake server has no port');
    process.env.DATA_DIR = dataDir;
    process.env.YZ_CODEX_SEARCH_URL = `http://127.0.0.1:${address.port}/alpha/search`;
    process.env.YZ_CODEX_IMAGE_GENERATE_URL = `http://127.0.0.1:${address.port}/images/generations`;
    try {
      const search = await executeApiTool('api_codex_web_search', { query: '执行器' }, USER_ID);
      expect(search.isError).toBe(false);
      expect(JSON.parse(search.content[0].text)).toMatchObject({
        content: '执行器搜索成功',
        sources: [{ url: 'https://example.com/executor' }],
      });

      const image = await executeApiTool('api_codex_image_generate', {
        prompt: '执行器生图',
      }, USER_ID);
      expect(image.isError).toBe(false);
      const payload = JSON.parse(image.content[0].text);
      expect(payload).toMatchObject({
        type: 'image',
        model: 'gpt-image-2',
        url: expect.stringContaining('/api/generated/images/'),
        file: expect.stringContaining(dataDir),
      });
      expect((await readFile(payload.file)).subarray(0, 4).toString('hex')).toBe('89504e47');
    } finally {
      if (previousDataDir === undefined) delete process.env.DATA_DIR;
      else process.env.DATA_DIR = previousDataDir;
      if (previousSearchUrl === undefined) delete process.env.YZ_CODEX_SEARCH_URL;
      else process.env.YZ_CODEX_SEARCH_URL = previousSearchUrl;
      if (previousImageUrl === undefined) delete process.env.YZ_CODEX_IMAGE_GENERATE_URL;
      else process.env.YZ_CODEX_IMAGE_GENERATE_URL = previousImageUrl;
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

describe('Codex 图生图（参考图编辑 / images-edits）', () => {
  it('★★★ 有参考图时打 edits 端点，body 带 images:[{image_url}]，保留构图', async () => {
    addAccount('image-edit-main');
    let requestPath = '';
    let requestBody: any;
    const server = createServer(async (req, res) => {
      requestPath = req.url || '';
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      requestBody = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ b64_json: PNG_BASE64 }] }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('fake server has no port');
    const base = `http://127.0.0.1:${address.port}`;
    try {
      const result = await generateCodexSubscriptionImage({
        userId: USER_ID,
        prompt: '严格保持线稿构图，转成照片级效果图',
        images: [`data:image/png;base64,${PNG_BASE64}`],
        sessionKey: 'image-edit-success',
        imageUrl: `${base}/images/edits`,
      });
      expect(requestPath).toBe('/images/edits');
      expect(requestBody).toEqual({
        prompt: '严格保持线稿构图，转成照片级效果图',
        model: 'gpt-image-2',
        images: [{ image_url: `data:image/png;base64,${PNG_BASE64}` }],
      });
      expect(result.images[0].mediaType).toBe('image/png');
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
  });

  it('★★★ 多张参考图按序传（最多 5 张）', async () => {
    addAccount('image-edit-multi');
    let requestBody: any;
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      requestBody = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ b64_json: PNG_BASE64 }] }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('fake server has no port');
    try {
      const refs = Array.from({ length: 5 }, (_, i) => `data:image/png;base64,${PNG_BASE64}#${i}`);
      await generateCodexSubscriptionImage({
        userId: USER_ID,
        prompt: '多图合成',
        images: refs,
        sessionKey: 'image-edit-multi',
        imageUrl: `http://127.0.0.1:${address.port}/images/edits`,
      });
      expect(requestBody.images).toHaveLength(5);
      expect(requestBody.images[4].image_url).toBe(refs[4]);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
  });

  it('★ 超过 5 张参考图直接拒绝，不发请求', async () => {
    addAccount('image-edit-limit');
    await expect(generateCodexSubscriptionImage({
      userId: USER_ID,
      prompt: 'too many',
      images: Array.from({ length: 6 }, () => `data:image/png;base64,${PNG_BASE64}`),
      sessionKey: 'image-edit-limit',
    })).rejects.toThrow('参考图最多 5 张');
  });

  it('★ 无参考图时 body 不含 images（文生图零回归）', async () => {
    addAccount('image-edit-none');
    let requestBody: any;
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      requestBody = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ b64_json: PNG_BASE64 }] }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('fake server has no port');
    try {
      await generateCodexSubscriptionImage({
        userId: USER_ID,
        prompt: '纯文生图',
        sessionKey: 'image-text-only',
        imageUrl: `http://127.0.0.1:${address.port}/images/generations`,
      });
      expect(requestBody).not.toHaveProperty('images');
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
  });
});
