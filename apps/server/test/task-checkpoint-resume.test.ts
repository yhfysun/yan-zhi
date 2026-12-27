import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import { markOrphanTasksInterrupted, buildResumeCheckpointHint } from '../src/llm-task-manager.js';
import { buildTaskSnapshot } from '../src/services/task-snapshot.js';
import { claimTaskLease, getLeaseOwner } from '../src/services/task-lease-store.js';

const USER = 'u_ck_resume';
const CONV = 'conv_ck_resume';

let prevLease: string | undefined;

function seedRunningTask(id: string, leaseOwner: string | null, leaseUntil: number | null) {
  const now = Date.now();
  db.prepare(`
    INSERT OR REPLACE INTO llm_task
      (id, user_id, conversation_id, origin, status, step, error, pending_tool_json,
       params_json, goal_id, goal_batch_id, lease_owner, lease_until, heartbeat_at, created_at, updated_at)
    VALUES (?, ?, ?, 'chat', 'running', 3, NULL, '[]', '{}', NULL, NULL, ?, ?, ?, ?, ?)
  `).run(id, USER, CONV, leaseOwner, leaseUntil, now, now, now);
}

beforeAll(() => {
  prevLease = process.env.YZ_TASK_LEASE;
  process.env.YZ_TASK_LEASE = '1';
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run(USER, 'u_ck_resume', '!test-no-login', 0);
  db.prepare(
    'INSERT OR IGNORE INTO conversation (id, user_id, title, permission_mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(CONV, USER, '断点续跑测试', 'default', 0, 0);
});

afterAll(() => {
  if (prevLease === undefined) delete process.env.YZ_TASK_LEASE;
  else process.env.YZ_TASK_LEASE = prevLease;
});

describe('buildResumeCheckpointHint（检查点续跑提示）', () => {
  it('无快照返回空串', () => {
    expect(buildResumeCheckpointHint(null)).toBe('');
    expect(buildResumeCheckpointHint(undefined)).toBe('');
  });

  it('输出步骤/阶段/计划进度/待完成/在途与待响应工具', () => {
    const snap = buildTaskSnapshot({
      taskId: 't_hint',
      conversationId: 'c_hint',
      userId: 'u_hint',
      status: 'running',
      step: 7,
      totalTokens: 100,
      phase: 'tool_before',
      scope: 'sub:agent-1',
      scopeStep: 2,
      capturedAt: 1000,
      activeTools: ['cmd_exec'],
      pendingTools: [{ toolName: 'ask_user' }],
      plan: {
        title: '计划',
        steps: [
          { index: 0, status: 'done', title: '选题' },
          { index: 1, status: 'done', title: '剧本' },
          { index: 2, status: 'pending', title: '分镜' },
        ],
      },
    });
    const hint = buildResumeCheckpointHint(snap);
    expect(hint).toContain('第 7 步');
    expect(hint).toContain('tool_before');
    expect(hint).toContain('计划进度 2/3');
    expect(hint).toContain('待完成：分镜');
    expect(hint).toContain('cmd_exec');
    expect(hint).toContain('ask_user');
  });
});

describe('markOrphanTasksInterrupted 租约感知回收', () => {
  it('其他存活节点持有有效租约的任务不回收；过期租约的任务回收并清空租约', () => {
    const now = Date.now();
    seedRunningTask('ck_resume_live', 'other-live-node', now + 60_000);
    seedRunningTask('ck_resume_dead', 'dead-node', now - 1_000);
    seedRunningTask('ck_resume_self', null, null);
    claimTaskLease(db, 'ck_resume_self', now);
    expect((db.prepare('SELECT lease_owner FROM llm_task WHERE id = ?').get('ck_resume_self') as any).lease_owner).toBe(getLeaseOwner());

    markOrphanTasksInterrupted();

    const live = db.prepare('SELECT status, lease_owner FROM llm_task WHERE id = ?').get('ck_resume_live') as any;
    const dead = db.prepare('SELECT status, lease_owner FROM llm_task WHERE id = ?').get('ck_resume_dead') as any;
    const self = db.prepare('SELECT status, lease_owner FROM llm_task WHERE id = ?').get('ck_resume_self') as any;
    expect(live.status).toBe('running');
    expect(live.lease_owner).toBe('other-live-node');
    expect(dead.status).toBe('interrupted');
    expect(dead.lease_owner).toBeNull();
    expect(self.status).toBe('interrupted');
    expect(self.lease_owner).toBeNull();
  });
});
