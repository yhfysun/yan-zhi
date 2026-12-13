// 移动端通知镜像（apps/mobile/src/notifications.ts）单测 —— 方案 Test Plan · 移动端条目。
//
// 为什么值得测：
//   · **未授权状态必须显性化** —— 通知使用权是系统设置里手动授权的，start 静默失败
//     用户就永远不知道为什么没反应；
//   · 上报失败必须保留队列重试 —— 服务端内容级去重，重试安全，丢了就永久丢通知；
//   · 未配置 endpoint / token 时不能空跑请求。
//
// ★ 手法：mock @capacitor/core（registerPlugin 打桩原生插件）+ fetch + localStorage。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const permMock = vi.fn(async () => ({ granted: false, state: 'denied', reason: '需要在系统设置中手动开启通知使用权' }));
const startMock = vi.fn(async () => ({ listening: true }));
const stopMock = vi.fn(async () => ({ listening: false }));
const drainMock = vi.fn(async () => ({ items: [] as any[] }));
const listMock = vi.fn(async () => ({ items: [] as any[] }));
const openSettingsMock = vi.fn(async () => ({ opened: true }));
const listeners: Array<(item: any) => void> = [];

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
  registerPlugin: () => ({
    checkPermission: () => permMock(),
    openSettings: () => openSettingsMock(),
    start: () => startMock(),
    stop: () => stopMock(),
    list: () => listMock(),
    drain: () => drainMock(),
    clear: async () => ({ ok: true }),
    isListening: async () => ({ listening: true }),
    addListener: async (_e: string, cb: (item: any) => void) => {
      listeners.push(cb);
      return { remove: async () => {} };
    },
  }),
}));

const fetchMock = vi.fn();
(globalThis as any).fetch = fetchMock;

const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => { store.clear(); },
};

async function load() {
  vi.resetModules();
  return await import('./notifications');
}

beforeEach(() => {
  store.clear();
  listeners.length = 0;
  permMock.mockReset().mockResolvedValue({ granted: false, state: 'denied', reason: '需要在系统设置中手动开启通知使用权' });
  startMock.mockReset().mockResolvedValue({ listening: true });
  drainMock.mockReset().mockResolvedValue({ items: [] });
  fetchMock.mockReset().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true }) });
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('权限状态 · 显性化（不静默失败）', () => {
  it('未授权 → checkPermission 返回 denied + 明确 reason；start 拒绝且不启动原生监听', async () => {
    const mod = await load();
    const p = await mod.checkNotifPermission();
    expect(p.granted).toBe(false);
    expect(p.state).toBe('denied');
    expect(p.reason).toContain('通知使用权');

    const r = await mod.startNotifSync();
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('通知使用权');
    expect(startMock).not.toHaveBeenCalled();
  });

  it('原生插件抛错 → 显性返回 unavailable + 原因（不假装已授权）', async () => {
    const mod = await load();
    permMock.mockRejectedValueOnce(new Error('插件未注册'));
    const p = await mod.checkNotifPermission();
    expect(p.state).toBe('unavailable');
    expect(p.granted).toBe(false);
    expect(p.reason).toContain('插件未注册');
  });

  it('openSettings 失败 → 返回 false（UI 据此提示手动前往）', async () => {
    const mod = await load();
    openSettingsMock.mockRejectedValueOnce(new Error('no activity'));
    expect(await mod.openNotifSettings()).toBe(false);
  });
});

