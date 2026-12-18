/**
 * 合并队列（2026-12-05 · Selune-Agent工程机制接入方案 §5.1「合并队列」）
 *
 * ★ 用户已确认的口径：**自动合并默认关闭**。
 *   验证通过 + 审查通过的 Workcell 只进入「待合并」队列，
 *   由用户在界面上点确认才真正合并；且**默认不 push 到远端**。
 *   理由：自动合入 + 自动推送会把"Agent 写错了"直接变成"代码进主干"。
 *
 * ★ 三条硬边界（方案 §7.2）：
 *   ① 自动创建/删除 worktree ≠ 允许自动 push —— push 仍走独立授权；
 *   ② 合并前必须校验 base revision —— base 变了说明别人也在改，不能盲合；
 *   ③ 冲突时停止自动流程，进入人工处理 —— 不做强推/硬 reset 清理用户改动。
 *
 * ★ 本模块只做**判定与执行合并**，不负责"谁批准"（那是界面与授权层的事）。
 */

import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  evaluateMergeEligibility,
  type MergeDecision,
} from './workcell-core.js';
import { db } from '../db.js';
import {
  getWorkcell,
  listWorkcells,
  updateWorkcellStatus,
  type WorkcellRow,
} from './workcell-manager.js';
import { latestReview } from './code-review.js';

export interface MergeOutcome {
  merged: boolean;
  decision: MergeDecision;
  /** 合并产生的 commit（成功时） */
  commit?: string;
  error?: string;
}

export interface MergeQueueItem {
  workcellId: string;
  taskId: string | null;
  branch: string | null;
  baseRevision: string | null;
  status: string;
  reviewStatus: string;
  blockingCount: number;
  readyAt: number;
}

/** 自动合并总闸 —— 默认关闭（用户 2026-12-05 拍板） */
let autoMergeEnabled = false;

export function isAutoMergeEnabled(): boolean {
  return autoMergeEnabled;
}

/** 打开/关闭自动合并（默认关闭；打开也仍不 push） */
export function setAutoMergeEnabled(enabled: boolean): void {
  autoMergeEnabled = enabled === true;
}

