import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { db } from '../src/db.js';
import {
  connectConversationAgents,
  disconnectConversationAgents,
  formatBlackboardContext,
  listBlackboardEntries,
  listConversationAgentLinks,
  writeBlackboardEntry,
} from '../src/services/team-collaboration.js';
import { searchConversationMessages } from '../src/services/cross-session-search.js';
import { buildExecutionGraph } from '../src/services/execution-graph.js';
import { buildProjectContextPreview } from '../src/services/project-context-preview.js';
import { addSpaceTeamMember, getModeTeamView, removeSpaceTeamMember } from '../src/services/mode-team-service.js';

const USER_ID = 'u_mobius_mechanisms';
const SPACE_ID = 'sp_mobius_mechanisms';
const CONV_ID = 'conv_mobius_mechanisms';
const AGENT_TARGET = 'a_mobius_target';
let tempProject = '';

beforeAll(() => {
  tempProject = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-mobius-project-'));
  fs.mkdirSync(path.join(tempProject, '.yan-zhi', 'skills'), { recursive: true });
  fs.writeFileSync(path.join(tempProject, 'AGENTS.md'), '# Test rules\n保持最小改动。');
  fs.writeFileSync(path.join(tempProject, '.yan-zhi', 'skills', 'review.md'), [
    '---',
    'name: 项目评审',
    'description: 检查接口边界',
    'triggers: [评审, 接口]',
    '---',
    '先核对输入输出契约，再检查错误路径。',
  ].join('\n'));

  const now = Date.now();
  db.prepare(
    'INSERT OR REPLACE INTO user (id, username, email, password_hash, created_at) VALUES (?, ?, NULL, ?, ?)',
  ).run(USER_ID, 'mobius_mechanisms_test', 'x', now);
  db.prepare(
    'INSERT OR REPLACE INTO space (id, user_id, name, dir_path, description, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
  ).run(SPACE_ID, USER_ID, '机制测试项目', tempProject, 'test project', now, now);
  try { db.prepare('UPDATE space SET modes_json = ? WHERE id = ?').run(JSON.stringify(['office']), SPACE_ID); } catch { /* ignore */ }
  db.prepare(
    `INSERT OR REPLACE INTO conversation
      (id, user_id, title, agent_id, platform_id, model_id, space_id, mcp_servers_json, skill_ids_json,
       pinned, permission_mode, mode, modes_json, title_source, created_at, updated_at)
     VALUES (?, ?, ?, 'a_default_assistant', NULL, NULL, ?, '[]', '[]', 0, 'default', 'office', '["office"]', 'auto', ?, ?)`,
  ).run(CONV_ID, USER_ID, '机制验证任务', SPACE_ID, now, now);
  db.prepare(
    `INSERT OR REPLACE INTO agent
      (id, user_id, name, description, system_prompt, type, builtin_tool_ids, skill_ids, is_public, is_builtin, agent_kind, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'harness', '[]', '[]', 1, 1, 'sub', ?, ?)`,
  ).run(AGENT_TARGET, USER_ID, '协作测试专家', '验证共享黑板与临时连线', '你负责协作测试。', now, now);
});

afterAll(() => {
  for (const [sql, params] of [
    ['DELETE FROM team_blackboard_entry WHERE user_id = ?', [USER_ID]],
    ['DELETE FROM conversation_agent_link WHERE user_id = ?', [USER_ID]],
    ['DELETE FROM conversation_team_member WHERE user_id = ?', [USER_ID]],
    ['DELETE FROM task_plan_item WHERE conversation_id = ?', [CONV_ID]],
    ['DELETE FROM message WHERE conversation_id = ?', [CONV_ID]],
    ['DELETE FROM space_team_member WHERE user_id = ?', [USER_ID]],
    ['DELETE FROM conversation WHERE id = ?', [CONV_ID]],
    ['DELETE FROM space WHERE id = ?', [SPACE_ID]],
    ['DELETE FROM agent WHERE id = ?', [AGENT_TARGET]],
    ['DELETE FROM user WHERE id = ?', [USER_ID]],
  ] as Array<[string, unknown[]]>) {
    try { db.prepare(sql).run(...params); } catch { /* ignore cleanup errors */ }
  }
  try { fs.rmSync(tempProject, { recursive: true, force: true }); } catch { /* ignore */ }
});

