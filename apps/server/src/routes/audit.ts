import { Router, Request, Response } from 'express';
import { authMiddleware } from '../auth.js';
import { listAuditTimeline, countAuditByCategory } from '../services/audit-timeline.js';

const router = Router();
router.use(authMiddleware);

// GET /api/audit/timeline?category=&limit=&before= —— 全量审计时间线
router.get('/timeline', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const category = typeof req.query.category === 'string' && req.query.category.trim()
    ? req.query.category.trim()
    : undefined;
  const limit = Number(req.query.limit) || 50;
  const before = Number(req.query.before);
  const events = listAuditTimeline(userId, {
    category,
    limit,
    before: Number.isFinite(before) && before > 0 ? before : undefined,
  });
  res.json({ data: { events, counts: countAuditByCategory(userId) } });
});

export default router;
