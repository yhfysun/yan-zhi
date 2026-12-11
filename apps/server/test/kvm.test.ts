// 键鼠边缘穿越（KVM）· 服务层单测（2026-12-11，P2）。
//
// 为什么值得测：
//   · 「只在相邻设备接触处穿越」—— 判错就是把指针甩到不相干的设备上；
//   · exactly-once（seq 水位）—— 重复事件不丢弃就会重复点击；
//   · fence 约束 —— 点击必须挂在其之前的移动上，接收端才能按序应用；
//   · 定向转发 —— 输入广播给所有设备等于在用户所有屏幕上乱点。

import { describe, it, expect, vi } from 'vitest';

vi.hoisted(() => {
  const os = require('node:os') as typeof import('node:os');
  const path = require('node:path') as typeof import('node:path');
  const fs = require('node:fs') as typeof import('node:fs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-kvm-'));
  process.env.DATA_DIR = dir;
});

const kvm = await import('../src/services/kvm.js');
const channel = await import('../src/services/device-channel.js');

let seq = 0;
function freshUser(): string {
  return 'guest-kvm-' + (++seq);
}

function fakeWs() {
  const handlers: Record<string, Array<(arg?: unknown) => void>> = {};
  const sent: string[] = [];
  const ws: any = {
    readyState: 1,
    bufferedAmount: 0,
    sent,
    on(ev: string, fn: (arg?: unknown) => void) { (handlers[ev] ||= []).push(fn); return ws; },
    once(ev: string, fn: (arg?: unknown) => void) { (handlers[ev] ||= []).push(fn); return ws; },
    send(text: string) { sent.push(text); },
    terminate() { ws.readyState = 3; },
    emit(ev: string, arg?: unknown) { (handlers[ev] || []).forEach((f) => f(arg)); },
    msgs() { return sent.map((s) => JSON.parse(s)).filter((f: any) => f.t === 'msg'); },
  };
  return ws;
}

function connect(userId: string, deviceId: string) {
  const ws = fakeWs();
  channel.attachDeviceSocket(ws as never, { userId, deviceId });
  ws.emit('message', JSON.stringify({ t: 'hello', deviceId, deviceName: deviceId, platform: 'windows' }));
  ws.sent.length = 0;
  return ws;
}

/** 两台左右相接：A(0,0,1920,1080) 与 B(1920,0,1920,1080) */
function twoSideBySide(userId: string) {
  return kvm.setKvmLayout(userId, [
    { deviceId: 'dev_a', deviceName: 'A', x: 0, y: 0, width: 1920, height: 1080 },
    { deviceId: 'dev_b', deviceName: 'B', x: 1920, y: 0, width: 1920, height: 1080 },
  ]);
}

describe('布局 · 存取与校验', () => {
  it('set 后 get 持久化；非法矩形丢弃；重复 deviceId 去重', () => {
    const USER = freshUser();
    const layout = kvm.setKvmLayout(USER, [
      { deviceId: 'dev_a', x: 0, y: 0, width: 1920, height: 1080 },
      { deviceId: 'dev_b', x: 1920, y: 0, width: 1920, height: 1080 },
      { deviceId: 'dev_a', x: 100, y: 100, width: 800, height: 600 },
      { deviceId: '../evil', x: 0, y: 0, width: 100, height: 100 },
      { deviceId: 'dev_c', x: 0, y: 0, width: 0, height: 100 },
      { deviceId: 'dev_d', x: 'x', y: 0, width: 100, height: 100 },
    ]);
    expect(layout.devices.map((d: any) => d.deviceId)).toEqual(['dev_a', 'dev_b']);
    expect(kvm.getKvmLayout(USER).devices.length).toBe(2);
  });

  it('布局上限 8 台', () => {
    const USER = freshUser();
    const many = Array.from({ length: 12 }, (_, i) => ({ deviceId: 'dev_' + i, x: i * 100, y: 0, width: 100, height: 100 }));
    expect(kvm.setKvmLayout(USER, many).devices.length).toBe(8);
  });
});

describe('findEdgeTarget · 只在相邻接触处穿越', () => {
  it('右邻相接 → right；左邻相接 → left；指针仍在设备内 → null', () => {
    const USER = freshUser();
    const layout = twoSideBySide(USER);
    const right = kvm.findEdgeTarget(layout, 'dev_a', 1920, 500);
    expect(right && right.target.deviceId).toBe('dev_b');
    expect(right && right.edge).toBe('right');
    const left = kvm.findEdgeTarget(layout, 'dev_b', 1920, 500);
    expect(left && left.target.deviceId).toBe('dev_a');
    expect(left && left.edge).toBe('left');
    expect(kvm.findEdgeTarget(layout, 'dev_a', 900, 500)).toBeNull();
  });

  it('有间隙 / 指针不在对方范围内 / 来源不在布局 → null', () => {
    const USER = freshUser();
    const gap = kvm.setKvmLayout(USER, [
      { deviceId: 'dev_a', x: 0, y: 0, width: 1920, height: 1080 },
      { deviceId: 'dev_b', x: 3000, y: 0, width: 1920, height: 1080 },
    ]);
    expect(kvm.findEdgeTarget(gap, 'dev_a', 1920, 500)).toBeNull();
    const offset = kvm.setKvmLayout(USER, [
      { deviceId: 'dev_a', x: 0, y: 0, width: 1920, height: 1080 },
      { deviceId: 'dev_b', x: 1920, y: 2000, width: 1920, height: 1080 },
    ]);
    expect(kvm.findEdgeTarget(offset, 'dev_a', 1920, 500)).toBeNull();
    expect(kvm.findEdgeTarget(twoSideBySide(USER), 'dev_unknown', 5000, 500)).toBeNull();
  });
});

