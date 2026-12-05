/**
 * 计划项 ↔ Workcell 接入层的守门测试（2026-12-05 · Selune-Agent工程机制接入方案 §5.1）
 *
 * ★ 三条命门：
 *   ① 隔离判定：写类才隔离，只读探索不隔离（判错方向会白建 worktree 或漏隔离）；
 *   ② 单写入者互斥：同一 workcell 第二个执行者必须拿不到锁；
 *   ③ 验证失败必须落成 failed 证据 —— 否则"验收未通过"只存在于错误消息里，
 *      `evaluateTaskCompletion` 看不到它 ⇒ 任务被误判为可交付。
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { db } from '../src/db.js';
import {
  classifyPlanItemIsolation,
  getPlanItemIsolation,
  preparePlanItemWorkcell,
  lockPlanItemWorkcell,
  unlockPlanItemWorkcell,
  recordPlanItemVerification,
  isPlanItemDeliverable,
  cleanupPlanItemWorkcell,
} from '../src/services/plan-item-workcell.js';

let repoDir = '';
let workcellRoot = '';
let gitAvailable = false;

function git(args: string[], cwd: string): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
}

function insertPlanItem(id: string, opts: {
  title: string; instruction: string; agentId: string; taskId?: string | null;
}): void {
  const now = Date.now();
  db.prepare(
    `INSERT INTO task_plan_item
       (id, plan_id, conversation_id, task_id, item_key, seq, title, agent_id, instruction,
        depends_on_json, status, attempts, artifact_ids_json, evidence_json, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, 'plan_test', 'conv_test', opts.taskId ?? null, id, 1,
    opts.title, opts.agentId, opts.instruction,
    '[]', 'pending', 0, '[]', '[]', now, now,
  );
}

beforeAll(() => {
  repoDir = mkdtempSync(join(tmpdir(), 'yz-piw-repo-'));
  try {
    git(['init', '-b', 'main'], repoDir);
    git(['config', 'user.email', 'test@example.com'], repoDir);
    git(['config', 'user.name', 'test'], repoDir);
    writeFileSync(join(repoDir, 'a.txt'), 'a\n');
    git(['add', '.'], repoDir);
    git(['commit', '-m', 'init'], repoDir);
    gitAvailable = true;
  } catch {
    gitAvailable = false;
  }
  workcellRoot = mkdtempSync(join(tmpdir(), 'yz-piw-root-'));
});

afterAll(() => {
  try { rmSync(repoDir, { recursive: true, force: true }); } catch { /* ignore */ }
  try { rmSync(workcellRoot, { recursive: true, force: true }); } catch { /* ignore */ }
});

describe('★★ 隔离判定：写类才隔离', () => {
  it('声明了写类工具 ⇒ 需要隔离', () => {
    const r = classifyPlanItemIsolation({
      title: '实现登录页', instruction: '写一个登录组件', tools: ['file_write', 'file_read'],
    });
    expect(r.needsIsolation).toBe(true);
  });

  it('含代码写入意图（中文）⇒ 需要隔离', () => {
    const r = classifyPlanItemIsolation({
      title: '重构支付模块', instruction: '把旧的逻辑改掉并补测试', tools: [],
    });
    expect(r.needsIsolation).toBe(true);
  });

  it('含代码写入意图（英文）⇒ 需要隔离', () => {
    const r = classifyPlanItemIsolation({
      title: 'fix login bug', instruction: 'implement the missing validation', tools: [],
    });
    expect(r.needsIsolation).toBe(true);
  });

  it('★ 只读探索类 ⇒ 不隔离（不白建 worktree）', () => {
    const r = classifyPlanItemIsolation({
      title: '调研现有实现', instruction: '只读查看代码结构并总结，不做任何修改', tools: ['file_read'],
    });
    expect(r.needsIsolation).toBe(false);
  });

  it('英文只读类 ⇒ 不隔离', () => {
    const r = classifyPlanItemIsolation({
      title: 'survey the repo', instruction: 'read-only lookup, explain the structure', tools: [],
    });
    expect(r.needsIsolation).toBe(false);
  });

  it('无明显信号 ⇒ 保守不隔离', () => {
    const r = classifyPlanItemIsolation({ title: 'x', instruction: 'y', tools: [] });
    expect(r.needsIsolation).toBe(false);
    expect(r.reason).toContain('保守');
  });
});

