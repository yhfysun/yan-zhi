/**
 * Workcell 管理器（2026-12-05 · Selune-Agent工程机制接入方案 §4.1/§5.1/§7.1/§7.2）
 *
 * 一个 Workcell = 一次代码修改任务的**隔离执行单元**：
 *   独立 worktree + 独立分支 + base revision + 执行者 + 验证计划 + 证据 + 审查结论。
 *
 * ★ 这个模块的定位：把「模型可手动调用的 `git_worktree` 工具」升级为
 *   **调度器管理的生命周期**。两者不是一回事：
 *   - 工具：模型想用才用，状态散在 git 里，本模块管不着；
 *   - 管理器：由调度器创建、记录、回收、异常恢复，是**状态的唯一来源**。
 *   方案 §3.2 缺口第 1、2 条说的正是这件事。
 *
 * ★ 三条硬边界（方案 §7）：
 *   ① 目录只能落在言智管理的临时根下 —— 用 `assertInsideWorkcellRoot`（**程序性拒绝**，
 *      不是询问式 path guard；见 workcell-core.ts 顶部注释）；
 *   ② 同一 Workcell 同时只允许一个写入执行者 —— 用 `goal-resource-lock` 同款互斥模式，
 *      不另造一套锁（两套锁各锁一次 = 同一目录被两个体系同时认为已锁）；
 *   ③ 默认不 push —— 创建/删除 worktree ≠ 允许 push，push 仍走独立授权。
 */

import { createHash, randomUUID } from 'node:crypto';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import {
  cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { connect } from 'node:net';
import { basename, join, resolve } from 'node:path';
import { db } from '../db.js';
import {
  WORKCELL_DDL, TASK_EVIDENCE_DDL, CODE_REVIEW_DDL, WORKCELL_MIGRATIONS,
} from '@yan-zhi/core';
import {
  assertInsideWorkcellRoot, assertSafeWorkcellBranch, buildWorkcellPath, isInsideRoot,
  nextWorkcellStatus, resolveWorkcellRoot,
  type WorkcellStatus,
} from './workcell-core.js';

export interface WorkcellRow {
  id: string;
  user_id: string | null;
  conversation_id: string | null;
  task_id: string | null;
  agent_job_id: string | null;
  plan_item_id: string | null;
  goal_run_id: string | null;
  repo_root: string;
  worktree_path: string;
  branch: string | null;
  base_revision: string | null;
  executor_agent_id: string | null;
  status: WorkcellStatus;
  verification_plan: string | null;
  last_error: string | null;
  runtime_node_id: string | null;
  execution_scope: 'local' | 'remote';
  head_revision: string | null;
  diff_summary_json: string | null;
  runtime_env_json: string | null;
  created_at: number;
  updated_at: number;
}

export interface WorkcellCheckpointRow {
  id: string;
  user_id: string | null;
  workcell_id: string;
  run_id: string | null;
  reason: string;
  commit_sha: string;
  head_revision: string | null;
  created_at: number;
}

export interface WorkcellReserveInput {
  id: string;
  repoRoot: string;
  userId?: string | null;
  conversationId?: string | null;
  taskId?: string | null;
  agentJobId?: string | null;
  planItemId?: string | null;
  goalRunId?: string | null;
  executorAgentId?: string | null;
  worktreePath?: string | null;
  branch?: string | null;
  baseRevision?: string | null;
  verificationPlan?: unknown;
  runtimeNodeId?: string | null;
  executionScope?: 'local' | 'remote';
}

export interface WorkcellCreateInput {
  repoRoot: string;
  userId?: string | null;
  conversationId?: string | null;
  taskId?: string | null;
  planItemId?: string | null;
  goalRunId?: string | null;
  executorAgentId?: string | null;
  /** 基线 commit；不传则用当前 HEAD（由 git 解析，不隐式跟随远端） */
  baseRevision?: string | null;
  branch?: string | null;
  verificationPlan?: unknown;
  /** 覆盖根目录（测试用；生产走 resolveWorkcellRoot） */
  rootDir?: string | null;
}

/* ------------------------------------------------------------------ *
 * 幂等建表（服务端不跑 initSchema ⇒ 必须自己建，见 schema.ts 注释）
 * ------------------------------------------------------------------ */

let schemaReady = false;

export function ensureWorkcellSchema(): void {
  if (schemaReady) return;
  // 增量列迁移单一来源见 @yan-zhi/core 的 WORKCELL_MIGRATIONS（客户端 initSchema 共用同一份）。
  const migrations = WORKCELL_MIGRATIONS;
  // 旧库里的 code_workcell 可能还没有 agent_job_id；WORKCELL_DDL 末尾包含该列索引，
  // 必须先补列再执行整段 DDL，否则 CREATE INDEX 会在启动期直接抛 no such column。
  const hasLegacyTable = !!db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'code_workcell'",
  ).get();
  if (hasLegacyTable) {
    for (const sql of migrations) {
      try { db.exec(sql); } catch { /* 已存在 */ }
    }
  }
  db.exec(WORKCELL_DDL);
  db.exec(TASK_EVIDENCE_DDL);
  db.exec(CODE_REVIEW_DDL);
  for (const sql of migrations) {
    try { db.exec(sql); } catch { /* 已存在 */ }
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_workcell_agent_job ON code_workcell(agent_job_id, updated_at DESC)');
  schemaReady = true;
}

/* ------------------------------------------------------------------ *
 * 单写入者互斥
 *
 * ★ 复用 `goal-resource-lock` 的形态（同进程内互斥表），而不是另造一套：
 *   两套锁各锁一次 ⇒ 同一目录被两个体系同时认为"已锁" ⇒ 互斥失效。
 * ------------------------------------------------------------------ */

interface WorkcellWriteLock {
  workcellId: string;
  owner: string;
  acquiredAt: number;
}

const writeLocks = new Map<string, WorkcellWriteLock>();

/**
 * 申请写入锁。已被他人占用时返回 null（调用方应拒绝，而不是覆盖）。
 * @param owner 持有者标识（一般是 workcellId + 执行者）
 */
export function acquireWorkcellWriteLock(workcellId: string, owner: string): boolean {
  const existing = writeLocks.get(workcellId);
  if (existing && existing.owner !== owner) return false;
  writeLocks.set(workcellId, { workcellId, owner, acquiredAt: Date.now() });
  return true;
}

export function releaseWorkcellWriteLock(workcellId: string, owner?: string): void {
  const existing = writeLocks.get(workcellId);
  if (!existing) return;
  if (owner && existing.owner !== owner) return;
  writeLocks.delete(workcellId);
}

export function getWorkcellWriteLock(workcellId: string): WorkcellWriteLock | null {
  return writeLocks.get(workcellId) || null;
}

/* ------------------------------------------------------------------ *
 * Git 调用
 * ------------------------------------------------------------------ */

export interface GitResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  exitCode: number;
}

function runGit(
  repo: string,
  args: string[],
  timeoutMs = 120_000,
  extraEnv: Record<string, string> = {},
  maxBuffer = 8 * 1024 * 1024,
): Promise<GitResult> {
  return new Promise((resolvePromise) => {
    execFile('git', ['-C', repo, ...args], {
      timeout: timeoutMs,
      maxBuffer,
      windowsHide: true,
      encoding: 'utf8',
      env: { ...process.env, ...extraEnv },
    }, (error, stdout, stderr) => {
      const code = (error as any)?.code;
      resolvePromise({
        ok: !error,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
        exitCode: typeof code === 'number' ? code : (error ? 1 : 0),
      });
    });
  });
}

/** 解析当前 HEAD（短 sha） */
export async function resolveHeadRevision(repoRoot: string): Promise<string> {
  const r = await runGit(repoRoot, ['rev-parse', 'HEAD']);
  return r.ok ? r.stdout.trim() : '';
}

