import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const reviewMock = vi.hoisted(() => ({
  responses: [] as string[],
  insertMessage: null as ((conversationId: string, content: string) => void) | null,
  conversationId: '',
  calls: 0,
  onMainTaskStart: null as (() => void) | null,
}));

vi.mock('../src/llm-task-manager.js', () => ({
  buildSystemPromptForBackend: () => '独立审查提示词',
  buildToolsForBackend: () => [],
  loadAgentModelParams: () => ({
    temperature: 0.2,
    maxTokens: 2048,
    topP: 1,
    reasoningEffort: null,
  }),
  createTask: (params: { conversationId: string }) => {
    reviewMock.conversationId = params.conversationId;
    reviewMock.calls += 1;
    return `review_task_${reviewMock.calls}`;
  },
  subscribe: (
    _taskId: string,
    _since: number,
    onEvent: (event: Record<string, unknown>) => void,
  ) => {
    const onMainTaskStart = reviewMock.onMainTaskStart;
    reviewMock.onMainTaskStart = null;
    onMainTaskStart?.();
    const content = reviewMock.responses.shift() || '{}';
    reviewMock.insertMessage?.(reviewMock.conversationId, content);
    queueMicrotask(() => onEvent({ type: 'task:completed' }));
    return () => {};
  },
  abortTask: () => {},
}));

import { db } from '../src/db.js';
import {
  claimRuntimeTask,
  completeRuntimeTask,
  createRuntimeNode,
} from '../src/enterprise/runtime.js';
import {
  createAgentJob,
  getAgentJobDetail,
  setAgentRuntimeBinding,
} from '../src/services/agent-jobs.js';

const USER = 'u_agent_job_review';
const AGENT = 'a_agent_job_review';

const PASSED = JSON.stringify({
  status: 'passed',
  blockingFindings: [],
  nonBlockingFindings: [],
  missingTests: [],
  evidenceGaps: [],
});

const BLOCKED = JSON.stringify({
  status: 'changes_requested',
  blockingFindings: [{
    title: '回归风险',
    file: 'src/a.ts',
    line: 12,
    reason: '缺少空值保护',
  }],
  nonBlockingFindings: [],
  missingTests: ['补齐空值用例'],
  evidenceGaps: [],
});

