import { Router, Request, Response } from 'express';
import { authMiddleware } from '../auth.js';
import { buildProjectContextPreview } from '../services/project-context-preview.js';

const router = Router();
router.use(authMiddleware);

router.get('/conversations/:conversationId', (req: Request, res: Response) => {
  try {
    res.json({
      data: buildProjectContextPreview(
        req.user!.userId,
        String(req.params.conversationId || ''),
      ),
    });
  } catch (error) {
    res.status(400).json({ error: (error as Error)?.message || String(error) });
  }
});

export default router;
