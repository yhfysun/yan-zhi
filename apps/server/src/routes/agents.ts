// 智能体完整 CRUD 路由（本地智能体数据统一归后端）。
// 前端只负责展示/交互，智能体定义（含工作流/挂载/子智能体）存 server agent 表。
// 归属：guest 为默认身份（桌面内置 server / web 未登录）；放开登录后按 user_id 隔离。
// 内置智能体（默认日常办公助手、pageAgent）is_public=1 全局可见，user_id 归 guest 兜底。
import { Router, Request, Response } from 'express';
import { v4 as uuid } from 'uuid';
import { authMiddleware, getAuthMode } from '../auth.js';
import { aclExistsSql } from '../services/resource-acl.js';
import { userIsSuperAdmin } from '../rbac.js';
import { db, resetBuiltinAgent } from '../db.js';
import { DEFAULT_AGENT_PARAMS } from '../constants.js';
import { validateModelPools } from '../services/model-pools.js';
import '../enterprise/schema.js';

const router = Router();
router.use(authMiddleware);

/** agent 行 → 前端可消费对象（保留原始列，前端 rowToAgent 解析 JSON 字段） */
function rowToAgentDto(r: any) {
  return r;
}

const AGENT_VISIBILITY_PREFIX = 'agent_visibility:';

/** 读取当前用户隐藏的智能体 ID 列表（app_config，用户隔离）。坏数据按空列表处理。 */
function getHiddenAgentIds(userId: string): Set<string> {
  try {
    const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(AGENT_VISIBILITY_PREFIX + userId) as
      { value?: string } | undefined;
    const parsed = row?.value ? JSON.parse(row.value) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && !!id) : []);
  } catch {
    return new Set();
  }
}

function saveHiddenAgentIds(userId: string, ids: Set<string>): void {
  const value = JSON.stringify([...ids].sort());
  db.prepare(
    `INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(AGENT_VISIBILITY_PREFIX + userId, value, Date.now());
}

/**
 * 普通成员只能完整管理自己创建的非内置智能体。
 * 内置 / 默认智能体只在单机管理员或平台超级管理员下保留维护能力，
 * 公开共享与 ACL 授权智能体归创建者管理，使用者只读。
 */
function canManageAgentRow(row: any, userId: string): boolean {
  if (!row) return false;
  const platformDefault = !!row.is_builtin || !!row.is_default;
  if (platformDefault) return getAuthMode() === 'guest' || userIsSuperAdmin(userId);
  return row.user_id === userId;
}

/** 官方默认商城只允许超级管理员（或本地单机管理员）写入。 */
function canPublishOfficial(userId: string): boolean {
  return getAuthMode() === 'guest' || userIsSuperAdmin(userId);
}

function visibleAgentRow(userId: string, agentId: string): any | undefined {
  return db.prepare(
    `SELECT * FROM agent
     WHERE id = ? AND (user_id = ? OR COALESCE(is_builtin, 0) = 1 OR COALESCE(is_default, 0) = 1
        OR user_id = 'guest' OR ${aclExistsSql('agent', 'agent.id')})`,
  ).get(agentId, userId, userId, userId, userId) as any;
}

function decorateAgentRow(row: any, userId: string, hiddenIds?: Set<string>) {
  const hidden = hiddenIds ?? getHiddenAgentIds(userId);
  return {
    ...row,
    shared: String(row.user_id || '') !== userId,
    hidden: hidden.has(row.id),
    canManage: canManageAgentRow(row, userId),
  };
}

// GET /api/agents —— 当前用户的智能体列表（含全局公共内置智能体）
router.get('/', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  // shared = 可见但非本人拥有（公开共享 / ACL 授权）＝「团队来源」唯一判定，前端只读展示。占位符：SELECT 1 + WHERE 4。
  const rows = db.prepare(
    `SELECT *, (COALESCE(user_id,'') <> ?) AS shared FROM agent
     WHERE user_id = ? OR COALESCE(is_builtin, 0) = 1 OR COALESCE(is_default, 0) = 1
        OR user_id = 'guest' OR ${aclExistsSql('agent', 'agent.id')}
        ORDER BY is_default DESC, is_builtin DESC, created_at ASC`,
  ).all(userId, userId, userId, userId, userId);
  const hiddenIds = getHiddenAgentIds(userId);
  res.json({ data: rows.map((r: any) => decorateAgentRow(r, userId, hiddenIds)) });
});

// GET /api/agents/:id
router.get('/:id', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const row = visibleAgentRow(userId, req.params.id);
  if (!row) { res.status(404).json({ error: '智能体不存在' }); return; }
  res.json({ data: decorateAgentRow(row, userId) });
});

/** 解析可空 JSON 字符串字段 */
function parseJsonCol(v: unknown, fallback: unknown = null): unknown {
  if (v == null) return fallback;
  try { return JSON.parse(String(v)); } catch { return fallback; }
}

// POST /api/agents —— 创建智能体（含工作流/挂载/子智能体）
router.post('/', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  let b = req.body || {};
  if (!b.name || !String(b.name).trim()) { res.status(400).json({ error: '智能体名称为必填项' }); return; }
  // 官方默认商城只有超级管理员可以写入；普通成员和企业管理员走企业商城。
  if (b.isPublic && !canPublishOfficial(userId)) {
    b = { ...b, isPublic: false };
  }
  const id = b.id || uuid();
  const now = Date.now();
  db.prepare(
    `INSERT INTO agent (id, user_id, name, description, avatar, system_prompt, temperature, max_tokens, top_p, frequency_penalty, presence_penalty, platform_id, model_id, workflow_json, inputs_schema_json, config_json, parent_agent_id, agent_kind, allow_sub_agent, is_default, type, builtin_tool_ids, custom_tool_ids, mcp_tool_mounts, skill_ids, sub_agent_ids, ontology_ids, knowledge_base_ids, model_pools_json, category, is_public, version, rule_ids_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id, userId,
    String(b.name).trim(),
    b.description || null,
    b.avatar || null,
    b.systemPrompt || null,
    b.temperature ?? DEFAULT_AGENT_PARAMS.temperature,
    b.maxTokens ?? DEFAULT_AGENT_PARAMS.maxTokens,
    b.topP ?? DEFAULT_AGENT_PARAMS.topP,
    b.frequencyPenalty ?? DEFAULT_AGENT_PARAMS.frequencyPenalty,
    b.presencePenalty ?? DEFAULT_AGENT_PARAMS.presencePenalty,
    b.platformId || null,
    b.modelId || null,
    JSON.stringify(b.workflow || { nodes: [], edges: [] }),
    b.inputsSchema ? JSON.stringify(b.inputsSchema) : null,
    b.config ? JSON.stringify(b.config) : null,
    b.parentAgentId || null,
    b.agentKind === 'sub' ? 'sub' : 'main',
    b.allowSubAgent ? 1 : 0,
    b.isDefault ? 1 : 0,
    b.type || 'harness',
    JSON.stringify(b.builtinToolIds || []),
    JSON.stringify(b.customToolIds || []),
    JSON.stringify(b.mcpToolMounts || []),
    JSON.stringify(b.skillIds || []),
    JSON.stringify(b.subAgentIds || []),
    JSON.stringify(b.ontologyIds || []),
    JSON.stringify(b.knowledgeBaseIds || []),
    // 模型候选池：创建时同样走校验（错配模型进池必须在写入口拦下）
    JSON.stringify((() => {
      if (b.modelPools === undefined || b.modelPools === null) return {};
      const v = validateModelPools(db, userId, b.modelPools);
      if (!v.ok) throw new Error(v.error || 'modelPools 校验失败');
      return v.pools || {};
    })()),
    b.category || '',
    b.isPublic ? 1 : 0,
    b.version ?? 1,
    JSON.stringify(b.ruleIds || []),
    now, now,
  );
  const row = db.prepare('SELECT * FROM agent WHERE id = ?').get(id);
  res.json({ data: rowToAgentDto(row) });
});

