import { Router, type Request, type Response } from 'express';
import { v4 as uuid } from 'uuid';
import { authMiddleware } from '../auth.js';
import { db } from '../db.js';
import { getAuthMode, userIsSuperAdmin } from '../rbac.js';

const router = Router();
router.use(authMiddleware);

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function actorIdOf(req: Request): string {
  return String(((req as any).realUser || req.user)?.userId || '');
}

function canManageAllGallery(req: Request): boolean {
  return getAuthMode() === 'guest' || userIsSuperAdmin(actorIdOf(req));
}

function assetSourceOf(row: any): 'user' | 'template' {
  return row.asset_source === 'template' ? 'template' : 'user';
}

function rowToImage(row: any, userId: string, canManageAll: boolean) {
  const assetSource = assetSourceOf(row);
  return {
    id: row.id,
    projectId: row.project_id,
    projectTitle: row.project_title || '',
    sourceRevision: Number(row.revision) || 0,
    floorId: row.floor_id,
    floorLabel: row.floor_label || '',
    drawingKey: row.drawing_key,
    label: row.label,
    src: row.image_url,
    model: row.model || undefined,
    ts: Number(row.created_at) || 0,
    assetSource,
    canDelete: assetSource === 'user' && (canManageAll || row.user_id === userId),
  };
}

router.get('/', (req: Request, res: Response) => {
  const userId = req.user?.userId || '';
  if (!userId) {
    res.status(401).json({ error: '未登录或登录已过期', code: 'UNAUTHENTICATED' });
    return;
  }
  const projectId = cleanText(req.query.projectId, 120);
  if (!projectId) {
    res.status(400).json({ error: 'projectId 为必填项', code: 'PROJECT_ID_REQUIRED' });
    return;
  }
  const clauses = ['project_id = ?'];
  const params: unknown[] = [projectId];
  if (req.query.revision !== undefined && String(req.query.revision).trim() !== '') {
    clauses.push('revision = ?');
    params.push(Math.max(0, Number(req.query.revision) || 0));
  }
  const floorId = cleanText(req.query.floorId, 120);
  if (floorId) {
    clauses.push('floor_id = ?');
    params.push(floorId);
  }
  const drawingKey = cleanText(req.query.drawingKey, 240);
  if (drawingKey) {
    clauses.push('drawing_key = ?');
    params.push(drawingKey);
  }
  try {
    const rows = db.prepare(
      `SELECT id, user_id, project_id, project_title, revision, floor_id, floor_label,
              drawing_key, label, image_url, model, asset_source, created_at
       FROM design_gallery_image
       WHERE ${clauses.join(' AND ')}
       ORDER BY created_at DESC
       LIMIT 80`,
    ).all(...params) as any[];
    const canManageAll = canManageAllGallery(req);
    res.json({ data: rows.map((row) => rowToImage(row, userId, canManageAll)) });
  } catch (error) {
    res.status(500).json({ error: `读取效果图失败：${error instanceof Error ? error.message : String(error)}` });
  }
});

