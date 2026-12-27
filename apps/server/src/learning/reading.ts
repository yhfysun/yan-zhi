// 阅读线：标注（划线/批注）→ 沉淀到笔记；书架与阅读进度并入学习云同步通道（2026-12-27）。
// 业务规则唯一实现在这里，路由只做参数校验。
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { createNote, type NoteItem } from '../notes/service.js';

export interface ReadingAnnotation {
  id: string;
  userId: string;
  bookId: string;
  chapterIndex: number;
  quote: string;
  note: string;
  color: string | null;
  source: string | null;
  createdAt: number;
  updatedAt: number;
}

function uid(): string {
  return `ra_${randomUUID().replace(/-/g, '')}`;
}

function normalizeColor(value: unknown): string | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw.toLowerCase() : null;
}

function rowToAnnotation(r: any): ReadingAnnotation {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    bookId: String(r.book_id),
    chapterIndex: Number(r.chapter_index) || 0,
    quote: String(r.quote || ''),
    note: String(r.note || ''),
    color: r.color ? String(r.color) : null,
    source: r.source ? String(r.source) : null,
    createdAt: Number(r.created_at) || 0,
    updatedAt: Number(r.updated_at) || 0,
  };
}

export function createAnnotation(
  userId: string,
  input: { bookId: string; chapterIndex?: number; quote: string; note?: string; color?: string | null; source?: string },
): ReadingAnnotation {
  const bookId = String(input.bookId || '').trim();
  const quote = String(input.quote || '').trim();
  if (!bookId) throw new Error('bookId 必填');
  if (!quote) throw new Error('标注原文不能为空');
  const id = uid();
  const now = Date.now();
  db.prepare(
    `INSERT INTO reading_annotation (id, user_id, book_id, chapter_index, quote, note, color, source, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id, userId, bookId, Math.max(0, Math.floor(Number(input.chapterIndex) || 0)),
    quote.slice(0, 4000), String(input.note || '').slice(0, 4000), normalizeColor(input.color),
    input.source ? String(input.source).slice(0, 60) : null, now, now,
  );
  return getAnnotation(userId, id)!;
}

export function getAnnotation(userId: string, id: string): ReadingAnnotation | null {
  const row = db.prepare('SELECT * FROM reading_annotation WHERE id = ? AND user_id = ?').get(id, userId);
  return row ? rowToAnnotation(row) : null;
}

export function listAnnotations(userId: string, bookId?: string): ReadingAnnotation[] {
  const rows = bookId
    ? db.prepare('SELECT * FROM reading_annotation WHERE user_id = ? AND book_id = ? ORDER BY chapter_index ASC, created_at ASC').all(userId, bookId)
    : db.prepare('SELECT * FROM reading_annotation WHERE user_id = ? ORDER BY updated_at DESC LIMIT 500').all(userId);
  return (rows as any[]).map(rowToAnnotation);
}

export function updateAnnotation(
  userId: string,
  id: string,
  patch: { note?: string; color?: string | null },
): ReadingAnnotation {
  const existing = getAnnotation(userId, id);
  if (!existing) throw new Error('标注不存在');
  const sets: string[] = ['updated_at = ?'];
  const args: unknown[] = [Date.now()];
  if (patch.note !== undefined) { sets.push('note = ?'); args.push(String(patch.note).slice(0, 4000)); }
  if (patch.color !== undefined) { sets.push('color = ?'); args.push(normalizeColor(patch.color)); }
  args.push(id, userId);
  db.prepare(`UPDATE reading_annotation SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(...args);
  return getAnnotation(userId, id)!;
}

export function deleteAnnotation(userId: string, id: string): void {
  const r = db.prepare('DELETE FROM reading_annotation WHERE id = ? AND user_id = ?').run(id, userId);
  if (!r.changes) throw new Error('标注不存在');
}

/** 沉淀到笔记：复用 notes/service 的 createNote（唯一实现），source 标记阅读来源 */
export function promoteAnnotationToNote(userId: string, id: string, categoryName = '阅读笔记'): { annotation: ReadingAnnotation; note: NoteItem } {
  const annotation = getAnnotation(userId, id);
  if (!annotation) throw new Error('标注不存在');
  const content = [
    annotation.note ? `> ${annotation.quote}\n\n${annotation.note}` : `> ${annotation.quote}`,
    '',
    `—— 来自《${annotation.bookId}》第 ${annotation.chapterIndex + 1} 章`,
  ].join('\n');
  const note = createNote(userId, {
    title: annotation.quote.slice(0, 40) || '阅读摘录',
    content,
    categoryName: categoryName || undefined,
    source: `reading:${annotation.bookId}`,
  });
  return { annotation, note };
}

// ── 书架/进度同步（并入学习数据云同步通道） ─────────────────────────────────

export interface ReadingState {
  bookId: string;
  title: string;
  author: string;
  language: string;
  contentKind: string;
  chapterIndex: number;
  scrollRatio: number;
  addedAt: number | null;
  updatedAt: number;
}

function rowToState(r: any): ReadingState {
  return {
    bookId: String(r.book_id),
    title: String(r.title || ''),
    author: String(r.author || ''),
    language: String(r.language || ''),
    contentKind: String(r.content_kind || 'text'),
    chapterIndex: Number(r.chapter_index) || 0,
    scrollRatio: Number(r.scroll_ratio) || 0,
    addedAt: r.added_at == null ? null : Number(r.added_at),
    updatedAt: Number(r.updated_at) || 0,
  };
}

export function listReadingStates(userId: string): ReadingState[] {
  const rows = db.prepare('SELECT * FROM reading_state WHERE user_id = ? ORDER BY updated_at DESC LIMIT 500').all(userId) as any[];
  return rows.map(rowToState);
}

export function upsertReadingState(
  userId: string,
  input: {
    bookId: string;
    title?: string;
    author?: string;
    language?: string;
    contentKind?: string;
    chapterIndex?: number;
    scrollRatio?: number;
    addedAt?: number | null;
    updatedAt?: number;
  },
): ReadingState {
  const bookId = String(input.bookId || '').trim();
  if (!bookId) throw new Error('bookId 必填');
  const now = Number(input.updatedAt) || Date.now();
  const existing = db.prepare('SELECT * FROM reading_state WHERE user_id = ? AND book_id = ?').get(userId, bookId) as any;
  if (existing && Number(existing.updated_at) > now) {
    // 以较新写入为准，避免旧设备回写覆盖新进度
    return rowToState(existing);
  }
  const scroll = Math.max(0, Math.min(1, Number(input.scrollRatio) || 0));
  db.prepare(
    `INSERT INTO reading_state (user_id, book_id, title, author, language, content_kind, chapter_index, scroll_ratio, added_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, book_id) DO UPDATE SET
       title = excluded.title, author = excluded.author, language = excluded.language,
       content_kind = excluded.content_kind, chapter_index = excluded.chapter_index,
       scroll_ratio = excluded.scroll_ratio, added_at = COALESCE(excluded.added_at, reading_state.added_at),
       updated_at = excluded.updated_at`,
  ).run(
    userId, bookId,
    String(input.title ?? existing?.title ?? ''),
    String(input.author ?? existing?.author ?? ''),
    String(input.language ?? existing?.language ?? ''),
    String(input.contentKind ?? existing?.content_kind ?? 'text'),
    Math.max(0, Math.floor(Number(input.chapterIndex ?? existing?.chapter_index ?? 0) || 0)),
    scroll,
    input.addedAt ?? existing?.added_at ?? now,
    now,
  );
  return rowToState(db.prepare('SELECT * FROM reading_state WHERE user_id = ? AND book_id = ?').get(userId, bookId));
}

export function deleteReadingState(userId: string, bookId: string): void {
  db.prepare('DELETE FROM reading_state WHERE user_id = ? AND book_id = ?').run(userId, bookId);
}

/** 批量同步（移动端/桌面端共用一个入口）：states + annotations 合并写入，返回最新全量 */
export function syncReadingState(
  userId: string,
  input: {
    states?: Array<Parameters<typeof upsertReadingState>[1]>;
    annotations?: Array<{ bookId: string; chapterIndex?: number; quote: string; note?: string; color?: string | null; source?: string }>;
  },
): { states: ReadingState[]; annotations: ReadingAnnotation[] } {
  const tx = db.transaction(() => {
    for (const s of input.states || []) {
      try { upsertReadingState(userId, s); } catch { /* 跳过坏条目 */ }
    }
    for (const a of input.annotations || []) {
      try { createAnnotation(userId, a); } catch { /* 跳过坏条目 */ }
    }
  });
  tx();
  return { states: listReadingStates(userId), annotations: listAnnotations(userId) };
}
