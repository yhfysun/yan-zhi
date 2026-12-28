// 发布中心增强回归（2026-12-27）：media_relay / 失败单项重试 / url_clip / publish_dispatch。
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { relayContentMedia, extractImageSources } from '../src/services/publishing/media-relay';
import { extractArticleFromHtml, htmlToMarkdown } from '../src/services/publishing/url-clip';
import {
  resetPublishingAdapters, setPublishingAdapters, publishTargetNow,
  retryFailedTargetsForContent, retryPublishTarget,
} from '../src/services/publishing/orchestrator';
import {
  approvePublishTarget, createPublishAccount, createPublishContent, getPublishContent,
  listPublishAttempts, resetPublishTargetForRetry, updatePublishTargetAccount,
} from '../src/services/publishing/store';
import type { PublishAdapter } from '../src/services/publishing/types';
import { PublishDispatchTool } from '../../../packages/core/src/tool/builtin/publish-enqueue';

const uid = `pub-enhance-${Date.now()}`;
const tmpPng = path.join(os.tmpdir(), `yz-pub-test-${Date.now()}.png`);
fs.writeFileSync(tmpPng, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9]));

beforeAll(async () => {
  const { db } = await import('../src/db');
  db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
    .run(uid, uid, '!test-no-login', 0);
});

afterEach(() => {
  resetPublishingAdapters();
  vi.restoreAllMocks();
});

function caps(platform: string) {
  return {
    platform,
    label: platform,
    formats: ['image_text' as const, 'article' as const, 'video' as const],
    channels: ['official_api' as const],
    supportsAutoPublish: true,
    supportsQuery: true,
    supportsMetrics: false,
    credentialFields: [],
    notes: [],
  };
}

describe('media_relay 图片转存', () => {
  it('提取 Markdown 与 HTML 图片地址，跳过 data/blob', () => {
    const srcs = extractImageSources('![a](https://x.test/a.png) <img src="https://x.test/b.jpg"> ![d](data:image/png;base64,xx) ![dup](https://x.test/a.png)');
    expect(srcs).toEqual(['https://x.test/a.png', 'https://x.test/b.jpg']);
  });

  it('本地图片 → 上传 → URL 替换；单张失败跳过不阻塞', async () => {
    const content = `开头\n![图](${tmpPng})\n![坏](https://unreachable.invalid/x.png)\n结尾`;
    const upload = vi.fn(async (media: { src: string; filename: string }) => {
      if (media.src.includes('unreachable')) throw new Error('上传失败');
      return 'https://cdn.example.com/relayed.png';
    });
    const result = await relayContentMedia({
      content,
      upload,
      loadSource: async (src) => {
        if (src === tmpPng) {
          return { src, buffer: fs.readFileSync(tmpPng), mime: 'image/png', filename: path.basename(tmpPng) };
        }
        throw new Error('下载失败：HTTP 404');
      },
    });
    expect(result.relayed).toHaveLength(1);
    expect(result.content).toContain('https://cdn.example.com/relayed.png');
    expect(result.content).not.toContain(tmpPng);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0].src).toContain('unreachable');
  });

  it('发布时自动转存正文图片并回写内容哈希 + 记录 media_relay 尝试', async () => {
    const seen: string[] = [];
    const adapter: PublishAdapter = {
      platform: 'kuaishou',
      capabilities: caps('kuaishou'),
      validate: async () => ({ ok: true, errors: [], warnings: [] }),
      publish: async (ctx) => {
        seen.push(ctx.content.content);
        return { platformContentId: 'pc-1', status: 'submitted', raw: {} };
      },
      query: async () => ({ status: 'published', raw: {} }),
      uploadMedia: async () => 'https://cdn.example.com/relayed.png',
    };
    setPublishingAdapters({ kuaishou: adapter });
    const account = createPublishAccount(uid, { platform: 'kuaishou', credentials: { accessToken: 'tok' } });
    const content = createPublishContent(uid, {
      title: '带图文章', content: `正文 ![图](${tmpPng})`, mediaPaths: [tmpPng],
      targets: [{ platform: 'kuaishou' }],
    });
    const targetId = content.targets[0].id;
    updatePublishTargetAccount(uid, targetId, account.id);
    approvePublishTarget(uid, targetId);
    const beforeHash = getPublishContent(uid, content.id)!.contentHash;
    const next = await publishTargetNow(uid, targetId);
    expect(next.status).toBe('submitted');
    expect(seen[0]).toContain('https://cdn.example.com/relayed.png');
    expect(seen[0]).not.toContain(tmpPng);
    const after = getPublishContent(uid, content.id)!;
    expect(after.content).toContain('https://cdn.example.com/relayed.png');
    expect(after.contentHash).not.toBe(beforeHash);
    expect(listPublishAttempts(uid, targetId).some((a) => a.action === 'media_relay' && a.status === 'success')).toBe(true);
  });
});