describe('★★ Workcell 绑定与幂等', () => {
  it('准备后计划项绑定到 workcell，且目录在根内', async () => {
    if (!gitAvailable) return;
    insertPlanItem('pi_1', { title: '实现登录页', instruction: '写代码', agentId: 'a_x', taskId: 'task_pi1' });
    const r = await preparePlanItemWorkcell('pi_1', { repoRoot: repoDir, rootDir: workcellRoot });
    expect(r.created).toBe(true);
    expect(r.cell).not.toBeNull();
    expect(r.cell!.worktree_path.startsWith(workcellRoot)).toBe(true);

    const item = getPlanItemIsolation('pi_1');
    expect(item!.workcell_id).toBe(r.cell!.id);
    expect(item!.isolation_enabled).toBe(1);

    await cleanupPlanItemWorkcell('pi_1', { force: true });
  });

  it('★ 重复准备是幂等的（不会建第二个 worktree）', async () => {
    if (!gitAvailable) return;
    insertPlanItem('pi_2', { title: '实现注册页', instruction: '写代码', agentId: 'a_x', taskId: 'task_pi2' });
    const first = await preparePlanItemWorkcell('pi_2', { repoRoot: repoDir, rootDir: workcellRoot });
    const second = await preparePlanItemWorkcell('pi_2', { repoRoot: repoDir, rootDir: workcellRoot });
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.cell!.id).toBe(first.cell!.id);
    expect(second.reason).toContain('复用');
    await cleanupPlanItemWorkcell('pi_2', { force: true });
  });

  it('计划项不存在时返回明确原因，不抛未捕获异常', async () => {
    const r = await preparePlanItemWorkcell('pi_not_exist', { repoRoot: repoDir, rootDir: workcellRoot });
    expect(r.cell).toBeNull();
    expect(r.reason).toContain('不存在');
  });
});

describe('★★ 单写入者互斥', () => {
  it('第二个计划项拿不到同一 workcell 的写锁', async () => {
    if (!gitAvailable) return;
    insertPlanItem('pi_3', { title: '实现A', instruction: '写代码', agentId: 'a_x', taskId: 'task_pi3' });
    insertPlanItem('pi_4', { title: '实现B', instruction: '写代码', agentId: 'a_y', taskId: 'task_pi4' });
    const a = await preparePlanItemWorkcell('pi_3', { repoRoot: repoDir, rootDir: workcellRoot });
    // 让 pi_4 指向同一个 workcell（模拟两个计划项抢同一目录）
    db.prepare('UPDATE task_plan_item SET workcell_id = ? WHERE id = ?').run(a.cell!.id, 'pi_4');

    const l1 = lockPlanItemWorkcell('pi_3');
    expect(l1.ok).toBe(true);

    const l2 = lockPlanItemWorkcell('pi_4');
    expect(l2.ok).toBe(false);
    expect(l2.reason).toContain('已有写入执行者');

    unlockPlanItemWorkcell('pi_3');
    const l3 = lockPlanItemWorkcell('pi_4');
    expect(l3.ok).toBe(true);
    unlockPlanItemWorkcell('pi_4');

    await cleanupPlanItemWorkcell('pi_3', { force: true });
  });
});

describe('★★★ 验证证据：失败必须落成 failed 证据', () => {
  it('验证失败 ⇒ 不可交付，且证据里能看到 failed', () => {
    insertPlanItem('pi_5', { title: '实现X', instruction: '写代码', agentId: 'a_x', taskId: 'task_pi5' });
    recordPlanItemVerification('pi_5', {
      taskId: 'task_pi5',
      checks: [
        { label: 'typecheck', passed: true, ref: 'pnpm typecheck' },
        { label: 'unit test', passed: false, output: '2 failed' },
      ],
    });
    const d = isPlanItemDeliverable('pi_5');
    expect(d.deliverable).toBe(false);
    expect(d.reason).toContain('失败');

    const rows = db.prepare('SELECT status FROM task_evidence WHERE task_id = ?').all('task_pi5') as any[];
    expect(rows.filter((r) => r.status === 'failed').length).toBe(1);
  });

  it('验证全过 ⇒ 可交付', () => {
    insertPlanItem('pi_6', { title: '实现Y', instruction: '写代码', agentId: 'a_x', taskId: 'task_pi6' });
    recordPlanItemVerification('pi_6', {
      taskId: 'task_pi6',
      checks: [{ label: 'typecheck', passed: true }],
    });
    const d = isPlanItemDeliverable('pi_6');
    expect(d.deliverable).toBe(true);
  });

  it('★ 没有验证证据 ⇒ 不可交付（不能自报完成）', () => {
    insertPlanItem('pi_7', { title: '实现Z', instruction: '写代码', agentId: 'a_x', taskId: 'task_pi7' });
    const d = isPlanItemDeliverable('pi_7');
    expect(d.deliverable).toBe(false);
    expect(d.reason).toContain('没有任何证据');
  });
});