/** 根据任务工作区 ID 生成稳定的分支名；同一工作区的多轮修订复用同一分支。 */
export function defaultJobWorktreeBranch(workcellId: string): string {
  const safe = String(workcellId || 'workcell').replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 72);
  return assertSafeWorkcellBranch(`yz/job-${safe || 'workcell'}`);
}

/**
 * 预留一个任务工作区记录。此时尚未操作 Git，供调度器先把 Job / Run 与工作区绑定，
 * 再异步准备工作树。真正创建目录由 materializeWorkcell 完成。
 */
export function reserveWorkcell(input: WorkcellReserveInput): WorkcellRow {
  ensureWorkcellSchema();
  const id = String(input.id || '').trim();
  const repoRootRaw = String(input.repoRoot || '').trim();
  const repoRoot = input.executionScope === 'remote' ? repoRootRaw : resolve(repoRootRaw);
  if (!id) throw new Error('Workcell ID 不能为空');
  if (!repoRoot) throw new Error('Workcell 需要仓库目录');
  const existing = getWorkcell(id);
  if (existing) return existing;
  const scope = input.executionScope === 'remote' ? 'remote' : 'local';
  const worktreePath = String(input.worktreePath || '').trim();
  const branch = input.branch ? assertSafeWorkcellBranch(input.branch) : null;
  const now = Date.now();
  const row: WorkcellRow = {
    id,
    user_id: input.userId ?? null,
    conversation_id: input.conversationId ?? null,
    task_id: input.taskId ?? null,
    agent_job_id: input.agentJobId ?? input.taskId ?? null,
    plan_item_id: input.planItemId ?? null,
    goal_run_id: input.goalRunId ?? null,
    repo_root: repoRoot,
    worktree_path: worktreePath,
    branch,
    base_revision: input.baseRevision ?? null,
    executor_agent_id: input.executorAgentId ?? null,
    status: 'requested',
    verification_plan: input.verificationPlan == null ? null : JSON.stringify(input.verificationPlan),
    last_error: null,
    runtime_node_id: input.runtimeNodeId ?? null,
    execution_scope: scope,
    head_revision: null,
    diff_summary_json: null,
    runtime_env_json: null,
    created_at: now,
    updated_at: now,
  };
  db.prepare(
    `INSERT INTO code_workcell
      (id, user_id, conversation_id, task_id, agent_job_id, plan_item_id, goal_run_id,
       repo_root, worktree_path, branch, base_revision, executor_agent_id, status,
       verification_plan, last_error, runtime_node_id, execution_scope, head_revision,
       diff_summary_json, runtime_env_json, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'requested',?,NULL,?,?,NULL,NULL,NULL,?,?)`,
  ).run(
    row.id, row.user_id, row.conversation_id, row.task_id, row.agent_job_id,
    row.plan_item_id, row.goal_run_id, row.repo_root, row.worktree_path, row.branch,
    row.base_revision, row.executor_agent_id, row.verification_plan,
    row.runtime_node_id, row.execution_scope, row.created_at, row.updated_at,
  );
  return getWorkcell(id)!;
}

/**
 * 物化本地任务工作区：创建 worktree 与分支。
 * 幂等：目录已经是同一仓库的 Git worktree 时直接复用，不覆盖其中改动。
 */
export async function materializeWorkcell(id: string): Promise<WorkcellRow> {
  ensureWorkcellSchema();
  const cell = getWorkcell(id);
  if (!cell) throw new Error(`Workcell 不存在：${id}`);
  if (cell.execution_scope === 'remote') return cell;
  if (!cell.worktree_path) throw new Error('Workcell 缺少本地工作目录');
  if (!existsSync(cell.repo_root)) throw new Error(`仓库目录不存在：${cell.repo_root}`);

  if (existsSync(cell.worktree_path)) {
    const probe = await runGit(cell.worktree_path, ['rev-parse', '--is-inside-work-tree'], 10_000);
    if (!probe.ok || probe.stdout.trim() !== 'true') {
      throw new Error(`任务工作区目录已存在但不是 Git worktree：${cell.worktree_path}`);
    }
    if (['requested', 'creating', 'failed'].includes(cell.status)) {
      let next = cell;
      if (next.status === 'requested') next = updateWorkcellStatus(id, 'creating');
      if (next.status === 'failed') next = updateWorkcellStatus(id, 'creating');
      if (next.status === 'creating') {
        await prepareWorktreeFiles(id);
        db.prepare(
          "UPDATE code_workcell SET status = 'ready', last_error = NULL, updated_at = ? WHERE id = ?",
        ).run(Date.now(), id);
      }
    }
    return getWorkcell(id)!;
  }

  let current = cell;
  if (current.status === 'failed') current = updateWorkcellStatus(id, 'creating');
  if (current.status === 'requested') current = updateWorkcellStatus(id, 'creating');
  if (current.status !== 'creating') {
    // 其他状态只可能是先前已准备好的目录；目录不在时拒绝假装修复，保留错误现场。
    throw new Error(`Workcell 状态 ${current.status} 与缺失目录不一致，无法自动重建`);
  }

  try {
    mkdirSync(resolve(cell.worktree_path, '..'), { recursive: true });
    const branch = cell.branch || defaultJobWorktreeBranch(cell.id);
    const base = cell.base_revision || await resolveHeadRevision(cell.repo_root);
    if (!base) throw new Error('无法解析仓库基线 commit');
    const args = ['worktree', 'add', '-b', branch, cell.worktree_path, base];
    const r = await runGit(cell.repo_root, args);
    if (!r.ok) throw new Error(r.stderr || r.stdout || `exit=${r.exitCode}`);
    await prepareWorktreeFiles(id);
    db.prepare(
      `UPDATE code_workcell
          SET branch = ?, base_revision = ?, status = 'ready', last_error = NULL, updated_at = ?
        WHERE id = ?`,
    ).run(branch, base, Date.now(), id);
    return getWorkcell(id)!;
  } catch (error: any) {
    const message = String(error?.message || error);
    try { updateWorkcellStatus(id, 'failed', { lastError: message }); } catch { /* 保留原始错误 */ }
    throw new Error(`准备任务工作区失败：${message}`);
  }
}

/** 把工作区推进到执行中；兼容首次准备、待审后修订、失败后重试。 */
export function startWorkcellRun(id: string): WorkcellRow {
  ensureWorkcellSchema();
  let cell = getWorkcell(id);
  if (!cell) throw new Error(`Workcell 不存在：${id}`);
  if (cell.status === 'running') return cell;
  if (cell.status === 'requested') cell = updateWorkcellStatus(id, 'creating');
  if (cell.status === 'failed' || cell.status === 'review_pending') {
    return updateWorkcellStatus(id, 'running', { lastError: null });
  }
  if (cell.status === 'creating' || cell.status === 'ready') {
    return updateWorkcellStatus(id, 'running', { lastError: null });
  }
  throw new Error(`Workcell 当前状态 ${cell.status} 不能进入执行中`);
}

/** Run 结束后把工作区推进到待审查，不依赖各调用方重复拼状态迁移。 */
export function reviewPendingWorkcell(id: string): WorkcellRow {
  ensureWorkcellSchema();
  let cell = getWorkcell(id);
  if (!cell) throw new Error(`Workcell 不存在：${id}`);
  if (cell.status === 'review_pending') return cell;
  const recoverable: WorkcellStatus[] = ['requested', 'creating', 'ready', 'running', 'verifying', 'failed'];
  if (!recoverable.includes(cell.status)) {
    throw new Error(`Workcell 当前状态 ${cell.status} 不能进入待审查`);
  }
  if (cell.status === 'requested') cell = updateWorkcellStatus(id, 'creating');
  if (cell.status === 'creating' || cell.status === 'ready' || cell.status === 'failed') {
    cell = updateWorkcellStatus(id, 'running');
  }
  if (cell.status === 'running') cell = updateWorkcellStatus(id, 'verifying');
  if (cell.status === 'verifying') cell = updateWorkcellStatus(id, 'review_pending');
  return getWorkcell(id)!;
}

