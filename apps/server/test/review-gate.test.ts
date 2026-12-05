/**
 * 可选审查门禁接线的守门测试（2026-12-05 · Selune 方案 §5.3）
 *
 * ★ 用户拍板三条命门：
 *   ① **开关关 ⇒ 审查完全不触发**（默认不强制）—— 这是最重要的一条：
 *      编码任务照旧 done，不产生 code_review 行，不多调一次 LLM。
 *   ② 开关开 + 绑定 Workcell ⇒ 审查真实触发（stub 审查员），通过则 done。
 *   ③ 审查打回 ⇒ reject_count+1 且**审查反馈追加进 instruction**（修复者重跑能看到）；
 *      连续打回到上限（2 次）⇒ failed 转人工，不无限循环。
 *
 * 复用 multi-agent-plan 的模式：真 DB + 真 plan-runner 调度 + stub runSubAgent。
 */

import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { db } from '../src/db.js';
import {
  createPlan, runPlanToCompletion, registerPlanRunnerDeps,
} from '../src/services/plan-runner.js';
import { createWorkcell, cleanupWorkcell } from '../src/services/workcell-manager.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CONV = 'conv_review_gate';
const REVIEWER = 'a_builtin_code_reviewer_agent';

function mkTask() {
  return {
    id: 'task_review_gate', conversationId: CONV, userId: 'u_test',
    abortController: new AbortController(), subscribers: new Set(),
  } as any;
}

async function waitTerminal(planId: string, ms = 10000): Promise<boolean> {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const rows = db.prepare('SELECT status FROM task_plan_item WHERE plan_id = ?').all(planId) as any[];
    if (rows.length > 0 && rows.every((r) => ['done', 'failed', 'skipped'].includes(r.status))) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return false;
}

function itemRow(planId: string, key: string): any {
  return db.prepare('SELECT * FROM task_plan_item WHERE plan_id = ? AND item_key = ?').get(planId, key);
}

/** 模拟设置开关：直接写 app_config（与设置页同一条写入路径） */
function setGate(enabled: boolean): void {
  db.prepare(
    'INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
  ).run('reviewer_settings', JSON.stringify({ enabled, platformId: '', modelId: '' }), Date.now());
}

function clearGate(): void {
  db.prepare('DELETE FROM app_config WHERE key = ?').run('reviewer_settings');
}

/** 编码者返回值；审查员按脚本返回审查结论 */
let reviewScript: Array<string> = [];
let coderResult = '编码完成，产出见文件。';
let runSubAgentCalls: Array<{ agentId?: string; input?: unknown }> = [];

function installStub(): void {
  registerPlanRunnerDeps({
    runSubAgent: async (_task: any, args: any) => {
      runSubAgentCalls.push({ agentId: args.agentId, input: args.input });
      if (args.agentId === REVIEWER) {
        const next = reviewScript.shift();
        return next ?? JSON.stringify({ status: 'passed', blockingFindings: [] });
      }
      return coderResult;
    },
  });
}

let repoDir = '';
let workcellRoot = '';
let gitAvailable = false;

beforeAll(() => {
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run('u_test', 'u_test_review_gate', '!test-no-login', 0);
  db.prepare(
    'INSERT OR IGNORE INTO conversation (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
  ).run(CONV, 'u_test', '审查门禁测试', 0, 0);
  db.prepare('DELETE FROM task_plan_item WHERE conversation_id = ?').run(CONV);

  repoDir = mkdtempSync(join(tmpdir(), 'yz-gate-repo-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.email', 't@e.com'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.name', 't'], { cwd: repoDir });
    writeFileSync(join(repoDir, 'a.txt'), 'a\n');
    execFileSync('git', ['add', '.'], { cwd: repoDir });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir });
    gitAvailable = true;
  } catch { gitAvailable = false; }
  workcellRoot = mkdtempSync(join(tmpdir(), 'yz-gate-root-'));
});

