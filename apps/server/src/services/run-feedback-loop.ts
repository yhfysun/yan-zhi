/**
 * 运行反馈环（P0）：验证失败 → 结构化诊断 → 原编码 Agent 修复 → 同配方复验。
 *
 * 设计边界：
 * - 不新增 Agent / 队列 / 任务表；修复轮复用同一 AgentJob 下的下一次 AgentRun。
 * - 只负责本地 Workcell 的 P0 闭环；远程执行与浏览器运行时采集在后续阶段接入。
 * - 状态与轮次必须落库，服务重启后可恢复「修复执行中」的监视。
 */

import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import {
  buildFailureBrief,
  decideFeedbackAction,
  detectRepairIntegrityRisks,
  failureCategoryLabel,
  formatFailureRepairBrief,
  type FailureBrief,
  type FeedbackLoopStatus,
  type FeedbackStopReason,
} from '@yan-zhi/shared';
import {
  cancelAgentJob,
  ensureAgentJobSchema,
  requestAgentJobChanges,
} from './agent-jobs.js';
import {
  createWorkcellCheckpoint,
  ensureWorkcellSchema,
  getWorkcell,
  materializeWorkcell,
  runWorkcellVerification,
  type WorkcellRow,
  type WorkcellVerificationResult,
} from './workcell-manager.js';

export type WorkcellFeedbackMode = 'manual' | 'auto_on_failure';

export class WorkcellFeedbackError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'WorkcellFeedbackError';
    this.status = status;
  }
}

export interface WorkcellFeedbackRound {
  id: string;
  loopId: string;
  workcellId: string;
  roundNo: number;
  beforeHead: string | null;
  afterHead: string | null;
  beforeSnapshot: string | null;
  afterSnapshot: string | null;
  category: string | null;
  fingerprint: string | null;
  summary: Record<string, unknown>;
  evidenceIds: string[];
  agentRunId: string | null;
  status: string;
  createdAt: number;
  updatedAt: number;
}

export interface WorkcellFeedbackLoop {
  id: string;
  userId: string;
  workspaceId: string | null;
  workcellId: string;
  agentJobId: string;
  mode: WorkcellFeedbackMode;
  status: FeedbackLoopStatus;
  roundCount: number;
  maxRounds: number;
  recipeDigest: string | null;
  passingHead: string | null;
  passingSnapshot: string | null;
  stopReason: FeedbackStopReason | null;
  errorSummary: string | null;
  createdBy: string;
  startedAt: number | null;
  endedAt: number | null;
  createdAt: number;
  updatedAt: number;
  rounds: WorkcellFeedbackRound[];
}

interface FeedbackLoopRow {
  id: string;
  user_id: string;
  workspace_id: string | null;
  workcell_id: string;
  agent_job_id: string;
  mode: WorkcellFeedbackMode;
  status: FeedbackLoopStatus;
  round_count: number;
  max_rounds: number;
  recipe_digest: string | null;
  last_fingerprint: string | null;
  last_category: string | null;
  last_brief_json: string | null;
  last_evidence_ids_json: string;
  last_snapshot_commit: string | null;
  repair_run_id: string | null;
  passing_head: string | null;
  passing_snapshot: string | null;
  stop_reason: FeedbackStopReason | null;
  error_summary: string | null;
  created_by: string;
  started_at: number | null;
  ended_at: number | null;
  created_at: number;
  updated_at: number;
}

interface FeedbackRoundRow {
  id: string;
  loop_id: string;
  workcell_id: string;
  round_no: number;
  before_head: string | null;
  after_head: string | null;
  before_snapshot: string | null;
  after_snapshot: string | null;
  category: string | null;
  fingerprint: string | null;
  summary_json: string;
  evidence_ids_json: string;
  agent_run_id: string | null;
  status: string;
  created_at: number;
  updated_at: number;
}

interface SnapshotResult {
  commitSha: string;
  headRevision: string | null;
}

interface SnapshotDiff {
  changedFiles: string[];
  diff: string;
}

export interface WorkcellFeedbackDeps {
  startRepair(input: { loop: FeedbackLoopRow; brief: FailureBrief; roundNo: number }): Promise<{ jobId: string; runId: string }> | { jobId: string; runId: string };
  getJobStatus(jobId: string): { status: string } | null;
  getRunStatus(runId: string): { status: string; errorSummary: string | null } | null;
  cancelJob(userId: string, jobId: string, workspaceId?: string | null): void;
  createSnapshot(workcellId: string, opts: { userId: string; reason: string }): Promise<SnapshotResult>;
  verify(workcellId: string, userId: string, opts: {
    snapshotCommit?: string | null;
    loopId?: string | null;
    roundNo?: number | null;
  }): Promise<WorkcellVerificationResult>;
  diffSnapshots(worktreePath: string, before: string, after: string): Promise<SnapshotDiff>;
  sleep(ms: number): Promise<void>;
}

