import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToolRegistry } from '@yan-zhi/core';
import {
  RESEARCH_LIMITS,
  ResearchError,
  ResearchCallGuard,
  getResearchChannelCatalog,
  isPrivateAddress,
  readResearch,
  researchCallGuard,
  searchResearch,
  validateResearchUrl,
} from '../src/research/connectors.js';
import { registerResearchTools, RESEARCH_TOOL_NAMES } from '../src/research/tools.js';
import { classifyToolAction } from '../src/tool-permission.js';

vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(async () => [{ address: '8.8.8.8', family: 4 }]),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('built-in research connectors', () => {
  it('keeps the exposed tool set stable and classifies every research tool as read-only', () => {
    const registry = new ToolRegistry();
    registerResearchTools(registry);
    expect(registry.names().sort()).toEqual([...RESEARCH_TOOL_NAMES].sort());
    for (const name of RESEARCH_TOOL_NAMES) {
      expect(classifyToolAction(name), name).toBe('read');
    }
  });

  it('declares public and limited channels without requiring an external CLI', () => {
    const channels = getResearchChannelCatalog();
    expect(channels.find((channel) => channel.key === 'web')?.status).toBe('ready');
    expect(channels.find((channel) => channel.key === 'bilibili')?.status).toBe('ready');
    expect(channels.find((channel) => channel.key === 'xiaohongshu')?.status).toBe('limited');
  });

  it('rejects loopback, private, link-local and local-file targets before fetching', async () => {
    expect(isPrivateAddress('127.0.0.1')).toBe(true);
    expect(isPrivateAddress('10.10.0.1')).toBe(true);
    expect(isPrivateAddress('169.254.169.254')).toBe(true);
    expect(isPrivateAddress('::1')).toBe(true);
    expect(isPrivateAddress('8.8.8.8')).toBe(false);

    await expect(validateResearchUrl('file:///C:/secret.txt')).rejects.toMatchObject({ code: 'BAD_INPUT' });
    await expect(validateResearchUrl('http://localhost:3001/api')).rejects.toMatchObject({ code: 'BAD_INPUT' });
    await expect(validateResearchUrl('http://169.254.169.254/latest/meta-data')).rejects.toMatchObject({ code: 'BAD_INPUT' });
    await expect(readResearch({ url: 'http://127.0.0.1/private' })).rejects.toBeInstanceOf(ResearchError);
  });

  it('rejects empty search input before any network request', async () => {
    await expect(searchResearch({ query: '   ' })).rejects.toMatchObject({
      code: 'BAD_INPUT',
      message: '检索词不能为空。',
    });
  });

  it('parses the first-party web search RSS connector', async () => {
    const fetchMock = vi.fn(async () => new Response(`
      <rss><channel>
        <item><title>官方文档</title><link>https://example.com/doc</link><description>可核验的公开说明</description></item>
        <item><title>社区实践</title><link>https://example.com/post</link><description>个人使用经验</description></item>
      </channel></rss>
    `, { status: 200, headers: { 'content-type': 'application/rss+xml; charset=utf-8' } }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await searchResearch({ query: '联网调研', channels: ['web'], limit: 2 });
    expect(result.ok).toBe(true);
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({
      sourceId: 'S1',
      channel: 'web',
      title: '官方文档',
      url: 'https://example.com/doc',
    });
    expect(result.items[1].sourceId).toBe('S2');
    expect(result.budget).toMatchObject({
      action: 'search',
      maxSources: RESEARCH_LIMITS.maxSourcesPerSearch,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('caps a joint search at the shared source budget and reports truncation', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes('api.bilibili.com')) {
        return Response.json({
          code: 0,
          data: {
            result: Array.from({ length: 10 }, (_, index) => ({
              title: `B站 ${index}`,
              bvid: `BVbili${index}`,
              description: '公开视频',
              author: 'UP',
            })),
          },
        });
      }
      if (target.includes('api.github.com')) {
        return Response.json({
          items: Array.from({ length: 10 }, (_, index) => ({
            full_name: `owner/repo-${index}`,
            description: '公开仓库',
            html_url: `https://github.com/owner/repo-${index}`,
            owner: { login: 'owner' },
          })),
        });
      }
      const items = Array.from({ length: 10 }, (_, index) => `
        <item>
          <title>网页 ${index}</title>
          <link>https://example.com/${index}</link>
          <description>公开网页</description>
        </item>
      `).join('');
      return new Response(`<rss><channel>${items}</channel></rss>`, {
        status: 200,
        headers: { 'content-type': 'application/rss+xml' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await searchResearch({
      query: '联合检索',
      channels: ['web', 'bilibili', 'github'],
      limit: 10,
    }, undefined, { guard: new ResearchCallGuard() });

    expect(result.items).toHaveLength(RESEARCH_LIMITS.maxSourcesPerSearch);
    expect(result.items.map((item) => item.sourceId)).toEqual(
      Array.from({ length: RESEARCH_LIMITS.maxSourcesPerSearch }, (_, index) => `S${index + 1}`),
    );
    expect(result.budget).toMatchObject({
      requestedSources: 30,
      truncated: false,
    });
  });

  it('preserves a requested source id when reading content', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      '<html><head><title>公开资料</title></head><body><article><p>这是一段超过二十四个字符的公开资料正文，用于验证来源编号能够稳定透传。</p></article></body></html>',
      { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
    )));

    const result = await readResearch({
      url: 'https://8.8.8.8/source',
      sourceId: 'S2',
    }, undefined, { guard: new ResearchCallGuard() });

    expect(result.sourceId).toBe('S2');
    expect(result.items[0].sourceId).toBe('S2');
    expect(result.budget.action).toBe('read');
  });

  it('reads public YouTube captions and keeps the requested source id', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes('/watch')) {
        return new Response(`
          <html>
            <head><title>公开历史课 - YouTube</title></head>
            <body>
              <script>
                var ytInitialPlayerResponse = {
                  "videoDetails": {
                    "title": "公开历史课",
                    "author": "公开历史频道",
                    "shortDescription": "介绍五四运动的公开课程。",
                    "lengthSeconds": "120"
                  },
                  "captions": {
                    "playerCaptionsTracklistRenderer": {
                      "captionTracks": [{
                        "baseUrl": "https://www.youtube.com/api/timedtext?v=fixture&lang=zh-Hans",
                        "languageCode": "zh-Hans",
                        "name": { "simpleText": "中文（自动）" }
                      }]
                    }
                  },
                  "microformat": {
                    "playerMicroformatRenderer": {
                      "publishDate": "2026-05-01"
                    }
                  }
                };
              </script>
            </body>
          </html>
        `, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
      }
      return Response.json({
        events: [
          { segs: [{ utf8: '第一句公开字幕' }] },
          { segs: [{ utf8: '第二句公开字幕' }] },
        ],
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await readResearch({
      url: 'https://www.youtube.com/watch?v=fixture',
      transcriptOnly: true,
      sourceId: 'S5',
    }, undefined, { guard: new ResearchCallGuard() });

    expect(result.items[0]).toMatchObject({
      sourceId: 'S5',
      channel: 'youtube',
      title: '公开历史课',
      author: '公开历史频道',
    });
    expect(result.items[0].text).toContain('第一句公开字幕');
    expect(result.items[0].text).toContain('第二句公开字幕');
    expect(result.budget.action).toBe('transcript');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns a clear not-found error when YouTube has no public captions', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(`
      <html><body><script>
        var ytInitialPlayerResponse = {
          "videoDetails": { "title": "无字幕视频", "author": "频道" }
        };
      </script></body></html>
    `, { status: 200, headers: { 'content-type': 'text/html' } })));

    await expect(readResearch({
      url: 'https://youtu.be/noCaptions',
      transcriptOnly: true,
    }, undefined, { guard: new ResearchCallGuard() })).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: '该 YouTube 视频没有公开字幕轨道。',
    });
  });

  it('reads public YouTube video metadata without a transcript', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(`
      <html><body><script>
        var ytInitialPlayerResponse = {
          "videoDetails": {
            "title": "公开视频详情",
            "author": "公开频道",
            "shortDescription": "这是一个可公开读取的视频说明。",
            "lengthSeconds": "90"
          },
          "microformat": {
            "playerMicroformatRenderer": {
              "publishDate": "2026-04-20"
            }
          }
        };
      </script></body></html>
    `, { status: 200, headers: { 'content-type': 'text/html' } })));

    const result = await readResearch({
      url: 'https://www.youtube.com/watch?v=metadataOnly',
    }, undefined, { guard: new ResearchCallGuard() });

    expect(result.items[0]).toMatchObject({
      channel: 'youtube',
      title: '公开视频详情',
      author: '公开频道',
    });
    expect(result.items[0].text).toContain('可公开读取的视频说明');
  });

  it('reads an authenticated Xiaohongshu note with images and public comments', async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      expect(new Headers(init?.headers).get('cookie')).toContain('web_session=fixture');
      return new Response(`
        <html>
          <head><title>公开笔记 - 小红书</title></head>
          <body>
            <script>
              window.__INITIAL_STATE__ = {
                "note": {
                  "noteDetailMap": {
                    "note-fixture": {
                      "note": {
                        "noteId": "note-fixture",
                        "title": "五四运动史料阅读笔记",
                        "desc": "整理公开史料、纪录片与引用格式。\\n#历史 #五四运动",
                        "user": { "nickname": "公开作者" },
                        "imageList": [
                          { "urlDefault": "https://sns-img.example.com/1.jpg" },
                          { "urlPre": "https://sns-img.example.com/2.jpg" }
                        ],
                        "comments": {
                          "list": [
                            {
                              "content": "这条公开评论补充了书目。",
                              "userInfo": { "nickname": "评论者" },
                              "likeCount": "7"
                            }
                          ]
                        },
                        "time": 1777777777000
                      }
                    }
                  }
                }
              };
            </script>
          </body>
        </html>
      `, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await readResearch({
      url: 'https://www.xiaohongshu.com/explore/note-fixture',
      sourceId: 'S6',
    }, undefined, {
      guard: new ResearchCallGuard(),
      auth: { xiaohongshuCookie: 'web_session=fixture; a1=public' },
    });

    expect(result.items[0]).toMatchObject({
      sourceId: 'S6',
      channel: 'xiaohongshu',
      title: '五四运动史料阅读笔记',
      author: '公开作者',
      images: [
        'https://sns-img.example.com/1.jpg',
        'https://sns-img.example.com/2.jpg',
      ],
      comments: [{
        author: '评论者',
        text: '这条公开评论补充了书目。',
        likes: 7,
      }],
    });
    expect(result.items[0].text).toContain('整理公开史料');
    expect(result.items[0].text).toContain('评论者');
  });

  it('requires an explicit Xiaohongshu account connection when the note needs login', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(`
      <html><body>
        <div>登录后查看笔记</div>
        <script>window.__INITIAL_STATE__ = {};</script>
      </body></html>
    `, { status: 200, headers: { 'content-type': 'text/html' } })));

    await expect(readResearch({
      url: 'https://www.xiaohongshu.com/explore/private-note',
    }, undefined, { guard: new ResearchCallGuard() })).rejects.toMatchObject({
      code: 'AUTH_REQUIRED',
      message: '该小红书内容需要登录，请先在联网调研中连接小红书账号。',
    });
  });

  it('falls back to the public index when the Bilibili search API is blocked', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes('api.bilibili.com')) {
        return new Response('blocked', { status: 412 });
      }
      return new Response(`
        <rss><channel>
          <item>
            <title>五四运动公开视频</title>
            <link>https://www.bilibili.com/video/BV1example</link>
            <description>公开索引结果</description>
          </item>
        </channel></rss>
      `, { status: 200, headers: { 'content-type': 'application/rss+xml; charset=utf-8' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const result = await searchResearch({ query: '五四运动', channels: ['bilibili'], limit: 2 });
    expect(result.ok).toBe(true);
    expect(result.failures).toEqual([]);
    expect(result.items[0]).toMatchObject({
      channel: 'bilibili',
      url: 'https://www.bilibili.com/video/BV1example',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('research call guard', () => {
  it('shares the same user quota across conversations and tool entry points', () => {
    const guard = new ResearchCallGuard({
      maxCallsPerMinute: { search: 2, read: 2, transcript: 2 },
    });

    guard.consume('search', { userId: 'user-1', conversationId: 'conv-a' });
    guard.consume('search', { userId: 'user-1', conversationId: 'conv-b' });

    expect(() => guard.consume('search', {
      userId: 'user-1',
      conversationId: 'conv-c',
    })).toThrowError(expect.objectContaining({
      code: 'RATE_LIMITED',
      message: '联网调研调用过于频繁，请稍后再试。',
    }));
    expect(() => guard.consume('search', {
      userId: 'user-2',
      conversationId: 'conv-a',
    })).not.toThrow();
  });

  it('enforces a conversation-wide call budget', () => {
    const guard = new ResearchCallGuard({
      maxCallsPerMinute: { search: 10, read: 10, transcript: 10 },
      maxConversationCallsPerMinute: 2,
    });

    guard.consume('search', { userId: 'user-1', conversationId: 'conv-a' });
    guard.consume('read', { userId: 'user-1', conversationId: 'conv-a' });

    expect(() => guard.consume('transcript', {
      userId: 'user-1',
      conversationId: 'conv-a',
    })).toThrowError(expect.objectContaining({
      code: 'RATE_LIMITED',
      hint: '每个会话每分钟最多 2 次调研调用。',
    }));
  });

  it('applies the same shared quota to built-in tool calls', async () => {
    researchCallGuard.reset();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(`
      <rss><channel><item>
        <title>配额测试</title>
        <link>https://example.com/quota</link>
        <description>公开来源</description>
      </item></channel></rss>
    `, { status: 200, headers: { 'content-type': 'application/rss+xml' } })));
    const registry = new ToolRegistry();
    registerResearchTools(registry);
    const context = { userId: 'tool-quota-user', conversationId: 'tool-quota-conv' };

    for (let index = 0; index < 20; index += 1) {
      const result = await registry.execute('research_search', {
        query: `配额 ${index}`,
        channels: ['web'],
        limit: 1,
      }, context);
      expect(result.isError).toBe(false);
    }
    const limited = await registry.execute('research_search', {
      query: '超过配额',
      channels: ['web'],
      limit: 1,
    }, context);
    const payload = JSON.parse(String(limited.content?.[0]?.text || '{}'));

    expect(limited.isError).toBe(true);
    expect(payload).toMatchObject({
      ok: false,
      error: {
        code: 'RATE_LIMITED',
      },
    });
    researchCallGuard.reset();
  });
});