function runGit(repo: string, args: string[], timeoutMs = 120_000): Promise<{ ok: boolean; stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolvePromise) => {
    execFile('git', ['-C', repo, ...args], {
      timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true, encoding: 'utf8',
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

/** 取仓库当前 HEAD */
export async function currentHead(repo: string): Promise<string> {
  const r = await runGit(repo, ['rev-parse', 'HEAD']);
  return r.ok ? r.stdout.trim() : '';
}

async function applyRemoteWorkcellPatch(cell: WorkcellRow, head: string): Promise<MergeOutcome> {
  let stored: any = {};
  try { stored = JSON.parse(cell.diff_summary_json || '{}'); } catch { stored = {}; }
  const diff = String(stored.diff || '');
  const changedFiles: string[] = [];
  if (Array.isArray(stored.changedFiles)) {
    for (const item of stored.changedFiles) {
      const file = String(item || '').trim();
      if (file && !changedFiles.includes(file)) changedFiles.push(file);
    }
  }
  if (stored.diffTruncated === true) {
    return {
      merged: false,
      decision: { action: 'blocked', reason: '远程差异被截断，无法安全合入；请回传完整补丁' },
    };
  }
  if (!diff.trim() && !changedFiles.length) {
    updateWorkcellStatus(cell.id, 'merged');
    return { merged: true, decision: { action: 'merge', reason: '任务没有改动，已标记完成' }, commit: head };
  }
  if (!diff.trim()) {
    return {
      merged: false,
      decision: { action: 'blocked', reason: '远程改动缺少可应用补丁' },
    };
  }
  const tempDir = mkdtempSync(join(tmpdir(), 'yz-remote-merge-'));
  const patchFile = join(tempDir, 'remote.patch');
  try {
    writeFileSync(patchFile, diff, 'utf8');
    const apply = await runGit(cell.repo_root, ['apply', '--binary', '--whitespace=nowarn', patchFile]);
    if (!apply.ok) {
      const message = apply.stderr || apply.stdout || `exit=${apply.exitCode}`;
      updateWorkcellStatus(cell.id, 'merge_pending', { lastError: `远程补丁应用失败：${message}` });
      return {
        merged: false,
        decision: { action: 'needs_rebase', reason: `远程补丁无法应用到主仓库：${message}` },
        error: message,
      };
    }
    if (changedFiles.length) {
      const add = await runGit(cell.repo_root, ['add', '--', ...changedFiles]);
      if (!add.ok) {
        const message = add.stderr || add.stdout || '暂存远程改动失败';
        updateWorkcellStatus(cell.id, 'merge_pending', { lastError: message });
        return { merged: false, decision: { action: 'blocked', reason: message }, error: message };
      }
    } else {
      const add = await runGit(cell.repo_root, ['add', '-u']);
      if (!add.ok) {
        const message = add.stderr || add.stdout || '暂存远程改动失败';
        updateWorkcellStatus(cell.id, 'merge_pending', { lastError: message });
        return { merged: false, decision: { action: 'blocked', reason: message }, error: message };
      }
    }
    const commit = await runGit(cell.repo_root, [
      '-c', 'user.name=YanZhi',
      '-c', 'user.email=yanzhi@local',
      'commit', '-m', `YanZhi remote workcell: ${cell.agent_job_id || cell.id}`,
    ]);
    if (!commit.ok) {
      const message = commit.stderr || commit.stdout || '提交远程改动失败';
      updateWorkcellStatus(cell.id, 'merge_pending', { lastError: message });
      return { merged: false, decision: { action: 'blocked', reason: message }, error: message };
    }
    const after = await currentHead(cell.repo_root);
    updateWorkcellStatus(cell.id, 'merged');
    return {
      merged: true,
      decision: { action: 'merge', reason: '远程任务补丁已应用到主仓库并提交（未 push）' },
      commit: after || head,
    };
  } finally {
    try { rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/**
 * 列出待合并队列。
 *
 * ★ 收录条件：status = 'merge_pending'（已验证 + 已审查通过，调度器推进到的状态）。
 *   注意：`merge_pending` 只由调度器在**验证通过且审查无阻断**时写入，
 *   所以队列本身即"已过门禁"的结果集。
 */
export function listMergeQueue(): MergeQueueItem[] {
  const cells = listWorkcells({ status: 'merge_pending' });
  return cells.map((cell) => {
    const review = latestReview(cell.id);
    return {
      workcellId: cell.id,
      taskId: cell.task_id,
      branch: cell.branch,
      baseRevision: cell.base_revision,
      status: cell.status,
      reviewStatus: review?.status || 'pending',
      blockingCount: review?.blockingFindings?.length || 0,
      readyAt: cell.updated_at,
    };
  });
}

/**
 * 合并一个 Workcell。
 *
 * @param workcellId 目标 workcell
 * @param opts.userConfirmed 用户是否已在界面点确认（默认关闭自动合并时必须为 true）
 */
export async function mergeWorkcell(
  workcellId: string,
  opts: { userConfirmed?: boolean } = {},
): Promise<MergeOutcome> {
  const cell = getWorkcell(workcellId);
  if (!cell) {
    return { merged: false, decision: { action: 'blocked', reason: `Workcell 不存在：${workcellId}` } };
  }

  const review = latestReview(workcellId);
  const hasBlocking = !!(review && review.blockingFindings.length > 0);
  const head = await currentHead(cell.repo_root);
  const baseUnchanged = !cell.base_revision || cell.base_revision === head;

  const decision = evaluateMergeEligibility({
    status: cell.status,
    hasBlockingFindings: hasBlocking,
    baseUnchanged,
    autoMergeEnabled: autoMergeEnabled,
  });

  if (decision.action === 'blocked') {
    return { merged: false, decision };
  }
  if (decision.action === 'needs_rebase') {
    updateWorkcellStatus(workcellId, 'merge_pending', { lastError: decision.reason });
    return { merged: false, decision };
  }

  // ★ 自动合并关闭时：即便判定为 merge，也必须等用户确认
  if (!autoMergeEnabled && opts.userConfirmed !== true) {
    return {
      merged: false,
      decision: { action: 'merge', reason: '已进入待合并队列，等待用户确认后合并（自动合并默认关闭）' },
    };
  }

  if (cell.status === 'review_pending') {
    updateWorkcellStatus(workcellId, 'merge_pending');
  }

  if (cell.execution_scope === 'remote') {
    return applyRemoteWorkcellPatch(cell, head);
  }

  // 合并：base 未变 → fast-forward；否则先尝试 no-ff 独立提交
  const branch = cell.branch;
  if (!branch) {
    return { merged: false, decision: { action: 'blocked', reason: 'Workcell 缺少分支名，无法合并' } };
  }

  // Agent 改动通常在 worktree 工作区中尚未提交。用户确认合并后，先在任务分支落一个提交，
  // 再走 ff-only 合并；主工作区有冲突改动时 Git 会拒绝，保持人工处理边界。
  if (!cell.execution_scope || cell.execution_scope === 'local') {
    if (!cell.worktree_path || !cell.worktree_path.trim()) {
      return { merged: false, decision: { action: 'blocked', reason: 'Workcell 缺少本地工作目录' } };
    }
    const status = await runGit(cell.worktree_path, ['status', '--porcelain']);
    if (!status.ok) {
      return {
        merged: false,
        decision: { action: 'blocked', reason: `无法读取任务工作区状态：${status.stderr || status.stdout}` },
      };
    }
    if (status.stdout.trim()) {
      const add = await runGit(cell.worktree_path, ['add', '-A']);
      if (!add.ok) {
        return {
          merged: false,
          decision: { action: 'blocked', reason: `暂存任务改动失败：${add.stderr || add.stdout}` },
        };
      }
      const title = `YanZhi workcell: ${cell.agent_job_id || cell.id}`.slice(0, 120);
      const commit = await runGit(cell.worktree_path, [
        '-c', 'user.name=YanZhi',
        '-c', 'user.email=yanzhi@local',
        'commit', '-m', title,
      ]);
      if (!commit.ok) {
        return {
          merged: false,
          decision: { action: 'blocked', reason: `提交任务改动失败：${commit.stderr || commit.stdout}` },
        };
      }
    }
  }

  const ff = await runGit(cell.repo_root, ['merge', '--ff-only', branch]);
  let commit = head;
  if (!ff.ok) {
    // fast-forward 失败 ⇒ 冲突或非快进，停止自动流程（不硬推、不强 reset）
    const message = ff.stderr || ff.stdout || `exit=${ff.exitCode}`;
    updateWorkcellStatus(workcellId, 'merge_pending', { lastError: `合并失败：${message}` });
    return {
      merged: false,
      decision: { action: 'needs_rebase', reason: `合并失败，需人工处理：${message}` },
      error: message,
    };
  }

  const after = await currentHead(cell.repo_root);
  commit = after || head;
  updateWorkcellStatus(workcellId, 'merged');

  // ★ 不 push —— 自动合并也不推远端（方案 §7.2 / §5.1 第 5 条）
  return { merged: true, decision, commit };
}

/**
 * 把被打回的修复轮次记回计划项。
 * 计数存在计划项上，便于重启后仍能正确判断"是否超过自动打回上限"。
 */
export function recordRejectRound(planItemId: string): number {
  const row = db.prepare('SELECT reject_count FROM task_plan_item WHERE id = ?').get(planItemId) as any;
  const next = (Number(row?.reject_count) || 0) + 1;
  db.prepare('UPDATE task_plan_item SET reject_count = ?, updated_at = ? WHERE id = ?')
    .run(next, Date.now(), planItemId);
  return next;
}

export function getRejectCount(planItemId: string): number {
  const row = db.prepare('SELECT reject_count FROM task_plan_item WHERE id = ?').get(planItemId) as any;
  return Number(row?.reject_count) || 0;
}
