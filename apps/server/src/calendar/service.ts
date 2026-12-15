// 日历核心服务：关系表 calendar_event（按 uid 隔离），纯逻辑复用 ./model.js。
// 与随手记核心化同范式：同进程 import db；重复展开/冲突/空闲/NL 全走 model.js（已单测）。
import { db } from '../db.js';
import {
  normalizeEvent, expandEvents, findConflicts as modelConflicts, findFreeSlots, parseEventText, dueReminders, dayStart, dayKey, toICS, fromICS,
} from './model.js';

const MAX_EVENTS = 5000;
let ready = false;
function ensure(): void {
  if (ready) return;
  db.exec(`CREATE TABLE IF NOT EXISTS calendar_event (
    id TEXT PRIMARY KEY, uid TEXT NOT NULL, title TEXT NOT NULL,
    start INTEGER NOT NULL, end INTEGER NOT NULL, all_day INTEGER NOT NULL DEFAULT 0,
    recur TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '#64748b',
    remind_at INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '',
    created INTEGER NOT NULL, updated INTEGER NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_cal_uid_start ON calendar_event(uid, start)');
  db.exec(`CREATE TABLE IF NOT EXISTS calendar_remind_fired (
    uid TEXT NOT NULL, event_id TEXT NOT NULL, occ TEXT NOT NULL, fired INTEGER NOT NULL,
    PRIMARY KEY (uid, event_id, occ)
  )`);
  ready = true;
}

function rowToEvent(r: any) {
  let recur: unknown = { freq: 'none' };
  try { recur = r.recur ? JSON.parse(r.recur) : { freq: 'none' }; } catch { /* ignore */ }
  return {
    id: r.id, title: r.title, start: r.start, end: r.end, allDay: !!r.all_day,
    recur, remindAt: r.remind_at, color: r.color, note: r.note,
    createdAt: r.created, updatedAt: r.updated,
  };
}
function listEvents(uid: string, minStart: number): any[] {
  ensure();
  // 取所有可能命中的事件：开始时间晚于窗口起点的重复源头也要纳入，故按 updated 全取上限内
  const rows = db.prepare('SELECT * FROM calendar_event WHERE uid = ? AND end >= ? ORDER BY start ASC LIMIT ?')
    .all(uid, minStart, MAX_EVENTS) as any[];
  return rows.map(rowToEvent);
}

function saveEvent(uid: string, ev: any): void {
  ensure();
  db.prepare(`INSERT INTO calendar_event (id, uid, title, start, end, all_day, recur, color, remind_at, note, created, updated)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET title=excluded.title, start=excluded.start, end=excluded.end,
      all_day=excluded.all_day, recur=excluded.recur, color=excluded.color, remind_at=excluded.remind_at,
      note=excluded.note, updated=excluded.updated`)
    .run(ev.id, uid, ev.title, ev.start, ev.end, ev.allDay ? 1 : 0, JSON.stringify(ev.recur), ev.color, ev.remindAt || 0, ev.note || 0, ev.createdAt, ev.updatedAt);
}

export const calendarService = {
  range(uid: string, fromTs: number, toTs: number) {
    const events = listEvents(uid, fromTs - 370 * 86400000);
    const occurrences = expandEvents(events, fromTs, toTs);
    return { events, occurrences };
  },
  // 导出 .ics（取区间内事件）
  exportIcs(uid: string, fromTs: number, toTs: number) {
    const events = listEvents(uid, fromTs).filter((e: any) => e.start <= toTs);
    return toICS(events);
  },
  // 导入 .ics 文本 → 逐条建事件（幂等：同 id 覆盖，无 id 则新建）
  importIcs(uid: string, text: string) {
    const arr = fromICS(text);
    let added = 0; const errors: string[] = [];
    for (const e of arr) { const r = calendarService.add(uid, e); if (r.ok) added++; else errors.push((r as any).error || 'bad'); }
    return { ok: true, added, total: arr.length, errors };
  },
  get(uid: string, id: string) {
    ensure();
    const r = db.prepare('SELECT * FROM calendar_event WHERE uid=? AND id=?').get(uid, id) as any;
    return r ? rowToEvent(r) : null;
  },
  add(uid: string, raw: any) {
    const v = normalizeEvent(raw);
    if (!v.ok) return v;
    ensure();
    const n = (db.prepare('SELECT COUNT(*) c FROM calendar_event WHERE uid=?').get(uid) as any).c;
    if (n >= MAX_EVENTS) return { ok: false, error: `日历已达 ${MAX_EVENTS} 条上限` };
    saveEvent(uid, v.event);
    return { ok: true, event: v.event, warnings: v.warnings };
  },
  patch(uid: string, id: string, raw: any) {
    const cur = calendarService.get(uid, id);
    if (!cur) return { ok: false, error: '事件不存在' };
    const v = normalizeEvent({ ...cur, ...raw, id: cur.id, createdAt: cur.createdAt });
    if (!v.ok) return v;
    saveEvent(uid, v.event);
    return { ok: true, event: v.event, warnings: v.warnings };
  },
  remove(uid: string, id: string) {
    ensure();
    const r = db.prepare('DELETE FROM calendar_event WHERE uid=? AND id=?').run(uid, id);
    return { ok: r.changes > 0 };
  },
  conflicts(uid: string, opts: { from?: number; to?: number } = {}) {
    const events = listEvents(uid, (opts.from || dayStart(Date.now()) - 30 * 86400000) - 370 * 86400000);
    return modelConflicts(events, opts);
  },
  freeSlots(uid: string, opts: any) {
    ensure();
    const days = Math.max(1, Math.min(60, Number(opts.days) || 7));
    const from = dayStart(opts.now || Date.now());
    const events = listEvents(uid, from - 370 * 86400000);
    const occs = expandEvents(events, from, from + days * 86400000);
    return findFreeSlots({ ...opts, busys: occs.map((o: any) => ({ start: o.start, end: o.end })) });
  },
  parse(uid: string, text: string) {
    const r = parseEventText(text);
    if (!r.ok) return r;
    return { ok: true, item: r };
  },
  // —— 供聚合提醒（reminders.ts）使用 ——
  dueReminders(uid: string, now: number) {
    ensure();
    const from = now - 36 * 3600000;
    const events = listEvents(uid, from - 370 * 86400000);
    const occs = expandEvents(events, from, now);
    const due = dueReminders(occs, now);
    const fired = new Set((db.prepare('SELECT event_id, occ FROM calendar_remind_fired WHERE uid=?').all(uid) as any[])
      .map((x) => `${x.event_id}:${x.occ}`));
    return due.filter((d: any) => !fired.has(d.id));
  },
  markFired(uid: string, items: { eventId: string; occ: string }[]) {
    ensure();
    const stmt = db.prepare('INSERT OR IGNORE INTO calendar_remind_fired (uid, event_id, occ, fired) VALUES (?,?,?,?)');
    const t = Date.now();
    for (const it of items) { try { stmt.run(uid, it.eventId, it.occ, t); } catch { /* skip */ } }
  },
};

export type { } ;
export { dayKey };
