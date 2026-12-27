// 设备最近位置/信号上报与通讯录查位置（2026-12-27）
//
// ★ 口径（对齐同类产品：高德家人地图 / 查找设备 / 手机定位 App）：
//   手机号本身无法被离线号段库“定位”；真实产品是**设备端在用户授权后上报自己最近的
//   GPS / 基站（Cell-ID、信号强度、运营商）/ Wi-Fi / 网络位置**，服务端保存最近一次快照，
//   通讯录联系人按手机号匹配到已共享位置的设备后展示该快照（含时间与精度）。
//   - 只有 share_enabled=1 的设备才可被查询；
//   - 只有当前用户的通讯录里存在该手机号（或查询自己的设备）才允许查看，防任意号码窥探；
//   - 服务端只保存最近一次，不存历史轨迹。
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { contactsService } from '../contacts/service.js';

export type LocationSource = 'gps' | 'cell' | 'wifi' | 'network';

export interface DeviceLocationRecord {
  id: string;
  userId: string;
  deviceId: string;
  deviceName: string;
  phone: string;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  source: LocationSource;
  carrier: string | null;
  cellId: string | null;
  signalDbm: number | null;
  networkType: string | null;
  battery: number | null;
  shareEnabled: boolean;
  reportedAt: number;
  updatedAt: number;
}

export interface DeviceLocationReportInput {
  deviceId?: unknown;
  deviceName?: unknown;
  phone?: unknown;
  lat?: unknown;
  lng?: unknown;
  accuracy?: unknown;
  source?: unknown;
  carrier?: unknown;
  cellId?: unknown;
  signalDbm?: unknown;
  networkType?: unknown;
  battery?: unknown;
  shareEnabled?: unknown;
}

