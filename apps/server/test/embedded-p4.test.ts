// 嵌入式 deferred 批次服务端验收（§4.3 报告 / §2.4 排障联动 / §5.3 知识库 / §4.1 进阶 / §5.1 远程实验室）
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { createEmbeddedRouter } from '../src/plugins/embedded-mode/routes.js';
import {
  EmbeddedStoreError,
  upsertLabDevice,
  listLabDevices,
  getLabDevice,
  releaseLabDevice,
  insertEmbeddedEvidence,
} from '../src/services/embedded-store.js';
import type { EmbeddedLessonEvidence } from '@yan-zhi/shared';

let server: Server;
let baseUrl = '';

async function api(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
  const res = await fetch(`${baseUrl}${path}`, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => null) };
}

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/plugin/embedded-mode', createEmbeddedRouter());
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const a = server.address();
      baseUrl = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
      resolve();
    });
  });
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
});

afterEach(() => {
  for (const d of listLabDevices()) releaseLabDevice(d.id);
});

const BASE = '/api/plugin/embedded-mode';

describe('§4.3 学习报告路由', () => {
  it('POST 若干证据 → GET /evidence/report 给出掌握度与摘要', async () => {
    const course = `rc-${Date.now()}`;
    const ev = (experimentId: string, status: EmbeddedLessonEvidence['status'], recordedAt: number): EmbeddedLessonEvidence => ({
      coursePackageId: course, lessonId: 'l', experimentId, status, checks: [{ id: 'c', passed: status !== 'failed' }], recordedAt,
    });
    // report 按当前用户 + 课程包过滤；用固定课程包断言计数口径
    insertEmbeddedEvidence('guest', ev('embedded-l2-gpio-minimal', 'real-pass', 1));
    insertEmbeddedEvidence('guest', ev('embedded-l3-timer-adc', 'simulated-pass', 2));
    const { status, json } = await api('GET', `${BASE}/evidence/report?coursePackageId=${course}`);
    expect(status).toBe(200);
    expect(json.report.total).toBe(9);
    expect(typeof json.summary).toBe('string');
  });
});

describe('§2.4 排障联动', () => {
  it('POST /troubleshoot 返回脱敏上下文 + 匹配故障案例', async () => {
    const { status, json } = await api('POST', `${BASE}/troubleshoot`, { boardId: 'stm32f103-c8t6', action: 'flash', ok: false, kind: 'flash-failed', message: 'Performing STCFly ... boot0 timeout' });
    expect(status).toBe(200);
    expect(json.context.digest.length).toBeLessThanOrEqual(400);
    expect(json.faultCases.map((c: any) => c.id)).toContain('fc-bluepill');
  });
  it('未知板卡 400', async () => {
    const { status } = await api('POST', `${BASE}/troubleshoot`, { boardId: 'nope', kind: 'unknown' });
    expect(status).toBe(400);
  });
});

describe('§5.3 知识库 / §4.1 进阶', () => {
  it('GET /knowledge 与 /knowledge/:id', async () => {
    const all = await api('GET', `${BASE}/knowledge`);
    expect(all.json.knowledge.length).toBeGreaterThan(0);
    const one = await api('GET', `${BASE}/knowledge/stc89c52`);
    expect(one.json.knowledge.keySpecs.ADC).toContain('无');
    expect((await api('GET', `${BASE}/knowledge/ghost`)).status).toBe(404);
  });
  it('GET /advanced 给模块 6-9 内容 + 真机实验', async () => {
    const { json } = await api('GET', `${BASE}/advanced`);
    expect(json.modules[6].boards).toContain('esp32-s3');
    expect(json.experiments.map((e: any) => e.module).sort()).toEqual([6, 7, 8, 9]);
  });
});

describe('§5.1 远程实验室调度', () => {
  it('登记非法端点 400', async () => {
    const { status } = await api('POST', `${BASE}/lab/devices`, { device: { id: randomUUID(), label: 'x', boardId: 'esp32-s3', host: 'bad host', tcpPort: 1 } });
    expect(status).toBe(400);
  });

  it('登记两台 → schedule 选空闲 → 占用后第二台 → release 复位', async () => {
    const a = { id: `la-${randomUUID().slice(0, 6)}`, label: 'benchA', boardId: 'esp32-s3', host: '10.0.0.5', tcpPort: 2100, status: 'idle' };
    const b = { id: `lb-${randomUUID().slice(0, 6)}`, label: 'benchB', boardId: 'esp32-s3', host: '10.0.0.5', tcpPort: 2101, status: 'idle' };
    expect((await api('POST', `${BASE}/lab/devices`, { device: a })).status).toBe(201);
    expect((await api('POST', `${BASE}/lab/devices`, { device: b })).status).toBe(201);

    const sch = await api('POST', `${BASE}/lab/schedule`, { boardId: 'esp32-s3', durationMs: 60000 });
    expect(sch.json.ok).toBe(true);
    expect([a.id, b.id]).toContain(sch.json.deviceId);
    expect(getLabDevice(sch.json.deviceId)?.status).toBe('occupied');

    const list = await api('GET', `${BASE}/lab`);
    expect(list.json.utilization.occupied).toBe(1);
    expect(list.json.utilization.idle).toBe(1);

    const rel = await api('POST', `${BASE}/lab/${sch.json.deviceId}/release`);
    expect(rel.json.ok).toBe(true);
    expect(getLabDevice(sch.json.deviceId)?.status).toBe('idle');
  });

  it('无可用台 → schedule 409', async () => {
    const { status, json } = await api('POST', `${BASE}/lab/schedule`, { boardId: 'no-board-here', durationMs: 1000 });
    expect(status).toBe(409);
    expect(json.ok).toBe(false);
  });

  it('release 未知台 404', async () => {
    expect((await api('POST', `${BASE}/lab/ghost/release`)).status).toBe(404);
  });
});

void EmbeddedStoreError;
