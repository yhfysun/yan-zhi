// 跨设备协同 · 设备身份登记（2026-12-10）。
// ------------------------------------------------------------------
// P0 口径：配对鉴权仍走验证码中继那一套配对令牌（见 services/verification-codes.ts），
// 本模块只负责「谁在线、谁推过数据」—— hello 心跳 + 剪贴板 push 顺带 upsert。
// 不做 remote-control 的授权码 + 弹窗确认：设备列表 / 剪贴板是低敏感高频能力，
// 弹窗确认的交互成本远大于收益（TwinDesk 的 newest-wins 剪贴板也是配对一次后静默同步）。
import os from 'node:os';
import { v4 as uuid } from 'uuid';
import { db } from '../db.js';

/** 在线判定窗口：超过该时长没有 hello / push 即视为离线（与 chat_peer 同口径）。 */
const DEVICE_ONLINE_WINDOW_MS = 2 * 60 * 1000;

export interface DeviceHelloInput {
  deviceId: string;
  name?: string;
  platform?: string;
  capabilities?: string[];
}

export interface DeviceInfo {
  id: string;
  name: string;
  platform: string;
  capabilities: string[];
  online: boolean;
  lastSeenAt: number;
  createdAt: number;
}

/** deviceId 归一化：客户端自报，必须约束格式防止脏数据把表撑爆。 */
function normalizeDeviceId(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s || s.length > 64 || !/^[A-Za-z0-9_.-]+$/.test(s)) {
    throw new Error('deviceId 非法（仅允许字母数字与 _ . -，长度 1-64）');
  }
  return s;
}

/** 登记或刷新一台设备（hello 心跳 / 剪贴板 push 顺带调用都走这里）。 */
export function upsertDevice(userId: string, input: DeviceHelloInput): DeviceInfo {
  const deviceId = normalizeDeviceId(input.deviceId);
  const name = String(input.name || deviceId).slice(0, 64);
  const platform = String(input.platform || '').slice(0, 32);
  const caps = JSON.stringify(Array.isArray(input.capabilities) ? input.capabilities.slice(0, 16) : []);
  const now = Date.now();
  const existing = db.prepare('SELECT id FROM device WHERE id = ? AND user_id = ?').get(deviceId, userId) as any;
  if (existing) {
    db.prepare(
      `UPDATE device SET name = ?, platform = ?, capabilities_json = ?, last_seen_at = ? WHERE id = ? AND user_id = ?`,
    ).run(name, platform, caps, now, deviceId, userId);
  } else {
    db.prepare(
      `INSERT INTO device (id, user_id, name, platform, capabilities_json, last_seen_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(deviceId, userId, name, platform, caps, now, now);
  }
  return {
    id: deviceId,
    name,
    platform,
    capabilities: safeParseCaps(caps),
    online: true,
    lastSeenAt: now,
    createdAt: now,
  };
}

function safeParseCaps(json: string): string[] {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

/** 列出本用户全部设备；窗口外未心跳的置为离线（顺手清理陈旧行：30 天没出现就删）。 */
export function listDevices(userId: string): DeviceInfo[] {
  const now = Date.now();
  try {
    db.prepare('DELETE FROM device WHERE user_id = ? AND last_seen_at < ?').run(userId, now - 30 * 86400_000);
  } catch { /* 清理失败不影响列表 */ }
  const rows = db.prepare(
    'SELECT * FROM device WHERE user_id = ? ORDER BY last_seen_at DESC',
  ).all(userId) as any[];
  return rows.map((r) => ({
    id: r.id,
    name: r.name || r.id,
    platform: r.platform || '',
    capabilities: safeParseCaps(r.capabilities_json || '[]'),
    online: Number(r.last_seen_at) >= now - DEVICE_ONLINE_WINDOW_MS,
    lastSeenAt: Number(r.last_seen_at),
    createdAt: Number(r.created_at),
  }));
}

export function newDeviceId(): string {
  return uuid().replace(/-/g, '').slice(0, 24);
}

// ===== 本机设备身份（GET /api/devices/hello / WS 通道 / 局域网发现共用） =====
// 为什么要有：局域网发现需要「对面是不是言智节点」的**可机读**判据 —— 首页 HTML 特征
// 会随前端构建产物变化而漂移，hello 返回结构化身份才是稳定契约（方案 arch-1）。
const SELF_ID_KEY = 'device_self_id';
const SELF_NAME_KEY = 'device_self_name';
const localCapabilities = new Set<string>();

/** 各能力模块加载时登记自己（capabilities 由此推导，不写死清单）。 */
export function registerLocalCapability(name: string): void {
  const n = String(name || '').trim();
  if (n) localCapabilities.add(n.slice(0, 32));
}

function readAppConfig(key: string): string {
  try {
    const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(key) as { value?: string } | undefined;
    return String(row?.value || '');
  } catch {
    return '';
  }
}

function writeAppConfig(key: string, value: string): void {
  try {
    db.prepare('INSERT OR REPLACE INTO app_config (key, value, updated_at) VALUES (?, ?, ?)').run(key, value, Date.now());
  } catch { /* 极端情况下才失败：降级为进程内临时身份 */ }
}

let cachedSelfId = '';

/** 本机 deviceId：首次生成后落 app_config，跨重启稳定（设备列表与配对都靠它认人）。 */
export function localDeviceId(): string {
  if (cachedSelfId) return cachedSelfId;
  const saved = readAppConfig(SELF_ID_KEY);
  if (saved && /^[A-Za-z0-9_.-]{8,64}$/.test(saved)) {
    cachedSelfId = saved;
    return saved;
  }
  const id = newDeviceId();
  writeAppConfig(SELF_ID_KEY, id);
  cachedSelfId = id;
  return id;
}

/** 本机设备名：优先用户自定义（app_config），否则主机名。 */
export function localDeviceName(): string {
  const custom = readAppConfig(SELF_NAME_KEY);
  if (custom) return custom.slice(0, 64);
  try {
    return String(os.hostname() || '').slice(0, 64) || '言智节点';
  } catch {
    return '言智节点';
  }
}

/** 用户在设置页改名（落 app_config，立即对 hello 生效）。 */
export function setLocalDeviceName(name: string): void {
  writeAppConfig(SELF_NAME_KEY, String(name || '').slice(0, 64));
}

export interface LocalIdentity {
  deviceId: string;
  deviceName: string;
  platform: string;
  capabilities: string[];
}

/** 本机身份（hello 响应体）。platform 用 process.platform 的粗粒度映射。 */
export function localIdentity(): LocalIdentity {
  const p = String(process.platform || '');
  const platform = p === 'win32' ? 'windows' : p === 'darwin' ? 'macos' : p === 'linux' ? 'linux' : p;
  return {
    deviceId: localDeviceId(),
    deviceName: localDeviceName(),
    platform,
    capabilities: [...localCapabilities],
  };
}
