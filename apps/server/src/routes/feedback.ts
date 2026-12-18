import { Router, Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuid } from 'uuid';
import { authMiddleware } from '../auth.js';
import { dataDir, db } from '../db.js';
import { userIsSuperAdmin } from '../rbac.js';
import { isPersonalProduct } from '../product-mode.js';
import { ensureWorkspaceSchema } from '../services/enterprise-workspace.js';

const router = Router();
ensureWorkspaceSchema();
const CATEGORIES = new Set(['bug', 'suggestion', 'account', 'performance', 'other']);
const STATUSES = new Set(['open', 'in_progress', 'resolved', 'closed']);
const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const uploadsRoot = path.join(dataDir, 'feedback-uploads');

interface StoredImage {
  id: string;
  name: string;
  mime: string;
  size: number;
  file: string;
}

router.use(authMiddleware);

function actorOf(req: Request) {
  return (req as any).realUser || req.user!;
}

function isPlatformAdmin(req: Request): boolean {
  return userIsSuperAdmin(actorOf(req).userId);
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!isPlatformAdmin(req)) {
    res.status(403).json({ error: '反馈记录仅提交者本人和平台超级管理员可见', code: 'SUPER_ADMIN_REQUIRED' });
    return;
  }
  next();
}

function detectImageMime(buf: Buffer): string | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buf.length >= 6) {
    const head = buf.subarray(0, 6).toString('ascii');
    if (head === 'GIF87a' || head === 'GIF89a') return 'image/gif';
  }
  if (
    buf.length >= 12
    && buf.subarray(0, 4).toString('ascii') === 'RIFF'
    && buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function extensionFor(mime: string): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/gif') return 'gif';
  return 'webp';
}

