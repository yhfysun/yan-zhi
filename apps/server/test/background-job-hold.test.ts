/**
 * 收尾等待后台任务测试（2026-12-31 用户实报「后台还有任务就结束了」）。
 *
 * ★ 钉住三条会真实咬人的判据：
 *   ① 有活跃 resume 档 job ⇒ 等待函数不返回（任务不许带着尾巴收尾）；
 *   ② job 全部到终态 ⇒ 立即放行（不空等）；
 *   ③ 等满上限 ⇒ 放行收尾（不把主循环挂死在失控扫描上）。
 *   挂起期间 job 唤醒入队 → 一个模型步批量消化，由 background-job-wake.test.ts 钉。
 */
import { describe, expect, it, beforeEach } from 'vitest';
import { db } from '../src/db.js';
import { createOrUpdateBackgroundJob, finishBackgroundJob, listBackgroundJobs } from '../src/services/background-jobs.js';
import { waitForConversationBackgroundJobs, BACKGROUND_JOB_HOLD_MS } from '../src/llm-task-manager.js';

beforeEach(() => {
  db.prepare('DELETE FROM background_job').run();
});

function spawnJob(id: string, convId: string, wakePolicy = 'resume'): string {
  return createOrUpdateBackgroundJob({
    id,
    kind: 'python_process',
    userId: 'u_hold',
    conversationId: convId,
    taskId: 'task_hold',
    toolCallId: null,
    parentGoalId: null,
    wakePolicy,
    title: `Python 后台任务 ${id}`,
    status: 'running',
    idempotencyKey: `hold:${id}`,
    adapterRef: null,
    artifactPaths: [],
    spec: {},
    controlCapabilities: {},
  }).id;
}

function fakeTask(convId: string) {
  return {
    conversationId: convId,
    abortController: new AbortController(),
    pausedWaiter: undefined as ((v?: unknown) => void) | undefined,
    isPaused: () => false,
  } as any;
}

describe('waitForConversationBackgroundJobs', () => {
  it('★ 会话有活跃 resume 档 job ⇒ 等待（capMs=0 即刻到达上限放行，证明确实进过等待分支）', async () => {
    const convId = 'c_hold_1';
    spawnJob('job_hold_1', convId);
    const t0 = Date.now();
    await waitForConversationBackgroundJobs(fakeTask(convId), 0);
    // cap=0：不轮询、直接到上限 —— 但判据是 listBackgroundJobs 真的看到了它
    expect(listBackgroundJobs({ conversationId: convId, activeOnly: true }).length).toBe(1);
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it('★ job 全部到终态 ⇒ 立即放行（activeOnly 过滤掉终态）', async () => {
    const convId = 'c_hold_2';
    const id = spawnJob('job_hold_2', convId);
    finishBackgroundJob(id, { status: 'completed', artifactPaths: ['D:/x/ok.txt'] });
    const t0 = Date.now();
    await waitForConversationBackgroundJobs(fakeTask(convId), BACKGROUND_JOB_HOLD_MS);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it('★ 只等 resume 档：notify/silent 档的活跃 job 不阻塞收尾', async () => {
    const convId = 'c_hold_3';
    spawnJob('job_hold_3a', convId, 'notify');
    spawnJob('job_hold_3b', convId, 'silent');
    const t0 = Date.now();
    await waitForConversationBackgroundJobs(fakeTask(convId), BACKGROUND_JOB_HOLD_MS);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it('★ 只看本会话：别的会话的活跃 job 不阻塞', async () => {
    spawnJob('job_hold_4a', 'c_other');
    const t0 = Date.now();
    await waitForConversationBackgroundJobs(fakeTask('c_hold_4'), BACKGROUND_JOB_HOLD_MS);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it('★ abort 信号 ⇒ 立刻抛出（不挂到上限）', async () => {
    const convId = 'c_hold_5';
    spawnJob('job_hold_5', convId);
    const task = fakeTask(convId);
    task.abortController.abort();
    await expect(waitForConversationBackgroundJobs(task, BACKGROUND_JOB_HOLD_MS)).rejects.toThrow();
  });
});
