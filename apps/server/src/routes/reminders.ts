// 聚合提醒路由：把 笔记 / 任务看板 / 随手记 三源到期提醒统一成一套 drain/due/ack，
// 每项带 feature 字段供前端按功能分流跳转（docs/笔记任务随手记三分离方案-2026-12-14.md §5.4）。
//
// 隔离原则：核心只 import 同进程的 notes service 与 task-board service；随手记是插件，走本机 HTTP
// 调它自己的 reminders 端点（插件未启用则静默跳过），核心绝不 import 插件内部文件或直连其存储。
import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  dueReminders as notesDue, drainReminders as notesDrain, ackReminders as notesAck,
} from '../notes/service.js';
import { listNotifications, markNotificationRead } from '../services/task-board.js';
import { calendarService } from '../calendar/service.js';
import {
  dueExamReminders, drainExamReminders, ackExamReminders,
  dueLearningReminders, drainLearningReminders, ackLearningReminders,
  type ExamReminderRow, type LearningReminderRow,
} from '../learning/service.js';

const router = Router();

// 与 notes reminders 同款：drain/ack 是桌面主进程轮询专用，本机回环免 JWT；due 走标准鉴权。
router.use((req, res, next) => {
  if (req.path.startsWith('/drain') || req.path.startsWith('/ack')) {
    const ip = String(req.ip || '');
    const local = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
    if (!local) { res.status(403).json({ error: 'reminders 仅限本机调用' }); return; }
    next();
    return;
  }
  authMiddleware(req, res, next);
});

export interface UnifiedReminder {
  id: string;
  feature: 'note' | 'task' | 'ledger' | 'calendar' | 'learning';
  title: string;
  text: string;
  at: number;
}

// 英语词书考试日提醒（考前一晚）：复用聚合提醒通道，与笔记/任务同一 drain/ack 范式。
function mapExam(items: ExamReminderRow[]): UnifiedReminder[] {
  return items.map((r) => {
    const days = Math.max(0, Math.ceil((r.examAt - Date.now()) / 86_400_000));
    return {
      id: `exam:${r.bookId}`,
      feature: 'learning' as const,
      title: `明天考试：${r.bookName}`,
      text: `《${r.bookName}》考试日还剩 ${days} 天，今晚把到期词过一遍。`,
      at: r.remindAt,
    };
  });
}

// 每日固定学习包提醒：与考试日提醒共用 learning feature，id 用 daily: 前缀区分。
function mapDailyLearning(items: LearningReminderRow[]): UnifiedReminder[] {
  return items.map((r) => ({
    id: `daily:${r.bookId}`,
    feature: 'learning' as const,
    title: `今日单词学习包：${r.bookName}`,
    text: `《${r.bookName}》今日学习包还有 ${r.totalWords} 词待练（到期复习 + 错题 + 新词）。`,
    at: r.remindAt,
  }));
}

function uid(req: Request): string {
  return (req as { user?: { userId?: string } }).user?.userId || 'local';
}

// 随手记插件提醒端点（本机自调用）。插件未启用 → 非 2xx → 跳过。
const LEDGER_DRAIN_URL = 'http://127.0.0.1:__PORT__/api/plugin/personal-ledger/reminders/drain';
const LEDGER_DUE_URL = 'http://127.0.0.1:__PORT__/api/plugin/personal-ledger/reminders/scan';

async function fetchLedger(url: string, method: 'GET' | 'POST'): Promise<UnifiedReminder[]> {
  const port = process.env.PORT || process.env.YZ_PORT || '3001';
  try {
    const r = await fetch(url.replace('__PORT__', port), {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(method === 'POST' ? { body: '{}' } : {}),
    });
    if (!r.ok) return [];
    const j = await r.json();
    const items = (j?.data?.items) || j?.items || [];
    return (Array.isArray(items) ? items : []).map((it: Record<string, unknown>) => ({
      id: String(it.key || it.id || ''),
      feature: 'ledger' as const,
      title: String(it.title || ''),
      text: String(it.text || it.body || it.title || ''),
      at: Number(it.at || it.remindAt || Date.now()),
    })).filter((x: UnifiedReminder) => x.id);
  } catch {
    return []; // 插件未装/未启用/服务未起：静默
  }
}

