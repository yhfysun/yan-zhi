// remote-control · 云端中继文件传输守门（2026-12-27）：
// hosted 网络版里服务器与手机不是同一台机器 → /file/upload|list|download 不再读服务器宿主目录，
// 改为把文件请求经 host WS 分块转给被控端（Android 应用私有目录）。本文件用假 WS 模拟被控端，
// 跑通「上传（多分块）→ 列表 → 下载 → 审计」，并守住三条边界：能力未上报拒绝、超限拒绝、路径穿越收口。
import { describe, it, expect, afterEach, vi } from 'vitest';
import jwt from 'jsonwebtoken';

vi.mock('@yan-zhi/core', () => ({
  getPluginManager: () => ({ get: () => ({ state: 'enabled' }) }),
}));

import { remoteControlModule, RC_RELAY_FILE_MAX_BYTES } from '../src/plugins/remote-control';

const SECRET = process.env.JWT_SECRET || 'yan-zhi-secret-change-in-production';
const tokenFor = (userId: string, username = userId) => jwt.sign({ userId, username }, SECRET, { expiresIn: '1h' });

interface FakeRes {
  body?: unknown;
  headers: Record<string, string>;
  ended?: Buffer;
  json: (d: unknown) => void;
  setHeader: (k: string, v: string) => void;
  end: (d?: Buffer) => void;
}

class FakeWs {
  sent: Array<string | Buffer> = [];
  closed = false;
  private handlers = new Map<string, Array<(...args: unknown[]) => void>>();

  on(ev: string, cb: (...args: unknown[]) => void): void {
    const list = this.handlers.get(ev) || [];
    list.push(cb);
    this.handlers.set(ev, list);
  }
  emit(ev: string, ...args: unknown[]): void {
    for (const cb of this.handlers.get(ev) || []) cb(...args);
  }
  send(data: unknown): void {
    this.sent.push(data as string | Buffer);
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.emit('close');
  }
  jsonSend(obj: Record<string, unknown>): void {
    this.emit('message', Buffer.from(JSON.stringify(obj)), false);
  }
  jsonRecv(): Array<Record<string, unknown>> {
    return this.sent.filter((x) => typeof x === 'string').map((x) => JSON.parse(x as string));
  }
  lastOf(type: string): Record<string, unknown> | undefined {
    return this.jsonRecv().reverse().find((m) => m.type === type);
  }
  sentAfter(type: string, fromIndex: number): Array<Record<string, unknown>> {
    return this.jsonRecv().slice(fromIndex).filter((m) => m.type === type);
  }
}

interface Harness {
  wsRoutes: Map<string, (ws: FakeWs, req: { url: string; headers: Record<string, unknown> }) => void>;
  httpRoutes: Map<string, (req: unknown, res: FakeRes) => void>;
  store: Map<string, unknown>;
}

function makeCtx(): Harness & { ctx: Record<string, unknown> } {
  const store = new Map<string, unknown>();
  const wsRoutes = new Map<string, (ws: FakeWs, req: { url: string; headers: Record<string, unknown> }) => void>();
  const httpRoutes = new Map<string, (req: unknown, res: FakeRes) => void>();
  const ctx: Record<string, unknown> = {
    config: {},
    storage: {
      get: async (k: string) => store.get(k),
      set: async (k: string, v: unknown) => {
        store.set(k, v);
      },
    },
    log: () => {},
    registerWebSocket: (p: string, h: (ws: FakeWs, req: { url: string; headers: Record<string, unknown> }) => void) => {
      wsRoutes.set(p, h);
      return { dispose() {} };
    },
    registerBackendRoute: (setup: (r: unknown) => void) => {
      const r = {
        get: (p: string, h: (req: unknown, res: FakeRes) => void) => httpRoutes.set(`GET ${p}`, h),
        post: (p: string, h: (req: unknown, res: FakeRes) => void) => httpRoutes.set(`POST ${p}`, h),
        delete: (p: string, h: (req: unknown, res: FakeRes) => void) => httpRoutes.set(`DELETE ${p}`, h),
      };
      setup(r);
      return { dispose() {} };
    },
  };
  return { ctx, wsRoutes, httpRoutes, store };
}

async function waitFor<T>(fn: () => T | undefined | null | false, timeoutMs = 2500): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v as T;
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
}

function newRes(): FakeRes {
  const r: FakeRes = {
    headers: {},
    json: (d: unknown) => {
      r.body = d;
    },
    setHeader: (k: string, v: string) => {
      r.headers[k] = v;
    },
    end: (d?: Buffer) => {
      r.ended = d;
    },
  };
  return r;
}

