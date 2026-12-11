// 统一设备通道 · 服务层单测（2026-12-11）。
//
// 为什么值得测：
//   · 回环防护 —— 上行 pub 必须**不**回到发起方，否则两端互刷同一条消息无限放大；
//   · 订阅过滤与用户隔离 —— 多路复用的正确性全在这两条，错了就是串设备/串用户；
//   · bulk 背压 —— 文件分片排队时**不能**挡住 KVM/剪贴板这类实时消息（方案要求分队列）；
//   · 鉴权拒绝路径 —— upgrade 不走 Express 中间件链，令牌错了必须当场拒绝。
//
// 手法：临时 DATA_DIR + 真实 sqlite（与 clipboard-sync.test.ts 同），socket 用 fake
// （通道逻辑不依赖真实网络，fake 能精确控制 bufferedAmount / drain）。

import { describe, it, expect, vi } from 'vitest';

vi.hoisted(() => {
  const os = require('node:os') as typeof import('node:os');
  const path = require('node:path') as typeof import('node:path');
  const fs = require('node:fs') as typeof import('node:fs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-device-ws-'));
  process.env.DATA_DIR = dir;
});

const {
  attachDeviceSocket,
  publishToChannel,
  onDeviceMessage,
  deviceChannelStats,
  handleDeviceWsUpgrade,
  DEVICE_CHANNELS,
  BULK_HIGH_WATER,
} = await import('../src/services/device-channel.js');
const { listDevices } = await import('../src/services/devices.js');

interface FakeWs {
  readyState: number;
  bufferedAmount: number;
  sent: string[];
  on(ev: string, fn: (arg?: unknown) => void): FakeWs;
  once(ev: string, fn: (arg?: unknown) => void): FakeWs;
  send(text: string): void;
  terminate(): void;
  emit(ev: string, arg?: unknown): void;
  frames(): any[];
}

function fakeWs(): FakeWs {
  const handlers: Record<string, Array<(arg?: unknown) => void>> = {};
  const ws: FakeWs = {
    readyState: 1,
    bufferedAmount: 0,
    sent: [],
    on(ev, fn) { (handlers[ev] ||= []).push(fn); return ws; },
    once(ev, fn) { (handlers[ev] ||= []).push(fn); return ws; },
    send(text) { ws.sent.push(text); },
    terminate() { ws.readyState = 3; (handlers.close || []).forEach((f) => f()); },
    emit(ev, arg) { (handlers[ev] || []).forEach((f) => f(arg)); },
    frames() { return ws.sent.map((s) => JSON.parse(s)); },
  };
  return ws;
}

function connect(userId: string, deviceId: string, extra: Record<string, unknown> = {}) {
  const ws = fakeWs();
  const conn = attachDeviceSocket(ws as never, { userId, deviceId });
  ws.emit('message', JSON.stringify({ t: 'hello', deviceId, deviceName: `${deviceId}-名`, platform: 'windows', ...extra }));
  return { ws, conn };
}

describe('attachDeviceSocket · 握手与心跳', () => {
  it('hello → welcome（含通道清单与 peers），并登记设备身份', () => {
    const { ws } = connect('guest', 'dev_a');
    const welcome = ws.frames().find((f) => f.t === 'welcome');
    expect(welcome).toBeTruthy();
    expect(welcome.deviceId).toBe('dev_a');
    expect(welcome.channels).toEqual([...DEVICE_CHANNELS]);
    const devices = listDevices('guest');
    expect(devices.some((d: any) => d.id === 'dev_a')).toBe(true);
  });

  it('ping → pong（带原 ts）；非法 JSON / 未知类型 / 未知通道 → error 帧', () => {
    const { ws } = connect('guest', 'dev_b');
    ws.sent.length = 0;
    ws.emit('message', JSON.stringify({ t: 'ping', ts: 42 }));
    expect(ws.frames()[0]).toEqual({ t: 'pong', ts: 42 });

    ws.sent.length = 0;
    ws.emit('message', 'not-json');
    ws.emit('message', JSON.stringify({ t: 'nope' }));
    ws.emit('message', JSON.stringify({ t: 'pub', ch: 'unknown', payload: 1 }));
    const errors = ws.frames().filter((f) => f.t === 'error');
    expect(errors.length).toBe(3);
  });

  it('close 后连接出表，stats 归零', () => {
    const before = deviceChannelStats().connections;
    const { ws } = connect('guest', 'dev_c');
    expect(deviceChannelStats().connections).toBe(before + 1);
    ws.emit('close');
    expect(deviceChannelStats().connections).toBe(before);
  });
});