/** 更新工作区现场信息（远程节点回传目录、分支、diff 等）。 */
export function updateWorkcellDetails(
  id: string,
  patch: {
    conversationId?: string | null;
    repoRoot?: string | null;
    worktreePath?: string | null;
    branch?: string | null;
    baseRevision?: string | null;
    headRevision?: string | null;
    diffSummary?: unknown;
    runtimeNodeId?: string | null;
    executionScope?: 'local' | 'remote';
    executorAgentId?: string | null;
    lastError?: string | null;
    runtimeEnv?: unknown;
  },
): WorkcellRow | null {
  ensureWorkcellSchema();
  const current = getWorkcell(id);
  if (!current) return null;
  db.prepare(
    `UPDATE code_workcell
        SET conversation_id = ?, repo_root = ?, worktree_path = ?, branch = ?, base_revision = ?,
            head_revision = ?, diff_summary_json = ?, runtime_node_id = ?, execution_scope = ?,
            executor_agent_id = ?, last_error = ?, runtime_env_json = ?, updated_at = ?
      WHERE id = ?`,
  ).run(
    patch.conversationId === undefined ? current.conversation_id : patch.conversationId,
    patch.repoRoot ? resolve(patch.repoRoot) : current.repo_root,
    patch.worktreePath === undefined ? current.worktree_path : patch.worktreePath,
    patch.branch === undefined ? current.branch : patch.branch,
    patch.baseRevision === undefined ? current.base_revision : patch.baseRevision,
    patch.headRevision === undefined ? current.head_revision : patch.headRevision,
    patch.diffSummary === undefined ? current.diff_summary_json : JSON.stringify(patch.diffSummary),
    patch.runtimeNodeId === undefined ? current.runtime_node_id : patch.runtimeNodeId,
    patch.executionScope === undefined ? current.execution_scope : patch.executionScope,
    patch.executorAgentId === undefined ? current.executor_agent_id : patch.executorAgentId,
    patch.lastError === undefined ? current.last_error : patch.lastError,
    patch.runtimeEnv === undefined ? current.runtime_env_json : JSON.stringify(patch.runtimeEnv),
    Date.now(),
    id,
  );
  return getWorkcell(id);
}

interface WorktreeProjectConfig {
  copy: string[];
  share: string[];
  setup: string[][];
  verify: string[][];
  services: Array<{
    name: string;
    portEnv: string;
    command: string[];
    cwd: string;
    healthPath: string;
  }>;
}

const WORKTREE_CONFIG_FILE = '.yan-zhi.worktree.json';
const MAX_CONFIG_BYTES = 256 * 1024;
const MAX_COPY_FILES = 500;
const MAX_COPY_BYTES = 50 * 1024 * 1024;

function normalizeConfigPaths(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const raw of value.slice(0, 100)) {
    const text = String(raw || '').trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
    if (!text || text.startsWith('/') || /^[A-Za-z]:/.test(text)) continue;
    const parts = text.split('/');
    if (parts.some((part) => !part || part === '.' || part === '..' || part === '.git')) continue;
    if (!out.includes(text)) out.push(text);
  }
  if (value.length > 100) out.splice(100);
  return out;
}

function parseSetupCommands(value: unknown): string[][] {
  if (!Array.isArray(value)) return [];
  const out: string[][] = [];
  for (const item of value.slice(0, 25)) {
    if (!Array.isArray(item) || !item.length || item.length > 64) continue;
    const argv = item.map((part) => String(part ?? '').trim());
    if (!argv[0] || argv.some((part) => part.length > 4096)) continue;
    out.push(argv);
  }
  return out;
}

