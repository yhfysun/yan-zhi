import { beforeAll, describe, expect, it, vi } from 'vitest';

const llmMock = vi.hoisted(() => ({
  injectCalls: [] as Array<{ conversationId: string; content: string; userId: string }>,
}));

vi.mock('../src/llm-task-manager.js', () => ({
  injectUserMessage: (conversationId: string, content: string, userId: string) => {
    llmMock.injectCalls.push({ conversationId, content, userId });
    return { status: 'injected', msgId: 'msg_injected' };
  },
  buildSystemPromptForBackend: () => '',
  buildToolsForBackend: () => [],
  loadAgentModelParams: () => ({
    temperature: 0.2,
    maxTokens: 1024,
    topP: 1,
    reasoningEffort: null,
    maxReActSteps: 20,
  }),
  createTask: () => 'unexpected_task',
  subscribe: () => () => {},
  abortTask: () => {},
}));

import { db } from '../src/db.js';
import {
  cancelAgentJob,
  createAgentJob,
  sendAgentJobMessage,
} from '../src/services/agent-jobs.js';

const USER = 'u_agent_job_shared_msg_owner';
const OTHER = 'u_agent_job_shared_msg_member';
const AGENT = 'a_agent_job_shared_msg';
const WORKSPACE = 'ws_agent_job_shared_msg';

beforeAll(() => {
  for (const id of [USER, OTHER]) {
    db.prepare(
      'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
    ).run(id, id, '!test-no-login', Date.now());
  }
  db.prepare(
    `INSERT OR IGNORE INTO agent
      (id, user_id, name, description, system_prompt, type, builtin_tool_ids, sub_agent_ids,
       skill_ids, is_default, is_public, is_builtin, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'harness', '[]', '[]', '[]', 0, 1, 0, ?, ?)`,
  ).run(AGENT, USER, '共享补话执行器', '共享会话注入测试', '你是执行器', Date.now(), Date.now());
});

describe('AI 执行台 · 共享工作单运行中补话', () => {
  it('同空间其他成员补话时注入工作单所属用户的原生任务', async () => {
    llmMock.injectCalls = [];
    const created = createAgentJob(USER, {
      title: '共享原生工作单',
      instruction: '执行原生任务',
      agentId: AGENT,
      workspaceId: WORKSPACE,
    });
    cancelAgentJob(USER, created.job.id);
    await new Promise((resolve) => setTimeout(resolve, 10));

    db.prepare(
      "UPDATE agent_job SET status = 'running', updated_at = ? WHERE id = ?",
    ).run(Date.now(), created.job.id);
    db.prepare(
      "UPDATE agent_run SET status = 'running', executor_kind = 'native', conversation_id = ?, updated_at = ? WHERE id = ?",
    ).run('conv_shared_agent_job', Date.now(), created.run.id);

    const result = await sendAgentJobMessage(
      OTHER,
      created.job.id,
      '补充检查边界条件',
      WORKSPACE,
    );
    expect(result.mode).toBe('injected');
    expect(llmMock.injectCalls).toHaveLength(1);
    expect(llmMock.injectCalls[0]).toEqual({
      conversationId: 'conv_shared_agent_job',
      content: '补充检查边界条件',
      userId: USER,
    });
  });
});
