import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import { BilibiliPublishAdapter } from '../src/services/publishing/adapters/bilibili.js';
import { DouyinPublishAdapter } from '../src/services/publishing/adapters/douyin.js';
import { WechatOfficialPublishAdapter } from '../src/services/publishing/adapters/wechat-official.js';
import { WeiboPublishAdapter } from '../src/services/publishing/adapters/weibo.js';
import type { PublishHttp, PublishHttpRequest, PublishHttpResponse } from '../src/services/publishing/adapters/http.js';
import { PublishOAuthService, setDefaultPublishOAuthService } from '../src/services/publishing/oauth.js';
import {
  getPublishAccountWithCredentials,
  listPublishAccounts,
  updatePublishAccountCredentials,
} from '../src/services/publishing/store.js';
import type { PublishAdapterContext } from '../src/services/publishing/types.js';

const USER_ID = 'user_publishing_more';
const tempDirs: string[] = [];

beforeAll(() => {
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run(USER_ID, USER_ID, '!test', 0);
});

afterEach(() => {
  setDefaultPublishOAuthService(null);
});

afterAll(() => {
  for (const dir of tempDirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function media(name: string, bytes: Buffer | string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-publishing-more-'));
  tempDirs.push(dir);
  const file = path.join(dir, name);
  fs.writeFileSync(file, bytes);
  return file;
}

function response(json: Record<string, unknown>, status = 200): PublishHttpResponse {
  return { status, json, text: JSON.stringify(json) };
}

function context(input: {
  platform: string;
  format: 'video' | 'article';
  videoPath?: string;
  coverPath?: string;
  content?: string;
  title?: string;
  tags?: string;
  credentials: Record<string, string>;
  variant?: Record<string, unknown>;
}): PublishAdapterContext {
  return {
    content: {
      id: 'content-more',
      userId: USER_ID,
      conversationId: null,
      title: input.title || '官方发布测试标题',
      content: input.content || '这是一段用于测试的正文内容。',
      tags: input.tags || '#AI #测试',
      mediaPaths: [input.videoPath, input.coverPath].filter(Boolean) as string[],
      collection: null,
      contentHash: 'hash-more',
      createdAt: 1,
      updatedAt: 1,
    },
    target: {
      id: 'target-more',
      contentId: 'content-more',
      userId: USER_ID,
      platform: input.platform,
      accountId: 'account-more',
      format: input.format,
      channel: 'official_api',
      variant: input.variant || {},
      snapshotHash: 'snap',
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
      id: 'account-more',
      userId: USER_ID,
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
    videoPath: input.videoPath || null,
    coverPath: input.coverPath || null,
  };
}

describe('B 站封面上传', () => {
  it('上传封面并把返回 URL 写入投稿体', async () => {
    const videoPath = media('bili.mp4', 'video-data');
    const coverPath = media('cover.png', 'cover-image-data');
    const calls: PublishHttpRequest[] = [];
    const http: PublishHttp = async (request) => {
      calls.push(request);
      const pathname = new URL(request.url).pathname;
      if (pathname.endsWith('/video/init')) {
        return response({ code: 0, data: { upload_token: 'u-token' } });
      }
      if (pathname === '/video/v2/upload') return response({ code: 0 });
      if (pathname.endsWith('/cover/upload')) {
        return response({ code: 0, data: { url: 'https://archive.biliimg.com/cover.png' } });
      }
      if (pathname.endsWith('/add-by-utoken')) {
        return response({ code: 0, data: { resource_id: 'BV1COVER' } });
      }
      return response({ code: 4000, message: `unexpected ${pathname}` }, 500);
    };
    const adapter = new BilibiliPublishAdapter({
      http,
      nowSeconds: () => 1700000000,
      nonce: () => 'cover-nonce',
    });
    const ctx = context({
      platform: 'bilibili',
      format: 'video',
      videoPath,
      coverPath,
      credentials: { clientId: 'client', appSecret: 'secret', accessToken: 'token' },
      variant: { partitionId: 229, tags: 'AI,测试' },
    });
    const result = await adapter.publish(ctx);
    expect(result.platformContentId).toBe('BV1COVER');
    const coverCall = calls.find((call) => new URL(call.url).pathname.endsWith('/cover/upload'))!;
    expect(coverCall.body).toBeInstanceOf(FormData);
    expect(coverCall.headers?.['x-bili-content-md5']).toBe(
      crypto.createHash('md5').update('cover-image-data').digest('hex'),
    );
    const submitCall = calls.find((call) => new URL(call.url).pathname.endsWith('/add-by-utoken'))!;
    expect(JSON.parse(String(submitCall.body)).cover).toBe('https://archive.biliimg.com/cover.png');
  });
});

describe('抖音官方发布适配器', () => {
  it('上传视频、创建作品、查询公开状态并采集指标', async () => {
    const videoPath = media('douyin.mp4', 'dy-video');
    const calls: PublishHttpRequest[] = [];
    const http: PublishHttp = async (request) => {
      calls.push(request);
      const pathname = new URL(request.url).pathname;
      if (pathname.endsWith('/upload_video/')) {
        return response({ extra: { error_code: 0 }, data: { error_code: 0, video: { video_id: 'dy-video-id' } } });
      }
      if (pathname.endsWith('/create_video/')) {
        return response({ extra: { error_code: 0 }, data: { error_code: 0, item_id: 'dy-item-id' } });
      }
      if (pathname.endsWith('/video_basic_info/')) {
        return response({ extra: { error_code: 0 }, data: { error_code: 0, list: [{ item_id: 'dy-item-id' }] } });
      }
      if (pathname.endsWith('/video_data/')) {
        return response({
          extra: { error_code: 0 },
          data: {
            error_code: 0,
            list: [{
              item_id: 'dy-item-id',
              statistics: { play_count: 100, digg_count: 8, comment_count: 2, share_count: 1, forward_count: 3 },
            }],
          },
        });
      }
      return response({ extra: { error_code: 4000, description: `unexpected ${pathname}` } }, 500);
    };
    const adapter = new DouyinPublishAdapter({ http });
    const ctx = context({
      platform: 'douyin',
      format: 'video',
      videoPath,
      title: '抖音接口测试',
      tags: '#AI #发布',
      credentials: { accessToken: 'dy-token', openId: 'dy-open-id' },
    });
    expect((await adapter.validate(ctx)).ok).toBe(true);
    const submitted = await adapter.publish(ctx);
    expect(submitted.platformContentId).toBe('dy-item-id');
    const createCall = calls.find((call) => new URL(call.url).pathname.endsWith('/create_video/'))!;
    expect(JSON.parse(String(createCall.body))).toEqual(expect.objectContaining({
      video_id: 'dy-video-id',
      text: '抖音接口测试 #AI #发布',
    }));
    const queried = await adapter.query({
      content: ctx.content,
      target: { ...ctx.target, platformContentId: 'dy-item-id' },
      account: ctx.account,
    });
    expect(queried.status).toBe('published');
    const metrics = await adapter.collectMetrics({
      content: ctx.content,
      target: { ...ctx.target, platformContentId: 'dy-item-id' },
      account: ctx.account,
    });
    expect(metrics).toEqual(expect.objectContaining({ views: 100, likes: 8, comments: 2, shares: 1 }));
  });
});

describe('微信公众号官方适配器', () => {
  it('获取令牌、上传封面、新增草稿、提交发布并查询结果', async () => {
    const coverPath = media('wechat-cover.jpg', 'wechat-cover');
    const calls: PublishHttpRequest[] = [];
    const http: PublishHttp = async (request) => {
      calls.push(request);
      const pathname = new URL(request.url).pathname;
      if (pathname === '/cgi-bin/token') {
        return response({ access_token: 'wx-token', expires_in: 7200 });
      }
      if (pathname === '/cgi-bin/material/add_material') {
        return response({ media_id: 'thumb-media-id', url: 'https://mmbiz.qpic.cn/cover' });
      }
      if (pathname === '/cgi-bin/draft/add') {
        return response({ media_id: 'draft-media-id' });
      }
      if (pathname === '/cgi-bin/freepublish/submit') {
        return response({ errcode: 0, errmsg: 'ok', publish_id: 'publish-id-1' });
      }
      if (pathname === '/cgi-bin/freepublish/get') {
        return response({
          publish_id: 'publish-id-1',
          publish_status: 0,
          article_id: 'article-1',
          article_detail: { item: [{ article_url: 'https://mp.weixin.qq.com/s/article-1' }] },
        });
      }
      return response({ errcode: 4000, errmsg: `unexpected ${pathname}` }, 500);
    };
    const adapter = new WechatOfficialPublishAdapter({ http });
    const ctx = context({
      platform: 'wechat',
      format: 'article',
      coverPath,
      title: '公众号接口测试',
      content: '第一段\n\n## 小标题\n- 要点一\n- 要点二',
      credentials: { appId: 'wx-app', appSecret: 'wx-secret' },
    });
    expect((await adapter.validate(ctx)).ok).toBe(true);
    const submitted = await adapter.publish(ctx);
    expect(submitted.platformContentId).toBe('publish-id-1');
    const draftCall = calls.find((call) => new URL(call.url).pathname === '/cgi-bin/draft/add')!;
    const draftBody = JSON.parse(String(draftCall.body));
    expect(draftBody.articles[0]).toEqual(expect.objectContaining({
      title: '公众号接口测试',
      thumb_media_id: 'thumb-media-id',
    }));
    expect(draftBody.articles[0].content).toContain('<h2>小标题</h2>');
    const queried = await adapter.query({
      content: ctx.content,
      target: { ...ctx.target, platformContentId: 'publish-id-1' },
      account: ctx.account,
    });
    expect(queried.status).toBe('published');
    expect(queried.platformUrl).toContain('article-1');
  });

  it('内容修订后更新已有草稿（不新建第二份草稿）并回传 remoteRef', async () => {
    const coverPath = media('wechat-cover-2.jpg', 'wechat-cover-2');
    const calls: PublishHttpRequest[] = [];
    const http: PublishHttp = async (request) => {
      calls.push(request);
      const pathname = new URL(request.url).pathname;
      if (pathname === '/cgi-bin/token') return response({ access_token: 'wx-token', expires_in: 7200 });
      if (pathname === '/cgi-bin/material/add_material') return response({ media_id: 'thumb-media-id-2' });
      if (pathname === '/cgi-bin/draft/update') return response({ errcode: 0, errmsg: 'ok' });
      if (pathname === '/cgi-bin/freepublish/submit') return response({ errcode: 0, errmsg: 'ok', publish_id: 'publish-id-2' });
      return response({ errcode: 4000, errmsg: `unexpected ${pathname}` }, 500);
    };
    const adapter = new WechatOfficialPublishAdapter({ http });
    const ctx = context({
      platform: 'wechat',
      format: 'article',
      coverPath,
      title: '修订后的标题',
      content: '修订后的正文',
      credentials: { appId: 'wx-app', appSecret: 'wx-secret' },
    });
    const result = await adapter.updateRemote(ctx, 'draft-media-id');
    expect(result.platformContentId).toBe('publish-id-2');
    expect(result.remoteRef).toBe('draft-media-id');
    const updateCall = calls.find((call) => new URL(call.url).pathname === '/cgi-bin/draft/update')!;
    const updateBody = JSON.parse(String(updateCall.body));
    expect(updateBody).toEqual(expect.objectContaining({ media_id: 'draft-media-id', index: 0 }));
    expect(updateBody.articles.title).toBe('修订后的标题');
    expect(calls.some((call) => new URL(call.url).pathname === '/cgi-bin/draft/add')).toBe(false);
  });
});

describe('微博官方文本适配器', () => {
  it('发布长文并通过单条微博接口查询数据', async () => {
    const requests: PublishHttpRequest[] = [];
    const http: PublishHttp = async (request) => {
      requests.push(request);
      const url = new URL(request.url);
      if (url.pathname === '/2/statuses/update.json') {
        return response({ id: 123, idstr: 'weibo-123', mid: '123', text: '微博测试' });
      }
      if (url.pathname === '/2/statuses/show.json') {
        return response({
          id: 123,
          idstr: 'weibo-123',
          reposts_count: 4,
          comments_count: 2,
          attitudes_count: 9,
        });
      }
      return response({ error: `unexpected ${url.pathname}`, error_code: 4000 }, 500);
    };
    const adapter = new WeiboPublishAdapter({ http });
    const ctx = context({
      platform: 'weibo',
      format: 'image_text',
      title: '微博接口测试',
      content: '这是一条超过一百四十字的测试内容。'.repeat(10),
      tags: '#AI #发布',
      credentials: { accessToken: 'weibo-token' },
    });
    const preflight = await adapter.validate(ctx);
    expect(preflight.ok).toBe(true);
    const submitted = await adapter.publish(ctx);
    expect(submitted).toEqual(expect.objectContaining({
      platformContentId: 'weibo-123',
      status: 'published',
    }));
    const publishRequest = requests[0];
    expect(String(publishRequest.body)).toContain('is_longtext=1');
    const queried = await adapter.query({
      content: ctx.content,
      target: { ...ctx.target, platformContentId: 'weibo-123' },
      account: ctx.account,
    });
    expect(queried.status).toBe('published');
    const metrics = await adapter.collectMetrics({
      content: ctx.content,
      target: { ...ctx.target, platformContentId: 'weibo-123' },
      account: ctx.account,
    });
    expect(metrics).toEqual(expect.objectContaining({ likes: 9, comments: 2, shares: 4 }));
  });
});

describe('发布中心 OAuth', () => {
  it('快手 OAuth：生成授权地址、state 绑定用户、换令牌并自动续期', async () => {
    let now = 1_700_000_000_000;
    let stateCounter = 0;
    const http: PublishHttp = async (request) => {
      const url = new URL(request.url);
      if (url.pathname === '/oauth2/access_token') {
        return response({
          result: 1,
          access_token: 'ks-access-1',
          refresh_token: 'ks-refresh-1',
          expires_in: 172800,
          open_id: 'ks-open-1',
          scopes: ['user_info', 'user_video_publish'],
        });
      }
      if (url.pathname === '/oauth2/refresh_token') {
        return response({
          result: 1,
          access_token: 'ks-access-2',
          refresh_token: 'ks-refresh-2',
          expires_in: 172800,
        });
      }
      return response({ result: 0, error_msg: `unexpected ${url.pathname}` }, 500);
    };
    const service = new PublishOAuthService({
      http,
      now: () => now,
      randomState: () => `state-ks-${++stateCounter}`,
    });
    setDefaultPublishOAuthService(service);
    const started = await service.start({
      userId: USER_ID,
      platform: 'kuaishou',
      label: '快手 OAuth 测试号',
      clientId: 'ks-app',
      clientSecret: 'ks-secret',
      redirectUri: 'https://example.test/api/publishing/oauth/kuaishou/callback',
    });
    const authUrl = new URL(started.authorizeUrl);
    expect(authUrl.searchParams.get('app_id')).toBe('ks-app');
    expect(authUrl.searchParams.get('scope')).toContain('user_video_publish');
    const completed = await service.complete({
      platform: 'kuaishou',
      code: 'ks-code',
      state: started.state,
    });
    expect(completed.account.label).toBe('快手 OAuth 测试号');
    const account = getPublishAccountWithCredentials(USER_ID, completed.account.id)!;
    expect(account.credentials.accessToken).toBe('ks-access-1');
    expect(listPublishAccounts(USER_ID, 'kuaishou').some((item) => item.id === completed.account.id)).toBe(true);

    now += 172800_000;
    updatePublishAccountCredentials(USER_ID, account.id, account.credentials, {
      expiresAt: now - 1000,
    });
    const refreshed = await service.refreshIfNeeded(
      USER_ID,
      getPublishAccountWithCredentials(USER_ID, account.id)!,
    );
    expect(refreshed.credentials.accessToken).toBe('ks-access-2');
    expect(refreshed.credentials.refreshToken).toBe('ks-refresh-2');
  });

  it('B 站 OAuth：网页授权地址与表单换令牌', async () => {
    const requests: PublishHttpRequest[] = [];
    const http: PublishHttp = async (request) => {
      requests.push(request);
      if (new URL(request.url).pathname === '/x/account-oauth2/v1/token') {
        return response({
          code: 0,
          data: {
            access_token: 'bili-access-token',
            refresh_token: 'bili-refresh-token',
            expires_in: 1_900_000_000,
            scopes: ['ARC_BASE'],
          },
        });
      }
      return response({ code: 1, message: 'unexpected' }, 500);
    };
    const service = new PublishOAuthService({
      http,
      now: () => 1_800_000_000_000,
      randomState: () => 'state-bili',
    });
    const started = await service.start({
      userId: USER_ID,
      platform: 'bilibili',
      label: 'B站 OAuth 测试号',
      clientId: 'bili-client',
      clientSecret: 'bili-secret',
      redirectUri: 'https://example.test/api/publishing/oauth/bilibili/callback',
    });
    const authUrl = new URL(started.authorizeUrl);
    expect(authUrl.hostname).toBe('account.bilibili.com');
    expect(authUrl.searchParams.get('client_id')).toBe('bili-client');
    expect(authUrl.searchParams.get('gourl')).toBe('https://example.test/api/publishing/oauth/bilibili/callback');
    const completed = await service.complete({
      platform: 'bilibili',
      code: 'bili-code',
      state: started.state,
    });
    expect(completed.account.platform).toBe('bilibili');
    expect(requests[0].body).toContain('grant_type=authorization_code');
    expect(requests[0].body).toContain('code=bili-code');
  });
});
