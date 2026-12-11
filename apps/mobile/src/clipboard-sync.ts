// 剪贴板跨设备同步（2026-12-10,P0）——移动端采集/拉取接线。
//
// 职责分工：
//   @capacitor/clipboard = 读/写系统剪贴板（WebView 无剪贴板权限，走原生桥）；
//   本模块 = 前台轮询采集 push + 增量 pull + 本地历史缓存 + 手动写回。
//
// 口径（与桌面 main.cjs 同一份定稿）：
//   · 同步池主机是桌面本机后端（endpoint 指向桌面节点），pairToken 与
//     「短信验证码中继」共用同一份 —— 手机只填一次令牌；
//   · 远端条目只进本地历史，不自动写系统剪贴板；用户点条目 copyOut 才写回，
//     写回后 lastSeen 同步更新，采集循环不会把写回内容再推上去（回环在本地断掉，
//     服务端 hash 判重兜底）；
//   · P0 移动端拉取只消费文本条目；图片/文件条目游标照样前移（由桌面端消费）。
import { Capacitor } from '@capacitor/core';
import { App as CapApp, type AppState } from '@capacitor/app';
import { Clipboard } from '@capacitor/clipboard';
import type { ClipSyncHistoryEntry } from '@yan-zhi/core';

const CFG_ENABLED = 'clip_sync_enabled';
const CFG_ENDPOINT = 'clip_sync_endpoint';
const CFG_TOKEN = 'clip_sync_token';
const CFG_SKIP = 'clip_sync_skip_sensitive';
const CFG_DEVICE_ID = 'clip_sync_device_id';
const CFG_DEVICE_NAME = 'clip_sync_device_name';
const CFG_HISTORY = 'clip_sync_history';
const CFG_LAST_SEEN = 'clip_sync_last_seen';

/** 与桌面 CLIP_SYNC_POLL_MS 同节奏；拉取每 2 轮一次，降低移动端空转请求 */
export const CLIP_SYNC_POLL_MS = 2500;
const HISTORY_MAX = 100;
/** 历史缓存里单条文本上限（完整内容以服务端为准） */
const HISTORY_TEXT_MAX = 32 * 1024;
/** 单条推送文本上限（与服务端 CLIP_SYNC_MAX_TEXT 同口径） */
const MAX_TEXT = 100 * 1024;

export function isClipSyncSupported(): boolean {
  return Capacitor.isNativePlatform();
}

// ---- 配置（localStorage，与 sms-forward 同模式：唯一真相源在 JS 侧）----
function readLocal(key: string): string {
  try { return localStorage.getItem(key) || ''; } catch { return ''; }
}
function writeLocal(key: string, v: string) {
  try {
    if (v) localStorage.setItem(key, v);
    else localStorage.removeItem(key);
  } catch { /* ignore */ }
}

export function getClipSyncConfig() {
  return {
    enabled: readLocal(CFG_ENABLED) === '1',
    endpoint: readLocal(CFG_ENDPOINT),
    pairToken: readLocal(CFG_TOKEN),
    skipSensitive: readLocal(CFG_SKIP) !== '0',
  };
}

export function setClipSyncConfig(cfg: { enabled?: boolean; endpoint?: string; pairToken?: string; skipSensitive?: boolean }) {
  if (cfg.enabled !== undefined) writeLocal(CFG_ENABLED, cfg.enabled ? '1' : '');
  if (cfg.endpoint !== undefined) writeLocal(CFG_ENDPOINT, cfg.endpoint.trim().replace(/\/+$/, ''));
  if (cfg.pairToken !== undefined) writeLocal(CFG_TOKEN, cfg.pairToken.trim());
  if (cfg.skipSensitive !== undefined) writeLocal(CFG_SKIP, cfg.skipSensitive ? '1' : '0');
}

/** 设备身份：首次生成后重启不变（与桌面 sync.deviceId 同语义） */
export function ensureIdentity(): { deviceId: string; deviceName: string } {
  let id = readLocal(CFG_DEVICE_ID);
  if (!id) {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    id = 'd_' + Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
    writeLocal(CFG_DEVICE_ID, id);
  }
  let name = readLocal(CFG_DEVICE_NAME);
  if (!name) {
    // 不引 @capacitor/device（避免只为设备名加依赖）；机型名可由用户后续在设置里改
    name = Capacitor.getPlatform() === 'ios' ? 'iPhone' : 'Android';
    writeLocal(CFG_DEVICE_NAME, name);
  }
  return { deviceId: id, deviceName: name };
}

// ---- 敏感内容识别（与桌面/服务端同口径复刻）----
const SENSITIVE_RULES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
];
function looksSensitive(text: string): boolean {
  return SENSITIVE_RULES.some((re) => re.test(text));
}

