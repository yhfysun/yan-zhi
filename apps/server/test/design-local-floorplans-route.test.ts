import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { Server } from 'node:http';
import designLocalFloorplanRoutes, {
  canManageLocalDesignTemplates,
} from '../src/routes/design-local-floorplans.js';
import { db } from '../src/db.js';
import {
  clearLocalTemplateCache,
  getLocalTemplateEditable,
  getLocalTemplateImage,
  listLocalTemplateFloorplans,
} from '../src/services/design-local-floorplans.js';

let root = '';
let server: Server;
let baseUrl = '';

beforeAll(async () => {
  root = mkdtempSync(path.join(os.tmpdir(), 'yz-local-templates-'));
  const folder = path.join(root, '12x10');
  mkdirSync(path.join(folder, 'plan'), { recursive: true });
  mkdirSync(path.join(folder, '3d'), { recursive: true });
  writeFileSync(path.join(folder, 'plan', '20250101000000000001-12X10-plane1-1-2-3-1-1_0.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  writeFileSync(path.join(folder, 'plan', '20250101000000000001-12X10-plane2-1-2-3-1-1_1.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  writeFileSync(path.join(folder, '3d', '20250101000000000001-12X10-european-1-2-3-1-1_1.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  writeFileSync(path.join(folder, 'index.json'), JSON.stringify([
    {
      w: 12,
      h: 10,
      idx: 0,
      key: '20250101000000000001',
      plan: 'plan/20250101000000000001-12X10-plane1-1-2-3-1-1_0.jpg;plan/20250101000000000001-12X10-plane2-1-2-3-1-1_1.jpg',
      d3: '3d/20250101000000000001-12X10-european-1-2-3-1-1_1.jpg',
    },
    { w: 12, h: 10, idx: 1, key: '', plan: 'plan/missing.jpg', d3: '' },
  ]));
  mkdirSync(path.join(root, 'editable'), { recursive: true });
  writeFileSync(path.join(root, 'editable', '20250101000000000001.json'), JSON.stringify({
    floorCount: 2,
    floors: ['/house/HWall1,1,2,24', '/house/HWall2,2,3,24'],
  }));
  db.prepare('DELETE FROM design_gallery_image WHERE project_id = ?').run('template:20250101000000000001');
  db.prepare(
    `INSERT INTO design_gallery_image
     (id, user_id, project_id, revision, floor_id, drawing_key, label, image_url, model, asset_source, created_at)
     VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, 'template', ?)`,
  ).run(
    'template-asset-v2-test-floor1',
    'test-user',
    'template:20250101000000000001',
    'floor1',
    'template:20250101000000000001:floor1',
    '模板平面效果图 · 1F',
    '/api/generated/images/template-test.png',
    'nano-banana',
    Date.now() + 1,
  );
  db.prepare(
    `INSERT INTO design_gallery_image
     (id, user_id, project_id, revision, floor_id, drawing_key, label, image_url, model, asset_source, created_at)
     VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, 'template', ?)`,
  ).run(
    'template-asset-v1-legacy-floor1',
    'test-user',
    'template:20250101000000000001',
    'floor1',
    'template:20250101000000000001:floor1',
    '旧模板平面效果图 · 1F',
    '/api/generated/images/template-legacy.png',
    'nano-banana',
    Date.now(),
  );
  process.env.YZ_DESIGN_TEMPLATE_DIR = root;
  process.env.YZ_DESIGN_TEMPLATE_OVERRIDE_DIR = path.join(root, 'overrides');
  clearLocalTemplateCache();

  const app = express();
  app.use(express.json());
  app.use('/api/design/local-floorplans', designLocalFloorplanRoutes);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const address = server.address();
      baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
      resolve();
    });
  });
});

beforeEach(() => {
  clearLocalTemplateCache();
  rmSync(path.join(root, 'overrides'), { recursive: true, force: true });
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  delete process.env.YZ_DESIGN_TEMPLATE_DIR;
  delete process.env.YZ_DESIGN_TEMPLATE_OVERRIDE_DIR;
  db.prepare('DELETE FROM design_gallery_image WHERE project_id = ?').run('template:20250101000000000001');
  rmSync(root, { recursive: true, force: true });
});

