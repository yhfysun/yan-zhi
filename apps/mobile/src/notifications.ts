// 手机通知镜像（2026-12-11，P1）——移动端采集/上报接线。
//
// 职责分工（与 sms-forward / clipboard-sync 同一范式）：
//   原生 YzNotifications 插件 = NotificationListenerService 采集（WebView 无任何通知 API）；
//   本模块 = 权限状态显性化 + 事件入队 + 批量上报 POST /api/notifications/ingest。
//
// 口径：
//   · endpoint / pairToken / 设备身份**与剪贴板同步共用同一份配置**（配对只做一次，
//     令牌本来就是同一个 getOrCreatePairToken）；
//   · 包名过滤由服务端做（默认白名单，隐私默认窄）—— 客户端不做第二套判断，
//     否则两端名单必然漂移；被过滤的通知服务端返回 filtered 计数即可；
//   · 上报失败保留队列重试：服务端按「同包名+同标题+同正文+5 秒内」去重，重试安全。
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { ensureIdentity } from './clipboard-sync';

export interface NativeNotification {
  key: string;
  packageName: string;
  appName: string;
  title: string;
  body: string;
  postedAt: number;
  replyable: boolean;
}

interface YzNotificationsPlugin {
  checkPermission(): Promise<{ granted: boolean; state: string; reason: string }>;
  openSettings(): Promise<{ opened: boolean }>;
  start(): Promise<{ listening: boolean }>;
  stop(): Promise<{ listening: boolean }>;
  list(): Promise<{ items: NativeNotification[] }>;
  drain(): Promise<{ items: NativeNotification[] }>;
  clear(): Promise<{ ok: boolean }>;
  isListening(): Promise<{ listening: boolean }>;
  addListener(eventName: 'notification', listenerFunc: (item: NativeNotification) => void): Promise<PluginListenerHandle>;
}

const YzNotifications = registerPlugin<YzNotificationsPlugin>('YzNotifications');

const CFG_ENABLED = 'notif_sync_enabled';
// 与剪贴板同步共用：同一个后端、同一个配对令牌、同一台设备身份
const CFG_ENDPOINT = 'clip_sync_endpoint';
const CFG_TOKEN = 'clip_sync_token';
const CFG_LAST_POSTED = 'notif_sync_last_posted';

/** 上报节奏：2s 一批（通知是事件驱动，不需要像剪贴板那样高频轮询） */
export const NOTIF_SYNC_POLL_MS = 2000;
/** 与服务端 MAX_BATCH 同口径 */
const MAX_BATCH = 50;
/** 本地待上报队列上限（后端不可达时兜底，溢出丢最旧） */
const QUEUE_MAX = 200;

export function isNotifSyncSupported(): boolean {
  return Capacitor.isNativePlatform();
}

function readLocal(key: string): string {
  try { return localStorage.getItem(key) || ''; } catch { return ''; }
}
function writeLocal(key: string, v: string) {
  try {
    if (v) localStorage.setItem(key, v);
    else localStorage.removeItem(key);
  } catch { /* ignore */ }
}

export function getNotifSyncConfig() {
  return {
    enabled: readLocal(CFG_ENABLED) === '1',
    endpoint: readLocal(CFG_ENDPOINT),
    pairToken: readLocal(CFG_TOKEN),
  };
}

export function setNotifSyncConfig(cfg: { enabled?: boolean; endpoint?: string; pairToken?: string }) {
  if (cfg.enabled !== undefined) writeLocal(CFG_ENABLED, cfg.enabled ? '1' : '');
  if (cfg.endpoint !== undefined) writeLocal(CFG_ENDPOINT, cfg.endpoint.trim().replace(/\/+$/, ''));
  if (cfg.pairToken !== undefined) writeLocal(CFG_TOKEN, cfg.pairToken.trim());
}

export interface NotifPermissionState {
  granted: boolean;
  state: 'granted' | 'denied' | 'unavailable';
  /** 给用户看的明确文案（不静默失败） */
  reason: string;
}

/** 通知使用权状态（非 Android / 插件缺失时显性返回 unavailable，而不是假装已授权）。 */
export async function checkNotifPermission(): Promise<NotifPermissionState> {
  if (!isNotifSyncSupported()) {
    return { granted: false, state: 'unavailable', reason: '当前平台不支持通知使用权（仅 Android 支持）' };
  }
  try {
    const r = await YzNotifications.checkPermission();
    return { granted: !!r.granted, state: r.granted ? 'granted' : 'denied', reason: String(r.reason || '') };
  } catch (e: any) {
    return { granted: false, state: 'unavailable', reason: `通知插件不可用：${e?.message || '未知错误'}` };
  }
}