// ---- 本地历史缓存 ----
let historyCache: ClipSyncHistoryEntry[] | null = null;
function loadHistory(): ClipSyncHistoryEntry[] {
  if (historyCache) return historyCache;
  try {
    const raw = localStorage.getItem(CFG_HISTORY);
    const arr = raw ? JSON.parse(raw) : [];
    historyCache = Array.isArray(arr) ? arr : [];
  } catch { historyCache = []; }
  return historyCache;
}
function saveHistory() {
  try { localStorage.setItem(CFG_HISTORY, JSON.stringify((historyCache || []).slice(0, HISTORY_MAX))); } catch { /* 超限丢弃，不影响主链路 */ }
}

// ---- 变更通知（剪贴板页打开时即时刷新）----
const changeHandlers = new Set<() => void>();
function notifyChanged() {
  for (const h of changeHandlers) { try { h(); } catch { /* ignore */ } }
}
export function onClipSyncChanged(handler: () => void): () => void {
  changeHandlers.add(handler);
  return () => changeHandlers.delete(handler);
}

/** 去重入历史：同 id 或同文本同类型视为同一条（与桌面 sameClipContent 同思路） */
function pushHistoryEntry(e: ClipSyncHistoryEntry): boolean {
  const arr = loadHistory();
  const idx = arr.findIndex((x) => x.id === e.id || (x.kind === e.kind && !!e.text && x.text === e.text));
  if (idx >= 0) return false;
  arr.unshift(e);
  if (arr.length > HISTORY_MAX) arr.length = HISTORY_MAX;
  saveHistory();
  notifyChanged();
  return true;
}

