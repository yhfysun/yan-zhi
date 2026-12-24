import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { db } from '../src/db.js';
import { PublishAdapterError } from '../src/services/publishing/adapters/common.js';
import {
  publishTargetNow,
  refreshPublishTarget,
  resetPublishingAdapters,
  setPublishingAdapters,
} from '../src/services/publishing/orchestrator.js';
import {
  approvePublishTarget,
  createPublishAccount,
  createPublishContent,
  ensurePublishingForLegacyQueueRow,
  getPublishTarget,
  listPublishAccounts,
  listPublishAttempts,
  listPublishMetrics,
  markLegacyPublishedInPublishing,
  recoverInterruptedPublishTargets,
  updatePublishTargetAccount,
} from '../src/services/publishing/store.js';
import type { PublishAdapter } from '../src/services/publishing/types.js';

const USER_ID = 'user_publish_test';
let tempDir = '';
let videoPath = '';

beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-publishing-store-'));
  videoPath = path.join(tempDir, 'video.mp4');
  fs.writeFileSync(videoPath, Buffer.from('test-video'));
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run(USER_ID, USER_ID, '!test', 0);
});

afterAll(() => {
  try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
});

afterEach(() => {
  resetPublishingAdapters();
});

function fakeAdapter(overrides: Partial<PublishAdapter> = {}): PublishAdapter & {
  publish: ReturnType<typeof vi.fn>;
  query: ReturnType<typeof vi.fn>;
  validate: ReturnType<typeof vi.fn>;
} {
  const publish = vi.fn(async () => ({
    platformContentId: 'platform-video-1',
    status: 'under_review' as const,
    raw: { ok: true },
  }));
  const query = vi.fn(async () => ({
    status: 'published' as const,
    platformUrl: 'https://example.test/v/1',
    raw: { state: 'published' },
  }));
  const validate = vi.fn(async () => ({ ok: true, errors: [], warnings: [] }));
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
    validate,
    publish,
    query,
    collectMetrics: async () => ({ views: 50, likes: 4, comments: 1, raw: { captured: true } }),
    ...overrides,
  } as any;
}

