import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import express, { type Server } from 'express';
import designRemoteFloorplanRoutes from '../src/routes/design-remote-floorplans.js';
import { listRemoteDesignFloorplans } from '../src/services/design-remote-floorplans.js';
import { getRemoteDesignFloorplanImage } from '../src/services/design-remote-floorplans.js';
import type { DesignRemoteFloorplan } from '@yan-zhi/shared';

vi.mock('../src/services/design-remote-floorplans.js', () => ({
  listRemoteDesignFloorplans: vi.fn(),
  getRemoteDesignFloorplanImage: vi.fn(),
}));

const mockedSearch = listRemoteDesignFloorplans as unknown as Mock;
const mockedImage = getRemoteDesignFloorplanImage as unknown as Mock;

function record(id: string): DesignRemoteFloorplan {
  return {
    id,
    sourceKey: id,
    name: '10m × 10m modern 2层',
    widthMm: 10000,
    depthMm: 10000,
    floors: 2,
    bedrooms: 3,
    hasTerrace: false,
    style: 'modern',
    planImageUrls: ['https://xiao.zhu-ai.cn/plan.jpg'],
    exteriorImageUrls: ['http://bs.9gf.cn/exterior.jpg'],
    sourceUrl: 'https://xiao.zhu-ai.cn/Deginer.aspx',
    attribution: '目录与预览图来自 xiao.zhu-ai.cn',
    license: '仅预览与需求核对，未自动授予商用授权',
  };
}

let server: Server;
let baseUrl = '';

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/design/remote-floorplans', designRemoteFloorplanRoutes);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const address = server.address();
      baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
      resolve();
    });
  });
});

beforeEach(() => {
  mockedSearch.mockReset();
  mockedImage.mockReset();
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('在线图纸目录路由', () => {
  it('按面宽和进深查询并返回结构化记录', async () => {
    const records = [record('xiao_1'), record('xiao_2')];
    mockedSearch.mockResolvedValue({ ok: true, records, warnings: [] });
    const response = await fetch(`${baseUrl}/api/design/remote-floorplans?widthMm=10000&depthMm=10000&floors=2`);
    const body = await response.json() as any;

    expect(response.status).toBe(200);
    expect(mockedSearch).toHaveBeenCalledWith(expect.objectContaining({
      widthMm: 10000,
      depthMm: 10000,
      floors: 2,
    }));
    expect(body.data.total).toBe(2);
    expect(body.data.records[0].license).toContain('未自动授予商用授权');
  });

  it('非法尺寸返回 400', async () => {
    const response = await fetch(`${baseUrl}/api/design/remote-floorplans?widthMm=100&depthMm=10000`);
    const body = await response.json() as any;

    expect(response.status).toBe(400);
    expect(body.code).toBe('REMOTE_WIDTH_INVALID');
    expect(mockedSearch).not.toHaveBeenCalled();
  });

  it('上游失败返回 502 和可读错误', async () => {
    mockedSearch.mockResolvedValue({ ok: false, message: '在线目录查询失败：超时' });
    const response = await fetch(`${baseUrl}/api/design/remote-floorplans?widthMm=10000&depthMm=10000`);
    const body = await response.json() as any;

    expect(response.status).toBe(502);
    expect(body.code).toBe('REMOTE_CATALOG_UNAVAILABLE');
    expect(body.error).toContain('超时');
  });
});