function readWorktreeProjectConfig(worktreePath: string): WorktreeProjectConfig {
  const file = join(worktreePath, WORKTREE_CONFIG_FILE);
  if (!existsSync(file)) return { copy: [], share: [], setup: [], verify: [], services: [] };
  const stat = statSync(file);
  if (!stat.isFile() || stat.size > MAX_CONFIG_BYTES) {
    throw new Error(`${WORKTREE_CONFIG_FILE} 超过大小限制或不是普通文件`);
  }
  let parsed: any;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new Error(`${WORKTREE_CONFIG_FILE} 不是合法 JSON`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${WORKTREE_CONFIG_FILE} 根必须是对象`);
  }
  if (parsed.version != null && Number(parsed.version) !== 1) {
    throw new Error(`${WORKTREE_CONFIG_FILE} 仅支持 version=1`);
  }
  return {
    copy: normalizeConfigPaths(parsed.copy, 'copy'),
    share: normalizeConfigPaths(parsed.share, 'share'),
    setup: parseSetupCommands(parsed.setup),
    verify: parseSetupCommands(parsed.verify),
    services: parseWorktreeServices(parsed.services),
  };
}

function parseWorktreeServices(value: unknown): Array<{
  name: string;
  portEnv: string;
  command: string[];
  cwd: string;
  healthPath: string;
}> {
  if (!Array.isArray(value)) return [];
  const out: Array<{
    name: string;
    portEnv: string;
    command: string[];
    cwd: string;
    healthPath: string;
  }> = [];
  for (const item of value.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const name = String((item as any).name || '').trim().replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40);
    if (!name || out.some((entry) => entry.name === name)) continue;
    const command = Array.isArray((item as any).command)
      ? (item as any).command.slice(0, 64).map((part: unknown) => String(part ?? '').trim())
      : [];
    if (!command[0] || command.some((part: string) => !part || part.length > 4096)) continue;
    const requestedEnv = String((item as any).portEnv || '').trim().toUpperCase();
    const portEnv = /^[A-Z_][A-Z0-9_]*$/.test(requestedEnv)
      ? requestedEnv
      : `YZ_WORKSPACE_PORT_${name.toUpperCase()}`;
    const rawCwd = String((item as any).cwd || '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
    const cwd = rawCwd && !rawCwd.startsWith('/') && !rawCwd.split('/').some((part) => part === '..' || part === '.git')
      ? rawCwd
      : '';
    const healthPath = String((item as any).healthPath || '/').trim() || '/';
    out.push({ name, portEnv, command, cwd, healthPath: healthPath.startsWith('/') ? healthPath : `/${healthPath}` });
  }
  return out;
}

async function isGitIgnored(repoRoot: string, relPath: string): Promise<boolean> {
  const r = await runGit(repoRoot, ['check-ignore', '--quiet', '--', relPath], 10_000);
  return r.ok;
}

function resolveSafeProjectSource(repoRoot: string, relPath: string): { source: string; real: string } | null {
  const root = resolve(repoRoot);
  const source = resolve(root, relPath);
  if (!isInsideRoot(root, source) || !existsSync(source)) return null;
  try {
    const rootReal = realpathSync.native(root);
    const sourceReal = realpathSync.native(source);
    if (!isInsideRoot(rootReal, sourceReal)) return null;
    return { source, real: sourceReal };
  } catch {
    return null;
  }
}

function measureCopyTree(dir: string, totals: { files: number; bytes: number }): void {
  const stat = lstatSync(dir);
  if (stat.isSymbolicLink()) throw new Error('copy 不允许符号链接');
  if (stat.isFile()) {
    totals.files += 1;
    totals.bytes += stat.size;
    if (totals.files > MAX_COPY_FILES || totals.bytes > MAX_COPY_BYTES) {
      throw new Error('copy 超过文件数或总大小限制');
    }
    return;
  }
  if (!stat.isDirectory()) throw new Error('copy 仅支持普通文件或目录');
  for (const name of readdirSync(dir)) measureCopyTree(join(dir, name), totals);
}

/** 把仓库声明且被 Git 忽略的本地文件/依赖带入新任务工作区，不执行任何命令。 */
export async function prepareWorktreeFiles(id: string): Promise<{ copied: string[]; linked: string[] }> {
  const cell = getWorkcell(id);
  if (!cell || cell.execution_scope === 'remote' || !cell.worktree_path) return { copied: [], linked: [] };
  if (!existsSync(cell.worktree_path)) return { copied: [], linked: [] };
  const config = readWorktreeProjectConfig(cell.worktree_path);
  const copied: string[] = [];
  const linked: string[] = [];
  for (const rel of config.copy) {
    if (!await isGitIgnored(cell.repo_root, rel)) continue;
    const source = resolveSafeProjectSource(cell.repo_root, rel);
    if (!source) continue;
    const dest = resolve(cell.worktree_path, rel);
    if (!isInsideRoot(cell.worktree_path, dest) || existsSync(dest)) continue;
    const totals = { files: 0, bytes: 0 };
    measureCopyTree(source.real, totals);
    mkdirSync(resolve(dest, '..'), { recursive: true });
    cpSync(source.real, dest, { recursive: true, force: false, errorOnExist: false });
    copied.push(rel);
  }
  for (const rel of config.share) {
    if (!await isGitIgnored(cell.repo_root, rel)) continue;
    const source = resolveSafeProjectSource(cell.repo_root, rel);
    if (!source || !statSync(source.real).isDirectory()) continue;
    const dest = resolve(cell.worktree_path, rel);
    if (!isInsideRoot(cell.worktree_path, dest) || existsSync(dest)) continue;
    mkdirSync(resolve(dest, '..'), { recursive: true });
    try {
      symlinkSync(source.real, dest, process.platform === 'win32' ? 'junction' : 'dir');
      linked.push(rel);
    } catch { /* 链接权限不可用时不阻断工作区创建 */ }
  }
  return { copied, linked };
}

function usedWorkcellPorts(exceptId: string): Set<number> {
  const used = new Set<number>();
  const rows = db.prepare(
    'SELECT runtime_env_json FROM code_workcell WHERE id <> ? AND runtime_env_json IS NOT NULL',
  ).all(exceptId) as Array<{ runtime_env_json?: string }>;
  for (const row of rows) {
    const parsed = parseJson<any>(row.runtime_env_json, {});
    const ports = parsed?.ports && typeof parsed.ports === 'object' ? Object.values(parsed.ports) : [];
    for (const value of ports) {
      const port = Number(value);
      if (Number.isInteger(port)) used.add(port);
    }
  }
  return used;
}

/**
 * 给任务工作区分配稳定端口与数据作用域，并写入环境变量快照。
 * 端口只做本机协作式租约，不宣称等同 OS 网络沙箱。
 */
export function allocateWorkcellRuntimeEnv(id: string): {
  env: Record<string, string>;
  ports: Record<string, number>;
} {
  ensureWorkcellSchema();
  const cell = getWorkcell(id);
  if (!cell) throw new Error(`Workcell 不存在：${id}`);
  const existing = parseJson<any>(cell.runtime_env_json, null);
  if (existing?.env && existing?.ports) {
    return {
      env: existing.env as Record<string, string>,
      ports: existing.ports as Record<string, number>,
    };
  }
  const workdir = cell.worktree_path && existsSync(cell.worktree_path) ? cell.worktree_path : cell.repo_root;
  let services: Array<{ name: string; portEnv: string }> = [];
  try {
    services = workdir ? readWorktreeProjectConfig(workdir).services : [];
  } catch { /* 配置错误由准备阶段报告，环境分配仍给基础端口 */ }
  if (!services.length) services = [{ name: 'default', portEnv: 'YZ_WORKSPACE_PORT' } as any];
  const digest = createHash('sha256').update(id).digest('hex');
  let cursor = 32000 + (parseInt(digest.slice(0, 8), 16) % 2800) * 10;
  const used = usedWorkcellPorts(id);
  const ports: Record<string, number> = {};
  for (const service of services) {
    let chosen = 0;
    for (let offset = 0; offset < 1000; offset += 1) {
      const candidate = 32000 + ((cursor - 32000 + offset) % 30000);
      if (used.has(candidate)) continue;
      chosen = candidate;
      cursor = candidate + 1;
      break;
    }
    if (!chosen) throw new Error(`无法为任务工作区服务 ${service.name} 分配端口`);
    used.add(chosen);
    ports[service.name] = chosen;
  }
  const env: Record<string, string> = {
    YZ_WORKSPACE_ID: cell.id,
    YZ_WORKSPACE_PATH: cell.worktree_path || '',
    YZ_WORKSPACE_DATA_SCOPE: cell.id.replace(/[^A-Za-z0-9_-]/g, '_'),
    YZ_WORKSPACE_PORT: String(ports.default || Object.values(ports)[0] || ''),
  };
  for (const service of services) {
    env[service.portEnv] = String(ports[service.name]);
  }
  const runtimeEnv = { env, ports, allocatedAt: Date.now() };
  updateWorkcellDetails(id, { runtimeEnv });
  return { env, ports };
}

/** 仅在用户显式授权后运行仓库声明的 setup；使用 argv 数组，不经 shell。 */
export async function runWorktreeSetup(id: string): Promise<{ ran: number }> {
  const cell = getWorkcell(id);
  if (!cell || cell.execution_scope === 'remote') return { ran: 0 };
  if (!cell.worktree_path || !existsSync(cell.worktree_path)) throw new Error('任务工作区尚未准备完成');
  const commands = readWorktreeProjectConfig(cell.worktree_path).setup;
  if (!commands.length) return { ran: 0 };
  const completed = db.prepare(
    "SELECT 1 FROM task_evidence WHERE workcell_id = ? AND kind = 'setup' AND label = 'setup:complete' AND status = 'passed' LIMIT 1",
  ).get(cell.id);
  if (completed) return { ran: 0 };
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(YZ_|YANZHI_)/.test(key) || ['JWT_SECRET', 'DATABASE_URL'].includes(key)) delete env[key];
  }
  Object.assign(env, allocateWorkcellRuntimeEnv(cell.id).env);
  let ran = 0;
  for (const argv of commands) {
    const [command, ...args] = argv;
    const result = await new Promise<{ ok: boolean; exitCode: number; stdout: string; stderr: string; error: string }>((resolvePromise) => {
      execFile(command, args, {
        cwd: cell.worktree_path,
        env,
        timeout: 10 * 60_000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        encoding: 'utf8',
      }, (error, stdout, stderr) => {
        resolvePromise({
          ok: !error,
          exitCode: typeof (error as any)?.code === 'number' ? (error as any).code : (error ? 1 : 0),
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          error: error ? String(error.message || error) : '',
        });
      });
    });
    ran += 1;
    const label = argv.join(' ').slice(0, 200);
    db.prepare(
      `INSERT INTO task_evidence
        (id, task_id, workcell_id, kind, label, status, ref, payload_json, digest, created_at)
       VALUES (?, ?, ?, 'setup', ?, ?, NULL, ?, NULL, ?)`,
    ).run(
      `ev_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
      cell.agent_job_id || cell.task_id || cell.id,
      cell.id,
      label,
      result.ok ? 'passed' : 'failed',
      JSON.stringify({
        command: argv,
        exitCode: result.exitCode,
        stdoutTail: result.stdout.slice(-8000),
        stderrTail: result.stderr.slice(-8000),
      }),
      Date.now(),
    );
    if (!result.ok) {
      const tail = (result.stderr || result.stdout || result.error).trim().slice(-2000);
      throw new Error(`任务工作区 setup 失败：${label}${tail ? `\n${tail}` : ''}`);
    }
  }
  db.prepare(
    `INSERT INTO task_evidence
      (id, task_id, workcell_id, kind, label, status, ref, payload_json, digest, created_at)
     VALUES (?, ?, ?, 'setup', 'setup:complete', 'passed', NULL, ?, NULL, ?)`,
  ).run(
    `ev_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
    cell.agent_job_id || cell.task_id || cell.id,
    cell.id,
    JSON.stringify({ ran }),
    Date.now(),
  );
  return { ran };
}

interface RunningWorkcellService {
  key: string;
  child: ChildProcess;
  output: string;
  port: number;
  command: string[];
}

const runningWorkcellServices = new Map<string, RunningWorkcellService>();

export function markWorkcellServiceState(
  id: string,
  name: string,
  status: 'running' | 'stopped' | 'failed',
  pid?: number | null,
): void {
  const cell = getWorkcell(id);
  if (!cell) return;
  const current = parseJson<Record<string, any>>(cell.runtime_env_json, {});
  const serviceState = {
    ...(current.serviceState && typeof current.serviceState === 'object' ? current.serviceState : {}),
    [name]: { status, pid: pid ?? null, updatedAt: Date.now() },
  };
  updateWorkcellDetails(id, { runtimeEnv: { ...current, serviceState } });
}

function cleanRuntimeProcessEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(YZ_|YANZHI_)/.test(key) || ['JWT_SECRET', 'DATABASE_URL'].includes(key)) delete env[key];
  }
  return { ...env, ...extra };
}

function waitForLocalPort(port: number, timeoutMs = 15_000): Promise<void> {
  const started = Date.now();
  return new Promise((resolveReady, rejectReady) => {
    const attempt = () => {
      const socket = connect({ port, host: '127.0.0.1' });
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        if (ok) {
          resolveReady();
          return;
        }
        if (Date.now() - started >= timeoutMs) {
          rejectReady(new Error(`服务端口 ${port} 在 ${timeoutMs}ms 内未就绪`));
          return;
        }
        setTimeout(attempt, 200);
      };
      socket.setTimeout(500);
      socket.once('connect', () => finish(true));
      socket.once('error', () => finish(false));
      socket.once('timeout', () => finish(false));
    };
    attempt();
  });
}

export function listWorkcellServices(id: string) {
  const cell = getWorkcell(id);
  if (!cell) return [];
  const runtime = allocateWorkcellRuntimeEnv(id);
  const stored = parseJson<Record<string, any>>(cell.runtime_env_json, {});
  const serviceState = stored.serviceState && typeof stored.serviceState === 'object'
    ? stored.serviceState as Record<string, any>
    : {};
  const config = cell.execution_scope === 'local' && cell.worktree_path && existsSync(cell.worktree_path)
    ? readWorktreeProjectConfig(cell.worktree_path).services
    : Object.keys(runtime.ports).map((name) => ({
      name,
      portEnv: `YZ_WORKSPACE_PORT_${name.toUpperCase()}`,
      command: [] as string[],
      cwd: '',
      healthPath: '/',
    }));
  return config.map((service) => {
    const key = `${id}:${service.name}`;
    const running = runningWorkcellServices.get(key);
    const port = runtime.ports[service.name];
    const state = cell.execution_scope === 'remote'
      ? String(serviceState[service.name]?.status || 'stopped')
      : running ? 'running' : 'stopped';
    return {
      name: service.name,
      portEnv: service.portEnv,
      port: port ?? null,
      command: service.command,
      cwd: service.cwd,
      healthPath: service.healthPath,
      status: state,
      pid: running?.child.pid ?? serviceState[service.name]?.pid ?? null,
      proxyUrl: port ? `/api/workcells/${encodeURIComponent(id)}/preview/${port}${service.healthPath}` : null,
    };
  });
}

export async function startWorkcellService(id: string, name: string) {
  ensureWorkcellSchema();
  const cell = getWorkcell(id);
  if (!cell) throw new Error(`Workcell 不存在：${id}`);
  if (cell.execution_scope === 'remote') throw new Error('远程服务由执行节点启动');
  if (!cell.worktree_path || !existsSync(cell.worktree_path)) throw new Error('任务工作区尚未准备完成');
  const service = readWorktreeProjectConfig(cell.worktree_path).services.find((item) => item.name === name);
  if (!service) throw new Error(`未找到服务：${name}`);
  const key = `${id}:${name}`;
  const existing = runningWorkcellServices.get(key);
  const runtime = allocateWorkcellRuntimeEnv(id);
  const port = runtime.ports[name];
  if (!port) throw new Error(`服务 ${name} 没有分配端口`);
  if (existing && existing.child.exitCode == null) {
    return { name, port, status: 'running', pid: existing.child.pid, reused: true };
  }
  const workdir = service.cwd
    ? assertInsideWorkcellRoot(cell.worktree_path, resolve(cell.worktree_path, service.cwd))
    : cell.worktree_path;
  const child = spawn(service.command[0], service.command.slice(1), {
    cwd: workdir,
    env: cleanRuntimeProcessEnv(runtime.env),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const entry: RunningWorkcellService = { key, child, output: '', port, command: service.command };
  const capture = (buf: Buffer) => {
    if (entry.output.length < 32_000) entry.output += buf.toString('utf8').slice(0, 32_000 - entry.output.length);
  };
  child.stdout?.on('data', capture);
  child.stderr?.on('data', capture);
  child.once('exit', () => {
    if (runningWorkcellServices.get(key) === entry) runningWorkcellServices.delete(key);
  });
  runningWorkcellServices.set(key, entry);
  try {
    await waitForLocalPort(port);
  } catch (error) {
    if (child.exitCode == null) {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
    }
    runningWorkcellServices.delete(key);
    markWorkcellServiceState(id, name, 'failed', child.pid);
    throw new Error(`${(error as Error).message}${entry.output.trim() ? `\n${entry.output.trim().slice(-1200)}` : ''}`);
  }
  markWorkcellServiceState(id, name, 'running', child.pid);
  return { name, port, status: 'running', pid: child.pid, reused: false };
}

export async function stopWorkcellService(id: string, name: string): Promise<{ stopped: boolean }> {
  const key = `${id}:${name}`;
  const entry = runningWorkcellServices.get(key);
  if (!entry) return { stopped: false };
  await new Promise<void>((resolveStop) => {
    if (entry.child.exitCode != null) { resolveStop(); return; }
    const timer = setTimeout(() => {
      if (entry.child.exitCode == null) {
        try { entry.child.kill('SIGKILL'); } catch { /* ignore */ }
      }
      resolveStop();
    }, 2500);
    entry.child.once('exit', () => {
      clearTimeout(timer);
      resolveStop();
    });
    try { entry.child.kill('SIGTERM'); } catch { clearTimeout(timer); resolveStop(); }
  });
  runningWorkcellServices.delete(key);
  markWorkcellServiceState(id, name, 'stopped', null);
  return { stopped: true };
}

export async function stopAllWorkcellServices(id: string): Promise<void> {
  const names = [...runningWorkcellServices.keys()]
    .filter((key) => key.startsWith(`${id}:`))
    .map((key) => key.slice(id.length + 1));
  await Promise.all(names.map((name) => stopWorkcellService(id, name).catch(() => ({ stopped: false }))));
}

export interface WorkcellVerificationResult {
  ran: number;
  passed: number;
  failed: number;
  results: Array<{
    command: string[];
    passed: boolean;
    exitCode: number;
    output: string;
    evidenceId: string;
  }>;
  evidenceIds: string[];
  recipeDigest: string;
  headRevision: string | null;
  snapshotCommit: string | null;
}

export async function runWorkcellVerification(
  id: string,
  userId?: string | null,
  opts: {
    snapshotCommit?: string | null;
    loopId?: string | null;
    roundNo?: number | null;
  } = {},
): Promise<WorkcellVerificationResult> {
  const cell = getWorkcell(id);
  if (!cell) throw new Error(`Workcell 不存在：${id}`);
  if (cell.execution_scope === 'remote') throw new Error('远程验证由执行节点运行');
  if (!cell.worktree_path || !existsSync(cell.worktree_path)) throw new Error('任务工作区尚未准备完成');
  const commands = readWorktreeProjectConfig(cell.worktree_path).verify;
  const recipeDigest = createHash('sha256').update(JSON.stringify(commands)).digest('hex');
  const head = await runGit(cell.worktree_path, ['rev-parse', 'HEAD'], 10_000);
  const headRevision = head.ok && head.stdout.trim() ? head.stdout.trim() : cell.head_revision;
  if (!commands.length) {
    return {
      ran: 0,
      passed: 0,
      failed: 0,
      results: [],
      evidenceIds: [],
      recipeDigest,
      headRevision,
      snapshotCommit: opts.snapshotCommit || null,
    };
  }
  const runtime = allocateWorkcellRuntimeEnv(id);
  const env = cleanRuntimeProcessEnv(runtime.env);
  const results: WorkcellVerificationResult['results'] = [];
  for (const argv of commands) {
    const [command, ...args] = argv;
    const result = await new Promise<{ ok: boolean; exitCode: number; stdout: string; stderr: string; error: string }>((resolveRun) => {
      execFile(command, args, {
        cwd: cell.worktree_path!,
        env,
        timeout: 15 * 60_000,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
        encoding: 'utf8',
      }, (error, stdout, stderr) => {
        resolveRun({
          ok: !error,
          exitCode: typeof (error as any)?.code === 'number' ? (error as any).code : (error ? 1 : 0),
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          error: error ? String(error.message || error) : '',
        });
      });
    });
    const label = argv.join(' ').slice(0, 200);
    const kind = /test|spec|vitest|jest|pytest/i.test(label)
      ? 'test'
      : /build|compile|tsc|typecheck|lint/i.test(label)
        ? 'build'
        : 'verify';
    const output = `${result.stdout}\n${result.stderr}\n${result.error}`.trim();
    const evidenceId = `ev_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    db.prepare(
      `INSERT INTO task_evidence
        (id, task_id, workcell_id, kind, label, status, ref, payload_json, digest, created_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, NULL, ?)`,
    ).run(
      evidenceId,
      cell.agent_job_id || cell.task_id || cell.id,
      cell.id,
      kind,
      label,
      result.ok ? 'passed' : 'failed',
      JSON.stringify({
        command: argv,
        exitCode: result.exitCode,
        outputTail: output.slice(-12_000),
        userId: userId || cell.user_id || null,
        recipeDigest,
        snapshotCommit: opts.snapshotCommit || null,
        loopId: opts.loopId || null,
        roundNo: opts.roundNo ?? null,
      }),
      Date.now(),
    );
    results.push({
      command: argv,
      passed: result.ok,
      exitCode: result.exitCode,
      output: output.slice(-12_000),
      evidenceId,
    });
  }
  return {
    ran: results.length,
    passed: results.filter((item) => item.passed).length,
    failed: results.filter((item) => !item.passed).length,
    results,
    evidenceIds: results.map((item) => item.evidenceId),
    recipeDigest,
    headRevision,
    snapshotCommit: opts.snapshotCommit || null,
  };
}

