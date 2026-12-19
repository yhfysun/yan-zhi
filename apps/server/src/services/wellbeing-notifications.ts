import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import { chatViaRow } from './llm-call.js';
import { findDefaultModel } from './memory-llm.js';

const PREF_PREFIX = 'wellbeing_preferences:';
const MAX_NOTIFICATIONS = 200;

let ready = false;

function ensureSchema(): void {
  if (ready) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_notification (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      at INTEGER NOT NULL,
      read_at INTEGER,
      action_route TEXT NOT NULL DEFAULT '',
      action_query_json TEXT NOT NULL DEFAULT '{}',
      dedupe_key TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_app_notification_user_at
      ON app_notification(user_id, at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_app_notification_dedupe
      ON app_notification(user_id, dedupe_key);
  `);
  ready = true;
}

export type AppNotificationKind = 'weather' | 'break' | 'system';

export interface AppNotification {
  id: string;
  kind: AppNotificationKind;
  title: string;
  body: string;
  at: number;
  readAt: number | null;
  actionRoute: string;
  actionQuery: Record<string, string>;
  metadata: Record<string, unknown>;
}

export interface WellbeingPreferences {
  enabled: boolean;
  remindAfterMinutes: number;
  breakMinutes: number;
  aiVariety: boolean;
  timeCategories: Array<{ key: string; label: string; color: string }>;
}

interface NotificationInput {
  kind: AppNotificationKind;
  title: string;
  body: string;
  at?: number;
  actionRoute?: string;
  actionQuery?: Record<string, string>;
  dedupeKey: string;
  metadata?: Record<string, unknown>;
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || !value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function normalizeTimeCategories(value: unknown): Array<{ key: string; label: string; color: string }> {
  if (!Array.isArray(value)) return [];
  const out: Array<{ key: string; label: string; color: string }> = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const label = String(raw.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 16);
    const key = String(raw.key ?? label).replace(/\s+/g, ' ').trim().slice(0, 24);
    if (!key || !label || seen.has(key)) continue;
    seen.add(key);
    const color = /^#[0-9a-f]{6}$/i.test(String(raw.color || ''))
      ? String(raw.color)
      : '#5b6bdb';
    out.push({ key, label, color });
    if (out.length >= 24) break;
  }
  return out;
}

function rowToNotification(row: any): AppNotification {
  const actionQuery = parseJson<Record<string, unknown>>(row.action_query_json, {});
  const safeQuery: Record<string, string> = {};
  for (const [key, value] of Object.entries(actionQuery)) {
    if (value == null) continue;
    safeQuery[key] = String(value);
  }
  return {
    id: row.id,
    kind: row.kind === 'weather' || row.kind === 'break' ? row.kind : 'system',
    title: row.title,
    body: row.body,
    at: Number(row.at) || 0,
    readAt: row.read_at == null ? null : Number(row.read_at),
    actionRoute: row.action_route || '',
    actionQuery: safeQuery,
    metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
  };
}

function pruneNotifications(userId: string): void {
  try {
    db.prepare(
      `DELETE FROM app_notification
        WHERE user_id = ? AND id NOT IN (
          SELECT id FROM app_notification
           WHERE user_id = ?
           ORDER BY at DESC
           LIMIT ?
        )`,
    ).run(userId, userId, MAX_NOTIFICATIONS);
  } catch { /* 清理失败不影响写入 */ }
}

export function createAppNotification(
  userId: string,
  input: NotificationInput,
): AppNotification | null {
  ensureSchema();
  const id = uuid();
  const at = Math.max(0, Number(input.at) || Date.now());
  const result = db.prepare(
    `INSERT OR IGNORE INTO app_notification
      (id, user_id, kind, title, body, at, read_at, action_route, action_query_json, dedupe_key, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
  ).run(
    id,
    userId,
    input.kind,
    String(input.title || '').trim().slice(0, 80),
    String(input.body || '').trim().slice(0, 600),
    at,
    String(input.actionRoute || '').slice(0, 240),
    JSON.stringify(input.actionQuery || {}),
    String(input.dedupeKey || id).slice(0, 240),
    JSON.stringify(input.metadata || {}),
  );
  if (!result.changes) return null;
  pruneNotifications(userId);
  return getAppNotification(userId, id);
}

export function getAppNotification(userId: string, id: string): AppNotification | null {
  ensureSchema();
  const row = db.prepare('SELECT * FROM app_notification WHERE user_id = ? AND id = ?')
    .get(userId, id) as any;
  return row ? rowToNotification(row) : null;
}

export function listAppNotifications(userId: string, limit = 30): AppNotification[] {
  ensureSchema();
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 30));
  const rows = db.prepare(
    'SELECT * FROM app_notification WHERE user_id = ? ORDER BY at DESC LIMIT ?',
  ).all(userId, safeLimit) as any[];
  return rows.map(rowToNotification);
}

export function countUnreadAppNotifications(userId: string): number {
  ensureSchema();
  const row = db.prepare(
    'SELECT COUNT(*) AS c FROM app_notification WHERE user_id = ? AND read_at IS NULL',
  ).get(userId) as { c: number } | undefined;
  return Number(row?.c || 0);
}

export function markAppNotificationRead(userId: string, id: string, now = Date.now()): boolean {
  ensureSchema();
  const result = db.prepare(
    'UPDATE app_notification SET read_at = COALESCE(read_at, ?) WHERE user_id = ? AND id = ?',
  ).run(now, userId, id);
  return Number(result.changes || 0) > 0;
}

export function markAllAppNotificationsRead(userId: string, now = Date.now()): number {
  ensureSchema();
  const result = db.prepare(
    'UPDATE app_notification SET read_at = ? WHERE user_id = ? AND read_at IS NULL',
  ).run(now, userId);
  return Number(result.changes || 0);
}