describe('失败单项重试', () => {
  it('只重放失败项，成功/已提交目标不动；非失败状态拒绝重置', async () => {
    let bilibiliCalls = 0;
    let kuaishouCalls = 0;
    const failing: PublishAdapter = {
      platform: 'kuaishou',
      capabilities: caps('kuaishou'),
      validate: async () => ({ ok: true, errors: [], warnings: [] }),
      publish: async () => {
        kuaishouCalls += 1;
        throw new Error('模拟平台失败');
      },
      query: async () => ({ status: 'failed', raw: {} }),
    };
    const ok: PublishAdapter = {
      platform: 'bilibili',
      capabilities: caps('bilibili'),
      validate: async () => ({ ok: true, errors: [], warnings: [] }),
      publish: async () => {
        bilibiliCalls += 1;
        return { platformContentId: 'bili-1', status: 'submitted', raw: {} };
      },
      query: async () => ({ status: 'published', raw: {} }),
    };
    setPublishingAdapters({ kuaishou: failing, bilibili: ok });
    const accA = createPublishAccount(uid, { platform: 'kuaishou', credentials: { accessToken: 't1' } });
    const accB = createPublishAccount(uid, { platform: 'bilibili', credentials: { accessToken: 't2' } });
    const content = createPublishContent(uid, {
      title: '多目标重试样本', content: '正文',
      targets: [{ platform: 'kuaishou' }, { platform: 'bilibili' }],
    });
    const [t1, t2] = content.targets;
    updatePublishTargetAccount(uid, t1.id, accA.id);
    updatePublishTargetAccount(uid, t2.id, accB.id);
    approvePublishTarget(uid, t1.id);
    approvePublishTarget(uid, t2.id);
    await publishTargetNow(uid, t1.id);
    await publishTargetNow(uid, t2.id);
    const afterFirst = getPublishContent(uid, content.id)!;
    expect(afterFirst.targets.find((t) => t.id === t1.id)?.status).toBe('failed');
    expect(afterFirst.targets.find((t) => t.id === t2.id)?.status).toBe('submitted');
    expect(kuaishouCalls).toBe(1);
    expect(bilibiliCalls).toBe(1);

    // 成功目标不能重试
    expect(() => resetPublishTargetForRetry(uid, t2.id)).toThrow(/不能重试/);

    // 批量重试只重放失败项
    const results = await retryFailedTargetsForContent(uid, content.id);
    expect(results).toHaveLength(1);
    expect(results[0].targetId).toBe(t1.id);
    expect(results[0].ok).toBe(true);
    expect(kuaishouCalls).toBeGreaterThanOrEqual(1);
    expect(bilibiliCalls).toBe(1);
  });

  it('单项重试接口函数：重置后进入队列', async () => {
    const adapter: PublishAdapter = {
      platform: 'kuaishou',
      capabilities: caps('kuaishou'),
      validate: async () => ({ ok: true, errors: [], warnings: [] }),
      publish: async () => ({ platformContentId: 'pc-2', status: 'submitted', raw: {} }),
      query: async () => ({ status: 'published', raw: {} }),
    };
    setPublishingAdapters({ kuaishou: adapter });
    const account = createPublishAccount(uid, { platform: 'kuaishou', credentials: { accessToken: 'tok' } });
    const content = createPublishContent(uid, { title: '单项重试', content: '正文', targets: [{ platform: 'kuaishou' }] });
    const targetId = content.targets[0].id;
    updatePublishTargetAccount(uid, targetId, account.id);
    approvePublishTarget(uid, targetId);
    // 人为置为失败
    const { db } = await import('../src/db');
    db.prepare("UPDATE publish_target SET status = 'failed' WHERE id = ?").run(targetId);
    const result = await retryPublishTarget(uid, targetId);
    expect(result.queued).toBe(true);
    expect(['queued', 'submitted']).toContain(result.target.status);
  });
});

describe('url_clip 采集翻新', () => {
  it('HTML 正文提取转 Markdown：标题/段落/列表/图片/链接', () => {
    const html = `<html><head><title>旧文标题</title><script>bad()</script></head>
      <body><nav>导航广告</nav><article><h1>旧文标题</h1>
      <p>第一段有<a href="https://example.com/a">链接</a>和<strong>加粗</strong>。</p>
      <ul><li>要点一</li><li>要点二</li></ul>
      <p><img src="https://example.com/pic.png" alt="配图"></p>
      <blockquote>引用一句</blockquote></article><footer>版权</footer></body></html>`;
    const article = extractArticleFromHtml(html, 'https://example.com/old');
    expect(article.title).toBe('旧文标题');
    expect(article.markdown).toContain('# 旧文标题');
    expect(article.markdown).toContain('第一段有');
    expect(article.markdown).toContain('[链接](https://example.com/a)');
    expect(article.markdown).toContain('**加粗**');
    expect(article.markdown).toContain('- 要点一');
    expect(article.markdown).toContain('![配图](https://example.com/pic.png)');
    expect(article.markdown).toContain('> 引用一句');
    expect(article.markdown).not.toContain('bad()');
    expect(article.markdown).not.toContain('导航广告');
    expect(article.excerpt.length).toBeGreaterThan(0);
    expect(htmlToMarkdown('<p>纯文本</p>')).toBe('纯文本');
  });
});

describe('publish_dispatch 工具封装', () => {
  it('schema 支持 targets[] 与 mode（draft / update-draft）', () => {
    const tool = new PublishDispatchTool();
    expect(tool.name).toBe('publish_dispatch');
    expect(tool.inputSchema.properties.targets).toBeTruthy();
    expect(tool.inputSchema.properties.mode.enum).toEqual(['draft', 'update-draft']);
  });
});
