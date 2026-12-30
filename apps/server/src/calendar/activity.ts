// 日历活动聚合 · 按「任务分类」组织当天干了啥（2026-12-29）。
// 口径：用户自己设的任务 + 通过应用实际干的事（含学习）；粒度到「一件事」，
// 不拆每条消息、不列每个单词。展示单位是任务分类（conversation.task_type → task_type.label），
// 而不是「一次会话 = 一条」。全部按 user_id/uid 隔离，只读。
import { db } from '../db.js';
import { expandEvents } from './model.js';

export type ActivityRefType =
  | 'conversation' | 'note' | 'scheduled-task' | 'calendar-event' | 'learning' | 'file';

export interface ActivityItem {
  id: string;
  title: string;
  time: number;
  ref: { type: ActivityRefType; id: string };
}

export interface ActivityGroup {
  category: string;
  label: string;
  count: number;
  items: ActivityItem[];
}

export interface DayActivity {
  day: string;
  groups: ActivityGroup[];
  total: number;
}

export interface RawActivity {
  day: string;
  category: string;
  label: string;
  title: string;
  time: number;
  ref: ActivityItem['ref'];
}

export const MAX_GROUPS_PER_DAY = 8;
export const MAX_ITEMS_PER_GROUP = 4;
export const MAX_ITEMS_PER_DAY = 30;
const CATEGORY_ORDER = ['schedule', 'automation', 'artifacts', 'learning'];