afterEach(() => {
  clearGate();
  reviewScript = [];
  runSubAgentCalls = [];
  db.prepare('DELETE FROM task_plan_item WHERE conversation_id = ?').run(CONV);
  db.prepare('DELETE FROM code_review').run();
  db.prepare('DELETE FROM task_evidence WHERE task_id LIKE ?').run('task_gate%');
});

describe('★★ 开关关 ⇒ 审查完全不触发（默认不强制）', () => {
  it('没配置 + 绑定了 Workcell ⇒ 不调审查员，直接 done', async () => {
    if (!gitAvailable) return;
    installStub();
    setGate(false);   // 显式关（等价于默认）
    const cell = await createWorkcell({ repoRoot: repoDir, taskId: 'task_gate_off', rootDir: workcellRoot });
    const r = createPlan(mkTask(), { items: [{ id: 'g1', title: '实现A', agentId: 'a_coder', instruction: '写代码' }] });
    db.prepare('UPDATE task_plan_item SET workcell_id = ?, isolation_enabled = 1 WHERE plan_id = ? AND item_key = ?')
      .run(cell.id, (r as any).planId, 'g1');

    await runPlanToCompletion(mkTask(), (r as any).planId);
    expect(await waitTerminal((r as any).planId)).toBe(true);

    const row = itemRow((r as any).planId, 'g1');
    expect(row.status).toBe('done');
    expect(runSubAgentCalls.filter((c) => c.agentId === REVIEWER).length).toBe(0);
    await cleanupWorkcell(cell.id, { force: true });
  });
});

