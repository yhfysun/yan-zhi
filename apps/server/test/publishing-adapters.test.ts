import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { KuaishouPublishAdapter } from '../src/services/publishing/adapters/kuaishou.js';
import {
  BilibiliPublishAdapter,
  buildBilibiliSignedHeaders,
} from '../src/services/publishing/adapters/bilibili.js';
import type { PublishHttp, PublishHttpRequest, PublishHttpResponse } from '../src/services/publishing/adapters/http.js';
import type { PublishAdapterContext } from '../src/services/publishing/types.js';

const tempDirs: string[] = [];

function tempMedia(name: string, bytes: Buffer): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-publishing-adapter-'));
  tempDirs.push(dir);
  const file = path.join(dir, name);
  fs.writeFileSync(file, bytes);
  return file;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function response(json: Record<string, unknown>, status = 200): PublishHttpResponse {
  return { status, json, text: JSON.stringify(json) };
}

function context(input: {
  platform: string;
  videoPath: string;
  coverPath?: string;
  credentials: Record<string, string>;
  variant?: Record<string, unknown>;
  title?: string;
}): PublishAdapterContext {
  return {
    content: {
      id: 'content-1',
      userId: 'user-1',
      conversationId: null,
      title: input.title || '测试视频标题',
      content: '这是一条用于接口测试的视频描述',
      tags: '#AI #测试',
      mediaPaths: [input.videoPath, ...(input.coverPath ? [input.coverPath] : [])],
      collection: null,
      contentHash: 'hash-1',
      createdAt: 1,
      updatedAt: 1,
    },
    target: {
      id: 'target-1',
      contentId: 'content-1',
      userId: 'user-1',
      platform: input.platform,
      accountId: 'account-1',
      format: 'video',
      channel: 'official_api',
      variant: input.variant || {},
      snapshotHash: 'snapshot-1',
      status: 'approved',
      idempotencyKey: null,
      scheduledAt: null,
      attemptCount: 0,
      submittedAt: null,
      publishedAt: null,
      platformContentId: null,
      platformUrl: null,
      lastErrorCode: null,
      lastErrorMessage: null,
      legacySource: false,
      createdAt: 1,
      updatedAt: 1,
    },
    account: {
      id: 'account-1',
      userId: 'user-1',
      platform: input.platform,
      label: '测试账号',
      authMode: 'oauth',
      status: 'active',
      credentialFields: Object.keys(input.credentials),
      metadata: {},
      expiresAt: null,
      createdAt: 1,
      updatedAt: 1,
      credentials: input.credentials,
    },
    videoPath: input.videoPath,
    coverPath: input.coverPath || null,
  };
}

describe('快手官方发布适配器', () => {
  it('按官方上传链路发布，并能查询到公开状态与指标', async () => {
    const videoPath = tempMedia('demo.mp4', Buffer.from('fake-video-data'));
    const coverPath = tempMedia('cover.jpg', Buffer.from('fake-cover'));
    const calls: PublishHttpRequest[] = [];
    const http: PublishHttp = async (request) => {
      calls.push(request);
      const pathname = new URL(request.url).pathname;
      if (pathname === '/openapi/photo/start_upload') {
        return response({ result: 1, upload_token: 'upload-token-1', endpoint: 'uploader.test' });
      }
      if (pathname === '/api/upload') return response({ result: 1 });
      if (pathname === '/openapi/photo/publish') {
        return response({
          result: 1,
          video_info: { photo_id: 'photo-1', caption: '测试视频标题', pending: true },
        });
      }
      if (pathname === '/openapi/photo/info') {
        return response({
          result: 1,
          video_info: {
            photo_id: 'photo-1',
            pending: false,
            play_url: 'https://v.kuaishou.com/photo-1',
            view_count: 120,
            like_count: 9,
            comment_count: 3,
          },
        });
      }
      return response({ result: 0, error_msg: `unexpected ${pathname}` }, 500);
    };
    const adapter = new KuaishouPublishAdapter({
      http,
      apiBase: 'https://open.kuaishou.com',
      uploadScheme: 'https',
    });
    const ctx = context({
      platform: 'kuaishou',
      videoPath,
      coverPath,
      credentials: { appId: 'app-1', accessToken: 'token-1' },
    });

    const preflight = await adapter.validate(ctx);
    expect(preflight.ok).toBe(true);

    const submitted = await adapter.publish(ctx);
    expect(submitted).toEqual(expect.objectContaining({
      platformContentId: 'photo-1',
      status: 'under_review',
    }));
    expect(new URL(calls[0].url).searchParams.get('access_token')).toBe('token-1');
    expect(calls[1].body).toBeInstanceOf(Uint8Array);
    expect(calls[2].body).toBeInstanceOf(FormData);
    expect((calls[2].body as FormData).get('caption')).toBe('测试视频标题');

    const queried = await adapter.query({
      content: ctx.content,
      target: { ...ctx.target, platformContentId: 'photo-1', status: 'under_review' },
      account: ctx.account,
    });
    expect(queried.status).toBe('published');
    expect(queried.platformUrl).toContain('photo-1');

    const metrics = await adapter.collectMetrics({
      content: ctx.content,
      target: { ...ctx.target, platformContentId: 'photo-1' },
      account: ctx.account,
    });
    expect(metrics).toEqual(expect.objectContaining({ views: 120, likes: 9, comments: 3 }));
  });

  it('缺少封面时预检拒绝，不发起上传', async () => {
    const videoPath = tempMedia('demo.mp4', Buffer.from('fake-video-data'));
    const adapter = new KuaishouPublishAdapter({ http: async () => response({ result: 0 }) });
    const result = await adapter.validate(context({
      platform: 'kuaishou',
      videoPath,
      credentials: { appId: 'app-1', accessToken: 'token-1' },
    }));
    expect(result.ok).toBe(false);
    expect(result.errors.some((item) => item.code === 'COVER_REQUIRED')).toBe(true);
  });
});