/**
 * 取 Workcell 相对 base revision 的 diff（审查上下文包的核心输入）。
 * 无 base 或 diff 为空时返回空串（审查员会按「无 diff」口径自查证据缺口）。
 */
export async function getWorkcellDiff(id: string): Promise<string> {
  const cell = getWorkcell(id);
  if (!cell?.base_revision) return '';
  // 在 worktree 里 diff：拿的是该任务自己的改动，不含主工作区噪音
  const r = await runGit(cell.worktree_path, ['diff', cell.base_revision]);
  return r.ok ? r.stdout : '';
}

export async function readWorktreeDiff(id: string): Promise<{
  diff: string;
  changedFiles: string[];
  diffTruncated: boolean;
  headRevision: string | null;
}> {
  const cell = getWorkcell(id);
  if (!cell) return { diff: '', changedFiles: [], diffTruncated: false, headRevision: null };
  if (cell.execution_scope === 'remote') {
    const stored = parseJson<any>(cell.diff_summary_json, {});
    return {
      diff: String(stored?.diff || ''),
      changedFiles: Array.isArray(stored?.changedFiles) ? stored.changedFiles.map(String) : [],
      diffTruncated: stored?.diffTruncated === true,
      headRevision: cell.head_revision,
    };
  }
  if (!cell.worktree_path || !existsSync(cell.worktree_path)) {
    return { diff: '', changedFiles: [], diffTruncated: false, headRevision: cell.head_revision };
  }
  const revision = cell.base_revision || 'HEAD';
  const [diff, names, head] = await Promise.all([
    runGit(cell.worktree_path, ['diff', '--no-color', '--no-ext-diff', revision, '--'], 60_000, {}, 4 * 1024 * 1024),
    runGit(cell.worktree_path, ['diff', '--name-only', '--no-ext-diff', revision, '--'], 30_000),
    runGit(cell.worktree_path, ['rev-parse', 'HEAD'], 10_000),
  ]);
  const full = diff.ok ? diff.stdout : '';
  return {
    diff: full.length > 512 * 1024 ? full.slice(0, 512 * 1024) : full,
    changedFiles: names.ok ? names.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : [],
    diffTruncated: full.length > 512 * 1024,
    headRevision: head.ok ? head.stdout.trim() : cell.head_revision,
  };
}

