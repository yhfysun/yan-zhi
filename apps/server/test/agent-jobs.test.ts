import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import '../src/rbac.js';
import {
  acceptAgentJob,
  cancelAgentJob,
  createAgentJob,
  createHumanTaskFromAgentJob,
  createSkillDraftFromAgentJob,
  delegateIssueToAi,
  getAgentJobDetail,
  getIssueAiLinks,
  getIssueAiMarkers,
  requestAgentJobChanges,
  sendAgentJobMessage,
  setAgentRuntimeBinding,
} from '../src/services/agent-jobs.js';
import {
  claimIssue,
  createIssue,
  createProject,
  getIssueDetail,
} from '../src/services/task-board.js';
import {
  claimRuntimeTask,
  completeRuntimeTask,
  createRuntimeNode,
  createRuntimeTask,
  listRuntimeNodes,
  updateRuntimeNode,
} from '../src/enterprise/runtime.js';

const USER = 'u_agent_jobs';
const AGENT = 'a_agent_jobs';
const OTHER = 'u_agent_jobs_other';
const OTHER_AGENT = 'a_agent_jobs_other';
const PUBLIC_AGENT = 'a_agent_jobs_public';

let node: { node: any; token: string };

beforeAll(() => {
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run(USER, 'agent_jobs_user', '!test-no-login', Date.now());
  db.prepare(
    `INSERT OR IGNORE INTO agent
      (id, user_id, name, description, system_prompt, type, builtin_tool_ids, sub_agent_ids,
       skill_ids, is_default, is_public, is_builtin, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'harness', '[]', '[]', '[]', 0, 1, 0, ?, ?)`,
  ).run(AGENT, USER, '测试 AI 同事', '测试执行器', '你是测试执行器', Date.now(), Date.now());
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run(OTHER, 'agent_jobs_other_user', '!test-no-login', Date.now());
  db.prepare(
    `INSERT OR IGNORE INTO agent
      (id, user_id, name, description, system_prompt, type, builtin_tool_ids, sub_agent_ids,
       skill_ids, is_default, is_public, is_builtin, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'harness', '[]', '[]', '[]', 0, 1, 0, ?, ?)`,
  ).run(OTHER_AGENT, OTHER, '另一位成员 AI', '共享节点测试', '你是测试执行器', Date.now(), Date.now());
  db.prepare(
    `INSERT OR IGNORE INTO agent
      (id, user_id, name, description, system_prompt, type, builtin_tool_ids, sub_agent_ids,
       skill_ids, is_default, is_public, is_builtin, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'harness', '[]', '[]', '[]', 0, 1, 0, ?, ?)`,
  ).run(PUBLIC_AGENT, USER, '公开 AI 同事', '多人分别绑定', '你是测试执行器', Date.now(), Date.now());
  node = createRuntimeNode(USER, { name: '测试节点', capabilities: ['agent_cli:codex'] });
  setAgentRuntimeBinding(USER, AGENT, {
    executorKind: 'cli',
    runtimeNodeId: node.node.id,
    provider: 'codex',
    concurrencyLimit: 1,
  });
});

