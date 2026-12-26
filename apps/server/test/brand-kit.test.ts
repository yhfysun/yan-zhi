import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { db } from '../src/db.js';
import {
  __resetBrandKitSchemaForTest,
  addBrandAsset,
  addBrandContentAsset,
  addBrandContentTask,
  addBrandExperimentReview,
  addBrandPattern,
  addBrandPerformanceSnapshot,
  buildBrandKitPrompt,
  computeBrandPerformance,
  ensureBrandKitSchema,
  getBrandKit,
  getBrandKitByWorkspace,
  importBrandPerformanceCsv,
  removeBrandAsset,
  upsertBrandKit,
} from '../src/services/brand-kit.js';

const USER = 'u_brand_kit_test';
const PROJECT = 'p_brand_kit_test';

function cleanup(): void {
  ensureBrandKitSchema();
  const kits = db.prepare('SELECT id FROM brand_kit WHERE user_id = ? AND project_id = ?').all(USER, PROJECT) as Array<{ id: string }>;
  for (const kit of kits) {
    db.prepare('DELETE FROM brand_kit_asset WHERE kit_id = ?').run(kit.id);
    db.prepare('DELETE FROM brand_reference_pattern WHERE kit_id = ?').run(kit.id);
    db.prepare('DELETE FROM brand_content_task WHERE kit_id = ?').run(kit.id);
    db.prepare('DELETE FROM brand_content_asset WHERE kit_id = ?').run(kit.id);
    db.prepare('DELETE FROM brand_performance_snapshot WHERE kit_id = ?').run(kit.id);
    db.prepare('DELETE FROM brand_experiment_review WHERE kit_id = ?').run(kit.id);
  }
  db.prepare('DELETE FROM brand_kit WHERE user_id = ? AND project_id = ?').run(USER, PROJECT);
}

