// 智造设计 · 本地模板库路由（不访问外部域名）。
// GET /api/design/local-floorplans          按面宽/进深/层数等查询本地静态模板目录
// GET /api/design/local-floorplans/image    读取本地模板图片
// GET /api/design/local-floorplans/editable 读取可选的可编辑侧车数据
// PUT /api/design/local-floorplans/override 管理员保存公共模板修订
// DELETE /api/design/local-floorplans/override 管理员还原源模板

import { Router, type NextFunction, type Request, type Response } from 'express';
import { authMiddleware, getAuthMode } from '../auth.js';
import { db } from '../db.js';
import { isPersonalProduct } from '../product-mode.js';
import { userIsSuperAdmin } from '../rbac.js';
import {
  deleteLocalTemplateOverride,
  getLocalTemplateEditable,
  getLocalTemplateImage,
  listLocalTemplateFloorplans,
  saveLocalTemplateOverride,
} from '../services/design-local-floorplans.js';

const router = Router();
router.use(authMiddleware);

export function canManageLocalDesignTemplates(userId: string, realUserId?: string): boolean {
  if (getAuthMode() === 'guest') return !isPersonalProduct();
  const actor = String(realUserId || userId || '').trim();
  return !!actor && userIsSuperAdmin(actor);
}

function requireLocalTemplateAdmin(req: Request, res: Response, next: NextFunction): void {
  const actor = ((req as any).realUser || req.user || {}) as { userId?: string; username?: string };
  if (!canManageLocalDesignTemplates(actor.userId || '', (req as any).realUser?.userId)) {
    res.status(403).json({ error: '仅管理员可修改公共模板', code: 'DESIGN_TEMPLATE_ADMIN_REQUIRED' });
    return;
  }
  next();
}

function attachGeneratedTemplateImages<T extends { sourceKey: string; floors: number }>(records: T[]): Array<T & {
  generatedPlanImageUrls: string[];
}> {
  if (!records.length) return [];
  const projectIds = [...new Set(records.map((record) => `template:${record.sourceKey}`))];
  let rows: Array<{ project_id: string; floor_id: string; image_url: string }> = [];
  try {
    rows = db.prepare(
      `SELECT project_id, floor_id, image_url
       FROM design_gallery_image
       WHERE asset_source = 'template'
         AND project_id IN (${projectIds.map(() => '?').join(',')})
       ORDER BY created_at DESC`,
    ).all(...projectIds) as typeof rows;
  } catch { /* 旧库尚未完成模板资产迁移时保持静态模板可用 */ }
  const byFloor = new Map<string, string>();
  for (const row of rows) {
    const key = `${row.project_id}:${row.floor_id}`;
    if (!byFloor.has(key)) byFloor.set(key, row.image_url);
  }
  return records.map((record) => ({
    ...record,
    generatedPlanImageUrls: Array.from(
      { length: Math.max(1, Math.trunc(Number(record.floors) || 1)) },
      (_, index) => byFloor.get(`template:${record.sourceKey}:floor${index + 1}`) || '',
    ),
  }));
}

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
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    data: {
      records: attachGeneratedTemplateImages(result.records),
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

router.put('/override', requireLocalTemplateAdmin, (req: Request, res: Response) => {
  const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
  const actor = ((req as any).realUser || req.user || {}) as { username?: string; userId?: string };
  const result = saveLocalTemplateOverride({
    sourceKey: String(body.sourceKey ?? ''),
    floorCount: Number(body.floorCount),
    widthMm: Number(body.widthMm),
    depthMm: Number(body.depthMm),
    plan: body.plan && typeof body.plan === 'object' && !Array.isArray(body.plan)
      ? body.plan as Record<string, unknown>
      : {},
    furniture: body.furniture && typeof body.furniture === 'object' && !Array.isArray(body.furniture)
      ? body.furniture as Record<string, unknown>
      : {},
    updatedBy: actor.username || actor.userId || 'admin',
  });
  if (!result.ok) {
    res.status(result.status ?? 400).json({ error: result.message, code: 'DESIGN_TEMPLATE_OVERRIDE_INVALID' });
    return;
  }
  res.json({ data: result.data });
});

router.delete('/override', requireLocalTemplateAdmin, (req: Request, res: Response) => {
  const sourceKey = String(req.query.sourceKey ?? (req.body as any)?.sourceKey ?? '');
  const result = deleteLocalTemplateOverride(sourceKey);
  if (!result.ok) {
    res.status(result.status).json({ error: result.message, code: 'DESIGN_TEMPLATE_OVERRIDE_DELETE_FAILED' });
    return;
  }
  res.json({ data: { sourceKey, removed: result.removed } });
});

export default router;
