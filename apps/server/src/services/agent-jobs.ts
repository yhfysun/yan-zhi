/**
 * AI 执行台：AgentJob（工作单） + AgentRun（每次执行尝试） + work_link。
 *
 * 与人员任务板严格分层：
 * - board_issue 仍归人负责，本模块只通过 work_link 交接并回写结果；
 * - 内部 plan_tasks / 子智能体不成为工作单，只属于一次 AgentRun；
 * - 原生 Agent 复用 llm_task；外部 CLI 复用 runtime_task + Runtime Node。
 */
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import { ensureEnterpriseSchema } from '../enterprise/schema.js';
import {
  cancelRuntimeTask,
  createRuntimeTask,
  listRuntimeEvents,
} from '../enterprise/runtime.js';
import { on } from './event-bus.js';
import {
  getCostBudgetConfig,
  loadModelPricingRaw,
  recordUsage,
  resolveModelPricing,
} from './usage-ledger.js';
import { resolveFirstModel } from './model-pools.js';
import { modelPriorityOrderSql } from './model-ranking.js';
import { insertSkillDraft } from './skill-draft-store.js';
import {
  addComment,
  createIssue,
  getIssueDetail,
  listNotifications,
  taskBoardEvents,
} from './task-board.js';
import {
  buildWorkcellPath,
  resolveWorkcellRoot,
} from './workcell-core.js';
import {
  allocateWorkcellRuntimeEnv,
  createWorkcellCheckpoint,
  defaultJobWorktreeBranch,
  ensureWorkcellSchema,
  getWorkcell,
  materializeWorkcell,
  reserveWorkcell,
  reviewPendingWorkcell,
  runWorktreeSetup,
  startWorkcellRun,
  updateWorkcellDetails,
  updateWorkcellStatus,
  type WorkcellRow,
} from './workcell-manager.js';
import {
  buildReviewContext,
  decideReject,
  isReviewGateEnabled,
  parseReviewResult,
  recordReview,
  resolveReviewerModel,
  type ReviewResult,
} from './code-review.js';
import { filterHardReadonlyTools, hardReadonlyPrompt } from '../hard-readonly-gate.js';
import { desktopWorkspaceRoot } from '../plugins/desktop-capability.js';
import {
  getExecutionProfile,
  hostedWorkspaceRootForUser,
  isHostedNetworkProfile,
} from '../execution-profile.js';
import type { TokenUsageDetail } from '@yan-zhi/shared';

export type AgentJobStatus = 'queued' | 'running' | 'awaiting_review' | 'completed' | 'failed' | 'canceled';
export type AgentRunStatus =
  | 'queued'
  | 'claimed'
  | 'preparing'
  | 'running'
  | 'waiting_input'
  | 'waiting_approval'
  | 'verifying'
  | 'succeeded'
  | 'failed'
  | 'canceled'
  | 'interrupted';

export type ExecutorKind = 'native' | 'cli';

const CLI_PROVIDER_IDS = new Set(['codex', 'claude', 'opencode']);
const ACTIVE_JOB_STATUSES: AgentJobStatus[] = ['queued', 'running', 'awaiting_review'];
const RETRYABLE_JOB_STATUSES: AgentJobStatus[] = ['awaiting_review', 'failed'];
const NATIVE_DIFF_LIMIT = 120_000;

interface NativeGitBaseline {
  repoRoot: string;
  workdir: string;
  branch: string | null;
  baseRevision: string | null;
}

let initialized = false;
let runtimeListenersReady = false;

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    const value = JSON.parse(raw);
    return value == null ? fallback : value as T;
  } catch {
    return fallback;
  }
}

function asStringArray(raw: unknown): string[] {
  return Array.isArray(raw)
    ? raw.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 50)
    : [];
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fallback;
}

function providerId(raw: unknown): string {
  const id = String(raw || '').trim().toLowerCase();
  return CLI_PROVIDER_IDS.has(id) ? id : '';
}

function runGit(
  args: string[],
  cwd: string,
  maxBuffer = 2 * 1024 * 1024,
  extraEnv: Record<string, string> = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      { cwd, encoding: 'utf8', windowsHide: true, timeout: 10_000, maxBuffer, env: { ...process.env, ...extraEnv } },
      (error, stdout) => {
        if (error) reject(error);
        else resolve(String(stdout || ''));
      },
    );
  });
}

async function captureNativeGitBaseline(job: AgentJob): Promise<NativeGitBaseline | null> {
  if (isHostedNetworkProfile(job.execution_profile)) return null;
  const workdir = String(job.input.workspaceDir || job.input.repoRoot || '').trim();
  if (!workdir) return null;
  try {
    const repoRoot = (await runGit(['rev-parse', '--show-toplevel'], workdir)).trim();
    if (!repoRoot) return null;
    const [branch, baseRevision] = await Promise.all([
      runGit(['rev-parse', '--abbrev-ref', 'HEAD'], repoRoot).catch(() => ''),
      runGit(['rev-parse', 'HEAD'], repoRoot).catch(() => ''),
    ]);
    return {
      repoRoot,
      workdir,
      branch: branch.trim() || null,
      baseRevision: baseRevision.trim() || null,
    };
  } catch {
    return null;
  }
}

async function collectNativeGitWorktree(baseline: NativeGitBaseline | null): Promise<Record<string, unknown> | null> {
  if (!baseline) return null;
  try {
    const revision = baseline.baseRevision || 'HEAD';
    const tempDir = mkdtempSync(join(tmpdir(), 'yz-native-diff-'));
    const tempEnv = { GIT_INDEX_FILE: join(tempDir, 'index') };
    let diff = '';
    let diffNames = '';
    try {
      await runGit(['read-tree', revision], baseline.workdir, 2 * 1024 * 1024, tempEnv).catch(() => '');
      await runGit(['add', '-A'], baseline.workdir, 2 * 1024 * 1024, tempEnv).catch(() => '');
      const [fullDiff, names] = await Promise.all([
        runGit(
          ['diff', '--cached', '--no-color', '--no-ext-diff', '--binary', '--full-index', revision, '--'],
          baseline.workdir,
          4 * 1024 * 1024,
          tempEnv,
        ).catch(() => ''),
        runGit(['diff', '--cached', '--name-only', revision, '--'], baseline.workdir, 2 * 1024 * 1024, tempEnv)
          .catch(() => ''),
      ]);
      diff = fullDiff;
      diffNames = names;
    } finally {
      try { rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
    const [status, head] = await Promise.all([
      runGit(['-c', 'core.quotepath=false', 'status', '--porcelain=v1', '--untracked-files=all'], baseline.workdir)
        .catch(() => ''),
      runGit(['rev-parse', 'HEAD'], baseline.workdir).catch(() => ''),
    ]);
    const statusFiles = status
      .split(/\r?\n/)
      .map((line) => line.slice(3).trim())
      .filter(Boolean)
      .map((line) => {
        const rename = line.match(/^.+?\s+->\s+(.+)$/);
        return rename ? rename[1].trim() : line;
      });
    const diffFiles = diffNames.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const changedFiles = [...new Set([...diffFiles, ...statusFiles])];
    if (!changedFiles.length && !diff.trim()) return null;
    return {
      repoRoot: baseline.repoRoot,
      workdir: baseline.workdir,
      branch: baseline.branch,
      baseRevision: baseline.baseRevision,
      headRevision: head.trim() || baseline.baseRevision,
      changedFiles,
      diff: diff.slice(0, NATIVE_DIFF_LIMIT),
      diffTruncated: diff.length > NATIVE_DIFF_LIMIT,
    };
  } catch {
    return null;
  }
}

export interface AgentRuntimeBinding {
  agent_id: string;
  user_id: string;
  executor_kind: ExecutorKind;
  runtime_node_id: string | null;
  provider: string | null;
  model: string | null;
  command_name: string | null;
  fixed_args: string[];
  concurrency_limit: number;
  work_root: string | null;
  permission_mode: 'read-only' | 'workspace-write';
  enabled: boolean;
  last_probe: Record<string, unknown> | null;
  updated_at: number;
}

export interface AgentJob {
  id: string;
  user_id: string;
  execution_profile: 'local_desktop' | 'hosted_network';
  workspace_id: string | null;
  space_id: string | null;
  title: string;
  instruction: string;
  acceptance: string[];
  assignee_kind: string;
  assignee_id: string;
  source_kind: string | null;
  source_id: string | null;
  status: AgentJobStatus;
  workcell_id: string | null;
  idempotency_key: string | null;
  pending_inputs: string[];
  input: Record<string, unknown>;
  accepted_by: string | null;
  accepted_at: number | null;
  review_reject_count: number;
  error_summary: string | null;
  created_by: string;
  created_at: number;
  updated_at: number;
}

export interface AgentRun {
  id: string;
  job_id: string;
  user_id: string;
  attempt: number;
  parent_run_id: string | null;
  executor_kind: ExecutorKind;
  agent_id: string;
  runtime_node_id: string | null;
  provider: string | null;
  model: string | null;
  llm_task_id: string | null;
  runtime_task_id: string | null;
  workcell_id: string | null;
  conversation_id: string | null;
  status: AgentRunStatus;
  lease_owner: string | null;
  lease_until: number | null;
  heartbeat_at: number | null;
  failure_code: string | null;
  error_summary: string | null;
  summary: string | null;
  result: unknown;
  input: Record<string, unknown>;
  started_at: number | null;
  ended_at: number | null;
  created_at: number;
  updated_at: number;
}

export class AgentJobError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'AgentJobError';
    this.status = status;
  }
}