let ready = false;
function ensure(): void {
  if (ready) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS device_location (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      device_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      phone_norm TEXT NOT NULL DEFAULT '',
      lat REAL,
      lng REAL,
      accuracy REAL,
      source TEXT NOT NULL DEFAULT 'network',
      carrier TEXT,
      cell_id TEXT,
      signal_dbm INTEGER,
      network_type TEXT,
      battery INTEGER,
      share_enabled INTEGER NOT NULL DEFAULT 1,
      reported_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(user_id, device_id)
    );
    CREATE INDEX IF NOT EXISTS idx_device_location_phone ON device_location(phone_norm, share_enabled, reported_at DESC);
    CREATE INDEX IF NOT EXISTS idx_device_location_user ON device_location(user_id, reported_at DESC);
  `);
  ready = true;
}

/** 手机号归一化：只留数字；去掉中国区号 +86 / 0086 前缀，用于通讯录与设备匹配 */
export function normalizePhone(raw: unknown): string {
  let digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.startsWith('0086')) digits = digits.slice(4);
  else if (digits.startsWith('86') && digits.length === 13) digits = digits.slice(2);
  return digits;
}

function finiteOrNull(v: unknown, min: number, max: number): number | null {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

function clampText(v: unknown, max: number): string {
  return String(v ?? '').trim().slice(0, max);
}

function rowToRecord(row: any): DeviceLocationRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    deviceId: String(row.device_id),
    deviceName: String(row.device_name || ''),
    phone: String(row.phone || ''),
    lat: row.lat == null ? null : Number(row.lat),
    lng: row.lng == null ? null : Number(row.lng),
    accuracy: row.accuracy == null ? null : Number(row.accuracy),
    source: (['gps', 'cell', 'wifi', 'network'].includes(String(row.source)) ? row.source : 'network') as LocationSource,
    carrier: row.carrier ? String(row.carrier) : null,
    cellId: row.cell_id ? String(row.cell_id) : null,
    signalDbm: row.signal_dbm == null ? null : Number(row.signal_dbm),
    networkType: row.network_type ? String(row.network_type) : null,
    battery: row.battery == null ? null : Number(row.battery),
    shareEnabled: Number(row.share_enabled) === 1,
    reportedAt: Number(row.reported_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

function publicLocation(record: DeviceLocationRecord) {
  return {
    deviceId: record.deviceId,
    deviceName: record.deviceName,
    lat: record.lat,
    lng: record.lng,
    accuracy: record.accuracy,
    source: record.source,
    carrier: record.carrier,
    cellId: record.cellId,
    signalDbm: record.signalDbm,
    networkType: record.networkType,
    battery: record.battery,
    reportedAt: record.reportedAt,
    ageSeconds: Math.max(0, Math.round((Date.now() - record.reportedAt) / 1000)),
  };
}

export function reportDeviceLocation(
  userId: string,
  input: DeviceLocationReportInput,
): { ok: true; data: DeviceLocationRecord } | { ok: false; error: string } {
  ensure();
  const deviceId = clampText(input.deviceId, 80);
  if (!deviceId) return { ok: false, error: '缺少 deviceId' };
  const shareEnabled = input.shareEnabled !== false;
  const lat = finiteOrNull(input.lat, -90, 90);
  const lng = finiteOrNull(input.lng, -180, 180);
  if (shareEnabled && (lat === null || lng === null)) {
    return { ok: false, error: '开启位置共享时必须提供有效的 lat/lng' };
  }
  const sourceRaw = String(input.source || 'network');
  const source: LocationSource = (['gps', 'cell', 'wifi', 'network'].includes(sourceRaw) ? sourceRaw : 'network') as LocationSource;
  const phone = clampText(input.phone, 40);
  const phoneNorm = normalizePhone(phone);
  const now = Date.now();
  const id = `dl_${randomUUID().replace(/-/g, '')}`;
  const signalDbm = input.signalDbm == null || input.signalDbm === ''
    ? null
    : Math.max(-160, Math.min(0, Math.round(Number(input.signalDbm) || 0)));
  const battery = input.battery == null || input.battery === ''
    ? null
    : Math.max(0, Math.min(100, Math.round(Number(input.battery) || 0)));
  db.prepare(`
    INSERT INTO device_location (
      id, user_id, device_id, device_name, phone, phone_norm, lat, lng, accuracy, source,
      carrier, cell_id, signal_dbm, network_type, battery, share_enabled, reported_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, device_id) DO UPDATE SET
      device_name = excluded.device_name,
      phone = CASE WHEN excluded.phone <> '' THEN excluded.phone ELSE device_location.phone END,
      phone_norm = CASE WHEN excluded.phone_norm <> '' THEN excluded.phone_norm ELSE device_location.phone_norm END,
      lat = COALESCE(excluded.lat, device_location.lat),
      lng = COALESCE(excluded.lng, device_location.lng),
      accuracy = COALESCE(excluded.accuracy, device_location.accuracy),
      source = excluded.source,
      carrier = COALESCE(excluded.carrier, device_location.carrier),
      cell_id = COALESCE(excluded.cell_id, device_location.cell_id),
      signal_dbm = COALESCE(excluded.signal_dbm, device_location.signal_dbm),
      network_type = COALESCE(excluded.network_type, device_location.network_type),
      battery = COALESCE(excluded.battery, device_location.battery),
      share_enabled = excluded.share_enabled,
      reported_at = excluded.reported_at,
      updated_at = excluded.updated_at
  `).run(
    id, userId, deviceId, clampText(input.deviceName, 80), phone, phoneNorm,
    lat, lng, finiteOrNull(input.accuracy, 0, 1_000_000), source,
    clampText(input.carrier, 40) || null, clampText(input.cellId, 120) || null,
    signalDbm, clampText(input.networkType, 40) || null, battery,
    shareEnabled ? 1 : 0, now, now, now,
  );
  const row = db.prepare('SELECT * FROM device_location WHERE user_id = ? AND device_id = ?').get(userId, deviceId);
  return { ok: true, data: rowToRecord(row) };
}

export function listMyDevices(userId: string): DeviceLocationRecord[] {
  ensure();
  const rows = db.prepare('SELECT * FROM device_location WHERE user_id = ? ORDER BY reported_at DESC LIMIT 50').all(userId) as any[];
  return rows.map(rowToRecord);
}

export function setDeviceShareEnabled(
  userId: string,
  deviceId: string,
  enabled: boolean,
): { ok: true; data: DeviceLocationRecord } | { ok: false; error: string } {
  ensure();
  const id = clampText(deviceId, 80);
  if (!id) return { ok: false, error: '缺少 deviceId' };
  const now = Date.now();
  const r = db.prepare('UPDATE device_location SET share_enabled = ?, updated_at = ? WHERE user_id = ? AND device_id = ?')
    .run(enabled ? 1 : 0, now, userId, id);
  if (r.changes === 0) return { ok: false, error: '设备不存在，请先上报一次位置' };
  const row = db.prepare('SELECT * FROM device_location WHERE user_id = ? AND device_id = ?').get(userId, id);
  return { ok: true, data: rowToRecord(row) };
}

/** 当前用户通讯录里是否存在该手机号（或该号码属于自己上报的设备） */
function viewerCanQueryPhone(viewerUserId: string, phoneNorm: string): boolean {
  if (!phoneNorm) return false;
  try {
    const own = db.prepare('SELECT 1 FROM device_location WHERE user_id = ? AND phone_norm = ? LIMIT 1')
      .get(viewerUserId, phoneNorm);
    if (own) return true;
  } catch { /* 忽略 */ }
  try {
    const { items } = contactsService.list(viewerUserId);
    return items.some((c: any) => (Array.isArray(c.phones) ? c.phones : []).some((p: string) => normalizePhone(p) === phoneNorm));
  } catch {
    return false;
  }
}

export type LookupResult =
  | { found: true; location: ReturnType<typeof publicLocation> }
  | { found: false; reason: 'invalid_phone' | 'not_contact' | 'not_shared'; message: string };

/**
 * 按手机号查找「已共享位置的设备最近一次上报」。
 * 不是号段库定位：必须对方设备端开启共享并上报过最近位置/信号。
 */
export function lookupDeviceByPhone(viewerUserId: string, rawPhone: unknown): LookupResult {
  ensure();
  const phoneNorm = normalizePhone(rawPhone);
  if (!phoneNorm || phoneNorm.length < 5) {
    return { found: false, reason: 'invalid_phone', message: '手机号格式不正确' };
  }
  if (!viewerCanQueryPhone(viewerUserId, phoneNorm)) {
    return { found: false, reason: 'not_contact', message: '仅可查询通讯录联系人或本人设备的位置' };
  }
  const row = db.prepare(`
    SELECT * FROM device_location
    WHERE phone_norm = ? AND share_enabled = 1 AND lat IS NOT NULL AND lng IS NOT NULL
    ORDER BY reported_at DESC LIMIT 1
  `).get(phoneNorm) as any;
  if (!row) {
    return { found: false, reason: 'not_shared', message: '对方未开启位置共享，或设备尚未上报最近位置' };
  }
  return { found: true, location: publicLocation(rowToRecord(row)) };
}

export function lookupDeviceById(viewerUserId: string, rawDeviceId: unknown): LookupResult {
  ensure();
  const deviceId = clampText(rawDeviceId, 80);
  if (!deviceId) return { found: false, reason: 'invalid_phone', message: '缺少 deviceId' };
  const row = db.prepare('SELECT * FROM device_location WHERE device_id = ? AND share_enabled = 1 AND lat IS NOT NULL AND lng IS NOT NULL ORDER BY reported_at DESC LIMIT 1')
    .get(deviceId) as any;
  if (!row) return { found: false, reason: 'not_shared', message: '设备未开启位置共享或尚未上报位置' };
  const phoneNorm = normalizePhone(row.phone);
  const own = String(row.user_id) === viewerUserId;
  if (!own && !viewerCanQueryPhone(viewerUserId, phoneNorm)) {
    return { found: false, reason: 'not_contact', message: '仅可查询通讯录联系人或本人设备的位置' };
  }
  return { found: true, location: publicLocation(rowToRecord(row)) };
}
