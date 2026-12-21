// 智造设计 · 后台模型角色配置。
// GET /api/design/model-config  读取生图 / 分析 / 识图模型配置
// PUT /api/design/model-config  保存配置（空值 = 自动默认）

import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  getDesignStudioModelConfig,
  saveDesignStudioModelConfig,
  validateDesignModelConfigInput,
} from '../services/design-model-config.js';

const router = Router();
router.use(authMiddleware);

router.get('/', (_req: Request, res: Response) => {
  res.json({ data: { config: getDesignStudioModelConfig() } });
});

router.put('/', (req: Request, res: Response) => {
  if (!req.user?.userId || req.user.userId === 'guest') {
    res.status(403).json({ error: '修改设计模型配置需要登录管理员账号', code: 'DESIGN_MODEL_CONFIG_AUTH_REQUIRED' });
    return;
  }
  const validation = validateDesignModelConfigInput(req.user!.userId, req.body ?? {});
  if (!validation.ok) {
    res.status(400).json({ error: validation.error, code: 'DESIGN_MODEL_CONFIG_INVALID' });
    return;
  }
  const config = saveDesignStudioModelConfig(validation.config);
  res.json({ data: { config } });
});

export default router;