export function dayKey(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function clipText(text: unknown, max = 60): string {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s || '（未命名）';
}

/** 纯聚合：把扁平活动按「任务分类」分组，限制每天组数/每组条数，保证 hover 轻且不啰嗦。 */
export function groupActivitiesByDay(rows: RawActivity[]): Record<string, DayActivity> {
  const byDay = new Map<string, Map<string, RawActivity[]>>();
  for (const r of rows) {
    let cats = byDay.get(r.day);
    if (!cats) { cats = new Map(); byDay.set(r.day, cats); }
    const arr = cats.get(r.category) || [];
    arr.push(r);
    cats.set(r.category, arr);
  }
  const out: Record<string, DayActivity> = {};
  for (const [day, cats] of byDay) {
    const groups: ActivityGroup[] = [];
    let total = 0;
    for (const [category, arr] of cats) {
      arr.sort((a, b) => a.time - b.time);
      total += arr.length;
      groups.push({
        category,
        label: arr[0]?.label || category,
        count: arr.length,
        items: arr.slice(0, MAX_ITEMS_PER_GROUP).map((x) => ({
          id: `${x.ref.type}:${x.ref.id}:${x.time}`,
          title: clipText(x.title),
          time: x.time,
          ref: x.ref,
        })),
      });
    }
    // 固定类按既定顺序在前，其余任务分类按条目数降序；总组数与总条数同时封顶
    groups.sort((a, b) => {
      const ia = CATEGORY_ORDER.indexOf(a.category);
      const ib = CATEGORY_ORDER.indexOf(b.category);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return b.count - a.count || a.label.localeCompare(b.label, 'zh-CN');
    });
    let left = MAX_ITEMS_PER_DAY;
    const kept: ActivityGroup[] = [];
    for (const g of groups.slice(0, MAX_GROUPS_PER_DAY)) {
      if (left <= 0) break;
      const items = g.items.slice(0, left);
      left -= items.length;
      kept.push({ ...g, items });
    }
    out[day] = { day, groups: kept, total };
  }
  return out;
}

function query(uid: string, from: number, to: number): RawActivity[] {
  const rows: RawActivity[] = [];
  const push = (ts: number, category: string, label: string, title: string, type: ActivityRefType, id: string) => {
    if (!Number.isFinite(ts) || ts < from || ts >= to) return;
    rows.push({ day: dayKey(ts), category, label, title, time: ts, ref: { type, id } });
  };
  const inWin = (ts: unknown): ts is number => typeof ts === 'number' && Number.isFinite(ts) && ts >= from && ts < to;

  // 任务分类字典（内置 + 用户自建），用于把 conversation.task_type 翻成中文名
  const typeLabels = new Map<string, string>();
  try {
    const tt = db.prepare('SELECT key, label FROM task_type WHERE enabled = 1').all() as Array<{ key: string; label: string }>;
    for (const t of tt) typeLabels.set(t.key, t.label);
  } catch { /* 老库无 task_type 时降级通用 */ }
  const taskCategory = (key: unknown): { category: string; label: string } => {
    const k = String(key || '').trim();
    if (k && k !== 'general' && k !== 'parent') return { category: `task:${k}`, label: typeLabels.get(k) || k };
    return { category: 'task:general', label: '通用任务' };
  };

  // ① 日程事件（复用重复展开逻辑，与 /calendar/range 同源）
  try {
    const evRows = db.prepare('SELECT * FROM calendar_event WHERE uid = ? AND end >= ? AND start < ? ORDER BY start ASC LIMIT 5000')
      .all(uid, from - 366 * 86400000, to) as any[];
    const events = evRows.map((r) => ({
      id: r.id, title: r.title, start: r.start, end: r.end, allDay: !!r.all_day,
      recur: r.recur ? (() => { try { return JSON.parse(r.recur); } catch { return { freq: 'none' }; } })() : { freq: 'none' },
    }));
    for (const o of expandEvents(events, from, to)) push(o.start, 'schedule', '日程安排', o.title, 'calendar-event', o.eventId || o.id);
  } catch { /* 表不存在不阻塞 */ }

  // ② 用户设置的任务：笔记计划 + 结构化任务计划
  try {
    const plans = db.prepare(`SELECT id, title, plan_at FROM note
      WHERE user_id = ? AND deleted_at IS NULL AND kind = 'plan' AND plan_at >= ? AND plan_at < ?`)
      .all(uid, from, to) as any[];
    for (const p of plans) push(p.plan_at, 'schedule', '日程安排', p.title, 'note', p.id);
    const items = db.prepare(`SELECT id, title, due_at FROM note_task_plan WHERE user_id = ? AND due_at >= ? AND due_at < ?`)
      .all(uid, from, to) as any[];
    for (const p of items) push(p.due_at, 'schedule', '日程安排', p.title, 'note', p.id);
  } catch { /* 老库缺表降级 */ }

  // ③ 定时任务：实际执行与下次计划都标出（标题带前后缀，不会误认成已完成）
  const conversations = new Map<string, any>();
  try {
    const tasks = db.prepare(`SELECT id, name, next_run_at, last_run_at FROM scheduled_task
      WHERE user_id = ? AND ((next_run_at >= ? AND next_run_at < ?) OR (last_run_at >= ? AND last_run_at < ?))`)
      .all(uid, from, to, from, to) as any[];
    for (const t of tasks) {
      if (inWin(t.last_run_at)) push(t.last_run_at, 'automation', '定时任务', `已执行 · ${t.name}`, 'scheduled-task', t.id);
      if (inWin(t.next_run_at)) push(t.next_run_at, 'automation', '定时任务', `计划 · ${t.name}`, 'scheduled-task', t.id);
    }
  } catch { /* 降级 */ }

  // ④ 通过应用实际做的 AI 任务：按 conversation.task_type 归入任务分类（不是一会话一条平铺）
  try {
    const convs = db.prepare(`SELECT id, title, task_type, created_at, updated_at, deleted_at FROM conversation
      WHERE user_id = ? AND ((created_at >= ? AND created_at < ?) OR (updated_at >= ? AND updated_at < ?))
      ORDER BY created_at ASC LIMIT 2000`).all(uid, from, to, from, to) as any[];
    for (const c of convs) {
      if (c.deleted_at) continue;
      conversations.set(c.id, c);
      const ts = inWin(c.created_at) ? c.created_at : c.updated_at;
      const cat = taskCategory(c.task_type);
      push(ts, cat.category, cat.label, clipText(c.title, 60), 'conversation', c.id);
    }
  } catch { /* 降级 */ }

  // ⑤ 交付产物：挂在所属会话的任务分类下，同会话多个产物合并成一条
  try {
    const files = db.prepare(`SELECT id, name, conversation_id, created_at FROM conversation_file
      WHERE user_id = ? AND category = 'deliverable' AND created_at >= ? AND created_at < ?
      ORDER BY created_at ASC LIMIT 1000`).all(uid, from, to) as any[];
    const merged = new Map<string, { first: any; names: string[]; time: number }>();
    for (const f of files) {
      const key = f.conversation_id || f.id;
      const cur = merged.get(key);
      if (cur) { cur.names.push(f.name); }
      else merged.set(key, { first: f, names: [f.name], time: f.created_at });
    }
    for (const [, g] of merged) {
      const c = conversations.get(g.first.conversation_id);
      const cat = c ? taskCategory(c.task_type) : { category: 'artifacts', label: '文件产出' };
      const title = g.names.length > 1 ? `交付 ${g.names.length} 个文件：${g.names[0]} 等` : `交付：${g.names[0]}`;
      push(g.time, cat.category, cat.label, title, 'file', g.first.id);
    }
  } catch { /* 降级 */ }

  // ⑥ 学习：按天按科目/练习类型合并，不列每个单词、每道题
  try {
    const modeLabel: Record<string, string> = { drill: '单词练习', scene: '场景练习', chat: '对话练习', minigame: '学习小游戏' };
    const sessions = db.prepare('SELECT id, mode, score, started_at FROM learning_session WHERE user_id = ? AND started_at >= ? AND started_at < ?')
      .all(uid, from, to) as any[];
    const agg = new Map<string, { label: string; count: number; last: number; id: string }>();
    const addLearn = (k: string, label: string, ts: number, id: string) => {
      const cur = agg.get(k);
      if (cur) { cur.count++; if (ts > cur.last) cur.last = ts; }
      else agg.set(k, { label, count: 1, last: ts, id });
    };
    for (const s of sessions) addLearn(`s:${dayKey(s.started_at)}:${s.mode}`, modeLabel[s.mode] || '学习练习', s.started_at, s.id);
    const lessons = db.prepare('SELECT subject, lesson_id, completed_at FROM learning_lesson_progress WHERE user_id = ? AND completed_at >= ? AND completed_at < ?')
      .all(uid, from, to) as any[];
    for (const l of lessons) addLearn(`l:${dayKey(l.completed_at)}:${l.subject}`, `${l.subject}课程`, l.completed_at, l.lesson_id);
    for (const [k, v] of agg) {
      const title = v.count > 1 ? `${v.label} · ${v.count} 次` : v.label;
      push(v.last, 'learning', '学习', title, 'learning', v.id + ':' + k);
    }
  } catch { /* 降级 */ }

  return rows;
}

/** 默认按当前查询月 ±7 天取窗口，避免历史全表扫描；调用方也可传自定义区间。 */
export function collectCalendarActivity(uid: string, from: number, to: number): Record<string, DayActivity> {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return {};
  return groupActivitiesByDay(query(uid, from, to));
}
