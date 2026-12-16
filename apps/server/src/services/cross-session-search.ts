import { db } from '../db.js';

export interface CrossSessionSearchHit {
  conversationId: string;
  conversationTitle: string;
  mode: string;
  spaceId: string | null;
  spaceName: string | null;
  messageId: string;
  role: string;
  snippet: string;
  matchStart: number;
  createdAt: number;
}

function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function snippetAround(content: string, query: string, max = 180): { snippet: string; matchStart: number } {
  const normalized = String(content || '').replace(/\s+/g, ' ').trim();
  const lower = normalized.toLowerCase();
  const needle = query.toLowerCase();
  const at = lower.indexOf(needle);
  if (at < 0) return { snippet: normalized.slice(0, max), matchStart: 0 };
  const radius = Math.floor((max - needle.length) / 2);
  const start = Math.max(0, at - Math.max(0, radius));
  const end = Math.min(normalized.length, start + max);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < normalized.length ? '…' : '';
  return {
    snippet: `${prefix}${normalized.slice(start, end)}${suffix}`,
    matchStart: prefix.length + Math.max(0, at - start),
  };
}

export function searchConversationMessages(input: {
  userId: string;
  query: string;
  mode?: string;
  spaceId?: string;
  from?: number;
  to?: number;
  limit?: number;
}): CrossSessionSearchHit[] {
  const query = String(input.query || '').trim().slice(0, 120);
  if (query.length < 2) return [];
  const limit = Math.min(Math.max(Number(input.limit) || 40, 1), 100);
  const clauses = [
    'c.user_id = ?',
    'c.deleted_at IS NULL',
    'c.archived_at IS NULL',
    "m.role IN ('user','assistant')",
    "COALESCE(m.content, '') LIKE ? ESCAPE '\\'",
  ];
  const params: unknown[] = [input.userId, `%${escapeLike(query)}%`];
  if (input.mode) {
    clauses.push("(COALESCE(c.mode,'office') = ? OR instr(COALESCE(c.modes_json,''), ?) > 0)");
    params.push(input.mode, `"${input.mode}"`);
  }
  if (input.spaceId) {
    clauses.push('c.space_id = ?');
    params.push(input.spaceId);
  }
  if (Number(input.from) > 0) {
    clauses.push('m.created_at >= ?');
    params.push(Number(input.from));
  }
  if (Number(input.to) > 0) {
    clauses.push('m.created_at <= ?');
    params.push(Number(input.to));
  }
  params.push(Math.max(limit * 4, 120));

  let rows: any[] = [];
  try {
    rows = db.prepare(
      `SELECT m.id AS message_id, m.conversation_id, m.role, m.content, m.created_at,
              c.title AS conversation_title, c.mode, c.space_id,
              s.name AS space_name
         FROM message m
         JOIN conversation c ON c.id = m.conversation_id
         LEFT JOIN space s ON s.id = c.space_id
        WHERE ${clauses.join(' AND ')}
        ORDER BY m.created_at DESC
        LIMIT ?`,
    ).all(...params) as any[];
  } catch {
    // 极简环境/迁移中的旧库如果没有 archived/deleted 列，退回基础查询。
    rows = db.prepare(
      `SELECT m.id AS message_id, m.conversation_id, m.role, m.content, m.created_at,
              c.title AS conversation_title, c.mode, c.space_id,
              NULL AS space_name
         FROM message m
         JOIN conversation c ON c.id = m.conversation_id
        WHERE c.user_id = ? AND m.role IN ('user','assistant')
          AND COALESCE(m.content, '') LIKE ? ESCAPE '\\'
        ORDER BY m.created_at DESC
        LIMIT ?`,
    ).all(input.userId, `%${escapeLike(query)}%`, Math.max(limit * 4, 120)) as any[];
  }

  const perConversation = new Map<string, number>();
  const out: CrossSessionSearchHit[] = [];
  for (const row of rows) {
    const conversationId = String(row.conversation_id || '');
    if (!conversationId) continue;
    const count = perConversation.get(conversationId) || 0;
    if (count >= 4) continue;
    perConversation.set(conversationId, count + 1);
    const formatted = snippetAround(String(row.content || ''), query);
    out.push({
      conversationId,
      conversationTitle: String(row.conversation_title || '未命名任务'),
      mode: String(row.mode || 'office'),
      spaceId: row.space_id ? String(row.space_id) : null,
      spaceName: row.space_name ? String(row.space_name) : null,
      messageId: String(row.message_id),
      role: String(row.role),
      snippet: formatted.snippet,
      matchStart: formatted.matchStart,
      createdAt: Number(row.created_at || 0),
    });
    if (out.length >= limit) break;
  }
  return out;
}