describe('★★ 开关开 ⇒ 审查真实触发', () => {
  it('审查通过 ⇒ done，且 code_review 有 passed 记录', async () => {
    if (!gitAvailable) return;
    installStub();
    setGate(true);
    reviewScript = [JSON.stringify({ status: 'passed', blockingFindings: [], nonBlockingFindings: [], missingTests: [], evidenceGaps: [] })];
    const cell = await createWorkcell({ repoRoot: repoDir, taskId: 'task_gate_pass', rootDir: workcellRoot });
    const r = createPlan(mkTask(), { items: [{ id: 'g2', title: '实现B', agentId: 'a_coder', instruction: '写代码' }] });
    db.prepare('UPDATE task_plan_item SET workcell_id = ?, isolation_enabled = 1 WHERE plan_id = ? AND item_key = ?')
      .run(cell.id, (r as any).planId, 'g2');

    await runPlanToCompletion(mkTask(), (r as any).planId);
    expect(await waitTerminal((r as any).planId)).toBe(true);

    const row = itemRow((r as any).planId, 'g2');
    expect(row.status).toBe('done');
    expect(runSubAgentCalls.filter((c) => c.agentId === REVIEWER).length).toBe(1);
    const review = db.prepare('SELECT * FROM code_review WHERE workcell_id = ?').get(cell.id) as any;
    expect(review).toBeTruthy();
    expect(review.status).toBe('passed');
    // 审查员的上下文包里带 diff 与需求
    const call = runSubAgentCalls.find((c) => c.agentId === REVIEWER);
    expect(String(call!.input)).toContain('实现B');
    await cleanupWorkcell(cell.id, { force: true });
  });

  it('★ 审查打回 ⇒ reject_count+1 且反馈追加进 instruction，修复后通过', async () => {
    if (!gitAvailable) return;
    installStub();
    setGate(true);
    reviewScript = [
      JSON.stringify({ status: 'changes_requested', blockingFindings: [{ title: '空指针', file: 'src/a.ts', line: 10, reason: '可能为 undefined' }], nonBlockingFindings: [], missingTests: [], evidenceGaps: [] }),
      JSON.stringify({ status: 'passed', blockingFindings: [], nonBlockingFindings: [], missingTests: [], evidenceGaps: [] }),
    ];
    const cell = await createWorkcell({ repoRoot: repoDir, taskId: 'task_gate_reject', rootDir: workcellRoot });
    const r = createPlan(mkTask(), { items: [{ id: 'g3', title: '实现C', agentId: 'a_coder', instruction: '写代码' }] });
    db.prepare('UPDATE task_plan_item SET workcell_id = ?, isolation_enabled = 1 WHERE plan_id = ? AND item_key = ?')
      .run(cell.id, (r as any).planId, 'g3');

    await runPlanToCompletion(mkTask(), (r as any).planId);
    expect(await waitTerminal((r as any).planId)).toBe(true);

    const row = itemRow((r as any).planId, 'g3');
    expect(row.status).toBe('done');
    expect(row.reject_count).toBe(1);
    // ★ 反馈真的进了 instruction（修复者重跑时能看到），且编码者被调了两次
    expect(row.instruction).toContain('审查反馈');
    expect(row.instruction).toContain('src/a.ts');
    expect(runSubAgentCalls.filter((c) => c.agentId === REVIEWER).length).toBe(2);
    expect(db.prepare('SELECT COUNT(*) c FROM code_review WHERE workcell_id = ?').get(cell.id).c).toBe(2);
    await cleanupWorkcell(cell.id, { force: true });
  });

  it('★★ 连续打回到上限（2 次）⇒ failed 转人工，不再无限循环', async () => {
    if (!gitAvailable) return;
    installStub();
    setGate(true);
    const alwaysBlock = JSON.stringify({
      status: 'changes_requested',
      blockingFindings: [{ title: 'x', file: 'a.ts', reason: 'y' }],
      nonBlockingFindings: [], missingTests: [], evidenceGaps: [],
    });
    reviewScript = [alwaysBlock, alwaysBlock, alwaysBlock, alwaysBlock, alwaysBlock];   // 永不过
    const cell = await createWorkcell({ repoRoot: repoDir, taskId: 'task_gate_human', rootDir: workcellRoot });
    const r = createPlan(mkTask(), { items: [{ id: 'g4', title: '实现D', agentId: 'a_coder', instruction: '写代码' }] });
    db.prepare('UPDATE task_plan_item SET workcell_id = ?, isolation_enabled = 1 WHERE plan_id = ? AND item_key = ?')
      .run(cell.id, (r as any).planId, 'g4');

    await runPlanToCompletion(mkTask(), (r as any).planId);
    expect(await waitTerminal((r as any).planId)).toBe(true);

    const row = itemRow((r as any).planId, 'g4');
    expect(row.status).toBe('failed');
    expect(row.reject_count).toBe(2);
    expect(row.error_summary).toContain('转人工');
    // 审查恰好 3 次（初次 + 2 轮修复），第 3 次触发上限
    expect(runSubAgentCalls.filter((c) => c.agentId === REVIEWER).length).toBe(3);
    await cleanupWorkcell(cell.id, { force: true });
  });

  it('审查输出无法解析 ⇒ 视为阻断并打回（不能因审查挂了就放行）', async () => {
    if (!gitAvailable) return;
    installStub();
    setGate(true);
    reviewScript = ['我觉得代码没问题。'];
    const cell = await createWorkcell({ repoRoot: repoDir, taskId: 'task_gate_bad', rootDir: workcellRoot });
    const r = createPlan(mkTask(), { items: [{ id: 'g5', title: '实现E', agentId: 'a_coder', instruction: '写代码' }] });
    db.prepare('UPDATE task_plan_item SET workcell_id = ?, isolation_enabled = 1 WHERE plan_id = ? AND item_key = ?')
      .run(cell.id, (r as any).planId, 'g5');

    // 只跑一轮（不等终态——打回后还需要编码者再跑，此处 stub 会继续走，最终也会 done/上限）
    await runPlanToCompletion(mkTask(), (r as any).planId);
    expect(await waitTerminal((r as any).planId)).toBe(true);
    // 打回后重跑，审查脚本空了 ⇒ 默认 passed ⇒ 最终 done
    const row = itemRow((r as any).planId, 'g5');
    expect(row.reject_count).toBe(1);
    expect(row.instruction).toContain('证据缺口');
    await cleanupWorkcell(cell.id, { force: true });
  });
});
