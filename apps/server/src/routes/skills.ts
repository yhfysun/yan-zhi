import { Router, Request, Response } from 'express';
import { v4 as uuid } from 'uuid';
import { authMiddleware, getAuthMode } from '../auth.js';
import { aclExistsSql } from '../services/resource-acl.js';
import { db, resetBuiltinSkill } from '../db.js';
import { isSafeSkillFilePath } from '../services/skill-files.js';
import { scanExtensionObject } from '../services/extension-content-scan.js';
import { auditSkill } from '../services/skill-audit.js';
import { prescribeSkills } from '../services/skill-prescription.js';
import {
  currentSkillPackageDigest,
  listSkillModelEvalRuns,
  runSkillModelEvaluation,
} from '../services/skill-model-eval.js';
import { userIsSuperAdmin } from '../rbac.js';

const router = Router();
router.use(authMiddleware);

function canPublishOfficial(userId: string): boolean {
  return getAuthMode() === 'guest' || userIsSuperAdmin(userId);
}

function visibleSkill(userId: string, skillId: string): any | null {
  return db.prepare(
    `SELECT * FROM skill
      WHERE id = ? AND (user_id = ? OR user_id = ? OR ${aclExistsSql('skill', 'skill.id')})
      LIMIT 1`,
  ).get(skillId, userId, 'guest', userId, userId, userId) || null;
}

// GET /api/skills —— 可见 = 自己的 ∪ guest 预置 ∪ ACL 授权；其他共享资源需从商城拉取副本
router.get('/', (req: Request, res: Response) => {
  const uid = req.user!.userId;
  const rows = db.prepare(`SELECT *, (COALESCE(user_id,'') <> ?) AS shared FROM skill
    WHERE user_id = ? OR user_id = ? OR ${aclExistsSql('skill', 'skill.id')}
    ORDER BY created_at DESC`).all(uid, uid, 'guest', uid, uid, uid);
  res.json({ data: rows.map((r: any) => ({ ...r, shared: !!r.shared })) });
});

// POST /api/skills/audit —— 只读静态体检；不写库、不执行 Skill 或子文件。
router.post('/audit', (req: Request, res: Response) => {
  res.json({ data: auditSkill(req.body || {}) });
});

// POST /api/skills/recommend —— 按任务目标从当前用户可见 Skill 中做确定性推荐。
// 不调用模型、不安装、不改挂载；只返回候选、分数和可解释的命中原因。
router.post('/recommend', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const goal = String(req.body?.goal || '').trim().slice(0, 2000);
  if (!goal) { res.status(400).json({ error: '请先描述要完成的任务' }); return; }
  const rows = db.prepare(`SELECT id, name, description, triggers_json, category, enabled, source FROM skill
    WHERE user_id = ? OR user_id = ? OR ${aclExistsSql('skill', 'skill.id')}
    ORDER BY enabled DESC, created_at DESC`).all(userId, 'guest', userId, userId, userId, userId) as any[];
  const candidates = rows.map((row) => {
    let triggers: string[] = [];
    try {
      const parsed = JSON.parse(row.triggers_json || '[]');
      if (Array.isArray(parsed)) triggers = parsed.map(String);
    } catch { /* 单条坏数据不拖垮推荐 */ }
    return {
      id: String(row.id),
      name: String(row.name || ''),
      description: String(row.description || ''),
      triggers,
      category: row.category,
      enabled: Number(row.enabled) !== 0,
      source: row.source,
    };
  });
  res.json({
    data: {
      goal,
      matches: prescribeSkills(goal, candidates),
      note: '推荐基于名称、描述、触发词和分类的确定性匹配；不会自动安装或挂载。',
    },
  });
});

// GET /api/skills/:id/model-evaluations —— 最近的模型端到端评测；包内容变化后自动标 stale。
router.get('/:id/model-evaluations', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const skill = visibleSkill(userId, req.params.id);
  if (!skill) {
    res.status(404).json({ error: 'Skill 不存在' });
    return;
  }
  const currentDigest = currentSkillPackageDigest(skill);
  res.json({
    data: {
      currentDigest,
      runs: listSkillModelEvalRuns(skill.id, currentDigest),
    },
  });
});