const ACTIVE_LOOP_STATUSES: FeedbackLoopStatus[] = ['verifying', 'repairing', 'reverifying'];
let schemaReady = false;

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed == null ? fallback : parsed as T;
  } catch {
    return fallback;
  }
}

function scopeSql(userId: string, workspaceId?: string | null): { sql: string; params: unknown[] } {
  const ws = String(workspaceId || '').trim();
  return ws
    ? { sql: '(j.user_id = ? OR j.workspace_id = ?)', params: [userId, ws] }
    : { sql: '(j.user_id = ?)', params: [userId] };
}

function requireWorkcellAccess(userId: string, workcellId: string, workspaceId?: string | null): WorkcellRow {
  ensureWorkcellSchema();
  ensureAgentJobSchema();
  const scope = scopeSql(userId, workspaceId);
  const row = db.prepare(
    `SELECT c.id
       FROM code_workcell c
       LEFT JOIN agent_job j ON j.id = COALESCE(c.agent_job_id, c.task_id)
      WHERE c.id = ? AND (c.user_id = ? OR ${scope.sql})
      LIMIT 1`,
  ).get(workcellId, userId, ...scope.params) as { id?: string } | undefined;
  if (!row?.id) throw new WorkcellFeedbackError('任务工作区不存在或无权访问', 404);
  return getWorkcell(workcellId)!;
}

export function ensureWorkcellFeedbackSchema(): void {
  if (schemaReady) return;
  ensureWorkcellSchema();
  ensureAgentJobSchema();
  db.exec(`
    CREATE TABLE IF NOT EXISTS workcell_feedback_loop (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      workspace_id TEXT,
      workcell_id TEXT NOT NULL REFERENCES code_workcell(id) ON DELETE CASCADE,
      agent_job_id TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'manual',
      status TEXT NOT NULL DEFAULT 'verifying',
      round_count INTEGER NOT NULL DEFAULT 0,
      max_rounds INTEGER NOT NULL DEFAULT 2,
      recipe_digest TEXT,
      last_fingerprint TEXT,
      last_category TEXT,
      last_brief_json TEXT,
      last_evidence_ids_json TEXT NOT NULL DEFAULT '[]',
      last_snapshot_commit TEXT,
      repair_run_id TEXT,
      passing_head TEXT,
      passing_snapshot TEXT,
      stop_reason TEXT,
      error_summary TEXT,
      created_by TEXT NOT NULL,
      started_at INTEGER,
      ended_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_feedback_loop_workcell
      ON workcell_feedback_loop(workcell_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_feedback_loop_status
      ON workcell_feedback_loop(status, updated_at);

    CREATE TABLE IF NOT EXISTS workcell_feedback_round (
      id TEXT PRIMARY KEY,
      loop_id TEXT NOT NULL REFERENCES workcell_feedback_loop(id) ON DELETE CASCADE,
      workcell_id TEXT NOT NULL,
      round_no INTEGER NOT NULL,
      before_head TEXT,
      after_head TEXT,
      before_snapshot TEXT,
      after_snapshot TEXT,
      category TEXT,
      fingerprint TEXT,
      summary_json TEXT NOT NULL DEFAULT '{}',
      evidence_ids_json TEXT NOT NULL DEFAULT '[]',
      agent_run_id TEXT,
      status TEXT NOT NULL DEFAULT 'repairing',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(loop_id, round_no)
    );
    CREATE INDEX IF NOT EXISTS idx_feedback_round_loop
      ON workcell_feedback_round(loop_id, round_no ASC);
  `);
  schemaReady = true;
}

function getLoopRow(loopId: string): FeedbackLoopRow | null {
  ensureWorkcellFeedbackSchema();
  return db.prepare('SELECT * FROM workcell_feedback_loop WHERE id = ?').get(loopId) as FeedbackLoopRow | undefined || null;
}

function listRoundRows(loopId: string): FeedbackRoundRow[] {
  ensureWorkcellFeedbackSchema();
  return db.prepare(
    'SELECT * FROM workcell_feedback_round WHERE loop_id = ? ORDER BY round_no ASC, created_at ASC',
  ).all(loopId) as FeedbackRoundRow[];
}