describe('normalizeKvmEvent · 协议校验', () => {
  it('move 必须带 seq 与有限坐标；超界拒绝', () => {
    expect(kvm.normalizeKvmEvent({ t: 'move', x: 10, y: 20, seq: 1 })).toEqual({ t: 'move', x: 10, y: 20, seq: 1 });
    expect(kvm.normalizeKvmEvent({ t: 'move', x: 10, y: 20 })).toBeNull();
    expect(kvm.normalizeKvmEvent({ t: 'move', x: 'a', y: 20, seq: 1 })).toBeNull();
    expect(kvm.normalizeKvmEvent({ t: 'move', x: 10, y: 20, seq: 0 })).toBeNull();
    expect(kvm.normalizeKvmEvent({ t: 'move', x: 999999, y: 20, seq: 1 })).toBeNull();
  });

  it('click / key：button / code 合法，且 fence 不能引用未来的移动', () => {
    expect(kvm.normalizeKvmEvent({ t: 'click', button: 'left', down: true, seq: 5, fence: 4, x: 10, y: 20 })).toBeTruthy();
    expect(kvm.normalizeKvmEvent({ t: 'click', button: 'x', down: true, seq: 5, fence: 4, x: 1, y: 2 })).toBeNull();
    expect(kvm.normalizeKvmEvent({ t: 'click', button: 'left', down: true, seq: 5, fence: 9, x: 1, y: 2 })).toBeNull();
    expect(kvm.normalizeKvmEvent({ t: 'click', button: 'left', down: true, seq: 5, fence: 4 })).toBeNull();
    expect(kvm.normalizeKvmEvent({ t: 'key', code: 'KeyA', down: true, seq: 6, fence: 5 })).toBeTruthy();
    expect(kvm.normalizeKvmEvent({ t: 'key', code: '', down: true, seq: 6, fence: 5 })).toBeNull();
    expect(kvm.normalizeKvmEvent({ t: 'wheel', seq: 1 })).toBeNull();
  });
});

describe('routeKvmInput · 定向转发与 exactly-once', () => {
  it('越界 move 只发给目标设备；未越界不转发；重复 seq 丢弃', () => {
    const USER = freshUser();
    twoSideBySide(USER);
    const a = connect(USER, 'dev_a');
    const b = connect(USER, 'dev_b');
    const c = connect(USER, 'dev_c');

    const inside = kvm.routeKvmInput(USER, { deviceId: 'dev_a' }, { t: 'move', x: 100, y: 100, seq: 1 });
    expect(inside.delivered).toBe(0);

    const cross = kvm.routeKvmInput(USER, { deviceId: 'dev_a', deviceName: 'A' }, { t: 'move', x: 1920, y: 500, seq: 2 });
    expect(cross.target).toBe('dev_b');
    expect(cross.delivered).toBe(1);
    expect(b.msgs().length).toBe(1);
    expect(b.msgs()[0].ch).toBe('kvm');
    expect(b.msgs()[0].payload.edge).toBe('right');
    // 目标设备本地坐标：源 A 的 (1920,500) → B 的 (0,500)
    expect(b.msgs()[0].payload.lx).toBe(0);
    expect(b.msgs()[0].payload.ly).toBe(500);
    expect(a.msgs().length).toBe(0);
    expect(c.msgs().length).toBe(0);
    expect(kvm.kvmStatus(USER).active).toEqual([{ from: 'dev_a', target: 'dev_b' }]);

    const dup = kvm.routeKvmInput(USER, { deviceId: 'dev_a' }, { t: 'move', x: 1920, y: 500, seq: 2 });
    expect(dup.delivered).toBe(0);
    expect(b.msgs().length).toBe(1);
    a.emit('close'); b.emit('close'); c.emit('close');
  });

  it('click：无 activeTarget 拒绝；有则发给目标；release 后再拒', () => {
    const USER = freshUser();
    twoSideBySide(USER);
    const b = connect(USER, 'dev_b');

    const noTarget = kvm.routeKvmInput(USER, { deviceId: 'dev_a' }, { t: 'click', button: 'left', down: true, seq: 1, fence: 0, x: 1920, y: 500 });
    expect(noTarget.delivered).toBe(0);

    kvm.routeKvmInput(USER, { deviceId: 'dev_a' }, { t: 'move', x: 1920, y: 500, seq: 2 });
    const click = kvm.routeKvmInput(USER, { deviceId: 'dev_a' }, { t: 'click', button: 'left', down: true, seq: 3, fence: 2, x: 1930, y: 520 });
    expect(click.delivered).toBe(1);
    expect(b.msgs().length).toBe(2);
    expect(b.msgs()[1].payload.t).toBe('click');
    // 点击坐标同样换算到目标本地坐标系
    expect(b.msgs()[1].payload.lx).toBe(10);
    expect(b.msgs()[1].payload.ly).toBe(520);

    kvm.releaseKvm(USER, 'dev_a');
    const after = kvm.routeKvmInput(USER, { deviceId: 'dev_a' }, { t: 'click', button: 'left', down: false, seq: 4, fence: 3, x: 1930, y: 520 });
    expect(after.delivered).toBe(0);
    b.emit('close');
  });

  it('非法事件直接拒绝', () => {
    const USER = freshUser();
    twoSideBySide(USER);
    const r = kvm.routeKvmInput(USER, { deviceId: 'dev_a' }, { t: 'move', x: 1, y: 1 });
    expect(r.delivered).toBe(0);
  });
});
