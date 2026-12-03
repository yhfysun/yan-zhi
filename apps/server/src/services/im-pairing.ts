import { createHash, randomBytes } from 'node:crypto';
import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import {
  ensureImAccessPolicy,
  recordImAccessDenied,
} from './im-access.js';

export type ImPairingTargetKind = 'user' | 'group';

export interface ImPairingCodeRecord {
  id: string;
  targetKind: ImPairingTargetKind;
  targetId: string;
  codePrefix: string;
  status: 'active' | 'used' | 'expired' | 'revoked' | 'exhausted';
  attempts: number;
  maxAttempts: number;
  expiresAt: number;
  createdAt: number;
  consumedAt: number | null;
  revokedAt: number | null;
}

export interface CreatedImPairingCode {
  id: string;
  code: string;
  targetKind: ImPairingTargetKind;
  targetId: string;
  expiresAt: number;
  maxAttempts: number;
}

export interface ConsumeImPairingResult {
  ok: boolean;
  reason?: string;
  reply: string;
  targetKind?: ImPairingTargetKind;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_FAILURES_PER_WINDOW = 10;
const FAILURE_WINDOW_MS = 10 * 60_000;

function cleanId(value: unknown, max = 200): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function hashCode(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

function makeCode(): string {
  const bytes = randomBytes(10);
  let code = '';
  for (let index = 0; index < 10; index += 1) {
    code += CODE_ALPHABET[bytes[index] % CODE_ALPHABET.length];
  }
  return code;
}

function requireConnector(userId: string, connectorId: string): boolean {
  return !!db.prepare(
    'SELECT id FROM im_connector WHERE id = ? AND user_id = ?',
  ).get(connectorId, userId);
}

function computedStatus(row: any, now = Date.now()): ImPairingCodeRecord['status'] {
  if (row.revoked_at) return 'revoked';
  if (row.consumed_at || row.status === 'used') return 'used';
  if (Number(row.attempts || 0) >= Number(row.max_attempts || 1)) return 'exhausted';
  if (Number(row.expires_at || 0) <= now) return 'expired';
  return 'active';
}

function rowToPairingCode(row: any, now = Date.now()): ImPairingCodeRecord {
  return {
    id: String(row.id),
    targetKind: row.target_kind === 'group' ? 'group' : 'user',
    targetId: String(row.target_id || ''),
    codePrefix: String(row.code_prefix || ''),
    status: computedStatus(row, now),
    attempts: Number(row.attempts || 0),
    maxAttempts: Number(row.max_attempts || 1),
    expiresAt: Number(row.expires_at || 0),
    createdAt: Number(row.created_at || 0),
    consumedAt: row.consumed_at ? Number(row.consumed_at) : null,
    revokedAt: row.revoked_at ? Number(row.revoked_at) : null,
  };
}

export function createImPairingCode(
  userId: string,
  connectorId: string,
  input: {
    targetKind: ImPairingTargetKind;
    targetId: string;
    ttlMs?: number;
    maxAttempts?: number;
  },
): CreatedImPairingCode {
  if (!requireConnector(userId, connectorId)) throw new Error('连接器不存在或无权访问');
  const targetKind: ImPairingTargetKind = input.targetKind === 'group' ? 'group' : 'user';
  const targetId = cleanId(input.targetId);
  if (!targetId) throw new Error('请填写配对目标 ID');
  const ttlMs = Math.min(Math.max(Number(input.ttlMs) || 10 * 60_000, 1_000), 60 * 60_000);
  const maxAttempts = Math.min(Math.max(Number(input.maxAttempts) || 5, 1), 20);
  const now = Date.now();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = `impair_${uuid()}`;
    const code = makeCode();
    try {
      db.prepare(
        `INSERT INTO im_pairing_code (
           id, user_id, connector_id, code_hash, code_prefix, target_kind, target_id,
           status, attempts, max_attempts, expires_at, consumed_at, revoked_at, last_error,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', 0, ?, ?, NULL, NULL, NULL, ?, ?)`,
      ).run(
        id,
        userId,
        connectorId,
        hashCode(code),
        code.slice(0, 4),
        targetKind,
        targetId,
        maxAttempts,
        now + ttlMs,
        now,
        now,
      );
      return {
        id,
        code,
        targetKind,
        targetId,
        expiresAt: now + ttlMs,
        maxAttempts,
      };
    } catch (error: any) {
      if (!String(error?.message || error).includes('UNIQUE')) throw error;
    }
  }
  throw new Error('配对码生成失败，请重试');
}

export function listImPairingCodes(
  userId: string,
  connectorId: string,
  limit = 20,
): ImPairingCodeRecord[] {
  if (!requireConnector(userId, connectorId)) throw new Error('连接器不存在或无权访问');
  const now = Date.now();
  return (db.prepare(
    `SELECT * FROM im_pairing_code
     WHERE user_id = ? AND connector_id = ?
     ORDER BY created_at DESC
     LIMIT ?`,
  ).all(userId, connectorId, Math.min(Math.max(limit, 1), 50)) as any[])
    .map((row) => rowToPairingCode(row, now));
}

export function revokeImPairingCode(
  userId: string,
  connectorId: string,
  id: string,
): boolean {
  const now = Date.now();
  return Number(db.prepare(
    `UPDATE im_pairing_code
     SET revoked_at = ?, status = 'revoked', updated_at = ?
     WHERE id = ? AND user_id = ? AND connector_id = ? AND status = 'active'`,
  ).run(now, now, id, userId, connectorId).changes || 0) > 0;
}

function auditFailure(input: {
  userId: string;
  connectorId: string;
  senderId: string;
  chatId: string;
  reason: string;
}): void {
  recordImAccessDenied(input);
}

function pairFailure(input: {
  userId: string;
  connectorId: string;
  senderId: string;
  chatId: string;
  reason: string;
  reply: string;
}): ConsumeImPairingResult {
  auditFailure(input);
  return { ok: false, reason: input.reason, reply: input.reply };
}

export function consumeImPairingCode(input: {
  userId: string;
  connectorId: string;
  senderId: string;
  chatId: string;
  isGroup: boolean;
  code: string;
  confirmed: boolean;
}): ConsumeImPairingResult {
  const now = Date.now();
  const code = String(input.code || '').trim().toUpperCase();
  if (!/^[A-Z2-9]{6,20}$/.test(code)) {
    return pairFailure({
      ...input,
      reason: 'pair_invalid',
      reply: '配对码无效或已失效。',
    });
  }
  const recentFailures = db.prepare(
    `SELECT COUNT(*) AS n FROM im_access_audit
     WHERE user_id = ? AND connector_id = ? AND sender_id = ?
       AND reason IN ('pair_invalid', 'pair_target_mismatch', 'pair_confirm_required', 'pair_expired', 'pair_revoked', 'pair_exhausted')
       AND created_at >= ?`,
  ).get(input.userId, input.connectorId, input.senderId, now - FAILURE_WINDOW_MS) as
    | { n?: number }
    | undefined;
  if (Number(recentFailures?.n || 0) >= MAX_FAILURES_PER_WINDOW) {
    return pairFailure({
      ...input,
      reason: 'pair_rate_limited',
      reply: '配对失败次数过多，请稍后再试。',
    });
  }

  const hash = hashCode(code);
  const row = db.prepare(
    `SELECT * FROM im_pairing_code
     WHERE user_id = ? AND connector_id = ? AND code_hash = ?
     ORDER BY created_at DESC LIMIT 1`,
  ).get(input.userId, input.connectorId, hash) as any;
  if (!row) {
    return pairFailure({
      ...input,
      reason: 'pair_invalid',
      reply: '配对码无效或已失效。',
    });
  }
  const increment = () => {
    db.prepare(
      'UPDATE im_pairing_code SET attempts = attempts + 1, updated_at = ? WHERE id = ?',
    ).run(now, row.id);
  };
  const status = computedStatus(row, now);
  if (status === 'revoked') {
    return pairFailure({ ...input, reason: 'pair_revoked', reply: '配对码已被撤销。' });
  }
  if (status === 'expired') {
    return pairFailure({ ...input, reason: 'pair_expired', reply: '配对码已过期，请重新生成。' });
  }
  if (status === 'used') {
    return pairFailure({ ...input, reason: 'pair_used', reply: '配对码已使用，不能重复配对。' });
  }
  if (status === 'exhausted') {
    return pairFailure({ ...input, reason: 'pair_exhausted', reply: '配对码失败次数已达上限。' });
  }
  const targetKind: ImPairingTargetKind = row.target_kind === 'group' ? 'group' : 'user';
  const identity = input.isGroup ? cleanId(input.chatId) : cleanId(input.senderId);
  if (targetKind !== (input.isGroup ? 'group' : 'user') || identity !== cleanId(row.target_id)) {
    increment();
    return pairFailure({
      ...input,
      reason: 'pair_target_mismatch',
      reply: '配对码不适用于当前身份或会话。',
    });
  }
  if (targetKind === 'group' && !input.confirmed) {
    increment();
    return pairFailure({
      ...input,
      reason: 'pair_confirm_required',
      reply: '群聊配对需要明确确认目标群，请在目标群发送 /pair <配对码> confirm。',
    });
  }

  const existing = ensureImAccessPolicy(input.userId, input.connectorId);
  const users = [...existing.allowedUsers];
  const groups = [...existing.allowedGroups];
  if (targetKind === 'group') {
    if (!groups.includes(identity)) groups.push(identity);
  } else if (!users.includes(identity)) {
    users.push(identity);
  }
  const tx = db.transaction(() => {
    const changed = Number(db.prepare(
      `UPDATE im_pairing_code
       SET status = 'used', consumed_at = ?, updated_at = ?
       WHERE id = ? AND status = 'active' AND attempts < max_attempts
         AND expires_at > ? AND revoked_at IS NULL`,
    ).run(now, now, row.id, now).changes || 0);
    if (!changed) throw new Error('pair_code_already_consumed');
    db.prepare(
      `UPDATE im_access_policy
       SET allowed_users_json = ?, allowed_groups_json = ?, updated_at = ?
       WHERE connector_id = ? AND user_id = ?`,
    ).run(JSON.stringify(users), JSON.stringify(groups), now, input.connectorId, input.userId);
  });
  try {
    tx();
  } catch {
    return pairFailure({
      ...input,
      reason: 'pair_used',
      reply: '配对码已使用或已失效。',
    });
  }
  return {
    ok: true,
    targetKind,
    reply: targetKind === 'group'
      ? '配对成功，当前群已加入机器人白名单。'
      : '配对成功，当前身份已加入机器人私聊白名单。',
  };
}
