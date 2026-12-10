// 嵌入式 P1/P2 服务端验收：
//   · embedded-store：证据落库/查询/最近一条、脏数据（非法实验 id/状态/缺检查项）拒收、操作日志；
//   · serial-bridge：非法输入、serialport 缺失时的结构化降级、TCP 真回环（本机 net 服务器）
//     收发帧 + 端口锁互斥 + 关闭释放锁并留摘要；
//   · routes：/status、/boards、烧录未确认 400、未知板卡 400、证据 POST/GET/latest、404 路径。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import net from 'node:net';
import type { Server } from 'node:http';
import { createEmbeddedRouter, closeAllBridges } from '../src/plugins/embedded-mode/routes.js';
import { openBridge, writeBridge, readBridgeFrames, closeBridge, listSerialPorts } from '../src/plugins/embedded-mode/serial-bridge.js';
import {
  EmbeddedStoreError,
  insertEmbeddedEvidence,
  listEmbeddedEvidence,
  latestEmbeddedEvidence,
  insertEmbeddedOpLog,
  listEmbeddedOpLogs,
} from '../src/services/embedded-store.js';
import type { EmbeddedLessonEvidence } from '@yan-zhi/shared';

function evidenceOf(patch: Partial<EmbeddedLessonEvidence> = {}): EmbeddedLessonEvidence {
  return {
    coursePackageId: '嵌入式开发',
    lessonId: 'embedded-l2',
    experimentId: 'embedded-l2-gpio',
    status: 'real-pass',
    toolchain: 'arduino-cli',
    board: 'esp32-s3',
    serialSummary: 'rx=2 tx=1 坏帧=0',
    checks: [{ id: 'c1', passed: true }],
    recordedAt: Date.now(),
    ...patch,
  };
}

describe('embedded-store 证据与操作日志', () => {
  const userId = `t-embedded-${Date.now()}`;

  it('合法证据落库，列表倒序、latest 取最新', () => {
    insertEmbeddedEvidence(userId, evidenceOf({ recordedAt: 1000, serialSummary: '旧' }));
    insertEmbeddedEvidence(userId, evidenceOf({ recordedAt: 2000, serialSummary: '新' }));
    const list = listEmbeddedEvidence(userId, { experimentId: 'embedded-l2-gpio' });
    expect(list.length).toBe(2);
    expect(list[0].serialSummary).toBe('新');
    const latest = latestEmbeddedEvidence(userId, '嵌入式开发', 'embedded-l2', 'embedded-l2-gpio');
    expect(latest?.serialSummary).toBe('新');
  });

  it('脏数据拒收：非法 experimentId / 非法状态 / 缺检查项', () => {
    expect(() => insertEmbeddedEvidence(userId, evidenceOf({ experimentId: 'Bad ID!' }))).toThrowError(EmbeddedStoreError);
    expect(() => insertEmbeddedEvidence(userId, evidenceOf({ status: 'clicked-done' as EmbeddedLessonEvidence['status'] }))).toThrowError(/非法证据状态/);
    expect(() => insertEmbeddedEvidence(userId, evidenceOf({ checks: [] }))).toThrowError(/检查项/);
  });

  it('摘要截断防超长入库', () => {
    insertEmbeddedEvidence(userId, evidenceOf({ serialSummary: 'x'.repeat(900), experimentId: 'embedded-l9-clip', recordedAt: 3000 }));
    const latest = latestEmbeddedEvidence(userId, '嵌入式开发', 'embedded-l2', 'embedded-l9-clip');
    expect((latest?.serialSummary ?? '').length).toBeLessThanOrEqual(400);
  });

  it('操作日志写入与按板卡过滤', () => {
    insertEmbeddedOpLog(userId, { boardId: 'esp32-s3', action: 'build', ok: false, kind: 'build-error', message: 'error: xx' });
    insertEmbeddedOpLog(userId, { boardId: 'stc89c52', action: 'flash', ok: false, kind: 'manual-required', message: '需 STC-ISP' });
    const all = listEmbeddedOpLogs(userId);
    expect(all.length).toBe(2);
    const s32 = listEmbeddedOpLogs(userId, 'esp32-s3');
    expect(s32.length).toBe(1);
    expect(s32[0].kind).toBe('build-error');
  });
});

