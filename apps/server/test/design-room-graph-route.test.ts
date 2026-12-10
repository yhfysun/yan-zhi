import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import designRoomGraphRoutes from '../src/routes/design-room-graph.js';
import {
  buildRoomGraphPrompts,
  extractJsonObject,
} from '../src/services/design-room-graph-ai.js';
import { loadModelRow } from '../src/services/model-row.js';

let server: Server;
let baseUrl = '';

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/design/room-graph', designRoomGraphRoutes);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
      resolve();
    });
  });
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
});

const SITE = { landType: 'villageVacant', plotAreaM2: 120 };

async function post(path: string, body: unknown) {
  const res = await fetch(`${baseUrl}/api/design/room-graph${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
}

function validGraph() {
  return {
    floors: 2,
    nodes: [
      { id: 'living', kind: 'living', floor: 1, targetAreaM2: 24, orientation: 'south' },
      { id: 'kitchen', kind: 'kitchen', floor: 1, targetAreaM2: 9 },
      { id: 'bath', kind: 'bathroom', floor: 1, targetAreaM2: 5 },
      { id: 'stair', kind: 'stair', floor: 1, targetAreaM2: 6 },
      { id: 'bed1', kind: 'bedroom', floor: 2, targetAreaM2: 15, orientation: 'south' },
    ],
    edges: [{ from: 'living', to: 'stair', relation: 'connected' }],
  };
}

describe('extractJsonObject', () => {
  it('容忍代码块围栏与前后废话', () => {
    expect(extractJsonObject('好的：\n```json\n{"floors":1}\n```\n以上。')).toEqual({ floors: 1 });
    expect(extractJsonObject('前缀 {"floors":2} 后缀')).toEqual({ floors: 2 });
  });

  it('非对象或非法 JSON 返回 null', () => {
    expect(extractJsonObject('[1,2]')).toBeNull();
    expect(extractJsonObject('没有 JSON')).toBeNull();
    expect(extractJsonObject('{ 坏 json ')).toBeNull();
  });
});

describe('buildRoomGraphPrompts', () => {
  it('提示词禁止输出坐标，并把民俗偏好标为软偏好', () => {
    const { system, user, contextFindings } = buildRoomGraphPrompts({
      userId: 'guest',
      requirement: '三代同堂，需要老人房和前院',
      site: { landType: 'villageVacant', plotAreaM2: 120 },
      context: {
        latitude: 25.83,
        longitude: 114.93,
        doors: { mainDoorFacesKitchen: true },
      },
    });
    expect(system).toContain('严禁输出墙体顶点坐标');
    expect(system).toContain('软偏好');
    expect(user).toContain('三代同堂');
    expect(user).toContain('基地面积：120㎡');
    expect(contextFindings.some((item) => item.kind === 'folk-preference')).toBe(true);
    expect(user).toContain('[软偏好]');
  });
});

describe('POST /api/design/room-graph/review', () => {
  it('合法关系图通过结构校验并给出江西规则结论', async () => {
    const { status, body } = await post('/review', { graph: validGraph(), site: SITE });
    expect(status).toBe(200);
    expect(body.data.blocked).toBe(false);
    expect(body.data.graph.nodes).toHaveLength(5);
    expect(body.data.review.region).toBe('jiangxi');
    expect(Array.isArray(body.data.review.findings)).toBe(true);
  });

  it('关系图有 error 时 blocked=true 且不产出规则结论', async () => {
    const graph = validGraph();
    graph.edges = [{ from: 'living', to: 'ghost', relation: 'adjacent' }] as never;
    const { status, body } = await post('/review', { graph, site: SITE });
    expect(status).toBe(200);
    expect(body.data.blocked).toBe(true);
    expect(body.data.review).toBeNull();
    expect(body.data.issues.some((i: any) => i.id === 'RG-EDGE-02')).toBe(true);
  });

  it('基地参数非法返回 400', async () => {
    const { status, body } = await post('/review', { graph: validGraph(), site: { landType: 'x', plotAreaM2: 0 } });
    expect(status).toBe(400);
    expect(body.code).toBe('SITE_INVALID');
  });
});

describe('POST /api/design/room-graph/solve', () => {
  it('合法关系图求解出房间矩形', async () => {
    const { status, body } = await post('/solve', {
      graph: validGraph(),
      footprintWidthMm: 12000,
      footprintDepthMm: 10000,
    });
    expect(status).toBe(200);
    expect(body.data.rooms).toHaveLength(5);
    expect(body.data.availableAreaM2).toBe(120);
    for (const room of body.data.rooms) {
      expect(room.xMm + room.widthMm).toBeLessThanOrEqual(12000);
      expect(room.yMm + room.depthMm).toBeLessThanOrEqual(10000);
    }
  });

  it('外包尺寸非法返回 400', async () => {
    const { status, body } = await post('/solve', { graph: validGraph(), footprintWidthMm: 0, footprintDepthMm: 10000 });
    expect(status).toBe(400);
    expect(body.code).toBe('FOOTPRINT_INVALID');
  });

  it('关系图有 error 时返回 422，不产出布局', async () => {
    const graph = validGraph();
    graph.edges = [{ from: 'living', to: 'ghost', relation: 'adjacent' }] as never;
    const { status, body } = await post('/solve', { graph, footprintWidthMm: 12000, footprintDepthMm: 10000 });
    expect(status).toBe(422);
    expect(body.code).toBe('ROOM_GRAPH_INVALID');
    expect(body.data.issues.some((i: any) => i.id === 'RG-EDGE-02')).toBe(true);
  });
});

describe('POST /api/design/room-graph/generate', () => {
  it('需求为空返回 400，不调大模型', async () => {
    const { status, body } = await post('/generate', { requirement: '  ', site: SITE });
    expect(status).toBe(400);
    expect(body.code).toBe('REQUIREMENT_INVALID');
  });

  it('基地非法返回 400', async () => {
    const { status, body } = await post('/generate', { requirement: '三居', site: { landType: 'villageVacant', plotAreaM2: -1 } });
    expect(status).toBe(400);
    expect(body.code).toBe('SITE_INVALID');
  });

  // 没有配置模型时必须明确报 412，而不是静默返回空图
  it.skipIf(!!loadModelRow('guest'))('未配置 LLM 时返回 412', async () => {
    const { status, body } = await post('/generate', { requirement: '三代同堂三居', site: SITE });
    expect(status).toBe(412);
    expect(body.code).toBe('LLM_NOT_CONFIGURED');
  });
});