describe('本地模板目录解析', () => {
  it('从本地 index.json 生成模板记录，不访问任何外部地址', () => {
    const result = listLocalTemplateFloorplans({ widthMm: 12000, depthMm: 10000 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.records).toHaveLength(1);
    const record = result.records[0];
    expect(record).toMatchObject({
      sourceKey: '20250101000000000001',
      widthMm: 12000,
      depthMm: 10000,
      floors: 2,
      bedrooms: 1,
      hasTerrace: true,
      style: 'european',
    });
    expect(record.planImageUrls).toHaveLength(2);
    expect(record.planImageUrls[0]).toBe('12x10/plan/20250101000000000001-12X10-plane1-1-2-3-1-1_0.jpg');
    expect(record.planImageUrls[0]).not.toMatch(/^https?:/i);
    expect(record.attribution).toBe('本地模板库');
  });

  it('按层数 / 卧室 / 露台筛选，非半米尺寸就近取整', () => {
    const filtered = listLocalTemplateFloorplans({
      widthMm: 12400,
      depthMm: 10400,
      floors: 1,
    });
    expect(filtered.ok).toBe(true);
    if (filtered.ok) expect(filtered.records).toHaveLength(0);

    const nearest = listLocalTemplateFloorplans({ widthMm: 12400, depthMm: 9600, floors: 2 });
    expect(nearest.ok).toBe(true);
    if (nearest.ok) expect(nearest.records).toHaveLength(1);
  });

  it('目录不存在时返回空目录与可读提示，不把可选资源当成服务故障', () => {
    process.env.YZ_DESIGN_TEMPLATE_DIR = path.join(root, 'missing-dir');
    const result = listLocalTemplateFloorplans({ widthMm: 12000, depthMm: 10000 });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.records).toEqual([]);
      expect(result.warnings.join(' ')).toContain('本地模板库尚未安装');
    }
    process.env.YZ_DESIGN_TEMPLATE_DIR = root;
  });
});

describe('本地模板图片与侧车', () => {
  it('读取本地图片并拒绝路径穿越', () => {
    const ok = getLocalTemplateImage('12x10/plan/20250101000000000001-12X10-plane1-1-2-3-1-1_0.jpg');
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.contentType).toBe('image/jpeg');

    expect(getLocalTemplateImage('../secret.jpg').ok).toBe(false);
    expect(getLocalTemplateImage('C:/Windows/win.ini').ok).toBe(false);
    expect(getLocalTemplateImage('12x10/plan/not-exist.jpg').ok).toBe(false);
  });

  it('有侧车时返回可编辑数据，没有时明确标记 missing', () => {
    const found = getLocalTemplateEditable('20250101000000000001');
    expect(found).toMatchObject({ ok: true, data: { floorCount: 2 } });
    if (found.ok) expect(found.data.floors).toHaveLength(2);

    const missing = getLocalTemplateEditable('99999999999999999999');
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.missing).toBe(true);
  });
});

