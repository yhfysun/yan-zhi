import { Router, Request, Response } from 'express';
import { authMiddleware } from '../auth.js';
import { searchConversationMessages } from '../services/cross-session-search.js';

const router = Router();
router.use(authMiddleware);

router.get('/', (req: Request, res: Response) => {
  try {
    res.json({
      data: searchConversationMessages({
        userId: req.user!.userId,
        query: String(req.query.q || ''),
        mode: req.query.mode ? String(req.query.mode) : undefined,
        spaceId: req.query.spaceId ? String(req.query.spaceId) : undefined,
        from: Number(req.query.from) || 0,
        to: Number(req.query.to) || 0,
        limit: Number(req.query.limit) || 40,
      }),
    });
  } catch (error) {
    res.status(400).json({ error: (error as Error)?.message || String(error) });
  }
});

export default router;