/** 模拟控制端上传请求：带 content-length 的异步可迭代 body */
function uploadReq(token: string, name: string, data: Buffer, declaredLen?: number): Record<string, unknown> {
  const url = `/file/upload?token=${encodeURIComponent(token)}&name=${encodeURIComponent(name)}`;
  const parts: Buffer[] = [];
  for (let off = 0; off < data.length; off += 64 * 1024) parts.push(data.subarray(off, off + 64 * 1024));
  return {
    url,
    originalUrl: url,
    headers: { 'content-length': String(declaredLen ?? data.length) },
    async *[Symbol.asyncIterator]() {
      for (const p of parts) yield p;
    },
  };
}

function getReq(pathWithQuery: string): Record<string, unknown> {
  return { url: pathWithQuery, originalUrl: pathWithQuery, headers: {} };
}

/** 假手机被控端：收到 file.* 请求就按协议回包（在内存里落“应用私有目录”） */
function startFileAgent(host: FakeWs): { dir: Map<string, Buffer>; stop: () => void } {
  const dir = new Map<string, Buffer>();
  const uploads = new Map<string, { name: string; chunks: Buffer[] }>();
  let cursor = 0;
  const pump = (): void => {
    while (cursor < host.sent.length) {
      const raw = host.sent[cursor];
      cursor += 1;
      if (typeof raw !== 'string') continue;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw);
      } catch {
        continue;
      }
      const reqId = String(msg.reqId || '');
      if (msg.type === 'file.list.req') {
        host.jsonSend({
          type: 'file.list.res',
          reqId,
          ok: true,
          data: [...dir.entries()].map(([name, buf]) => ({ name, size: buf.length, mtime: 1700000000000 })),
        });
      } else if (msg.type === 'file.put.begin') {
        uploads.set(reqId, { name: String(msg.name || ''), chunks: [] });
        host.jsonSend({ type: 'file.put.ack', reqId, ok: true });
      } else if (msg.type === 'file.put.chunk') {
        const up = uploads.get(reqId);
        if (!up) {
          host.jsonSend({ type: 'file.put.ack', reqId, ok: false, error: '上传会话不存在' });
          continue;
        }
        up.chunks.push(Buffer.from(String(msg.data || ''), 'base64'));
        host.jsonSend({ type: 'file.put.ack', reqId, seq: msg.seq, ok: true });
      } else if (msg.type === 'file.put.end') {
        const up = uploads.get(reqId);
        uploads.delete(reqId);
        if (!up) {
          host.jsonSend({ type: 'file.put.done', reqId, ok: false, error: '上传会话不存在' });
          continue;
        }
        const buf = Buffer.concat(up.chunks);
        dir.set(up.name, buf);
        host.jsonSend({ type: 'file.put.done', reqId, ok: true, size: buf.length });
      } else if (msg.type === 'file.get.req') {
        const buf = dir.get(String(msg.name || ''));
        if (!buf) {
          host.jsonSend({ type: 'file.get.res', reqId, ok: false, error: '文件不存在' });
          continue;
        }
        host.jsonSend({ type: 'file.get.res', reqId, ok: true, size: buf.length });
        host.jsonSend({ type: 'file.get.chunk', reqId, seq: 0, data: buf.toString('base64') });
        host.jsonSend({ type: 'file.get.end', reqId, ok: true });
      }
    }
  };
  const timer = setInterval(pump, 1);
  return { dir, stop: () => clearInterval(timer) };
}

function connectHost(h: Harness, opts: { userId: string; deviceId: string; files?: boolean; deviceName?: string }): FakeWs {
  const ws = new FakeWs();
  const route = h.wsRoutes.get('/session/ws');
  if (!route) throw new Error('未注册 /session/ws');
  const url = `/session/ws?role=host&deviceId=${encodeURIComponent(opts.deviceId)}`
    + `&deviceName=${encodeURIComponent(opts.deviceName || '手机 A')}&platform=android&token=${encodeURIComponent(tokenFor(opts.userId))}`;
  route(ws, { url, headers: {} });
  ws.jsonSend({ type: 'host.kind', kind: 'android', screen: { w: 1080, h: 2400 }, files: opts.files !== false });
  return ws;
}

const pairReq = (userId: string, body: Record<string, unknown>) => ({
  user: { userId, username: userId },
  body,
  url: '/pair',
  originalUrl: '/pair',
  socket: { remoteAddress: '127.0.0.1' },
  headers: {},
});

let activeHarness: Harness | null = null;
let prevProfile: string | undefined;

async function setup(files = true): Promise<{ h: Harness; host: FakeWs; token: string }> {
  prevProfile = process.env.YZ_EXECUTION_PROFILE;
  process.env.YZ_EXECUTION_PROFILE = 'hosted_network';
  const h = makeCtx();
  activeHarness = h;
  remoteControlModule.activate(h.ctx as never);
  const host = connectHost(h, { userId: 'u1', deviceId: 'phoneA', files });
  await waitFor(() => host.lastOf('host.hello'));
  const pairHandler = h.httpRoutes.get('POST /pair')!;
  const res = newRes();
  pairHandler(pairReq('u1', { targetDeviceId: 'phoneA', deviceId: 'ctl-1', deviceName: '电脑' }), res);
  await waitFor(() => (res.body as { data?: { token?: string } } | undefined)?.data?.token);
  const token = String((res.body as { data: { token: string } }).data.token);
  return { h, host, token };
}

