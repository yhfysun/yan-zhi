/**
 * 安全设置聚合 + 快捷入口 + 强制规则范围命中（2026-12-19，真 test 库）。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../src/db.js';
import { ensureEnterpriseSchema } from '../src/enterprise/schema.js';
ensureEnterpriseSchema();
import {
  getSecuritySettings, updateSecuritySettings, canMemberDo,
} from '../src/enterprise/security-settings.js';
import {
  createQuickAction, listQuickActionsForUser, deleteQuickAction, buildSlashCatalog,
} from '../src/enterprise/quick-actions.js';
import {
  createTeamRule, listRulePromptForAgent, updateTeamRule,
} from '../src/enterprise/resources.js';

describe('安全设置聚合（B5）', () => {
  it('默认全放行（向后兼容）', () => {
    updateSecuritySettings({ member_add_model: true, create_rule_none: undefined } as any);
    const s = getSecuritySettings();
    // guest 模式（test 库默认）→ canMemberDo 一律放行
    expect(canMemberDo('guest', 'add_model').allowed).toBe(true);
    expect(typeof s.member_share).toBe('boolean');
  });

  it('读取返回所有开关字段', () => {
    const s = getSecuritySettings();
    expect(s).toHaveProperty('member_create_skill');
    expect(s).toHaveProperty('allow_mcp_external');
  });
});

describe('快捷入口卡片（B3）', () => {
  const uid = 'test-qa-' + Date.now();
  beforeEach(() => {
    // 清理该测试用户的卡片，避免重复
    for (const c of listQuickActionsForUser(uid)) deleteQuickAction(uid, c.id);
  });

  it('创建 → 用户可见', () => {
    const a = createQuickAction(uid, { label: '做海报', prompt: '帮我做一张元旦海报', icon: '🖼️', visibleScope: 'owner' });
    expect(a.label).toBe('做海报');
    const list = listQuickActionsForUser(uid);
    expect(list.some((x) => x.id === a.id)).toBe(true);
  });

  it('缺 label/prompt 抛错', () => {
    expect(() => createQuickAction(uid, { label: '', prompt: 'x' })).toThrow();
    expect(() => createQuickAction(uid, { label: 'x', prompt: '' })).toThrow();
  });
});

describe('斜杠资源目录（B2）', () => {
  it('返回 models/skills/knowledgeBases 三个分组', () => {
    const cat = buildSlashCatalog('guest');
    expect(cat).toHaveProperty('models');
    expect(cat).toHaveProperty('skills');
    expect(cat).toHaveProperty('knowledgeBases');
    expect(Array.isArray(cat.models)).toBe(true);
  });
});

describe('强制规则生效范围（B1）', () => {
  it('enforce_scope=all 的强制规则注入到无 agent 绑定的会话', () => {
    const uid = 'test-rule-' + Date.now();
    const rule = createTeamRule(uid, {
      name: '合规红线',
      content: '对外文案不得出现敏感词',
      required: true,
      enabled: true,
      scope: 'user',
      enforceScope: 'all',
    });
    expect(rule.enforce_scope).toBe('all');

    // 建一个 agent 并绑定 owner，让注入函数能跑（agentId 非空）
    const agentId = 'test-rule-agent-' + Date.now();
    db.prepare(
      `INSERT INTO agent (id, user_id, name, rule_ids_json, is_public, created_at, updated_at)
       VALUES (?, ?, 't', '[]', 1, ?, ?)`,
    ).run(agentId, uid, Date.now(), Date.now());

    // 任意用户调用注入：scope=all 的系统强制规则应出现
    const injected = listRulePromptForAgent(agentId, 'some-other-user');
    expect(injected.some((r) => r.content.includes('敏感词'))).toBe(true);

    // 关闭强制后不再注入
    updateTeamRule(uid, rule.id, { enforceScope: 'owner' } as any);
    const after = listRulePromptForAgent(agentId, 'some-other-user');
    expect(after.some((r) => r.id === rule.id)).toBe(false);

    db.prepare('DELETE FROM agent WHERE id = ?').run(agentId);
  });
});
