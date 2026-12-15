// 日历 · 核心 HTTP 路由（/api/calendar）——薄编排层，业务全在 calendarService / model.js
import { Router } from 'express';
import { authMiddleware } from '../auth.js';
import { calendarService } from '../calendar/service.js';

const router = Router();
router.use(authMiddleware);

function uid(req: { user?: { userId?: string } }): string {
  return req.user?.userId || 'local';
}

// 区间内的原始事件 + 展开后的发生（前端画网格 / 日程列表都用这个）
router.get('/range', (req, res) => {
  const from = Number(req.query.from) || Date.now();
  const to = Number(req.query.to) || from + 60 * 86400000;
  res.json({ ok: true, data: calendarService.range(uid(req), from, to) });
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
