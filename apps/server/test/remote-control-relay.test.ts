// remote-control · 云端中继集成守门（2026-12-26）：
// 激活插件后用假 WS / 假路由跑通「账号级被控端接入 → 同账号直控 → 帧/输入转发 → 跨账号协助码确认」。
// 防回归点：被控端归属账号隔离、同账号直控免弹窗、跨账号必须弹窗确认、二进制帧只发给对应会话。
import { describe, it, expect, afterEach, vi } from 'vitest';
import jwt from 'jsonwebtoken';

vi.mock('@yan-zhi/core', () => ({
  getPluginManager: () => ({ get: () => ({ state: 'enabled' }) }),
}));

import { remoteControlModule } from '../src/plugins/remote-control';

const SECRET = process.env.JWT_SECRET || 'yan-zhi-secret-change-in-production';
const tokenFor = (userId: string, username = userId) => jwt.sign({ userId, username }, SECRET, { expiresIn: '1h' });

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
  /** 模拟客户端发一条 JSON 文本消息 */
  jsonSend(obj: Record<string, unknown>): void {
    this.emit('message', Buffer.from(JSON.stringify(obj)), false);
  }
  /** 模拟手机被控端发一帧 JPEG（二进制） */
  binarySend(buf: Buffer): void {
    this.emit('message', buf, true);
  }
  /** 已收到的 JSON 消息 */
  jsonRecv(): Array<Record<string, unknown>> {
    return this.sent.filter((x) => typeof x === 'string').map((x) => JSON.parse(x as string));
  }
  lastOf(type: string): Record<string, unknown> | undefined {
    return this.jsonRecv().reverse().find((m) => m.type === type);
  }
}

interface Harness {
  wsRoutes: Map<string, (ws: FakeWs, req: { url: string; headers: Record<string, unknown> }) => void>;
  httpRoutes: Map<string, (req: unknown, res: { json: (d: unknown) => void }) => void>;
}

function makeCtx(): Harness & { ctx: Record<string, unknown> } {
  const store = new Map<string, unknown>();
  const wsRoutes = new Map<string, (ws: FakeWs, req: { url: string; headers: Record<string, unknown> }) => void>();
  const httpRoutes = new Map<string, (req: unknown, res: { json: (d: unknown) => void }) => void>();
  const ctx: Record<string, unknown> = {
    config: {},
    storage: {
      get: async (k: string) => store.get(k),
      set: async (k: string, v: unknown) => { store.set(k, v); },
    },
    log: () => {},
    registerWebSocket: (p: string, h: (ws: FakeWs, req: { url: string; headers: Record<string, unknown> }) => void) => {
      wsRoutes.set(p, h);
      return { dispose() {} };
    },
    registerBackendRoute: (setup: (r: unknown) => void) => {
      const r = {
        get: (p: string, h: (req: unknown, res: { json: (d: unknown) => void }) => void) => httpRoutes.set(`GET ${p}`, h),
        post: (p: string, h: (req: unknown, res: { json: (d: unknown) => void }) => void) => httpRoutes.set(`POST ${p}`, h),
        delete: (p: string, h: (req: unknown, res: { json: (d: unknown) => void }) => void) => httpRoutes.set(`DELETE ${p}`, h),
      };
      setup(r);
      return { dispose() {} };
    },
  };
  return { ctx, wsRoutes, httpRoutes };
}

async function waitFor<T>(fn: () => T | undefined | null | false, timeoutMs = 1500): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v as T;
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
}

async function callHttp(
  h: Harness,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  req: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const handler = h.httpRoutes.get(`${method} ${path}`);
  if (!handler) throw new Error(`未注册路由 ${method} ${path}`);
  let out: Record<string, unknown> | undefined;
  handler(req, { json: (d: unknown) => { out = d as Record<string, unknown>; } });
  await waitFor(() => out);
  return out as Record<string, unknown>;
}

function connectHost(
  h: Harness,
  opts: { userId: string; deviceId: string; deviceName?: string },
): FakeWs {
  const ws = new FakeWs();
  const route = h.wsRoutes.get('/session/ws');
  if (!route) throw new Error('未注册 /session/ws');
  const url = `/session/ws?role=host&deviceId=${encodeURIComponent(opts.deviceId)}`
    + `&deviceName=${encodeURIComponent(opts.deviceName || '手机 A')}&platform=android&token=${encodeURIComponent(tokenFor(opts.userId))}`;
  route(ws, { url, headers: {} });
  return ws;
}

