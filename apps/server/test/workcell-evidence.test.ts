/**
 * Workcell 管理器 + 交付证据中心的集成测试（2026-12-05 · Selune-Agent工程机制接入方案 §5）
 *
 * ★ 用**真 SQLite**（不是内存 mock）—— 理由：
 *   这两张表的全部价值在于"真能落库、真能按规则查出来"。
 *   用 mock 只能证明"我调用了 prepare"，证明不了 DDL 真能建表、
 *   外键/索引真能工作、状态真能从库里读回来。
 *   （"断言存在 ≠ 断言生效"）
 *
 * ★ 覆盖三条命门：
 *   ① 表真能建出来（服务端不跑 initSchema ⇒ 必须自己建，这是经典翻车点）
 *   ② 证据真落库，且"完成判定"严格按规则走（无证据 / 有 failed / 有 unknown ⇒ 都不算完成）
 *   ③ Workcell 状态流转在真实库上守得住（非法迁移抛错）
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  ensureWorkcellSchema,
  createWorkcell,
  getWorkcell,
  listWorkcells,
  updateWorkcellStatus,
  cleanupWorkcell,
  acquireWorkcellWriteLock,
  releaseWorkcellWriteLock,
  getWorkcellWriteLock,
  reconcileWorkcellsOnStartup,
} from '../src/services/workcell-manager.js';
// ★ ESM 里不能用 require（未定义，会被 try/catch 静默吞掉）—— 直接顶层 import。
import { db } from '../src/db.js';
import {
  recordEvidence,
  listTaskEvidence,
  evaluateTaskCompletion,
  buildEvidencePack,
} from '../src/services/task-evidence.js';

let repoDir = '';
let workcellRoot = '';
let gitAvailable = false;

function git(args: string[], cwd: string): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
}

beforeAll(() => {
  // 真仓库（worktree 需要真 git）
  repoDir = mkdtempSync(join(tmpdir(), 'yz-wc-repo-'));
  try {
    git(['init', '-b', 'main'], repoDir);
    git(['config', 'user.email', 'test@example.com'], repoDir);
    git(['config', 'user.name', 'test'], repoDir);
    writeFileSync(join(repoDir, 'README.md'), '# test\n');
    git(['add', '.'], repoDir);
    git(['commit', '-m', 'init'], repoDir);
    gitAvailable = true;
  } catch {
    gitAvailable = false;
  }
  workcellRoot = mkdtempSync(join(tmpdir(), 'yz-wc-root-'));
});

afterAll(() => {
  try { rmSync(repoDir, { recursive: true, force: true }); } catch { /* ignore */ }
  try { rmSync(workcellRoot, { recursive: true, force: true }); } catch { /* ignore */ }
});

describe('★ 建表：服务端必须自己能建（不依赖 initSchema）', () => {
  it('ensureWorkcellSchema 后三张表都存在', () => {
    ensureWorkcellSchema();
    const names = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table'`)
      .all()
      .map((r: any) => r.name);
    expect(names).toContain('code_workcell');
    expect(names).toContain('task_evidence');
    expect(names).toContain('code_review');
  });

  it('重复调用不报错（幂等）', () => {
    expect(() => { ensureWorkcellSchema(); ensureWorkcellSchema(); }).not.toThrow();
  });
});