describe('BrandKit 项目级品牌素材包', () => {
  beforeAll(() => {
    __resetBrandKitSchemaForTest();
    cleanup();
  });

  afterAll(() => {
    cleanup();
  });

  it('品牌事实保存会提升版本并保留结构化字段', () => {
    const first = upsertBrandKit(USER, PROJECT, {
      name: 'dadow 宠物品牌',
      workspaceDir: 'C:\\work\\dadow',
      brandName: 'dadow',
      positioning: '面向精致养宠人群',
      voice: '真实、克制、像养宠人说话',
      audience: '比熊泪痕\n狗狗出行',
      forbiddenClaims: '根治\n百分百',
      colors: '主色 #1F6B57',
    });
    expect(first.revision).toBe(1);
    expect(first.audience).toEqual(['比熊泪痕', '狗狗出行']);
    expect(getBrandKitByWorkspace(USER, 'C:/work/dadow/')?.name).toBe('dadow 宠物品牌');

    const second = upsertBrandKit(USER, PROJECT, {
      ...first,
      positioning: '面向重视人宠共同生活的养宠家庭',
    });
    expect(second.revision).toBe(2);
    expect(second.positioning).toContain('人宠共同生活');
    expect(getBrandKit(USER, PROJECT)?.forbiddenClaims).toContain('根治');
  });

  it('素材和规律卡带来源/授权并进入模型上下文', () => {
    const withAsset = addBrandAsset(USER, PROJECT, {
      kind: 'product',
      name: '比熊泪痕产品三视图',
      filePath: 'assets/product-views',
      license: '自有素材',
      licenseScope: '仅本品牌全渠道',
      expiresAt: Date.now() + 86_400_000,
    });
    expect(withAsset.assets).toHaveLength(1);
    expect(withAsset.assets[0]).toMatchObject({ kind: 'product', license: '自有素材' });

    const withPattern = addBrandPattern(USER, PROJECT, {
      platform: '小红书',
      goal: 'traffic',
      title: '问题先行的养宠干货',
      hook: '先问一个养宠人常见误区',
      structure: '误区 → 解释 → 三步做法 → 评论提问',
      rightsNote: '仅分析结构，禁止搬运原图原文',
    });
    expect(withPattern.patterns).toHaveLength(1);

    const withTask = addBrandContentTask(USER, PROJECT, {
      title: '比熊泪痕 15 秒成交视频 A 版',
      platform: '抖音',
      goal: 'conversion',
      format: 'short_video',
      patternId: withPattern.patterns[0].id,
      experimentVariable: '开头用真实养护场景替代产品自夸',
    });
    expect(withTask.contentTasks).toHaveLength(1);
    expect(withTask.contentTasks[0].brandRevision).toBeGreaterThan(0);
    expect(withTask.contentTasks[0].brief).toContain('购买理由');

    const withPerformance = addBrandPerformanceSnapshot(USER, PROJECT, {
      taskId: withTask.contentTasks[0].id,
      platform: '抖音',
      views: 10_000,
      completions: 3200,
      clicks: 500,
      orders: 25,
      gmvCents: 750_000,
      adSpendCents: 100_000,
      refundCents: 20_000,
      source: 'csv',
      note: '发布后 48 小时',
    });
    const metrics = computeBrandPerformance(withPerformance.performance[0]);
    expect(metrics.clickRate).toBeCloseTo(0.05);
    expect(metrics.conversionRate).toBeCloseTo(0.05);
    expect(metrics.roas).toBeCloseTo(7.5);
    expect(metrics.netRevenueCents).toBe(730_000);

    const prompt = buildBrandKitPrompt(withPerformance);
    expect(prompt).toContain('BrandKit v');
    expect(prompt).toContain('仅本品牌全渠道');
    expect(prompt).toContain('问题先行的养宠干货');
    expect(prompt).toContain('比熊泪痕 15 秒成交视频 A 版');
    expect(prompt).toContain('本次实验变量');
    expect(prompt).toContain('点击率 5.0%');
    expect(prompt).toContain('ROAS 7.50');
    expect(prompt).toContain('不复制原片、原声、肖像或品牌标识');
  });

  it('删除素材不删除品牌包', () => {
    const kit = getBrandKit(USER, PROJECT)!;
    const assetId = kit.assets[0].id;
    const after = removeBrandAsset(USER, PROJECT, assetId);
    expect(after?.assets).toHaveLength(0);
    expect(getBrandKit(USER, PROJECT)?.name).toBe('dadow 宠物品牌');
  });

  it('店铺插件声明内容资产、CSV 导入和经营复盘路由', () => {
    const source = readFileSync(resolve(__dirname, '../src/plugins/shop-ops.ts'), 'utf8');
    expect(source).toContain("'/brand-kits/:projectId/content-assets'");
    expect(source).toContain("'/brand-kits/:projectId/performance/import'");
    expect(source).toContain("'/brand-kits/:projectId/experiment-reviews'");
  });

  it('内容资产与 CSV 导入按作品 ID 或时间窗归因，未匹配数据保持 unlinked', () => {
    const before = getBrandKit(USER, PROJECT)!;
    const task = before.contentTasks[0];
    const withAsset = addBrandContentAsset(USER, PROJECT, {
      taskId: task.id,
      title: '比熊泪痕成交视频 A 版',
      platform: '抖音',
      format: 'short_video',
      platformContentId: 'dy_123456',
      contentUrl: 'https://www.douyin.com/video/123456',
      status: 'published',
      publishedAt: Date.now() - 2 * 60 * 60 * 1000,
    });
    const asset = withAsset.contentAssets.find((item) => item.platformContentId === 'dy_123456')!;
    expect(asset.taskId).toBe(task.id);

    const csv = [
      'platform,platform_content_id,采集时间,播放,点击,订单,gmv,ad_spend,refund,备注',
      `抖音,dy_123456,${Date.now()},10000,500,25,7500,1000,200,明确作品`,
      `抖音,,${Date.now()},8000,320,16,4800,800,100,时间窗`,
      `小红书,,${Date.now()},3000,90,3,900,200,0,未关联`,
    ].join('\n');
    const result = importBrandPerformanceCsv(USER, PROJECT, { csv });
    expect(result).toMatchObject({ imported: 3, skipped: 0 });
    expect(result.errors).toEqual([]);
    const imported = result.snapshots;
    expect(imported.find((item) => item.attributionConfidence === 'explicit_id')).toMatchObject({
      assetId: asset.id,
      taskId: task.id,
      gmvCents: 750_000,
    });
    expect(imported.find((item) => item.attributionConfidence === 'time_window')).toMatchObject({
      assetId: asset.id,
      taskId: task.id,
    });
    expect(imported.find((item) => item.attributionConfidence === 'unlinked')).toMatchObject({
      platform: '小红书',
    });
    const explicit = computeBrandPerformance(imported.find((item) => item.attributionConfidence === 'explicit_id')!);
    expect(explicit).toMatchObject({ clickRate: 0.05, conversionRate: 0.05, roas: 7.5, netRevenueCents: 730_000 });

    const prompt = buildBrandKitPrompt(result.kit);
    expect(prompt).toContain('内容资产');
    expect(prompt).toContain('dy_123456');
    expect(prompt).toContain('关联 explicit_id');

    const beforeRevision = result.kit.revision;
    const reviewed = addBrandExperimentReview(USER, PROJECT, {
      taskId: task.id,
      snapshotIds: imported.map((item) => item.id),
      verdict: 'validated',
      validatedRule: '真实养护场景开头能提高成交率',
      falsifiedHypothesis: '参数对比开头更适合成交',
      nextExperiment: '只替换前 3 秒钩子，其余镜头与投放保持一致',
    });
    expect(reviewed.revision).toBe(beforeRevision + 1);
    expect(reviewed.experimentReviews[0]).toMatchObject({
      verdict: 'validated',
      brandRevision: beforeRevision + 1,
      validatedRule: '真实养护场景开头能提高成交率',
    });
    const reviewPrompt = buildBrandKitPrompt(reviewed);
    expect(reviewPrompt).toContain('最近经营复盘');
    expect(reviewPrompt).toContain('下一实验');
  });
});