describe('serial-bridge 协调器', () => {
  it('非法串口名 / 非法 TCP 端点被挡', async () => {
    const bad = await openBridge({ kind: 'serial', port: 'COM1; rm -rf /' });
    expect(!bad.ok && bad.code === 'INVALID_INPUT').toBe(true);
    const badTcp = await openBridge({ kind: 'tcp', host: 'bad host!', tcpPort: 9999 });
    expect(!badTcp.ok && badTcp.code === 'INVALID_INPUT').toBe(true);
  });

  it('serialport 未安装时返回结构化降级提示（不抛错）', async () => {
    const listing = await listSerialPorts();
    if (!listing.available) {
      expect(listing.hint).toContain('serialport');
    }
    const opened = await openBridge({ kind: 'serial', port: 'COM99' });
    if (!opened.ok) {
      expect(['SERIAL_UNAVAILABLE', 'OPEN_FAILED']).toContain(opened.code);
    } else {
      await closeBridge(opened.session.id);
    }
  });

  it('TCP 桥真回环：收发帧、端口锁互斥、关闭释放锁并留摘要', async () => {
    const echoes: Buffer[] = [];
    const device = net.createServer((socket) => {
      socket.on('data', (chunk: Buffer) => {
        echoes.push(chunk);
        // AA len=3 cmd=0x10 payload=0x20 crc=sum8(AA+03+10+20)=0xDD —— 合法帧
        socket.write(Buffer.from([0xaa, 0x03, 0x10, 0x20, 0xdd]));
      });
    });
    await new Promise<void>((resolve) => device.listen(0, '127.0.0.1', resolve));
    const tcpPort = (device.address() as net.AddressInfo).port;

    const opened = await openBridge({ kind: 'tcp', host: '127.0.0.1', tcpPort });
    if (!opened.ok) { device.close(); throw new Error(`桥打开失败：${opened.message}`); }
    const sessionId = opened.session.id;

    // 同端点第二个会话必须被锁挡下
    const second = await openBridge({ kind: 'tcp', host: '127.0.0.1', tcpPort });
    expect(!second.ok && second.code === 'PORT_BUSY').toBe(true);

    const wrote = writeBridge(sessionId, 'AA 03 20 2A');
    expect(wrote.ok).toBe(true);

    await new Promise((r) => setTimeout(r, 150));
    const frames = readBridgeFrames(sessionId, 0);
    expect(frames.ok).toBe(true);
    if (frames.ok) {
      const rx = frames.frames.filter((f) => f.direction === 'rx');
      expect(rx.length).toBeGreaterThanOrEqual(1);
      expect(rx[0].hex).toContain('AA');
      expect(rx[0].parsedOk).toBe(true);
    }
    expect(Buffer.concat(echoes).toString('hex')).toBe('aa03202a');

    const closed = await closeBridge(sessionId);
    expect(closed.ok).toBe(true);
    if (closed.ok) expect(closed.summary).toContain('rx=');
    // 锁已释放：可再次打开
    const reopened = await openBridge({ kind: 'tcp', host: '127.0.0.1', tcpPort });
    expect(reopened.ok).toBe(true);
    if (reopened.ok) await closeBridge(reopened.session.id);

    device.close();
  });

  it('未知会话写入/读帧返回 NOT_FOUND，close 幂等', async () => {
    const w = writeBridge('nope', 'AA');
    expect(!w.ok && w.code === 'NOT_FOUND').toBe(true);
    const r = readBridgeFrames('nope');
    expect(!r.ok && r.code === 'NOT_FOUND').toBe(true);
    const c = await closeBridge('nope');
    expect(!c.ok && c.code === 'NOT_FOUND').toBe(true);
  });
});

let server: Server;
let baseUrl = '';

async function api(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

describe('embedded-mode 路由 HTTP 链路', () => {
  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/plugin/embedded-mode', createEmbeddedRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const address = server.address();
        baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await closeAllBridges();
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('GET /status 宣告 P1/P2 能力全开', async () => {
    const { status, json } = await api('GET', '/api/plugin/embedded-mode/status');
    expect(status).toBe(200);
    expect(json.features).toEqual({
      toolchain: true, realSerial: true, tcpBridge: true, evidence: true, protocols: true,
    });
  });

  it('GET /boards 含 stc89c52 且标记 manualFlash', async () => {
    const { json } = await api('GET', '/api/plugin/embedded-mode/boards');
    const ids = json.boards.map((b: any) => b.id);
    expect(ids).toEqual(expect.arrayContaining(['esp32-s3', 'arduino-uno', 'stc89c52']));
    const stc = json.boards.find((b: any) => b.id === 'stc89c52');
    expect(stc.manualFlash).toBe(true);
    expect(stc.moduleSupport['4']).toBe('bit-bang');
  });

  it('POST /toolchain/detect 未知板卡 400', async () => {
    const { status, json } = await api('POST', '/api/plugin/embedded-mode/toolchain/detect', { boardId: 'msp430-not-exist' });
    expect(status).toBe(400);
    expect(json.error.code).toBe('INVALID_INPUT');
  });

  it('POST /toolchain/flash 未显式确认 400 CONFIRM_REQUIRED', async () => {
    const { status, json } = await api('POST', '/api/plugin/embedded-mode/toolchain/flash', { boardId: 'esp32-s3', port: 'COM5', project: 'blink' });
    expect(status).toBe(400);
    expect(json.error.code).toBe('CONFIRM_REQUIRED');
  });

  it('POST /toolchain/flash keil-c51 返回 manual-required 提示', async () => {
    const { status, json } = await api('POST', '/api/plugin/embedded-mode/toolchain/flash', {
      boardId: 'stc89c52', port: 'COM3', baud: 9600, confirm: true, project: 'blink',
    });
    expect(status).toBe(400);
    expect(json.kind).toBe('manual-required');
    expect(json.manualFlash).toBe(true);
  });

  it('证据 POST → GET → latest 闭环', async () => {
    const posted = await api('POST', '/api/plugin/embedded-mode/evidence', { evidence: evidenceOf({ experimentId: 'embedded-l5-uart', recordedAt: 5000 }) });
    expect(posted.status).toBe(201);
    const list = await api('GET', '/api/plugin/embedded-mode/evidence?experimentId=embedded-l5-uart');
    expect(list.json.evidence.length).toBe(1);
    const latest = await api('GET', '/api/plugin/embedded-mode/evidence/latest?coursePackageId=嵌入式开发&lessonId=embedded-l2&experimentId=embedded-l5-uart');
    expect(latest.json.evidence.status).toBe('real-pass');
  });

  it('非法证据 POST 400', async () => {
    const { status, json } = await api('POST', '/api/plugin/embedded-mode/evidence', { evidence: evidenceOf({ experimentId: 'BAD!' }) });
    expect(status).toBe(400);
    expect(json.error.code).toBe('INVALID_INPUT');
  });

  it('未知串口会话写帧 404', async () => {
    const { status } = await api('POST', '/api/plugin/embedded-mode/serial/nope/write', { payload: 'AA 01' });
    expect(status).toBe(404);
  });
});
