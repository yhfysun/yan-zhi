// CodeGraph HTTP 路由（V2-B1）。挂在 /api/codegraph。
// 桌面端为主：这些命令都 spawn 本机 codegraph/npx，移动端/Web 无 stdio 场景一般用不到。
import { Router, Request, Response } from 'express';
import { authMiddleware } from '../auth.js';
import { resolveLauncher, cgStatus, cgInit, cgSync, cgImpact, cgAffected, cgGraph } from '../services/codegraph.js';

const router = Router();
router.use(authMiddleware);

// GET /api/codegraph/capability —— 前端据此决定「一键建图」是否可用（是否装了 npx/codegraph）
router.get('/capability', async (_req: Request, res: Response) => {
  const l = await resolveLauncher();
  res.json({ data: l });
});

// GET /api/codegraph/status?dir=<abs>
router.get('/status', async (req: Request, res: Response) => {
  const r = await cgStatus(req.query.dir);
  res.status(r.ok ? 200 : 400).json({ data: r });
});

// POST /api/codegraph/init  body {dir}
router.post('/init', async (req: Request, res: Response) => {
  const r = await cgInit(req.body?.dir);
  res.status(r.ok ? 200 : 400).json({ data: r });
});

// POST /api/codegraph/sync  body {dir}
router.post('/sync', async (req: Request, res: Response) => {
  const r = await cgSync(req.body?.dir);
  res.status(r.ok ? 200 : 400).json({ data: r });
});

// GET /api/codegraph/impact?dir=<abs>&symbol=<sym>&depth=2
router.get('/impact', async (req: Request, res: Response) => {
  const depth = Number(req.query.depth) || 2;
  const r = await cgImpact(req.query.dir, req.query.symbol, depth);
  res.status(r.ok ? 200 : 400).json({ data: r });
});

// POST /api/codegraph/affected  body {dir, files: string[]}
router.post('/affected', async (req: Request, res: Response) => {
  const r = await cgAffected(req.body?.dir, req.body?.files);
  res.status(r.ok ? 200 : 400).json({ data: r });
});

// GET /api/codegraph/graph?dir=<abs>&symbol=<sym>&file=<rel>
router.get('/graph', async (req: Request, res: Response) => {
  const r = await cgGraph(req.query.dir, {
    symbol: req.query.symbol,
    file: req.query.file,
  });
  res.status(r.ok ? 200 : 400).json({ data: r });
});

export default router;