// POST /api/skills/:id/model-evaluations —— 用户显式触发模型端到端评测。
// 题数/费用有硬上限；不在保存 Skill 时自动运行。
router.post('/:id/model-evaluations', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const skill = visibleSkill(userId, req.params.id);
  if (!skill) {
    res.status(404).json({ error: 'Skill 不存在' });
    return;
  }
  try {
    const run = await runSkillModelEvaluation({
      userId,
      skillId: String(skill.id),
      body: skill.body,
      filesJson: skill.files_json,
      platformId: req.body?.platformId,
      modelId: req.body?.modelId,
      maxCases: req.body?.maxCases,
      costLimitCny: req.body?.costLimitCny,
      maxTokens: req.body?.maxTokens,
    });
    res.json({ data: run });
  } catch (error) {
    res.status(400).json({ error: (error as Error).message || '模型端到端评测失败' });
  }
});

// POST /api/skills
router.post('/', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const { name, description, triggers, body, category, files, pageAssets, capabilities, alwaysInject, force } = req.body || {};
  if (!name || !body) { res.status(400).json({ error: '名称和 body 为必填项' }); return; }
  // 子目录文件（2026-10-06）：[{path, content}]，path 相对 skill 根（禁绝对路径/..）
  const safeFiles = Array.isArray(files)
    ? files.filter((f: any) => f && typeof f.path === 'string' && isSafeSkillFilePath(f.path) && typeof f.content === 'string')
        .map((f: any) => ({ path: String(f.path).replace(/\\/g, '/').trim(), content: String(f.content) }))
    : [];

  // ★ 内容注入扫描（2026-12-31 P2-2）：声明文本会进模型上下文，命中注入模式
  //   必须人工确认（重提交带 force:true 放行）——提示词约束挡不住工具描述投毒。
  const scanFindings = scanExtensionObject({ name, description, triggers, body, files: safeFiles });
  if (scanFindings.length > 0 && force !== true) {
    res.status(422).json({ error: '内容扫描命中疑似注入模式，请人工确认后带 force:true 重提交', code: 'CONTENT_SCAN_HIT', findings: scanFindings });
    return;
  }

  const id = uuid();
  const now = Date.now();
  db.prepare(
    'INSERT INTO skill (id, user_id, name, description, triggers_json, body, category, files_json, page_asset_refs_json, asset_capabilities_json, enabled, installs, always_inject, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    id, userId, name, description || null, JSON.stringify(triggers || []), body, category || null,
    safeFiles.length ? JSON.stringify(safeFiles) : null,
    JSON.stringify(Array.isArray(pageAssets) ? pageAssets : []),
    JSON.stringify(Array.isArray(capabilities) ? capabilities : []),
    1, 0, alwaysInject ? 1 : 0, now,
  );
  const row = db.prepare('SELECT * FROM skill WHERE id = ?').get(id);
  res.json({ data: row });
});