// ---- HTTP ----
async function clipSyncFetch(pathname: string, init?: RequestInit): Promise<any> {
  const { endpoint, pairToken } = getClipSyncConfig();
  const res = await fetch(endpoint + pathname, {
    ...(init || {}),
    headers: { 'Content-Type': 'application/json', 'x-pair-token': pairToken, ...((init as any)?.headers || {}) },
    signal: AbortSignal.timeout(8000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any)?.error || ('HTTP ' + res.status));
  return data;
}

// ---- 采集 push ----
let lastSeen = ''; // 最近一次看到的系统剪贴板内容（写回也更新，防重采）
let pushInflight = false;
const pushQueue: string[] = [];

async function pushText(text: string): Promise<void> {
  const { pairToken, skipSensitive } = getClipSyncConfig();
  if (!pairToken) return;
  if (skipSensitive && looksSensitive(text)) return;
  if (text.length > MAX_TEXT) text = text.slice(0, MAX_TEXT);
  const identity = ensureIdentity();
  try {
    const r = await clipSyncFetch('/push', {
      method: 'POST',
      body: JSON.stringify({ kind: 'text', text, ...identity, platform: 'mobile' }),
    });
    if (r?.ok && r?.data?.item) {
      cursor = Math.max(cursor, Number(r.data.item.createdAt) || 0);
      pushHistoryEntry({
        id: String(r.data.item.id || ('m_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7))),
        kind: 'text',
        text,
        deviceName: identity.deviceName,
        origin: 'local',
        createdAt: Number(r.data.item.createdAt) || Date.now(),
      });
    }
  } catch { /* 对端不可达静默：条目仍在队列语义之外，下一轮新复制自然再推 */ }
}

/** 采集 tick：读系统剪贴板 → 与 lastSeen 不同 → 入队 push */
async function captureTick(): Promise<void> {
  try {
    const r = await Clipboard.read();
    const value = String(r.value || '');
    if (r.type === 'text' && value && value !== lastSeen) {
      lastSeen = value;
      writeLocal(CFG_LAST_SEEN, value);
      if (pushQueue[pushQueue.length - 1] !== value) pushQueue.push(value);
    }
    // P0：image/url 类型不自动 push（移动端图片场景弱，桌面→手机图片由桌面端消费）
  } catch { /* 读失败（部分 ROM 限制）静默 */ }
}

async function drainPushQueue(): Promise<void> {
  if (pushInflight || !pushQueue.length) return;
  pushInflight = true;
  try {
    while (pushQueue.length) {
      const text = pushQueue.shift()!;
      await pushText(text);
    }
  } finally { pushInflight = false; }
}

// ---- 拉取 pull ----
let cursor = 0;
let cursorTried = false; // false = 还没成功定位过池顶（不灌历史）
let pullInflight = false;

/** 首次接入把游标定位到服务端池顶：不把历史池整份灌进本地历史 */
async function ensureCursor(): Promise<boolean> {
  if (cursor > 0) return true;
  if (cursorTried) return false;
  cursorTried = true;
  try {
    const r = await clipSyncFetch('/cursor');
    cursor = Math.max(cursor, Number(r?.data?.cursor) || 0);
  } catch { /* 端点未起：下一轮再试（cursorTried 不复位会导致不再重试，见 stopLoop 重置） */ }
  return cursor > 0;
}

async function pullTick(): Promise<void> {
  if (pullInflight) return;
  pullInflight = true;
  try {
    if (!(await ensureCursor())) return;
    const r = await clipSyncFetch('/?since=' + cursor + '&limit=100');
    const list = Array.isArray(r?.data) ? r.data : [];
    for (const raw of list) {
      const createdAt = Number(raw?.createdAt) || 0;
      cursor = Math.max(cursor, createdAt);
      // P0 移动端只消费文本条目；图片/文件条目游标照样前移（跳过）
      if (raw?.kind !== 'text' || !raw?.text) continue;
      pushHistoryEntry({
        id: String(raw.id || ('m_' + createdAt.toString(36))),
        kind: 'text',
        text: String(raw.text).slice(0, HISTORY_TEXT_MAX),
        deviceName: String(raw.deviceName || '未知设备'),
        origin: 'remote',
        createdAt,
      });
    }
  } catch { /* 对端不可达静默：轮询自愈，不弹错误打扰 */ } finally {
    pullInflight = false;
  }
}

// ---- 前台轮询循环 ----
let timer: ReturnType<typeof setInterval> | null = null;
let pollLoop = 0;

function startLoop() {
  if (timer) return;
  timer = setInterval(() => {
    pollLoop++;
    void captureTick();
    if (pollLoop % 2 === 0) void pullTick();
    void drainPushQueue();
  }, CLIP_SYNC_POLL_MS);
}
function stopLoop() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  // 停止时允许下次启动重新定位池顶（端点可能换过/重启过）
  cursorTried = false;
}

/** App 前后台感知：后台时显式停循环省电，回前台自动恢复 */
let stateHandle: PluginListenerHandleLike | null = null;
type PluginListenerHandleLike = { remove(): Promise<void> };
async function watchAppState() {
  if (stateHandle) return;
  try {
    stateHandle = (await CapApp.addListener('appStateChange', (s: AppState) => {
      const { enabled, endpoint, pairToken } = getClipSyncConfig();
      if (!enabled || !endpoint || !pairToken) { stopLoop(); return; }
      if (s.isActive) startLoop();
      else stopLoop();
    })) as unknown as PluginListenerHandleLike;
  } catch { /* 监听失败不致命：定时器照跑，后台被系统冻结自然停 */ }
}

export async function startClipSync(): Promise<{ ok: boolean; reason?: string }> {
  if (!isClipSyncSupported()) return { ok: false, reason: '仅移动端原生壳支持剪贴板同步' };
  const { enabled, endpoint, pairToken } = getClipSyncConfig();
  if (!enabled) return { ok: false, reason: '同步未开启' };
  if (!endpoint) return { ok: false, reason: '请先填写同步端点（桌面节点地址）' };
  if (!pairToken) return { ok: false, reason: '请先填写配对令牌' };
  ensureIdentity();
  // 首次接入立即定位一次池顶；失败不阻塞循环（ensureCursor 每轮重试）
  await ensureCursor();
  // 启动时读一次既有剪贴板作为 lastSeen 基线：不把开机前的旧内容当成新复制
  try {
    const r = await Clipboard.read().catch(() => ({ value: '', type: 'text' } as any));
    if (r.type === 'text' && r.value) lastSeen = String(r.value);
  } catch { /* ignore */ }
  writeLocal(CFG_LAST_SEEN, lastSeen);
  startLoop();
  void watchAppState();
  return { ok: true };
}

export function stopClipSync(): void {
  stopLoop();
}

/** App 启动时若已开启过，自动恢复（与 resumeSmsForwardIfEnabled 同模式） */
export async function resumeClipSyncIfEnabled(): Promise<void> {
  if (!isClipSyncSupported()) return;
  const { enabled } = getClipSyncConfig();
  if (!enabled) return;
  try { await startClipSync(); } catch { /* 恢复失败不影响使用 */ }
}

// ---- 历史/写回（移动端剪贴板页消费）----
export async function getClipSyncHistory(): Promise<ClipSyncHistoryEntry[]> {
  return [...loadHistory()].sort((a, b) => b.createdAt - a.createdAt);
}

/** 点条目写回系统剪贴板：写回后 lastSeen 同步更新，采集循环不会把写回内容再推上去 */
export async function copyClipSyncEntry(text: string): Promise<void> {
  await Clipboard.write({ string: text });
  lastSeen = text;
  writeLocal(CFG_LAST_SEEN, text);
}

export async function clearClipSyncHistory(): Promise<void> {
  historyCache = [];
  try { localStorage.removeItem(CFG_HISTORY); } catch { /* ignore */ }
  notifyChanged();
}