describe('本地模板路由', () => {
  it('源模板目录保持只读，管理员修订走独立且带管理员闸门的覆盖路由', () => {
    const service = readFileSync(new URL('../src/services/design-local-floorplans.ts', import.meta.url), 'utf8');
    const route = readFileSync(new URL('../src/routes/design-local-floorplans.ts', import.meta.url), 'utf8');
    expect(service).toContain('design-template-overrides');
    expect(service).toContain('saveLocalTemplateOverride');
    expect(route).toContain("router.put('/override', requireLocalTemplateAdmin");
    expect(route).toContain("router.delete('/override', requireLocalTemplateAdmin");
    expect(route).toContain('userIsSuperAdmin');
  });

  it('多用户模式下只有平台管理员能修改公共模板', () => {
    const previous = process.env.YZ_AUTH_MODE;
    const adminId = 'u_design_template_admin_test';
    process.env.YZ_AUTH_MODE = 'multi';
    db.prepare(
      `INSERT OR REPLACE INTO user (id, username, email, password_hash, platform_role, created_at)
       VALUES (?, ?, NULL, '!test-no-login', 'super_admin', ?)`,
    ).run(adminId, adminId, Date.now());
    try {
      expect(canManageLocalDesignTemplates('normal-user')).toBe(false);
      expect(canManageLocalDesignTemplates(adminId)).toBe(true);
    } finally {
      db.prepare('DELETE FROM user WHERE id = ?').run(adminId);
      if (previous === undefined) delete process.env.YZ_AUTH_MODE;
      else process.env.YZ_AUTH_MODE = previous;
    }
  });

  it('普通用户携带有效登录令牌写入公共模板仍返回 403', async () => {
    const previous = process.env.YZ_AUTH_MODE;
    const userId = 'u_design_template_member_test';
    process.env.YZ_AUTH_MODE = 'multi';
    db.prepare(
      `INSERT OR REPLACE INTO user (id, username, email, password_hash, created_at)
       VALUES (?, ?, NULL, '!test-no-login', ?)`,
    ).run(userId, userId, Date.now());
    try {
      const token = jwt.sign(
        { userId, username: userId },
        process.env.JWT_SECRET || 'yan-zhi-secret-change-in-production',
        { expiresIn: '1h' },
      );
      const res = await fetch(`${baseUrl}/api/design/local-floorplans/override`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          sourceKey: '20250101000000000001',
          floorCount: 1,
          widthMm: 12000,
          depthMm: 10000,
          plan: { floors: { floor1: { walls: [], openings: [] } } },
          furniture: { floors: { floor1: [] } },
        }),
      });
      expect(res.status).toBe(403);
      expect((await res.json() as any).code).toBe('DESIGN_TEMPLATE_ADMIN_REQUIRED');
    } finally {
      db.prepare('DELETE FROM user WHERE id = ?').run(userId);
      if (previous === undefined) delete process.env.YZ_AUTH_MODE;
      else process.env.YZ_AUTH_MODE = previous;
    }
  });

  it('GET / 返回本地记录，GET /image 返回图片字节', async () => {
    const listRes = await fetch(`${baseUrl}/api/design/local-floorplans?widthMm=12000&depthMm=10000&floors=2`);
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get('cache-control')).toBe('no-store');
    const listBody = await listRes.json() as any;
    expect(listBody.data.total).toBe(1);
    expect(listBody.data.records[0].generatedPlanImageUrls).toEqual(['/api/generated/images/template-test.png', '']);
    const imagePath = listBody.data.records[0].planImageUrls[0];

    const imageRes = await fetch(`${baseUrl}/api/design/local-floorplans/image?path=${encodeURIComponent(imagePath)}`);
    expect(imageRes.status).toBe(200);
    expect(imageRes.headers.get('content-type')).toBe('image/jpeg');
    expect((await imageRes.arrayBuffer()).byteLength).toBe(4);
  });

  it('v2 尚未生成时继续展示保留的旧模板图，不显示空白', async () => {
    db.prepare('DELETE FROM design_gallery_image WHERE id = ?').run('template-asset-v2-test-floor1');
    try {
      const res = await fetch(`${baseUrl}/api/design/local-floorplans?widthMm=12000&depthMm=10000&floors=2`);
      expect(res.status).toBe(200);
      const body = await res.json() as any;
      expect(body.data.records[0].generatedPlanImageUrls).toEqual([
        '/api/generated/images/template-legacy.png',
        '',
      ]);
    } finally {
      db.prepare(
        `INSERT OR REPLACE INTO design_gallery_image
         (id, user_id, project_id, revision, floor_id, drawing_key, label, image_url, model, asset_source, created_at)
         VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, 'template', ?)`,
      ).run(
        'template-asset-v2-test-floor1',
        'test-user',
        'template:20250101000000000001',
        'floor1',
        'template:20250101000000000001:floor1',
        '模板平面效果图 · 1F',
        '/api/generated/images/template-test.png',
        'nano-banana',
        Date.now() + 1_000,
      );
    }
  });

  it('非法尺寸返回 400，越界图片路径返回 400', async () => {
    const badSize = await fetch(`${baseUrl}/api/design/local-floorplans?widthMm=100&depthMm=10000`);
    expect(badSize.status).toBe(400);
    const badPath = await fetch(`${baseUrl}/api/design/local-floorplans/image?path=${encodeURIComponent('../x.jpg')}`);
    expect(badPath.status).toBe(400);
  });

  it('缺少可选模板包时返回 200 空目录，前端不再出现 503', async () => {
    process.env.YZ_DESIGN_TEMPLATE_DIR = path.join(root, 'missing-dir');
    clearLocalTemplateCache();
    const res = await fetch(`${baseUrl}/api/design/local-floorplans?widthMm=12000&depthMm=10000`);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.data.records).toEqual([]);
    expect(body.data.warnings.join(' ')).toContain('本地模板库尚未安装');
    process.env.YZ_DESIGN_TEMPLATE_DIR = root;
  });

  it('管理员修订写入独立覆盖文件，所有用户读取修订版，还原后重新读取源侧车', async () => {
    const sourceKey = '20250101000000000001';
    const payload = {
      sourceKey,
      floorCount: 2,
      widthMm: 12000,
      depthMm: 10000,
      plan: {
        geometryVersion: 2,
        floors: {
          floor1: { walls: [{ id: 'admin-wall' }], openings: [] },
          floor2: { walls: [], openings: [] },
        },
        customRooms: { floor1: [{ name: '管理员修订客厅' }], floor2: [] },
      },
      furniture: {
        version: 3,
        floors: {
          floor1: [{ id: 'admin-sofa', name: '管理员修订沙发' }],
          floor2: [],
        },
      },
    };
    const saved = await fetch(`${baseUrl}/api/design/local-floorplans/override`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(saved.status).toBe(200);
    expect((await saved.json() as any).data.updatedBy).toBeTruthy();

    const revised = await fetch(`${baseUrl}/api/design/local-floorplans/editable?sourceKey=${sourceKey}`);
    expect(revised.status).toBe(200);
    const revisedBody = await revised.json() as any;
    expect(revisedBody.data.floorCount).toBe(2);
    expect(revisedBody.data.override.plan.customRooms.floor1[0].name).toBe('管理员修订客厅');
    expect(revisedBody.data.override.furniture.floors.floor1[0].name).toBe('管理员修订沙发');

    const restored = await fetch(
      `${baseUrl}/api/design/local-floorplans/override?sourceKey=${sourceKey}`,
      { method: 'DELETE' },
    );
    expect(restored.status).toBe(200);
    expect((await restored.json() as any).data.removed).toBe(true);

    const source = await fetch(`${baseUrl}/api/design/local-floorplans/editable?sourceKey=${sourceKey}`);
    const sourceBody = await source.json() as any;
    expect(sourceBody.data.override).toBeUndefined();
    expect(sourceBody.data.floors).toHaveLength(2);
  });
});
