import { db } from '../db.js';

export interface ImSessionSummary {
  conversationId: string;
  title: string;
  active: boolean;
  updatedAt: number;
  lastUsedAt: number;
}

function connectorOwner(connectorId: string): string | null {
  const row = db.prepare('SELECT user_id FROM im_connector WHERE id = ?').get(connectorId) as
    | { user_id?: string }
    | undefined;
  return row?.user_id ? String(row.user_id) : null;
}

function ownConversation(userId: string, conversationId: string): { id: string; title: string; updated_at: number } | null {
  const row = db.prepare(
    `SELECT id, title, updated_at
     FROM conversation
     WHERE id = ?
       AND user_id = ?
       AND deleted_at IS NULL
       AND archived_at IS NULL`,
  ).get(conversationId, userId) as { id?: string; title?: string; updated_at?: number } | undefined;
  return row?.id
    ? { id: String(row.id), title: String(row.title || '未命名会话'), updated_at: Number(row.updated_at || 0) }
    : null;
}

export function bindImSession(
  connectorId: string,
  externalUser: string,
  conversationId: string,
  userId?: string,
): void {
  const owner = connectorOwner(connectorId);
  if (!owner) throw new Error('连接器不存在');
  if (userId && userId !== owner) throw new Error('会话无权访问');
  if (!ownConversation(owner, conversationId)) throw new Error('会话不存在或无权访问');
  const now = Date.now();
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO im_identity_session (
         connector_id, external_user, conversation_id, last_used_at, created_at
       ) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(connector_id, external_user, conversation_id)
       DO UPDATE SET last_used_at = excluded.last_used_at`,
    ).run(connectorId, externalUser, conversationId, now, now);
    db.prepare(
      `INSERT INTO im_conversation_map (connector_id, external_user, conversation_id, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(connector_id, external_user)
       DO UPDATE SET conversation_id = excluded.conversation_id, created_at = excluded.created_at`,
    ).run(connectorId, externalUser, conversationId, now);
  });
  tx();
}

export function getCurrentImSession(
  userId: string,
  connectorId: string,
  externalUser: string,
): ImSessionSummary | null {
  const row = db.prepare(
    `SELECT m.conversation_id, c.title, c.updated_at,
            COALESCE(s.last_used_at, m.created_at) AS last_used_at
     FROM im_conversation_map m
     JOIN conversation c ON c.id = m.conversation_id
     LEFT JOIN im_identity_session s
       ON s.connector_id = m.connector_id
      AND s.external_user = m.external_user
      AND s.conversation_id = m.conversation_id
     WHERE m.connector_id = ? AND m.external_user = ?
       AND c.user_id = ?
       AND c.deleted_at IS NULL
       AND c.archived_at IS NULL`,
  ).get(connectorId, externalUser, userId) as any;
  return row ? {
    conversationId: String(row.conversation_id),
    title: String(row.title || '未命名会话'),
    active: true,
    updatedAt: Number(row.updated_at || 0),
    lastUsedAt: Number(row.last_used_at || 0),
  } : null;
}

export function listImSessions(
  userId: string,
  connectorId: string,
  externalUser: string,
  limit = 12,
): ImSessionSummary[] {
  const current = getCurrentImSession(userId, connectorId, externalUser);
  const rows = db.prepare(
    `SELECT s.conversation_id, c.title, c.updated_at, s.last_used_at
     FROM im_identity_session s
     JOIN conversation c ON c.id = s.conversation_id
     WHERE s.connector_id = ? AND s.external_user = ?
       AND c.user_id = ?
       AND c.deleted_at IS NULL
       AND c.archived_at IS NULL
     ORDER BY s.last_used_at DESC
     LIMIT ?`,
  ).all(
    connectorId,
    externalUser,
    userId,
    Math.min(Math.max(limit, 1), 30),
  ) as any[];
  const sessions = rows.map((row) => ({
    conversationId: String(row.conversation_id),
    title: String(row.title || '未命名会话'),
    active: String(row.conversation_id) === current?.conversationId,
    updatedAt: Number(row.updated_at || 0),
    lastUsedAt: Number(row.last_used_at || 0),
  }));
  if (!current || sessions.some((item) => item.conversationId === current.conversationId)) return sessions;
  return [current, ...sessions].slice(0, Math.min(Math.max(limit, 1), 30));
}

export function switchImSession(
  userId: string,
  connectorId: string,
  externalUser: string,
  target: string,
): ImSessionSummary | null {
  const owner = connectorOwner(connectorId);
  if (!owner || owner !== userId) return null;
  const sessions = listImSessions(userId, connectorId, externalUser, 30);
  const match = sessions.find((item) =>
    item.conversationId === target
    || String(sessions.indexOf(item) + 1) === target,
  );
  if (!match) return null;
  const conversation = ownConversation(userId, match.conversationId);
  if (!conversation) return null;
  const now = Date.now();
  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE im_identity_session
       SET last_used_at = ?
       WHERE connector_id = ? AND external_user = ? AND conversation_id = ?`,
    ).run(now, connectorId, externalUser, conversation.id);
    db.prepare(
      `INSERT INTO im_conversation_map (connector_id, external_user, conversation_id, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(connector_id, external_user)
       DO UPDATE SET conversation_id = excluded.conversation_id, created_at = excluded.created_at`,
    ).run(connectorId, externalUser, conversation.id, now);
  });
  tx();
  return {
    ...match,
    title: conversation.title,
    active: true,
    updatedAt: conversation.updated_at,
    lastUsedAt: now,
  };
}
