import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import designFloorplanRoutes from '../src/routes/design-floorplans.js';
import { rasterFloorplanSvg } from '../src/services/design-raster-floorplan-ai.js';

let server: Server;
let baseUrl = '';

vi.mock('../src/services/design-raster-floorplan-ai.js', () => ({
  rasterFloorplanSvg: vi.fn(),
}));

const mockedRaster = rasterFloorplanSvg as unknown as ReturnType<typeof vi.fn>;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/design/floorplans', designFloorplanRoutes);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
      resolve();
    });
  });
});

beforeEach(() => {
  mockedRaster.mockReset();
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`${baseUrl}/api/design/floorplans${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as any };
}

function baseInput(overrides: Record<string, unknown> = {}) {
  return {
    name: '赣南三居带前院',
    widthMm: 12000,
    depthMm: 10500,
    floors: 2,
    tags: ['三居', '前院'],
    source: { kind: 'manual', license: '自绘', author: '设计组' },
    graph: {
      floors: 2,
      nodes: [
        { id: 'living', kind: 'living', floor: 1, targetAreaM2: 24 },
        { id: 'bed1', kind: 'bedroom', floor: 2, targetAreaM2: 15 },
      ],
      edges: [{ from: 'living', to: 'bed1', relation: 'connected' }],
    },
    ...overrides,
  };
}

describe('户型资源库路由', () => {
  let createdId = '';

  it('入库：合法记录返回 201 与完整记录', async () => {
    const { status, body } = await call('POST', '', baseInput());
    expect(status).toBe(201);
    expect(body.data.record.id).toMatch(/^fp_/);
    expect(body.data.record.source.license).toBe('自绘');
    expect(body.data.record.graph.nodes).toHaveLength(2);
    createdId = body.data.record.id;
  });

  it('入库：缺授权字段返回 400 且不落库', async () => {
    const input = baseInput();
    (input.source as Record<string, unknown>).license = '';
    const { status, body } = await call('POST', '', input);
    expect(status).toBe(400);
    expect(body.code).toBe('FLOORPLAN_INVALID');
    expect(body.data.issues.some((item: string) => item.includes('source.license'))).toBe(true);
  });

  it('入库：关系图有 error 时拒绝', async () => {
    const input = baseInput();
    (input.graph as Record<string, unknown>).edges = [{ from: 'living', to: 'ghost', relation: 'adjacent' }];
    const { status, body } = await call('POST', '', input);
    expect(status).toBe(400);
    expect(body.data.issues.some((item: string) => item.startsWith('graph:'))).toBe(true);
  });

  it('检索：无条件返回全部；按标签与尺寸过滤', async () => {
    const all = await call('GET', '');
    expect(all.status).toBe(200);
    expect(all.body.data.total).toBeGreaterThanOrEqual(1);

    const byTag = await call('GET', '?tags=' + encodeURIComponent('三居,前院'));
    expect(byTag.body.data.records.every((r: any) => r.tags.includes('三居'))).toBe(true);

    const bySize = await call('GET', '?minWidthMm=11000&maxWidthMm=13000&floors=2');
    expect(bySize.body.data.records.length).toBeGreaterThanOrEqual(1);

    const miss = await call('GET', '?minWidthMm=20000');
    expect(miss.body.data.total).toBe(0);
  });

  it('详情 / 局部更新 / 删除', async () => {
    const detail = await call('GET', `/${createdId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.record.name).toBe('赣南三居带前院');

    const patched = await call('PATCH', `/${createdId}`, { name: '赣南三居带前院（改）' });
    expect(patched.status).toBe(200);
    expect(patched.body.data.record.name).toBe('赣南三居带前院（改）');
    expect(patched.body.data.record.source.license).toBe('自绘'); // 未传字段保持不变

    const removed = await call('DELETE', `/${createdId}`);
    expect(removed.status).toBe(200);

    const gone = await call('GET', `/${createdId}`);
    expect(gone.status).toBe(404);
    expect(gone.body.code).toBe('FLOORPLAN_NOT_FOUND');
  });

  it('SVG 导入：结构化成功入库并带 warnings', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg">'
      + '<rect id="room-living" data-kind="living" x="0" y="0" width="600" height="500" />'
      + '<rect id="room-kitchen" data-kind="kitchen" x="600" y="0" width="400" height="300" />'
      + '</svg>';
    const { status, body } = await call('POST', '/import-svg', {
      svg,
      name: 'SVG 导入示例',
      license: 'CC BY 4.0',
      scaleMmPerUnit: 10,
      tags: ['两居'],
    });
    expect(status).toBe(201);
    expect(body.data.record.source.kind).toBe('svg');
    expect(body.data.record.source.license).toBe('CC BY 4.0');
    expect(body.data.record.graph.nodes).toHaveLength(2);
    expect(body.data.record.widthMm).toBe(10000);
    expect(body.data.warnings).toEqual([]);
  });

  it('SVG 导入：缺授权或解析不出房间时拒绝入库', async () => {
    const noLicense = await call('POST', '/import-svg', { svg: '<svg></svg>', name: 'x', license: '' });
    expect(noLicense.status).toBe(400);
    expect(noLicense.body.code).toBe('FLOORPLAN_META_REQUIRED');

    const empty = await call('POST', '/import-svg', { svg: '', name: 'x', license: '自绘' });
    expect(empty.status).toBe(400);
    expect(empty.body.code).toBe('SVG_REQUIRED');

    const noRooms = await call('POST', '/import-svg', {
      svg: '<svg><rect width="10" height="10" /></svg>',
      name: 'x',
      license: '自绘',
    });
    expect(noRooms.status).toBe(422);
    expect(noRooms.body.code).toBe('SVG_NOT_STRUCTURABLE');
    expect(noRooms.body.data.issues.length).toBeGreaterThan(0);
  });

  it('SVG 导入：位图内嵌与启发式判断进入 warnings，不静默通过', async () => {
    const { status, body } = await call('POST', '/import-svg', {
      svg: '<svg><rect id="room-a" x="0" y="0" width="500" height="400" /></svg>',
      name: '启发式示例',
      license: '自绘',
    });
    expect(status).toBe(201);
    expect(body.data.warnings.some((item: string) => item.includes('启发式'))).toBe(true);
  });

  it('更新不存在的记录返回 404', async () => {
    const { status, body } = await call('PATCH', '/fp_not_exist', { name: 'x' });
    expect(status).toBe(404);
    expect(body.code).toBe('FLOORPLAN_NOT_FOUND');
  });

  it('内置推荐图纸与网红案例对用户可见', async () => {
    const all = await call('GET', '');
    expect(all.status).toBe(200);
    expect(all.body.data.records.some((r: any) => r.tags.includes('推荐'))).toBe(true);
    expect(all.body.data.records.some((r: any) => r.tags.includes('网红案例'))).toBe(true);

    const trending = await call('GET', `?keyword=${encodeURIComponent('网红案例')}`);
    expect(trending.body.data.records.length).toBeGreaterThan(0);
    expect(trending.body.data.records.every((r: any) => r.tags.includes('网红案例'))).toBe(true);
  });

  it('栅格图先由视觉模型转 SVG，再走确定性结构化入库', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg">'
      + '<rect id="room-living" data-kind="living" data-name="客厅" data-floor="1" x="0" y="0" width="5000" height="4000" />'
      + '<rect id="room-bedroom" data-kind="bedroom" data-name="卧室" data-floor="1" x="5000" y="0" width="5000" height="4000" />'
      + '</svg>';
    mockedRaster.mockResolvedValue({ svg, warnings: ['模型结果需复核'] });
    const { status, body } = await call('POST', '/import-raster', {
      imageBase64: 'Zm9v',
      imageMime: 'image/png',
      name: '上传户型',
      license: '用户自绘',
    });

    expect(status).toBe(201);
    expect(body.data.record.source.kind).toBe('svg');
    expect(body.data.record.widthMm).toBe(10000);
    expect(body.data.record.depthMm).toBe(4000);
    expect(body.data.warnings.join('')).toContain('模型结果需复核');
    expect(mockedRaster).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'guest',
      imageBase64: 'Zm9v',
      imageMime: 'image/png',
    }));
  });

  it('栅格图导入缺授权或模型失败时不入库', async () => {
    const noMeta = await call('POST', '/import-raster', {
      imageBase64: 'Zm9v', imageMime: 'image/png', name: 'x', license: '',
    });
    expect(noMeta.status).toBe(400);
    expect(noMeta.body.code).toBe('FLOORPLAN_META_REQUIRED');

    const invalid = await call('POST', '/import-raster', {
      imageBase64: 'Zm9v', imageMime: 'image/svg', name: 'x', license: 'x',
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body.code).toBe('RASTER_IMAGE_INVALID');

    mockedRaster.mockResolvedValue({ svg: '<svg></svg>', warnings: [] });
    const empty = await call('POST', '/import-raster', {
      imageBase64: 'Zm9v', imageMime: 'image/png', name: 'x', license: '用户自绘',
    });
    expect(empty.status).toBe(422);
    expect(empty.body.code).toBe('RASTER_NOT_STRUCTURABLE');
  });

  it('图片转 2D 线稿预览：只返回结构化结果，不写入户型库', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg">'
      + '<rect id="room-living" data-kind="living" data-name="客厅" data-floor="1" x="0" y="0" width="6000" height="4000" />'
      + '<rect id="room-bedroom" data-kind="bedroom" data-name="卧室" data-floor="1" x="6000" y="0" width="5000" height="4000" />'
      + '</svg>';
    mockedRaster.mockResolvedValue({ svg, warnings: ['模型结果需复核'] });
    const before = await call('GET', '');
    const { status, body } = await call('POST', '/vectorize-raster', {
      imageBase64: 'Zm9v',
      imageMime: 'image/png',
      scaleMmPerUnit: 1,
    });
    const after = await call('GET', '');

    expect(status).toBe(200);
    expect(body.data.rooms).toHaveLength(2);
    expect(body.data.widthMm).toBe(11000);
    expect(body.data.depthMm).toBe(4000);
    expect(body.data.warnings).toContain('模型结果需复核');
    expect(after.body.data.total).toBe(before.body.data.total);
  });

  it('图片转 2D 线稿预览拒绝非法图片且无房间时给出可读原因', async () => {
    const invalid = await call('POST', '/vectorize-raster', {
      imageBase64: '',
      imageMime: 'image/svg+xml',
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body.code).toBe('RASTER_IMAGE_INVALID');

    mockedRaster.mockResolvedValue({ svg: '<svg></svg>', warnings: [] });
    const empty = await call('POST', '/vectorize-raster', {
      imageBase64: 'Zm9v',
      imageMime: 'image/png',
    });
    expect(empty.status).toBe(422);
    expect(empty.body.code).toBe('RASTER_NOT_STRUCTURABLE');
  });

});
