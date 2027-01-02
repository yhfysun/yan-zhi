/**
 * 多媒体工作室统一分类项目台（P0：视觉项目 + 分类会话聚合，零新增项目表）。
 *
 * 分类语义与 DramaWorkbench.vue 的 creationTypes 一一对应：
 * - image：visual_project 表（项目式视觉创作）
 * - script / audio / video：conversation 表中 source='media-studio' 且
 *   source_meta_json.creationType 匹配的会话（P0 先复用会话，P1 再视需要下沉独立表）
 * - drama：由 DramaProductionStudio 自有作品库承载，不在此聚合
 */
import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { authMiddleware } from '../auth.js';
import { listVisualProjects } from '../services/visual-project-store.js';

const router = Router();
router.use(authMiddleware);

const SESSION_CATEGORIES = new Set(['script', 'audio', 'video']);
const ALL_CATEGORIES = new Set(['image', 'script', 'audio', 'video', 'drama']);

export interface MediaProjectItem {
  id: string;
  category: string;
  name: string;
  status: string;
  meta: string;
  updatedAt: number;
  conversationId: string;
}

function uid(req: any): string {
  return String(req.user?.userId || 'guest');
}

function parseMeta(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function listSessionProjects(userId: string, category: string): MediaProjectItem[] {
  const rows = db.prepare(
    `SELECT id, title, source_meta_json, updated_at FROM conversation
     WHERE user_id = ? AND source = 'media-studio' ORDER BY updated_at DESC LIMIT 500`,
  ).all(userId) as Array<{ id: string; title: string; source_meta_json: string | null; updated_at: number }>;
  const out: MediaProjectItem[] = [];
  for (const row of rows) {
    const meta = parseMeta(row.source_meta_json);
    if (String(meta.creationType || meta.category || '') !== category) continue;
    const brief = meta.brief as Record<string, unknown> | undefined;
    const goal = String(meta.goal || brief?.goal || '').trim();
    out.push({
      id: row.id,
      category,
      name: row.title,
      status: String(meta.status || 'in-progress'),
      meta: goal ? goal.slice(0, 60) : '多媒体制作人项目',
      updatedAt: row.updated_at,
      conversationId: row.id,
    });
  }
  return out;
}

router.get('/', (req: any, res: any) => {
  const category = String(req.query.category || '').trim() || 'image';
  if (!ALL_CATEGORIES.has(category)) {
    return res.status(400).json({ error: '未知的多媒体项目分类' });
  }
  const q = String(req.query.q || '').trim().toLowerCase();
  let items: MediaProjectItem[] = [];
  if (category === 'image') {
    items = listVisualProjects(uid(req)).map((p) => ({
      id: p.id,
      category: 'image',
      name: p.name,
      status: p.status || (p.currentPlanId ? 'in-progress' : 'draft'),
      meta: p.templateId ? `样板：${p.templateId}` : (p.brief.productName || '视觉项目'),
      updatedAt: p.updatedAt,
      conversationId: p.projectConversationId,
    }));
  } else if (SESSION_CATEGORIES.has(category)) {
    items = listSessionProjects(uid(req), category);
  }
  if (q) items = items.filter((item) => item.name.toLowerCase().includes(q) || item.meta.toLowerCase().includes(q));
  return res.json({ data: items });
});

/** 创建分类会话项目（口播/音频/视频）；视觉项目走 /api/visual/projects。 */
router.post('/', (req: any, res: any) => {
  const userId = uid(req);
  const category = String(req.body?.category || '').trim();
  if (!SESSION_CATEGORIES.has(category)) {
    return res.status(400).json({ error: '该分类请走对应的项目创建入口' });
  }
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: '请填写项目名称' });
  const goal = String(req.body?.goal || '').trim().slice(0, 2000);
  const brief = req.body?.brief && typeof req.body.brief === 'object' ? req.body.brief : {};
  const now = Date.now();
  const id = `mc_${randomUUID().slice(0, 12)}`;
  const meta = { scope: 'multimedia-project', creationType: category, status: 'draft', goal, brief };
  db.prepare(
    `INSERT INTO conversation (id, user_id, title, mode, source, source_meta_json, created_at, updated_at)
     VALUES (?, ?, ?, 'director', 'media-studio', ?, ?, ?)`,
  ).run(id, userId, name, JSON.stringify(meta), now, now);
  return res.status(201).json({ data: {
    id,
    category,
    name,
    status: 'draft',
    meta: goal ? goal.slice(0, 60) : '多媒体制作人项目',
    updatedAt: now,
    conversationId: id,
  } satisfies MediaProjectItem });
});

router.get('/:id', (req: any, res: any) => {
  const row = db.prepare(
    'SELECT id, title, source_meta_json, created_at, updated_at FROM conversation WHERE id = ? AND user_id = ?',
  ).get(req.params.id, uid(req)) as any;
  if (!row) return res.status(404).json({ error: '项目不存在' });
  const meta = parseMeta(row.source_meta_json);
  return res.json({ data: {
    id: row.id,
    category: String(meta.creationType || meta.category || 'script'),
    name: row.title,
    status: String(meta.status || 'in-progress'),
    meta: String(meta.goal || '').slice(0, 200),
    goal: String(meta.goal || ''),
    brief: meta.brief || {},
    updatedAt: row.updated_at,
    conversationId: row.id,
  } });
});

router.patch('/:id', (req: any, res: any) => {
  const row = db.prepare('SELECT source_meta_json FROM conversation WHERE id = ? AND user_id = ?')
    .get(req.params.id, uid(req)) as { source_meta_json: string | null } | undefined;
  if (!row) return res.status(404).json({ error: '项目不存在' });
  const meta = parseMeta(row.source_meta_json);
  if (typeof req.body?.goal === 'string') meta.goal = req.body.goal.slice(0, 2000);
  if (req.body?.brief && typeof req.body.brief === 'object') meta.brief = req.body.brief;
  if (typeof req.body?.status === 'string') meta.status = req.body.status;
  db.prepare('UPDATE conversation SET source_meta_json = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify(meta), Date.now(), req.params.id);
  return res.json({ data: { id: req.params.id, meta } });
});

export default router;
