import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { db } from '../src/db.js';
import { ensureAgentJobSchema } from '../src/services/agent-jobs.js';
import {
  cleanupWorkcell,
  materializeWorkcell,
  reserveWorkcell,
} from '../src/services/workcell-manager.js';
import {
  cancelWorkcellFeedbackLoop,
  continueWorkcellFeedbackLoop,
  getLatestWorkcellFeedbackLoop,
  resumeWorkcellFeedbackLoops,
  startWorkcellFeedbackLoop,
  type WorkcellFeedbackDeps,
} from '../src/services/run-feedback-loop.js';

const USER = 'u_run_feedback';
const previousPoll = process.env.YANZHI_RUN_FEEDBACK_POLL_MS;
const cleanup: Array<{ workcellId: string; repo: string; worktree: string }> = [];
let seq = 0;

beforeAll(() => {
  process.env.YANZHI_RUN_FEEDBACK_POLL_MS = '10';
  ensureAgentJobSchema();
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run(USER, 'run_feedback_user', '!test-no-login', Date.now());
});

afterAll(async () => {
  for (const item of cleanup) {
    try { await cleanupWorkcell(item.workcellId, { force: true }); } catch { /* best effort */ }
    try { rmSync(item.repo, { recursive: true, force: true }); } catch { /* best effort */ }
    try { rmSync(item.worktree, { recursive: true, force: true }); } catch { /* best effort */ }
  }
  if (previousPoll === undefined) delete process.env.YANZHI_RUN_FEEDBACK_POLL_MS;
  else process.env.YANZHI_RUN_FEEDBACK_POLL_MS = previousPoll;
});

function verifyScript(mode: 'file-ok' | 'port-conflict'): string {
  if (mode === 'port-conflict') {
    return "console.error('Error: listen EADDRINUSE: address already in use 127.0.0.1:4173');process.exit(1)";
  }
  return [
    "const fs=require('fs');",
    "const value=fs.readFileSync('src/app.ts','utf8').trim();",
    "if(value!=='ok'){",
    "console.error('src/app.ts(1,1): error TS2322: value is '+value);",
    'process.exit(1);',
    '}',
  ].join('');
}

async function createLocalWorkcell(mode: 'file-ok' | 'port-conflict' = 'file-ok') {
  seq += 1;
  const cellId = `wc_feedback_${seq}`;
  const jobId = `job_feedback_${seq}`;
  const repo = mkdtempSync(join(tmpdir(), `yz-feedback-repo-${seq}-`));
  const worktree = join(tmpdir(), `yz-feedback-wt-${process.pid}-${seq}`);
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(join(repo, 'src', 'app.ts'), 'bad\n');
  writeFileSync(
    join(repo, '.yan-zhi.worktree.json'),
    JSON.stringify({
      version: 1,
      verify: [[process.execPath, '-e', verifyScript(mode)]],
    }),
  );
  execFileSync('git', ['init', '-b', 'main'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 'test'], { cwd: repo });
  execFileSync('git', ['add', '.'], { cwd: repo });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repo });
  const now = Date.now();
  db.prepare(
    `INSERT INTO agent_job
      (id, user_id, title, instruction, acceptance_json, assignee_kind, assignee_id,
       status, workcell_id, pending_inputs_json, input_json, created_by, created_at, updated_at)
     VALUES (?, ?, '运行反馈环测试', '修复验证失败', '[]', 'agent', 'a_feedback', 'awaiting_review',
             ?, '[]', ?, ?, ?, ?)`,
  ).run(jobId, USER, cellId, JSON.stringify({ repoRoot: repo, workspaceDir: repo }), USER, now, now);
  const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
  reserveWorkcell({
    id: cellId,
    repoRoot: repo,
    userId: USER,
    taskId: jobId,
    agentJobId: jobId,
    branch: `yz/job-${cellId}`,
    baseRevision: base,
    worktreePath: worktree,
  });
  await materializeWorkcell(cellId);
  cleanup.push({ workcellId: cellId, repo, worktree });
  return { cellId, jobId, worktree };
}

function fakeRunner(
  jobId: string,
  worktree: string,
  onRepair: (roundNo: number) => void,
  runStatuses: Map<string, string>,
): Partial<WorkcellFeedbackDeps> {
  let runSeq = 0;
  return {
    startRepair({ roundNo }) {
      runSeq += 1;
      const runId = `fake_run_${jobId}_${runSeq}`;
      runStatuses.set(runId, 'succeeded');
      onRepair(roundNo);
      db.prepare("UPDATE agent_job SET status = 'awaiting_review', updated_at = ? WHERE id = ?")
        .run(Date.now(), jobId);
      return { jobId, runId };
    },
    getRunStatus(runId) {
      const status = runStatuses.get(runId) || 'succeeded';
      return { status, errorSummary: status === 'succeeded' ? null : 'fake run failed' };
    },
    sleep(ms) {
      return new Promise((resolve) => setTimeout(resolve, Math.min(ms, 10)));
    },
  };
}

