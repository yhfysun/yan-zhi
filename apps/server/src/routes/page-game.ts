// 网页游戏分析路由（2026-12-13）——「分析这个游戏 / 阵容搭配」。
// 纯分析（不执行）：把页面可见文本交给 LLM 结构化，产物按 host 缓存，供游戏窗面板展示。
import { Router, Request, Response } from 'express';
import { authMiddleware } from '../auth.js';
import { analyzeGame, adviseRoster } from '../services/page-game-analyzer.js';

const router = Router();
router.use(authMiddleware);

/** 分析当前网页游戏（类型 / 核心循环 / 资源 / 可交互项 / 进度 / 联网攻略）。 */
router.post('/analyze', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const { platformId, modelId, url, host, pageText, title, gameName, useWeb, workspaceDir, force } = req.body || {};
  if (!platformId || !modelId) { res.status(400).json({ error: '请先选择平台与模型' }); return; }
  if (!host) { res.status(400).json({ error: '缺少页面 host' }); return; }
  const result = await analyzeGame({
    userId, platformId: String(platformId), modelId: String(modelId),
    url: String(url || ''), host: String(host), pageText: String(pageText || ''),
    // ★ 标题与手动游戏名是 canvas 小游戏能否被识别的关键输入（正文通常为空）
    title: title ? String(title) : '', gameName: gameName ? String(gameName) : '',
    useWeb: useWeb !== false,
    workspaceDir: workspaceDir ? String(workspaceDir) : undefined,
    force: !!force,
  });
  res.json(result);
});

/** 阵容 / 英雄搭配建议。 */
router.post('/roster', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const { platformId, modelId, url, host, pageText, rosterText, title, gameName, workspaceDir, force } = req.body || {};
  if (!platformId || !modelId) { res.status(400).json({ error: '请先选择平台与模型' }); return; }
  if (!host) { res.status(400).json({ error: '缺少页面 host' }); return; }
  const result = await adviseRoster({
    userId, platformId: String(platformId), modelId: String(modelId),
    url: String(url || ''), host: String(host), pageText: String(pageText || ''),
    rosterText: String(rosterText || ''),
    title: title ? String(title) : '', gameName: gameName ? String(gameName) : '',
    workspaceDir: workspaceDir ? String(workspaceDir) : undefined,
    force: !!force,
  });
  res.json(result);
});

/**
 * 联网查该游戏的公开资料（2026-12-20）。
 * ★ 为什么单独开一条：分析编排已搬到渲染层（复用应用里**已验证可用**的 LlmClient 直连，
 *   见 GameAnalysisPanel），服务端只保留"必须有服务端能力"的两件事：联网搜索与后端密钥。
 *   旧路径把 LLM 调用放在服务端 chatViaRow，本机实测 `fetch failed`（平台从服务进程不可达），
 *   于是"分析游戏"永远失败 —— 而同一模型走渲染层是通的。
 */
router.post('/search', async (req: Request, res: Response) => {
  const name = String((req.body || {}).name || '').trim();
  if (!name) { res.status(400).json({ error: '缺少游戏名' }); return; }
  try {
    const { getSearchBackendWithFallback } = await import('../mcp/search-backend.js');
    const backend = await getSearchBackendWithFallback();
    const queries = [`"${name}" 小游戏 玩法 攻略`, `${name} 新手 资源 养成 建议`];
    const buckets = await Promise.all(queries.map(q => backend.search(q, 5).catch(() => [] as any[])));
    const merged = ([] as any[]).concat(...buckets);
    const junk = /(小游戏大全|游戏大全|下载中心|app下载|破解|私服|bt游戏)/i;
    res.json({ ok: true, results: merged.filter(r => !junk.test(String(r?.title || '') + String(r?.url || ''))) });
  } catch (e: any) {
    // 搜不到不报死：前端会退化为"仅按页面信息分析"，而不是整块功能不可用
    res.json({ ok: false, error: String(e?.message || e), results: [] });
  }
});

export default router;