function safeFileName(value: unknown, mime: string): string {
  const cleaned = String(value || '')
    .replace(/[^a-zA-Z0-9_.\-\u4e00-\u9fff]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return cleaned || `image.${extensionFor(mime)}`;
}

function parseImages(raw: unknown): { ok: true; images: Array<{ name: string; mime: string; buffer: Buffer }> }
  | { ok: false; error: string } {
  if (raw == null) return { ok: true, images: [] };
  if (!Array.isArray(raw)) return { ok: false, error: '图片格式不正确' };
  if (raw.length > MAX_IMAGES) return { ok: false, error: `最多上传 ${MAX_IMAGES} 张图片` };
  const images: Array<{ name: string; mime: string; buffer: Buffer }> = [];
  for (const item of raw) {
    const source = typeof item === 'string' ? item : String((item as any)?.data || '');
    const comma = source.startsWith('data:') ? source.indexOf(',') : -1;
    const base64 = comma >= 0 ? source.slice(comma + 1) : source;
    if (!base64) return { ok: false, error: '图片内容为空' };
    if (base64.length > 6_000_000) return { ok: false, error: '单张图片不能超过 4MB' };
    let buffer: Buffer;
    try {
      buffer = Buffer.from(base64, 'base64');
    } catch {
      return { ok: false, error: '图片编码不正确' };
    }
    if (!buffer.length) return { ok: false, error: '图片内容为空' };
    if (buffer.length > MAX_IMAGE_BYTES) return { ok: false, error: '单张图片不能超过 4MB' };
    const mime = detectImageMime(buffer);
    if (!mime) return { ok: false, error: '仅支持 PNG、JPG、WebP、GIF 图片' };
    images.push({
      name: safeFileName((item as any)?.name, mime),
      mime,
      buffer,
    });
  }
  return { ok: true, images };
}

function parseStoredImages(raw: unknown): StoredImage[] {
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function rowToFeedback(row: any) {
  const images = parseStoredImages(row.images_json).map((img) => ({
    id: img.id,
    name: img.name,
    mime: img.mime,
    size: img.size,
    url: `/api/feedback/${row.id}/image/${img.id}`,
  }));
  return {
    id: row.id,
    userId: row.user_id,
    tenantId: row.tenant_id || null,
    username: row.username,
    displayName: row.display_name || row.username,
    category: row.category,
    title: row.title,
    content: row.content,
    contact: row.contact || '',
    pageUrl: row.page_url || '',
    clientVersion: row.client_version || '',
    status: row.status,
    adminNote: row.admin_note || '',
    images,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at || null,
  };
}

router.post('/', (req: Request, res: Response) => {
  const body = req.body || {};
  const category = String(body.category || 'bug').trim();
  const title = String(body.title || '').trim();
  const content = String(body.content || '').trim();
  const contact = String(body.contact || '').trim().slice(0, 120);
  const pageUrl = String(body.pageUrl || '').trim().slice(0, 500);
  const clientVersion = String(body.clientVersion || '').trim().slice(0, 64);

  if (!CATEGORIES.has(category)) {
    res.status(400).json({ error: '请选择有效的反馈类型' });
    return;
  }
  if (title.length < 2 || title.length > 80) {
    res.status(400).json({ error: '反馈标题需为 2-80 个字符' });
    return;
  }
  if (content.length < 5 || content.length > 5000) {
    res.status(400).json({ error: '问题描述需为 5-5000 个字符' });
    return;
  }
  const parsed = parseImages(body.images);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }

  const id = uuid();
  const user = req.user!;
  const tenantId = isPersonalProduct() ? null : (req.workspace?.workspace.id || null);
  const now = Date.now();
  const stored: StoredImage[] = [];
  const feedbackDir = path.join(uploadsRoot, id);
  try {
    if (parsed.images.length) fs.mkdirSync(feedbackDir, { recursive: true });
    for (const image of parsed.images) {
      const imageId = uuid();
      const file = `${imageId}.${extensionFor(image.mime)}`;
      fs.writeFileSync(path.join(feedbackDir, file), image.buffer, { mode: 0o600 });
      stored.push({
        id: imageId,
        name: image.name,
        mime: image.mime,
        size: image.buffer.length,
        file,
      });
    }
    const userRow = db.prepare('SELECT username, display_name FROM user WHERE id = ?').get(user.userId) as
      { username: string; display_name: string | null } | undefined;
    db.prepare(
      `INSERT INTO feedback
       (id, user_id, tenant_id, username, display_name, category, title, content, contact, page_url,
        client_version, status, images_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
    ).run(
      id,
      user.userId,
      tenantId,
      userRow?.username || user.username || 'unknown',
      userRow?.display_name || userRow?.username || user.username || '',
      category,
      title,
      content,
      contact || null,
      pageUrl || null,
      clientVersion || null,
      JSON.stringify(stored),
      now,
      now,
    );
  } catch (err) {
    try { fs.rmSync(feedbackDir, { recursive: true, force: true }); } catch { /* ignore */ }
    console.error('[feedback] 保存反馈失败:', err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: '反馈提交失败，请稍后重试' });
    return;
  }

  const row = db.prepare('SELECT * FROM feedback WHERE id = ?').get(id);
  res.json({ item: rowToFeedback(row) });
});

router.get('/mine', (req: Request, res: Response) => {
  const rows = db.prepare(
    'SELECT * FROM feedback WHERE user_id = ? ORDER BY created_at DESC LIMIT 100',
  ).all(req.user!.userId) as any[];
  res.json({ feedback: rows.map(rowToFeedback) });
});

router.get('/admin/list', requireAdmin, (req: Request, res: Response) => {
  const status = String(req.query.status || '').trim();
  const tenantId = String(req.query.tenantId || '').trim();
  const where: string[] = [];
  const params: unknown[] = [];
  if (status && STATUSES.has(status)) { where.push('status = ?'); params.push(status); }
  if (tenantId) { where.push('tenant_id = ?'); params.push(tenantId); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT * FROM feedback ${whereSql} ORDER BY created_at DESC LIMIT 300`).all(...params) as any[];
  const countWhere = tenantId ? 'WHERE tenant_id = ?' : '';
  const countParams = tenantId ? [tenantId] : [];
  const counts = db.prepare(
    `SELECT
       SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open,
       SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress,
       SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) AS resolved,
       COUNT(*) AS total
     FROM feedback ${countWhere}`,
  ).get(...countParams) as Record<string, number>;
  res.json({ feedback: rows.map(rowToFeedback), counts });
});

router.patch('/admin/:id', requireAdmin, (req: Request, res: Response) => {
  const id = req.params.id;
  const row = db.prepare('SELECT id FROM feedback WHERE id = ?').get(id);
  if (!row) {
    res.status(404).json({ error: '反馈不存在' });
    return;
  }
  const body = req.body || {};
  const updates: string[] = [];
  const values: unknown[] = [];
  if (body.status !== undefined) {
    const status = String(body.status);
    if (!STATUSES.has(status)) {
      res.status(400).json({ error: '反馈状态不正确' });
      return;
    }
    updates.push('status = ?');
    values.push(status);
    updates.push('resolved_at = ?');
    values.push(status === 'resolved' || status === 'closed' ? Date.now() : null);
  }
  if (body.adminNote !== undefined) {
    updates.push('admin_note = ?');
    values.push(String(body.adminNote || '').trim().slice(0, 2000) || null);
  }
  if (!updates.length) {
    res.status(400).json({ error: '没有可更新的内容' });
    return;
  }
  updates.push('updated_at = ?');
  values.push(Date.now());
  values.push(id);
  db.prepare(`UPDATE feedback SET ${updates.join(', ')} WHERE id = ?`).run(...values);
  res.json({ item: rowToFeedback(db.prepare('SELECT * FROM feedback WHERE id = ?').get(id)) });
});

router.get('/:id/image/:imageId', (req: Request, res: Response) => {
  const row = db.prepare('SELECT id, user_id, images_json FROM feedback WHERE id = ?').get(req.params.id) as
    { id: string; user_id: string; images_json: string } | undefined;
  if (!row) {
    res.status(404).json({ error: '反馈不存在' });
    return;
  }
  if (row.user_id !== req.user!.userId && !isPlatformAdmin(req)) {
    res.status(403).json({ error: '无权查看该图片' });
    return;
  }
  const image = parseStoredImages(row.images_json).find((item) => item.id === req.params.imageId);
  if (!image) {
    res.status(404).json({ error: '图片不存在' });
    return;
  }
  const filePath = path.join(uploadsRoot, row.id, path.basename(image.file));
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: '图片文件不存在' });
    return;
  }
  res.setHeader('Content-Type', image.mime);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.sendFile(filePath);
});

export default router;