async function waitForStatus(
  cellId: string,
  expected: string,
  timeoutMs = 5000,
) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const latest = getLatestWorkcellFeedbackLoop(USER, cellId);
    if (latest?.status === expected) return latest;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return getLatestWorkcellFeedbackLoop(USER, cellId);
}

describe('运行反馈环 · P0 本地闭环', () => {
  it('验证失败后同一工作区修复一轮，复验通过并把证据绑定到稳定快照', async () => {
    const { cellId, jobId, worktree } = await createLocalWorkcell();
    const runStatuses = new Map<string, string>();
    let repairs = 0;
    const result = await startWorkcellFeedbackLoop(
      USER,
      cellId,
      { mode: 'manual', maxRounds: 2 },
      null,
      fakeRunner(jobId, worktree, () => {
        repairs += 1;
        writeFileSync(join(worktree, 'src', 'app.ts'), 'ok\n');
      }, runStatuses),
    );
    expect(result.status).toBe('repairing');
    expect(result.roundCount).toBe(1);

    const done = await waitForStatus(cellId, 'succeeded');
    expect(done).toMatchObject({
      status: 'succeeded',
      roundCount: 1,
      maxRounds: 2,
      stopReason: null,
    });
    expect(done?.passingHead).toBeTruthy();
    expect(done?.passingSnapshot).toMatch(/^[0-9a-f]{40}$/);
    expect(done?.rounds).toHaveLength(1);
    expect(done?.rounds[0]).toMatchObject({ roundNo: 1, status: 'passed' });
    expect(done?.rounds[0].beforeSnapshot).not.toBe(done?.rounds[0].afterSnapshot);
    expect(repairs).toBe(1);

    const evidence = db.prepare(
      'SELECT status, payload_json FROM task_evidence WHERE workcell_id = ? ORDER BY created_at ASC',
    ).all(cellId) as Array<{ status: string; payload_json: string }>;
    expect(evidence.some((item) => item.status === 'failed')).toBe(true);
    expect(evidence.some((item) => item.status === 'passed')).toBe(true);
    expect(JSON.parse(evidence[0].payload_json).recipeDigest).toBeTruthy();
    expect(JSON.parse(evidence[0].payload_json).snapshotCommit).toBeTruthy();
  });

  it('修复后仍是同一指纹则早停，不创建第二轮', async () => {
    const { cellId, jobId, worktree } = await createLocalWorkcell();
    const runStatuses = new Map<string, string>();
    let repairs = 0;
    await startWorkcellFeedbackLoop(
      USER,
      cellId,
      { maxRounds: 2 },
      null,
      fakeRunner(jobId, worktree, () => { repairs += 1; }, runStatuses),
    );
    const stopped = await waitForStatus(cellId, 'needs_human');
    expect(stopped).toMatchObject({
      status: 'needs_human',
      roundCount: 1,
      stopReason: 'no_progress',
    });
    expect(repairs).toBe(1);
    expect(stopped?.rounds[0].status).toBe('failed');
    expect(stopped?.errorSummary).toContain('TS2322');
  });

  it('修复轮修改 package.json 时被完整性护栏拦下，不进入复验', async () => {
    const { cellId, jobId, worktree } = await createLocalWorkcell();
    const runStatuses = new Map<string, string>();
    await startWorkcellFeedbackLoop(
      USER,
      cellId,
      { maxRounds: 2 },
      null,
      fakeRunner(jobId, worktree, () => {
        writeFileSync(join(worktree, 'package.json'), JSON.stringify({ scripts: { test: 'exit 0' } }));
      }, runStatuses),
    );
    const stopped = await waitForStatus(cellId, 'needs_human');
    expect(stopped?.stopReason).toBe('integrity');
    expect(stopped?.rounds[0].status).toBe('integrity_stopped');
    expect(stopped?.errorSummary).toContain('package.json');
  });

  it('环境阻断在首轮验证后直接转人工，不调用 Agent', async () => {
    const { cellId, jobId, worktree } = await createLocalWorkcell('port-conflict');
    let repairs = 0;
    const result = await startWorkcellFeedbackLoop(
      USER,
      cellId,
      { mode: 'auto_on_failure', maxRounds: 2 },
      null,
      fakeRunner(jobId, worktree, () => { repairs += 1; }, new Map()),
    );
    expect(result).toMatchObject({
      status: 'needs_human',
      roundCount: 0,
      stopReason: 'environment',
    });
    expect(repairs).toBe(0);
    expect(result.rounds).toHaveLength(0);
  });

  it('无进展停止后允许用户显式继续一轮并修复成功', async () => {
    const { cellId, jobId, worktree } = await createLocalWorkcell();
    const runStatuses = new Map<string, string>();
    let repairs = 0;
    await startWorkcellFeedbackLoop(
      USER,
      cellId,
      { maxRounds: 2 },
      null,
      fakeRunner(jobId, worktree, () => { repairs += 1; }, runStatuses),
    );
    const stopped = await waitForStatus(cellId, 'needs_human');
    expect(stopped?.stopReason).toBe('no_progress');

    const continued = await continueWorkcellFeedbackLoop(
      USER,
      cellId,
      stopped!.id,
      null,
      fakeRunner(jobId, worktree, () => {
        repairs += 1;
        writeFileSync(join(worktree, 'src', 'app.ts'), 'ok\n');
      }, runStatuses),
    );
    expect(continued.status).toBe('repairing');
    expect(continued.maxRounds).toBe(2);
    const done = await waitForStatus(cellId, 'succeeded');
    expect(done).toMatchObject({ status: 'succeeded', roundCount: 2 });
    expect(repairs).toBe(2);
  });

  it('取消活动反馈环会同步取消正在执行的修复工作单', async () => {
    const { cellId, jobId, worktree } = await createLocalWorkcell();
    const runStatuses = new Map<string, string>();
    const deps: Partial<WorkcellFeedbackDeps> = {
      startRepair() {
        runStatuses.set('fake_cancel_run', 'running');
        db.prepare("UPDATE agent_job SET status = 'running', updated_at = ? WHERE id = ?")
          .run(Date.now(), jobId);
        return { jobId, runId: 'fake_cancel_run' };
      },
      getRunStatus(runId) {
        return { status: runStatuses.get(runId) || 'running', errorSummary: null };
      },
      sleep() {
        return new Promise((resolve) => setTimeout(resolve, 10));
      },
    };
    const started = await startWorkcellFeedbackLoop(USER, cellId, { maxRounds: 2 }, null, deps);
    expect(started.status).toBe('repairing');
    const cancelled = cancelWorkcellFeedbackLoop(USER, cellId, started.id);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.stopReason).toBe('cancelled');
    const job = db.prepare('SELECT status FROM agent_job WHERE id = ?').get(jobId) as { status: string };
    expect(job.status).toBe('canceled');
    expect(worktree).toBeTruthy();
  });

  it('初始验证已通过时不创建修复轮', async () => {
    const { cellId, jobId, worktree } = await createLocalWorkcell();
    writeFileSync(join(worktree, 'src', 'app.ts'), 'ok\n');
    let repairs = 0;
    const result = await startWorkcellFeedbackLoop(
      USER,
      cellId,
      { maxRounds: 2 },
      null,
      fakeRunner(jobId, worktree, () => { repairs += 1; }, new Map()),
    );
    expect(result).toMatchObject({ status: 'succeeded', roundCount: 0 });
    expect(result.passingSnapshot).toMatch(/^[0-9a-f]{40}$/);
    expect(result.rounds).toHaveLength(0);
    expect(repairs).toBe(0);
  });

  it('服务重启时把停在验证阶段的反馈环转人工并保留记录', async () => {
    const { cellId, jobId } = await createLocalWorkcell();
    const now = Date.now();
    const loopId = `fl_interrupted_${now}`;
    db.prepare(
      `INSERT INTO workcell_feedback_loop
        (id, user_id, workcell_id, agent_job_id, mode, status, round_count, max_rounds,
         created_by, started_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'manual', 'reverifying', 1, 2, ?, ?, ?, ?)`,
    ).run(loopId, USER, cellId, jobId, USER, now, now, now);
    const result = resumeWorkcellFeedbackLoops();
    expect(result.interrupted).toBeGreaterThanOrEqual(1);
    const row = db.prepare(
      'SELECT status, stop_reason, error_summary FROM workcell_feedback_loop WHERE id = ?',
    ).get(loopId) as { status: string; stop_reason: string; error_summary: string };
    expect(row.status).toBe('needs_human');
    expect(row.stop_reason).toBe('interrupted');
    expect(row.error_summary).toContain('服务重启');
  });
});