// PATCH /api/agents/:id —— 更新智能体
router.patch('/:id', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const existing = visibleAgentRow(userId, req.params.id);
  if (!existing) { res.status(404).json({ error: '智能体不存在或无权修改' }); return; }
  if (!canManageAgentRow(existing, userId)) {
    res.status(403).json({ error: '平台智能体和共享智能体不可修改', code: 'AGENT_READ_ONLY' });
    return;
  }
  const b = req.body || {};
  const sets: string[] = [];
  const vals: any[] = [];
  const strMap: Record<string, string> = {
    name: 'name', description: 'description', avatar: 'avatar', systemPrompt: 'system_prompt',
    platformId: 'platform_id', modelId: 'model_id', type: 'type', parentAgentId: 'parent_agent_id',
    // 分类：main=主智能体（会话可选中）/ sub=子智能体（仅供其他智能体引用委派）
    agentKind: 'agent_kind',
  };
  for (const [k, col] of Object.entries(strMap)) {
    if (b[k] !== undefined) { sets.push(`${col} = ?`); vals.push(b[k]); }
  }
  for (const [k, col] of Object.entries({ temperature: 'temperature', maxTokens: 'max_tokens', topP: 'top_p', frequencyPenalty: 'frequency_penalty', presencePenalty: 'presence_penalty' })) {
    if (b[k] !== undefined) { sets.push(`${col} = ?`); vals.push(b[k]); }
  }
  const jsonMap: Record<string, string> = {
    workflow: 'workflow_json', inputsSchema: 'inputs_schema_json', config: 'config_json',
    builtinToolIds: 'builtin_tool_ids', customToolIds: 'custom_tool_ids', mcpToolMounts: 'mcp_tool_mounts',
    skillIds: 'skill_ids', subAgentIds: 'sub_agent_ids', ontologyIds: 'ontology_ids',
    knowledgeBaseIds: 'knowledge_base_ids', ruleIds: 'rule_ids_json',
  };
  const strMap2: Record<string, string> = {
    category: 'category',
  };
  for (const [k, col] of Object.entries(jsonMap)) {
    if (b[k] !== undefined) { sets.push(`${col} = ?`); vals.push(JSON.stringify(b[k])); }
  }
  // 模型候选池（model-candidate-pools）：写路径必须过 validateModelPools（槽位错配/越权引用在此挡住）
  if (b.modelPools !== undefined) {
    const v = validateModelPools(db, userId, b.modelPools);
    if (!v.ok) { res.status(400).json({ error: v.error }); return; }
    sets.push('model_pools_json = ?'); vals.push(JSON.stringify(v.pools || {}));
  }
  for (const [k, col] of Object.entries(strMap2)) {
    if (b[k] !== undefined) { sets.push(`${col} = ?`); vals.push(b[k]); }
  }
  for (const [k, col] of Object.entries({ isDefault: 'is_default', allowSubAgent: 'allow_sub_agent', isPublic: 'is_public' })) {
    if (b[k] !== undefined) {
      // 官方默认商城只有超级管理员可以写入。
      if (k === 'isPublic' && b[k] && !canPublishOfficial(userId)) {
        res.status(403).json({ error: '官方默认智能体商城只有超级管理员可以维护', code: 'SUPER_ADMIN_REQUIRED' });
        return;
      }
      sets.push(`${col} = ?`); vals.push(b[k] ? 1 : 0);
    }
  }
  if (b.version !== undefined) { sets.push('version = ?'); vals.push(b.version); }
  if (sets.length === 0) { const row = db.prepare('SELECT * FROM agent WHERE id = ?').get(req.params.id); res.json({ data: row }); return; }
  sets.push('updated_at = ?'); vals.push(Date.now());
  vals.push(req.params.id, userId);
  db.prepare(
    `UPDATE agent SET ${sets.join(', ')}
     WHERE id = ? AND user_id = ? AND COALESCE(is_builtin, 0) = 0 AND COALESCE(is_default, 0) = 0`,
  ).run(...vals);
  const row = db.prepare('SELECT * FROM agent WHERE id = ?').get(req.params.id);
  res.json({ data: rowToAgentDto(row) });
});