describe('Mobius 机制接入', () => {
  it('团队共享黑板可写、可读、进入子智能体上下文并可清理', () => {
    const entry = writeBlackboardEntry({
      userId: USER_ID,
      conversationId: CONV_ID,
      authorAgentId: AGENT_TARGET,
      kind: 'decision',
      content: '统一走现有任务队列，不新建独立浏览器',
    });
    expect(entry.authorName).toBe('协作测试专家');
    expect(listBlackboardEntries(USER_ID, CONV_ID)).toHaveLength(1);
    expect(formatBlackboardContext(CONV_ID)).toContain('统一走现有任务队列');
    expect(db.prepare('DELETE FROM team_blackboard_entry WHERE id = ?').run(entry.id).changes).toBe(1);
  });

  it('临时连线支持只读参考与双向协作，并同步会话团队', () => {
    const readOnly = connectConversationAgents({
      userId: USER_ID,
      conversationId: CONV_ID,
      sourceAgentId: 'main',
      targetAgentId: AGENT_TARGET,
      accessMode: 'read_only',
    });
    expect(readOnly.accessMode).toBe('read_only');
    expect(listConversationAgentLinks(USER_ID, CONV_ID)).toHaveLength(1);

    const interactive = connectConversationAgents({
      userId: USER_ID,
      conversationId: CONV_ID,
      sourceAgentId: 'main',
      targetAgentId: AGENT_TARGET,
      accessMode: 'interactive',
    });
    expect(interactive.accessMode).toBe('interactive');
    expect(getModeTeamView(USER_ID, 'office', CONV_ID).members.some((m) => m.agentId === AGENT_TARGET)).toBe(true);
    expect(disconnectConversationAgents(USER_ID, CONV_ID, interactive.id)).toBe(true);
  });

  it('项目固定团队进入有效团队；上下文检查器透出规则、Skill 与团队来源', () => {
    expect(addSpaceTeamMember(USER_ID, SPACE_ID, AGENT_TARGET, '协作测试')).toBe(true);
    const team = getModeTeamView(USER_ID, 'office', CONV_ID);
    expect(team.members.find((m) => m.agentId === AGENT_TARGET)?.source).toBe('project');

    const preview = buildProjectContextPreview(USER_ID, CONV_ID);
    expect(preview.space?.name).toBe('机制测试项目');
    expect(preview.counts.rule).toBeGreaterThanOrEqual(1);
    expect(preview.counts.skill).toBeGreaterThanOrEqual(1);
    expect(preview.items.some((item) => item.type === 'skill' && item.title === '项目评审')).toBe(true);
    expect(preview.items.some((item) => item.type === 'team' && item.title === '协作测试专家')).toBe(true);
    removeSpaceTeamMember(USER_ID, SPACE_ID, AGENT_TARGET);
  });

  it('跨会话搜索命中消息内容并返回会话定位信息', () => {
    const now = Date.now();
    db.prepare(
      'INSERT OR REPLACE INTO message (id, conversation_id, user_id, role, content, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run('msg_mobius_1', CONV_ID, USER_ID, 'assistant', '建议把运行中追加 Skill 放到下一模型步，不要重启任务。', now);
    const hits = searchConversationMessages({ userId: USER_ID, query: '下一模型步' });
    expect(hits.some((hit) => hit.conversationId === CONV_ID && hit.snippet.includes('下一模型步'))).toBe(true);
  });

  it('执行图谱从计划、工具调用与文件变更投影出节点和边', () => {
    const now = Date.now();
    db.prepare(
      `INSERT OR REPLACE INTO task_plan_item
        (id, plan_id, conversation_id, item_key, seq, title, agent_id, instruction, depends_on_json, status, created_at, updated_at)
       VALUES ('tpi_mobius_1', 'plan_mobius', ?, 'step-1', 1, '验证机制', ?, '执行验证', '[]', 'done', ?, ?)`,
    ).run(CONV_ID, AGENT_TARGET, now, now);
    db.prepare(
      'INSERT OR REPLACE INTO message (id, conversation_id, user_id, role, content, tool_calls_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(
      'msg_mobius_tool',
      CONV_ID,
      USER_ID,
      'assistant',
      '',
      JSON.stringify([{ id: 'call_1', function: { name: 'file_edit', arguments: '{"path":"a.ts"}' } }]),
      now + 1,
    );
    const graph = buildExecutionGraph(USER_ID, CONV_ID);
    expect(graph.nodes.some((node) => node.type === 'plan' && node.label.includes('验证机制'))).toBe(true);
    expect(graph.nodes.some((node) => node.type === 'tool' && node.label === 'file_edit')).toBe(true);
    expect(graph.edges.some((edge) => edge.source === 'goal' && edge.target.startsWith('plan:'))).toBe(true);
  });
});
