import { afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';
import { once } from 'node:events';
import { createCncStudioRouter } from '../src/plugins/cnc-studio/routes.js';
import {
  probeCncDevice,
  sendCncJobToDevice,
} from '../src/plugins/cnc-studio/device-adapters.js';
import { parseGrblStatusLine, prepareGrblLines } from '../src/plugins/cnc-studio/grbl-adapter.js';
import { buildSlicerArgv } from '../src/plugins/cnc-studio/slicer.js';
import type { CncDeviceInternal } from '../src/plugins/cnc-studio/device-store.js';
import type { CncJob } from '../src/plugins/cnc-studio/jobs.js';

async function startApi(): Promise<{ base: string; close: () => Promise<void> }> {
  const app = express();
  app.use(express.json({ limit: '64mb' }));
  app.use('/api/plugin/cnc-studio', createCncStudioRouter());
  const server = http.createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('test server address invalid');
  return {
    base: `http://127.0.0.1:${address.port}/api/plugin/cnc-studio`,
    close: () => new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve())),
  };
}

async function jsonApi(base: string, method: string, path: string, body?: unknown) {
  const response = await fetch(base + path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, json: await response.json() as any };
}

function mockJob(filename = 'cube.gcode', extension = '.gcode'): CncJob {
  return {
    id: 'job_aaaaaaaaaaaaaaaaaaaaaaaa',
    userId: 'guest',
    filename,
    extension,
    size: 12,
    sha256: 'abc123',
    source: 'upload',
    createdAt: Date.now(),
    filePath: `/tmp/${filename}`,
    metaPath: '/tmp/job.json',
  };
}

