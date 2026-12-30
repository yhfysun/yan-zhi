/**
 * 智能体工具分类授权的运行时加载（单一口径，供工具面装配与 tool_catalog 共用）。
 *
 * 授权来源优先级（合并取并集）：
 *   1. agent.config_json.toolAccess（启动时从旧挂载迁移 + 手工覆盖）
 *   2. agent.system_prompt 中的 `【可用工具分类】` / `tool_categories:` 声明
 *   3. agent.skill_ids + 会话级 skill_ids 对应 skill.body 中的同样声明
 * 无 agentId 时返回空授权，走原有全量兜底语义。
 */

import { db } from '../db.js';
import {
  TOOL_ACCESS_CONFIG_KEY,
  isEmptyToolAccess,
  mergeToolAccess,
  normalizeToolAccess,
  parseDeclaredToolCategories,
  type ToolAccessGrant,
} from './agent-tool-access.js';

function parseJsonArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String);
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch { return []; }
}

export function loadAgentToolAccess(
  userId: string,
  agentId?: string | null,
  conversationId?: string | null,
): ToolAccessGrant {
  if (!agentId) return { categories: [], namespaces: [] };
  let row: any;
  try {
    row = db.prepare('SELECT config_json, system_prompt, skill_ids FROM agent WHERE id = ? AND (user_id = ? OR is_public = 1)')
      .get(agentId, userId || '');
  } catch { return { categories: [], namespaces: [] }; }
  if (!row) return { categories: [], namespaces: [] };

  let config: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(String(row.config_json || '{}'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) config = parsed as Record<string, unknown>;
  } catch { /* 坏配置按空对象 */ }

  const skillIds = new Set(parseJsonArray(row.skill_ids));
  if (conversationId) {
    try {
      const conv = db.prepare('SELECT skill_ids_json FROM conversation WHERE id = ?').get(conversationId) as any;
      for (const id of parseJsonArray(conv?.skill_ids_json)) skillIds.add(id);
    } catch { /* 忽略会话读取失败 */ }
  }
  const declared: ToolAccessGrant[] = [parseDeclaredToolCategories(String(row.system_prompt || ''))];
  if (skillIds.size > 0) {
    try {
      const placeholders = [...skillIds].map(() => '?').join(',');
      const rows = db.prepare(`SELECT body FROM skill WHERE id IN (${placeholders})`).all(...skillIds) as Array<{ body?: string | null }>;
      for (const sk of rows) declared.push(parseDeclaredToolCategories(String(sk.body || '')));
    } catch { /* 忽略技能读取失败 */ }
  }
  return mergeToolAccess(normalizeToolAccess(config[TOOL_ACCESS_CONFIG_KEY]), ...declared);
}

export function hasAgentToolAccess(grant: ToolAccessGrant): boolean {
  return !isEmptyToolAccess(grant);
}