function connectController(h: Harness, qs: string): FakeWs {
  const ws = new FakeWs();
  const route = h.wsRoutes.get('/session/ws');
  if (!route) throw new Error('未注册 /session/ws');
  route(ws, { url: `/session/ws?${qs}`, headers: {} });
  return ws;
}

const reqOf = (userId: string, body: Record<string, unknown> = {}, query = '') => ({
  user: { userId, username: userId },
  body,
  url: `/api/plugin/remote-control/pair${query}`,
  originalUrl: `/api/plugin/remote-control/pair${query}`,
  socket: { remoteAddress: '127.0.0.1' },
  headers: {},
});

let activeHarness: Harness | null = null;

afterEach(async () => {
  if (activeHarness) {
    await remoteControlModule.deactivate?.();
    activeHarness = null;
  }
});

describe('remote-control 云端中继（同账号直控 + 跨账号协助）', () => {
  it('同账号直控：免弹窗 granted、被控端收到 stream.start、二进制帧与输入透传', async () => {
    const h = makeCtx();
    activeHarness = h;
    remoteControlModule.activate(h.ctx as never);

    const host = connectHost(h, { userId: 'u1', deviceId: 'phoneA' });
    expect(host.lastOf('host.hello')).toBeTruthy();
    host.jsonSend({ type: 'host.kind', kind: 'android', screen: { w: 1080, h: 2400 } });
    await waitFor(() => host.jsonRecv().length >= 1);

    // 同账号设备列表能看到在线被控端
    const devs = await callHttp(h, 'GET', '/devices', { user: { userId: 'u1' }, url: '/devices', headers: {} });
    expect(Array.isArray(devs.data)).toBe(true);
    expect((devs.data as Array<{ deviceId: string }>)[0]?.deviceId).toBe('phoneA');

    // 同账号直控：免确认直接 granted
    const pairRes = await callHttp(h, 'POST', '/pair', reqOf('u1', {
      targetDeviceId: 'phoneA', deviceId: 'ctl-1', deviceName: '手机 B',
    }));
    const data = pairRes.data as { status: string; token?: string; mode?: string };
    expect(data.status).toBe('granted');
    expect(data.token).toBeTruthy();
    expect(data.mode).toBe('jpeg');

    // 被控端收到 session.started（状态条）与 stream.start（拉起原生采集）
    await waitFor(() => host.lastOf('session.started'));
    const streamStart = await waitFor(() => host.lastOf('stream.start'));
    expect(streamStart).toMatchObject({ type: 'stream.start' });
    expect((host.lastOf('session.started') as { via?: string }).via).toBe('same-account');

    // 控制端用会话 token 接入 → 收到 session.resume（含几何）
    const ctl = connectController(h, `token=${encodeURIComponent(data.token as string)}`);
    const resume = await waitFor(() => ctl.lastOf('session.resume'));
    expect(resume).toMatchObject({ type: 'session.resume', mode: 'jpeg' });
    expect((resume as { screen?: { w: number; h: number } }).screen).toMatchObject({ w: 1080, h: 2400 });

    // 二进制帧原样转发给控制端
    const frame = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    host.binarySend(frame);
    await waitFor(() => ctl.sent.find((x) => Buffer.isBuffer(x)));
    expect((ctl.sent.find((x) => Buffer.isBuffer(x)) as Buffer).equals(frame)).toBe(true);

    // 控制端输入 → 被控端收到触控 op
    ctl.jsonSend({ type: 'input', action: 'click', x: 100, y: 200 });
    const op = await waitFor(() => host.lastOf('input.op'));
    expect(op).toMatchObject({ type: 'input.op', op: { op: 'tap', x: 100, y: 200 } });
  });

  it('手机被控端云端剪贴板互通：走 host WS 请求/回包，不再直接报云端不支持', async () => {
    const h = makeCtx();
    activeHarness = h;
    remoteControlModule.activate(h.ctx as never);

    const host = connectHost(h, { userId: 'u1', deviceId: 'phoneA' });
    await waitFor(() => host.lastOf('host.hello'));
    host.jsonSend({ type: 'host.kind', kind: 'android', screen: { w: 1080, h: 2400 } });
    const pairRes = await callHttp(h, 'POST', '/pair', reqOf('u1', {
      targetDeviceId: 'phoneA', deviceId: 'ctl-1', deviceName: '手机 B',
    }));
    const token = String((pairRes.data as { token?: string })?.token || '');
    const ctl = connectController(h, `token=${encodeURIComponent(token)}`);
    await waitFor(() => ctl.lastOf('session.resume'));

    ctl.jsonSend({ type: 'clipboard.set', text: '手机剪贴板' });
    const setReq = await waitFor(() => host.lastOf('clipboard.set.req'));
    host.jsonSend({ type: 'clipboard.set.res', reqId: setReq.reqId, ok: true });
    const done = await waitFor(() => ctl.lastOf('clipboard.done'));
    expect(done).toMatchObject({ ok: true });

    ctl.jsonSend({ type: 'clipboard.get' });
    const getReq = await waitFor(() => host.lastOf('clipboard.get.req'));
    host.jsonSend({ type: 'clipboard.get.res', reqId: getReq.reqId, ok: true, text: '来自被控手机' });
    const text = await waitFor(() => ctl.lastOf('clipboard.text'));
    expect(text).toMatchObject({ type: 'clipboard.text', text: '来自被控手机' });
  });

  it('账号隔离：不能指定别人账号的设备；设备列表按账号过滤', async () => {
    const h = makeCtx();
    activeHarness = h;
    remoteControlModule.activate(h.ctx as never);

    const host = connectHost(h, { userId: 'u1', deviceId: 'phoneA' });
    await waitFor(() => host.lastOf('host.hello'));
    host.jsonSend({ type: 'host.kind', kind: 'android', screen: { w: 1080, h: 2400 } });

    const devsU2 = await callHttp(h, 'GET', '/devices', { user: { userId: 'u2' }, url: '/devices', headers: {} });
    expect(devsU2.data).toEqual([]);

    const res = await callHttp(h, 'POST', '/pair', reqOf('u2', {
      targetDeviceId: 'phoneA', deviceId: 'ctl-2', deviceName: '别人的手机',
    }));
    expect(res.error).toContain('不属于当前账号');
  });

  it('跨账号协助：协助码命中 → pending → 被控端确认后才 granted', async () => {
    const h = makeCtx();
    activeHarness = h;
    remoteControlModule.activate(h.ctx as never);

    const host = connectHost(h, { userId: 'u1', deviceId: 'phoneA', deviceName: '小明的手机' });
    await waitFor(() => host.lastOf('host.hello'));
    host.jsonSend({ type: 'host.kind', kind: 'android', screen: { w: 1080, h: 2400 } });

    // 被控端本人在「被连 · 本机」页读取自己的协助码
    const st = await callHttp(h, 'GET', '/status', {
      user: { userId: 'u1' }, url: '/status?deviceId=phoneA', originalUrl: '/status?deviceId=phoneA', headers: {},
    });
    const code = (st.data as { code?: { current?: string } })?.code?.current || '';
    expect(code).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);

    // 其他账号控制端用协助码发起协助
    const pairRes = await callHttp(h, 'POST', '/pair', reqOf('u2', {
      code, deviceId: 'ctl-2', deviceName: '小红的手机',
    }));
    const data = pairRes.data as { status: string; confirmId?: string };
    expect(data.status).toBe('pending');
    expect(data.confirmId).toBeTruthy();

    // 被控端弹出确认请求（缺省拒绝：不点允许不会授予）
    const pending = await waitFor(() => host.lastOf('session.pending'));
    expect(pending).toMatchObject({ type: 'session.pending', device: '小红的手机' });

    // 控制端以 confirmId 接入（等待确认态）
    const ctl = connectController(h, `confirmId=${encodeURIComponent(data.confirmId as string)}`);
    await waitFor(() => ctl.lastOf('pair.pending'));

    // 被控端本人点「允许并允许操作」→ 控制端收到 session.granted
    host.jsonSend({ type: 'decision', confirmId: data.confirmId, action: 'allow', readOnly: false, trust: false });
    const granted = await waitFor(() => ctl.lastOf('session.granted'));
    expect(granted).toMatchObject({ type: 'session.granted', mode: 'jpeg' });
    expect(granted.input).toMatchObject({ allowed: true });

    // 协助码在别账号的 /status 里不可见
    const stOther = await callHttp(h, 'GET', '/status', {
      user: { userId: 'u2' }, url: '/status?deviceId=phoneA', originalUrl: '/status?deviceId=phoneA', headers: {},
    });
    expect((stOther.data as { code?: unknown })?.code ?? null).toBeNull();
  });
});
