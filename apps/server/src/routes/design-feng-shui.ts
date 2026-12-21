// 智造设计 · 简单模式「风水参考」动态分析路由。
//   POST /api/design/feng-shui  当前楼层真实布局 + 大门朝向 → 模型动态分析结论

import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  FengShuiAiError,
  generateFengShuiAnalysis,
  parseFengShuiRequest,
} from '../services/design-feng-shui-ai.js';

const router = Router();
router.use(authMiddleware);

router.post('/', async (req: Request, res: Response) => {
  const parsed = parseFengShuiRequest((req.body ?? {}) as Record<string, unknown>);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error, code: 'FENG_SHUI_INPUT_INVALID' });
    return;
  }
  try {
    const data = await generateFengShuiAnalysis({ ...parsed.value, userId: req.user!.userId });
    res.json({ data });
  } catch (error) {
    if (error instanceof FengShuiAiError) {
      res.status(error.status).json({ error: error.message, code: error.code });
      return;
    }
    res.status(502).json({
      error: error instanceof Error ? error.message : '风水参考分析失败',
      code: 'FENG_SHUI_ANALYSIS_FAILED',
    });
  }
});

export default router;
