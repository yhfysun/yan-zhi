import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import designLocalFloorplanRoutes from '../src/routes/design-local-floorplans.js';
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
  process.env.YZ_DESIGN_TEMPLATE_DIR = root;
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
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  delete process.env.YZ_DESIGN_TEMPLATE_DIR;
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

  it('目录不存在时返回可读错误', () => {
    process.env.YZ_DESIGN_TEMPLATE_DIR = path.join(root, 'missing-dir');
    const result = listLocalTemplateFloorplans({ widthMm: 12000, depthMm: 10000 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('本地模板目录不存在');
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
  it('GET / 返回本地记录，GET /image 返回图片字节', async () => {
    const listRes = await fetch(`${baseUrl}/api/design/local-floorplans?widthMm=12000&depthMm=10000&floors=2`);
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json() as any;
    expect(listBody.data.total).toBe(1);
    const imagePath = listBody.data.records[0].planImageUrls[0];

    const imageRes = await fetch(`${baseUrl}/api/design/local-floorplans/image?path=${encodeURIComponent(imagePath)}`);
    expect(imageRes.status).toBe(200);
    expect(imageRes.headers.get('content-type')).toBe('image/jpeg');
    expect((await imageRes.arrayBuffer()).byteLength).toBe(4);
  });

  it('非法尺寸返回 400，越界图片路径返回 400', async () => {
    const badSize = await fetch(`${baseUrl}/api/design/local-floorplans?widthMm=100&depthMm=10000`);
    expect(badSize.status).toBe(400);
    const badPath = await fetch(`${baseUrl}/api/design/local-floorplans/image?path=${encodeURIComponent('../x.jpg')}`);
    expect(badPath.status).toBe(400);
  });
});