// PATCH /api/agents/:id/visibility —— 仅调整当前用户自己的显示偏好，不修改智能体定义或权限。
router.patch('/:id/visibility', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const hidden = req.body?.hidden;
  if (typeof hidden !== 'boolean') {
    res.status(400).json({ error: 'hidden 必须为布尔值' });
    return;
  }
  const row = visibleAgentRow(userId, req.params.id);
  if (!row) { res.status(404).json({ error: '智能体不存在或无权设置' }); return; }

  const hiddenIds = getHiddenAgentIds(userId);
  if (hidden) {
    const rows = db.prepare(
      `SELECT id, agent_kind, type FROM agent
       WHERE user_id = ? OR COALESCE(is_builtin, 0) = 1 OR COALESCE(is_default, 0) = 1
          OR user_id = 'guest' OR ${aclExistsSql('agent', 'agent.id')}`,
    ).all(userId, userId, userId, userId) as Array<{ id: string; agent_kind?: string; type?: string }>;
    const keepsSelectable = rows.some((r) =>
      r.id !== row.id && !hiddenIds.has(r.id) && r.agent_kind !== 'sub' && r.type !== 'workflow',
    );
    if (!keepsSelectable) {
      res.status(409).json({ error: '至少保留一个会话可用的智能体', code: 'LAST_VISIBLE_AGENT' });
      return;
    }
    hiddenIds.add(row.id);
  } else {
    hiddenIds.delete(row.id);
  }
  saveHiddenAgentIds(userId, hiddenIds);
  res.json({ data: decorateAgentRow(row, userId, hiddenIds) });
});

// DELETE /api/agents/:id
router.delete('/:id', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const existing = visibleAgentRow(userId, req.params.id);
  if (!existing) { res.status(404).json({ error: '智能体不存在或无权删除' }); return; }
  if (!canManageAgentRow(existing, userId)) {
    res.status(403).json({ error: '平台智能体和共享智能体不可删除', code: 'AGENT_READ_ONLY' });
    return;
  }
  db.prepare(
    'DELETE FROM agent WHERE id = ? AND user_id = ? AND COALESCE(is_builtin, 0) = 0 AND COALESCE(is_default, 0) = 0',
  ).run(req.params.id, userId);
  res.json({ ok: true });
});

// POST /api/agents/:id/reset —— 恢复内置 agent 默认值（提示词/工具挂载/子智能体/skill/config）
router.post('/:id/reset', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const row = visibleAgentRow(userId, req.params.id);
  if (!row) { res.status(404).json({ error: '智能体不存在' }); return; }
  if (getAuthMode() !== 'guest' && !userIsSuperAdmin(userId)) {
    res.status(403).json({ error: '普通成员不可重置平台智能体', code: 'AGENT_READ_ONLY' });
    return;
  }
  const ok = resetBuiltinAgent(req.params.id);
  if (!ok) { res.status(404).json({ error: '该智能体不是内置智能体或不存在，无法恢复默认' }); return; }
  const next = db.prepare('SELECT * FROM agent WHERE id = ?').get(req.params.id);
  res.json({ data: decorateAgentRow(next, userId) });
});

export default router;
