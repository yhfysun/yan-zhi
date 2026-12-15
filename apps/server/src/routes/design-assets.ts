// GET /api/design/assets/sites      内置素材站点清单（单一数据源，来自 @yan-zhi/shared）
// GET /api/design/assets/openverse  Openverse 免鉴权图片检索代理
import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import { filterDesignAssetSites } from '@yan-zhi/shared';
import { searchOpenverseAssets } from '../services/design-asset-openverse.js';

const router = Router();
router.use(authMiddleware);

router.get('/sites', (req: Request, res: Response) => {
  const kind = typeof req.query.kind === 'string' ? req.query.kind : undefined;
  res.json({ data: { sites: filterDesignAssetSites(kind) } });
});

router.get('/openverse', async (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const limitRaw = Number(req.query.limit);
  const limit = Number.isFinite(limitRaw) ? Math.round(limitRaw) : 20;
  if (!q.trim()) {
    res.status(400).json({ error: '缺少检索关键词 q', code: 'ASSET_QUERY_REQUIRED' });
    return;
  }
  const result = await searchOpenverseAssets(q, limit);
  if (!result.ok) {
    res.status(502).json({ error: result.message, code: 'ASSET_SEARCH_FAILED' });
    return;
  }
  res.json({ data: { results: result.results } });
});

export default router;
