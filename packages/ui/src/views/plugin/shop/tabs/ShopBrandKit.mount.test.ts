// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import ElementPlus from 'element-plus';

const kit = {
  id: 'bk1',
  userId: 'u1',
  projectId: 'p1',
  workspaceDir: 'C:/work/dadow',
  name: 'dadow 宠物品牌',
  brandName: 'dadow',
  positioning: '面向精致养宠人群',
  voice: '真实、克制',
  values: ['人宠共同生活'],
  forbiddenClaims: ['根治'],
  colors: ['主色 #1F6B57'],
  typography: ['思源黑体'],
  audience: ['比熊泪痕'],
  revision: 3,
  assets: [{
    id: 'a1', kitId: 'bk1', kind: 'product', name: '比熊产品三视图',
    filePath: 'assets/views', license: '自有素材', createdAt: 1, updatedAt: 1,
  }],
  patterns: [{
    id: 'r1', kitId: 'bk1', platform: '小红书', goal: 'traffic', title: '问题先行的养宠干货',
    hook: '先说常见误区', structure: '误区→解释→做法', active: true, createdAt: 1, updatedAt: 1,
  }],
  contentTasks: [{
    id: 't1', kitId: 'bk1', title: '比熊泪痕 15 秒成交视频 A 版', platform: '抖音',
    goal: 'conversion', format: 'short_video', patternId: 'r1', brandRevision: 3,
    experimentVariable: '真实养护场景开头', status: 'draft', createdAt: 1, updatedAt: 1,
  }],
  contentAssets: [{
    id: 'ca1', kitId: 'bk1', taskId: 't1', title: '比熊泪痕 15 秒成交视频 A 版成片',
    platform: '抖音', format: 'short_video', platformContentId: 'douyin_123', status: 'published',
    publishedAt: 1766635200000, contentUrl: 'https://example.com/video/123', createdAt: 1, updatedAt: 1,
  }],
  performance: [{
    id: 's1', kitId: 'bk1', taskId: 't1', platform: '抖音', capturedAt: 1,
    views: 10000, completions: 3200, clicks: 500, orders: 25,
    gmvCents: 750000, adSpendCents: 100000, refundCents: 20000,
    assetId: 'ca1', source: 'csv', attributionConfidence: 'explicit_id',
    attributionNote: 'CSV 按作品 ID 明确关联', note: '发布后 48 小时', createdAt: 1,
  }],
  experimentReviews: [{
    id: 'rv1', kitId: 'bk1', taskId: 't1', snapshotIds: ['s1'], verdict: 'validated',
    validatedRule: '真实养护场景开头提升 3 秒留存', nextExperiment: '下一版只改变 CTA',
    brandRevision: 4, createdAt: 2,
  }],
  createdAt: 1,
  updatedAt: 1,
};

vi.mock('../useBrandKitApi', async () => ({
  loadBrandKit: vi.fn(async () => kit),
  saveBrandKit: vi.fn(async () => kit),
  addBrandKitAsset: vi.fn(async () => kit),
  deleteBrandKitAsset: vi.fn(async () => kit),
  addBrandKitPattern: vi.fn(async () => kit),
  deleteBrandKitPattern: vi.fn(async () => kit),
  addBrandContentTask: vi.fn(async () => kit),
  deleteBrandContentTask: vi.fn(async () => kit),
  addBrandContentAsset: vi.fn(async () => kit),
  deleteBrandContentAsset: vi.fn(async () => kit),
  importBrandPerformanceCsv: vi.fn(async () => ({
    imported: 1, skipped: 0, errors: [], warnings: [], snapshots: kit.performance, kit,
  })),
  addBrandExperimentReview: vi.fn(async () => kit),
  deleteBrandExperimentReview: vi.fn(async () => kit),
  addBrandPerformanceSnapshot: vi.fn(async () => kit),
  deleteBrandPerformanceSnapshot: vi.fn(async () => kit),
}));

import ShopBrandKit from './ShopBrandKit.vue';

let app: App | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
});

describe('ShopBrandKit', () => {
  it('装载项目品牌事实、授权素材、规律卡和内容任务', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp({
      render: () => h(ShopBrandKit as never, {
        projectId: 'p1',
        projectTitle: 'dadow',
        workspaceDir: 'C:/work/dadow',
      }),
    });
    app.use(ElementPlus);
    app.mount(host);
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();

    expect(host.textContent).toContain('品牌素材包');
    expect(host.textContent).toContain('品牌事实');
    expect(host.textContent).toContain('授权素材');
    expect(host.textContent).toContain('内容规律卡');
    expect(host.textContent).toContain('内容任务');
    expect(host.textContent).toContain('内容资产');
    expect(host.textContent).toContain('经营反馈');
    expect(host.textContent).toContain('实验复盘');
    expect(host.textContent).toContain('比熊产品三视图');
    expect(host.textContent).toContain('问题先行的养宠干货');
    expect(host.textContent).toContain('比熊泪痕 15 秒成交视频 A 版');
    expect(host.textContent).toContain('比熊泪痕 15 秒成交视频 A 版成片');
    expect(host.textContent).toContain('点击率 5.0%');
    expect(host.textContent).toContain('ROAS 7.50');
    expect(host.textContent).toContain('ID 明确关联');
    expect(host.textContent).toContain('真实养护场景开头提升 3 秒留存');
    expect(host.textContent).toContain('CSV 批量导入');
    expect(host.textContent).toContain('v3');
  });
});
