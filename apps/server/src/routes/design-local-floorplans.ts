// 智造设计 · 本地模板库路由（不访问外部域名）。
// GET /api/design/local-floorplans          按面宽/进深/层数等查询本地静态模板目录
// GET /api/design/local-floorplans/image    读取本地模板图片
// GET /api/design/local-floorplans/editable 读取可选的可编辑侧车数据

import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  getLocalTemplateEditable,
  getLocalTemplateImage,
  listLocalTemplateFloorplans,
} from '../services/design-local-floorplans.js';

const router = Router();
router.use(authMiddleware);

function int(value: unknown): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed) : undefined;
}

router.get('/', (req: Request, res: Response) => {
  const widthMm = int(req.query.widthMm);
  const depthMm = int(req.query.depthMm);
  if (!widthMm || widthMm < 3000 || widthMm > 30000) {
    res.status(400).json({ error: 'widthMm 必须在 3000~30000 毫米之间', code: 'LOCAL_TEMPLATE_WIDTH_INVALID' });
    return;
  }
  if (!depthMm || depthMm < 3000 || depthMm > 30000) {
    res.status(400).json({ error: 'depthMm 必须在 3000~30000 毫米之间', code: 'LOCAL_TEMPLATE_DEPTH_INVALID' });
    return;
  }
  const floors = int(req.query.floors);
  const bedrooms = int(req.query.bedrooms);
  const terraceRaw = req.query.hasTerrace;
  const hasTerrace = terraceRaw === '1' || terraceRaw === 'true'
    ? true
    : terraceRaw === '0' || terraceRaw === 'false'
      ? false
      : undefined;
  const result = listLocalTemplateFloorplans({ widthMm, depthMm, floors, bedrooms, hasTerrace });
  if (!result.ok) {
    res.status(503).json({ error: result.message, code: 'LOCAL_TEMPLATE_DIR_MISSING' });
    return;
  }
  res.json({
    data: {
      records: result.records,
      total: result.records.length,
      warnings: result.warnings,
      cached: result.cached,
    },
  });
});

router.get('/editable', (req: Request, res: Response) => {
  const result = getLocalTemplateEditable(String(req.query.sourceKey ?? ''));
  if (!result.ok) {
    res.status(result.missing ? 404 : 400).json({
      error: result.message,
      code: result.missing ? 'LOCAL_TEMPLATE_EDITABLE_MISSING' : 'LOCAL_TEMPLATE_EDITABLE_INVALID',
    });
    return;
  }
  res.json({ data: result.data });
});

router.get('/image', (req: Request, res: Response) => {
  const result = getLocalTemplateImage(String(req.query.path ?? ''));
  if (!result.ok) {
    res.status(result.status ?? 404).json({ error: result.message, code: 'LOCAL_TEMPLATE_IMAGE_UNAVAILABLE' });
    return;
  }
  res.setHeader('Content-Type', result.contentType);
  res.setHeader('Content-Length', String(result.bytes.byteLength));
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.status(200).send(result.bytes);
});

export default router;
