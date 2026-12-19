import { randomUUID } from 'node:crypto';
import { db, decrypt, encrypt } from '../../host-bridge.js';

export type CncDeviceAdapter =
  | 'octoprint'
  | 'moonraker'
  | 'prusalink'
  | 'grbl'
  | 'bambu-connect'
  | 'local-export';

export const CNC_DEVICE_ADAPTERS: readonly CncDeviceAdapter[] = [
  'octoprint',
  'moonraker',
  'prusalink',
  'grbl',
  'bambu-connect',
  'local-export',
] as const;

export interface CncDevicePublic {
  id: string;
  name: string;
  adapter: CncDeviceAdapter;
  endpoint: string;
  config: Record<string, unknown>;
  hasSecret: boolean;
  createdAt: number;
  updatedAt: number;
  lastStatus: 'unknown' | 'online' | 'offline' | 'attention';
  lastSeenAt: number | null;
  lastMessage: string;
}

export interface CncDeviceInternal extends CncDevicePublic {
  secret: string;
}

export interface CncDeviceInput {
  name?: unknown;
  adapter?: unknown;
  endpoint?: unknown;
  config?: unknown;
  secret?: unknown;
  clearSecret?: unknown;
}

interface DeviceRow {
  id: string;
  user_id: string;
  name: string;
  adapter: string;
  endpoint: string;
  config_json: string;
  secret_enc: string;
  created_at: number;
  updated_at: number;
  last_status: string;
  last_seen_at: number | null;
  last_message: string;
}

