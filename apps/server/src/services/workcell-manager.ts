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

import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { db } from '../db.js';
import {
  WORKCELL_DDL, TASK_EVIDENCE_DDL, CODE_REVIEW_DDL,
} from '@yan-zhi/core';
import {
  assertInsideWorkcellRoot, assertSafeWorkcellBranch, buildWorkcellPath,
  nextWorkcellStatus, resolveWorkcellRoot,
  type WorkcellStatus,
} from './workcell-core.js';

export interface WorkcellRow {
  id: string;
  user_id: string | null;
  conversation_id: string | null;
  task_id: string | null;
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
  created_at: number;
  updated_at: number;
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
  db.exec(WORKCELL_DDL);
  db.exec(TASK_EVIDENCE_DDL);
  db.exec(CODE_REVIEW_DDL);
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

function runGit(repo: string, args: string[], timeoutMs = 120_000): Promise<GitResult> {
  return new Promise((resolvePromise) => {
    execFile('git', ['-C', repo, ...args], {
      timeout: timeoutMs,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
      encoding: 'utf8',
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
  status?: WorkcellStatus;
  conversationId?: string;
}): WorkcellRow[] {
  ensureWorkcellSchema();
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (filter.taskId) { clauses.push('task_id = ?'); params.push(filter.taskId); }
  if (filter.status) { clauses.push('status = ?'); params.push(filter.status); }
  if (filter.conversationId) { clauses.push('conversation_id = ?'); params.push(filter.conversationId); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT * FROM code_workcell ${where} ORDER BY created_at DESC`).all(...params) as any[];
  return rows.map(mapRow);
}

function mapRow(row: any): WorkcellRow {
  return { ...row, status: row.status as WorkcellStatus } as WorkcellRow;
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
export async function cleanupWorkcell(id: string, opts: { force?: boolean } = {}): Promise<{ removed: boolean; reason?: string }> {
  ensureWorkcellSchema();
  const row = getWorkcell(id);
  if (!row) return { removed: false, reason: `Workcell 不存在：${id}` };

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
  if (row.branch) {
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