export async function readWorktreeLatestRunDiff(id: string): Promise<{
  diff: string;
  changedFiles: string[];
  diffTruncated: boolean;
  checkpointId: string | null;
}> {
  const cell = getWorkcell(id);
  if (!cell) return { diff: '', changedFiles: [], diffTruncated: false, checkpointId: null };
  const jobId = cell.agent_job_id || cell.task_id;
  const run = jobId
    ? db.prepare(
      `SELECT id, attempt FROM agent_run
        WHERE job_id = ?
        ORDER BY attempt DESC, created_at DESC LIMIT 1`,
    ).get(jobId) as { id?: string } | undefined
    : undefined;
  const checkpoint = run?.id
    ? db.prepare(
      `SELECT id, commit_sha FROM workcell_checkpoint
        WHERE workcell_id = ? AND run_id = ?
        ORDER BY created_at ASC LIMIT 1`,
    ).get(id, run.id) as { id?: string; commit_sha?: string } | undefined
    : undefined;
  if (!checkpoint?.commit_sha || cell.execution_scope === 'remote'
      || !cell.worktree_path || !existsSync(cell.worktree_path)) {
    return { diff: '', changedFiles: [], diffTruncated: false, checkpointId: checkpoint?.id || null };
  }
  const [diff, names] = await Promise.all([
    runGit(
      cell.worktree_path,
      ['diff', '--no-color', '--no-ext-diff', checkpoint.commit_sha, '--'],
      60_000,
      {},
      4 * 1024 * 1024,
    ),
    runGit(
      cell.worktree_path,
      ['diff', '--name-only', '--no-ext-diff', checkpoint.commit_sha, '--'],
      30_000,
    ),
  ]);
  const full = diff.ok ? diff.stdout : '';
  return {
    diff: full.length > 512 * 1024 ? full.slice(0, 512 * 1024) : full,
    changedFiles: names.ok ? names.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : [],
    diffTruncated: full.length > 512 * 1024,
    checkpointId: checkpoint.id || null,
  };
}

/* ------------------------------------------------------------------ *
 * 创建 / 查询 / 状态流转
 * ------------------------------------------------------------------ */