export function getWellbeingPreferences(userId: string): WellbeingPreferences {
  const fallback: WellbeingPreferences = {
    enabled: true,
    remindAfterMinutes: 55,
    breakMinutes: 5,
    aiVariety: false,
    timeCategories: [],
  };
  try {
    const row = db.prepare('SELECT value FROM app_config WHERE key = ?')
      .get(PREF_PREFIX + userId) as { value?: string } | undefined;
    const parsed = parseJson<Record<string, unknown>>(row?.value, {});
    return {
      enabled: parsed.enabled !== false,
      remindAfterMinutes: clampInt(parsed.remindAfterMinutes, fallback.remindAfterMinutes, 20, 180),
      breakMinutes: clampInt(parsed.breakMinutes, fallback.breakMinutes, 3, 30),
      aiVariety: parsed.aiVariety === true,
      timeCategories: normalizeTimeCategories(parsed.timeCategories),
    };
  } catch {
    return fallback;
  }
}

export function saveWellbeingPreferences(
  userId: string,
  patch: Partial<WellbeingPreferences>,
): WellbeingPreferences {
  const current = getWellbeingPreferences(userId);
  const next: WellbeingPreferences = {
    enabled: patch.enabled === undefined ? current.enabled : !!patch.enabled,
    remindAfterMinutes: patch.remindAfterMinutes === undefined
      ? current.remindAfterMinutes
      : clampInt(patch.remindAfterMinutes, current.remindAfterMinutes, 20, 180),
    breakMinutes: patch.breakMinutes === undefined
      ? current.breakMinutes
      : clampInt(patch.breakMinutes, current.breakMinutes, 3, 30),
    aiVariety: patch.aiVariety === undefined ? current.aiVariety : !!patch.aiVariety,
    timeCategories: patch.timeCategories === undefined
      ? current.timeCategories
      : normalizeTimeCategories(patch.timeCategories),
  };
  db.prepare(
    `INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(PREF_PREFIX + userId, JSON.stringify(next), Date.now());
  return next;
}

const FIXED_BREAK_MESSAGES = [
  (minutes: number) => `已经连续用了 ${minutes} 分钟。站起来走两分钟，看看远处。`,
  (minutes: number) => `连续专注 ${minutes} 分钟了。喝口水，活动一下肩颈。`,
  (minutes: number) => `这一轮已经 ${minutes} 分钟。先停下来休息五分钟，再继续。`,
  (minutes: number) => `你已经在言智里忙了 ${minutes} 分钟。离开屏幕，放松一下眼睛。`,
  (minutes: number) => `连续使用 ${minutes} 分钟。把下一件事放一放，先休息一会儿。`,
  (minutes: number) => `已经用了 ${minutes} 分钟。起身伸个懒腰，让注意力缓一缓。`,
];

function hashText(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function cleanAiMessage(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, '')
    .replace(/^["'“”‘’\s]+|["'“”‘’\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 100);
}

async function generateBreakMessage(
  userId: string,
  minutes: number,
  fallback: string,
): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const model = findDefaultModel(userId);
    if (!model) return fallback;
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), 7000);
    const result = await chatViaRow(
      model,
      [
        {
          role: 'system',
          content: '你负责提醒用户休息。只输出一句自然、简短、克制的中文，20 到 45 字。不要夸张、不要鸡汤、不要表情符号、不要引号。',
        },
        {
          role: 'user',
          content: `用户已经连续使用言智 ${minutes} 分钟。提醒其起身、喝水、看远处或短暂放松，换一种自然说法。`,
        },
      ],
      { maxTokens: 80, signal: controller.signal },
    );
    const text = cleanAiMessage(result.content || '');
    return text.length >= 10 ? text : fallback;
  } catch {
    return fallback;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface BreakReminderInput {
  sessionId?: unknown;
  cycle?: unknown;
  activeMinutes?: unknown;
}

export async function createBreakReminder(
  userId: string,
  input: BreakReminderInput,
): Promise<AppNotification | null> {
  ensureSchema();
  const prefs = getWellbeingPreferences(userId);
  if (!prefs.enabled) return null;

  const sessionId = String(input.sessionId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || 'session';
  const cycle = clampInt(input.cycle, 0, 0, 1_000_000);
  const activeMinutes = clampInt(
    input.activeMinutes,
    prefs.remindAfterMinutes,
    20,
    300,
  );
  const dedupeKey = `break:${sessionId}:${cycle}`;
  const existing = db.prepare(
    'SELECT * FROM app_notification WHERE user_id = ? AND dedupe_key = ?',
  ).get(userId, dedupeKey) as any;
  if (existing) return null;

  const now = Date.now();
  const recent = db.prepare(
    `SELECT at FROM app_notification
      WHERE user_id = ? AND kind = 'break' AND at > ?
      ORDER BY at DESC LIMIT 1`,
  ).get(userId, now - Math.max(5, Math.round(prefs.remindAfterMinutes * 0.75)) * 60_000) as
    { at: number } | undefined;
  if (recent) return null;

  const pool = FIXED_BREAK_MESSAGES;
  const fallback = pool[hashText(`${sessionId}:${cycle}:${activeMinutes}`) % pool.length](activeMinutes);
  const message = prefs.aiVariety
    ? await generateBreakMessage(userId, activeMinutes, fallback)
    : fallback;
  return createAppNotification(userId, {
    kind: 'break',
    title: '该休息一下了',
    body: message,
    at: now,
    actionRoute: '/efficiency',
    actionQuery: { tab: 'time' },
    dedupeKey,
    metadata: { sessionId, cycle, activeMinutes, ai: message !== fallback },
  });
}
