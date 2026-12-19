import { v4 as uuid } from 'uuid';
import { db } from '../db.js';

export const TIME_CATEGORIES = [
  'focus-work',
  'business',
  'study',
  'chores',
  'commute',
  'rest',
] as const;

/** 内置值用于前端预设；用户自定义分类原样保存，不能再被归一成“工作”。 */
export type TimeCategory = string;
const MAX_ENTRY_MS = 24 * 60 * 60_000;
const MAX_ACTIVITY_LENGTH = 80;
const MAX_NOTE_LENGTH = 240;

let ready = false;

function ensureSchema(): void {
  if (ready) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS time_entry (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      activity TEXT NOT NULL,
      category TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      source TEXT NOT NULL DEFAULT 'manual',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_time_entry_user_start
      ON time_entry(user_id, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_time_entry_user_open
      ON time_entry(user_id, ended_at);
  `);
  ready = true;
}

export interface TimeEntry {
  id: string;
  activity: string;
  category: TimeCategory;
  note: string;
  startedAt: number;
  endedAt: number | null;
  source: 'timer' | 'manual';
  durationMs: number;
  overlapMs: number;
  createdAt: number;
  updatedAt: number;
}

interface TimeEntryRow {
  id: string;
  user_id: string;
  activity: string;
  category: string;
  note: string;
  started_at: number;
  ended_at: number | null;
  source: string;
  created_at: number;
  updated_at: number;
}

function cleanText(value: unknown, max: number): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanNote(value: unknown): string {
  return String(value ?? '').replace(/\r\n/g, '\n').trim().slice(0, MAX_NOTE_LENGTH);
}

function normalizeCategory(value: unknown): TimeCategory {
  return cleanText(value, 24) || 'focus-work';
}

function rowToEntry(row: TimeEntryRow, rangeStart: number, rangeEnd: number, now: number): TimeEntry {
  const startedAt = Number(row.started_at) || 0;
  const endedAt = row.ended_at == null ? null : Number(row.ended_at);
  const effectiveEnd = endedAt ?? now;
  const durationMs = Math.max(0, effectiveEnd - startedAt);
  const overlapMs = durationMs;
  return {
    id: row.id,
    activity: row.activity,
    category: normalizeCategory(row.category),
    note: row.note || '',
    startedAt,
    endedAt,
    source: row.source === 'timer' ? 'timer' : 'manual',
    durationMs,
    overlapMs,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

function getEntry(userId: string, id: string): TimeEntry | null {
  ensureSchema();
  const row = db.prepare('SELECT * FROM time_entry WHERE user_id = ? AND id = ?')
    .get(userId, id) as TimeEntryRow | undefined;
  if (!row) return null;
  const now = Date.now();
  return rowToEntry(row, 0, now + 1, now);
}

function listByStart(
  userId: string,
  start: number,
  end: number,
  now: number,
): TimeEntry[] {
  ensureSchema();
  const rows = db.prepare(
    `SELECT * FROM time_entry
      WHERE user_id = ?
        AND started_at >= ?
        AND started_at < ?
      ORDER BY started_at ASC`,
  ).all(userId, start, end) as TimeEntryRow[];
  return rows.map((row) => rowToEntry(row, start, end, now));
}

export function getActiveTimeEntry(userId: string, now = Date.now()): TimeEntry | null {
  ensureSchema();
  const row = db.prepare(
    `SELECT * FROM time_entry
      WHERE user_id = ? AND ended_at IS NULL
      ORDER BY started_at DESC LIMIT 1`,
  ).get(userId) as TimeEntryRow | undefined;
  if (!row) return null;
  return rowToEntry(row, 0, now + 1, now);
}

export function startTimeEntry(userId: string, input: {
  activity?: unknown;
  category?: unknown;
  note?: unknown;
  now?: number;
}): TimeEntry {
  ensureSchema();
  const now = Math.max(0, Number(input.now) || Date.now());
  const activity = cleanText(input.activity, MAX_ACTIVITY_LENGTH);
  if (!activity) throw new Error('请填写正在做什么');
  const id = uuid();
  const start = db.transaction(() => {
    db.prepare(
      `UPDATE time_entry
          SET ended_at = ?, updated_at = ?
        WHERE user_id = ? AND ended_at IS NULL`,
    ).run(now, now, userId);
    db.prepare(
      `INSERT INTO time_entry
        (id, user_id, activity, category, note, started_at, ended_at, source, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, 'timer', ?, ?)`,
    ).run(
      id,
      userId,
      activity,
      normalizeCategory(input.category),
      cleanNote(input.note),
      now,
      now,
      now,
    );
  });
  start();
  return getEntry(userId, id)!;
}

export function stopTimeEntry(userId: string, now = Date.now()): TimeEntry | null {
  ensureSchema();
  const active = getActiveTimeEntry(userId, now);
  if (!active) return null;
  const safeNow = Math.max(now, active.startedAt + 1000);
  db.prepare(
    'UPDATE time_entry SET ended_at = ?, updated_at = ? WHERE user_id = ? AND id = ? AND ended_at IS NULL',
  ).run(safeNow, safeNow, userId, active.id);
  return getEntry(userId, active.id);
}

export function createManualTimeEntry(userId: string, input: {
  activity?: unknown;
  category?: unknown;
  note?: unknown;
  startedAt?: unknown;
  endedAt?: unknown;
  durationMinutes?: unknown;
}): TimeEntry {
  ensureSchema();
  const activity = cleanText(input.activity, MAX_ACTIVITY_LENGTH);
  if (!activity) throw new Error('请填写做了什么');
  const startedAt = Number(input.startedAt);
  if (!Number.isFinite(startedAt) || startedAt <= 0) throw new Error('开始时间无效');
  let endedAt = Number(input.endedAt);
  if (!Number.isFinite(endedAt) || endedAt <= startedAt) {
    const minutes = Number(input.durationMinutes);
    if (!Number.isFinite(minutes) || minutes < 1) throw new Error('时长至少 1 分钟');
    endedAt = startedAt + Math.round(minutes * 60_000);
  }
  const duration = endedAt - startedAt;
  if (duration <= 0 || duration > MAX_ENTRY_MS) throw new Error('单条记录不能超过 24 小时');

  const id = uuid();
  const now = Date.now();
  db.prepare(
    `INSERT INTO time_entry
      (id, user_id, activity, category, note, started_at, ended_at, source, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?)`,
  ).run(
    id,
    userId,
    activity,
    normalizeCategory(input.category),
    cleanNote(input.note),
    Math.round(startedAt),
    Math.round(endedAt),
    now,
    now,
  );
  return getEntry(userId, id)!;
}

export function updateTimeEntry(userId: string, id: string, patch: {
  activity?: unknown;
  category?: unknown;
  note?: unknown;
  startedAt?: unknown;
  endedAt?: unknown;
}): TimeEntry {
  ensureSchema();
  const current = getEntry(userId, id);
  if (!current) throw new Error('时间记录不存在');
  const activity = patch.activity === undefined
    ? current.activity
    : cleanText(patch.activity, MAX_ACTIVITY_LENGTH);
  if (!activity) throw new Error('请填写做了什么');
  const category = patch.category === undefined
    ? current.category
    : normalizeCategory(patch.category);
  const note = patch.note === undefined ? current.note : cleanNote(patch.note);
  const startedAt = patch.startedAt === undefined
    ? current.startedAt
    : Number(patch.startedAt);
  if (!Number.isFinite(startedAt) || startedAt <= 0) throw new Error('开始时间无效');
  const currentEnd = current.endedAt ?? Date.now();
  const endedAt = patch.endedAt === undefined ? currentEnd : Number(patch.endedAt);
  if (endedAt !== null && (!Number.isFinite(endedAt) || endedAt <= startedAt)) {
    throw new Error('结束时间必须晚于开始时间');
  }
  if (endedAt !== null && endedAt - startedAt > MAX_ENTRY_MS) {
    throw new Error('单条记录不能超过 24 小时');
  }
  const now = Date.now();
  db.prepare(
    `UPDATE time_entry
        SET activity = ?, category = ?, note = ?, started_at = ?, ended_at = ?, updated_at = ?
      WHERE user_id = ? AND id = ?`,
  ).run(
    activity,
    category,
    note,
    Math.round(startedAt),
    endedAt == null ? null : Math.round(endedAt),
    now,
    userId,
    id,
  );
  return getEntry(userId, id)!;
}

export function deleteTimeEntry(userId: string, id: string): boolean {
  ensureSchema();
  const result = db.prepare('DELETE FROM time_entry WHERE user_id = ? AND id = ?').run(userId, id);
  return Number(result.changes || 0) > 0;
}

export interface TimeOverview {
  from: number;
  to: number;
  weekFrom: number;
  weekTo: number;
  now: number;
  active: TimeEntry | null;
  entries: TimeEntry[];
  weekEntries: TimeEntry[];
  totals: {
    dayMs: number;
    byCategory: Array<{ category: TimeCategory; ms: number }>;
  };
}

export function getTimeOverview(userId: string, input: {
  from?: unknown;
  to?: unknown;
  weekFrom?: unknown;
  weekTo?: unknown;
  now?: unknown;
}): TimeOverview {
  ensureSchema();
  const now = Math.max(0, Number(input.now) || Date.now());
  const to = Number(input.to);
  const from = Number(input.from);
  const weekTo = Number(input.weekTo) || to;
  const weekFrom = Number(input.weekFrom) || Math.min(from, weekTo - 7 * 86_400_000);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
    throw new Error('时间范围无效');
  }
  if (to - from > 2 * 86_400_000 || weekTo - weekFrom > 32 * 86_400_000) {
    throw new Error('时间范围过大');
  }
  const entries = listByStart(userId, from, to, now);
  const weekEntries = weekFrom === from && weekTo === to
    ? entries
    : listByStart(userId, weekFrom, weekTo, now);
  const active = getActiveTimeEntry(userId, now);

  const byCategory = new Map<TimeCategory, number>();
  let dayMs = 0;
  for (const entry of entries) {
    dayMs += entry.overlapMs;
    byCategory.set(entry.category, (byCategory.get(entry.category) || 0) + entry.overlapMs);
  }
  return {
    from,
    to,
    weekFrom,
    weekTo,
    now,
    active,
    entries,
    weekEntries,
    totals: {
      dayMs,
      byCategory: [...byCategory.entries()]
        .map(([category, ms]) => ({ category, ms }))
        .sort((a, b) => b.ms - a.ms),
    },
  };
}
