// 移动端剪贴板同步（apps/mobile/src/clipboard-sync.ts）单测 —— 方案 Test Plan · 移动端条目。
//
// 为什么值得测：
//   · 远端条目**只进历史不写系统剪贴板** —— 写错就是回环（对端内容被当成新复制再推回去）；
//   · copyOut 写回后 lastSeen 同步更新 —— 不更新就会把写回内容再推上去；
//   · ensureCursor 防灌历史 —— 首次接入不把整池旧条目灌进手机历史；
//   · 敏感内容默认不上传 —— 隐私默认值被改坏是静默泄露。
//
// ★ 手法：mock @capacitor/core / clipboard / app（真机才能跑的插件在 node 环境必须打桩），
//   只 stub 真正的外部依赖，不 stub 被测逻辑；每个用例 resetModules 隔离模块级状态。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const clipboardRead = vi.fn(async () => ({ value: '', type: 'text' as string }));
const clipboardWrite = vi.fn(async (_options?: { string?: string }) => undefined);
const appListeners: Array<(s: unknown) => void> = [];

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
  registerPlugin: () => ({}),
}));
vi.mock('@capacitor/clipboard', () => ({
  Clipboard: { read: () => clipboardRead(), write: (o: unknown) => clipboardWrite(o) },
}));
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: async (_e: string, cb: (s: unknown) => void) => {
      appListeners.push(cb);
      return { remove: async () => {} };
    },
  },
}));

const fetchMock = vi.fn();
(globalThis as any).fetch = fetchMock;

// node 环境无 localStorage：本模块大量读写它（配置 / 历史 / lastSeen），补最小实现
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => { store.clear(); },
};

function json(body: unknown, ok = true) {
  return { ok, status: ok ? 200 : 400, json: async () => body };
}

async function load() {
  vi.resetModules();
  return await import('./clipboard-sync');
}

/** 默认 fetch：/cursor 给池顶，/push 成功，since 拉空 */
function defaultFetch() {
  fetchMock.mockImplementation(async (url: string) => {
    const u = String(url);
    if (u.endsWith('/cursor')) return json({ data: { cursor: 1000 } });
    if (u.includes('/push')) return json({ ok: true, data: { item: { id: 'i1', createdAt: 2000 } } });
    if (u.includes('since=')) return json({ data: [] });
    return json({});
  });
}

const ENDPOINT = 'http://10.0.0.2:3001/api/clipboard-sync';

beforeEach(() => {
  store.clear();
  appListeners.length = 0;
  clipboardRead.mockReset().mockResolvedValue({ value: '', type: 'text' });
  clipboardWrite.mockReset().mockResolvedValue(undefined);
  fetchMock.mockReset();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('配置读写', () => {
  it('set/get 往返一致；endpoint 去尾斜杠；skipSensitive 默认开启', async () => {
    const mod = await load();
    mod.setClipSyncConfig({ enabled: true, endpoint: `${ENDPOINT}/`, pairToken: 'tok' });
    const c = mod.getClipSyncConfig();
    expect(c.enabled).toBe(true);
    expect(c.endpoint).toBe(ENDPOINT);
    expect(c.pairToken).toBe('tok');
    expect(c.skipSensitive).toBe(true);
  });
});

describe('startClipSync · 前置条件（不静默失败）', () => {
  it('未开启 / 无端点 / 无令牌 → 各自给出明确 reason', async () => {
    const mod = await load();
    expect((await mod.startClipSync()).reason).toContain('未开启');
    mod.setClipSyncConfig({ enabled: true });
    expect((await mod.startClipSync()).reason).toContain('端点');
    mod.setClipSyncConfig({ enabled: true, endpoint: ENDPOINT });
    expect((await mod.startClipSync()).reason).toContain('令牌');
  });
});

describe('采集与推送', () => {
  it('新复制的内容被推送（带 x-pair-token 与设备身份）', async () => {
    const mod = await load();
    defaultFetch();
    mod.setClipSyncConfig({ enabled: true, endpoint: ENDPOINT, pairToken: 'tok' });
    clipboardRead.mockResolvedValue({ value: '启动基线', type: 'text' });
    expect((await mod.startClipSync()).ok).toBe(true);

    clipboardRead.mockResolvedValue({ value: '新复制的内容', type: 'text' });
    await vi.advanceTimersByTimeAsync(mod.CLIP_SYNC_POLL_MS * 2);

    const pushCall = fetchMock.mock.calls.find((c) => String(c[0]).includes('/push'));
    expect(pushCall).toBeTruthy();
    const init = pushCall![1] as any;
    expect(init.headers['x-pair-token']).toBe('tok');
    const body = JSON.parse(init.body);
    expect(body.text).toBe('新复制的内容');
    expect(body.kind).toBe('text');
    expect(body.deviceId).toBeTruthy();
  });

  it('★ 敏感内容默认不上传（隐私默认值）', async () => {
    const mod = await load();
    defaultFetch();
    mod.setClipSyncConfig({ enabled: true, endpoint: ENDPOINT, pairToken: 'tok' });
    clipboardRead.mockResolvedValue({ value: '基线', type: 'text' });
    await mod.startClipSync();

    clipboardRead.mockResolvedValue({ value: '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END-----', type: 'text' });
    await vi.advanceTimersByTimeAsync(mod.CLIP_SYNC_POLL_MS * 2);

    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('/push'))).toBe(false);
  });
});

