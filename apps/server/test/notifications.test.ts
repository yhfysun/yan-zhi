// 手机通知进 AI · 服务层单测（2026-12-11，P1）。
//
// 为什么值得测：
//   · 默认白名单 —— 通知正文是隐私面最大的数据，默认必须窄；配置被绕过就是隐私事故；
//   · 提码必须带上下文关键词 —— 否则订单号 / 金额会被当成验证码写进剪贴板；
//   · 去重 —— Android 会重复派发广播，不去重桌面端会被同一通知刷屏；
//   · 广播到 notif 通道 —— 桌面端实时链路的地基。
//
// 手法：临时 DATA_DIR + 真实 sqlite（同 clipboard-sync.test.ts）；每个 describe 独立 userId。

import { describe, it, expect, vi } from 'vitest';

vi.hoisted(() => {
  const os = require('node:os') as typeof import('node:os');
  const path = require('node:path') as typeof import('node:path');
  const fs = require('node:fs') as typeof import('node:fs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-notif-'));
  process.env.DATA_DIR = dir;
});

const {
  ingestNotifications,
  listNotifications,
  clearNotifications,
  getNotificationFilter,
  setNotificationFilter,
  shouldAcceptPackage,
  looksLikeVerificationNotification,
  DEFAULT_IM_PACKAGES,
} = await import('../src/services/notifications.js');
const { attachDeviceSocket } = await import('../src/services/device-channel.js');

let seq = 0;
function freshUser(): string {
  return `guest-notif-${++seq}`;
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
    frames() { return sent.map((s) => JSON.parse(s)); },
  };
  return ws;
}

describe('包名过滤 · 默认白名单', () => {
  it('默认只收 IM / 验证码类包名，其余被 filtered 挡掉', () => {
    const USER = freshUser();
    const filter = getNotificationFilter(USER);
    expect(filter.mode).toBe('whitelist');
    expect(filter.packages).toEqual([...DEFAULT_IM_PACKAGES]);

    const r = ingestNotifications(USER, 'dev_1', '手机', [
      { packageName: 'com.tencent.mm', title: '微信', body: '在吗' },
      { packageName: 'com.example.game', title: '游戏', body: '体力已满' },
    ]);
    expect(r.accepted.length).toBe(1);
    expect(r.accepted[0].packageName).toBe('com.tencent.mm');
    expect(r.filtered).toBe(1);
  });

  it('黑名单模式：名单内拒收、其余放行；all 模式全收', () => {
    const USER = freshUser();
    setNotificationFilter(USER, { mode: 'blacklist', packages: ['com.tencent.mm'] });
    const r1 = ingestNotifications(USER, 'dev_1', '手机', [
      { packageName: 'com.tencent.mm', title: '微信', body: 'x' },
      { packageName: 'com.example.game', title: '游戏', body: 'y' },
    ]);
    expect(r1.accepted.map((x: any) => x.packageName)).toEqual(['com.example.game']);

    setNotificationFilter(USER, { mode: 'all' });
    const r2 = ingestNotifications(USER, 'dev_1', '手机', [
      { packageName: 'com.example.other', title: '其他', body: 'z' },
    ]);
    expect(r2.accepted.length).toBe(1);
  });

  it('过滤配置持久化：set 后 get 拿到新值（重启不丢）', () => {
    const USER = freshUser();
    setNotificationFilter(USER, { mode: 'whitelist', packages: ['com.foo.bar'] });
    const f = getNotificationFilter(USER);
    expect(f.mode).toBe('whitelist');
    expect(f.packages).toEqual(['com.foo.bar']);
    expect(shouldAcceptPackage(f, 'com.foo.bar')).toBe(true);
    expect(shouldAcceptPackage(f, 'com.tencent.mm')).toBe(false);
  });
});

describe('验证码识别 · 必须带上下文关键词', () => {
  it('含关键词的通知提码；订单号 / 金额等纯数字不提码', () => {
    const USER = freshUser();
    const r = ingestNotifications(USER, 'dev_1', '手机', [
      { packageName: 'com.tencent.mm', title: '微信', body: '【言智】您的验证码是 482913，5 分钟内有效' },
      { packageName: 'com.tencent.mm', title: '微信', body: '订单 20261211 已发货，金额 123456 元' },
    ]);
    expect(r.accepted.length).toBe(2);
    expect(r.accepted[0].code).toBe('482913');
    expect(r.accepted[1].code).toBe('');
    expect(looksLikeVerificationNotification('标题', '您的 code: 8899')).toBe(true);
    expect(looksLikeVerificationNotification('标题', '订单已发货')).toBe(false);
  });
});