describe('AI 执行台 · 企业空间共享运行节点', () => {
  it('私有节点不向空间成员暴露，切换共享后仅同空间可见且可下发任务', () => {
    const shared = createRuntimeNode(USER, {
      name: '团队共享节点',
      workspaceId: 'ws_agent_jobs_team',
      visibility: 'private',
      capabilities: ['agent_cli:codex'],
    });
    expect(shared.node.visibility).toBe('private');
    expect(listRuntimeNodes(OTHER, { workspaceId: 'ws_agent_jobs_team' })).not.toContainEqual(
      expect.objectContaining({ id: shared.node.id }),
    );
    expect(() => createRuntimeTask(OTHER, {
      nodeId: shared.node.id,
      kind: 'command',
      authorizedWorkspaceId: 'ws_agent_jobs_team',
    })).toThrow(/无权使用/);

    const updated = updateRuntimeNode(shared.node.id, { visibility: 'workspace' });
    expect(updated.visibility).toBe('workspace');
    expect(listRuntimeNodes(OTHER, { workspaceId: 'ws_agent_jobs_team' })).toContainEqual(
      expect.objectContaining({ id: shared.node.id }),
    );
    expect(listRuntimeNodes(OTHER, { workspaceId: 'ws_agent_jobs_other' })).not.toContainEqual(
      expect.objectContaining({ id: shared.node.id }),
    );
    expect(() => createRuntimeTask(OTHER, {
      nodeId: shared.node.id,
      kind: 'command',
      authorizedWorkspaceId: 'ws_agent_jobs_other',
    })).toThrow(/无权使用/);

    const task = createRuntimeTask(OTHER, {
      nodeId: shared.node.id,
      kind: 'command',
      payload: { command: 'echo shared' },
      authorizedWorkspaceId: 'ws_agent_jobs_team',
    });
    const claimed = claimRuntimeTask(shared.token);
    expect(claimed?.id).toBe(task.id);
    expect(claimed?.owner_user_id).toBe(OTHER);
  });

  it('共享节点可绑定到成员 Agent，但不能借伪造空间绑定', () => {
    const shared = createRuntimeNode(USER, {
      name: '绑定用共享节点',
      workspaceId: 'ws_agent_jobs_binding',
      visibility: 'workspace',
    });
    const bound = setAgentRuntimeBinding(OTHER, OTHER_AGENT, {
      executorKind: 'cli',
      runtimeNodeId: shared.node.id,
      provider: 'codex',
    }, 'ws_agent_jobs_binding');
    expect(bound.runtime_node_id).toBe(shared.node.id);

    expect(() => setAgentRuntimeBinding(OTHER, OTHER_AGENT, {
      executorKind: 'cli',
      runtimeNodeId: shared.node.id,
      provider: 'codex',
      workspaceId: 'ws_agent_jobs_binding',
    }, 'ws_agent_jobs_spoofed')).toThrow(/无权使用/);
  });

  it('同一公开 Agent 的执行绑定按成员隔离，不互相覆盖', () => {
    const userNode = createRuntimeNode(USER, { name: '成员一节点' });
    const otherNode = createRuntimeNode(OTHER, { name: '成员二节点' });
    setAgentRuntimeBinding(USER, PUBLIC_AGENT, {
      executorKind: 'cli',
      runtimeNodeId: userNode.node.id,
      provider: 'codex',
    });
    setAgentRuntimeBinding(OTHER, PUBLIC_AGENT, {
      executorKind: 'cli',
      runtimeNodeId: otherNode.node.id,
      provider: 'claude',
    });

    const first = db.prepare(
      'SELECT runtime_node_id, provider FROM agent_runtime_binding WHERE agent_id = ? AND user_id = ?',
    ).get(PUBLIC_AGENT, USER) as any;
    const second = db.prepare(
      'SELECT runtime_node_id, provider FROM agent_runtime_binding WHERE agent_id = ? AND user_id = ?',
    ).get(PUBLIC_AGENT, OTHER) as any;
    expect(first).toEqual({ runtime_node_id: userNode.node.id, provider: 'codex' });
    expect(second).toEqual({ runtime_node_id: otherNode.node.id, provider: 'claude' });
  });

  it('同空间其他成员取消工作单时仍会向运行节点发送真正的取消', () => {
    const shared = createRuntimeNode(USER, {
      name: '取消测试共享节点',
      workspaceId: 'ws_agent_jobs_cancel',
      visibility: 'workspace',
    });
    setAgentRuntimeBinding(USER, AGENT, {
      executorKind: 'cli',
      runtimeNodeId: shared.node.id,
      provider: 'codex',
    });
    try {
      const created = createAgentJob(USER, {
        title: '共享工作单取消',
        instruction: '执行一个可取消的远端任务',
        agentId: AGENT,
        workspaceId: 'ws_agent_jobs_cancel',
      });
      const claimed = claimRuntimeTask(shared.token)!;
      expect(claimed.id).toBe(created.run.runtime_task_id);

      const canceled = cancelAgentJob(OTHER, created.job.id, 'ws_agent_jobs_cancel');
      expect(canceled.status).toBe('canceled');
      const runtimeTask = db.prepare(
        'SELECT state, failure_reason FROM runtime_task WHERE id = ?',
      ).get(claimed.id) as any;
      expect(runtimeTask.state).toBe('cancelled');
      expect(runtimeTask.failure_reason).toBe('manual_cancel');
    } finally {
      setAgentRuntimeBinding(USER, AGENT, {
        executorKind: 'cli',
        runtimeNodeId: node.node.id,
        provider: 'codex',
      });
    }
  });

  it('工作单可显式保存运行反馈环自动修复策略', () => {
    const created = createAgentJob(USER, {
      title: '自动验证修复策略',
      instruction: '实现后自动运行验证并修复',
      agentId: AGENT,
      feedbackLoop: { mode: 'auto_on_failure', maxRounds: 3 },
    });
    expect(created.job.input.feedbackLoopMode).toBe('auto_on_failure');
    expect(created.job.input.feedbackLoopMaxRounds).toBe(3);
    cancelAgentJob(USER, created.job.id);
  });
});