describe('★ Workcell 生命周期（真 git + 真库）', () => {
  it('创建 workcell：落到根目录内、分支独立、状态 ready、库里有记录', async () => {
    if (!gitAvailable) return;   // 环境无 git 时跳过真 worktree 场景
    const cell = await createWorkcell({
      repoRoot: repoDir,
      taskId: 'task_1',
      rootDir: workcellRoot,
    });

    expect(cell.status).toBe('ready');
    expect(cell.worktree_path.startsWith(workcellRoot)).toBe(true);
    expect(cell.branch).toContain('codex/workcell-');
    expect(cell.base_revision).toBeTruthy();

    const fromDb = getWorkcell(cell.id);
    expect(fromDb).not.toBeNull();
    expect(fromDb!.status).toBe('ready');

    // 目录真的建出来了，且是独立工作区
    // ★ 路径比较必须归一化：Windows 上 `tmpdir()` 返回短路径（ADMINI~1），
    //   而 git 输出的是长路径（Administrator）—— 直接字符串比对会假红。
    const inRepo = git(['worktree', 'list'], repoDir);
    const listed = inRepo.split('\n').map((l) => l.trim().split(/\s+/)[0]);
    const target = cell.worktree_path.replace(/\\/g, '/').toLowerCase();
    const matched = listed.some((p) => {
      const norm = p.replace(/\\/g, '/').toLowerCase();
      return norm.endsWith(target.split('/').pop() || '') || norm === target;
    });
    expect(matched).toBe(true);

    const cleanup = await cleanupWorkcell(cell.id);
    expect(cleanup.removed).toBe(true);
  });

  it('非法状态迁移抛错（不允许从 running 直接跳到 merge_pending）', async () => {
    if (!gitAvailable) return;
    const cell = await createWorkcell({ repoRoot: repoDir, taskId: 'task_2', rootDir: workcellRoot });
    updateWorkcellStatus(cell.id, 'running');
    expect(() => updateWorkcellStatus(cell.id, 'merge_pending')).toThrow(/非法 Workcell 状态迁移/);
    await cleanupWorkcell(cell.id, { force: true });
  });

  it('状态可正常推进 running → verifying → review_pending → merge_pending', async () => {
    if (!gitAvailable) return;
    const cell = await createWorkcell({ repoRoot: repoDir, taskId: 'task_3', rootDir: workcellRoot });
    updateWorkcellStatus(cell.id, 'running');
    updateWorkcellStatus(cell.id, 'verifying');
    updateWorkcellStatus(cell.id, 'review_pending');
    const cell2 = updateWorkcellStatus(cell.id, 'merge_pending');
    expect(cell2.status).toBe('merge_pending');
    await cleanupWorkcell(cell.id, { force: true });
  });

  it('按 taskId 能查回 workcell 列表', async () => {
    if (!gitAvailable) return;
    const cell = await createWorkcell({ repoRoot: repoDir, taskId: 'task_list', rootDir: workcellRoot });
    const list = listWorkcells({ taskId: 'task_list' });
    expect(list.some((c) => c.id === cell.id)).toBe(true);
    await cleanupWorkcell(cell.id, { force: true });
  });

  it('仓库目录不存在时直接报错（不静默建目录）', async () => {
    await expect(createWorkcell({
      repoRoot: join(tmpdir(), 'definitely-not-a-repo-xyz'),
      rootDir: workcellRoot,
    })).rejects.toThrow(/仓库目录/);
  });
});

describe('★★ 单写入者互斥', () => {
  it('同一 workcell 第二个写入者拿不到锁', () => {
    const id = 'wc_lock_test';
    expect(acquireWorkcellWriteLock(id, 'owner_a')).toBe(true);
    expect(acquireWorkcellWriteLock(id, 'owner_b')).toBe(false);
    expect(getWorkcellWriteLock(id)?.owner).toBe('owner_a');
  });

  it('同一持有者可重入（幂等）', () => {
    const id = 'wc_lock_reentry';
    expect(acquireWorkcellWriteLock(id, 'owner_a')).toBe(true);
    expect(acquireWorkcellWriteLock(id, 'owner_a')).toBe(true);
    releaseWorkcellWriteLock(id, 'owner_a');
  });

  it('非持有者不能释放锁', () => {
    const id = 'wc_lock_release';
    acquireWorkcellWriteLock(id, 'owner_a');
    releaseWorkcellWriteLock(id, 'owner_b');
    expect(getWorkcellWriteLock(id)).not.toBeNull();
    releaseWorkcellWriteLock(id, 'owner_a');
    expect(getWorkcellWriteLock(id)).toBeNull();
  });
});