describe('pub / publishToChannel · 多路复用与回环防护', () => {
  it('上行 pub 转给同用户其他设备，发起方不收（防回环），业务订阅者收到', () => {
    const seen: any[] = [];
    const off = onDeviceMessage((m) => seen.push(m));
    try {
      const a = connect('guest', 'dev_pub_a');
      const b = connect('guest', 'dev_pub_b');
      a.ws.sent.length = 0;
      b.ws.sent.length = 0;

      a.ws.emit('message', JSON.stringify({ t: 'pub', ch: 'clip', payload: { text: 'hi' } }));

      expect(a.ws.frames().filter((f) => f.t === 'msg').length).toBe(0);
      const got = b.ws.frames().find((f) => f.t === 'msg');
      expect(got.ch).toBe('clip');
      expect(got.from).toBe('dev_pub_a');
      expect(got.payload).toEqual({ text: 'hi' });
      expect(typeof got.seq).toBe('number');
      expect(seen.length).toBe(1);
      expect(seen[0].ch).toBe('clip');
      a.ws.emit('close');
      b.ws.emit('close');
    } finally {
      off();
    }
  });

  it('订阅过滤：只订 clip 的连接不收 kvm / transfer', () => {
    const only = connect('guest', 'dev_sub_clip', { subscribe: ['clip'] });
    const all = connect('guest', 'dev_sub_all');
    only.ws.sent.length = 0;
    all.ws.sent.length = 0;

    publishToChannel('guest', 'kvm', { dx: 1 });
    publishToChannel('guest', 'clip', { text: 'x' });

    expect(only.ws.frames().filter((f) => f.t === 'msg').map((f) => f.ch)).toEqual(['clip']);
    expect(all.ws.frames().filter((f) => f.t === 'msg').map((f) => f.ch)).toEqual(['kvm', 'clip']);
    only.ws.emit('close');
    all.ws.emit('close');
  });

  it('用户隔离：A 用户的消息不会落到 B 用户；未知通道不广播', () => {
    const a = connect('user-a', 'dev_iso_a');
    const b = connect('user-b', 'dev_iso_b');
    a.ws.sent.length = 0;
    b.ws.sent.length = 0;

    const sentA = publishToChannel('user-a', 'notif', { title: 'x' });
    expect(sentA).toBe(1);
    expect(b.ws.frames().filter((f) => f.t === 'msg').length).toBe(0);
    expect(publishToChannel('user-a', 'bogus', {})).toBe(0);
    a.ws.emit('close');
    b.ws.emit('close');
  });

  it('exceptDeviceId：服务端下发时排除来源设备（同设备多连接不自己吃自己的消息）', () => {
    const self1 = connect('guest', 'dev_same');
    const self2 = connect('guest', 'dev_same');
    const other = connect('guest', 'dev_other');
    self1.ws.sent.length = 0;
    self2.ws.sent.length = 0;
    other.ws.sent.length = 0;

    publishToChannel('guest', 'clip', { text: 'y' }, { exceptDeviceId: 'dev_same' });

    expect(self1.ws.frames().filter((f) => f.t === 'msg').length).toBe(0);
    expect(self2.ws.frames().filter((f) => f.t === 'msg').length).toBe(0);
    expect(other.ws.frames().filter((f) => f.t === 'msg').length).toBe(1);
    self1.ws.emit('close');
    self2.ws.emit('close');
    other.ws.emit('close');
  });
});

describe('分队列 · bulk 背压不挡实时消息', () => {
  it('transfer 排队期间 clip / kvm 立即送达；drain 后 bulk 补发', async () => {
    const { ws } = connect('guest', 'dev_bulk');
    ws.sent.length = 0;

    // 模拟 socket 缓冲已满：bulk 进队列，不写 socket
    ws.bufferedAmount = BULK_HIGH_WATER + 1;
    publishToChannel('guest', 'transfer', { chunk: 1 });
    expect(ws.frames().filter((f) => f.t === 'msg').length).toBe(0);

    // 实时通道不受影响
    publishToChannel('guest', 'kvm', { dx: 3 });
    publishToChannel('guest', 'clip', { text: 'z' });
    expect(ws.frames().filter((f) => f.t === 'msg').map((f) => f.ch)).toEqual(['kvm', 'clip']);

    // 缓冲回落 → 200ms 兜底定时器续发（fake socket 不会触发 drain）
    ws.bufferedAmount = 0;
    await new Promise((r) => setTimeout(r, 260));
    expect(ws.frames().filter((f) => f.t === 'msg').map((f) => f.ch)).toEqual(['kvm', 'clip', 'transfer']);
    ws.emit('close');
  });
});

describe('handleDeviceWsUpgrade · 鉴权拒绝路径', () => {
  it('令牌无效 / 无令牌且非回环 → false（不静默放行）', () => {
    const socket: any = { destroy: () => {} };
    const req = (url: string, ip: string) => ({ url, socket: { remoteAddress: ip } }) as never;
    expect(handleDeviceWsUpgrade(req('/api/device/ws?pairToken=wrong-token-value', '192.168.1.9'), socket, Buffer.alloc(0) as never)).toBe(false);
    expect(handleDeviceWsUpgrade(req('/api/device/ws', '192.168.1.9'), socket, Buffer.alloc(0) as never)).toBe(false);
  });
});