export function ensureAgentJobSchema(): void {
  if (initialized) return;
  ensureEnterpriseSchema();
  ensureWorkcellSchema();
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_runtime_binding (
      agent_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      executor_kind TEXT NOT NULL DEFAULT 'native',
      runtime_node_id TEXT,
      provider TEXT,
      model TEXT,
      command_name TEXT,
      fixed_args_json TEXT NOT NULL DEFAULT '[]',
      concurrency_limit INTEGER NOT NULL DEFAULT 1,
      work_root TEXT,
      permission_mode TEXT NOT NULL DEFAULT 'workspace-write',
      enabled INTEGER NOT NULL DEFAULT 1,
      last_probe_json TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (agent_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_agent_runtime_binding_user ON agent_runtime_binding(user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS agent_job (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      execution_profile TEXT,
      workspace_id TEXT,
      space_id TEXT,
      title TEXT NOT NULL,
      instruction TEXT NOT NULL,
      acceptance_json TEXT NOT NULL DEFAULT '[]',
      assignee_kind TEXT NOT NULL DEFAULT 'agent',
      assignee_id TEXT NOT NULL,
      source_kind TEXT,
      source_id TEXT,
      status TEXT NOT NULL DEFAULT 'queued',
      workcell_id TEXT,
      idempotency_key TEXT,
      pending_inputs_json TEXT NOT NULL DEFAULT '[]',
      input_json TEXT NOT NULL DEFAULT '{}',
      accepted_by TEXT,
      accepted_at INTEGER,
      review_reject_count INTEGER NOT NULL DEFAULT 0,
      error_summary TEXT,
      created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_job_user ON agent_job(user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_agent_job_status ON agent_job(user_id, status, updated_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_job_idempotency
      ON agent_job(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_job_active_board_source
      ON agent_job(source_kind, source_id)
      WHERE source_kind = 'board_issue' AND status IN ('queued', 'running', 'awaiting_review');

    CREATE TABLE IF NOT EXISTS agent_run (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      attempt INTEGER NOT NULL DEFAULT 1,
      parent_run_id TEXT,
      executor_kind TEXT NOT NULL DEFAULT 'native',
      agent_id TEXT NOT NULL,
      runtime_node_id TEXT,
      provider TEXT,
      model TEXT,
      llm_task_id TEXT,
      runtime_task_id TEXT,
      workcell_id TEXT,
      conversation_id TEXT,
      status TEXT NOT NULL DEFAULT 'queued',
      lease_owner TEXT,
      lease_until INTEGER,
      heartbeat_at INTEGER,
      failure_code TEXT,
      error_summary TEXT,
      summary TEXT,
      result_json TEXT,
      input_json TEXT NOT NULL DEFAULT '{}',
      started_at INTEGER,
      ended_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_run_job ON agent_run(job_id, attempt ASC, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_agent_run_status ON agent_run(user_id, status, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_agent_run_runtime_task ON agent_run(runtime_task_id);
    CREATE INDEX IF NOT EXISTS idx_agent_run_llm_task ON agent_run(llm_task_id);

    CREATE TABLE IF NOT EXISTS work_link (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      left_kind TEXT NOT NULL,
      left_id TEXT NOT NULL,
      right_kind TEXT NOT NULL,
      right_id TEXT NOT NULL,
      relation TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE(left_kind, left_id, right_kind, right_id, relation)
    );
    CREATE INDEX IF NOT EXISTS idx_work_link_left ON work_link(left_kind, left_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_work_link_right ON work_link(right_kind, right_id, created_at DESC);
  `);
  const bindingPk = (db.prepare('PRAGMA table_info(agent_runtime_binding)').all() as Array<{
    name: string;
    pk: number;
  }>)
    .filter((column) => Number(column.pk) > 0)
    .sort((a, b) => Number(a.pk) - Number(b.pk))
    .map((column) => column.name);
  if (bindingPk.length === 1 && bindingPk[0] === 'agent_id') {
    db.transaction(() => {
      db.exec('ALTER TABLE agent_runtime_binding RENAME TO agent_runtime_binding_legacy');
      db.exec(`
        CREATE TABLE agent_runtime_binding (
          agent_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          executor_kind TEXT NOT NULL DEFAULT 'native',
          runtime_node_id TEXT,
          provider TEXT,
          model TEXT,
          command_name TEXT,
          fixed_args_json TEXT NOT NULL DEFAULT '[]',
          concurrency_limit INTEGER NOT NULL DEFAULT 1,
          work_root TEXT,
          permission_mode TEXT NOT NULL DEFAULT 'workspace-write',
          enabled INTEGER NOT NULL DEFAULT 1,
          last_probe_json TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (agent_id, user_id)
        );
        INSERT OR REPLACE INTO agent_runtime_binding
          (agent_id, user_id, executor_kind, runtime_node_id, provider, model, command_name,
           fixed_args_json, concurrency_limit, work_root, permission_mode, enabled,
           last_probe_json, created_at, updated_at)
        SELECT agent_id, user_id, executor_kind, runtime_node_id, provider, model, command_name,
               fixed_args_json, concurrency_limit, work_root, permission_mode, enabled,
               last_probe_json, created_at, updated_at
          FROM agent_runtime_binding_legacy;
        DROP TABLE agent_runtime_binding_legacy;
        CREATE INDEX IF NOT EXISTS idx_agent_runtime_binding_user
          ON agent_runtime_binding(user_id, updated_at DESC);
      `);
    })();
  }
  for (const sql of [
    'ALTER TABLE code_workcell ADD COLUMN runtime_node_id TEXT',
    'ALTER TABLE code_workcell ADD COLUMN execution_scope TEXT NOT NULL DEFAULT \'local\'',
    'ALTER TABLE code_workcell ADD COLUMN head_revision TEXT',
    'ALTER TABLE code_workcell ADD COLUMN diff_summary_json TEXT',
    'ALTER TABLE agent_job ADD COLUMN review_reject_count INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE agent_job ADD COLUMN execution_profile TEXT',
    'ALTER TABLE agent_job ADD COLUMN workcell_id TEXT',
  ]) {
    try { db.exec(sql); } catch { /* 已存在 */ }
  }
  registerRuntimeListeners();
  initialized = true;
}

function mapBinding(row: any): AgentRuntimeBinding {
  return {
    agent_id: String(row.agent_id),
    user_id: String(row.user_id),
    executor_kind: row.executor_kind === 'cli' ? 'cli' : 'native',
    runtime_node_id: row.runtime_node_id || null,
    provider: row.provider || null,
    model: row.model || null,
    command_name: row.command_name || null,
    fixed_args: parseJson<string[]>(row.fixed_args_json, []),
    concurrency_limit: clampInt(row.concurrency_limit, 1, 16, 1),
    work_root: row.work_root || null,
    permission_mode: row.permission_mode === 'read-only' ? 'read-only' : 'workspace-write',
    enabled: row.enabled !== 0,
    last_probe: parseJson<Record<string, unknown> | null>(row.last_probe_json, null),
    updated_at: Number(row.updated_at) || 0,
  };
}

function mapJob(row: any): AgentJob {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    execution_profile: row.execution_profile === 'hosted_network'
      || (row.execution_profile !== 'local_desktop' && isHostedNetworkProfile())
      ? 'hosted_network'
      : 'local_desktop',
    workspace_id: row.workspace_id || null,
    space_id: row.space_id || null,
    title: String(row.title || ''),
    instruction: String(row.instruction || ''),
    acceptance: parseJson<string[]>(row.acceptance_json, []),
    assignee_kind: String(row.assignee_kind || 'agent'),
    assignee_id: String(row.assignee_id || ''),
    source_kind: row.source_kind || null,
    source_id: row.source_id || null,
    status: String(row.status || 'queued') as AgentJobStatus,
    workcell_id: row.workcell_id || null,
    idempotency_key: row.idempotency_key || null,
    pending_inputs: parseJson<string[]>(row.pending_inputs_json, []),
    input: parseJson<Record<string, unknown>>(row.input_json, {}),
    accepted_by: row.accepted_by || null,
    accepted_at: row.accepted_at == null ? null : Number(row.accepted_at),
    review_reject_count: clampInt(row.review_reject_count, 0, 999, 0),
    error_summary: row.error_summary || null,
    created_by: String(row.created_by || row.user_id),
    created_at: Number(row.created_at) || 0,
    updated_at: Number(row.updated_at) || 0,
  };
}

function mapRun(row: any): AgentRun {
  return {
    id: String(row.id),
    job_id: String(row.job_id),
    user_id: String(row.user_id),
    attempt: clampInt(row.attempt, 1, 9999, 1),
    parent_run_id: row.parent_run_id || null,
    executor_kind: row.executor_kind === 'cli' ? 'cli' : 'native',
    agent_id: String(row.agent_id || ''),
    runtime_node_id: row.runtime_node_id || null,
    provider: row.provider || null,
    model: row.model || null,
    llm_task_id: row.llm_task_id || null,
    runtime_task_id: row.runtime_task_id || null,
    workcell_id: row.workcell_id || null,
    conversation_id: row.conversation_id || null,
    status: String(row.status || 'queued') as AgentRunStatus,
    lease_owner: row.lease_owner || null,
    lease_until: row.lease_until == null ? null : Number(row.lease_until),
    heartbeat_at: row.heartbeat_at == null ? null : Number(row.heartbeat_at),
    failure_code: row.failure_code || null,
    error_summary: row.error_summary || null,
    summary: row.summary || null,
    result: parseJson<unknown>(row.result_json, null),
    input: parseJson<Record<string, unknown>>(row.input_json, {}),
    started_at: row.started_at == null ? null : Number(row.started_at),
    ended_at: row.ended_at == null ? null : Number(row.ended_at),
    created_at: Number(row.created_at) || 0,
    updated_at: Number(row.updated_at) || 0,
  };
}

function getAgentRow(agentId: string, userId: string): any | null {
  return db.prepare(
    `SELECT * FROM agent
      WHERE id = ? AND (user_id = ? OR user_id IS NULL OR user_id = 'guest' OR is_public = 1)
      LIMIT 1`,
  ).get(agentId, userId) as any || null;
}

function requireAgent(agentId: string, userId: string): any {
  const agent = getAgentRow(agentId, userId);
  if (!agent) throw new AgentJobError(`Agent 不存在或无权使用：${agentId}`, 404);
  return agent;
}

export function getAgentRuntimeBinding(agentId: string, userId?: string): AgentRuntimeBinding | null {
  ensureAgentJobSchema();
  const row = userId
    ? db.prepare('SELECT * FROM agent_runtime_binding WHERE agent_id = ? AND user_id = ?').get(agentId, userId)
    : db.prepare('SELECT * FROM agent_runtime_binding WHERE agent_id = ?').get(agentId);
  return row ? mapBinding(row) : null;
}

export function setAgentRuntimeBinding(
  userId: string,
  agentId: string,
  input: Record<string, unknown>,
  workspaceId?: string | null,
): AgentRuntimeBinding {
  ensureAgentJobSchema();
  requireAgent(agentId, userId);
  const current = getAgentRuntimeBinding(agentId, userId);
  const executorKind: ExecutorKind = String(input.executorKind || input.executor_kind || current?.executor_kind || 'native') === 'cli'
    ? 'cli'
    : 'native';
  const provider = executorKind === 'cli' ? providerId(input.provider || current?.provider) : null;
  const runtimeNodeId = executorKind === 'cli'
    ? (String(input.runtimeNodeId || input.runtime_node_id || current?.runtime_node_id || '').trim() || null)
    : null;
  if (executorKind === 'cli') {
    if (!provider) throw new AgentJobError('CLI 执行方式必须选择支持的 provider（codex / claude / opencode）');
    if (!runtimeNodeId) throw new AgentJobError('CLI 执行方式必须绑定运行节点');
    const ws = String(workspaceId || '').trim();
    const node = ws
      ? db.prepare(
          `SELECT id FROM runtime_node
            WHERE id = ? AND (owner_user_id = ? OR (workspace_id = ? AND visibility = 'workspace'))`,
        ).get(runtimeNodeId, userId, ws)
      : db.prepare('SELECT id FROM runtime_node WHERE id = ? AND owner_user_id = ?').get(runtimeNodeId, userId);
    if (!node) throw new AgentJobError('运行节点不存在或无权使用', 404);
  }
  const fixedArgs = Array.isArray(input.fixedArgs)
    ? input.fixedArgs.map((item) => String(item)).filter(Boolean).slice(0, 40)
    : Array.isArray(input.fixed_args)
      ? input.fixed_args.map((item: unknown) => String(item)).filter(Boolean).slice(0, 40)
      : current?.fixed_args || [];
  const permissionMode = String(input.permissionMode || input.permission_mode || current?.permission_mode) === 'read-only'
    ? 'read-only'
    : 'workspace-write';
  const now = Date.now();
  db.prepare(
    `INSERT INTO agent_runtime_binding
      (agent_id, user_id, executor_kind, runtime_node_id, provider, model, command_name,
       fixed_args_json, concurrency_limit, work_root, permission_mode, enabled, last_probe_json,
       created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(agent_id, user_id) DO UPDATE SET
       user_id = excluded.user_id,
       executor_kind = excluded.executor_kind,
       runtime_node_id = excluded.runtime_node_id,
       provider = excluded.provider,
       model = excluded.model,
       command_name = excluded.command_name,
       fixed_args_json = excluded.fixed_args_json,
       concurrency_limit = excluded.concurrency_limit,
       work_root = excluded.work_root,
       permission_mode = excluded.permission_mode,
       enabled = excluded.enabled,
       last_probe_json = excluded.last_probe_json,
       updated_at = excluded.updated_at`,
  ).run(
    agentId,
    userId,
    executorKind,
    runtimeNodeId,
    provider || null,
    String(input.model || current?.model || '').trim() || null,
    String(input.commandName || input.command_name || current?.command_name || '').trim() || null,
    JSON.stringify(fixedArgs),
    clampInt(input.concurrencyLimit ?? input.concurrency_limit, 1, 16, current?.concurrency_limit || 1),
    String(input.workRoot || input.work_root || current?.work_root || '').trim() || null,
    permissionMode,
    input.enabled === false ? 0 : 1,
    JSON.stringify(input.lastProbe || current?.last_probe || null),
    current?.updated_at || now,
    now,
  );
  return getAgentRuntimeBinding(agentId, userId)!;
}

function linkWork(input: {
  userId: string;
  leftKind: string;
  leftId: string;
  rightKind: string;
  rightId: string;
  relation: string;
  createdBy?: string;
}): void {
  db.prepare(
    `INSERT OR IGNORE INTO work_link
      (id, user_id, left_kind, left_id, right_kind, right_id, relation, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    uuid(), input.userId, input.leftKind, input.leftId, input.rightKind, input.rightId,
    input.relation, input.createdBy || input.userId, Date.now(),
  );
}

function getJobRow(jobId: string, userId?: string): any | null {
  return (userId
    ? db.prepare('SELECT * FROM agent_job WHERE id = ? AND user_id = ?').get(jobId, userId)
    : db.prepare('SELECT * FROM agent_job WHERE id = ?').get(jobId)) as any || null;
}

function requireJob(jobId: string, userId?: string, workspaceId?: string | null): AgentJob {
  const row = workspaceId && userId
    ? db.prepare(
        'SELECT * FROM agent_job WHERE id = ? AND (user_id = ? OR workspace_id = ?)',
      ).get(jobId, userId, workspaceId)
    : getJobRow(jobId, userId);
  if (!row) throw new AgentJobError('AI 工作单不存在或无权访问', 404);
  return mapJob(row);
}

function getRunRow(runId: string): any | null {
  return db.prepare('SELECT * FROM agent_run WHERE id = ?').get(runId) as any || null;
}

function listRunRows(jobId: string): any[] {
  return db.prepare('SELECT * FROM agent_run WHERE job_id = ? ORDER BY attempt ASC, created_at ASC').all(jobId) as any[];
}

function latestRun(jobId: string): AgentRun | null {
  const row = db.prepare(
    'SELECT * FROM agent_run WHERE job_id = ? ORDER BY attempt DESC, created_at DESC LIMIT 1',
  ).get(jobId);
  return row ? mapRun(row) : null;
}

function resolveJobExecutor(
  userId: string,
  agentId: string,
  input: Record<string, unknown>,
): {
  executorKind: ExecutorKind;
  runtimeNodeId: string | null;
  provider: string | null;
  model: string | null;
  permissionMode: 'read-only' | 'workspace-write';
  concurrencyLimit: number;
  commandName: string | null;
  fixedArgs: string[];
} {
  const binding = getAgentRuntimeBinding(agentId, userId);
  const requestedKind = String(input.executorKind || input.executor_kind || '').trim();
  const executorKind: ExecutorKind = requestedKind
    ? (requestedKind === 'cli' ? 'cli' : 'native')
    : (binding?.executor_kind || 'native');
  const runtimeNodeId = executorKind === 'cli'
    ? (String(input.runtimeNodeId || input.runtime_node_id || binding?.runtime_node_id || '').trim() || null)
    : null;
  const provider = executorKind === 'cli' ? providerId(input.provider || binding?.provider) : null;
  if (executorKind === 'cli') {
    if (!provider) throw new AgentJobError('该 Agent 未绑定可用 CLI provider');
    if (!runtimeNodeId) throw new AgentJobError('该 Agent 未绑定运行节点');
    const ws = String(input.workspaceId || '').trim();
    const node = ws
      ? db.prepare(
          `SELECT id FROM runtime_node
            WHERE id = ? AND (owner_user_id = ? OR (workspace_id = ? AND visibility = 'workspace'))`,
        ).get(runtimeNodeId, userId, ws)
      : db.prepare('SELECT id FROM runtime_node WHERE id = ? AND owner_user_id = ?').get(runtimeNodeId, userId);
    if (!node) throw new AgentJobError('运行节点不存在或无权使用', 404);
  }
  return {
    executorKind,
    runtimeNodeId,
    provider: provider || null,
    model: String(input.model || input.modelId || binding?.model || '').trim() || null,
    permissionMode: String(input.permissionMode || binding?.permission_mode) === 'read-only' ? 'read-only' : 'workspace-write',
    concurrencyLimit: clampInt(input.concurrencyLimit, 1, 16, binding?.concurrency_limit || 1),
    commandName: binding?.command_name || null,
    fixedArgs: Array.isArray(input.fixedArgs)
      ? input.fixedArgs.map((item) => String(item)).filter(Boolean).slice(0, 40)
      : binding?.fixed_args || [],
  };
}

function normalizeJobRow(row: any): AgentJob {
  return mapJob(row);
}

export function listAgentJobs(
  userId: string,
  opts: { status?: string; limit?: number; workspaceId?: string | null } = {},
): Array<AgentJob & { latestRun: AgentRun | null; sourceLabel?: string | null }> {
  ensureAgentJobSchema();
  const limit = clampInt(opts.limit, 1, 200, 80);
  const status = String(opts.status || '').trim();
  const workspaceId = String(opts.workspaceId || '').trim();
  const scopeSql = workspaceId ? '(user_id = ? OR workspace_id = ?)' : 'user_id = ?';
  const scopeArgs = workspaceId ? [userId, workspaceId] : [userId];
  const rows = status
    ? db.prepare(
        `SELECT * FROM agent_job WHERE ${scopeSql} AND status = ? ORDER BY updated_at DESC LIMIT ?`,
      ).all(...scopeArgs, status, limit) as any[]
    : db.prepare(
        `SELECT * FROM agent_job WHERE ${scopeSql} ORDER BY updated_at DESC LIMIT ?`,
      ).all(...scopeArgs, limit) as any[];
  return rows.map((row) => {
    const job = normalizeJobRow(row);
    let sourceLabel: string | null = null;
    if (job.source_kind === 'board_issue' && job.source_id) {
      const src = db.prepare('SELECT identifier, title FROM board_issue WHERE id = ?').get(job.source_id) as any;
      sourceLabel = src ? `${src.identifier} · ${src.title}` : null;
    }
    return { ...job, latestRun: latestRun(job.id), sourceLabel };
  });
}

function deriveRunEvents(run: AgentRun): Array<{ seq: number; kind: string; payload: unknown; createdAt: number }> {
  if (run.runtime_task_id) {
    return listRuntimeEvents(run.runtime_task_id, 0, 1000).map((event) => ({
      seq: Number(event.seq) || 0,
      kind: String(event.kind || 'event'),
      payload: event.payload || {},
      createdAt: Number(event.created_at) || 0,
    }));
  }
  if (run.conversation_id) {
    try {
      const rows = db.prepare(
        `SELECT role, content, tool_calls_json, created_at
           FROM message WHERE conversation_id = ?
          ORDER BY created_at DESC LIMIT 120`,
      ).all(run.conversation_id) as any[];
      return rows.reverse().map((row, index) => ({
        seq: index + 1,
        kind: row.role === 'assistant' ? 'assistant.message' : 'user.message',
        payload: {
          text: String(row.content || '').slice(0, 12_000),
          ...(row.tool_calls_json ? { toolCalls: parseJson(row.tool_calls_json, []) } : {}),
        },
        createdAt: Number(row.created_at) || 0,
      }));
    } catch {
      return [];
    }
  }
  return [];
}

export function getAgentJobDetail(userId: string, jobId: string, workspaceId?: string | null) {
  ensureAgentJobSchema();
  const job = requireJob(jobId, userId, workspaceId);
  const runs = listRunRows(job.id).map((row) => {
    const run = mapRun(row);
    return { ...run, events: deriveRunEvents(run) };
  });
  const links = db.prepare(
    'SELECT left_kind, left_id, right_kind, right_id, relation, created_at FROM work_link WHERE (right_kind = ? AND right_id = ? OR left_kind = ? AND left_id = ?)',
  ).all('agent_job', job.id, 'agent_job', job.id) as any[];
  return { job, runs, links };
}

function stableWorkcellId(seed: string): string {
  const digest = createHash('sha256').update(seed).digest('hex').slice(0, 20);
  return `wc_${digest}`;
}

function resolveGitRootSync(dir: string): string | null {
  const candidate = String(dir || '').trim();
  if (!candidate || !existsSync(candidate)) return null;
  try {
    const root = execFileSync('git', ['-C', candidate, 'rev-parse', '--show-toplevel'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return root ? resolve(root) : null;
  } catch {
    return null;
  }
}

function resolveHeadSync(repoRoot: string): string | null {
  try {
    const sha = execFileSync('git', ['-C', repoRoot, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return sha || null;
  } catch {
    return null;
  }
}

function reserveRunWorkcell(
  job: AgentJob,
  runId: string,
  executor: ReturnType<typeof resolveJobExecutor>,
  freshWorktree = false,
): WorkcellRow | null {
  if (job.execution_profile === 'hosted_network') return null;
  const rawRepoRoot = String(job.input.repoRoot || '').trim();
  const localCandidate = String(job.input.workspaceDir || rawRepoRoot || '').trim();
  const isNative = executor.executorKind === 'native';

  if (!freshWorktree && job.workcell_id) {
    const existing = getWorkcell(job.workcell_id);
    const compatible = existing && (
      isNative
        ? existing.execution_scope === 'local'
        : existing.execution_scope === 'remote'
          && existing.runtime_node_id === executor.runtimeNodeId
    );
    if (compatible) return existing;
  }

  const repoRoot = isNative ? resolveGitRootSync(localCandidate) : (rawRepoRoot || null);
  if (!repoRoot) return null;

  const seed = !freshWorktree && !job.workcell_id
    ? `agent_job:${job.id}`
    : `agent_job:${job.id}:fresh:${runId}`;
  const id = stableWorkcellId(seed);
  const branch = defaultJobWorktreeBranch(id);
  const scope = isNative ? 'local' : 'remote';
  const plannedPath = isNative
    ? buildWorkcellPath(resolveWorkcellRoot(), id, basename(repoRoot) || 'repo')
    : '';
  const baseRevision = rawRepoRoot
    ? String(job.input.baseRevision || '').trim() || resolveHeadSync(repoRoot)
    : resolveHeadSync(repoRoot);
  const cell = reserveWorkcell({
    id,
    userId: job.user_id,
    taskId: job.id,
    agentJobId: job.id,
    repoRoot,
    worktreePath: plannedPath,
    branch,
    baseRevision,
    executorAgentId: job.assignee_id,
    runtimeNodeId: executor.runtimeNodeId,
    executionScope: scope,
  });
  updateJob(job.id, { workcell_id: cell.id });
  return cell;
}

function createRun(
  job: AgentJob,
  executor: ReturnType<typeof resolveJobExecutor>,
  extraInstruction = '',
  previousRun?: AgentRun | null,
  opts: { freshWorktree?: boolean } = {},
): AgentRun {
  const now = Date.now();
  const runId = uuid();
  const attempt = (db.prepare('SELECT COALESCE(MAX(attempt), 0) AS n FROM agent_run WHERE job_id = ?').get(job.id) as any).n + 1;
  const workcell = reserveRunWorkcell(job, runId, executor, opts.freshWorktree === true);
  const runInput = {
    ...job.input,
    extraInstruction: String(extraInstruction || '').trim(),
    agentConcurrencyLimit: executor.concurrencyLimit,
    permissionMode: executor.permissionMode,
    commandName: executor.commandName,
    fixedArgs: executor.fixedArgs,
    workcellId: workcell?.id || null,
    workcellKey: workcell?.id || null,
    baseRevision: workcell?.base_revision || job.input.baseRevision || null,
  };
  db.prepare(
    `INSERT INTO agent_run
      (id, job_id, user_id, attempt, parent_run_id, executor_kind, agent_id,
       runtime_node_id, provider, model, workcell_id, status, input_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?)`,
  ).run(
    runId, job.id, job.user_id, attempt, previousRun?.id || null, executor.executorKind, job.assignee_id,
    executor.runtimeNodeId, executor.provider, executor.model, workcell?.id || null,
    JSON.stringify(runInput), now, now,
  );
  return mapRun(getRunRow(runId)!);
}

function scheduleRun(job: AgentJob, run: AgentRun): void {
  if (run.executor_kind === 'native') {
    setImmediate(() => { void launchNativeRun(job.id, run.id); });
    return;
  }
  try {
    const runtimeEnv = run.workcell_id ? allocateWorkcellRuntimeEnv(run.workcell_id).env : {};
    const runtimeTask = createRuntimeTask(job.user_id, {
      nodeId: run.runtime_node_id!,
      conversationId: run.conversation_id,
      taskId: job.id,
      kind: 'agent_run',
      agentJobId: job.id,
      agentRunId: run.id,
      provider: run.provider,
      authorizedWorkspaceId: job.workspace_id || null,
      payload: {
        executionProfile: job.execution_profile,
        agentJobId: job.id,
        agentRunId: run.id,
        agentId: job.assignee_id,
        agentConcurrencyLimit: Number(run.input.agentConcurrencyLimit) || 1,
        provider: run.provider,
        commandName: run.input.commandName || null,
        fixedArgs: run.input.fixedArgs || [],
        model: run.model,
        permissionMode: run.input.permissionMode || 'workspace-write',
        title: job.title,
        instruction: job.instruction,
        acceptance: job.acceptance,
        repoRoot: run.input.repoRoot || job.input.repoRoot || null,
        workcellId: run.workcell_id || null,
        workcellKey: run.input.workcellKey || run.workcell_id || null,
        baseRevision: run.input.baseRevision || null,
        attempt: run.attempt,
        runSetup: job.input.runSetup === true,
        env: { ...runtimeEnv, ...(run.input.env || {}) },
        timeoutMs: run.input.timeoutMs || null,
      },
    });
    db.prepare('UPDATE agent_run SET runtime_task_id = ?, updated_at = ? WHERE id = ?').run(runtimeTask.id, Date.now(), run.id);
    if (run.workcell_id) {
      const cell = getWorkcell(run.workcell_id);
      if (cell?.status === 'requested') updateWorkcellStatus(cell.id, 'creating');
    }
  } catch (error) {
    failRun(job, run, String((error as Error)?.message || error), 'runtime_dispatch_failed');
  }
}

async function resolveNativeModel(job: AgentJob, agent: any): Promise<{ platformId: string; modelId: string }> {
  const explicitPlatform = String(job.input.platformId || '').trim();
  const explicitModel = String(job.input.modelId || '').trim();
  if (explicitPlatform && explicitModel) return { platformId: explicitPlatform, modelId: explicitModel };
  let platformId = String(agent.platform_id || '').trim();
  let modelId = String(agent.model_id || '').trim();
  if (!modelId) {
    const poolFirst = resolveFirstModel(db, { userId: job.user_id, agentId: job.assignee_id }, 'llm');
    if (poolFirst) {
      platformId = platformId || poolFirst.platformId;
      modelId = poolFirst.model.id;
    }
  }
  if (!platformId || !modelId) {
    const fallback = db.prepare(
      `SELECT m.id, m.platform_id
         FROM model m JOIN platform p ON p.id = m.platform_id
        WHERE m.user_id = ? AND m.enabled = 1 AND m.type = 'llm' AND m.visible = 1 AND p.llm_enabled = 1
        ORDER BY ${modelPriorityOrderSql('m')}, CASE WHEN m.is_default = 1 THEN 0 ELSE 1 END, m.created_at ASC LIMIT 1`,
    ).get(job.user_id) as any;
    if (fallback) {
      platformId = platformId || fallback.platform_id;
      modelId = modelId || fallback.id;
    }
  }
  if (!platformId || !modelId) {
    throw new AgentJobError('未找到可用模型，请先在「设置 → 模型平台」配置并启用模型');
  }
  return { platformId, modelId };
}

function buildInstructionForAgent(
  job: AgentJob,
  extraInstruction = '',
  runtimeEnv: Record<string, string> = {},
): string {
  const parts = [
    `【AI 工作单】${job.title}`,
    '',
    job.instruction,
  ];
  if (job.acceptance.length) {
    parts.push('', '【验收标准】', ...job.acceptance.map((item, index) => `${index + 1}. ${item}`));
  }
  if (extraInstruction.trim()) {
    parts.push('', '【本轮补充要求】', extraInstruction.trim());
  }
  parts.push(
    '',
    '【边界】只处理当前工作单；不要替人完成外部审批，不要 push、发布或执行不可逆外部操作。',
  );
  if (Object.keys(runtimeEnv).length) {
    parts.push(
      '',
      '【任务工作区环境】',
      ...Object.entries(runtimeEnv)
        .filter(([, value]) => value !== '')
        .map(([key, value]) => `- ${key}=${value}`),
      '自测、预览或启动临时服务时请使用以上工作区专用值；不要连接其他并行任务的端口或数据作用域。',
    );
  }
  return parts.join('\n');
}

export async function launchNativeRun(jobId: string, runId: string): Promise<void> {
  ensureAgentJobSchema();
  const job = requireJob(jobId);
  const run = mapRun(getRunRow(runId)!);
  if (job.status === 'canceled' || run.status === 'canceled') return;
  try {
    const agent = requireAgent(job.assignee_id, job.user_id);
    const model = await resolveNativeModel(job, agent);
    let gitBaseline = await captureNativeGitBaseline(job);
    const taskApi = await import('../llm-task-manager.js');
    const conversationId = uuid();
    const now = Date.now();
    const executionProfile = isHostedNetworkProfile(job.execution_profile)
      ? 'hosted_network'
      : 'local_desktop';
    const hosted = isHostedNetworkProfile(executionProfile);
    const workcellId = run.workcell_id || job.workcell_id;
    let workcell = workcellId ? getWorkcell(workcellId) : null;
    let runtimeEnv: Record<string, string> = {};
    if (workcell && workcell.execution_scope === 'local') {
      workcell = await materializeWorkcell(workcell.id);
      if (job.input.runSetup === true) await runWorktreeSetup(workcell.id);
      runtimeEnv = allocateWorkcellRuntimeEnv(workcell.id).env;
      workcell = startWorkcellRun(workcell.id);
      await createWorkcellCheckpoint(workcell.id, {
        runId: run.id,
        reason: `run_${run.attempt}_start`,
        userId: job.user_id,
      });
      gitBaseline = {
        repoRoot: workcell.repo_root,
        workdir: workcell.worktree_path,
        branch: workcell.branch,
        baseRevision: workcell.base_revision,
      };
    }
    const effectiveWorkspaceDir = workcell?.execution_scope === 'local'
      ? workcell.worktree_path
      : hosted
      ? (desktopWorkspaceRoot(job.user_id)
        || String(job.input.executionWorkspaceDir || '').trim()
        || hostedWorkspaceRootForUser(job.user_id))
      : (String(job.input.workspaceDir || job.input.repoRoot || '').trim() || undefined);
    db.prepare(
      `INSERT INTO conversation
        (id, user_id, title, agent_id, platform_id, model_id, space_id, mcp_servers_json,
         skill_ids_json, pinned, execution_profile, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '[]', '[]', 0, ?, ?, ?)`,
    ).run(
      conversationId, job.user_id, `AI：${job.title.slice(0, 80)}`, job.assignee_id,
      model.platformId, model.modelId, job.space_id, executionProfile, now, now,
    );
    if (workcell) {
      updateWorkcellDetails(workcell.id, {
        conversationId,
        headRevision: gitBaseline?.baseRevision || workcell.head_revision || null,
      });
    }
    const userContent = buildInstructionForAgent(
      job,
      String(run.input.extraInstruction || ''),
      runtimeEnv,
    );
    const systemPrompt = taskApi.buildSystemPromptForBackend(job.assignee_id, job.user_id, undefined, {
      conversationId,
      includeUiTools: false,
      userContent,
      ...(effectiveWorkspaceDir ? { workspaceDir: effectiveWorkspaceDir } : {}),
    } as any);
    const tools = taskApi.buildToolsForBackend(job.assignee_id, job.user_id, {
      conversationId,
      includeUiTools: false,
      userContent,
    });
    const modelParams = taskApi.loadAgentModelParams(job.assignee_id, job.user_id);
    db.prepare(
      `UPDATE agent_run
          SET conversation_id = ?, status = 'running', started_at = ?, lease_owner = ?, lease_until = ?,
              heartbeat_at = ?, updated_at = ?
        WHERE id = ?`,
    ).run(conversationId, now, `server:${process.pid}`, now + 120_000, now, now, run.id);
    db.prepare("UPDATE agent_job SET status = 'running', error_summary = NULL, updated_at = ? WHERE id = ?").run(now, job.id);
    const taskId = taskApi.createTask({
      conversationId,
      userId: job.user_id,
      platformId: model.platformId,
      modelId: model.modelId,
      agentId: job.assignee_id,
      userContent,
      systemPrompt,
      tools,
      options: {
        temperature: modelParams.temperature,
        maxTokens: modelParams.maxTokens,
        topP: modelParams.topP,
        reasoningEffort: modelParams.reasoningEffort,
      },
      maxSteps: modelParams.maxReActSteps || 500,
      includeUiTools: false,
      origin: 'agent_job',
      workspaceDir: effectiveWorkspaceDir,
      executionProfile,
    });
    db.prepare(
      'UPDATE agent_run SET llm_task_id = ?, model = ?, updated_at = ? WHERE id = ?',
    ).run(taskId, model.modelId, Date.now(), run.id);
    let unsubscribe: (() => void) | null = null;
    unsubscribe = taskApi.subscribe(taskId, 0, (event: any) => {
      if (event?.type === 'task:completed') {
        unsubscribe?.();
        const row = db.prepare(
          `SELECT content FROM message
            WHERE conversation_id = ? AND role = 'assistant'
            ORDER BY created_at DESC LIMIT 1`,
        ).get(conversationId) as any;
        const summary = String(row?.content || '任务已完成').slice(0, 12_000);
        void (async () => {
          const worktree = await collectNativeGitWorktree(gitBaseline);
          await finishRunSuccess(job.id, run.id, {
            summary,
            result: { summary, conversationId },
            ...(worktree ? { worktree } : {}),
          });
        })();
      } else if (event?.type === 'task:error' || event?.type === 'task:aborted') {
        unsubscribe?.();
        void failRun(
          job,
          mapRun(getRunRow(run.id) || { ...run }),
          String(event?.error || (event?.type === 'task:aborted' ? '用户取消' : '原生 Agent 执行失败')),
          event?.type === 'task:aborted' ? 'aborted' : 'agent_error',
        );
      }
    });
  } catch (error) {
    await failRun(job, run, String((error as Error)?.message || error), 'agent_error');
  }
}

function notifyJobUser(job: AgentJob, kind: 'ai_review' | 'ai_blocked' | 'ai_failed', title: string, body: string): void {
  try {
    listNotifications(job.user_id, { limit: 1 });
    const linkedIssue = job.source_kind === 'board_issue' ? job.source_id : null;
    db.prepare(
      'INSERT INTO board_notification (id, user_id, issue_id, kind, title, body, read_at, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)',
    ).run(uuid(), job.user_id, linkedIssue, kind, title.slice(0, 120), body.slice(0, 2000), Date.now());
    taskBoardEvents.emit('change', { projectId: '', issueId: linkedIssue || '' });
  } catch { /* 通知失败不影响任务终态 */ }
}

/**
 * 任务显式选择 auto_on_failure 时，在进入待审查后启动运行反馈环。
 * 反馈环自己的修复轮仍处于活动状态时会由服务端拒绝重复启动，因此这里不需要额外标记修复 Run。
 */
function scheduleAutoRunFeedback(job: AgentJob, workcellId: string | null): void {
  if (!workcellId || job.input.feedbackLoopMode !== 'auto_on_failure') return;
  const maxRounds = clampInt(job.input.feedbackLoopMaxRounds, 1, 3, 2);
  setImmediate(() => {
    void import('./run-feedback-loop.js')
      .then(({ startWorkcellFeedbackLoop }) => startWorkcellFeedbackLoop(
        job.user_id,
        workcellId,
        { mode: 'auto_on_failure', maxRounds },
        job.workspace_id,
      ))
      .catch(async (error: any) => {
        try {
          const { createLogger } = await import('./logger.js');
          createLogger('run-feedback').warn(`工作单 ${job.id} 自动反馈环未启动：${String(error?.message || error)}`);
        } catch { /* 日志失败不影响任务结果 */ }
      });
  });
}

function recordCliUsage(job: AgentJob, run: AgentRun, usage: TokenUsageDetail | null): void {
  if (!usage) return;
  const modelId = run.model || run.provider || 'external-cli';
  try {
    recordUsage({
      conversationId: run.conversation_id || '',
      taskId: run.llm_task_id || undefined,
      agentJobId: job.id,
      agentRunId: run.id,
      userId: job.user_id,
      platformId: `external_cli:${run.provider || 'unknown'}`,
      modelId,
      source: 'external_cli',
      detail: usage,
      pricing: resolveModelPricing(modelId, loadModelPricingRaw(job.user_id, undefined, modelId)),
      usdToCny: getCostBudgetConfig().usdToCny,
      estimated: usage.estimated === true,
    });
  } catch { /* 记账失败不影响任务结果 */ }
}

function recordRemoteWorkcell(
  job: AgentJob,
  run: AgentRun,
  worktree: any,
  opts: { reviewPending?: boolean } = {},
): string | null {
  if (!worktree || typeof worktree !== 'object') return null;
  const repoRoot = String(worktree.repoRoot || '').trim();
  const workdir = String(worktree.workdir || '').trim();
  if (!workdir) return null;
  const id = String(run.workcell_id || job.workcell_id || `wc_${run.id.replace(/-/g, '').slice(0, 18)}`);
  const now = Date.now();
  const existing = getWorkcell(id);
  const diffSummary = {
    changedFiles: worktree.changedFiles || [],
    diff: worktree.diff || '',
    diffTruncated: worktree.diffTruncated === true,
  };
  if (!existing) {
    db.prepare(
      `INSERT INTO code_workcell
        (id, user_id, conversation_id, task_id, agent_job_id, plan_item_id, goal_run_id, repo_root, worktree_path,
         branch, base_revision, executor_agent_id, status, verification_plan, last_error,
         runtime_node_id, execution_scope, head_revision, diff_summary_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, 'review_pending', NULL, NULL, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, job.user_id, run.conversation_id, job.id, job.id, repoRoot || workdir, workdir,
      worktree.branch || null, worktree.baseRevision || null, run.agent_id,
      run.runtime_node_id, run.runtime_node_id ? 'remote' : 'local',
      worktree.headRevision || null,
      JSON.stringify(diffSummary),
      now, now,
    );
  } else {
    updateWorkcellDetails(id, {
      conversationId: run.conversation_id,
      repoRoot: repoRoot || existing.repo_root,
      worktreePath: workdir,
      branch: worktree.branch || existing.branch,
      baseRevision: worktree.baseRevision || existing.base_revision,
      headRevision: worktree.headRevision || existing.head_revision,
      diffSummary,
      runtimeNodeId: run.runtime_node_id,
      executionScope: run.runtime_node_id ? 'remote' : 'local',
      executorAgentId: run.agent_id,
      lastError: opts.reviewPending === false ? existing.last_error : null,
    });
    if (opts.reviewPending !== false) {
      try { reviewPendingWorkcell(id); } catch { /* 保留证据链，不让状态补偿覆盖结果 */ }
    }
  }
  db.prepare(
    `INSERT INTO task_evidence
      (id, task_id, workcell_id, kind, label, status, ref, payload_json, digest, created_at)
     VALUES (?, ?, ?, 'diff', ?, 'passed', ?, ?, NULL, ?)`,
  ).run(
    uuid(),
    job.id,
    id,
    `第 ${run.attempt} 轮隔离改动 · ${Number((worktree.changedFiles || []).length) || 0} 个文件`,
    worktree.headRevision || worktree.baseRevision || workdir,
    JSON.stringify({
      runId: run.id,
      changedFiles: worktree.changedFiles || [],
      diffTruncated: worktree.diffTruncated === true,
    }),
    now,
  );
  return id;
}

function recordNodeWorkcellCheckpoint(
  job: AgentJob,
  run: AgentRun,
  payload: Record<string, unknown>,
): void {
  const workcellId = run.workcell_id || job.workcell_id;
  if (!workcellId) return;
  const worktree = payload.worktree && typeof payload.worktree === 'object'
    ? payload.worktree as Record<string, any>
    : null;
  const checkpoint = (worktree?.checkpoint && typeof worktree.checkpoint === 'object'
    ? worktree.checkpoint
    : payload.checkpoint) as Record<string, any> | null;
  const commitSha = String(checkpoint?.commitSha || checkpoint?.commit_sha || '').trim();
  if (!commitSha) return;
  const exists = db.prepare(
    'SELECT id FROM workcell_checkpoint WHERE workcell_id = ? AND run_id = ? AND commit_sha = ? LIMIT 1',
  ).get(workcellId, run.id, commitSha);
  if (exists) return;
  db.prepare(
    `INSERT INTO workcell_checkpoint
      (id, user_id, workcell_id, run_id, reason, commit_sha, head_revision, created_at)
     VALUES (?,?,?,?,?,?,?,?)`,
  ).run(
    `cp_${uuid().replace(/-/g, '').slice(0, 16)}`,
    job.user_id,
    workcellId,
    run.id,
    String(checkpoint?.reason || `run_${run.attempt}_start`).slice(0, 80),
    commitSha,
    String(checkpoint?.headRevision || worktree?.headRevision || '').trim() || null,
    Date.now(),
  );
}

function findBoardIssueForJob(job: AgentJob): string | null {
  if (job.source_kind === 'board_issue' && job.source_id) return job.source_id;
  const row = db.prepare(
    `SELECT left_id FROM work_link
      WHERE left_kind = 'board_issue' AND right_kind = 'agent_job' AND right_id = ? AND relation = 'delegated_to'
      LIMIT 1`,
  ).get(job.id) as any;
  return row?.left_id || null;
}

function notifyBoardLink(job: AgentJob): void {
  const issueId = findBoardIssueForJob(job);
  if (issueId) taskBoardEvents.emit('change', { projectId: '', issueId });
}

function resultComment(job: AgentJob, run: AgentRun, payload: Record<string, unknown>): string {
  const lines = [
    `**AI 代办结果** · ${job.title}`,
    '',
    `- 工作单：\`${job.id}\``,
    `- 执行：第 ${run.attempt} 次（\`${run.id}\`）`,
    `- Agent：\`${job.assignee_id}\``,
    `- 执行方式：${run.executor_kind}${run.provider ? ` · ${run.provider}` : ''}`,
  ];
  if (run.workcell_id) lines.push(`- 隔离区：\`${run.workcell_id}\``);
  const summary = String(payload.summary || run.summary || '').trim();
  if (summary) lines.push('', '### 结果摘要', summary);
  const worktree = payload.worktree && typeof payload.worktree === 'object' ? payload.worktree as any : null;
  const changedFiles = Array.isArray(worktree?.changedFiles) ? worktree.changedFiles as string[] : [];
  if (changedFiles.length) {
    lines.push('', '### 改动文件', ...changedFiles.slice(0, 50).map((file) => `- \`${file}\``));
    if (changedFiles.length > 50) lines.push(`- 其余 ${changedFiles.length - 50} 个文件请在执行详情查看`);
  }
  const usage = payload.usage && typeof payload.usage === 'object' ? payload.usage as any : null;
  if (usage) {
    lines.push(
      '',
      '### 用量',
      `- 输入 token：${Number(usage.inputTokens || 0)}`,
      `- 输出 token：${Number(usage.outputTokens || 0)}`,
      `- 缓存读取：${Number(usage.cacheReadTokens || 0)}`,
      '- 费用：外部 CLI 若未返回结算数据，不折算为人民币',
    );
  }
  const review = payload.review && typeof payload.review === 'object' ? payload.review as any : null;
  if (review) {
    lines.push('', '### 独立审查');
    if (review.needsHuman) {
      lines.push(`- 结论：转人工（${String(review.reason || '需要人工复核')}）`);
    } else {
      lines.push(`- 结论：${review.status === 'passed' ? '通过' : '存在阻断项'}`);
    }
    if (Array.isArray(review.blockingFindings) && review.blockingFindings.length) {
      lines.push(`- 阻断项：${review.blockingFindings.length} 条`);
      for (const finding of review.blockingFindings.slice(0, 6)) {
        lines.push(`  - ${finding.file || '证据缺口'}${finding.line ? `:${finding.line}` : ''} · ${finding.title || finding.reason}`);
      }
    }
    if (Array.isArray(review.missingTests) && review.missingTests.length) {
      lines.push(`- 缺失测试：${review.missingTests.slice(0, 4).join('；')}`);
    }
    if (Array.isArray(review.evidenceGaps) && review.evidenceGaps.length) {
      lines.push(`- 证据缺口：${review.evidenceGaps.slice(0, 4).join('；')}`);
    }
  }
  lines.push('', '结果仅供验收，**不会自动把本任务标成完成**。请由负责人确认后决定采纳、打回继续修改或取消代办。');
  return lines.join('\n');
}

function postResultToBoardIssue(job: AgentJob, run: AgentRun, payload: Record<string, unknown>): void {
  const issueId = findBoardIssueForJob(job);
  if (!issueId) return;
  try {
    addComment(job.user_id, issueId, {
      kind: 'agent_result',
      authorKind: 'agent',
      body: resultComment(job, run, payload),
    });
  } catch { /* 人员任务被删或权限变化时保留 AI 结果 */ }
}

const CODE_REVIEWER_AGENT_ID = 'a_builtin_code_reviewer_agent';

function formatReviewFeedback(result: ReviewResult, round: number): string {
  const lines = [
    `【第 ${round} 轮独立审查反馈：修复以下问题后重新交付，不要改动无关行为】`,
  ];
  for (const finding of result.blockingFindings.slice(0, 12)) {
    lines.push(
      `- 阻断：${finding.title}${finding.file ? `（${finding.file}${finding.line ? `:${finding.line}` : ''}）` : ''} —— ${finding.reason}`,
    );
  }
  for (const gap of result.evidenceGaps.slice(0, 6)) lines.push(`- 证据缺口：${gap}`);
  for (const test of result.missingTests.slice(0, 6)) lines.push(`- 缺失测试：${test}`);
  return lines.join('\n');
}

async function runOptionalReview(
  job: AgentJob,
  run: AgentRun,
  payload: Record<string, unknown>,
  workcellId: string | null,
): Promise<
  | { action: 'skip' }
  | { action: 'passed'; result: ReviewResult }
  | { action: 'reject'; result: ReviewResult; feedback: string; reason: string }
  | { action: 'needs_human'; result: ReviewResult; reason: string }
> {
  if (!isReviewGateEnabled() || !workcellId) return { action: 'skip' };
  const worktree = payload.worktree && typeof payload.worktree === 'object'
    ? payload.worktree as Record<string, any>
    : null;
  const changedFiles = Array.isArray(worktree?.changedFiles) ? worktree.changedFiles as string[] : [];
  const diff = String(worktree?.diff || '');
  if (!worktree || (!changedFiles.length && !diff.trim())) return { action: 'skip' };

  try {
    const reviewerAgent = getAgentRow(CODE_REVIEWER_AGENT_ID, job.user_id);
    if (!reviewerAgent) {
      const result: ReviewResult = {
        status: 'blocked',
        blockingFindings: [],
        nonBlockingFindings: [],
        missingTests: [],
        evidenceGaps: ['独立审查员 Agent 不存在，无法完成自动审查'],
      };
      return { action: 'needs_human', result, reason: result.evidenceGaps[0] };
    }
    const configured = resolveReviewerModel();
    let platformId = configured.platformId || '';
    let modelId = configured.modelId || '';
    if (!platformId || !modelId) {
      const resolved = await resolveNativeModel({ ...job, assignee_id: CODE_REVIEWER_AGENT_ID }, reviewerAgent);
      platformId = platformId || resolved.platformId;
      modelId = modelId || resolved.modelId;
    }

    const taskApi = await import('../llm-task-manager.js');
    const conversationId = uuid();
    const now = Date.now();
    const executionProfile = isHostedNetworkProfile(job.execution_profile)
      ? 'hosted_network'
      : 'local_desktop';
    db.prepare(
      `INSERT INTO conversation
        (id, user_id, title, agent_id, platform_id, model_id, space_id, mcp_servers_json,
         skill_ids_json, pinned, execution_profile, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '[]', '[]', 0, ?, ?, ?)`,
    ).run(
      conversationId, job.user_id, `AI 审查：${job.title.slice(0, 72)}`, CODE_REVIEWER_AGENT_ID,
      platformId, modelId, job.space_id, executionProfile, now, now,
    );
    const context = buildReviewContext({
      requirement: `${job.title}\n${job.instruction}`,
      baseRevision: worktree.baseRevision || null,
      branch: worktree.branch || null,
      diff,
      changedFiles,
      verificationSummary: String(payload.summary || run.summary || '').slice(0, 8000),
    });
    const systemPrompt = taskApi.buildSystemPromptForBackend(CODE_REVIEWER_AGENT_ID, job.user_id, undefined, {
      conversationId,
      includeUiTools: false,
      userContent: context,
    });
    const tools = filterHardReadonlyTools('code_reviewer', taskApi.buildToolsForBackend(CODE_REVIEWER_AGENT_ID, job.user_id, {
      conversationId,
      includeUiTools: false,
      userContent: context,
    }));
    const modelParams = taskApi.loadAgentModelParams(CODE_REVIEWER_AGENT_ID, job.user_id);
    const taskId = taskApi.createTask({
      conversationId,
      userId: job.user_id,
      platformId,
      modelId,
      agentId: CODE_REVIEWER_AGENT_ID,
      userContent: context,
      systemPrompt: `${systemPrompt}\n\n${hardReadonlyPrompt('code_reviewer')}`,
      tools,
      executionProfile,
      options: {
        temperature: modelParams.temperature,
        maxTokens: modelParams.maxTokens,
        topP: modelParams.topP,
        reasoningEffort: modelParams.reasoningEffort,
      },
      maxSteps: 120,
      includeUiTools: false,
      origin: 'agent_job_review',
    });
    const raw = await new Promise<string>((resolve, reject) => {
      let done = false;
      let unsub: (() => void) | null = null;
      const finish = (fn: () => void) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        unsub?.();
        fn();
      };
      const timer = setTimeout(() => {
        void Promise.resolve(taskApi.abortTask(taskId)).catch(() => {});
        finish(() => reject(new Error('独立审查超时')));
      }, 10 * 60_000);
      unsub = taskApi.subscribe(taskId, 0, (event: any) => {
        if (event?.type === 'task:completed') {
          finish(() => {
            const row = db.prepare(
              `SELECT content FROM message
                WHERE conversation_id = ? AND role = 'assistant'
                ORDER BY created_at DESC LIMIT 1`,
            ).get(conversationId) as any;
            resolve(String(row?.content || ''));
          });
        } else if (event?.type === 'task:error' || event?.type === 'task:aborted') {
          finish(() => reject(new Error(String(event?.error || '独立审查失败'))));
        }
      });
    });
    const result = parseReviewResult(raw);
    const review = recordReview({
      workcellId,
      revision: worktree.headRevision || worktree.baseRevision || null,
      reviewerAgentId: CODE_REVIEWER_AGENT_ID,
      result,
    });
    db.prepare(
      `INSERT INTO task_evidence
        (id, task_id, workcell_id, kind, label, status, ref, payload_json, digest, created_at)
       VALUES (?, ?, ?, 'review', '独立代码审查', ?, ?, ?, NULL, ?)`,
    ).run(
      uuid(),
      job.id,
      workcellId,
      result.status === 'passed' ? 'passed' : 'failed',
      review.id,
      JSON.stringify(result).slice(0, 8000),
      Date.now(),
    );
    const decision = decideReject({ result, rejectCount: job.review_reject_count });
    if (decision.shouldReject) {
      return {
        action: 'reject',
        result,
        feedback: formatReviewFeedback(result, decision.nextRound),
        reason: decision.reason,
      };
    }
    if (decision.needsHuman) {
      return { action: 'needs_human', result, reason: decision.reason };
    }
    return { action: 'passed', result };
  } catch (error) {
    const result: ReviewResult = {
      status: 'blocked',
      blockingFindings: [],
      nonBlockingFindings: [],
      missingTests: [],
      evidenceGaps: [`自动审查执行失败：${String((error as Error)?.message || error).slice(0, 500)}`],
    };
    return { action: 'needs_human', result, reason: result.evidenceGaps[0] };
  }
}

function updateJob(
  jobId: string,
  fields: Partial<Pick<AgentJob, 'status' | 'workcell_id' | 'error_summary' | 'accepted_by' | 'accepted_at' | 'pending_inputs' | 'review_reject_count'>>,
): void {
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (fields.status !== undefined) { sets.push('status = ?'); vals.push(fields.status); }
  if (fields.error_summary !== undefined) { sets.push('error_summary = ?'); vals.push(fields.error_summary); }
  if (fields.accepted_by !== undefined) { sets.push('accepted_by = ?'); vals.push(fields.accepted_by); }
  if (fields.accepted_at !== undefined) { sets.push('accepted_at = ?'); vals.push(fields.accepted_at); }
  if (fields.review_reject_count !== undefined) {
    sets.push('review_reject_count = ?');
    vals.push(Math.max(0, Math.floor(Number(fields.review_reject_count) || 0)));
  }
  if (fields.workcell_id !== undefined) {
    sets.push('workcell_id = ?');
    vals.push(fields.workcell_id);
  }
  if (fields.pending_inputs !== undefined) {
    sets.push('pending_inputs_json = ?');
    vals.push(JSON.stringify(fields.pending_inputs || []));
  }
  sets.push('updated_at = ?');
  vals.push(Date.now(), jobId);
  db.prepare(`UPDATE agent_job SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
}

async function finishRunSuccess(jobId: string, runId: string, payload: Record<string, unknown>): Promise<void> {
  ensureAgentJobSchema();
  const job = requireJob(jobId);
  const run = mapRun(getRunRow(runId)!);
  if (run.status === 'canceled' || job.status === 'canceled') return;
  const now = Date.now();
  const reservedWorkcellId = run.workcell_id || job.workcell_id;
  const workcellId = recordRemoteWorkcell(job, run, payload.worktree) || reservedWorkcellId;
  if (reservedWorkcellId && !payload.worktree) {
    try { reviewPendingWorkcell(reservedWorkcellId); } catch { /* 保留完成结果 */ }
  }
  recordNodeWorkcellCheckpoint(job, run, payload);
  const summary = String(payload.summary || '').trim().slice(0, 12_000);
  const result: Record<string, unknown> = { ...payload, workcellId };
  db.prepare(
    `UPDATE agent_run
        SET status = 'succeeded', summary = ?, result_json = ?, workcell_id = COALESCE(?, workcell_id),
            lease_owner = NULL, lease_until = NULL, error_summary = NULL, ended_at = ?, updated_at = ?
      WHERE id = ?`,
  ).run(summary, JSON.stringify(result), workcellId, now, now, run.id);
  const refreshedRun = mapRun(getRunRow(run.id)!);
  const usage = payload.usage && typeof payload.usage === 'object'
    ? payload.usage as TokenUsageDetail
    : null;
  if (usage) recordCliUsage(job, refreshedRun, usage);

  const review = await runOptionalReview(job, refreshedRun, payload, workcellId);
  if (review.action === 'reject') {
    result.review = {
      status: review.result.status,
      blockingFindings: review.result.blockingFindings,
      nonBlockingFindings: review.result.nonBlockingFindings,
      missingTests: review.result.missingTests,
      evidenceGaps: review.result.evidenceGaps,
    };
    db.prepare('UPDATE agent_run SET result_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(result), Date.now(), refreshedRun.id);
    updateJob(job.id, {
      status: 'queued',
      review_reject_count: job.review_reject_count + 1,
      error_summary: null,
    });
    const next = createRun(
      requireJob(job.id),
      resolveJobExecutor(job.user_id, job.assignee_id, job.input),
      review.feedback,
      refreshedRun,
    );
    scheduleRun(requireJob(job.id), next);
    return;
  }
  if (review.action === 'passed') {
    result.review = {
      status: review.result.status,
      blockingFindings: review.result.blockingFindings,
      nonBlockingFindings: review.result.nonBlockingFindings,
      missingTests: review.result.missingTests,
      evidenceGaps: review.result.evidenceGaps,
    };
  } else if (review.action === 'needs_human') {
    result.review = {
      status: review.result.status,
      blockingFindings: review.result.blockingFindings,
      nonBlockingFindings: review.result.nonBlockingFindings,
      missingTests: review.result.missingTests,
      evidenceGaps: review.result.evidenceGaps,
      needsHuman: true,
      reason: review.reason,
    };
  }
  if (review.action !== 'skip') {
    db.prepare('UPDATE agent_run SET result_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(result), Date.now(), refreshedRun.id);
  }

  const pending = job.pending_inputs.map((item) => String(item || '').trim()).filter(Boolean);
  if (pending.length) {
    updateJob(job.id, { status: 'queued', pending_inputs: [] });
    const next = createRun(job, resolveJobExecutor(job.user_id, job.assignee_id, job.input), pending.join('\n\n'), refreshedRun);
    scheduleRun(requireJob(job.id), next);
    return;
  }

  updateJob(job.id, {
    status: 'awaiting_review',
    error_summary: review.action === 'needs_human' ? review.reason.slice(0, 4000) : null,
  });
  postResultToBoardIssue(job, refreshedRun, result);
  notifyJobUser(job, 'ai_review', `AI 待验收：${job.title}`, 'AI 已完成本次执行，请查看结果并决定采纳或打回。');
  scheduleAutoRunFeedback(requireJob(job.id), workcellId);
}

async function failRun(
  job: AgentJob,
  run: AgentRun,
  message: string,
  code = 'agent_error',
  payload: Record<string, unknown> | null = null,
): Promise<void> {
  ensureAgentJobSchema();
  const now = Date.now();
  const current = mapRun(getRunRow(run.id) || { ...run });
  if (current.status === 'canceled') return;
  const canceled = code === 'aborted' || code === 'manual_cancel';
  const workcellId = payload?.worktree
    ? recordRemoteWorkcell(job, current, payload.worktree, { reviewPending: false })
    : null;
  const summary = String(payload?.summary || '').trim().slice(0, 12_000) || null;
  db.prepare(
    `UPDATE agent_run
        SET status = ?, failure_code = ?, error_summary = ?,
            result_json = COALESCE(?, result_json), summary = COALESCE(?, summary),
            workcell_id = COALESCE(?, workcell_id), lease_owner = NULL, lease_until = NULL,
            ended_at = ?, updated_at = ?
      WHERE id = ?`,
  ).run(
    canceled ? 'canceled' : 'failed',
    code.slice(0, 80),
    message.slice(0, 4000),
    payload ? JSON.stringify({ ...payload, workcellId }) : null,
    summary,
    workcellId,
    now,
    now,
    current.id,
  );
  if (payload?.usage && typeof payload.usage === 'object') {
    recordCliUsage(job, current, payload.usage as TokenUsageDetail);
  }
  const failedWorkcellId = workcellId || current.workcell_id || job.workcell_id;
  if (failedWorkcellId) {
    try { updateWorkcellStatus(failedWorkcellId, 'failed', { lastError: message.slice(0, 2000) }); }
    catch { /* 工作区可能尚在准备或已被清理 */ }
  }
  const freshJob = getJobRow(job.id);
  if (!freshJob || freshJob.status === 'canceled') return;
  updateJob(job.id, { status: canceled ? 'canceled' : 'failed', error_summary: message.slice(0, 4000) });
  if (!canceled) {
    postResultToBoardIssue(job, { ...current, status: 'failed', error_summary: message.slice(0, 4000) }, {
      ...(payload || {}),
      summary: `执行失败：${message}${payload?.summary ? `\n\n${String(payload.summary)}` : ''}`,
    });
    notifyJobUser(job, 'ai_failed', `AI 执行失败：${job.title}`, message);
  }
}

function registerRuntimeListeners(): void {
  if (runtimeListenersReady) return;
  runtimeListenersReady = true;
  on('runtime.task.state', (payload) => {
    const data = payload && typeof payload === 'object' ? payload as Record<string, any> : {};
    const taskId = String(data.taskId || '');
    if (!taskId) return;
    const runRow = db.prepare('SELECT * FROM agent_run WHERE runtime_task_id = ?').get(taskId) as any;
    if (!runRow) return;
    const now = Date.now();
    if (data.state === 'running') {
      db.prepare(
        "UPDATE agent_run SET status = 'running', started_at = COALESCE(started_at, ?), lease_owner = ?, lease_until = ?, heartbeat_at = ?, updated_at = ? WHERE id = ?",
      ).run(now, String(data.task?.lease_owner || data.task?.node_id || 'runtime-node'), now + 60_000, now, now, runRow.id);
      db.prepare("UPDATE agent_job SET status = 'running', updated_at = ? WHERE id = ? AND status <> 'canceled'")
        .run(now, runRow.job_id);
      if (runRow.workcell_id) {
        try { startWorkcellRun(String(runRow.workcell_id)); } catch { /* 节点事件不应中断主链 */ }
      }
    }
  });
  on('runtime.task.events', (payload) => {
    const data = payload && typeof payload === 'object' ? payload as Record<string, any> : {};
    const events = Array.isArray(data.events) ? data.events as any[] : [];
    for (const event of events) {
      if (event?.kind === 'question.asked') {
        const runRow = db.prepare('SELECT * FROM agent_run WHERE runtime_task_id = ?').get(String(data.taskId || '')) as any;
        if (runRow) {
          db.prepare("UPDATE agent_run SET status = 'waiting_input', updated_at = ? WHERE id = ?").run(Date.now(), runRow.id);
          const jobRow = getJobRow(runRow.job_id);
          if (jobRow) notifyJobUser(mapJob(jobRow), 'ai_blocked', `AI 等待你处理：${jobRow.title}`, '执行遇到需要人工确认的问题，请打开 AI 执行详情。');
        }
      }
    }
  });
  on('runtime.task.completed', (payload) => {
    const data = payload && typeof payload === 'object' ? payload as Record<string, any> : {};
    const taskId = String(data.taskId || '');
    if (!taskId) return;
    const runRow = db.prepare('SELECT * FROM agent_run WHERE runtime_task_id = ?').get(taskId) as any;
    if (!runRow) return;
    const jobRow = getJobRow(runRow.job_id);
    if (!jobRow) return;
    const job = mapJob(jobRow);
    if (data.state === 'completed') {
      const result = data.input?.result && typeof data.input.result === 'object' ? data.input.result : (data.task?.result || {});
      void finishRunSuccess(job.id, runRow.id, result);
    } else if (data.state === 'cancelled') {
      void failRun(job, mapRun(runRow), String(data.input?.error || '用户取消'), 'manual_cancel');
    } else {
      const result = data.input?.result && typeof data.input.result === 'object'
        ? data.input.result as Record<string, unknown>
        : (data.task?.result && typeof data.task.result === 'object' ? data.task.result as Record<string, unknown> : null);
      void failRun(
        job,
        mapRun(runRow),
        String(data.input?.error || data.task?.error || '运行节点执行失败'),
        String(data.task?.failure_reason || 'agent_error'),
        result,
      );
    }
  });
}

export function createAgentJob(userId: string, input: Record<string, unknown>): { job: AgentJob; run: AgentRun; created: boolean } {
  ensureAgentJobSchema();
  const title = String(input.title || '').trim();
  const instruction = String(input.instruction || '').trim();
  const agentId = String(input.agentId || input.agent_id || '').trim();
  if (!title) throw new AgentJobError('AI 工作单标题不能为空');
  if (!instruction) throw new AgentJobError('AI 工作单说明不能为空');
  if (!agentId) throw new AgentJobError('必须选择执行 Agent');
  requireAgent(agentId, userId);
  const idempotencyKey = String(input.idempotencyKey || '').trim() || null;
  const sourceKind = String(input.sourceKind || '').trim() || null;
  const sourceId = String(input.sourceId || '').trim() || null;

  if (sourceKind === 'board_issue' && sourceId) {
    const existing = db.prepare(
      `SELECT j.* FROM agent_job j
         JOIN work_link l ON l.right_kind = 'agent_job' AND l.right_id = j.id
        WHERE l.left_kind = 'board_issue' AND l.left_id = ? AND l.relation = 'delegated_to'
          AND j.user_id = ? AND j.status IN ('queued', 'running', 'awaiting_review')
        ORDER BY j.created_at DESC LIMIT 1`,
    ).get(sourceId, userId) as any;
    if (existing) {
      const job = mapJob(existing);
      return { job, run: latestRun(job.id)!, created: false };
    }
  } else if (idempotencyKey) {
    const existing = db.prepare('SELECT * FROM agent_job WHERE user_id = ? AND idempotency_key = ?').get(userId, idempotencyKey) as any;
    if (existing) {
      const job = mapJob(existing);
      return { job, run: latestRun(job.id)!, created: false };
    }
  }

  const executor = resolveJobExecutor(userId, agentId, input);
  const now = Date.now();
  const jobId = uuid();
  const deploymentProfile = getExecutionProfile();
  const requestedProfile = String(input.executionProfile || '').trim();
  const executionProfile = isHostedNetworkProfile(deploymentProfile)
    || requestedProfile === 'hosted_network'
    ? 'hosted_network'
    : 'local_desktop';
  const feedbackPolicy = input.feedbackLoop && typeof input.feedbackLoop === 'object'
    ? input.feedbackLoop as Record<string, unknown>
    : {};
  const requestedFeedbackMode = String(input.feedbackLoopMode || feedbackPolicy.mode || '').trim();
  const feedbackLoopMode = requestedFeedbackMode === 'auto_on_failure' ? 'auto_on_failure' : null;
  const feedbackLoopMaxRoundsRaw = input.feedbackLoopMaxRounds ?? feedbackPolicy.maxRounds;
  const feedbackLoopMaxRounds = feedbackLoopMode
    ? clampInt(feedbackLoopMaxRoundsRaw, 1, 3, 2)
    : null;
  const inputRecord: Record<string, unknown> = {
    workspaceId: String(input.workspaceId || '').trim() || null,
    executionProfile,
    executionWorkspaceDir: executionProfile === 'hosted_network'
      ? (String(input.workspaceDir || input.workspace_dir || '').trim() || null)
      : null,
    executorKind: executor.executorKind,
    runtimeNodeId: executor.runtimeNodeId,
    provider: executor.provider,
    repoRoot: String(input.repoRoot || '').trim() || null,
    workspaceDir: String(input.workspaceDir || input.workspace_dir || '').trim() || null,
    permissionMode: executor.permissionMode,
    platformId: String(input.platformId || '').trim() || null,
    modelId: String(input.modelId || '').trim() || null,
    timeoutMs: input.timeoutMs == null ? null : clampInt(input.timeoutMs, 30_000, 4 * 60 * 60_000, 30 * 60_000),
    env: input.env && typeof input.env === 'object' ? input.env : {},
    commandName: executor.commandName,
    agentConcurrencyLimit: executor.concurrencyLimit,
    runSetup: input.runSetup === true,
    feedbackLoopMode,
    feedbackLoopMaxRounds,
  };
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO agent_job
        (id, user_id, execution_profile, workspace_id, space_id, title, instruction, acceptance_json, assignee_kind,
         assignee_id, source_kind, source_id, status, idempotency_key, pending_inputs_json, input_json,
         created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'agent', ?, ?, ?, 'queued', ?, '[]', ?, ?, ?, ?)`,
    ).run(
      jobId, userId, executionProfile,
      String(input.workspaceId || '').trim() || null, String(input.spaceId || '').trim() || null,
      title, instruction, JSON.stringify(asStringArray(input.acceptance)), agentId,
      sourceKind, sourceId, idempotencyKey, JSON.stringify(inputRecord), userId, now, now,
    );
    if (sourceKind && sourceId) {
      linkWork({
        userId,
        leftKind: sourceKind,
        leftId: sourceId,
        rightKind: 'agent_job',
        rightId: jobId,
        relation: sourceKind === 'board_issue' ? 'delegated_to' : 'created_from',
        createdBy: userId,
      });
    }
  });
  tx();
  let job = requireJob(jobId, userId);
  const run = createRun(job, executor);
  scheduleRun(job, run);
  const refreshedRun = mapRun(getRunRow(run.id)!);
  job = requireJob(jobId, userId);
  notifyBoardLink(job);
  return { job, run: refreshedRun, created: true };
}

export function delegateIssueToAi(userId: string, issueId: string, input: Record<string, unknown>) {
  ensureAgentJobSchema();
  const detail = getIssueDetail(userId, issueId);
  const issue = detail.issue;
  if (issue.status !== 'in_progress') {
    throw new AgentJobError(`只有已领取且处理中的任务可以交给 AI（当前状态：${issue.status}）`);
  }
  const userAssignees = issue.assignees.filter((item) => item.kind === 'user');
  if (userAssignees.length && !userAssignees.some((item) => item.id === userId)) {
    throw new AgentJobError('只有任务负责人或项目所有者可以交给 AI', 403);
  }
  const instructionParts = [
    `人员任务：${issue.identifier} ${issue.title}`,
    issue.description ? `\n任务描述：\n${issue.description}` : '',
    input.instruction ? `\n本次补充说明：\n${String(input.instruction)}` : '',
  ];
  const recentComments = detail.comments.slice(-6).map((comment) =>
    `- ${comment.authorKind === 'agent' ? 'Agent' : '人员'}（${comment.kind}）：${comment.body.slice(0, 1200)}`,
  );
  if (recentComments.length) instructionParts.push('\n最近上下文：\n' + recentComments.join('\n'));
  const result = createAgentJob(userId, {
    ...input,
    title: String(input.title || issue.title).trim(),
    instruction: instructionParts.filter(Boolean).join('\n'),
    acceptance: Array.isArray(input.acceptance) ? input.acceptance : asStringArray(input.acceptance),
    sourceKind: 'board_issue',
    sourceId: issue.id,
    workspaceId: input.workspaceId || null,
    spaceId: input.spaceId || null,
    workspaceDir: input.workspaceDir || issue.workspacePath || null,
    idempotencyKey: `board_issue:${issue.id}`,
  });
  return result;
}

export function getIssueAiLinks(userId: string, issueId: string) {
  ensureAgentJobSchema();
  getIssueDetail(userId, issueId);
  const rows = db.prepare(
    `SELECT j.* FROM work_link l JOIN agent_job j ON j.id = l.right_id
      WHERE l.left_kind = 'board_issue' AND l.left_id = ? AND l.right_kind = 'agent_job'
        AND l.relation = 'delegated_to' AND j.user_id = ?
      ORDER BY j.created_at DESC`,
  ).all(issueId, userId) as any[];
  const jobs = rows.map((row) => {
    const job = mapJob(row);
    return { ...job, latestRun: latestRun(job.id) };
  });
  const active = jobs.find((job) => ACTIVE_JOB_STATUSES.includes(job.status)) || null;
  let marker = '';
  if (active) {
    const runStatus = active.latestRun?.status;
    if (active.status === 'queued') marker = '排队中';
    else if (runStatus === 'waiting_input' || runStatus === 'waiting_approval') marker = '等待你处理';
    else if (active.status === 'awaiting_review') marker = '待你验收';
    else marker = '执行中';
  } else if (jobs[0]) {
    marker = jobs[0].status === 'failed' ? '执行失败' : jobs[0].status === 'completed' ? '已采纳' : '已取消';
  }
  return { activeJob: active, jobs, marker };
}

/** 批量给人员任务卡片补充只读 AI 代办标记，不改变人员任务自己的状态字段。 */
export function getIssueAiMarkers(
  userId: string,
  issueIds: string[],
  workspaceId?: string | null,
): Record<string, string> {
  ensureAgentJobSchema();
  const ids = [...new Set(issueIds.map((id) => String(id || '').trim()).filter(Boolean))].slice(0, 500);
  if (!ids.length) return {};
  const ws = String(workspaceId || '').trim();
  const marks = ids.map(() => '?').join(',');
  const rows = db.prepare(
    `SELECT l.left_id AS issue_id, j.*
       FROM work_link l JOIN agent_job j ON j.id = l.right_id
      WHERE l.left_kind = 'board_issue' AND l.relation = 'delegated_to'
        AND l.left_id IN (${marks}) AND (j.user_id = ? OR (? <> '' AND j.workspace_id = ?))
      ORDER BY j.created_at DESC`,
  ).all(...ids, userId, ws, ws) as any[];
  const byIssue = new Map<string, AgentJob[]>();
  for (const row of rows) {
    const issueId = String(row.issue_id);
    const list = byIssue.get(issueId) || [];
    list.push(mapJob(row));
    byIssue.set(issueId, list);
  }
  const out: Record<string, string> = {};
  for (const [issueId, jobs] of byIssue) {
    const active = jobs.find((job) => ACTIVE_JOB_STATUSES.includes(job.status));
    const picked = active || jobs[0];
    if (!picked) continue;
    if (picked.status === 'queued') out[issueId] = 'AI 排队中';
    else if (picked.status === 'awaiting_review') out[issueId] = 'AI 待验收';
    else if (picked.status === 'completed') out[issueId] = 'AI 已采纳';
    else if (picked.status === 'failed') out[issueId] = 'AI 失败';
    else if (picked.status === 'canceled') out[issueId] = 'AI 已取消';
    else {
      const run = latestRun(picked.id);
      out[issueId] = run?.status === 'waiting_input' || run?.status === 'waiting_approval'
        ? 'AI 等待你处理'
        : 'AI 执行中';
    }
  }
  return out;
}

export async function sendAgentJobMessage(
  userId: string,
  jobId: string,
  message: string,
  workspaceId?: string | null,
): Promise<{ mode: 'injected' | 'queued_next_run'; content: string }> {
  ensureAgentJobSchema();
  const job = requireJob(jobId, userId, workspaceId);
  const content = String(message || '').trim();
  if (!content) throw new AgentJobError('发给 AI 的内容不能为空');
  const run = latestRun(job.id);
  if (run?.executor_kind === 'native' && run.conversation_id && job.status === 'running') {
    // 动态 import 避免把主循环的启动初始化带进纯数据测试。
    const llmTaskManager = await import('../llm-task-manager.js');
    const injected = llmTaskManager.injectUserMessage(run.conversation_id, content, job.user_id);
    if (injected.status === 'injected') return { mode: 'injected', content };
  }
  const next = [...job.pending_inputs, content];
  updateJob(job.id, { pending_inputs: next });
  return { mode: 'queued_next_run', content };
}

export function requestAgentJobChanges(
  userId: string,
  jobId: string,
  feedback: string,
  workspaceId?: string | null,
  requestedProfile?: 'local_desktop' | 'hosted_network',
  opts: { freshWorktree?: boolean } = {},
): { job: AgentJob; run: AgentRun } {
  ensureAgentJobSchema();
  const job = requireJob(jobId, userId, workspaceId);
  const text = String(feedback || '').trim();
  if (!RETRYABLE_JOB_STATUSES.includes(job.status)) {
    throw new AgentJobError('只有待验收或已失败的工作单可以打回/重试');
  }
  if (!text && job.status === 'awaiting_review') throw new AgentJobError('打回继续修改必须填写原因');
  const nextProfile = requestedProfile === 'hosted_network'
    || isHostedNetworkProfile()
    || job.execution_profile === 'hosted_network'
    ? 'hosted_network'
    : 'local_desktop';
  if (nextProfile !== job.execution_profile) {
    const nextInput = { ...job.input, executionProfile: nextProfile };
    db.prepare('UPDATE agent_job SET execution_profile = ?, input_json = ?, updated_at = ? WHERE id = ?')
      .run(nextProfile, JSON.stringify(nextInput), Date.now(), job.id);
  }
  const previous = latestRun(job.id);
  const executor = resolveJobExecutor(job.user_id, job.assignee_id, job.input);
  updateJob(job.id, { status: 'queued', error_summary: null });
  const run = createRun(
    requireJob(job.id, userId, workspaceId),
    executor,
    text,
    previous,
    { freshWorktree: opts.freshWorktree === true },
  );
  scheduleRun(requireJob(job.id, userId, workspaceId), run);
  notifyBoardLink(requireJob(job.id, userId, workspaceId));
  return { job: requireJob(job.id, userId, workspaceId), run: mapRun(getRunRow(run.id)!) };
}

export function retryAgentJob(
  userId: string,
  jobId: string,
  instruction = '',
  workspaceId?: string | null,
  requestedProfile?: 'local_desktop' | 'hosted_network',
  opts: { freshWorktree?: boolean } = {},
): { job: AgentJob; run: AgentRun } {
  return requestAgentJobChanges(userId, jobId, instruction, workspaceId, requestedProfile, opts);
}

export function cancelAgentJob(userId: string, jobId: string, workspaceId?: string | null): AgentJob {
  ensureAgentJobSchema();
  const job = requireJob(jobId, userId, workspaceId);
  if (['completed', 'canceled'].includes(job.status)) return job;
  updateJob(job.id, { status: 'canceled' });
  const runs = listRunRows(job.id);
  for (const row of runs) {
    const run = mapRun(row);
    if (run.status === 'queued' || run.status === 'running' || run.status === 'waiting_input' || run.status === 'waiting_approval') {
      if (run.runtime_task_id) {
        try { cancelRuntimeTask(job.user_id, run.runtime_task_id); } catch { /* node may be gone */ }
      }
      if (run.llm_task_id) {
        void import('../llm-task-manager.js').then((taskApi) => taskApi.abortTask(run.llm_task_id!)).catch(() => {});
      }
      db.prepare(
        "UPDATE agent_run SET status = 'canceled', failure_code = 'manual_cancel', error_summary = '用户取消', ended_at = ?, updated_at = ? WHERE id = ?",
      ).run(Date.now(), Date.now(), run.id);
    }
  }
  notifyBoardLink(job);
  return requireJob(job.id, userId, workspaceId);
}

export function acceptAgentJob(userId: string, jobId: string, workspaceId?: string | null): AgentJob {
  ensureAgentJobSchema();
  const job = requireJob(jobId, userId, workspaceId);
  if (job.status !== 'awaiting_review') {
    throw new AgentJobError(`只有待验收的 AI 工作单可以采纳（当前状态：${job.status}）`);
  }
  const now = Date.now();
  db.prepare(
    "UPDATE agent_job SET status = 'completed', accepted_by = ?, accepted_at = ?, updated_at = ? WHERE id = ?",
  ).run(userId, now, now, job.id);
  notifyBoardLink(job);
  return requireJob(job.id, userId, workspaceId);
}

export function createHumanTaskFromAgentJob(
  userId: string,
  jobId: string,
  input: Record<string, unknown>,
  workspaceId?: string | null,
) {
  ensureAgentJobSchema();
  const job = requireJob(jobId, userId, workspaceId);
  const projectId = String(input.projectId || '').trim();
  if (!projectId) throw new AgentJobError('创建人员待办需要选择看板项目');
  const title = String(input.title || `处理 AI 阻塞：${job.title}`).trim();
  const issue = createIssue(userId, {
    projectId,
    title,
    description: String(input.description || `来自 AI 工作单 ${job.id}\n\n${job.instruction}`).slice(0, 20_000),
    status: 'todo',
    priority: input.priority || 'medium',
    assignees: Array.isArray(input.assignees) ? input.assignees : [],
  });
  linkWork({
    userId,
    leftKind: 'agent_job',
    leftId: job.id,
    rightKind: 'board_issue',
    rightId: issue.id,
    relation: 'created_from',
    createdBy: userId,
  });
  return { issue, job };
}

export function createSkillDraftFromAgentJob(
  userId: string,
  jobId: string,
  workspaceId?: string | null,
) {
  ensureAgentJobSchema();
  const job = requireJob(jobId, userId, workspaceId);
  const run = latestRun(job.id);
  if (!run || (run.status !== 'succeeded' && run.status !== 'failed')) {
    throw new AgentJobError('请先完成至少一次执行，再沉淀为 Skill');
  }
  const summary = String(run.summary || '').trim();
  const skillName = job.title.replace(/[^A-Za-z0-9\u4e00-\u9fff_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || `agent-job-${job.id.slice(0, 8)}`;
  const resultMd = [
    '---',
    `name: ${skillName}`,
    `description: ${job.title.replace(/\r?\n/g, ' ').slice(0, 160)}`,
    'triggers:',
    `  - ${job.title.replace(/\r?\n/g, ' ').slice(0, 60)}`,
    '---',
    '',
    `# ${job.title}`,
    '',
    '## 适用场景',
    job.instruction.slice(0, 4000),
    '',
    '## 已验证步骤',
    summary || '本次执行未返回摘要，请在发布前补充步骤。',
    '',
    `> 来源：AgentJob ${job.id} / AgentRun ${run.id}；发布前请人工复核并重新实测。`,
  ].join('\n');
  const draft = insertSkillDraft({
    userId,
    title: job.title,
    status: 'draft',
    sourceConvId: run.conversation_id,
    overview: {
      nameZh: job.title,
      slug: skillName,
      description: job.title,
      inputs: ['任务目标与约束', '验收标准'],
      steps: [summary || '执行并验证工作单'],
      outputs: ['结果摘要', '证据或产物'],
      triggers: [job.title],
    },
    resultMd,
  });
  linkWork({
    userId,
    leftKind: 'agent_run',
    leftId: run.id,
    rightKind: 'skill_draft',
    rightId: draft.id,
    relation: 'distilled_to',
    createdBy: userId,
  });
  return { draftId: draft.id, title: draft.title, status: draft.status, skillName };
}

export function getAgentJobUsageSummary(userId: string, workspaceId?: string | null) {
  ensureAgentJobSchema();
  const ws = String(workspaceId || '').trim();
  const scopeSql = ws ? '(j.user_id = ? OR j.workspace_id = ?)' : 'j.user_id = ?';
  const scopeArgs = ws ? [userId, ws] : [userId];
  const jobs = db.prepare(
    `SELECT j.status, COUNT(*) AS n FROM agent_job j WHERE ${scopeSql} GROUP BY j.status`,
  ).all(...scopeArgs) as Array<{ status: string; n: number }>;
  const byStatus: Record<string, number> = {};
  for (const row of jobs) byStatus[row.status] = Number(row.n) || 0;
  const windows = [7, 30, 90].map((days) => {
    const since = Date.now() - days * 24 * 60 * 60 * 1000;
    const row = db.prepare(
      `SELECT
         COUNT(*) AS calls,
         COALESCE(SUM(CASE WHEN u.price_snapshot_json IS NULL THEN 1 ELSE 0 END), 0) AS unpricedCalls,
         COALESCE(SUM(COALESCE(u.input_tokens, 0) + COALESCE(u.output_tokens, 0)
           + COALESCE(u.cache_read_tokens, 0) + COALESCE(u.cache_write_tokens, 0)), 0) AS tokens,
         COALESCE(SUM(COALESCE(u.cost_cny, 0)), 0) AS costCny
       FROM usage_event u
       JOIN agent_job j ON j.id = u.agent_job_id
      WHERE ${scopeSql} AND u.created_at >= ?`,
    ).get(...scopeArgs, since) as any;
    return {
      days,
      calls: Number(row?.calls) || 0,
      unpricedCalls: Number(row?.unpricedCalls) || 0,
      tokens: Number(row?.tokens) || 0,
      costCny: Number(row?.costCny) || 0,
    };
  });
  return { byStatus, windows };
}

/**
 * 启动恢复：
 * - 尚未真正启动的 native 排队项可安全重新拉起；
 * - 已进入运行态但进程/llm_task 已消失的，只标 interrupted/failed，不自动重放副作用；
 * - 外部 CLI 由 runtime_task 租约与节点回收负责，本函数只同步已经落库的终态。
 */
export function reconcileAgentJobsOnStartup(): {
  relaunched: number;
  interrupted: number;
  syncedCompleted: number;
  syncedFailed: number;
} {
  ensureAgentJobSchema();
  let relaunched = 0;
  let interrupted = 0;
  let syncedCompleted = 0;
  let syncedFailed = 0;
  const rows = db.prepare(
    `SELECT r.*, j.status AS job_status
       FROM agent_run r JOIN agent_job j ON j.id = r.job_id
      WHERE j.status IN ('queued', 'running')
      ORDER BY r.created_at ASC`,
  ).all() as any[];
  for (const row of rows) {
    const run = mapRun(row);
    const jobRow = getJobRow(run.job_id);
    if (!jobRow) continue;
    const job = mapJob(jobRow);
    if (run.executor_kind === 'cli') {
      if (!run.runtime_task_id) {
        void failRun(job, run, '节点任务未成功创建，应用重启后未自动重放', 'runtime_dispatch_failed');
        interrupted += 1;
        continue;
      }
      const runtimeTask = db.prepare('SELECT * FROM runtime_task WHERE id = ?').get(run.runtime_task_id) as any;
      if (!runtimeTask) {
        void failRun(job, run, '运行节点任务记录不存在', 'runtime_recovery');
        interrupted += 1;
      } else if (runtimeTask.state === 'completed') {
        const result = parseJson<Record<string, unknown>>(runtimeTask.result_json, {});
        void finishRunSuccess(job.id, run.id, result);
        syncedCompleted += 1;
      } else if (runtimeTask.state === 'failed' || runtimeTask.state === 'cancelled') {
        void failRun(
          job,
          run,
          String(runtimeTask.error || runtimeTask.failure_reason || '运行节点任务失败'),
          String(runtimeTask.failure_reason || 'runtime_recovery'),
        );
        syncedFailed += 1;
      }
      continue;
    }
    if (run.status === 'queued') {
      void launchNativeRun(job.id, run.id);
      relaunched += 1;
      continue;
    }
    const llmRow = run.llm_task_id
      ? db.prepare('SELECT status, error FROM llm_task WHERE id = ?').get(run.llm_task_id) as any
      : null;
    if (!llmRow || llmRow.status !== 'running') {
      void failRun(
        job,
        run,
        String(llmRow?.error || '原生 Agent 执行随应用重启中断；请检查已有产物后再重试'),
        'runtime_recovery',
      );
      interrupted += 1;
    }
  }
  return { relaunched, interrupted, syncedCompleted, syncedFailed };
}

ensureAgentJobSchema();
