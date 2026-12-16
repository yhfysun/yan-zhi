import { v4 as uuid } from 'uuid';
import { db } from '../db.js';

export type AgentLinkAccessMode = 'read_only' | 'interactive';
export type BlackboardEntryKind = 'note' | 'fact' | 'question' | 'decision' | 'artifact' | 'result';

export interface ConversationAgentLink {
  id: string;
  conversationId: string;
  sourceAgentId: string;
  sourceName: string;
  targetAgentId: string;
  targetName: string;
  accessMode: AgentLinkAccessMode;
  createdAt: number;
  updatedAt: number;
}

export interface TeamBlackboardEntry {
  id: string;
  conversationId: string;
  taskId: string | null;
  authorAgentId: string | null;
  authorName: string;
  kind: BlackboardEntryKind;
  content: string;
  metadata: Record<string, unknown>;
  createdAt: number;
}

const ALLOWED_KINDS = new Set<BlackboardEntryKind>(['note', 'fact', 'question', 'decision', 'artifact', 'result']);

function parseObject(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function agentName(agentId: string | null | undefined): string {
  if (!agentId) return '主智能体';
  if (agentId === 'main') return '主智能体';
  const row = db.prepare('SELECT name FROM agent WHERE id = ?').get(agentId) as { name?: string } | undefined;
  return String(row?.name || agentId);
}

function conversationRow(conversationId: string, userId: string): { id: string; agent_id?: string | null } | undefined {
  return db.prepare(
    'SELECT id, agent_id FROM conversation WHERE id = ? AND user_id = ? AND deleted_at IS NULL AND archived_at IS NULL',
  ).get(conversationId, userId) as { id: string; agent_id?: string | null } | undefined;
}

function mapLink(row: any): ConversationAgentLink {
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    sourceAgentId: String(row.source_agent_id),
    sourceName: agentName(row.source_agent_id),
    targetAgentId: String(row.target_agent_id),
    targetName: agentName(row.target_agent_id),
    accessMode: row.access_mode === 'read_only' ? 'read_only' : 'interactive',
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapEntry(row: any): TeamBlackboardEntry {
  const kind = ALLOWED_KINDS.has(row.kind) ? row.kind as BlackboardEntryKind : 'note';
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    taskId: row.task_id ? String(row.task_id) : null,
    authorAgentId: row.author_agent_id ? String(row.author_agent_id) : null,
    authorName: String(row.author_name || agentName(row.author_agent_id)),
    kind,
    content: String(row.content || ''),
    metadata: parseObject(row.metadata_json),
    createdAt: Number(row.created_at),
  };
}

export function listConversationAgentLinks(userId: string, conversationId: string): ConversationAgentLink[] {
  if (!conversationRow(conversationId, userId)) throw new Error('会话不存在或不属于当前用户');
  const rows = db.prepare(
    'SELECT * FROM conversation_agent_link WHERE user_id = ? AND conversation_id = ? ORDER BY created_at ASC',
  ).all(userId, conversationId);
  return (rows as any[]).map(mapLink);
}

export function connectConversationAgents(input: {
  userId: string;
  conversationId: string;
  sourceAgentId?: string | null;
  targetAgentId: string;
  accessMode?: AgentLinkAccessMode | string;
}): ConversationAgentLink {
  const conv = conversationRow(input.conversationId, input.userId);
  if (!conv) throw new Error('会话不存在或不属于当前用户');
  const sourceAgentId = String(input.sourceAgentId || conv.agent_id || 'main').trim();
  const targetAgentId = String(input.targetAgentId || '').trim();
  if (!targetAgentId) throw new Error('targetAgentId 为必填项');
  if (sourceAgentId === targetAgentId) throw new Error('不能把智能体连接到自身');
  const target = db.prepare(
    'SELECT id FROM agent WHERE id = ? AND (user_id = ? OR is_public = 1)',
  ).get(targetAgentId, input.userId);
  if (!target) throw new Error('目标智能体不存在或无权使用');

  const accessMode: AgentLinkAccessMode = input.accessMode === 'read_only' ? 'read_only' : 'interactive';
  const now = Date.now();
  const existing = db.prepare(
    `SELECT * FROM conversation_agent_link
      WHERE conversation_id = ? AND source_agent_id = ? AND target_agent_id = ?`,
  ).get(input.conversationId, sourceAgentId, targetAgentId) as any;
  if (existing) {
    db.prepare(
      'UPDATE conversation_agent_link SET user_id = ?, access_mode = ?, updated_at = ? WHERE id = ?',
    ).run(input.userId, accessMode, now, existing.id);
  } else {
    db.prepare(
      `INSERT INTO conversation_agent_link
        (id, user_id, conversation_id, source_agent_id, target_agent_id, access_mode, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(uuid(), input.userId, input.conversationId, sourceAgentId, targetAgentId, accessMode, now, now);
  }

  if (accessMode === 'interactive') {
    db.prepare(
      `INSERT INTO conversation_team_member
        (conversation_id, agent_id, user_id, source, role_label, created_at)
       VALUES (?, ?, ?, 'agent', ?, ?)
       ON CONFLICT(conversation_id, agent_id) DO NOTHING`,
    ).run(input.conversationId, targetAgentId, input.userId, agentName(targetAgentId), now);
  }
  const row = db.prepare(
    `SELECT * FROM conversation_agent_link
      WHERE conversation_id = ? AND source_agent_id = ? AND target_agent_id = ?`,
  ).get(input.conversationId, sourceAgentId, targetAgentId);
  return mapLink(row);
}

export function disconnectConversationAgents(userId: string, conversationId: string, linkId: string): boolean {
  const row = db.prepare(
    'SELECT * FROM conversation_agent_link WHERE id = ? AND user_id = ? AND conversation_id = ?',
  ).get(linkId, userId, conversationId) as any;
  if (!row) return false;
  db.prepare('DELETE FROM conversation_agent_link WHERE id = ?').run(linkId);
  db.prepare(
    "DELETE FROM conversation_team_member WHERE conversation_id = ? AND user_id = ? AND agent_id = ? AND source = 'agent'",
  ).run(conversationId, userId, row.target_agent_id);
  return true;
}

export function listBlackboardEntries(
  userId: string,
  conversationId: string,
  opts: { limit?: number; since?: number } = {},
): TeamBlackboardEntry[] {
  if (!conversationRow(conversationId, userId)) throw new Error('会话不存在或不属于当前用户');
  const limit = Math.min(Math.max(Number(opts.limit) || 100, 1), 500);
  const since = Math.max(Number(opts.since) || 0, 0);
  const rows = since > 0
    ? db.prepare(
        `SELECT * FROM team_blackboard_entry
          WHERE user_id = ? AND conversation_id = ? AND created_at > ?
          ORDER BY created_at ASC LIMIT ?`,
      ).all(userId, conversationId, since, limit)
    : db.prepare(
        `SELECT * FROM team_blackboard_entry
          WHERE user_id = ? AND conversation_id = ?
          ORDER BY created_at ASC LIMIT ?`,
      ).all(userId, conversationId, limit);
  return (rows as any[]).map(mapEntry);
}

export function writeBlackboardEntry(input: {
  userId: string;
  conversationId: string;
  taskId?: string | null;
  authorAgentId?: string | null;
  kind?: BlackboardEntryKind | string;
  content: string;
  metadata?: Record<string, unknown>;
}): TeamBlackboardEntry {
  if (!conversationRow(input.conversationId, input.userId)) {
    throw new Error('会话不存在或不属于当前用户');
  }
  const content = String(input.content || '').trim().slice(0, 8000);
  if (!content) throw new Error('黑板内容不能为空');
  const rawKind = String(input.kind || 'note') as BlackboardEntryKind;
  const kind = ALLOWED_KINDS.has(rawKind) ? rawKind : 'note';
  const id = uuid();
  const now = Date.now();
  const authorAgentId = input.authorAgentId ? String(input.authorAgentId) : null;
  const authorName = agentName(authorAgentId);
  db.prepare(
    `INSERT INTO team_blackboard_entry
      (id, user_id, conversation_id, task_id, author_agent_id, author_name, kind, content, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.userId,
    input.conversationId,
    input.taskId || null,
    authorAgentId,
    authorName,
    kind,
    content,
    JSON.stringify(input.metadata && typeof input.metadata === 'object' ? input.metadata : {}),
    now,
  );
  return mapEntry(db.prepare('SELECT * FROM team_blackboard_entry WHERE id = ?').get(id));
}

export function deleteBlackboardEntry(userId: string, conversationId: string, entryId: string): boolean {
  const r = db.prepare(
    'DELETE FROM team_blackboard_entry WHERE id = ? AND user_id = ? AND conversation_id = ?',
  ).run(entryId, userId, conversationId);
  return Number((r as { changes?: number }).changes || 0) > 0;
}

export function formatBlackboardContext(conversationId: string, limit = 24): string {
  if (!conversationId) return '';
  let rows: any[] = [];
  try {
    rows = db.prepare(
      `SELECT * FROM team_blackboard_entry
        WHERE conversation_id = ?
        ORDER BY created_at DESC LIMIT ?`,
    ).all(conversationId, Math.min(Math.max(limit, 1), 60)) as any[];
  } catch {
    return '';
  }
  if (!rows.length) return '';
  const entries = rows.reverse().map(mapEntry);
  const lines: string[] = [
    '## 团队共享黑板',
    '以下内容是同一会话中主智能体和团队成员共享的工作记录。需要新信息时先读取，重要事实、决定、问题与产物及时写回。',
  ];
  for (const entry of entries) {
    const time = new Date(entry.createdAt).toISOString().slice(11, 19);
    lines.push(`- [${time}] [${entry.kind}] ${entry.authorName}: ${entry.content.slice(0, 800)}`);
  }
  return lines.join('\n').slice(0, 7000);
}
