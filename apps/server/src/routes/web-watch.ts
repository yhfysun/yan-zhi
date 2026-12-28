import { Router, Request, Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  createWebWatch, listWebWatches, deleteWebWatch, setWebWatchEnabled, checkWebWatch, getWebWatch,
} from '../services/web-watch.js';

const router = Router();
router.use(authMiddleware);

// GET /api/web-watch —— 列出当前用户的网页变化监控
router.get('/', (req: Request, res: Response) => {
  res.json({ data: listWebWatches(req.user!.userId) });
});

// POST /api/web-watch —— 新建网页变化监控
router.post('/', (req: Request, res: Response) => {
  const { name, url, goalId, intervalMinutes } = req.body || {};
  try {
    const created = createWebWatch(req.user!.userId, {
      name: name ? String(name) : undefined,
      url: String(url || ''),
      goalId: goalId ? String(goalId) : null,
      intervalMinutes: Number(intervalMinutes) || undefined,
    });
    res.json({ data: created });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || String(e) });
  }
});

// POST /api/web-watch/:id/check —— 立即检查一次
router.post('/:id/check', async (req: Request, res: Response) => {
  const watch = getWebWatch(req.user!.userId, req.params.id);
  if (!watch) { res.status(404).json({ error: '监控不存在' }); return; }
  const result = await checkWebWatch(watch);
  res.json({ data: { ...result, watch: getWebWatch(req.user!.userId, req.params.id) } });
});

// PATCH /api/web-watch/:id —— 启用/停用
router.patch('/:id', (req: Request, res: Response) => {
  if (typeof req.body?.enabled !== 'boolean') { res.status(400).json({ error: 'enabled 必须是布尔值' }); return; }
  const updated = setWebWatchEnabled(req.user!.userId, req.params.id, req.body.enabled);
  if (!updated) { res.status(404).json({ error: '监控不存在' }); return; }
  res.json({ data: updated });
});

// DELETE /api/web-watch/:id
router.delete('/:id', (req: Request, res: Response) => {
  const ok = deleteWebWatch(req.user!.userId, req.params.id);
  if (!ok) { res.status(404).json({ error: '监控不存在' }); return; }
  res.json({ ok: true });
});

export default router;