export function ensureCncDeviceTable(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cnc_device (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      adapter TEXT NOT NULL,
      endpoint TEXT NOT NULL DEFAULT '',
      config_json TEXT NOT NULL DEFAULT '{}',
      secret_enc TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      last_status TEXT NOT NULL DEFAULT 'unknown',
      last_seen_at INTEGER,
      last_message TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_cnc_device_user ON cnc_device(user_id, updated_at DESC);
  `);
}

function parseConfig(raw: unknown): Record<string, unknown> {
  if (typeof raw === 'string') {
    try {
      return parseConfig(JSON.parse(raw));
    } catch {
      return {};
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^[a-zA-Z0-9_-]{1,40}$/.test(key)) continue;
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
      out[key] = typeof value === 'string' ? value.slice(0, 1024) : value;
    }
  }
  return out;
}

function normalizeEndpoint(adapter: CncDeviceAdapter, raw: unknown): { ok: true; endpoint: string } | { ok: false; message: string } {
  const endpoint = String(raw ?? '').trim();
  if (/[\u0000-\u001f\u007f]/.test(endpoint) || endpoint.length > 1024) {
    return { ok: false, message: '设备地址为空、过长或包含控制字符' };
  }
  if (adapter === 'bambu-connect' || adapter === 'local-export') {
    return { ok: true, endpoint: endpoint || (adapter === 'bambu-connect' ? 'bambu-connect://import-file' : 'local') };
  }
  if (adapter === 'grbl') {
    if (/^serial:[^\s]+$/i.test(endpoint) || /^tcp:[^\s:]+:\d{1,5}$/i.test(endpoint)) {
      return { ok: true, endpoint };
    }
    return { ok: false, message: 'GRBL 地址应为 serial:COM3 或 tcp:主机:端口' };
  }
  try {
    const url = new URL(endpoint);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      return { ok: false, message: 'HTTP 设备地址仅支持不含账号密码的 http:// 或 https://' };
    }
    if (url.hostname === '169.254.169.254' || /^fe80:/i.test(url.hostname)) {
      return { ok: false, message: '不允许连接元数据或链路本地地址' };
    }
    url.hash = '';
    return { ok: true, endpoint: url.toString().replace(/\/$/, '') };
  } catch {
    return { ok: false, message: '设备地址不是合法 URL' };
  }
}

function normalizeName(raw: unknown): { ok: true; name: string } | { ok: false; message: string } {
  const name = String(raw ?? '').trim();
  if (!name || name.length > 64 || /[\u0000-\u001f\u007f]/.test(name)) {
    return { ok: false, message: '设备名称需为 1-64 个字符，且不含控制字符' };
  }
  return { ok: true, name };
}

function normalizeAdapter(raw: unknown): CncDeviceAdapter | null {
  return CNC_DEVICE_ADAPTERS.includes(raw as CncDeviceAdapter) ? raw as CncDeviceAdapter : null;
}

function rowToInternal(row: DeviceRow): CncDeviceInternal {
  let secret = '';
  if (row.secret_enc) {
    try {
      secret = decrypt(row.secret_enc);
    } catch {
      secret = '';
    }
  }
  return {
    id: row.id,
    name: row.name,
    adapter: row.adapter as CncDeviceAdapter,
    endpoint: row.endpoint,
    config: parseConfig(row.config_json),
    hasSecret: !!row.secret_enc,
    secret,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastStatus: ['online', 'offline', 'attention'].includes(row.last_status)
      ? row.last_status as CncDevicePublic['lastStatus']
      : 'unknown',
    lastSeenAt: row.last_seen_at,
    lastMessage: row.last_message || '',
  };
}

function toPublic(device: CncDeviceInternal): CncDevicePublic {
  const { secret: _secret, ...rest } = device;
  return rest;
}

export function listCncDevices(userId: string): CncDevicePublic[] {
  ensureCncDeviceTable();
  const rows = db.prepare(
    'SELECT * FROM cnc_device WHERE user_id = ? ORDER BY updated_at DESC',
  ).all(userId) as DeviceRow[];
  return rows.map((row) => toPublic(rowToInternal(row)));
}

export function getCncDevice(userId: string, id: string): CncDeviceInternal | null {
  ensureCncDeviceTable();
  if (!/^[a-zA-Z0-9_-]{6,64}$/.test(id)) return null;
  const row = db.prepare('SELECT * FROM cnc_device WHERE id = ? AND user_id = ?').get(id, userId) as DeviceRow | undefined;
  if (!row) return null;
  try {
    return rowToInternal(row);
  } catch {
    return null;
  }
}

export function saveCncDevice(
  userId: string,
  input: CncDeviceInput,
  existingId?: string,
): { ok: true; device: CncDevicePublic } | { ok: false; message: string } {
  ensureCncDeviceTable();
  const existing = existingId ? getCncDevice(userId, existingId) : null;
  if (existingId && !existing) return { ok: false, message: '设备不存在或不属于当前用户' };

  const adapter = normalizeAdapter(input.adapter ?? existing?.adapter);
  if (!adapter) return { ok: false, message: '不支持的设备适配器' };
  const nameResult = normalizeName(input.name ?? existing?.name);
  if (!nameResult.ok) return nameResult;
  const endpointResult = normalizeEndpoint(adapter, input.endpoint ?? existing?.endpoint);
  if (!endpointResult.ok) return endpointResult;

  const config = input.config === undefined ? (existing?.config ?? {}) : parseConfig(input.config);
  const clearSecret = input.clearSecret === true;
  const providedSecret = typeof input.secret === 'string' ? input.secret : '';
  if (existing?.hasSecret && !existing.secret && !providedSecret && !clearSecret) {
    return { ok: false, message: '已有凭据无法解密，请重新填写凭据' };
  }
  const secret = clearSecret ? '' : (providedSecret || existing?.secret || '');
  const secretEnc = secret ? encrypt(secret) : '';

  const now = Date.now();
  const id = existing?.id || `cnc_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
  if (existing) {
    db.prepare(`
      UPDATE cnc_device
      SET name = ?, adapter = ?, endpoint = ?, config_json = ?, secret_enc = ?, updated_at = ?
      WHERE id = ? AND user_id = ?
    `).run(nameResult.name, adapter, endpointResult.endpoint, JSON.stringify(config), secretEnc, now, id, userId);
  } else {
    db.prepare(`
      INSERT INTO cnc_device
        (id, user_id, name, adapter, endpoint, config_json, secret_enc, created_at, updated_at, last_status, last_seen_at, last_message)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', NULL, '')
    `).run(id, userId, nameResult.name, adapter, endpointResult.endpoint, JSON.stringify(config), secretEnc, now, now);
  }
  const saved = getCncDevice(userId, id);
  if (!saved) return { ok: false, message: '设备保存后读取失败' };
  return { ok: true, device: toPublic(saved) };
}

export function deleteCncDevice(userId: string, id: string): boolean {
  ensureCncDeviceTable();
  const result = db.prepare('DELETE FROM cnc_device WHERE id = ? AND user_id = ?').run(id, userId);
  return Number(result.changes || 0) > 0;
}

export function updateCncDeviceRuntime(
  userId: string,
  id: string,
  status: CncDevicePublic['lastStatus'],
  message: string,
): void {
  ensureCncDeviceTable();
  const now = Date.now();
  db.prepare(`
    UPDATE cnc_device
    SET last_status = ?, last_seen_at = ?, last_message = ?, updated_at = updated_at
    WHERE id = ? AND user_id = ?
  `).run(status, status === 'online' ? now : null, String(message || '').slice(0, 500), id, userId);
}