describe('★ 重启回收：中间态标记 unknown，不重复执行副作用', () => {
  it('中间态被标记为 unknown 且锁被释放', async () => {
    if (!gitAvailable) return;
    const cell = await createWorkcell({ repoRoot: repoDir, taskId: 'task_restart', rootDir: workcellRoot });
    updateWorkcellStatus(cell.id, 'running');
    acquireWorkcellWriteLock(cell.id, 'owner_a');

    const result = reconcileWorkcellsOnStartup();
    expect(result.markedUnknown).toBeGreaterThanOrEqual(1);
    expect(result.releasedLocks).toBeGreaterThanOrEqual(1);

    const after = getWorkcell(cell.id);
    expect(after!.status).toBe('unknown');
    expect(after!.last_error).toContain('重启');
    await cleanupWorkcell(cell.id, { force: true });
  });
});

describe('★★★ 证据中心：完成判定必须严格按规则', () => {
  const taskId = 'task_evidence_1';

  it('没有证据 ⇒ 不能标记为完成', () => {
    const r = evaluateTaskCompletion('task_empty');
    expect(r.completed).toBe(false);
    expect(r.reason).toContain('没有任何证据');
  });

  it('只有 passed 证据 ⇒ 可判定完成', () => {
    recordEvidence({ taskId, kind: 'command', label: 'typecheck', status: 'passed', ref: 'pnpm typecheck' });
    const r = evaluateTaskCompletion(taskId);
    expect(r.completed).toBe(true);
    expect(r.passed).toBe(1);
  });

  it('存在 failed 证据 ⇒ 不能完成（不允许改写为"应该可以通过"）', () => {
    const t = 'task_failed';
    recordEvidence({ taskId: t, kind: 'command', label: 'typecheck', status: 'passed' });
    recordEvidence({ taskId: t, kind: 'test', label: 'unit', status: 'failed', output: 'boom' });
    const r = evaluateTaskCompletion(t);
    expect(r.completed).toBe(false);
    expect(r.reason).toContain('失败证据');
  });

  it('存在 unknown 证据 ⇒ 不能完成（没验证过不算过）', () => {
    const t = 'task_unknown';
    recordEvidence({ taskId: t, kind: 'command', label: 'typecheck', status: 'passed' });
    recordEvidence({ taskId: t, kind: 'browser', label: 'page', status: 'unknown' });
    const r = evaluateTaskCompletion(t);
    expect(r.completed).toBe(false);
    expect(r.reason).toContain('未验证');
  });

  it('要求特定类型证据时，缺失即不能完成', () => {
    const t = 'task_require';
    recordEvidence({ taskId: t, kind: 'command', label: 'typecheck', status: 'passed' });
    expect(evaluateTaskCompletion(t, { requireKinds: ['test'] }).completed).toBe(false);
    recordEvidence({ taskId: t, kind: 'test', label: 'unit', status: 'passed' });
    expect(evaluateTaskCompletion(t, { requireKinds: ['test'] }).completed).toBe(true);
  });

  it('证据真落库、可查回，且带摘要哈希', () => {
    const t = 'task_list';
    recordEvidence({ taskId: t, kind: 'command', label: 'build', status: 'passed', output: 'build ok' });
    const rows = listTaskEvidence(t);
    expect(rows.length).toBe(1);
    expect(rows[0].label).toBe('build');
    expect(rows[0].digest).toMatch(/^sha256:/);
  });

  it('Evidence Pack 能组装出检查项与审查位', () => {
    const t = 'task_pack';
    recordEvidence({ taskId: t, kind: 'command', label: 'typecheck', status: 'passed' });
    recordEvidence({ taskId: t, kind: 'browser', label: 'page', status: 'passed' });
    recordEvidence({ taskId: t, kind: 'review', label: 'review', status: 'passed' });
    const pack = buildEvidencePack(t, '实现登录页');
    expect(pack.taskId).toBe(t);
    expect(pack.checks.length).toBe(1);
    expect(pack.browserChecks.length).toBe(1);
    expect(pack.review.status).toBe('passed');
    expect(pack.requirement).toBe('实现登录页');
  });
});
