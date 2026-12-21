import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';

const analysisCandidatesMock = vi.fn();
const chatViaRowMock = vi.fn();

vi.mock('../src/services/design-model-config.js', () => ({
  resolveDesignAnalysisCandidates: (...args: unknown[]) => analysisCandidatesMock(...args),
}));
vi.mock('../src/services/llm-call.js', () => ({
  chatViaRow: (...args: unknown[]) => chatViaRowMock(...args),
}));

import designFengShuiRoutes from '../src/routes/design-feng-shui.js';
import {
  buildFengShuiPrompts,
  normalizeFengShuiResult,
  parseFengShuiRequest,
  type DesignFengShuiRequest,
} from '../src/services/design-feng-shui-ai.js';

let server: Server;
let baseUrl = '';

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/design/feng-shui', designFengShuiRoutes);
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

beforeEach(() => {
  analysisCandidatesMock.mockReset();
  chatViaRowMock.mockReset();
});

function candidate() {
  return {
    id: 'm1',
    model_id: 'chat',
    pid: 'p1',
    platform_id: 'p1',
    api_url: 'http://x',
    api_key_enc: '',
    protocol: 'openai',
    headers_json: '{}',
    modelRowId: 'm1',
    platformId: 'p1',
    modelId: 'chat',
    label: 'chat · 测试平台',
    presetKey: null,
    score: 0,
  };
}

function validBody() {
  return {
    floor: 'floor1',
    orientation: 'east',
    outline: { widthMm: 12000, depthMm: 10000 },
    entrance: { side: 'south', code: 'M1', widthMm: 1500, roomName: '客厅' },
    rooms: [
      { id: 'living', name: '客厅', kind: '客厅', areaM2: 24.5, centerX: 4200, centerY: 7600 },
      { id: 'kitchen', name: '厨房', kind: '厨房', areaM2: 9.2, centerX: 9000, centerY: 8000 },
    ],
    openings: [
      { kind: 'door', code: 'M1', widthMm: 1500, side: 'south', adjacentRooms: ['客厅'] },
      { kind: 'window', code: 'C1', widthMm: 1800, side: 'east', adjacentRooms: ['厨房'] },
    ],
  };
}

function validModelReply() {
  return JSON.stringify({
    summary: '大门朝东，客厅位于南侧，晨光与入户动线需要分开考虑。',
    findings: [
      { title: '东向入口与晨光', detail: '入口朝东，早晨入户区域光照较强。', recommendation: '入口外侧设遮阳与防滑铺装。', level: 'info' },
      { title: '客厅南侧采光', detail: '客厅面积约 24.5㎡，位于南侧。', recommendation: '南窗配可调遮阳。', level: 'folk' },
    ],
  });
}

async function post(body: unknown) {
  const res = await fetch(`${baseUrl}/api/design/feng-shui`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
}

describe('parseFengShuiRequest', () => {
  it('拒绝非法朝向与空房间列表', () => {
    expect(parseFengShuiRequest({ orientation: 'up', outline: { widthMm: 1, depthMm: 1 }, rooms: [{}] }).ok).toBe(false);
    const empty = parseFengShuiRequest({ orientation: 'east', outline: { widthMm: 1000, depthMm: 1000 }, rooms: [] });
    expect(empty.ok).toBe(false);
  });

  it('保留真实房间、门窗与入口数据并丢弃非法条目', () => {
    const parsed = parseFengShuiRequest(validBody());
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.rooms).toHaveLength(2);
    expect(parsed.value.entrance?.roomName).toBe('客厅');
    expect(parsed.value.openings[1]).toMatchObject({ kind: 'window', side: 'east', adjacentRooms: ['厨房'] });
  });
});

describe('buildFengShuiPrompts', () => {
  it('提示词携带真实布局、所选朝向，并禁止吉凶断言与编造场外信息', () => {
    const parsed = parseFengShuiRequest(validBody());
    if (!parsed.ok) throw new Error('fixture invalid');
    const request: DesignFengShuiRequest = { ...parsed.value, userId: 'u1' };
    const { system, user } = buildFengShuiPrompts(request);
    expect(system).toContain('不得做吉凶');
    expect(system).toContain('不得编造');
    expect(user).toContain('东（east）');
    expect(user).toContain('客厅');
    expect(user).toContain('24.5㎡');
    expect(user).toContain('厨房');
    expect(user).toContain('进入后是「客厅」');
  });
});

describe('normalizeFengShuiResult', () => {
  it('只保留合法 findings，未知 level 回落为 info', () => {
    const normalized = normalizeFengShuiResult({
      summary: '基于布局的结论',
      findings: [
        { title: '采光', detail: '南侧房间采光好', recommendation: '设遮阳', level: 'fortune' },
        { title: '', detail: '缺标题应丢弃' },
      ],
    }, 'south');
    expect(normalized?.findings).toHaveLength(1);
    expect(normalized?.findings[0].level).toBe('info');
    expect(normalizeFengShuiResult({ summary: '', findings: [] }, 'south')).toBeNull();
  });
});

describe('POST /api/design/feng-shui', () => {
  it('没有可用对话模型时返回 412 与明确提示', async () => {
    analysisCandidatesMock.mockReturnValue([]);
    const { status, body } = await post(validBody());
    expect(status).toBe(412);
    expect(body.code).toBe('LLM_NOT_CONFIGURED');
    expect(body.error).toContain('对话模型');
  });

  it('把当前布局发给模型并返回归一化结论', async () => {
    analysisCandidatesMock.mockReturnValue([candidate()]);
    chatViaRowMock.mockResolvedValue({ content: validModelReply(), tokens: 10 });
    const { status, body } = await post(validBody());
    expect(status).toBe(200);
    expect(body.data.orientation).toBe('east');
    expect(body.data.summary).toContain('大门朝东');
    expect(body.data.findings).toHaveLength(2);
    const [, messages] = chatViaRowMock.mock.calls[0];
    expect(messages[1].content).toContain('客厅');
    expect(messages[1].content).toContain('东（east）');
  });

  it('模型返回非 JSON 时明确报错，不返回静态兜底文案', async () => {
    analysisCandidatesMock.mockReturnValue([candidate()]);
    chatViaRowMock.mockResolvedValue({ content: '我觉得还不错', tokens: 4 });
    const { status, body } = await post(validBody());
    expect(status).toBe(502);
    expect(body.code).toBe('AI_FORMAT_INVALID');
    expect(body.data).toBeUndefined();
  });

  it('输入缺少房间布局时返回 400', async () => {
    const { status, body } = await post({ ...validBody(), rooms: [] });
    expect(status).toBe(400);
    expect(body.code).toBe('FENG_SHUI_INPUT_INVALID');
  });
});