describe('拉取与回环防护', () => {
  it('★ 远端条目只进历史，**不写系统剪贴板**', async () => {
    const mod = await load();
    fetchMock.mockImplementation(async (url: string) => {
      const u = String(url);
      if (u.endsWith('/cursor')) return json({ data: { cursor: 1000 } });
      if (u.includes('since=')) {
        return json({ data: [{ id: 'r1', kind: 'text', text: '来自电脑', deviceName: 'PC', createdAt: 2000 }] });
      }
      return json({});
    });
    mod.setClipSyncConfig({ enabled: true, endpoint: ENDPOINT, pairToken: 'tok' });
    await mod.startClipSync();
    await vi.advanceTimersByTimeAsync(mod.CLIP_SYNC_POLL_MS * 2);

    const history = await mod.getClipSyncHistory();
    expect(history.some((h) => h.text === '来自电脑' && h.origin === 'remote')).toBe(true);
    expect(clipboardWrite).not.toHaveBeenCalled();
  });

  it('★ copyOut 写回后不会被采集循环再推上去（lastSeen 同步）', async () => {
    const mod = await load();
    defaultFetch();
    mod.setClipSyncConfig({ enabled: true, endpoint: ENDPOINT, pairToken: 'tok' });
    await mod.startClipSync();

    await mod.copyClipSyncEntry('写回的内容');
    expect(clipboardWrite).toHaveBeenCalledWith({ string: '写回的内容' });

    clipboardRead.mockResolvedValue({ value: '写回的内容', type: 'text' });
    await vi.advanceTimersByTimeAsync(mod.CLIP_SYNC_POLL_MS * 2);
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('/push'))).toBe(false);
  });

  it('游标未定位成功时不拉取（防灌历史）', async () => {
    const mod = await load();
    fetchMock.mockImplementation(async (url: string) => {
      const u = String(url);
      if (u.endsWith('/cursor')) return json({ data: { cursor: 0 } });
      return json({ data: [{ id: 'old', kind: 'text', text: '旧池条目', createdAt: 1 }] });
    });
    mod.setClipSyncConfig({ enabled: true, endpoint: ENDPOINT, pairToken: 'tok' });
    await mod.startClipSync();
    await vi.advanceTimersByTimeAsync(mod.CLIP_SYNC_POLL_MS * 4);

    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('since='))).toBe(false);
    const history = await mod.getClipSyncHistory();
    expect(history.some((h) => h.text === '旧池条目')).toBe(false);
  });

  it('清空本地历史后为空', async () => {
    const mod = await load();
    defaultFetch();
    mod.setClipSyncConfig({ enabled: true, endpoint: ENDPOINT, pairToken: 'tok' });
    await mod.startClipSync();
    await mod.clearClipSyncHistory();
    expect((await mod.getClipSyncHistory()).length).toBe(0);
  });
});