describe('ingest · 校验与去重', () => {
  it('缺包名 / 空标题正文 → skipped；重复上报（5 秒内同内容）只留一条', () => {
    const USER = freshUser();
    const base = Date.now();
    const r1 = ingestNotifications(USER, 'dev_1', '手机', [
      { packageName: '', title: 'x', body: 'y' },
      { packageName: 'com.tencent.mm', title: '', body: '' },
      { packageName: 'com.tencent.mm', title: '微信', body: '同一条', postedAt: base },
    ]);
    expect(r1.accepted.length).toBe(1);
    expect(r1.skipped).toBe(2);

    const r2 = ingestNotifications(USER, 'dev_1', '手机', [
      { packageName: 'com.tencent.mm', title: '微信', body: '同一条', postedAt: base + 1000 },
    ]);
    expect(r2.accepted.length).toBe(0);
    expect(r2.skipped).toBe(1);
    expect(listNotifications(USER, 50, 0).length).toBe(1);
  });

  it('批量上限 50 条：超出部分被截断', () => {
    const USER = freshUser();
    const items = Array.from({ length: 60 }, (_, i) => ({
      packageName: 'com.tencent.mm',
      title: `标题${i}`,
      body: `正文${i}`,
    }));
    const r = ingestNotifications(USER, 'dev_1', '手机', items);
    expect(r.accepted.length).toBe(50);
  });
});

describe('listNotifications / clearNotifications', () => {
  it('since 之后的记录升序返回；limit 裁剪；清空归零', () => {
    const USER = freshUser();
    const base = Date.now() - 10_000;
    ingestNotifications(USER, 'dev_1', '手机', [
      { packageName: 'com.tencent.mm', title: 't1', body: 'b1', postedAt: base + 1 },
      { packageName: 'com.tencent.mm', title: 't2', body: 'b2', postedAt: base + 2 },
      { packageName: 'com.tencent.mm', title: 't3', body: 'b3', postedAt: base + 3 },
    ]);
    expect(listNotifications(USER, 50, base).map((x: any) => x.title)).toEqual(['t1', 't2', 't3']);
    expect(listNotifications(USER, 50, base + 1).map((x: any) => x.title)).toEqual(['t2', 't3']);
    expect(listNotifications(USER, 2, base).map((x: any) => x.title)).toEqual(['t1', 't2']);

    expect(clearNotifications(USER)).toBe(3);
    expect(listNotifications(USER, 50, 0).length).toBe(0);
  });
});

describe('广播 · 入库后推给在线设备（notif 通道）', () => {
  it('桌面端连接收到通知镜像；来源设备自己不收', () => {
    const USER = freshUser();
    const desktop = fakeWs();
    const phone = fakeWs();
    const c1 = attachDeviceSocket(desktop as never, { userId: USER, deviceId: 'dev_desktop' });
    const c2 = attachDeviceSocket(phone as never, { userId: USER, deviceId: 'dev_phone' });
    desktop.emit('message', JSON.stringify({ t: 'hello', deviceId: 'dev_desktop', deviceName: 'PC' }));
    phone.emit('message', JSON.stringify({ t: 'hello', deviceId: 'dev_phone', deviceName: '手机' }));
    desktop.sent.length = 0;
    phone.sent.length = 0;

    ingestNotifications(USER, 'dev_phone', '手机', [
      { packageName: 'com.tencent.mm', title: '微信', body: '您的验证码 246810' },
    ]);

    const got = desktop.frames().find((f: any) => f.t === 'msg');
    expect(got).toBeTruthy();
    expect(got.ch).toBe('notif');
    expect(got.payload.code).toBe('246810');
    expect(phone.frames().filter((f: any) => f.t === 'msg').length).toBe(0);

    desktop.emit('close');
    phone.emit('close');
    expect(c1).toBeTruthy();
    expect(c2).toBeTruthy();
  });
});