function mapRound(row: FeedbackRoundRow): WorkcellFeedbackRound {
  return {
    id: row.id,
    loopId: row.loop_id,
    workcellId: row.workcell_id,
    roundNo: Number(row.round_no) || 0,
    beforeHead: row.before_head || null,
    afterHead: row.after_head || null,
    beforeSnapshot: row.before_snapshot || null,
    afterSnapshot: row.after_snapshot || null,
    category: row.category || null,
    fingerprint: row.fingerprint || null,
    summary: parseJson<Record<string, unknown>>(row.summary_json, {}),
    evidenceIds: parseJson<string[]>(row.evidence_ids_json, []),
    agentRunId: row.agent_run_id || null,
    status: String(row.status || 'repairing'),
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

function mapLoop(row: FeedbackLoopRow): WorkcellFeedbackLoop {
  return {
    id: row.id,
    userId: row.user_id,
    workspaceId: row.workspace_id || null,
    workcellId: row.workcell_id,
    agentJobId: row.agent_job_id,
    mode: row.mode === 'auto_on_failure' ? 'auto_on_failure' : 'manual',
    status: row.status,
    roundCount: Number(row.round_count) || 0,
    maxRounds: Number(row.max_rounds) || 2,
    recipeDigest: row.recipe_digest || null,
    passingHead: row.passing_head || null,
    passingSnapshot: row.passing_snapshot || null,
    stopReason: row.stop_reason || null,
    errorSummary: row.error_summary || null,
    createdBy: row.created_by,
    startedAt: row.started_at == null ? null : Number(row.started_at),
    endedAt: row.ended_at == null ? null : Number(row.ended_at),
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
    rounds: listRoundRows(row.id).map(mapRound),
  };
}

type LoopPatch = Partial<Pick<FeedbackLoopRow,
  'status' | 'round_count' | 'max_rounds' | 'recipe_digest' | 'last_fingerprint' | 'last_category'
  | 'last_brief_json' | 'last_evidence_ids_json' | 'last_snapshot_commit' | 'repair_run_id'
  | 'passing_head' | 'passing_snapshot' | 'stop_reason' | 'error_summary' | 'ended_at'
>>;

function updateLoopRow(loopId: string, patch: LoopPatch): void {
  const columns: Array<[keyof LoopPatch, string]> = [
    ['status', 'status'],
    ['round_count', 'round_count'],
    ['max_rounds', 'max_rounds'],
    ['recipe_digest', 'recipe_digest'],
    ['last_fingerprint', 'last_fingerprint'],
    ['last_category', 'last_category'],
    ['last_brief_json', 'last_brief_json'],
    ['last_evidence_ids_json', 'last_evidence_ids_json'],
    ['last_snapshot_commit', 'last_snapshot_commit'],
    ['repair_run_id', 'repair_run_id'],
    ['passing_head', 'passing_head'],
    ['passing_snapshot', 'passing_snapshot'],
    ['stop_reason', 'stop_reason'],
    ['error_summary', 'error_summary'],
    ['ended_at', 'ended_at'],
  ];
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [key, column] of columns) {
    if (patch[key] !== undefined) {
      sets.push(`${column} = ?`);
      values.push(patch[key]);
    }
  }
  sets.push('updated_at = ?');
  values.push(Date.now(), loopId);
  db.prepare(`UPDATE workcell_feedback_loop SET ${sets.join(', ')} WHERE id = ?`).run(...values);
}

function updateRoundRow(
  roundId: string,
  patch: Partial<Pick<FeedbackRoundRow,
    'status' | 'after_head' | 'after_snapshot' | 'category' | 'fingerprint' | 'summary_json' | 'evidence_ids_json' | 'agent_run_id'
  >>,
): void {
  const columns: Array<[keyof typeof patch, string]> = [
    ['status', 'status'],
    ['after_head', 'after_head'],
    ['after_snapshot', 'after_snapshot'],
    ['category', 'category'],
    ['fingerprint', 'fingerprint'],
    ['summary_json', 'summary_json'],
    ['evidence_ids_json', 'evidence_ids_json'],
    ['agent_run_id', 'agent_run_id'],
  ];
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [key, column] of columns) {
    if (patch[key] !== undefined) {
      sets.push(`${column} = ?`);
      values.push(patch[key]);
    }
  }
  sets.push('updated_at = ?');
  values.push(Date.now(), roundId);
  db.prepare(`UPDATE workcell_feedback_round SET ${sets.join(', ')} WHERE id = ?`).run(...values);
}

function mergeRoundSummary(roundId: string, patch: Record<string, unknown>): void {
  const row = db.prepare('SELECT summary_json FROM workcell_feedback_round WHERE id = ?').get(roundId) as { summary_json?: string } | undefined;
  const current = parseJson<Record<string, unknown>>(row?.summary_json, {});
  updateRoundRow(roundId, { summary_json: JSON.stringify({ ...current, ...patch }) });
}

function finishLoop(
  loopId: string,
  status: Extract<FeedbackLoopStatus, 'succeeded' | 'exhausted' | 'needs_human' | 'cancelled'>,
  stopReason: FeedbackStopReason | null,
  errorSummary: string | null = null,
  patch: LoopPatch = {},
): void {
  updateLoopRow(loopId, {
    ...patch,
    status,
    stop_reason: stopReason,
    error_summary: errorSummary ? errorSummary.slice(0, 4000) : null,
    ended_at: Date.now(),
  });
}

function getLatestLoopRow(workcellId: string): FeedbackLoopRow | null {
  ensureWorkcellFeedbackSchema();
  return db.prepare(
    'SELECT * FROM workcell_feedback_loop WHERE workcell_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
  ).get(workcellId) as FeedbackLoopRow | undefined || null;
}

