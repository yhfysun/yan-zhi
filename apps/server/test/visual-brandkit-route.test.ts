import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
    const listRes = await fetch(`${base}/brand-kits`);
    expect(listRes.status).toBe(200);
    const list = await listRes.json() as any;
    expect(list.data.some((k: any) => k.projectId === projectId && k.brandName === 'YANZHI')).toBe(true);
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

  it('上传外部原图归档到项目 uploads，选版绑定在重编译方案后不丢', async () => {
    const create = await fetch(`${base}/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '原图绑定测试',
        templateId: 'tpl_visual_hero',
        brief: { productName: '咖啡', sellingPoints: ['3 秒冷溶'] },
      }),
    });
    const project = (await create.json() as any).data;
    const external = path.join(os.tmpdir(), `yz-visual-upload-${Date.now()}.png`);
    await fsp.writeFile(external, Buffer.from('fake-png-bytes'));
    const upload = await fetch(`${base}/projects/${project.id}/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filePath: external, name: '原图.png', role: 'product' }),
    });
    expect(upload.status).toBe(201);
    const asset = (await upload.json() as any).data;
    expect(asset.filePath).toContain(`${project.projectConversationId}\\uploads`);
    expect(asset.conversationFileId).toBeTruthy();

    const selected = await fetch(`${base}/projects/${project.id}/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'select', assetId: asset.id }),
    });
    expect((await selected.json() as any).data.status).toBe('selected');

    // 重新编译方案后仍继承项目级选中资产
    const compiled = await fetch(`${base}/projects/${project.id}/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ templateId: 'tpl_visual_hero', delivery: 'both' }),
    });
    const plan = (await compiled.json() as any).data.plan;
    expect(plan.modules[0].assetSlots.some((s: any) => s.selectedAssetId === asset.id)).toBe(true);

    const preview = await fetch(`${base}/projects/${project.id}/assets/${asset.id}/file`);
    expect(preview.status).toBe(200);
    expect(await preview.text()).toBe('fake-png-bytes');
    await fsp.rm(external, { force: true });
  });

  it('能力探测与 executeApiTool 同口径：llm_enabled=0 的平台不报生图可用', async () => {
    const platformId = 'p_visual_disabled_llm';
    const modelId = 'm_visual_disabled_llm';
    db.prepare('INSERT OR IGNORE INTO platform (id, user_id, name, protocol, api_url, status, llm_enabled, created_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?)')
      .run(platformId, USER, '禁用平台', 'openai', 'https://example.invalid', Date.now());
    db.prepare('INSERT OR IGNORE INTO model (id, platform_id, user_id, model_id, type, enabled, visible, priority, created_at) VALUES (?, ?, ?, ?, ?, 1, 1, 999, ?)')
      .run(modelId, platformId, USER, 'disabled-image-model', 'image', Date.now());
    try {
      const res = await fetch(`${base}/capabilities`);
      expect((await res.json() as any).data.capabilities.hasImageModel).toBe(false);
    } finally {
      db.prepare('DELETE FROM model WHERE id = ?').run(modelId);
      db.prepare('DELETE FROM platform WHERE id = ?').run(platformId);
    }
  });
});
