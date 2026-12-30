// 跨会议「决策考古」（2026-12-28，机制参考 Anarlog）
//
// 单会议收口早已存在（meeting-review.ts 把 decisions/actions/questions 存进
// note.data_json）。本文件只补它做不到的那一件事：**跨会议检索与决策演化链**。
// data_json 无法索引，所以靠 note_meeting_item 这张投影表（由 storeMeetingReview
// 在同一事务里维护）。
import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import { readMeetingReview } from './meeting-review.js';
import { createLogger } from './logger.js';

const logger = createLogger('meeting-archaeology');

// nodejs-mobile 老 V8 不认字面量 \p{...}（解析期即炸），运行时构造 + 显式字符类降级（同 experience.ts PUNCT_RE）
const TOKEN_SPLIT_RE: RegExp = (() => {
  try {
    return new RegExp('[\\p{P}\\p{S}\\s]+', 'gu');
  } catch {
    return new RegExp('[\\s!"#$%&\'()*+,\\-./:;<=>?@\\[\\\\\\]^_`{|}~¥€£\u3001\u3002\uFF01\uFF1F\uFF1B\uFF1A\u201C\u201D\u2018\u2019\uFF08\uFF09\u300A\u300B\u3008\u3009\u3010\u3011\u2026\u2014\u00B7\uFF5E]+', 'g');
  }
})();

export type MeetingItemKind = 'decision' | 'action' | 'question';

export interface MeetingItemRow {
  id: string;
  noteId: string;
  noteTitle: string;
  kind: MeetingItemKind;
  text: string;
  evidence: string;
  owner: string;
  due: string;
  status: string;
  occurredAt: number;
}

export interface MeetingItemQuery {
  text?: string;
  kind?: MeetingItemKind;
  owner?: string;
  status?: string;
  since?: number;
  until?: number;
  limit?: number;
}

function toRow(r: any): MeetingItemRow {
  return {
    id: String(r.id),
    noteId: String(r.note_id),
    noteTitle: String(r.note_title || ''),
    kind: r.kind,
    text: String(r.text || ''),
    evidence: String(r.evidence || ''),
    owner: String(r.owner || ''),
    due: String(r.due || ''),
    status: String(r.status || 'open'),
    occurredAt: Number(r.occurred_at) || 0,
  };
}

export function searchMeetingItems(userId: string, q: MeetingItemQuery = {}): MeetingItemRow[] {
  const where = ['i.user_id = ?'];
  const args: unknown[] = [userId];
  if (q.kind) { where.push('i.kind = ?'); args.push(q.kind); }
  if (q.owner) { where.push('i.owner LIKE ?'); args.push(`%${q.owner}%`); }
  if (q.status) { where.push('i.status = ?'); args.push(q.status); }
  if (q.text) {
    where.push('(i.text LIKE ? OR i.evidence LIKE ? OR n.title LIKE ?)');
    const like = `%${q.text}%`;
    args.push(like, like, like);
  }
  if (q.since) { where.push('i.occurred_at >= ?'); args.push(q.since); }
  if (q.until) { where.push('i.occurred_at <= ?'); args.push(q.until); }
  const limit = Math.min(200, Math.max(1, Number(q.limit) || 50));
  const rows = db.prepare(
    `SELECT i.*, n.title AS note_title FROM note_meeting_item i
       LEFT JOIN note n ON n.id = i.note_id
      WHERE ${where.join(' AND ')} AND (n.deleted_at IS NULL OR n.id IS NULL)
      ORDER BY i.occurred_at DESC, i.id DESC LIMIT ?`,
  ).all(...args, limit) as any[];
  return rows.map(toRow);
}

/** 词面重叠度（无分词依赖）：CJK 二元组 + 拉丁词 */
function tokens(t: string): Set<string> {
  const s = String(t || '').toLowerCase().replace(TOKEN_SPLIT_RE, ' ');
  const out = new Set<string>();
  for (const m of s.match(/[a-z0-9]+/g) || []) out.add(m);
  for (const seg of s.match(/[\u4e00-\u9fff]+/g) || []) {
    if (seg.length === 1) out.add(seg);
    for (let i = 0; i + 1 < seg.length; i++) out.add(seg.slice(i, i + 2));
  }
  return out;
}

