/**
 * 消息头智能体身份解析 —— 守门测试（2026-12-26，用户实报）。
 *
 * 现场：「下面一改智能体，历史所有回答头的名字全跟着变」，而旁边的模型名不变。
 * 根因：ChatMessageList.vue 卡片头与「任务结果」标签直接读 `agentStore.selectedAgent`
 *   （全局当前选中），而非消息当时落库的 agent_id。
 * 本测试钉住优先级「消息 agent_id ＞ 会话 agent_id ＞ 全局选中」，
 *   以及「消息 agentId 找不到对应智能体时绝不回退到别的名字」。
 */
import { describe, expect, it } from 'vitest';
import { resolveMessageAgent } from './message-agent';

const AGENTS = [
  { id: 'a_default_assistant', name: '日常办公助手', avatar: 'office' },
  { id: 'a_builtin_code_agent', name: '编程助手', avatar: 'code' },
  { id: 'a_builtin_sec_agent', name: '安全助手', avatar: 'sec' },
];

describe('resolveMessageAgent：按消息当时智能体解析，不随全局切换漂移', () => {
  it('★★★ 消息 agent_id 优先：全局换成别的智能体，历史回答仍显示当时那个', () => {
    const got = resolveMessageAgent(
      { agentId: 'a_default_assistant' },
      { agentId: 'a_builtin_code_agent' },
      AGENTS,
      AGENTS[2],
    );
    expect(got).toEqual({ id: 'a_default_assistant', name: '日常办公助手', avatar: 'office' });
  });

  it('★ 历史旧消息无 agent_id → 回退会话 agent_id，而不是全局选中', () => {
    const got = resolveMessageAgent(
      {},
      { agentId: 'a_builtin_code_agent' },
      AGENTS,
      AGENTS[0],
    );
    expect(got.name).toBe('编程助手');
  });

  it('★★ 消息 agent_id 对应的智能体已删除：保留 id 并降级为「智能体」，绝不冒充成别的名字', () => {
    const got = resolveMessageAgent(
      { agentId: 'a_deleted_custom' },
      { agentId: 'a_builtin_code_agent' },
      AGENTS,
      AGENTS[0],
    );
    expect(got.id).toBe('a_deleted_custom');
    expect(got.name).toBe('智能体');
  });

  it('再兜底全局选中（无任何落库 agent_id 的老数据）', () => {
    const got = resolveMessageAgent({}, {}, AGENTS, AGENTS[2]);
    expect(got.name).toBe('安全助手');
  });

  it('全都缺失时给稳定兜底，不返回 undefined', () => {
    expect(resolveMessageAgent(null, null, [], null).name).toBe('智能体');
  });
});