/** 跳到系统「通知使用权」设置页（审批式引导：必须用户手动授权）。 */
export async function openNotifSettings(): Promise<boolean> {
  if (!isNotifSyncSupported()) return false;
  try {
    await YzNotifications.openSettings();
    return true;
  } catch {
    return false;
  }
}

// ---- 变更通知（设置页打开时即时刷新状态）----
const changeHandlers = new Set<() => void>();
function notifyChanged() {
  for (const h of changeHandlers) { try { h(); } catch { /* ignore */ } }
}
export function onNotifSyncChanged(handler: () => void): () => void {
  changeHandlers.add(handler);
  return () => changeHandlers.delete(handler);
}

let running = false;
let timer: ReturnType<typeof setInterval> | null = null;
let listenerHandle: PluginListenerHandle | null = null;
let queue: NativeNotification[] = [];

/** 批量上报：失败保留队列（服务端内容级去重，重试安全）。 */
async function flush(): Promise<void> {
  if (!queue.length) return;
  const cfg = getNotifSyncConfig();
  if (!cfg.endpoint || !cfg.pairToken) return; // 未配置：保留队列，等用户填好
  const { deviceId, deviceName } = ensureIdentity();
  const batch = queue.slice(0, MAX_BATCH);
  try {
    const res = await fetch(`${cfg.endpoint}/api/notifications/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-pair-token': cfg.pairToken },
      body: JSON.stringify({
        deviceId,
        deviceName,
        platform: Capacitor.getPlatform(),
        items: batch,
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    queue = queue.slice(batch.length);
    writeLocal(CFG_LAST_POSTED, String(Date.now()));
    notifyChanged();
  } catch {
    // 后端不可达 / 令牌无效：队列留着，下一轮再试
  }
}

function pushQueue(items: NativeNotification[]) {
  if (!items.length) return;
  queue.push(...items);
  if (queue.length > QUEUE_MAX) queue = queue.slice(-QUEUE_MAX);
}

/** 启动采集。返回明确失败原因（UI 侧据此提示去系统设置授权）。 */
export async function startNotifSync(): Promise<{ ok: boolean; reason?: string }> {
  if (!isNotifSyncSupported()) return { ok: false, reason: '当前平台不支持通知使用权（仅 Android 支持）' };
  const perm = await checkNotifPermission();
  if (!perm.granted) return { ok: false, reason: perm.reason };
  try {
    await YzNotifications.start();
  } catch (e: any) {
    return { ok: false, reason: e?.message || '启动通知监听失败' };
  }
  if (!running) {
    running = true;
    try {
      listenerHandle = await YzNotifications.addListener('notification', (item) => { pushQueue([item]); });
    } catch { /* 事件订阅失败不致命：drain 兜底 */ }
    timer = setInterval(() => { void flush(); }, NOTIF_SYNC_POLL_MS);
    // 启动时把原生环形缓存里已有的一次性排空（服务先于 WebView 启动时不丢）
    try {
      const r = await YzNotifications.drain();
      pushQueue(r?.items || []);
    } catch { /* ignore */ }
    void flush();
  }
  notifyChanged();
  return { ok: true };
}

export async function stopNotifSync(): Promise<void> {
  if (timer) { clearInterval(timer); timer = null; }
  try { await listenerHandle?.remove(); } catch { /* ignore */ }
  listenerHandle = null;
  try { await YzNotifications.stop(); } catch { /* ignore */ }
  running = false;
  notifyChanged();
}

export function isNotifSyncRunning(): boolean {
  return running;
}

/** 最近采集到的通知（设置页展示「同步了什么」，只看不取）。 */
export async function listRecentNotifications(): Promise<NativeNotification[]> {
  if (!isNotifSyncSupported()) return [];
  try {
    const r = await YzNotifications.list();
    return Array.isArray(r?.items) ? r.items : [];
  } catch {
    return [];
  }
}

export async function clearNotifQueue(): Promise<void> {
  queue = [];
  try { await YzNotifications.clear(); } catch { /* ignore */ }
  notifyChanged();
}

/** 应用启动时恢复（开关开着才起；失败不影响使用）。 */
export async function resumeNotifSyncIfEnabled(): Promise<void> {
  if (!getNotifSyncConfig().enabled) return;
  try {
    await startNotifSync();
  } catch { /* 启动失败不阻断主流程 */ }
}
