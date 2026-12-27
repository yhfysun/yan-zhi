/**
 * 统一凭证保管箱（2026-12-27，Muse 融入 P1-4「用而不见」）。
 *
 * - 所有密钥用 utils/crypto.ts 的 AES-256-GCM 加密存 vault_credential.secret_enc；
 * - 列表/API/模型侧只拿凭证句柄（id）与元数据，明文永不回显、永不进模型上下文；
 * - 后端执行注入时用 useVaultCredential 解密，用完即弃；
 * - 删除即「忘掉」，并写入审计时间线。
 */
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { encrypt, decrypt } from '../utils/crypto.js';
import { recordAuditEvent } from './audit-timeline.js';

export interface VaultCredentialMeta {
  id: string;
  name: string;
  kind: string;
  meta: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

export interface VaultCredentialInput {
  name: string;
  kind?: string;
  secret: string;
  meta?: Record<string, unknown>;
}

function parseMeta(raw: unknown): Record<string, unknown> {
  try {
    const v = JSON.parse(String(raw || '{}'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function mapMeta(row: any): VaultCredentialMeta {
  return {
    id: String(row.id),
    name: String(row.name || ''),
    kind: String(row.kind || 'generic'),
    meta: parseMeta(row.meta_json),
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

export function createVaultCredential(userId: string, input: VaultCredentialInput): VaultCredentialMeta {
  const name = String(input?.name || '').trim();
  const secret = String(input?.secret || '');
  if (!name) throw new Error('凭证名称不能为空');
  if (!secret) throw new Error('凭证密钥不能为空');
  const id = `vc_${randomUUID()}`;
  const now = Date.now();
  const kind = String(input?.kind || 'generic').trim() || 'generic';
  db.prepare(
    'INSERT INTO vault_credential (id, user_id, name, kind, secret_enc, meta_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, userId, name, kind, encrypt(secret), JSON.stringify(input?.meta || {}), now, now);
  recordAuditEvent({ userId, category: 'credential', action: 'vault.create', target: name, decision: 'ok' });
  return getVaultCredentialMeta(userId, id)!;
}

export function listVaultCredentials(userId: string): VaultCredentialMeta[] {
  try {
    const rows = db.prepare(
      'SELECT id, user_id, name, kind, meta_json, created_at, updated_at FROM vault_credential WHERE user_id = ? ORDER BY updated_at DESC',
    ).all(userId) as any[];
    return rows.map(mapMeta);
  } catch {
    return [];
  }
}

export function getVaultCredentialMeta(userId: string, id: string): VaultCredentialMeta | null {
  try {
    const row = db.prepare(
      'SELECT id, user_id, name, kind, meta_json, created_at, updated_at FROM vault_credential WHERE id = ? AND user_id = ?',
    ).get(id, userId) as any;
    return row ? mapMeta(row) : null;
  } catch {
    return null;
  }
}

/**
 * 仅服务端内部使用：解密凭证供后端注入。
 * 调用方绝不可把 secret 写入模型上下文、日志或接口响应。
 */
export function decryptVaultCredential(userId: string, id: string): { meta: VaultCredentialMeta; secret: string } | null {
  try {
    const row = db.prepare('SELECT * FROM vault_credential WHERE id = ? AND user_id = ?').get(id, userId) as any;
    if (!row) return null;
    return { meta: mapMeta(row), secret: decrypt(String(row.secret_enc)) };
  } catch {
    return null;
  }
}

/** 以句柄方式使用凭证：解密交给回调，回调返回值可以是安全的响应（不含明文）。 */
export function useVaultCredential<T>(
  userId: string,
  id: string,
  fn: (secret: string, meta: VaultCredentialMeta) => T,
  opts: { target?: string } = {},
): T {
  const found = decryptVaultCredential(userId, id);
  if (!found) throw new Error('凭证不存在或无法解密');
  recordAuditEvent({
    userId,
    category: 'credential',
    action: 'vault.use',
    target: opts.target || found.meta.name,
    decision: 'ok',
  });
  return fn(found.secret, found.meta);
}

export function rotateVaultCredential(userId: string, id: string, secret: string): VaultCredentialMeta | null {
  const next = String(secret || '');
  if (!next) throw new Error('凭证密钥不能为空');
  const info = db.prepare('UPDATE vault_credential SET secret_enc = ?, updated_at = ? WHERE id = ? AND user_id = ?')
    .run(encrypt(next), Date.now(), id, userId) as { changes?: number };
  if (!Number(info?.changes || 0)) return null;
  recordAuditEvent({ userId, category: 'credential', action: 'vault.rotate', target: getVaultCredentialMeta(userId, id)?.name || id, decision: 'ok' });
  return getVaultCredentialMeta(userId, id);
}

/** 删除即「忘掉」：用户可随时撤销凭证。 */
export function deleteVaultCredential(userId: string, id: string): boolean {
  const meta = getVaultCredentialMeta(userId, id);
  if (!meta) return false;
  const info = db.prepare('DELETE FROM vault_credential WHERE id = ? AND user_id = ?').run(id, userId) as { changes?: number };
  if (Number(info?.changes || 0) > 0) {
    recordAuditEvent({ userId, category: 'credential', action: 'vault.forget', target: meta.name, decision: 'ok' });
    return true;
  }
  return false;
}
