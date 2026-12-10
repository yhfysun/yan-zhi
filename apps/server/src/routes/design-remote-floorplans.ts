// GET /api/design/remote-floorplans         按尺寸/层数等查询在线目录
// GET /api/design/remote-floorplans/image   图片代理，避免 HTTP 外链和跨域问题

import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  listRemoteDesignFloorplans,
  getRemoteDesignFloorplanImage,
  type DesignRemoteFloorplanQuery,
} from '../services/design-remote-floorplans.js';

const router = Router();
router.use(authMiddleware);

function int(value: unknown): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed) : undefined;
}

router.get('/', async (req: Request, res: Response) => {
  const widthMm = int(req.query.widthMm);
  const depthMm = int(req.query.depthMm);
  if (!widthMm || widthMm < 3000 || widthMm > 30000) {
    res.status(400).json({ error: 'widthMm 必须在 3000~30000 毫米之间', code: 'REMOTE_WIDTH_INVALID' });
    return;
  }
  if (!depthMm || depthMm < 3000 || depthMm > 25000) {
    res.status(400).json({ error: 'depthMm 必须在 3000~25000 毫米之间', code: 'REMOTE_DEPTH_INVALID' });
    return;
  }

  const bedrooms = int(req.query.bedrooms);
  const floors = int(req.query.floors);
  const stairRaw = String(req.query.stairDirection ?? '');
  const stairDirection = ['up', 'down', 'left', 'right'].includes(stairRaw)
    ? stairRaw as DesignRemoteFloorplanQuery['stairDirection']
    : undefined;
  const terraceRaw = req.query.hasTerrace;
  const hasTerrace = terraceRaw === '1' || terraceRaw === 'true'
    ? true
    : terraceRaw === '0' || terraceRaw === 'false'
      ? false
      : undefined;

  const result = await listRemoteDesignFloorplans({
    widthMm,
    depthMm,
    floors,
    bedrooms,
    stairDirection,
    hasTerrace,
  });
  if (!result.ok) {
    res.status(502).json({ error: result.message, code: 'REMOTE_CATALOG_UNAVAILABLE' });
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

router.get('/image', async (req: Request, res: Response) => {
  const raw = String(req.query.url ?? '');
  try {
    new URL(raw);
  } catch {
    res.status(400).json({ error: 'url 非法', code: 'REMOTE_IMAGE_URL_INVALID' });
    return;
  }
  const result = await getRemoteDesignFloorplanImage(raw);
  if (!result.ok) {
    const status = result.message.includes('白名单')
      ? 403
      : result.message.includes('过大')
        ? 413
        : 502;
    res.status(status).json({
      error: result.message,
      code: result.message.includes('白名单') ? 'REMOTE_IMAGE_HOST_FORBIDDEN' : 'REMOTE_IMAGE_UNAVAILABLE',
    });
    return;
  }
  res.setHeader('Content-Type', result.contentType);
  res.setHeader('Content-Length', String(result.bytes.byteLength));
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.status(200).send(result.bytes);
});

export default router;