function setReviewerGate(enabled: boolean): void {
  db.prepare(
    `INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(
    'reviewer_settings',
    JSON.stringify({
      enabled,
      platformId: enabled ? 'platform_review' : '',
      modelId: enabled ? 'model_review' : '',
    }),
    Date.now(),
  );
}

async function waitFor(
  check: () => boolean,
  timeoutMs = 5_000,
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('等待 AI 审查结果超时');
}

function completeRun(nodeToken: string, runtimeTaskId: string, summary: string): void {
  completeRuntimeTask(nodeToken, runtimeTaskId, {
    state: 'completed',
    exitCode: 0,
    result: {
      summary,
      worktree: {
        repoRoot: 'C:/fake/repo',
        workdir: 'C:/fake/repo/.yz/workcell',
        branch: 'yz/agent-review',
        baseRevision: 'base123',
        headRevision: 'head456',
        changedFiles: ['src/a.ts'],
        diff: '+const guarded = value ?? null',
        diffTruncated: false,
      },
    },
  });
}

beforeAll(() => {
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run(USER, 'agent_job_review_user', '!test-no-login', Date.now());
  db.prepare(
    `INSERT OR IGNORE INTO agent
      (id, user_id, name, description, system_prompt, type, builtin_tool_ids, sub_agent_ids,
       skill_ids, is_default, is_public, is_builtin, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'harness', '[]', '[]', '[]', 0, 1, 0, ?, ?)`,
  ).run(AGENT, USER, '审查门禁执行器', '测试 AI 工作单审查', '你是执行器', Date.now(), Date.now());
  reviewMock.insertMessage = (conversationId, content) => {
    db.prepare(
      `INSERT INTO message (id, conversation_id, user_id, role, content, created_at)
       VALUES (?, ?, ?, 'assistant', ?, ?)`,
    ).run(randomUUID(), conversationId, USER, content, Date.now());
  };
});

afterEach(() => {
  reviewMock.responses = [];
  reviewMock.conversationId = '';
  reviewMock.calls = 0;
  reviewMock.onMainTaskStart = null;
  db.prepare('DELETE FROM app_config WHERE key = ?').run('reviewer_settings');
});

function startCliJob(name: string) {
  const node = createRuntimeNode(USER, { name: `${name}-节点` });
  setAgentRuntimeBinding(USER, AGENT, {
    executorKind: 'cli',
    runtimeNodeId: node.node.id,
    provider: 'codex',
    concurrencyLimit: 1,
  });
  const created = createAgentJob(USER, {
    title: name,
    instruction: '修改代码并补齐验证',
    agentId: AGENT,
  });
  return { node, job: created.job };
}

describe('AI 执行台 · 可选独立审查门禁', () => {
  it('开启门禁后审查通过，结果进入待验收并记录 code_review', async () => {
    setReviewerGate(true);
    reviewMock.responses.push(PASSED);
    const { node, job } = startCliJob('审查通过');
    const runtimeTask = claimRuntimeTask(node.token)!;
    completeRun(node.token, runtimeTask.id, '完成修改');

    await waitFor(() => getAgentJobDetail(USER, job.id).job.status === 'awaiting_review');
    const detail = getAgentJobDetail(USER, job.id);
    expect(detail.job.review_reject_count).toBe(0);
    expect((detail.runs[0].result as any).review.status).toBe('passed');
    const recorded = db.prepare(
      'SELECT status FROM code_review WHERE workcell_id = ?',
    ).get(detail.runs[0].workcell_id) as any;
    expect(recorded?.status).toBe('passed');
    expect(reviewMock.calls).toBe(1);
  });

  it('审查阻断自动打回最多两轮，第三轮转人工且不静默放行', async () => {
    setReviewerGate(true);
    reviewMock.responses.push(BLOCKED, BLOCKED, BLOCKED);
    const { node, job } = startCliJob('审查打回转人工');

    const firstTask = claimRuntimeTask(node.token)!;
    completeRun(node.token, firstTask.id, '第一版');
    await waitFor(() => getAgentJobDetail(USER, job.id).runs.length === 2);
    let detail = getAgentJobDetail(USER, job.id);
    expect(detail.job.status).toBe('queued');
    expect(detail.job.review_reject_count).toBe(1);
    expect(detail.runs[1].status).toBe('queued');

    const secondTask = claimRuntimeTask(node.token)!;
    completeRun(node.token, secondTask.id, '第二版');
    await waitFor(() => getAgentJobDetail(USER, job.id).runs.length === 3);
    detail = getAgentJobDetail(USER, job.id);
    expect(detail.job.status).toBe('queued');
    expect(detail.job.review_reject_count).toBe(2);

    const thirdTask = claimRuntimeTask(node.token)!;
    completeRun(node.token, thirdTask.id, '第三版');
    await waitFor(() => getAgentJobDetail(USER, job.id).job.status === 'awaiting_review');
    detail = getAgentJobDetail(USER, job.id);
    expect(detail.job.review_reject_count).toBe(2);
    expect(detail.job.error_summary).toContain('转人工');
    expect((detail.runs[2].result as any).review.needsHuman).toBe(true);
    expect(reviewMock.calls).toBe(3);
  });

  it('原生 Agent 在 Git 工作目录产生改动时同样进入独立审查', async () => {
    setReviewerGate(true);
    const repo = mkdtempSync(join(tmpdir(), 'yz-native-review-'));
    try {
      execFileSync('git', ['init', '-b', 'main'], { cwd: repo });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
      execFileSync('git', ['config', 'user.name', 'test'], { cwd: repo });
      writeFileSync(join(repo, 'a.ts'), 'export const a = 1;\n');
      execFileSync('git', ['add', '.'], { cwd: repo });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: repo });

      setAgentRuntimeBinding(USER, AGENT, { executorKind: 'native' });
      reviewMock.responses.push('原生任务完成', PASSED);
      reviewMock.onMainTaskStart = () => {
        writeFileSync(join(repo, 'a.ts'), 'export const a = 2;\n');
      };
      const created = createAgentJob(USER, {
        title: '原生改动审查',
        instruction: '修改 a.ts 并完成验证',
        agentId: AGENT,
        workspaceDir: repo,
        platformId: 'platform_native',
        modelId: 'model_native',
      });

      await waitFor(() => getAgentJobDetail(USER, created.job.id).job.status === 'awaiting_review');
      const detail = getAgentJobDetail(USER, created.job.id);
      const result = detail.runs[0].result as any;
      expect(detail.runs[0].workcell_id).toBeTruthy();
      expect(result.worktree.changedFiles).toContain('a.ts');
      expect(result.worktree.diff).toContain('export const a = 2');
      expect(result.review.status).toBe('passed');
      const recorded = db.prepare(
        'SELECT status FROM code_review WHERE workcell_id = ?',
      ).get(detail.runs[0].workcell_id) as any;
      expect(recorded?.status).toBe('passed');
      expect(reviewMock.calls).toBe(2);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
