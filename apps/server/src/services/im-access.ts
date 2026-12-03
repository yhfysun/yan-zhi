import { v4 as uuid } from 'uuid';
import { db } from '../db.js';

export interface ImAccessPolicy {
  connectorId: string;
  allowedUsers: string[];
  allowedGroups: string[];
  allowedCommands: string[];
  groupRequireMention: boolean;
  updatedAt: number;
}

export interface ImAccessIdentity {
  senderId: string;
  chatId: string;
  isGroup: boolean;
  mentioned: boolean;
}

export interface ImAccessDecision {
  allowed: boolean;
  reason: 'allowed_user' | 'allowed_group' | 'user_not_allowed' | 'group_not_allowed' | 'mention_required';
}

function normalizeIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().slice(0, 200))
    .filter(Boolean))].slice(0, 500);
}

function rowToPolicy(row: any): ImAccessPolicy {
  let users: unknown = [];
  let groups: unknown = [];
  let commands: unknown = ['*'];
  try { users = JSON.parse(row.allowed_users_json || '[]'); } catch { users = []; }
  try { groups = JSON.parse(row.allowed_groups_json || '[]'); } catch { groups = []; }
  try { commands = JSON.parse(row.allowed_commands_json || '["*"]'); } catch { commands = ['*']; }
  return {
    connectorId: row.connector_id,
    allowedUsers: normalizeIds(users),
    allowedGroups: normalizeIds(groups),
    allowedCommands: normalizeIds(commands),
    groupRequireMention: row.group_require_mention !== 0,
    updatedAt: Number(row.updated_at || 0),
  };
}

function requireConnector(userId: string, connectorId: string): void {
  const row = db.prepare('SELECT id FROM im_connector WHERE id = ? AND user_id = ?').get(connectorId, userId);
  if (!row) throw new Error('连接器不存在或无权访问');
}

export function ensureImAccessPolicy(userId: string, connectorId: string): ImAccessPolicy {
  requireConnector(userId, connectorId);
  const existing = db.prepare(
    'SELECT * FROM im_access_policy WHERE connector_id = ? AND user_id = ?',
  ).get(connectorId, userId) as any;
  if (existing) return rowToPolicy(existing);

  // 兼容既有会话：只对已经建立过映射的发送者/群放行，新身份默认拒绝。
  const mapped = (db.prepare(
    'SELECT external_user FROM im_conversation_map WHERE connector_id = ?',
  ).all(connectorId) as Array<{ external_user?: string }>)
    .map((row) => String(row.external_user || '').trim())
    .filter(Boolean);
  const historicalGroups = (db.prepare(
    'SELECT DISTINCT to_user FROM im_inbound_event WHERE connector_id = ? AND to_user IS NOT NULL',
  ).all(connectorId) as Array<{ to_user?: string }>)
    .map((row) => String(row.to_user || '').trim())
    .filter(Boolean);
  const allowedUsers = [...new Set(mapped)].slice(0, 500);
  const allowedGroups = [...new Set([...mapped, ...historicalGroups])].slice(0, 500);
  const now = Date.now();
  db.prepare(
    `INSERT INTO im_access_policy (
       connector_id, user_id, allowed_users_json, allowed_groups_json, allowed_commands_json,
       group_require_mention, updated_at
     ) VALUES (?, ?, ?, ?, '["*"]', 1, ?)`,
  ).run(
    connectorId,
    userId,
    JSON.stringify(allowedUsers),
    JSON.stringify(allowedGroups),
    now,
  );
  return {
    connectorId,
    allowedUsers,
    allowedGroups,
    allowedCommands: ['*'],
    groupRequireMention: true,
    updatedAt: now,
  };
}

export function updateImAccessPolicy(
  userId: string,
  connectorId: string,
  input: {
    allowedUsers?: unknown;
    allowedGroups?: unknown;
    allowedCommands?: unknown;
    groupRequireMention?: unknown;
  },
): ImAccessPolicy {
  const existing = ensureImAccessPolicy(userId, connectorId);
  const next = {
    allowedUsers: input.allowedUsers === undefined ? existing.allowedUsers : normalizeIds(input.allowedUsers),
    allowedGroups: input.allowedGroups === undefined ? existing.allowedGroups : normalizeIds(input.allowedGroups),
    allowedCommands: input.allowedCommands === undefined
      ? existing.allowedCommands
      : normalizeIds(input.allowedCommands),
    groupRequireMention: input.groupRequireMention === undefined
      ? existing.groupRequireMention
      : !!input.groupRequireMention,
  };
  db.prepare(
    `UPDATE im_access_policy
     SET allowed_users_json = ?, allowed_groups_json = ?, allowed_commands_json = ?,
         group_require_mention = ?, updated_at = ?
     WHERE connector_id = ? AND user_id = ?`,
  ).run(
    JSON.stringify(next.allowedUsers),
    JSON.stringify(next.allowedGroups),
    JSON.stringify(next.allowedCommands),
    next.groupRequireMention ? 1 : 0,
    Date.now(),
    connectorId,
    userId,
  );
  return ensureImAccessPolicy(userId, connectorId);
}

export function evaluateImAccess(policy: ImAccessPolicy, identity: ImAccessIdentity): ImAccessDecision {
  if (identity.isGroup) {
    const groupOk = policy.allowedGroups.includes('*') || policy.allowedGroups.includes(identity.chatId);
    if (!groupOk) return { allowed: false, reason: 'group_not_allowed' };
    if (policy.groupRequireMention && !identity.mentioned) {
      return { allowed: false, reason: 'mention_required' };
    }
    return { allowed: true, reason: 'allowed_group' };
  }
  const userOk = policy.allowedUsers.includes('*') || policy.allowedUsers.includes(identity.senderId);
  return userOk
    ? { allowed: true, reason: 'allowed_user' }
    : { allowed: false, reason: 'user_not_allowed' };
}

export function evaluateImCommandAccess(
  policy: ImAccessPolicy,
  command: string,
): boolean {
  return policy.allowedCommands.includes('*') || policy.allowedCommands.includes(command);
}

export function recordImAccessDenied(input: {
  userId: string;
  connectorId: string;
  senderId: string;
  chatId: string;
  reason: string;
}): void {
  db.prepare(
    `INSERT INTO im_access_audit (
       id, connector_id, user_id, sender_id, chat_id, reason, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    uuid(),
    input.connectorId,
    input.userId,
    input.senderId.slice(0, 200),
    input.chatId.slice(0, 200),
    input.reason,
    Date.now(),
  );
}

export function listImAccessAttempts(userId: string, connectorId: string, limit = 30) {
  return (db.prepare(
    `SELECT id, sender_id, chat_id, reason, created_at
     FROM im_access_audit
     WHERE connector_id = ? AND user_id = ?
     ORDER BY created_at DESC
     LIMIT ?`,
  ).all(connectorId, userId, Math.min(Math.max(limit, 1), 100)) as any[]).map((row) => ({
    id: row.id,
    senderId: row.sender_id,
    chatId: row.chat_id,
    reason: row.reason,
    createdAt: row.created_at,
  }));
}
