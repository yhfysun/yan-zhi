/**
 * 安全设置聚合（2026-12-19，融入百智办公 B5）。
 *
 * 管理员用一组开关收敛普通成员的能力：能否添加模型/创建技能/创建规则/分享资源/
 * 连接外部 MCP。底层 RBAC 已有细粒度权限树，本页是「面向管理员心智」的聚合面，
 * 落到 app_config 的 org_security 键，并在各 create/connect 入口前置校验。
 *
 * ★ 设计：纯函数 + KV 存储，guest 单用户模式下不拦截（个人版无成员概念）。
 */
import { db } from '../db.js';
import { getAuthMode, userHasPermission } from '../rbac.js';

export type MemberCapability = 'add_model' | 'create_skill' | 'create_rule' | 'share_resource' | 'connect_mcp';

export interface SecuritySettings {
  /** 未显式设置时：默认放行（向后兼容，不破坏既有行为） */
  member_add_model: boolean;
  member_create_skill: boolean;
  member_create_rule: boolean;
  member_share: boolean;
  allow_mcp_external: boolean;
}

const DEFAULT_SETTINGS: SecuritySettings = {
  member_add_model: true,
  member_create_skill: true,
  member_create_rule: true,
  member_share: true,
  allow_mcp_external: true,
};

const KEY = 'org_security_settings';
const CAP_TO_FIELD: Record<MemberCapability, keyof SecuritySettings> = {
  add_model: 'member_add_model',
  create_skill: 'member_create_skill',
  create_rule: 'member_create_rule',
  share_resource: 'member_share',
  connect_mcp: 'allow_mcp_external',
};

export function getSecuritySettings(): SecuritySettings {
  try {
    const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(KEY) as any;
    if (!row?.value) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(row.value);
    return {
      member_add_model: parsed.member_add_model !== false,
      member_create_skill: parsed.member_create_skill !== false,
      member_create_rule: parsed.member_create_rule !== false,
      member_share: parsed.member_share !== false,
      allow_mcp_external: parsed.allow_mcp_external !== false,
    };
  } catch { return { ...DEFAULT_SETTINGS }; }
}

export function updateSecuritySettings(patch: Partial<SecuritySettings>): SecuritySettings {
  const cur = getSecuritySettings();
  const next: SecuritySettings = { ...cur };
  for (const k of Object.keys(DEFAULT_SETTINGS) as Array<keyof SecuritySettings>) {
    if (patch[k] !== undefined) next[k] = !!patch[k];
  }
  db.prepare('INSERT OR REPLACE INTO app_config (key, value, updated_at) VALUES (?, ?, ?)')
    .run(KEY, JSON.stringify(next), Date.now());
  return next;
}

/**
 * ★ 守卫：某用户能否做某类操作。
 * guest 模式一律放行（个人版）；拥有对应管理员权限者放行（可越过限制）；
 * 否则按聚合开关判定。返回 { allowed, reason }。
 */
export function canMemberDo(userId: string, cap: MemberCapability): { allowed: boolean; reason?: string } {
  if (getAuthMode() === 'guest') return { allowed: true };
  // 管理员（拥有企业管控权限）不受成员级限制约束
  if (userHasPermission(userId, 'admin.enterprise.manage')) return { allowed: true };
  const settings = getSecuritySettings();
  const field = CAP_TO_FIELD[cap];
  if (!settings[field]) {
    return { allowed: false, reason: '管理员已在「安全设置」中关闭该能力' };
  }
  return { allowed: true };
}