/**
 * 创建 Workcell：分配 id、算出隔离目录、创建 worktree 与分支。
 *
 * ★ 失败处理（方案 §5.1）：
 *   - 创建 worktree 失败 ⇒ 任务不开始，抛错带具体 Git 错误；
 *   - 目录越界 ⇒ 直接拒绝（不进 git）。
 */
export async function createWorkcell(input: WorkcellCreateInput): Promise<WorkcellRow> {
  ensureWorkcellSchema();

  const repoRoot = resolve(String(input.repoRoot || ''));
  if (!repoRoot || !existsSync(repoRoot)) {
    throw new Error(`Workcell 需要有效的仓库目录：${input.repoRoot}`);
  }

  const root = resolveWorkcellRoot(input.rootDir);
  const id = `wc_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const baseRevision = (input.baseRevision || '').trim() || await resolveHeadRevision(repoRoot);

  // 分支名：默认带 cell id，保证同一仓库多个 cell 不撞分支
  const branch = assertSafeWorkcellBranch(
    (input.branch || '').trim() || `codex/workcell-${id}`,
  );

  // ★ 目录守卫：拼出来必须落在根内，否则直接拒绝（不进 git、不建目录）
  const worktreePath = buildWorkcellPath(root, id, basename(repoRoot) || 'repo');
  assertInsideWorkcellRoot(root, worktreePath);

  const now = Date.now();
  const row: WorkcellRow = {
    id,
    user_id: input.userId ?? null,
    conversation_id: input.conversationId ?? null,
    task_id: input.taskId ?? null,
    agent_job_id: null,
    plan_item_id: input.planItemId ?? null,
    goal_run_id: input.goalRunId ?? null,
    repo_root: repoRoot,
    worktree_path: worktreePath,
    branch,
    base_revision: baseRevision || null,
    executor_agent_id: input.executorAgentId ?? null,
    status: 'requested',
    verification_plan: input.verificationPlan ? JSON.stringify(input.verificationPlan) : null,
    last_error: null,
    runtime_node_id: null,
    execution_scope: 'local',
    head_revision: null,
    diff_summary_json: null,
    runtime_env_json: null,
    created_at: now,
    updated_at: now,
  };

  insertWorkcell(row);

  // requested → creating
  updateWorkcellStatus(row.id, 'creating');

  try {
    mkdirSync(root, { recursive: true });
    const addArgs = ['worktree', 'add', '-b', branch, worktreePath];
    if (baseRevision) addArgs.push(baseRevision);
    const r = await runGit(repoRoot, addArgs);
    if (!r.ok) {
      throw new Error(`创建 worktree 失败：${r.stderr || r.stdout || `exit=${r.exitCode}`}`);
    }
  } catch (error: any) {
    const message = error?.message || String(error);
    updateWorkcellStatus(row.id, 'failed');
    db.prepare('UPDATE code_workcell SET last_error = ?, updated_at = ? WHERE id = ?')
      .run(message, Date.now(), row.id);
    throw new Error(message);
  }

  // creating → ready
  return updateWorkcellStatus(row.id, 'ready');
}

function insertWorkcell(row: WorkcellRow): void {
  db.prepare(
    `INSERT INTO code_workcell
       (id, user_id, conversation_id, task_id, plan_item_id, goal_run_id,
        repo_root, worktree_path, branch, base_revision, executor_agent_id,
        status, verification_plan, last_error, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    row.id, row.user_id, row.conversation_id, row.task_id, row.plan_item_id, row.goal_run_id,
    row.repo_root, row.worktree_path, row.branch, row.base_revision, row.executor_agent_id,
    row.status, row.verification_plan, row.last_error, row.created_at, row.updated_at,
  );
}

export function getWorkcell(id: string): WorkcellRow | null {
  ensureWorkcellSchema();
  const row = db.prepare('SELECT * FROM code_workcell WHERE id = ?').get(id) as any;
  return row ? mapRow(row) : null;
}

