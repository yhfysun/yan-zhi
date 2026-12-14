// 网页游戏分析路由（2026-12-13）——「分析这个游戏 / 阵容搭配」。
// 纯分析（不执行）：把页面可见文本交给 LLM 结构化，产物按 host 缓存，供游戏窗面板展示。
import { Router, Request, Response } from 'express';
import { authMiddleware } from '../auth.js';
import { analyzeGame, adviseRoster } from '../services/page-game-analyzer.js';

const router = Router();
router.use(authMiddleware);

/** 分析当前网页游戏（类型 / 核心循环 / 资源 / 可交互项 / 进度）。 */
router.post('/analyze', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const { platformId, modelId, url, host, pageText, workspaceDir, force } = req.body || {};
  if (!platformId || !modelId) { res.status(400).json({ error: '请先选择平台与模型' }); return; }
  if (!host) { res.status(400).json({ error: '缺少页面 host' }); return; }
  const result = await analyzeGame({
    userId, platformId: String(platformId), modelId: String(modelId),
    url: String(url || ''), host: String(host), pageText: String(pageText || ''),
    workspaceDir: workspaceDir ? String(workspaceDir) : undefined,
    force: !!force,
  });
  res.json(result);
});

/** 阵容 / 英雄搭配建议。 */
router.post('/roster', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const { platformId, modelId, url, host, pageText, rosterText, workspaceDir, force } = req.body || {};
  if (!platformId || !modelId) { res.status(400).json({ error: '请先选择平台与模型' }); return; }
  if (!host) { res.status(400).json({ error: '缺少页面 host' }); return; }
  const result = await adviseRoster({
    userId, platformId: String(platformId), modelId: String(modelId),
    url: String(url || ''), host: String(host), pageText: String(pageText || ''),
    rosterText: String(rosterText || ''),
    workspaceDir: workspaceDir ? String(workspaceDir) : undefined,
    force: !!force,
  });
  res.json(result);
});

export default router;