function claimedIssue(title: string) {
  const project = createProject(USER, { name: `${title}-项目` });
  const issue = createIssue(USER, { projectId: project.id, title, description: '完成可验证结果' });
  return claimIssue(USER, issue.id, {
    assignee: { id: USER, kind: 'user', name: '测试负责人' },
  });
}

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 10));
}

describe('AI 执行台 · 与人员任务板的分层交接', () => {
  it('已领取任务交给 AI：负责人和人员任务状态不变，重复点击幂等', () => {
    const issue = claimedIssue('领取后交给 AI');
    const first = delegateIssueToAi(USER, issue.id, { agentId: AGENT });
    const second = delegateIssueToAi(USER, issue.id, { agentId: AGENT });

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.job.id).toBe(first.job.id);
    expect(first.job.status).toBe('queued');
    expect(first.run.status).toBe('queued');
    expect(first.run.runtime_task_id).toBeTruthy();

    const after = getIssueDetail(USER, issue.id).issue;
    expect(after.status).toBe('in_progress');
    expect(after.assignees.some((item) => item.kind === 'user' && item.id === USER)).toBe(true);
    expect(getIssueAiLinks(USER, issue.id).marker).toBe('排队中');
    expect(getIssueAiMarkers(USER, [issue.id])[issue.id]).toBe('AI 排队中');
    cancelAgentJob(USER, first.job.id);
  });

  it('节点认领并完成：只回挂结果、进入待验收，不自动完成人员任务', async () => {
    const issue = claimedIssue('节点执行完整链');
    const delegated = delegateIssueToAi(USER, issue.id, { agentId: AGENT });
    const task = claimRuntimeTask(node.token);
    expect(task.id).toBe(delegated.run.runtime_task_id);
    expect(task.state).toBe('running');

    const sampled = getAgentJobDetail(USER, delegated.job.id);
    expect(sampled.job.status).toBe('running');
    expect(sampled.runs[0].status).toBe('running');

    completeRuntimeTask(node.token, task.id, {
      state: 'completed',
      exitCode: 0,
      result: {
        summary: '已完成并验证',
        usage: {
          inputTokens: 120,
          outputTokens: 45,
          cacheReadTokens: 10,
          cacheWriteTokens: 0,
          estimated: false,
        },
        worktree: {
          repoRoot: 'C:/fake/repo',
          workdir: 'C:/fake/repo/.yz/workcell',
          branch: 'yz/agent-test',
          baseRevision: 'abc123',
          headRevision: 'def456',
          changedFiles: ['README.md'],
          diff: '+hello',
          diffTruncated: false,
        },
      },
    });
    await flush();

    const detail = getAgentJobDetail(USER, delegated.job.id);
    expect(detail.job.status).toBe('awaiting_review');
    expect(detail.runs[0].status).toBe('succeeded');
    expect(detail.runs[0].summary).toBe('已完成并验证');
    expect(detail.runs[0].workcell_id).toBeTruthy();

    const issueAfter = getIssueDetail(USER, issue.id);
    expect(issueAfter.issue.status).toBe('in_progress');
    expect(issueAfter.comments.some((comment) => comment.kind === 'agent_result')).toBe(true);
    expect(getIssueAiLinks(USER, issue.id).marker).toBe('待你验收');

    const usage = db.prepare(
      'SELECT agent_job_id, agent_run_id FROM usage_event WHERE agent_job_id = ? ORDER BY created_at DESC LIMIT 1',
    ).get(delegated.job.id) as any;
    expect(usage.agent_run_id).toBe(detail.runs[0].id);

    const accepted = acceptAgentJob(USER, delegated.job.id);
    expect(accepted.status).toBe('completed');
    expect(accepted.accepted_by).toBe(USER);
    expect(getIssueDetail(USER, issue.id).issue.status).toBe('in_progress');
    expect(getIssueAiMarkers(USER, [issue.id])[issue.id]).toBe('AI 已采纳');
  });

  it('打回继续修改生成新 Run，取消保留历史并停止当前运行', async () => {
    const issue = claimedIssue('打回修改');
    const delegated = delegateIssueToAi(USER, issue.id, { agentId: AGENT });
    const task = claimRuntimeTask(node.token)!;
    completeRuntimeTask(node.token, task.id, {
      state: 'completed',
      exitCode: 0,
      result: { summary: '第一版完成' },
    });
    await flush();
    expect(getAgentJobDetail(USER, delegated.job.id).job.status).toBe('awaiting_review');

    const changed = requestAgentJobChanges(USER, delegated.job.id, '补齐边界用例');
    expect(changed.job.status).toBe('queued');
    expect(changed.run.attempt).toBe(2);
    expect(getAgentJobDetail(USER, delegated.job.id).runs).toHaveLength(2);

    const canceled = cancelAgentJob(USER, delegated.job.id);
    expect(canceled.status).toBe('canceled');
    const detail = getAgentJobDetail(USER, delegated.job.id);
    expect(detail.runs.map((run) => run.status)).toContain('canceled');
  });

  it('外部 CLI 的补充要求明确进入下一轮，不伪装成实时插话', async () => {
    const job = createAgentJob(USER, {
      title: '下一轮补充',
      instruction: '基本任务',
      agentId: AGENT,
    }).job;
    const result = await sendAgentJobMessage(USER, job.id, '请额外补充测试');
    expect(result.mode).toBe('queued_next_run');
    expect(getAgentJobDetail(USER, job.id).job.pending_inputs).toEqual(['请额外补充测试']);
    cancelAgentJob(USER, job.id);
  });

  it('成功后可沉淀为 Skill 草稿，也可生成人员待办', async () => {
    const issue = claimedIssue('沉淀与转人工');
    const delegated = delegateIssueToAi(USER, issue.id, { agentId: AGENT });
    const task = claimRuntimeTask(node.token)!;
    completeRuntimeTask(node.token, task.id, {
      state: 'completed',
      exitCode: 0,
      result: { summary: '沉淀步骤已经验证' },
    });
    await flush();

    const draft = createSkillDraftFromAgentJob(USER, delegated.job.id);
    expect(draft.draftId).toBeTruthy();
    expect(db.prepare('SELECT id FROM skill_draft WHERE id = ?').get(draft.draftId)).toBeTruthy();

    const project = createProject(USER, { name: 'AI 转人工项目' });
    const created = createHumanTaskFromAgentJob(USER, delegated.job.id, {
      projectId: project.id,
      title: '人工确认上线窗口',
    });
    expect(created.issue.status).toBe('todo');
    expect(created.issue.title).toBe('人工确认上线窗口');
  });
});
