/**
 * 快捷入口卡片（2026-12-19，融入百智办公 B3）+ 斜杠资源引用目录（B2）。
 *
 * quick_action：管理员/用户配置高频场景卡片（海报/Logo/PPT/视频/记账…），
 * 用户在输入框下方一键发起。visible_scope 控制可见范围，复用强制规则的 org/role 命中逻辑。
 *
 * slashCatalog：/ 引用面板的统一资源目录 —— 把「模型 / 技能 / 知识库」聚合成一份可搜索列表，
 * 复用现有 listTeamResourceCatalog + knowledge_base 查询，不另起数据通路。
 */
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { listTeamResourceCatalog } from './resources.js';
import './schema.js';

export type QuickActionScope = 'owner' | 'all' | 'org' | 'role';

export interface QuickActionInput {
  label: string;
  icon?: string;
  prompt: string;
  mode?: string;
  sortOrder?: number;
  enabled?: boolean;
  visibleScope?: QuickActionScope;
  targetIds?: string[];
}

export interface QuickActionRow {
  id: string;
  ownerUserId: string | null;
  label: string;
  icon?: string;
  prompt: string;
  mode?: string;
  sortOrder: number;
  enabled: boolean;
  visibleScope: QuickActionScope;
  targetIds: string[];
}

function rowToAction(r: any): QuickActionRow {
  let targetIds: string[] = [];
  try { targetIds = r.target_ids ? JSON.parse(r.target_ids) : []; } catch { targetIds = []; }
  return {
    id: r.id, ownerUserId: r.owner_user_id || null, label: r.label, icon: r.icon || undefined,
    prompt: r.prompt, mode: r.mode || undefined, sortOrder: Number(r.sort_order) || 0,
    enabled: !!r.enabled, visibleScope: r.visible_scope || 'owner', targetIds,
  };
}

export function listQuickActionsForUser(userId: string): QuickActionRow[] {
  db.exec(`SELECT 1 FROM quick_action LIMIT 1`); // 触发建表（schema 已幂等）
  const rows = db.prepare(
    `SELECT * FROM quick_action
      WHERE enabled = 1 AND (
        owner_user_id = ?
        OR visible_scope = 'all'
        OR (visible_scope IN ('org','role') AND ? = 1)
      )
      ORDER BY sort_order ASC, created_at ASC`,
  ).all(userId, userId);
  return (rows as any[]).map(rowToAction);
}

export function createQuickAction(userId: string, input: QuickActionInput): QuickActionRow {
  if (!String(input.label || '').trim()) throw new Error('卡片名称必填');
  if (!String(input.prompt || '').trim()) throw new Error('提示内容必填');
  const id = randomUUID();
  const now = Date.now();
  const scope = ['all', 'org', 'role'].includes(input.visibleScope || '') ? input.visibleScope : 'owner';
  db.prepare(
    `INSERT INTO quick_action (id, owner_user_id, label, icon, prompt, mode, sort_order, enabled, visible_scope, target_ids, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id, userId, String(input.label).trim(), input.icon || null, String(input.prompt), input.mode || null,
    Number.isFinite(Number(input.sortOrder)) ? Number(input.sortOrder) : 0,
    input.enabled === false ? 0 : 1, scope,
    (scope === 'org' || scope === 'role') ? JSON.stringify((input.targetIds || []).map(String).filter(Boolean)) : null,
    now, now,
  );
  const row = db.prepare('SELECT * FROM quick_action WHERE id = ?').get(id) as any;
  return rowToAction(row);
}

export function updateQuickAction(userId: string, id: string, patch: Partial<QuickActionInput>): QuickActionRow {
  const row = db.prepare('SELECT * FROM quick_action WHERE id = ?').get(id) as any;
  if (!row) throw new Error('卡片不存在');
  if (row.owner_user_id && row.owner_user_id !== userId) throw new Error('无权修改');
  const sets: string[] = [];
  const vals: unknown[] = [];
  const put = (c: string, v: unknown) => { sets.push(`${c} = ?`); vals.push(v); };
  if (patch.label !== undefined) put('label', String(patch.label).trim());
  if (patch.icon !== undefined) put('icon', patch.icon || null);
  if (patch.prompt !== undefined) put('prompt', String(patch.prompt));
  if (patch.mode !== undefined) put('mode', patch.mode || null);
  if (patch.sortOrder !== undefined) put('sort_order', Number(patch.sortOrder) || 0);
  if (patch.enabled !== undefined) put('enabled', patch.enabled ? 1 : 0);
  if (patch.visibleScope !== undefined) put('visible_scope', patch.visibleScope);
  if (patch.targetIds !== undefined) put('target_ids', JSON.stringify((patch.targetIds || []).map(String)));
  if (sets.length) {
    put('updated_at', Date.now());
    vals.push(id);
    db.prepare(`UPDATE quick_action SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  }
  return rowToAction(db.prepare('SELECT * FROM quick_action WHERE id = ?').get(id) as any);
}

export function deleteQuickAction(userId: string, id: string): void {
  const row = db.prepare('SELECT owner_user_id FROM quick_action WHERE id = ?').get(id) as any;
  if (!row) throw new Error('卡片不存在');
  if (row.owner_user_id && row.owner_user_id !== userId) throw new Error('无权删除');
  db.prepare('DELETE FROM quick_action WHERE id = ?').run(id);
}

// ── B2：斜杠资源引用统一目录 ──

export interface SlashCatalog {
  models: Array<{ id: string; name: string; source: string }>;
  skills: Array<{ id: string; name: string; source: string }>;
  knowledgeBases: Array<{ id: string; name: string }>;
}

export function buildSlashCatalog(userId: string): SlashCatalog {
  const catalog = listTeamResourceCatalog(userId);
  const knowledgeBases = (() => {
    try {
      return (db.prepare(
        `SELECT id, name FROM knowledge_base
          WHERE (user_id = ? OR visibility = 'public')
          ORDER BY name`,
      ).all(userId) as any[]).map((r) => ({ id: r.id, name: r.name }));
    } catch { return []; }
  })();
  return {
    models: (catalog.models || []).map((m: any) => ({ id: m.id, name: m.name, source: m.source || '' })),
    skills: (catalog.skills || []).map((s: any) => ({ id: s.id, name: s.name, source: s.source || '' })),
    knowledgeBases,
  };
}
