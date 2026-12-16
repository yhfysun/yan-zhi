import { afterEach, describe, expect, it } from 'vitest';
import {
  addConversationTeamMember,
  addModeTeamMember,
  getModeTeamView,
  removeConversationTeamMember,
  removeModeTeamMember,
  searchModeAgents,
} from '../src/services/mode-team-service';
import { db } from '../src/db';

const USER_ID = 'mode-team-unit-test-user';
const OFFICE_AGENT = 'a_builtin_java_agent';
let testConversationId = '';

afterEach(() => {
  removeModeTeamMember(USER_ID, 'office', OFFICE_AGENT);
  if (testConversationId) {
    try {
      db.prepare('DELETE FROM conversation_team_member WHERE conversation_id = ?').run(testConversationId);
      db.prepare('DELETE FROM conversation WHERE id = ?').run(testConversationId);
    } catch { /* ignore */ }
    testConversationId = '';
  }
});

describe('模式团队服务', () => {
  it('办公模式自动挂载预装团队，主智能体不混入团队成员', () => {
    const team = getModeTeamView(USER_ID, 'office');
    expect(team.primaryAgentId).toBe('a_default_assistant');
    expect(team.members.map((item) => item.agentId)).toContain('a_builtin_data_agent');
    expect(team.members.map((item) => item.agentId)).toContain('a_builtin_page_agent');
    expect(team.members.map((item) => item.agentId)).not.toContain('a_default_assistant');
    expect(team.count).toBe(team.members.length);
  });

  it('系统搜索可以跨出默认团队找到智能体，并标明来源与原因', () => {
    const results = searchModeAgents({
      userId: USER_ID,
      query: 'Java 工程 Maven Gradle 调试',
      mode: 'office',
      limit: 8,
    });
    expect(results[0]?.id).toBe(OFFICE_AGENT);
    expect(results[0]?.reason).toBeTruthy();
    expect(results[0]?.inTeam).toBe(false);
    expect(results[0]?.bestFor.length).toBeGreaterThan(0);
    expect(results[0]?.permissionNote).toBeTruthy();
  });

  it('用户可把系统专家设为模式默认，并可移除', () => {
    const added = addModeTeamMember(USER_ID, 'office', OFFICE_AGENT);
    const hit = added.members.find((member) => member.agentId === OFFICE_AGENT);
    expect(hit?.source).toBe('user-default');
    expect(removeModeTeamMember(USER_ID, 'office', OFFICE_AGENT)).toBe(true);
    const after = getModeTeamView(USER_ID, 'office');
    expect(after.members.map((member) => member.agentId)).not.toContain(OFFICE_AGENT);
  });

  it('会话临时成员只在当前会话生效，并可移出', () => {
    testConversationId = `conv_mode_team_${Date.now().toString(36)}`;
    const now = Date.now();
    db.prepare(
      `INSERT INTO conversation (id, user_id, title, agent_id, mode, created_at, updated_at)
       VALUES (?, 'guest', '模式团队测试', 'a_default_assistant', 'office', ?, ?)`,
    ).run(testConversationId, now, now);
    const added = addConversationTeamMember('guest', testConversationId, OFFICE_AGENT);
    const hit = added.members.find((member) => member.agentId === OFFICE_AGENT);
    expect(hit?.source).toBe('conversation');
    expect(hit?.inConversationTeam).toBe(true);
    expect(removeConversationTeamMember('guest', testConversationId, OFFICE_AGENT)).toBe(true);
    const after = getModeTeamView('guest', 'office', testConversationId);
    expect(after.members.map((member) => member.agentId)).not.toContain(OFFICE_AGENT);
  });
});