function summarizeVerification(result: WorkcellVerificationResult): Record<string, unknown> {
  return {
    ran: result.ran,
    passed: result.passed,
    failed: result.failed,
    recipeDigest: result.recipeDigest,
    headRevision: result.headRevision,
    snapshotCommit: result.snapshotCommit,
    evidenceIds: result.evidenceIds,
  };
}

function briefFromVerification(
  loop: FeedbackLoopRow,
  cell: WorkcellRow,
  result: WorkcellVerificationResult,
  attempt: number,
  maxAttempts: number,
): FailureBrief {
  const failed = result.results.find((item) => !item.passed) || result.results[0];
  const command = failed?.command || ['verify'];
  return buildFailureBrief({
    loopId: loop.id,
    round: loop.round_count,
    recipeId: `workcell:${result.recipeDigest.slice(0, 12)}`,
    command,
    exitCode: failed?.exitCode ?? 1,
    output: failed?.output || '',
    workspaceRoot: cell.worktree_path,
    attempt,
    maxAttempts,
    evidenceIds: failed?.evidenceId ? [failed.evidenceId] : result.evidenceIds,
  });
}

function briefErrorSummary(brief: FailureBrief): string {
  const where = brief.primary.file
    ? `${brief.primary.file}${brief.primary.line ? `:${brief.primary.line}` : ''}`
    : '未定位文件';
  const code = brief.primary.code ? `[${brief.primary.code}] ` : '';
  return `${failureCategoryLabel(brief.category)}：${where} · ${code}${brief.primary.message}`.slice(0, 1000);
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

function pollIntervalMs(): number {
  const configured = Number(process.env.YANZHI_RUN_FEEDBACK_POLL_MS);
  if (Number.isFinite(configured) && configured > 0) return Math.max(10, Math.min(5000, configured));
  return 250;
}

function captureGit(cwd: string, args: string[], maxBuffer = 2 * 1024 * 1024): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile('git', args, {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer,
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(String(stderr || error.message || error).trim()));
        return;
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function createDefaultDeps(): WorkcellFeedbackDeps {
  return {
    startRepair({ loop, brief }) {
      const result = requestAgentJobChanges(
        loop.user_id,
        loop.agent_job_id,
        formatFailureRepairBrief(brief),
        loop.workspace_id,
        undefined,
        { freshWorktree: false },
      );
      return { jobId: result.job.id, runId: result.run.id };
    },
    getJobStatus(jobId) {
      const row = db.prepare('SELECT status FROM agent_job WHERE id = ?').get(jobId) as { status?: string } | undefined;
      return row?.status ? { status: row.status } : null;
    },
    getRunStatus(runId) {
      const row = db.prepare(
        'SELECT status, error_summary FROM agent_run WHERE id = ?',
      ).get(runId) as { status?: string; error_summary?: string | null } | undefined;
      return row?.status ? { status: row.status, errorSummary: row.error_summary || null } : null;
    },
    cancelJob(userId, jobId, workspaceId) {
      cancelAgentJob(userId, jobId, workspaceId);
    },
    async createSnapshot(workcellId, opts) {
      const checkpoint = await createWorkcellCheckpoint(workcellId, {
        reason: opts.reason,
        userId: opts.userId,
      });
      return {
        commitSha: checkpoint.commit_sha,
        headRevision: checkpoint.head_revision || null,
      };
    },
    verify(workcellId, userId, opts) {
      return runWorkcellVerification(workcellId, userId, opts);
    },
    async diffSnapshots(worktreePath, before, after) {
      const names = await captureGit(
        worktreePath,
        ['diff', '--name-only', '--no-renames', before, after, '--'],
        1024 * 1024,
      );
      const diff = await captureGit(
        worktreePath,
        ['diff', '--no-color', '--no-ext-diff', before, after, '--'],
        2 * 1024 * 1024,
      );
      return {
        changedFiles: names.stdout.split(/\r?\n/).map((item) => item.trim()).filter(Boolean),
        diff: diff.stdout.slice(0, 2 * 1024 * 1024),
      };
    },
    sleep: defaultSleep,
  };
}

function withDeps(overrides?: Partial<WorkcellFeedbackDeps>): WorkcellFeedbackDeps {
  return { ...createDefaultDeps(), ...(overrides || {}) };
}

function parseLastBrief(loop: FeedbackLoopRow): FailureBrief | null {
  const parsed = parseJson<FailureBrief | null>(loop.last_brief_json, null);
  return parsed && typeof parsed === 'object' && parsed.primary ? parsed : null;
}

function scheduleMonitor(loopId: string, deps: WorkcellFeedbackDeps): void {
  setImmediate(() => {
    void monitorLoop(loopId, deps).catch((error: any) => {
      finishLoop(loopId, 'needs_human', 'agent_failed', String(error?.message || error));
    });
  });
}

async function beginRepairRound(
  loopId: string,
  brief: FailureBrief,
  evidenceIds: string[],
  beforeSnapshot: string | null,
  deps: WorkcellFeedbackDeps,
): Promise<WorkcellFeedbackLoop> {
  const loop = getLoopRow(loopId);
  if (!loop) throw new WorkcellFeedbackError('反馈环不存在', 404);
  if (loop.status === 'cancelled') return mapLoop(loop);
  const cell = getWorkcell(loop.workcell_id);
  if (!cell) throw new WorkcellFeedbackError('任务工作区不存在', 404);
  const roundNo = Number(loop.round_count) + 1;
  let started: { jobId: string; runId: string };
  try {
    started = await Promise.resolve(deps.startRepair({ loop, brief, roundNo }));
  } catch (error: any) {
    finishLoop(
      loopId,
      'needs_human',
      'agent_failed',
      `无法创建修复轮：${String(error?.message || error)}`,
    );
    return mapLoop(getLoopRow(loopId)!);
  }
  const now = Date.now();
  const roundId = `fr_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  db.prepare(
    `INSERT INTO workcell_feedback_round
      (id, loop_id, workcell_id, round_no, before_head, before_snapshot, category, fingerprint,
       summary_json, evidence_ids_json, agent_run_id, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'repairing', ?, ?)`,
  ).run(
    roundId,
    loopId,
    loop.workcell_id,
    roundNo,
    cell.head_revision || null,
    beforeSnapshot,
    brief.category,
    brief.fingerprint,
    JSON.stringify({ failure: brief }),
    JSON.stringify(evidenceIds),
    started.runId,
    now,
    now,
  );
  updateLoopRow(loopId, {
    status: 'repairing',
    round_count: roundNo,
    last_fingerprint: brief.fingerprint,
    last_category: brief.category,
    last_brief_json: JSON.stringify(brief),
    last_evidence_ids_json: JSON.stringify(evidenceIds),
    last_snapshot_commit: beforeSnapshot,
    repair_run_id: started.runId,
    stop_reason: null,
    error_summary: null,
    ended_at: null,
  });
  return mapLoop(getLoopRow(loopId)!);
}

async function monitorLoop(loopId: string, deps: WorkcellFeedbackDeps): Promise<void> {
  while (true) {
    const loop = getLoopRow(loopId);
    if (!loop || loop.status !== 'repairing') return;
    const job = deps.getJobStatus(loop.agent_job_id);
    if (!job) {
      finishLoop(loopId, 'needs_human', 'agent_failed', '关联的 AI 工作单已不存在');
      return;
    }
    if (job.status === 'canceled') {
      finishLoop(loopId, 'cancelled', 'cancelled', '任务已取消');
      return;
    }
    if (job.status === 'failed') {
      finishLoop(loopId, 'needs_human', 'agent_failed', '修复轮 Agent 执行失败');
      return;
    }
    const run = loop.repair_run_id ? deps.getRunStatus(loop.repair_run_id) : null;
    if (job.status === 'awaiting_review' || job.status === 'completed') {
      if (!run || run.status !== 'succeeded') {
        finishLoop(
          loopId,
          'needs_human',
          'agent_failed',
          run?.errorSummary || `修复轮未成功完成（${run?.status || 'run_missing'}）`,
        );
        return;
      }
      const scheduledNext = await reverifyAfterRepair(loopId, deps);
      if (!scheduledNext) return;
      continue;
    }
    await deps.sleep(pollIntervalMs());
  }
}

async function reverifyAfterRepair(loopId: string, deps: WorkcellFeedbackDeps): Promise<boolean> {
  const loop = getLoopRow(loopId);
  if (!loop || loop.status !== 'repairing') return false;
  const cell = getWorkcell(loop.workcell_id);
  if (!cell || !cell.worktree_path) {
    finishLoop(loopId, 'needs_human', 'snapshot_failed', '任务工作区不存在');
    return false;
  }
  const round = listRoundRows(loopId).find((item) => Number(item.round_no) === Number(loop.round_count));
  if (!round) {
    finishLoop(loopId, 'needs_human', 'snapshot_failed', '找不到当前修复轮记录');
    return false;
  }
  let after: SnapshotResult;
  try {
    after = await deps.createSnapshot(cell.id, {
      userId: loop.user_id,
      reason: `feedback_round_${loop.round_count}_after`,
    });
  } catch (error: any) {
    updateRoundRow(round.id, { status: 'snapshot_failed' });
    finishLoop(loopId, 'needs_human', 'snapshot_failed', `修复后快照失败：${String(error?.message || error)}`);
    return false;
  }
  let diff: SnapshotDiff = { changedFiles: [], diff: '' };
  try {
    if (round.before_snapshot) {
      diff = await deps.diffSnapshots(cell.worktree_path, round.before_snapshot, after.commitSha);
    }
  } catch (error: any) {
    updateRoundRow(round.id, {
      status: 'snapshot_failed',
      after_head: after.headRevision,
      after_snapshot: after.commitSha,
    });
    finishLoop(loopId, 'needs_human', 'snapshot_failed', `修复轮差异计算失败：${String(error?.message || error)}`);
    return false;
  }
  const integrity = detectRepairIntegrityRisks(diff);
  updateRoundRow(round.id, {
    after_head: after.headRevision,
    after_snapshot: after.commitSha,
    status: 'repair_done',
  });
  mergeRoundSummary(round.id, {
    repairRunId: loop.repair_run_id,
    afterSnapshot: after.commitSha,
    changedFiles: diff.changedFiles,
  });
  if (integrity.risky) {
    const reason = integrity.reasons.join('；').slice(0, 2000);
    updateRoundRow(round.id, { status: 'integrity_stopped' });
    mergeRoundSummary(round.id, { integrity: { risky: true, reasons: integrity.reasons } });
    finishLoop(loopId, 'needs_human', 'integrity', reason);
    return false;
  }

  updateLoopRow(loopId, { status: 'reverifying' });
  let verification: WorkcellVerificationResult;
  try {
    verification = await deps.verify(cell.id, loop.user_id, {
      snapshotCommit: after.commitSha,
      loopId,
      roundNo: loop.round_count,
    });
  } catch (error: any) {
    updateRoundRow(round.id, { status: 'verify_failed' });
    finishLoop(loopId, 'needs_human', 'no_verify_commands', `复验执行异常：${String(error?.message || error)}`);
    return false;
  }
  if (verification.recipeDigest !== loop.recipe_digest) {
    updateRoundRow(round.id, { status: 'integrity_stopped' });
    mergeRoundSummary(round.id, { recipeChanged: true });
    finishLoop(loopId, 'needs_human', 'recipe_changed', '修复轮改变了验证配方');
    return false;
  }
  if (!verification.ran) {
    updateRoundRow(round.id, { status: 'verify_unavailable' });
    finishLoop(loopId, 'needs_human', 'no_verify_commands', '项目配置中没有可执行的 verify 命令');
    return false;
  }
  if (verification.failed === 0) {
    updateRoundRow(round.id, { status: 'passed' });
    mergeRoundSummary(round.id, { verification: summarizeVerification(verification) });
    finishLoop(
      loopId,
      'succeeded',
      null,
      null,
      {
        passing_head: verification.headRevision,
        passing_snapshot: after.commitSha,
        repair_run_id: null,
      },
    );
    return false;
  }

  const brief = briefFromVerification(
    loop,
    cell,
    verification,
    Math.min(loop.round_count + 1, loop.max_rounds),
    loop.max_rounds,
  );
  const decision = decideFeedbackAction({
    category: brief.category,
    roundCount: loop.round_count,
    maxRounds: loop.max_rounds,
    previousFingerprint: loop.last_fingerprint,
    currentFingerprint: brief.fingerprint,
  });
  updateRoundRow(round.id, {
    status: decision.action === 'repair' ? 'failed_next_round' : 'failed',
    category: brief.category,
    fingerprint: brief.fingerprint,
    evidence_ids_json: JSON.stringify(verification.evidenceIds),
  });
  mergeRoundSummary(round.id, {
    verification: summarizeVerification(verification),
    postFailure: brief,
  });
  updateLoopRow(loopId, {
    last_fingerprint: brief.fingerprint,
    last_category: brief.category,
    last_brief_json: JSON.stringify(brief),
    last_evidence_ids_json: JSON.stringify(verification.evidenceIds),
    last_snapshot_commit: after.commitSha,
    repair_run_id: null,
  });
  if (decision.action === 'stop') {
    finishLoop(
      loopId,
      decision.loopStatus || 'needs_human',
      decision.stopReason || 'max_rounds',
      briefErrorSummary(brief),
    );
    return false;
  }
  const refreshed = getLoopRow(loopId)!;
  await beginRepairRound(
    loopId,
    {
      ...brief,
      round: refreshed.round_count + 1,
      attempt: refreshed.round_count + 1,
      maxAttempts: refreshed.max_rounds,
    },
    verification.evidenceIds,
    after.commitSha,
    deps,
  );
  return true;
}

export async function startWorkcellFeedbackLoop(
  userId: string,
  workcellId: string,
  input: { mode?: WorkcellFeedbackMode | string; maxRounds?: number } = {},
  workspaceId?: string | null,
  depsOverride?: Partial<WorkcellFeedbackDeps>,
): Promise<WorkcellFeedbackLoop> {
  ensureWorkcellFeedbackSchema();
  const cell = requireWorkcellAccess(userId, workcellId, workspaceId);
  if (cell.execution_scope === 'remote') {
    throw new WorkcellFeedbackError('P0 运行反馈环仅支持本地任务工作区，远程节点将在 P1 接入', 409);
  }
  const jobId = cell.agent_job_id || cell.task_id;
  if (!jobId) throw new WorkcellFeedbackError('任务工作区没有关联的 AI 工作单', 409);
  const job = db.prepare('SELECT id, status FROM agent_job WHERE id = ?').get(jobId) as { id?: string; status?: string } | undefined;
  if (!job?.id) throw new WorkcellFeedbackError('任务工作区没有关联的 AI 工作单', 409);
  if (!['awaiting_review', 'failed'].includes(String(job.status))) {
    throw new WorkcellFeedbackError(`只有待审查或已失败的工作单可以启动运行反馈环（当前：${job.status}）`, 409);
  }
  const active = db.prepare(
    `SELECT id FROM workcell_feedback_loop
      WHERE workcell_id = ? AND status IN ('verifying','repairing','reverifying')
      LIMIT 1`,
  ).get(workcellId) as { id?: string } | undefined;
  if (active?.id) throw new WorkcellFeedbackError('该任务工作区已有运行反馈环正在执行', 409);
  const mode: WorkcellFeedbackMode = input.mode === 'auto_on_failure' ? 'auto_on_failure' : 'manual';
  const requestedRounds = Number(input.maxRounds);
  const maxRounds = Math.max(1, Math.min(3, Number.isFinite(requestedRounds) ? Math.floor(requestedRounds) : 2));
  const deps = withDeps(depsOverride);
  const now = Date.now();
  const loopId = `fl_${randomUUID().replace(/-/g, '').slice(0, 18)}`;
  db.prepare(
    `INSERT INTO workcell_feedback_loop
      (id, user_id, workspace_id, workcell_id, agent_job_id, mode, status, round_count, max_rounds,
       created_by, started_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'verifying', 0, ?, ?, ?, ?, ?)`,
  ).run(
    loopId,
    userId,
    workspaceId || null,
    workcellId,
    jobId,
    mode,
    maxRounds,
    userId,
    now,
    now,
    now,
  );
  try {
    let activeCell = cell;
    if (['requested', 'creating', 'failed'].includes(cell.status)) {
      activeCell = await materializeWorkcell(cell.id);
    }
    if (!activeCell.worktree_path) throw new Error('任务工作区目录尚未准备');
    const before = await deps.createSnapshot(cell.id, {
      userId,
      reason: `feedback_verify_initial_${loopId.slice(-6)}`,
    });
    const verification = await deps.verify(cell.id, userId, {
      snapshotCommit: before.commitSha,
      loopId,
      roundNo: 0,
    });
    if (!verification.ran) {
      finishLoop(loopId, 'needs_human', 'no_verify_commands', '项目配置中没有可执行的 verify 命令', {
        recipe_digest: verification.recipeDigest,
      });
      return mapLoop(getLoopRow(loopId)!);
    }
    updateLoopRow(loopId, {
      recipe_digest: verification.recipeDigest,
      last_snapshot_commit: before.commitSha,
    });
    if (verification.failed === 0) {
      finishLoop(loopId, 'succeeded', null, null, {
        passing_head: verification.headRevision,
        passing_snapshot: before.commitSha,
      });
      return mapLoop(getLoopRow(loopId)!);
    }
    const loop = getLoopRow(loopId)!;
    const brief = briefFromVerification(loop, activeCell, verification, 1, maxRounds);
    updateLoopRow(loopId, {
      last_fingerprint: brief.fingerprint,
      last_category: brief.category,
      last_brief_json: JSON.stringify(brief),
      last_evidence_ids_json: JSON.stringify(verification.evidenceIds),
      last_snapshot_commit: before.commitSha,
      error_summary: briefErrorSummary(brief),
    });
    const decision = decideFeedbackAction({
      category: brief.category,
      roundCount: 0,
      maxRounds,
      currentFingerprint: brief.fingerprint,
    });
    if (decision.action === 'stop') {
      finishLoop(
        loopId,
        decision.loopStatus || 'needs_human',
        decision.stopReason || 'environment',
        briefErrorSummary(brief),
      );
      return mapLoop(getLoopRow(loopId)!);
    }
    const repairing = await beginRepairRound(
      loopId,
      brief,
      verification.evidenceIds,
      before.commitSha,
      deps,
    );
    if (repairing.status === 'repairing') scheduleMonitor(loopId, deps);
    return mapLoop(getLoopRow(loopId)!);
  } catch (error: any) {
    if (error instanceof WorkcellFeedbackError) throw error;
    finishLoop(loopId, 'needs_human', 'snapshot_failed', String(error?.message || error));
    return mapLoop(getLoopRow(loopId)!);
  }
}

export function getLatestWorkcellFeedbackLoop(
  userId: string,
  workcellId: string,
  workspaceId?: string | null,
): WorkcellFeedbackLoop | null {
  requireWorkcellAccess(userId, workcellId, workspaceId);
  const row = getLatestLoopRow(workcellId);
  return row ? mapLoop(row) : null;
}

export function cancelWorkcellFeedbackLoop(
  userId: string,
  workcellId: string,
  loopId: string,
  workspaceId?: string | null,
): WorkcellFeedbackLoop {
  ensureWorkcellFeedbackSchema();
  requireWorkcellAccess(userId, workcellId, workspaceId);
  const loop = getLoopRow(loopId);
  if (!loop || loop.workcell_id !== workcellId) {
    throw new WorkcellFeedbackError('运行反馈环不存在', 404);
  }
  if (!ACTIVE_LOOP_STATUSES.includes(loop.status)) return mapLoop(loop);
  updateLoopRow(loopId, {
    status: 'cancelled',
    stop_reason: 'cancelled',
    error_summary: '用户取消运行反馈环',
    ended_at: Date.now(),
    repair_run_id: null,
  });
  const job = db.prepare('SELECT status FROM agent_job WHERE id = ?').get(loop.agent_job_id) as { status?: string } | undefined;
  if (['queued', 'running', 'waiting_input', 'waiting_approval'].includes(String(job?.status))) {
    try {
      cancelAgentJob(userId, loop.agent_job_id, workspaceId);
    } catch { /* 任务终态变化不应覆盖已取消的反馈环 */ }
  }
  return mapLoop(getLoopRow(loopId)!);
}

export async function continueWorkcellFeedbackLoop(
  userId: string,
  workcellId: string,
  loopId: string,
  workspaceId?: string | null,
  depsOverride?: Partial<WorkcellFeedbackDeps>,
): Promise<WorkcellFeedbackLoop> {
  ensureWorkcellFeedbackSchema();
  requireWorkcellAccess(userId, workcellId, workspaceId);
  const loop = getLoopRow(loopId);
  if (!loop || loop.workcell_id !== workcellId) {
    throw new WorkcellFeedbackError('运行反馈环不存在', 404);
  }
  if (!['exhausted', 'needs_human'].includes(loop.status)) {
    throw new WorkcellFeedbackError('只有已耗尽或需要人工处理的反馈环可以人工继续一轮', 409);
  }
  if (['integrity', 'recipe_changed', 'cancelled'].includes(String(loop.stop_reason || ''))) {
    throw new WorkcellFeedbackError('完整性风险或验证配方变化不能通过继续一轮绕过，请先人工核对差异', 409);
  }
  const brief = parseLastBrief(loop);
  if (!brief) throw new WorkcellFeedbackError('没有可继续修复的失败简报', 409);
  const job = db.prepare('SELECT status FROM agent_job WHERE id = ?').get(loop.agent_job_id) as { status?: string } | undefined;
  if (!['awaiting_review', 'failed'].includes(String(job?.status))) {
    throw new WorkcellFeedbackError(`当前工作单状态 ${job?.status || 'unknown'} 不能继续修复`, 409);
  }
  const nextMaxRounds = Number(loop.round_count) + 1;
  updateLoopRow(loopId, {
    status: 'verifying',
    max_rounds: nextMaxRounds,
    stop_reason: null,
    error_summary: null,
    ended_at: null,
  });
  const deps = withDeps(depsOverride);
  const nextBrief: FailureBrief = {
    ...brief,
    round: Number(loop.round_count) + 1,
    attempt: Math.min(Number(loop.round_count) + 1, nextMaxRounds),
    maxAttempts: nextMaxRounds,
  };
  let evidenceIds: string[] = [];
  try {
    evidenceIds = parseJson<string[]>(loop.last_evidence_ids_json, []);
  } catch { /* ignore malformed legacy row */ }
  const repairing = await beginRepairRound(
    loopId,
    nextBrief,
    evidenceIds,
    loop.last_snapshot_commit,
    deps,
  );
  if (repairing.status === 'repairing') scheduleMonitor(loopId, deps);
  return mapLoop(getLoopRow(loopId)!);
}

/**
 * 服务启动后恢复「修复执行中」的反馈环；中断在验证中的轮次无法确认当时状态，转人工并保留现场。
 */
export function resumeWorkcellFeedbackLoops(): { resumed: number; interrupted: number } {
  ensureWorkcellFeedbackSchema();
  const rows = db.prepare(
    `SELECT * FROM workcell_feedback_loop
      WHERE status IN ('verifying','repairing','reverifying')
      ORDER BY updated_at ASC`,
  ).all() as FeedbackLoopRow[];
  let resumed = 0;
  let interrupted = 0;
  const deps = withDeps();
  for (const row of rows) {
    if (row.status === 'repairing' && row.repair_run_id) {
      scheduleMonitor(row.id, deps);
      resumed += 1;
    } else {
      finishLoop(row.id, 'needs_human', 'interrupted', '服务重启时反馈环正处于验证阶段，请人工确认后重试');
      interrupted += 1;
    }
  }
  return { resumed, interrupted };
}