router.post('/', (req: Request, res: Response) => {
  const userId = req.user?.userId || '';
  if (!userId) {
    res.status(401).json({ error: '未登录或登录已过期', code: 'UNAUTHENTICATED' });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const projectId = cleanText(body.projectId, 120);
  const floorId = cleanText(body.floorId, 120);
  const drawingKey = cleanText(body.drawingKey, 240);
  const label = cleanText(body.label, 80);
  const imageUrl = cleanText(body.url ?? body.src, 2_000);
  if (!projectId || !floorId || !drawingKey || !label || !imageUrl) {
    res.status(400).json({ error: 'projectId、floorId、drawingKey、label、url 为必填项', code: 'GALLERY_FIELDS_REQUIRED' });
    return;
  }
  if (!/^\/api\/generated\/images\//.test(imageUrl) && !/^https?:\/\//i.test(imageUrl)) {
    res.status(400).json({ error: 'url 必须是站内生成图片地址或 http(s) 地址', code: 'GALLERY_URL_INVALID' });
    return;
  }
  const revision = Math.max(0, Number(body.revision ?? body.sourceRevision) || 0);
  const id = cleanText(body.id, 80) || uuid();
  const projectTitle = cleanText(body.projectTitle, 160) || null;
  const floorLabel = cleanText(body.floorLabel, 40) || null;
  const model = cleanText(body.model, 240) || null;
  const requestedAssetSource = cleanText(body.assetSource, 20);
  if (requestedAssetSource && requestedAssetSource !== 'user' && requestedAssetSource !== 'template') {
    res.status(400).json({ error: 'assetSource 只能是 user 或 template', code: 'GALLERY_ASSET_SOURCE_INVALID' });
    return;
  }
  const assetSource: 'user' | 'template' = requestedAssetSource === 'template' ? 'template' : 'user';
  if (assetSource === 'template' && !canManageAllGallery(req)) {
    res.status(403).json({ error: '只有管理员可以登记模板生成图', code: 'GALLERY_TEMPLATE_ASSET_FORBIDDEN' });
    return;
  }
  try {
    const existing = db.prepare(
      'SELECT user_id, asset_source FROM design_gallery_image WHERE id = ?',
    ).get(id) as { user_id?: string; asset_source?: string } | undefined;
    if (existing && existing.user_id !== userId) {
      res.status(409).json({ error: '该效果图记录属于其他账号', code: 'GALLERY_NOT_OWNED' });
      return;
    }
    if (existing && assetSourceOf(existing) !== assetSource) {
      res.status(409).json({ error: '效果图来源不可修改', code: 'GALLERY_ASSET_SOURCE_LOCKED' });
      return;
    }
    if (existing) {
      db.prepare(
        `UPDATE design_gallery_image
         SET project_id = ?, project_title = ?, revision = ?, floor_id = ?, floor_label = ?,
             drawing_key = ?, label = ?, image_url = ?, model = ?, asset_source = ?
         WHERE id = ? AND user_id = ?`,
      ).run(projectId, projectTitle, revision, floorId, floorLabel, drawingKey, label, imageUrl, model, assetSource, id, userId);
    } else {
      db.prepare(
        `INSERT INTO design_gallery_image
         (id, user_id, project_id, project_title, revision, floor_id, floor_label, drawing_key, label, image_url, model, asset_source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, userId, projectId, projectTitle, revision, floorId, floorLabel, drawingKey, label, imageUrl, model, assetSource, Date.now());
    }
    const row = db.prepare('SELECT * FROM design_gallery_image WHERE id = ?').get(id) as any;
    res.json({ data: rowToImage(row, userId, canManageAllGallery(req)) });
  } catch (error) {
    res.status(500).json({ error: `保存效果图失败：${error instanceof Error ? error.message : String(error)}` });
  }
});

router.delete('/:id', (req: Request, res: Response) => {
  const userId = req.user?.userId || '';
  if (!userId) {
    res.status(401).json({ error: '未登录或登录已过期', code: 'UNAUTHENTICATED' });
    return;
  }
  const id = cleanText(req.params.id, 80);
  if (!id) {
    res.status(400).json({ error: 'id 为必填项' });
    return;
  }
  const existing = db.prepare(
    'SELECT user_id, asset_source FROM design_gallery_image WHERE id = ?',
  ).get(id) as { user_id?: string; asset_source?: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: '效果图不存在或无权删除', code: 'GALLERY_NOT_FOUND' });
    return;
  }
  if (assetSourceOf(existing) === 'template') {
    res.status(403).json({ error: '模板生成图不可删除', code: 'GALLERY_TEMPLATE_ASSET_PROTECTED' });
    return;
  }
  const result = canManageAllGallery(req)
    ? db.prepare("DELETE FROM design_gallery_image WHERE id = ? AND asset_source = 'user'").run(id)
    : db.prepare("DELETE FROM design_gallery_image WHERE id = ? AND user_id = ? AND asset_source = 'user'").run(id, userId);
  if (!result.changes) {
    res.status(404).json({ error: '效果图不存在或无权删除', code: 'GALLERY_NOT_FOUND' });
    return;
  }
  res.json({ ok: true });
});

export default router;