describe('采集与上报', () => {
  it('已授权 + 已配置 → 启动监听，drain 兜底入队并批量上报（带 x-pair-token）', async () => {
    const mod = await load();
    permMock.mockResolvedValue({ granted: true, state: 'granted', reason: '已获得通知使用权' });
    drainMock.mockResolvedValue({
      items: [{ key: 'k1', packageName: 'com.tencent.mm', appName: '微信', title: '微信', body: '在吗', postedAt: 1, replyable: true }],
    });
    mod.setNotifSyncConfig({ enabled: true, endpoint: 'http://10.0.0.2:3001', pairToken: 'tok' });

    const r = await mod.startNotifSync();
    expect(r.ok).toBe(true);
    expect(startMock).toHaveBeenCalled();
    expect(listeners.length).toBe(1);

    await vi.advanceTimersByTimeAsync(mod.NOTIF_SYNC_POLL_MS + 10);

    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes('/api/notifications/ingest'));
    expect(call).toBeTruthy();
    const init = call![1] as any;
    expect(init.headers['x-pair-token']).toBe('tok');
    const body = JSON.parse(init.body);
    expect(body.items.length).toBe(1);
    expect(body.items[0].packageName).toBe('com.tencent.mm');
    expect(body.deviceId).toBeTruthy();
  });

  it('事件推送的通知进入队列并在下一批上报', async () => {
    const mod = await load();
    permMock.mockResolvedValue({ granted: true, state: 'granted', reason: 'ok' });
    mod.setNotifSyncConfig({ enabled: true, endpoint: 'http://10.0.0.2:3001', pairToken: 'tok' });
    await mod.startNotifSync();

    listeners[0]({ key: 'k2', packageName: 'com.ss.android.lark', appName: '飞书', title: '飞书', body: '会议提醒', postedAt: 2, replyable: false });
    await vi.advanceTimersByTimeAsync(mod.NOTIF_SYNC_POLL_MS + 10);

    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes('/api/notifications/ingest'));
    expect(call).toBeTruthy();
    expect(JSON.parse((call![1] as any).body).items[0].packageName).toBe('com.ss.android.lark');
  });

  it('★ 上报失败保留队列，下一轮重试（不丢通知）', async () => {
    const mod = await load();
    permMock.mockResolvedValue({ granted: true, state: 'granted', reason: 'ok' });
    drainMock.mockResolvedValue({
      items: [{ key: 'k3', packageName: 'com.tencent.mm', appName: '微信', title: 't', body: 'b', postedAt: 3, replyable: false }],
    });
    mod.setNotifSyncConfig({ enabled: true, endpoint: 'http://10.0.0.2:3001', pairToken: 'tok' });
    // 启动时会立即 flush 一次（drain 兜底入队后）；让这一次失败
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({ error: 'boom' }) });
    await mod.startNotifSync();
    await vi.advanceTimersByTimeAsync(10);
    const first = fetchMock.mock.calls.filter((c) => String(c[0]).includes('/api/notifications/ingest')).length;
    expect(first).toBe(1);

    // 队列保留 → 定时器下一轮重试（这次成功）
    await vi.advanceTimersByTimeAsync(mod.NOTIF_SYNC_POLL_MS + 10);
    const second = fetchMock.mock.calls.filter((c) => String(c[0]).includes('/api/notifications/ingest')).length;
    expect(second).toBe(2);
  });

  it('未配置 endpoint / token → 不空跑请求', async () => {
    const mod = await load();
    permMock.mockResolvedValue({ granted: true, state: 'granted', reason: 'ok' });
    drainMock.mockResolvedValue({
      items: [{ key: 'k4', packageName: 'com.tencent.mm', appName: '微信', title: 't', body: 'b', postedAt: 4, replyable: false }],
    });
    await mod.startNotifSync();
    await vi.advanceTimersByTimeAsync(mod.NOTIF_SYNC_POLL_MS + 10);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('停止后不再上报', async () => {
    const mod = await load();
    permMock.mockResolvedValue({ granted: true, state: 'granted', reason: 'ok' });
    mod.setNotifSyncConfig({ enabled: true, endpoint: 'http://10.0.0.2:3001', pairToken: 'tok' });
    await mod.startNotifSync();
    await mod.stopNotifSync();
    expect(stopMock).toHaveBeenCalled();
    expect(mod.isNotifSyncRunning()).toBe(false);
  });
});
