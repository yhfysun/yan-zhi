import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { db } from '../src/db.js';
import { __resetBrandKitSchemaForTest, upsertBrandKit } from '../src/services/brand-kit.js';
import { __resetVisualProjectSchemaForTest } from '../src/services/visual-project-store.js';
import visualStudioRoutes from '../src/routes/visual-studio.js';

// loopback 请求在 authMiddleware 下恒为 guest；路由测试数据必须落在同一身份下。
const USER = 'guest';
let server: Server;
let base = '';

describe('视觉创作共享路由（不依赖 shop-ops 插件）', () => {
  beforeAll(async () => {
    __resetBrandKitSchemaForTest();
    __resetVisualProjectSchemaForTest();
    db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(USER, USER, 'x', Date.now());
    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use('/api/visual', visualStudioRoutes);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as any;
    base = `http://127.0.0.1:${addr.port}/api/visual`;
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    db.prepare('DELETE FROM brand_kit WHERE user_id = ?').run(USER);
  });

  it('样板目录返回 4 个原创样板，缩略图可加载且来源可追溯', async () => {
    const res = await fetch(`${base}/templates`);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.data).toHaveLength(4);
    for (const tpl of body.data) {
      expect(tpl.thumbnail.startsWith('data:image/svg+xml;base64,')).toBe(true);
      expect(tpl.source).toBe('builtin-original');
      expect(tpl.license).toBeTruthy();
      expect(tpl.version).toBeGreaterThanOrEqual(1);
    }
  });

  it('共享 BrandKit 路由直接读写同一服务，与插件路由同源', async () => {
    const projectId = 'p_visual_route_brand';
    upsertBrandKit(USER, projectId, {
      name: '咖啡品牌包',
      brandName: 'YANZHI',
      forbiddenClaims: ['全网第一'],
      colors: ['#0F766E'],
    });
    const res = await fetch(`${base}/brand-kits/${projectId}`);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.data.brandName).toBe('YANZHI');
    expect(body.data.forbiddenClaims).toContain('全网第一');
  });

  it('执行生成前必须经过方案确认闸门（未确认返回 409）', async () => {
    const create = await fetch(`${base}/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '闸门测试',
        templateId: 'tpl_visual_detail',
        brief: { productName: '咖啡', sellingPoints: ['3 秒冷溶'] },
      }),
    });
    expect(create.status).toBe(201);
    const project = (await create.json() as any).data;
    const compiled = await fetch(`${base}/projects/${project.id}/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ templateId: 'tpl_visual_detail', delivery: 'both' }),
    });
    expect(compiled.status).toBe(200);
    const planData = (await compiled.json() as any).data;
    expect(planData.plan.modules.length).toBeGreaterThan(0);
    expect(planData.calls.length).toBe(planData.plan.modules.length);

    const premature = await fetch(`${base}/projects/${project.id}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ planId: planData.plan.id }),
    });
    expect(premature.status).toBe(409);
    expect((await premature.json() as any).error).toContain('确认方案');

    const confirm = await fetch(`${base}/projects/${project.id}/plan/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ planId: planData.plan.id }),
    });
    expect(confirm.status).toBe(200);

    const detail = await fetch(`${base}/projects/${project.id}`);
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json() as any).data;
    expect(detailBody.project.projectConversationId).toBeTruthy();
    expect(detailBody.planStatus).toBe('confirmed');
  });
});