function mockDevice(adapter: CncDeviceInternal['adapter'], endpoint: string, secret = 'secret'): CncDeviceInternal {
  return {
    id: 'cnc_device_test',
    name: `Test ${adapter}`,
    adapter,
    endpoint,
    config: adapter === 'prusalink' ? { username: 'maker' } : {},
    hasSecret: !!secret,
    secret,
    createdAt: 1,
    updatedAt: 1,
    lastStatus: 'unknown',
    lastSeenAt: null,
    lastMessage: '',
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('数控工作室设备中心路由', () => {
  it('设备配置加密保存、提供测试、制造包作业可创建并发送', async () => {
    const api = await startApi();
    try {
      const created = await jsonApi(api.base, 'POST', '/devices', {
        name: '本地出口',
        adapter: 'local-export',
        endpoint: 'local',
        secret: 'hidden-value',
      });
      expect(created.status).toBe(201);
      expect(created.json.device.hasSecret).toBe(true);
      expect(JSON.stringify(created.json)).not.toContain('hidden-value');
      expect(JSON.stringify(created.json)).not.toContain('secret');

      const listed = await jsonApi(api.base, 'GET', '/devices');
      expect(listed.json.devices).toHaveLength(1);
      expect(listed.json.devices[0].name).toBe('本地出口');

      const tested = await jsonApi(api.base, 'POST', `/devices/${created.json.device.id}/test`, {});
      expect(tested.json.ok).toBe(true);
      expect(tested.json.result.status).toBe('online');

      const job = await jsonApi(api.base, 'POST', '/jobs', {
        filename: 'cube.gcode',
        contentBase64: Buffer.from('G0 X0 Y0\n').toString('base64'),
      });
      expect(job.status).toBe(201);
      const sent = await jsonApi(api.base, 'POST', `/jobs/${job.json.job.id}/send`, {
        deviceId: created.json.device.id,
        start: false,
      });
      expect(sent.status).toBe(200);
      expect(sent.json.handoff).toBe('local-export');
      expect(sent.json.localPath).toContain(job.json.job.filename);
    } finally {
      await api.close();
    }
  });

  it('任何打印/刀路启动都必须带 confirm=true，Bambu 走官方 URL Scheme', async () => {
    const api = await startApi();
    try {
      const printer = await jsonApi(api.base, 'POST', '/devices', {
        name: 'OctoPrint A',
        adapter: 'octoprint',
        endpoint: 'http://192.168.1.50:5000',
        secret: 'api-key',
      });
      const bambu = await jsonApi(api.base, 'POST', '/devices', {
        name: 'Bambu X1',
        adapter: 'bambu-connect',
        endpoint: 'bambu-connect://import-file',
      });
      const job = await jsonApi(api.base, 'POST', '/jobs', {
        filename: 'cube.gcode',
        contentBase64: Buffer.from('G0 X0\n').toString('base64'),
      });
      const denied = await jsonApi(api.base, 'POST', `/jobs/${job.json.job.id}/send`, {
        deviceId: printer.json.device.id,
        start: true,
        confirm: false,
      });
      expect(denied.status).toBe(400);
      expect(denied.json.error.code).toBe('CONFIRM_REQUIRED');

      const handedOff = await jsonApi(api.base, 'POST', `/jobs/${job.json.job.id}/send`, {
        deviceId: bambu.json.device.id,
        start: true,
        confirm: true,
      });
      expect(handedOff.status).toBe(200);
      expect(handedOff.json.handoff).toBe('bambu-connect');
      expect(handedOff.json.launchUrl).toMatch(/^bambu-connect:\/\/import-file\?/);
      expect(handedOff.json.launchUrl).toContain('version=1.0.0');
    } finally {
      await api.close();
    }
  });
});

describe('主流打印设备协议适配器', () => {
  it('OctoPrint：探测、仅上传、确认后启动', async () => {
    const calls: Array<{ url: string; method: string }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || 'GET';
      calls.push({ url, method });
      if (url.endsWith('/api/version')) return new Response(JSON.stringify({ server: '1.10.0' }), { status: 200 });
      if (url.endsWith('/api/printer')) return new Response(JSON.stringify({ state: { text: 'Operational', flags: { operational: true } } }), { status: 200 });
      if (url.endsWith('/api/job')) return new Response(JSON.stringify({ job: { file: { name: 'cube.gcode' } }, progress: { completion: 42 } }), { status: 200 });
      if (url.includes('/api/files/local?')) return new Response(JSON.stringify({ files: { local: { path: 'cube.gcode' } } }), { status: 201 });
      if (url.endsWith('/api/files/local/cube.gcode')) return new Response(JSON.stringify({ done: true }), { status: 200 });
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 404 });
    }));
    const device = mockDevice('octoprint', 'http://192.168.1.50:5000');
    const probe = await probeCncDevice(device);
    expect(probe.ok).toBe(true);
    expect(probe.status).toBe('online');
    expect(probe.message).toContain('OctoPrint');

    const upload = await sendCncJobToDevice(device, mockJob(), Buffer.from('G0 X0\n'), { start: false });
    expect(upload.ok).toBe(true);
    expect(upload.handoff).toBe('upload');
    expect(calls.some((call) => call.url.includes('select=false&print=false'))).toBe(true);
    expect(calls.some((call) => call.method === 'POST' && call.url.endsWith('/api/files/local/cube.gcode'))).toBe(false);

    const start = await sendCncJobToDevice(device, mockJob(), Buffer.from('G0 X0\n'), { start: true, confirm: true });
    expect(start.ok).toBe(true);
    expect(start.handoff).toBe('start');
    expect(calls.some((call) => call.method === 'POST' && call.url.endsWith('/api/files/local/cube.gcode'))).toBe(true);
    await expect(sendCncJobToDevice(device, mockJob(), Buffer.from('G0'), { start: true, confirm: false }))
      .rejects.toThrow('显式确认');
  });

  it('Moonraker 与 PrusaLink 使用各自本地 HTTP API', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || 'GET';
      if (url.includes('/server/info')) return new Response(JSON.stringify({ result: { moonraker_version: '0.9' } }), { status: 200 });
      if (url.includes('/printer/objects/query')) return new Response(JSON.stringify({ result: { status: { print_stats: { state: 'standby' }, virtual_sdcard: { progress: 0 } } } }), { status: 200 });
      if (url.endsWith('/server/files/upload')) return new Response(JSON.stringify({ item: { path: 'cube.gcode' } }), { status: 201 });
      if (url.includes('/printer/print/start')) return new Response('{}', { status: 200 });
      if (url.endsWith('/api/v1/info')) return new Response(JSON.stringify({ text: 'PrusaLink 0.8', version: '0.8' }), { status: 200 });
      if (url.endsWith('/api/v1/status')) return new Response(JSON.stringify({ printer: { state: 'IDLE' } }), { status: 200 });
      if (url.includes('/api/v1/files/') && method === 'PUT') return new Response(null, { status: 204 });
      if (url.includes('/api/v1/files/') && method === 'POST') return new Response(null, { status: 204 });
      return new Response(JSON.stringify({ error: `${method} ${url}` }), { status: 404 });
    }));

    const moonraker = mockDevice('moonraker', 'http://192.168.1.60:7125', '');
    expect((await probeCncDevice(moonraker)).ok).toBe(true);
    const moonSend = await sendCncJobToDevice(moonraker, mockJob(), Buffer.from('G0'), { start: true, confirm: true });
    expect(moonSend).toMatchObject({ ok: true, handoff: 'start', remotePath: 'cube.gcode' });

    const prusa = mockDevice('prusalink', 'http://192.168.1.70');
    expect((await probeCncDevice(prusa)).ok).toBe(true);
    const prusaSend = await sendCncJobToDevice(prusa, mockJob(), Buffer.from('G0'), { start: true, confirm: true });
    expect(prusaSend).toMatchObject({ ok: true, handoff: 'start', remotePath: 'cube.gcode' });
  });
});

describe('GRBL 与切片器纯逻辑', () => {
  it('解析 GRBL 状态与行流，过滤注释和空行', () => {
    const status = parseGrblStatusLine('<Idle|MPos:1.000,2.000,3.000|FS:1200,0>');
    expect(status).toMatchObject({
      ok: true,
      state: 'Idle',
      machinePosition: [1, 2, 3],
      feed: 1200,
      spindle: 0,
    });
    expect(parseGrblStatusLine('ok')).toBeNull();
    const prepared = prepareGrblLines(Buffer.from('; header\nG21 ; units\n\nG0 X1 Y2\n%'));
    expect(prepared).toEqual({ ok: true, lines: ['G21', 'G0 X1 Y2'] });
  });

  it('切片器参数固定为白名单 argv，不经过 shell', () => {
    expect(buildSlicerArgv('/tmp/a.stl', '/tmp/a.gcode', '/tmp/profile.ini')).toEqual([
      '--export-gcode',
      '--output',
      '/tmp/a.gcode',
      '--load',
      '/tmp/profile.ini',
      '/tmp/a.stl',
    ]);
  });
});
