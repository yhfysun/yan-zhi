// 日历 · 核心 HTTP 路由（/api/calendar）——薄编排层，业务全在 calendarService / model.js
import { Router } from 'express';
import { authMiddleware } from '../auth.js';
import { calendarService } from '../calendar/service.js';
import { collectCalendarActivity } from '../calendar/activity.js';
import { getChinaHolidaySchedules } from '../services/china-holidays.js';

const router = Router();
router.use(authMiddleware);

function uid(req: { user?: { userId?: string } }): string {
  return req.user?.userId || 'local';
}

// 国家法定节假日与调休安排：默认带出前后一年，覆盖跨年公告。
router.get('/holidays', async (req, res) => {
  const currentYear = new Date().getFullYear();
  const rawYears = String(req.query.years || '')
    .split(',')
    .map((item) => Number(item.trim()))
    .filter((year) => Number.isInteger(year) && year >= 2000 && year <= 2100);
  const years = [...new Set(rawYears.length ? rawYears : [currentYear - 1, currentYear, currentYear + 1])];
  if (years.length > 5) {
    res.status(400).json({ ok: false, error: '一次最多查询 5 个年份' });
    return;
  }
  try {
    const data = await getChinaHolidaySchedules(years, {
      forceRefresh: req.query.refresh === '1',
    });
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.json({ ok: true, data });
  } catch {
    res.status(503).json({ ok: false, error: '国家放假安排暂不可用' });
  }
});

// 区间内的原始事件 + 展开后的发生（前端画网格 / 日程列表都用这个）
router.get('/range', (req, res) => {
  const from = Number(req.query.from) || Date.now();
  const to = Number(req.query.to) || from + 60 * 86400000;
  res.json({ ok: true, data: calendarService.range(uid(req), from, to) });
});
// 按「任务分类」聚合某天干了啥：用户任务 + 应用实际操作（含学习），只读、按 uid 隔离
router.get('/activity', (req, res) => {
  const now = Date.now();
  const d = new Date(now);
  const from = Number(req.query.from) || new Date(d.getFullYear(), d.getMonth(), 1).getTime() - 7 * 86400000;
  const to = Number(req.query.to) || new Date(d.getFullYear(), d.getMonth() + 1, 0).getTime() + 7 * 86400000;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 400 * 86400000) {
    res.status(400).json({ ok: false, error: '时间区间无效（最长 400 天）' });
    return;
  }
  res.json({ ok: true, data: collectCalendarActivity(uid(req), from, to) });
});
router.get('/events/:id', (req, res) => res.json({ ok: true, data: calendarService.get(uid(req), req.params.id) }));
router.post('/events', (req, res) => {
  const r = calendarService.add(uid(req), req.body || {});
  res.status(r.ok ? 200 : 400).json(r);
});
router.patch('/events/:id', (req, res) => {
  const r = calendarService.patch(uid(req), req.params.id, req.body || {});
  res.status(r.ok ? 200 : 400).json(r);
});
router.delete('/events/:id', (req, res) => res.json(calendarService.remove(uid(req), req.params.id)));

router.get('/conflicts', (req, res) => {
  res.json({ ok: true, data: calendarService.conflicts(uid(req), { from: Number(req.query.from) || undefined, to: Number(req.query.to) || undefined }) });
});
router.post('/free-slots', (req, res) => {
  res.json({ ok: true, data: calendarService.freeSlots(uid(req), req.body || {}) });
});
router.post('/parse', (req, res) => res.json({ ok: true, data: (calendarService.parse(uid(req), String(req.body?.text || '')) as any).item }));

// .ics 导出 / 导入
router.get('/export-ics', (req, res) => {
  const from = Number(req.query.from) || Date.now() - 30 * 86400000;
  const to = Number(req.query.to) || Date.now() + 365 * 86400000;
  res.json({ ok: true, data: calendarService.exportIcs(uid(req), from, to) });
});
router.post('/import', (req, res) => {
  const r = calendarService.importIcs(uid(req), String(req.body?.text || ''));
  res.json({ ok: true, data: r });
});

export default router;