// PATCH /api/skills/:id
router.patch('/:id', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const sid = req.params.id;
  const existing = db.prepare('SELECT * FROM skill WHERE id = ? AND user_id = ?').get(sid, userId) as any;
  if (!existing) { res.status(404).json({ error: 'Skill 不存在' }); return; }

  const sets: string[] = [];
  const vals: any[] = [];
  // ★ 内容注入扫描（2026-12-31 P2-2）：PATCH 改声明面（name/description/body/triggers/files）时同样过扫描。
  if (req.body.name !== undefined || req.body.description !== undefined || req.body.body !== undefined
    || req.body.triggers !== undefined || req.body.files !== undefined) {
    const merged: Record<string, unknown> = {
      name: req.body.name ?? existing.name,
      description: req.body.description ?? existing.description,
      body: req.body.body ?? existing.body,
      triggers: req.body.triggers ?? (() => { try { return JSON.parse(existing.triggers_json || '[]'); } catch { return []; } })(),
      files: req.body.files ?? (() => { try { return JSON.parse(existing.files_json || '[]'); } catch { return []; } })(),
    };
    const scanFindings = scanExtensionObject(merged);
    if (scanFindings.length > 0 && req.body.force !== true) {
      res.status(422).json({ error: '内容扫描命中疑似注入模式，请人工确认后带 force:true 重提交', code: 'CONTENT_SCAN_HIT', findings: scanFindings });
      return;
    }
  }
  if (req.body.name !== undefined) { sets.push('name = ?'); vals.push(req.body.name); }
  if (req.body.description !== undefined) { sets.push('description = ?'); vals.push(req.body.description); }
  if (req.body.body !== undefined) { sets.push('body = ?'); vals.push(req.body.body); }
  if (req.body.enabled !== undefined) { sets.push('enabled = ?'); vals.push(req.body.enabled ? 1 : 0); }
  if (req.body.alwaysInject !== undefined) { sets.push('always_inject = ?'); vals.push(req.body.alwaysInject ? 1 : 0); }
  if (req.body.category !== undefined) { sets.push('category = ?'); vals.push(req.body.category); }
  if (req.body.triggers !== undefined) { sets.push('triggers_json = ?'); vals.push(JSON.stringify(req.body.triggers)); }
  if (req.body.pageAssets !== undefined) { sets.push('page_asset_refs_json = ?'); vals.push(JSON.stringify(Array.isArray(req.body.pageAssets) ? req.body.pageAssets : [])); }
  if (req.body.capabilities !== undefined) { sets.push('asset_capabilities_json = ?'); vals.push(JSON.stringify(Array.isArray(req.body.capabilities) ? req.body.capabilities : [])); }
  // 子目录文件整体替换（2026-10-06）：传数组=设置，传 null=清空；不传=不动
  if (req.body.files !== undefined) {
    if (req.body.files === null) { sets.push('files_json = ?'); vals.push(null); }
    else if (Array.isArray(req.body.files)) {
      const safe = req.body.files.filter((f: any) => f && typeof f.path === 'string' && isSafeSkillFilePath(f.path) && typeof f.content === 'string')
        .map((f: any) => ({ path: String(f.path).replace(/\\/g, '/').trim(), content: String(f.content) }));
      sets.push('files_json = ?'); vals.push(safe.length ? JSON.stringify(safe) : null);
    }
  }
  // 官方默认商城只有超级管理员可以写入。
  if (req.body.isPublic !== undefined) {
    if (req.body.isPublic && !canPublishOfficial(userId)) {
      res.status(403).json({ error: '官方默认技能商城只有超级管理员可以维护', code: 'SUPER_ADMIN_REQUIRED' });
      return;
    }
    sets.push('is_public = ?'); vals.push(req.body.isPublic ? 1 : 0);
  }
  if (sets.length === 0) { res.json({ data: existing }); return; }
  vals.push(sid);
  db.prepare(`UPDATE skill SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  const row = db.prepare('SELECT * FROM skill WHERE id = ?').get(sid);
  res.json({ data: row });
});

// DELETE /api/skills/:id
router.delete('/:id', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const sid = req.params.id;
  const existing = db.prepare('SELECT * FROM skill WHERE id = ? AND user_id = ?').get(sid, userId);
  if (!existing) { res.status(404).json({ error: 'Skill 不存在' }); return; }
  db.prepare('DELETE FROM skill WHERE id = ?').run(sid);
  res.json({ ok: true });
});

// POST /api/skills/:id/reset —— 恢复内置 skill 默认值（name/description/triggers/body/category）
router.post('/:id/reset', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  if (!canPublishOfficial(userId)) {
    res.status(403).json({ error: '普通成员不可重置平台技能', code: 'SUPER_ADMIN_REQUIRED' });
    return;
  }
  const ok = resetBuiltinSkill(req.params.id);
  if (!ok) { res.status(404).json({ error: '该 Skill 不是内置 skill 或不存在，无法恢复默认' }); return; }
  const row = db.prepare('SELECT * FROM skill WHERE id = ?').get(req.params.id);
  res.json({ data: row });
});

export default router;