export function listWorkcells(filter: {
  taskId?: string;
  agentJobId?: string;
  repoRoot?: string;
  status?: WorkcellStatus;
  conversationId?: string;
}): WorkcellRow[] {
  ensureWorkcellSchema();
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (filter.taskId) { clauses.push('task_id = ?'); params.push(filter.taskId); }
  if (filter.agentJobId) { clauses.push('agent_job_id = ?'); params.push(filter.agentJobId); }
  if (filter.repoRoot) { clauses.push('repo_root = ?'); params.push(resolve(filter.repoRoot)); }
  if (filter.status) { clauses.push('status = ?'); params.push(filter.status); }
  if (filter.conversationId) { clauses.push('conversation_id = ?'); params.push(filter.conversationId); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT * FROM code_workcell ${where} ORDER BY created_at DESC`).all(...params) as any[];
  return rows.map(mapRow);
}

function mapCheckpoint(row: any): WorkcellCheckpointRow {
  return {
    id: String(row.id),
    user_id: row.user_id || null,
    workcell_id: String(row.workcell_id),
    run_id: row.run_id || null,
    reason: String(row.reason || 'run_start'),
    commit_sha: String(row.commit_sha),
    head_revision: row.head_revision || null,
    created_at: Number(row.created_at) || 0,
  };
}

export function listWorkcellCheckpoints(workcellId: string, limit = 50): WorkcellCheckpointRow[] {
  ensureWorkcellSchema();
  return (db.prepare(
    `SELECT * FROM workcell_checkpoint
      WHERE workcell_id = ?
      ORDER BY created_at DESC
      LIMIT ?`,
  ).all(workcellId, Math.max(1, Math.min(Number(limit) || 50, 200))) as any[]).map(mapCheckpoint);
}

export function getWorkcellCheckpoint(id: string): WorkcellCheckpointRow | null {
  ensureWorkcellSchema();
  const row = db.prepare('SELECT * FROM workcell_checkpoint WHERE id = ?').get(id) as any;
  return row ? mapCheckpoint(row) : null;
}

/**
 * 在临时索引中把当前工作树保存成一个不可变快照 commit，不移动分支、不改当前索引。
 * 包含未提交的跟踪改动和新增的非忽略文件；被 .gitignore 排除的依赖目录不会进入快照。
 */
export async function createWorkcellCheckpoint(
  workcellId: string,
  opts: { runId?: string | null; reason?: string; userId?: string | null } = {},
): Promise<WorkcellCheckpointRow> {
  ensureWorkcellSchema();
  const cell = getWorkcell(workcellId);
  if (!cell) throw new Error(`Workcell 不存在：${workcellId}`);
  if (cell.execution_scope === 'remote') throw new Error('远程工作区的检查点由执行节点创建');
  if (!cell.worktree_path || !existsSync(cell.worktree_path)) {
    throw new Error('任务工作区目录不存在，无法创建检查点');
  }
  const head = await runGit(cell.worktree_path, ['rev-parse', 'HEAD'], 10_000);
  if (!head.ok || !head.stdout.trim()) throw new Error('任务工作区没有可用的 HEAD');
  const tempDir = mkdtempSync(join(tmpdir(), 'yz-workcell-checkpoint-'));
  const indexFile = join(tempDir, 'index');
  try {
    const env = { GIT_INDEX_FILE: indexFile };
    const read = await runGit(cell.worktree_path, ['read-tree', 'HEAD'], 30_000, env);
    if (!read.ok) throw new Error(read.stderr || read.stdout || 'read-tree 失败');
    const add = await runGit(cell.worktree_path, ['add', '-A'], 120_000, env);
    if (!add.ok) throw new Error(add.stderr || add.stdout || 'git add 失败');
    const write = await runGit(cell.worktree_path, ['write-tree'], 30_000, env);
    if (!write.ok || !write.stdout.trim()) throw new Error(write.stderr || write.stdout || 'write-tree 失败');
    const tree = write.stdout.trim();
    const commit = await runGit(
      cell.worktree_path,
      [
        '-c', 'user.name=YanZhi',
        '-c', 'user.email=yanzhi@local',
        'commit-tree', tree, '-p', head.stdout.trim(),
        '-m', `YanZhi checkpoint: ${String(opts.reason || 'run_start').slice(0, 80)}`,
      ],
      30_000,
      env,
    );
    if (!commit.ok || !commit.stdout.trim()) throw new Error(commit.stderr || commit.stdout || 'commit-tree 失败');
    const id = `cp_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = Date.now();
    db.prepare(
      `INSERT INTO workcell_checkpoint
        (id, user_id, workcell_id, run_id, reason, commit_sha, head_revision, created_at)
       VALUES (?,?,?,?,?,?,?,?)`,
    ).run(
      id, opts.userId ?? cell.user_id ?? null, workcellId, opts.runId ?? null,
      String(opts.reason || 'run_start').slice(0, 80), commit.stdout.trim(),
      head.stdout.trim(), now,
    );
    return getWorkcellCheckpoint(id)!;
  } finally {
    try { rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/** 恢复检查点前先确认本机工作区可用，并保留当前现场。 */
export async function restoreWorkcellCheckpoint(
  workcellId: string,
  checkpointId: string,
): Promise<{ checkpoint: WorkcellCheckpointRow; safetyCheckpoint: WorkcellCheckpointRow }> {
  ensureWorkcellSchema();
  const cell = getWorkcell(workcellId);
  const target = getWorkcellCheckpoint(checkpointId);
  if (!cell) throw new Error(`Workcell 不存在：${workcellId}`);
  if (!target || target.workcell_id !== workcellId) throw new Error('检查点不存在或不属于当前工作区');
  if (cell.execution_scope === 'remote') throw new Error('远程工作区暂不支持从本机恢复检查点');
  if (!cell.worktree_path || !existsSync(cell.worktree_path)) throw new Error('任务工作区目录不存在');

  const safetyCheckpoint = await createWorkcellCheckpoint(workcellId, {
    reason: `before_restore:${checkpointId}`,
  });
  const patchDir = mkdtempSync(join(tmpdir(), 'yz-workcell-restore-'));
  const patchFile = join(patchDir, 'restore.patch');
  try {
    const diff = await runGit(
      cell.worktree_path,
      ['diff', '--binary', '--full-index', 'HEAD', target.commit_sha],
      120_000,
      {},
      32 * 1024 * 1024,
    );
    if (!diff.ok) throw new Error(diff.stderr || diff.stdout || '生成恢复补丁失败');
    writeFileSync(patchFile, diff.stdout, 'utf8');
    const reset = await runGit(cell.worktree_path, ['reset', '--hard', 'HEAD'], 120_000);
    if (!reset.ok) throw new Error(reset.stderr || reset.stdout || '重置工作区失败');
    const clean = await runGit(cell.worktree_path, ['clean', '-fd'], 120_000);
    if (!clean.ok) throw new Error(clean.stderr || clean.stdout || '清理工作区失败');
    if (diff.stdout.trim()) {
      const apply = await runGit(cell.worktree_path, ['apply', '--binary', patchFile], 120_000);
      if (!apply.ok) throw new Error(apply.stderr || apply.stdout || '应用恢复补丁失败');
    }
    updateWorkcellDetails(workcellId, { headRevision: target.head_revision || null });
    return { checkpoint: target, safetyCheckpoint };
  } finally {
    try { rmSync(patchDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

function mapRow(row: any): WorkcellRow {
  return { ...row, status: row.status as WorkcellStatus } as WorkcellRow;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    const value = JSON.parse(raw);
    return value == null ? fallback : value as T;
  } catch {
    return fallback;
  }
}

/**
 * 状态流转 —— 唯一出口（非法迁移抛错，不静默接受）。
 * ★ 状态不可自报：status 只能由调度器经本函数写入。
 */
export function updateWorkcellStatus(
  id: string,
  to: WorkcellStatus,
  patch: { lastError?: string | null; executorAgentId?: string | null } = {},
): WorkcellRow {
  ensureWorkcellSchema();
  const current = getWorkcell(id);
  if (!current) throw new Error(`Workcell 不存在：${id}`);
  const next = nextWorkcellStatus(current.status, to);
  const now = Date.now();
  db.prepare(
    `UPDATE code_workcell
        SET status = ?, last_error = ?, executor_agent_id = ?, updated_at = ?
      WHERE id = ?`,
  ).run(
    next,
    patch.lastError === undefined ? current.last_error : patch.lastError,
    patch.executorAgentId === undefined ? current.executor_agent_id : patch.executorAgentId,
    now,
    id,
  );
  return getWorkcell(id)!;
}

/* ------------------------------------------------------------------ *
 * 清理
 * ------------------------------------------------------------------ */

/**
 * 清理 Workcell 的 worktree 与分支，并释放写锁。
 *
 * ★ 语义：清理**只删工作区与分支**，审计记录（code_workcell / task_evidence / code_review）
 *   全部保留 —— 方案 §5.1「删除 Workcell，保留审计记录」。
 * ★ 不用 force 删：worktree 有未提交改动时 `git worktree remove` 会失败，
 *   此时保留现场并报错（方案 §5.1 失败处理：保留 worktree 和日志）。
 */
export async function cleanupWorkcell(
  id: string,
  opts: { force?: boolean; keepBranch?: boolean } = {},
): Promise<{ removed: boolean; reason?: string }> {
  ensureWorkcellSchema();
  const row = getWorkcell(id);
  if (!row) return { removed: false, reason: `Workcell 不存在：${id}` };

  await stopAllWorkcellServices(id).catch(() => {});
  releaseWorkcellWriteLock(id);

  const args = ['worktree', 'remove'];
  if (opts.force) args.push('--force');
  args.push(row.worktree_path);
  const r = await runGit(row.repo_root, args);

  if (!r.ok) {
    const message = r.stderr || r.stdout || `exit=${r.exitCode}`;
    updateWorkcellStatus(id, 'failed', { lastError: `清理失败：${message}` });
    return { removed: false, reason: message };
  }

  // 分支删除失败不影响工作区清理结论（分支可能已被用户合并或删除）
  if (row.branch && opts.keepBranch !== true) {
    await runGit(row.repo_root, ['branch', '-D', row.branch]);
  }

  updateWorkcellStatus(id, 'cleaned');
  return { removed: true };
}

/**
 * 异常回收：应用重启后，把残留的中间态 Workcell 标记为 unknown。
 *
 * ★ 方案 §5.1：「应用重启：根据持久化状态恢复；无法安全恢复时标记为 unknown，
 *   不重复执行副作用。」
 *   —— 关键在"不重复执行"：不能假设重启后任务还在跑，也不能自动重跑（会重复副作用）。
 */
export function reconcileWorkcellsOnStartup(): { markedUnknown: number; releasedLocks: number } {
  ensureWorkcellSchema();
  const midFlight: WorkcellStatus[] = ['creating', 'running', 'verifying'];
  const rows = db
    .prepare(`SELECT id FROM code_workcell WHERE status IN (${midFlight.map(() => '?').join(',')})`)
    .all(...midFlight) as any[];
  for (const r of rows) {
    db.prepare(
      `UPDATE code_workcell
          SET status = 'unknown',
              last_error = '应用重启时该 Workcell 处于中间状态，无法安全恢复；已停止自动重试，请人工确认。',
              updated_at = ?
        WHERE id = ?`,
    ).run(Date.now(), r.id);
  }
  const releasedLocks = writeLocks.size;
  writeLocks.clear();
  return { markedUnknown: rows.length, releasedLocks };
}

/** 获取某个任务的所有 Workcell（证据视图用） */
export function listTaskWorkcells(taskId: string): WorkcellRow[] {
  return listWorkcells({ taskId });
}