afterEach(async () => {
  if (activeHarness) {
    await remoteControlModule.deactivate?.();
    activeHarness = null;
  }
  if (prevProfile === undefined) delete process.env.YZ_EXECUTION_PROFILE;
  else process.env.YZ_EXECUTION_PROFILE = prevProfile;
  prevProfile = undefined;
});

describe('remote-control 云端中继文件传输（hosted + 手机被控端）', () => {
  it('hosted 下 /file/upload|list|download 经 host WS 分块中转：多分块一致、列表可见、审计落库', async () => {
    const { h, host, token } = await setup(true);
    const agent = startFileAgent(host);
    try {
      // 上传 300KB（> 128KB 分块 → 走多分块路径），首尾各带特征字节防止截断/错位
      const payload = Buffer.alloc(300 * 1024 + 17, 0x5a);
      payload[0] = 0x01;
      payload[payload.length - 1] = 0xfe;
      const upRes = newRes();
      h.httpRoutes.get('POST /file/upload')!(uploadReq(token, 'report.pdf', payload), upRes);
      await waitFor(() => upRes.body);
      expect(upRes.body).toMatchObject({ data: { name: 'report.pdf', size: payload.length } });

      // 列表：被控端目录里能看到刚上传的文件
      const listRes = newRes();
      h.httpRoutes.get('GET /file/list')!(getReq(`/file/list?token=${encodeURIComponent(token)}`), listRes);
      await waitFor(() => listRes.body);
      expect(listRes.body).toMatchObject({ data: [{ name: 'report.pdf', size: payload.length }] });

      // 下载：字节级一致，响应头按附件下发
      const dlRes = newRes();
      h.httpRoutes.get('GET /file/download')!(
        getReq(`/file/download?token=${encodeURIComponent(token)}&name=${encodeURIComponent('report.pdf')}`),
        dlRes,
      );
      await waitFor(() => dlRes.ended);
      expect(dlRes.ended?.equals(payload)).toBe(true);
      expect(dlRes.headers['content-length']).toBe(String(payload.length));

      // 审计：两条记录都标 via: relay
      const auditRes = newRes();
      h.httpRoutes.get('GET /audit')!({ user: { userId: 'u1' }, url: '/audit', headers: {} }, auditRes);
      await waitFor(() => auditRes.body);
      const ops = ((auditRes.body as { data?: { ops?: Array<Record<string, unknown>> } }).data?.ops || []);
      const detailOf = (o: Record<string, unknown>): Record<string, unknown> =>
        (o.detail && typeof o.detail === 'object' ? o.detail : o) as Record<string, unknown>;
      const upAudit = ops.find((o) => o.op === 'file-upload' && detailOf(o).via === 'relay');
      expect(upAudit).toBeTruthy();
      expect(detailOf(upAudit!)).toMatchObject({ name: 'report.pdf', size: payload.length, via: 'relay' });
      expect(ops.find((o) => o.op === 'file-download' && detailOf(o).via === 'relay')).toBeTruthy();
    } finally {
      agent.stop();
    }
  });

  it('文件名穿越收口：../../evil.txt 经清洗后只落 basename（带时戳前缀由被控端目录承载）', async () => {
    const { h, host, token } = await setup(true);
    const agent = startFileAgent(host);
    try {
      const data = Buffer.from('hello');
      const upRes = newRes();
      h.httpRoutes.get('POST /file/upload')!(uploadReq(token, '../../evil.txt', data), upRes);
      await waitFor(() => upRes.body);
      expect(upRes.body).toMatchObject({ data: { name: 'evil.txt', size: data.length } });
      expect([...agent.dir.keys()]).toEqual(['evil.txt']);
    } finally {
      agent.stop();
    }
  });

  it('能力未上报（老包不含 files:true）：明确报不支持，不空等超时', async () => {
    const { h, token } = await setup(false);
    const listRes = newRes();
    h.httpRoutes.get('GET /file/list')!(getReq(`/file/list?token=${encodeURIComponent(token)}`), listRes);
    await waitFor(() => listRes.body);
    expect(listRes.body).toMatchObject({ error: '当前被控端不支持文件传输（请升级言智 App 后重试）' });
  });

  it('超限拒绝：content-length 超过云端中继上限直接报错、不发起中转', async () => {
    const { h, host, token } = await setup(true);
    const before = host.sent.length;
    const upRes = newRes();
    h.httpRoutes.get('POST /file/upload')!(
      uploadReq(token, 'huge.bin', Buffer.from('x'), RC_RELAY_FILE_MAX_BYTES + 1),
      upRes,
    );
    await waitFor(() => upRes.body);
    expect(String((upRes.body as { error?: string }).error)).toContain('文件超过上限');
    expect(host.sent.length).toBe(before);
  });
});