function mapNotes(items: { id: string; title: string; text: string; remindAt: number }[]): UnifiedReminder[] {
  return items.map((i) => ({ id: i.id, feature: 'note' as const, title: i.title, text: i.text, at: i.remindAt }));
}
// 任务源 = 看板未读通知（board_notification.read_at IS NULL）。自带去重，无需额外提醒日志。
function mapBoard(items: { id: string; title: string; body: string; createdAt: number }[]): UnifiedReminder[] {
  return items.map((i) => ({ id: i.id, feature: 'task' as const, title: i.title, text: i.body || i.title, at: i.createdAt }));
}
// 日历源 = calendar_event 展开的到期提醒（calendarService 内部按 fired 表去重）
function mapCalendar(items: { id: string; title: string; text: string; at: number }[]): UnifiedReminder[] {
  return items.map((i) => ({ id: i.id, feature: 'calendar' as const, title: i.title, text: i.text, at: i.at }));
}

// GET /api/reminders/due —— 聚合只读（Web 红点/列表）
router.get('/due', async (req: Request, res: Response) => {
  try {
    const u = uid(req);
    const [n, t, l] = await Promise.all([
      Promise.resolve(mapNotes(notesDue())),
      Promise.resolve(mapBoard(listNotifications(u, { unreadOnly: true, limit: 100 }))),
      fetchLedger(LEDGER_DUE_URL, 'POST'),
    ]);
    const c = mapCalendar(calendarService.dueReminders(u, Date.now()));
    const e = mapExam(dueExamReminders(Date.now()).filter((r) => !u || r.userId === u || u === 'local'));
    const d = mapDailyLearning(dueLearningReminders(Date.now()).filter((r) => !u || r.userId === u || u === 'local'));
    res.json({ ok: true, items: [...n, ...t, ...l, ...c, ...e, ...d] });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// POST /api/reminders/drain —— 聚合消费（桌面 15s 轮询，取走即标记，幂等）
router.post('/drain', async (req: Request, res: Response) => {
  try {
    const u = uid(req);
    const boardUnread = listNotifications(u, { unreadOnly: true, limit: 100 });
    const [n, l] = await Promise.all([
      Promise.resolve(mapNotes(notesDrain())),
      fetchLedger(LEDGER_DRAIN_URL, 'POST'),
    ]);
    // 看板通知取走即标记已读，避免每 15s 重复弹
    for (const it of boardUnread) { try { markNotificationRead(u, it.id); } catch { /* 尽力而为 */ } }
    const calDue = calendarService.dueReminders(u, Date.now());
    calendarService.markFired(u, calDue.map((x: any) => ({ eventId: x.eventId, occ: x.occ })));
    const examDue = drainExamReminders(Date.now());
    const dailyDue = drainLearningReminders(Date.now());
    res.json({ ok: true, items: [...n, ...mapBoard(boardUnread), ...l, ...mapCalendar(calDue), ...mapExam(examDue), ...mapDailyLearning(dailyDue)] });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// POST /api/reminders/ack —— 按 feature 分发确认 body: { items: [{id, feature}] }
router.post('/ack', async (req: Request, res: Response) => {
  try {
    const u = uid(req);
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const byFeature: Record<string, string[]> = { note: [], task: [], ledger: [], calendar: [], learning: [] };
    for (const it of items) {
      const f = String(it?.feature || '');
      const id = String(it?.id || '');
      if (f && id && byFeature[f]) byFeature[f].push(id);
    }
    let acked = 0;
    if (byFeature.note.length) acked += notesAck(byFeature.note);
    if (byFeature.learning.length) {
      acked += ackExamReminders(u, byFeature.learning.filter((id) => id.startsWith('exam:')));
      acked += ackLearningReminders(u, byFeature.learning.filter((id) => id.startsWith('daily:')));
    }
    if (byFeature.task.length) { for (const id of byFeature.task) { try { markNotificationRead(u, id); acked += 1; } catch { /* skip */ } } }
    if (byFeature.calendar.length) {
      const pairs = byFeature.calendar.map((id) => { const i = id.indexOf(':'); return { eventId: id.slice(0, i), occ: id.slice(i + 1) }; });
      calendarService.markFired(u, pairs); acked += pairs.length;
    }
    // ledger 的提醒由插件内部 remindLog 幂等，drain 即消费，ack 无需回传
    res.json({ ok: true, acked });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

export default router;