describe('发布中心存储与编排', () => {
  it('账号凭据加密落库，列表接口不返回 secret', () => {
    const account = createPublishAccount(USER_ID, {
      platform: 'kuaishou',
      label: '快手测试号',
      credentials: { appId: 'app-public', accessToken: 'secret-token-value' },
    });
    const raw = db.prepare('SELECT credential_enc FROM publish_account WHERE id = ?').get(account.id) as any;
    expect(raw.credential_enc).not.toContain('secret-token-value');
    const listed = listPublishAccounts(USER_ID, 'kuaishou');
    expect(listed.find((item) => item.id === account.id)).toBeTruthy();
    expect(JSON.stringify(listed)).not.toContain('secret-token-value');
  });

  it('确认后走确定性适配器：提交进入审核，查询后才变已发布并采集指标', async () => {
    const adapter = fakeAdapter();
    setPublishingAdapters({ kuaishou: adapter });
    const account = createPublishAccount(USER_ID, {
      platform: 'kuaishou',
      label: '快手测试号 2',
      credentials: { appId: 'app', accessToken: 'token' },
    });
    const content = createPublishContent(USER_ID, {
      title: '发布中心测试视频',
      content: '测试描述',
      tags: '#AI',
      mediaPaths: [videoPath],
      targets: [{ platform: 'kuaishou' }],
    });
    let target = content.targets[0];
    target = updatePublishTargetAccount(USER_ID, target.id, account.id);
    target = approvePublishTarget(USER_ID, target.id);
    expect(target.status).toBe('approved');

    target = await publishTargetNow(USER_ID, target.id);
    expect(target.status).toBe('under_review');
    expect(target.platformContentId).toBe('platform-video-1');
    expect(adapter.publish).toHaveBeenCalledTimes(1);

    await expect(publishTargetNow(USER_ID, target.id)).rejects.toMatchObject({
      code: 'TARGET_NOT_APPROVED',
    });

    target = await refreshPublishTarget(USER_ID, target.id);
    expect(target.status).toBe('published');
    expect(target.platformUrl).toBe('https://example.test/v/1');
    expect(listPublishAttempts(USER_ID, target.id).length).toBeGreaterThanOrEqual(2);
    const metrics = listPublishMetrics(USER_ID, target.id);
    expect(metrics[0]).toEqual(expect.objectContaining({ views: 50, likes: 4, comments: 1 }));
  });

  it('提交后结果未知进入 unknown，不能直接重试', async () => {
    const adapter = fakeAdapter({
      publish: vi.fn(async () => {
        throw new PublishAdapterError('网关断开，结果未知', {
          code: 'NETWORK_UNKNOWN',
          outcomeUnknown: true,
        });
      }),
    });
    setPublishingAdapters({ kuaishou: adapter });
    const account = createPublishAccount(USER_ID, {
      platform: 'kuaishou',
      label: '快手测试号 3',
      credentials: { appId: 'app', accessToken: 'token' },
    });
    const content = createPublishContent(USER_ID, {
      title: '结果未知测试',
      mediaPaths: [videoPath],
      targets: [{ platform: 'kuaishou' }],
    });
    let target = content.targets[0];
    target = updatePublishTargetAccount(USER_ID, target.id, account.id);
    target = approvePublishTarget(USER_ID, target.id);
    target = await publishTargetNow(USER_ID, target.id);
    expect(target.status).toBe('unknown');
    await expect(publishTargetNow(USER_ID, target.id)).rejects.toMatchObject({
      code: 'TARGET_NOT_APPROVED',
    });
  });

  it('旧 publish_queue 会映射成兼容内容与目标，状态可双向同步', () => {
    const id = 'legacy-publish-test';
    const now = Date.now();
    db.prepare(`
      INSERT INTO publish_queue (
        id, user_id, platform, title, content, media_paths_json, tags, status, created_at, updated_at
      ) VALUES (?, ?, 'bilibili', ?, ?, ?, ?, 'approved', ?, ?)
    `).run(id, USER_ID, '旧队列 B 站稿件', '正文', JSON.stringify([videoPath]), '#测试', now, now);
    const row = db.prepare('SELECT * FROM publish_queue WHERE id = ?').get(id) as any;
    const publishing = ensurePublishingForLegacyQueueRow(row);
    expect(publishing?.targets[0]).toEqual(expect.objectContaining({
      platform: 'bilibili',
      channel: 'official_api',
      status: 'approved',
      legacySource: true,
    }));
    db.prepare("UPDATE publish_queue SET status = 'pending' WHERE id = ?").run(id);
    const reset = ensurePublishingForLegacyQueueRow(db.prepare('SELECT * FROM publish_queue WHERE id = ?').get(id));
    expect(reset?.targets[0].status).toBe('pending_confirm');
    markLegacyPublishedInPublishing(USER_ID, id, 'https://www.bilibili.com/video/BV1LEGACY');
    const target = getPublishTarget(USER_ID, publishing!.targets[0].id)!;
    expect(target.status).toBe('published');
  });

  it('服务重启时把 queued/uploading 收敛为失败，不自动重发', () => {
    const account = createPublishAccount(USER_ID, {
      platform: 'kuaishou',
      label: '恢复测试号',
      credentials: { appId: 'app', accessToken: 'token' },
    });
    const content = createPublishContent(USER_ID, {
      title: '恢复测试',
      mediaPaths: [videoPath],
      targets: [{ platform: 'kuaishou' }],
    });
    let target = content.targets[0];
    target = updatePublishTargetAccount(USER_ID, target.id, account.id);
    target = approvePublishTarget(USER_ID, target.id);
    db.prepare("UPDATE publish_target SET status = 'uploading' WHERE id = ?").run(target.id);
    const recovered = recoverInterruptedPublishTargets();
    expect(recovered).toBeGreaterThan(0);
    const after = getPublishTarget(USER_ID, target.id)!;
    expect(after.status).toBe('failed');
    expect(after.lastErrorCode).toBe('SERVER_RESTARTED');
  });
});