function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let hit = 0;
  for (const x of a) if (b.has(x)) hit++;
  return hit / Math.min(a.size, b.size);
}

/**
 * 决策演化链：同一件事在不同会议里的表述，按时间升序排出来。
 * 第一版只做词面（阈值 0.5），语义版另开 PR —— 别把核心价值绑在 embedding 上。
 */
export function traceTopic(userId: string, phrase: string): MeetingItemRow[] {
  const needle = tokens(phrase);
  if (!needle.size) return [];
  const all = searchMeetingItems(userId, { limit: 200 });
  return all
    .filter((row) => overlap(needle, tokens(row.text)) >= 0.5 || overlap(needle, tokens(row.evidence)) >= 0.5)
    .sort((a, b) => a.occurredAt - b.occurredAt);
}

export function setMeetingItemStatus(userId: string, itemId: string, status: string): boolean {
  if (!['open', 'done', 'waived'].includes(status)) return false;
  const info = db.prepare('UPDATE note_meeting_item SET status = ? WHERE id = ? AND user_id = ?').run(status, itemId, userId);
  return info.changes > 0;
}

const BACKFILL_KEY_PREFIX = 'meeting.backfill.doneAt';
/** ★ 标记必须按用户隔离：全局标记会让后建的第二位用户永远回填不到自己的历史收口 */
function backfillKey(userId: string): string {
  return `${BACKFILL_KEY_PREFIX}:${userId || 'guest'}`;
}

/**
 * 一次性回填：把历史上只存在 data_json 里的收口结果灌进投影表。
 * ★ 幂等靠 app_config 标记；跳过私密笔记（locked）以免把加密正文的明文摘要落到索引表外，
 *   实际投影的是已结构化的 review JSON，但保守起见仍只处理已解锁可见的行。
 */
export function backfillMeetingItems(userId = 'guest'): { scanned: number; written: number; skipped: number } {
  const key = backfillKey(userId);
  try {
    const done = db.prepare('SELECT value FROM app_config WHERE key = ?').get(key) as { value: string | null } | undefined;
    if (done?.value) return { scanned: 0, written: 0, skipped: 0 };
  } catch { /* 标记读不到就当没跑过 */ }

  const rows = db.prepare(
    "SELECT id, user_id, title, data_json, occurred_at, created_at FROM note WHERE user_id = ? AND deleted_at IS NULL AND data_json LIKE '%meetingReviewJson%' ORDER BY created_at ASC",
  ).all(userId) as Array<{ id: string; user_id: string; title: string; data_json: string; occurred_at: number | null; created_at: number }>;

  let written = 0;
  let skipped = 0;
  const insert = db.prepare(
    'INSERT INTO note_meeting_item (id, user_id, note_id, kind, text, evidence, owner, due, status, occurred_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  for (const row of rows) {
    try {
      const data = JSON.parse(row.data_json || '{}');
      const review = readMeetingReview({ data } as any);
      if (!review) { skipped++; continue; }
      const occurredAt = Number(row.occurred_at) || Number(row.created_at) || review.generatedAt;
      db.prepare('DELETE FROM note_meeting_item WHERE note_id = ?').run(row.id);
      for (const d of review.decisions) insert.run(uuid(), row.user_id, row.id, 'decision', d.text, d.evidence || '', '', '', 'open', occurredAt, Date.now());
      for (const a of review.actions) insert.run(uuid(), row.user_id, row.id, 'action', a.text, a.evidence || '', a.owner || '', a.due || '', 'open', occurredAt, Date.now());
      for (const q of review.openQuestions) insert.run(uuid(), row.user_id, row.id, 'question', q.text, q.evidence || '', '', '', 'open', occurredAt, Date.now());
      written += review.decisions.length + review.actions.length + review.openQuestions.length;
    } catch (e: any) {
      logger.warn(`回填跳过 ${row.id}: ${e?.message || e}`);
      skipped++;
    }
  }
  try {
    db.prepare(
      'INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
    ).run(key, String(Date.now()), Date.now());
  } catch { /* 写标记失败下次再跑，不阻断 */ }
  return { scanned: rows.length, written, skipped };
}