describe('B 站官方发布适配器', () => {
  it('按 2.0 规则签名并完成初始化、上传、提交和查询', async () => {
    const videoPath = tempMedia('bili.mp4', Buffer.from('fake-bili-video'));
    const calls: PublishHttpRequest[] = [];
    let nonce = 0;
    const http: PublishHttp = async (request) => {
      calls.push(request);
      const pathname = new URL(request.url).pathname;
      if (pathname === '/arcopen/fn/archive/video/init') {
        return response({ code: 0, message: '0', data: { upload_token: 'bili-upload-token' } });
      }
      if (pathname === '/video/v2/upload') {
        return response({ code: 0, message: '0' });
      }
      if (pathname === '/arcopen/fn/archive/add-by-utoken') {
        return response({ code: 0, message: '0', data: { resource_id: 'BV1TEST12345' } });
      }
      if (pathname === '/arcopen/fn/archive/view') {
        return response({
          code: 0,
          message: '0',
          data: {
            resource_id: 'BV1TEST12345',
            ptime: 1700001000,
            addit_info: { state: 0, state_desc: '开放浏览', reject_reason: '' },
            video_info: { share_url: 'https://www.bilibili.com/video/BV1TEST12345' },
          },
        });
      }
      return response({ code: 4000, message: `unexpected ${pathname}` }, 500);
    };
    const adapter = new BilibiliPublishAdapter({
      http,
      memberBase: 'https://member.bilibili.com',
      uploadBase: 'https://openupos.bilivideo.com',
      nowSeconds: () => 1700000000,
      nonce: () => `nonce-${++nonce}`,
    });
    const ctx = context({
      platform: 'bilibili',
      videoPath,
      credentials: { clientId: 'client-1', appSecret: 'secret-1', accessToken: 'token-1' },
      variant: { partitionId: 229, tags: 'AI,测试' },
    });

    const preflight = await adapter.validate(ctx);
    expect(preflight.ok).toBe(true);

    const submitted = await adapter.publish(ctx);
    expect(submitted).toEqual(expect.objectContaining({
      platformContentId: 'BV1TEST12345',
      status: 'under_review',
    }));

    const initCall = calls[0];
    const initBody = String(initCall.body || '');
    const headers = initCall.headers || {};
    expect(headers['x-bili-content-md5']).toBe(
      crypto.createHash('md5').update(initBody).digest('hex'),
    );
    const canonical = Object.keys(headers)
      .filter((key) => key.toLowerCase().startsWith('x-bili-'))
      .sort()
      .map((key) => `${key}:${headers[key]}`)
      .join('\n');
    expect(headers.Authorization).toBe(
      crypto.createHmac('sha256', 'secret-1').update(canonical).digest('hex'),
    );

    const queried = await adapter.query({
      content: ctx.content,
      target: { ...ctx.target, platformContentId: 'BV1TEST12345', status: 'under_review' },
      account: ctx.account,
    });
    expect(queried.status).toBe('published');
    expect(queried.platformUrl).toContain('BV1TEST12345');
  });

  it('签名头可按固定输入复现，预检拦住缺少分区与标签', async () => {
    const headers = buildBilibiliSignedHeaders({
      clientId: 'client',
      appSecret: 'secret',
      accessToken: 'token',
      body: '{"a":1}',
      nowSeconds: 1700000000,
      nonce: 'nonce-fixed',
    });
    const canonical = [
      'x-bili-accesskeyid:client',
      `x-bili-content-md5:${crypto.createHash('md5').update('{"a":1}').digest('hex')}`,
      'x-bili-signature-method:HMAC-SHA256',
      'x-bili-signature-nonce:nonce-fixed',
      'x-bili-signature-version:2.0',
      'x-bili-timestamp:1700000000',
    ].join('\n');
    expect(headers.Authorization).toBe(
      crypto.createHmac('sha256', 'secret').update(canonical).digest('hex'),
    );

    const videoPath = tempMedia('bili.mp4', Buffer.from('fake-bili-video'));
    const adapter = new BilibiliPublishAdapter();
    const result = await adapter.validate(context({
      platform: 'bilibili',
      videoPath,
      credentials: { clientId: 'c', appSecret: 's', accessToken: 't' },
      variant: { tags: '' },
    }));
    expect(result.ok).toBe(false);
    expect(result.errors.some((item) => item.code === 'PARTITION_REQUIRED')).toBe(true);
    expect(result.errors.some((item) => item.code === 'TAGS_REQUIRED')).toBe(true);
  });
});
