/**
 * skill-forge.ts (routes) — P2 技能铸造 API
 *
 * POST /forge/from-trajectory  — 从当前会话轨迹生成 recipe 草稿
 * POST /forge/test/:id         — 触发实测门禁（内部调 browser_run_recipe）
 * POST /forge/approve/:id      — 人工确认转正
 * GET  /forge/list             — 列出所有 forge 产物
 */
import { Router, Request, Response } from 'express';
import { authMiddleware, isLoopbackRequest } from '../auth.js';
import { db } from '../db.js';
import { executionProfileForRequest, isHostedNetworkProfile } from '../execution-profile.js';
import { trajectoryToRecipe, packageAndDraft, approveForgedRecipe, getTrajectory, forgeTest } from '../services/skill-forge.js';

const router = Router();
router.use(authMiddleware);
router.use((req: Request, res: Response, next) => {
  if (isHostedNetworkProfile(executionProfileForRequest(isLoopbackRequest(req)))) {
    res.status(403).json({
      error: 'Skill Forge 会写本机配方文件并执行浏览器实测，只允许完整桌面本机使用。',
      code: 'HOSTED_SKILL_FORGE_DISABLED',
    });
    return;
  }
  next();
});

router.post('/from-trajectory', (req: Request, res: Response) => {
  const { convId, title } = req.body || {};
  if (!convId) { res.status(400).json({ error: 'convId required' }); return; }
  const owned = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?')
    .get(String(convId), req.user!.userId);
  if (!owned) { res.status(404).json({ error: '会话不存在或不属于当前用户' }); return; }
  const steps = getTrajectory(convId);
  if (steps.length < 3) { res.json({ data: null, message: '轨迹太短，不足以提炼配方' }); return; }
  const recipe = trajectoryToRecipe(convId, title || 'untitled');
  if (!recipe) { res.json({ data: null, message: '轨迹无法转化为有效配方' }); return; }
  packageAndDraft(recipe).then(result => {
    res.json({ data: { recipeId: recipe.id, draftId: result.draftId, path: result.path, steps: recipe.steps.length, site: recipe.site, requires_identity: recipe.requires_identity } });
  }).catch(e => res.status(500).json({ error: e?.message }));
});

router.get('/list', (_req: Request, res: Response) => {
  // Query skill_draft table for forge products
  try {
    const rows = db.prepare(`SELECT id, name, description, status, created_at FROM skill_draft WHERE name LIKE 'recipe_%' OR id LIKE 'sd_%' ORDER BY created_at DESC LIMIT 50`).all();
    res.json({ data: rows });
  } catch { res.json({ data: [] }); }
});

router.post('/approve/:draftId', (req: Request, res: Response) => {
  const r = approveForgedRecipe(req.params.draftId);
  if (!r.ok) { res.status(400).json({ error: r.error }); return; }
  res.json({ data: { approved: req.params.draftId } });
});

router.post('/test/:recipeId', (req: Request, res: Response) => {
  const { identityId } = req.body || {};
  const recipeId = req.params.recipeId;
  if (!/^recipe_[a-z0-9]{4,64}$/i.test(recipeId)) {
    res.status(400).json({ error: 'recipeId 非法' });
    return;
  }
  // Load recipe from filesystem
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const recipePath = path.join(process.cwd(), '.yan-zhi', 'recipes', `${recipeId}.json`);
  fs.readFile(recipePath, 'utf8').then((raw: string) => {
    const parsed = JSON.parse(raw);
    const recipe = { id: recipeId, name: recipeId, description: '', site: parsed.site || '', steps: parsed.steps, requires_identity: !!identityId, createdAt: Date.now(), testRuns: [], status: 'testing' as const };
    forgeTest(recipe as any, identityId).then(result => {
      res.json({ data: result });
    }).catch(e => res.status(500).json({ error: e?.message }));
  }).catch(() => res.status(404).json({ error: `Recipe ${recipeId} not found` }));
});

export default router;
