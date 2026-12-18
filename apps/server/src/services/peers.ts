import { v4 as uuid } from 'uuid';
import { db } from '../db.js';

// 节点在线判定窗口：超过该时长没有心跳（ping/register）即视为离线。
// 客户端每 15s 上报一次 ping，此处留足余量。
const PEER_ONLINE_WINDOW_MS = 2 * 60 * 1000;

function expireStalePeers() {
  const threshold = now() - PEER_ONLINE_WINDOW_MS;
  db.prepare('UPDATE chat_peer SET status = 0 WHERE status = 1 AND last_seen_at < ?').run(threshold);
}

export interface PeerRegistration {
  nodeId: string;
  name: string;
  baseUrl: string;
  kind?: string;
  capabilities?: string[];
  authToken?: string;
}

export interface PeerMessageInput {
  fromPeerId: string;
  toPeerId: string;
  content?: string;
  file?: unknown;
  senderName?: string;
}

function now() {
  return Date.now();
}

function peerOwner(userId?: string): string {
  return String(userId || 'guest');
}

function ownerWhere(alias = ''): string {
  const p = alias ? `${alias}.` : '';
  return `(${p}user_id = ? OR (${p}user_id IS NULL AND ? = 'guest'))`;
}

function rowToPeer(r: any) {
  return {
    id: r.id,
    nodeId: r.node_id,
    name: r.name,
    baseUrl: r.base_url,
    kind: r.kind,
    capabilities: r.capabilities_json ? safeParse(r.capabilities_json, []) : [],
    status: !!r.status,
    lastSeenAt: r.last_seen_at,
    createdAt: r.created_at,
  };
}

function rowToMessage(r: any) {
  return {
    id: r.id,
    fromPeerId: r.from_peer_id,
    toPeerId: r.to_peer_id,
    senderName: r.sender_name,
    content: r.content,
    file: r.file_json ? safeParse(r.file_json, null) : null,
    direction: r.direction,
    createdAt: r.created_at,
  };
}

function safeParse(value: string | null | undefined, fallback: unknown) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function upsertPeer(input: PeerRegistration, userId?: string) {
  if (!input.nodeId || !input.name || !input.baseUrl) {
    throw new Error('nodeId, name, baseUrl 为必填项');
  }
  const owner = peerOwner(userId);
  const existing = db.prepare(
    `SELECT id FROM chat_peer WHERE node_id = ? AND ${ownerWhere()}`,
  ).get(input.nodeId, owner, owner) as any;
  if (!existing) {
    const foreign = db.prepare('SELECT id, user_id FROM chat_peer WHERE node_id = ?').get(input.nodeId) as any;
    if (foreign) throw new Error('节点 ID 已被其他用户占用');
  }
  const ts = now();
  if (existing) {
    db.prepare(
      `UPDATE chat_peer SET
        user_id = ?,
        name = ?,
        base_url = ?,
        kind = ?,
        capabilities_json = ?,
        auth_token = ?,
        status = 1,
        last_seen_at = ?
       WHERE node_id = ? AND ${ownerWhere()}`,
    ).run(
      owner,
      input.name,
      input.baseUrl,
      input.kind || 'client',
      JSON.stringify(input.capabilities || []),
      input.authToken || null,
      ts,
      input.nodeId,
      owner,
      owner,
    );
    const row = db.prepare(
      `SELECT * FROM chat_peer WHERE node_id = ? AND ${ownerWhere()}`,
    ).get(input.nodeId, owner, owner);
    return rowToPeer(row);
  }

  const id = uuid();
  db.prepare(
    `INSERT INTO chat_peer
      (id, user_id, node_id, name, base_url, kind, capabilities_json, auth_token, status, last_seen_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
  ).run(
    id,
    owner,
    input.nodeId,
    input.name,
    input.baseUrl,
    input.kind || 'client',
    JSON.stringify(input.capabilities || []),
    input.authToken || null,
    ts,
    ts,
  );
  const row = db.prepare('SELECT * FROM chat_peer WHERE id = ?').get(id);
  return rowToPeer(row);
}

export function listPeers(userId?: string) {
  // 下线窗口外未心跳的节点置为离线，避免僵尸节点长期显示为「在线」
  expireStalePeers();
  const owner = peerOwner(userId);
  const rows = db.prepare(
    `SELECT * FROM chat_peer WHERE status = 1 AND ${ownerWhere()} ORDER BY last_seen_at DESC`,
  ).all(owner, owner);
  return (rows as any[]).map(rowToPeer);
}

export function pingPeer(nodeId: string, userId?: string) {
  const owner = peerOwner(userId);
  const r = db.prepare(
    `UPDATE chat_peer SET status = 1, last_seen_at = ? WHERE node_id = ? AND ${ownerWhere()}`,
  ).run(now(), nodeId, owner, owner);
  if (r.changes === 0) {
    throw new Error('节点不存在，请先注册');
  }
  return rowToPeer(db.prepare(
    `SELECT * FROM chat_peer WHERE node_id = ? AND ${ownerWhere()}`,
  ).get(nodeId, owner, owner));
}

export function sendPeerMessage(input: PeerMessageInput, userId?: string) {
  if (!input.fromPeerId || !input.toPeerId) {
    throw new Error('fromPeerId 和 toPeerId 为必填项');
  }
  const owner = peerOwner(userId);
  const from = db.prepare(
    `SELECT * FROM chat_peer WHERE node_id = ? AND ${ownerWhere()}`,
  ).get(input.fromPeerId, owner, owner) as any;
  if (!from) {
    throw new Error(`发送节点未注册: ${input.fromPeerId}`);
  }
  const to = db.prepare(
    `SELECT * FROM chat_peer WHERE node_id = ? AND ${ownerWhere()}`,
  ).get(input.toPeerId, owner, owner) as any;
  if (!to) {
    throw new Error(`目标节点不存在: ${input.toPeerId}`);
  }
  const id = uuid();
  const ts = now();
  db.prepare(
    `INSERT INTO chat_message
      (id, from_peer_id, to_peer_id, sender_name, content, file_json, direction, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'incoming', ?)`,
  ).run(
    id,
    input.fromPeerId,
    input.toPeerId,
    input.senderName || from.name,
    input.content || null,
    input.file ? JSON.stringify(input.file) : null,
    ts,
  );
  return rowToMessage(db.prepare('SELECT * FROM chat_message WHERE id = ?').get(id));
}

export function pollPeerMessages(peerId: string, since = 0, limit = 100, userId?: string) {
  const owner = peerOwner(userId);
  const ownedPeer = db.prepare(
    `SELECT id FROM chat_peer WHERE node_id = ? AND ${ownerWhere()}`,
  ).get(peerId, owner, owner);
  if (!ownedPeer) return [];
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const safeSince = Math.max(Number(since) || 0, 0);
  const rows = db.prepare(
    `SELECT m.* FROM chat_message m
     JOIN chat_peer pf ON pf.node_id = m.from_peer_id
     JOIN chat_peer pt ON pt.node_id = m.to_peer_id
     WHERE (m.to_peer_id = ? OR m.from_peer_id = ?)
       AND m.created_at > ?
       AND ${ownerWhere('pf')}
       AND ${ownerWhere('pt')}
     ORDER BY m.created_at ASC
     LIMIT ?`,
  ).all(peerId, peerId, safeSince, owner, owner, owner, owner, safeLimit);
  return (rows as any[]).map((row) => ({
    ...rowToMessage(row),
    direction: row.to_peer_id === peerId ? 'incoming' : 'outgoing',
  }));
}
