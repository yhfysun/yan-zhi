/**
 * 计划项 ↔ Workcell 接入层（2026-12-05 · Selune-Agent工程机制接入方案 §5.1 / §8 P0）
 *
 * ★ 为什么单独一层，而不是直接把 Workcell 塞进 plan-runner：
 *   plan_tasks 的并行项目前**共享主工作目录**（`resolveWorkspaceDir`），
 *   这是既有语义。方案 §5.1 要的是「编码类计划项默认在独立 worktree 执行」。
 *   直接改 plan-runner 会连带改变：
 *     · 产物落盘位置（现在落在会话产物目录，改后落在 worktree 里）
 *     · 验收器的工作目录（verify 的 path 基准）
 *     · `{{artifact:}}` 引用的路径解析
 *   ⇒ 影响面远超"加个隔离"。所以这里做成**显式开启**的接入层：
 *     计划项带 `isolation_enabled=1` 才走 Workcell，其余保持原样。
 *
 * ★ 调度规则（方案 §5.1「调度规则」）：
 *   ① 只有涉及代码写入/构建/测试/依赖变更的计划项才申请 Workcell；
 *   ② 只读探索、检索、文档分析仍用主工作区；
 *   ③ 同一 Workcell 同时只允许一个写入 Agent；
 *   ④ 同一仓库可并行多个 Workcell，但必须独立分支与目录；
 *   ⑤ 默认从确认的 baseRevision 创建，不隐式跟随最新 HEAD；
 *   ⑥ Workcell 目录必须位于言智管理的临时工作区。
 */

import { db } from '../db.js';
import {
  createWorkcell,
  getWorkcell,
  updateWorkcellStatus,
  acquireWorkcellWriteLock,
  releaseWorkcellWriteLock,
  cleanupWorkcell,
  type WorkcellRow,
} from './workcell-manager.js';
import { recordEvidence, evaluateTaskCompletion } from './task-evidence.js';

/** 计划项的隔离配置 */
export interface PlanItemIsolationPlan {
  planItemId: string;
  taskId: string | null;
  repoRoot: string;
  /** 该计划项是否需要隔离执行（写代码类才需要） */
  isolationEnabled: boolean;
  /** 验收标准（写入 workcell.verification_plan） */
  verificationPlan?: unknown;
  executorAgentId?: string | null;
  baseRevision?: string | null;
}

/** 计划项行（只取接入需要的字段） */
interface PlanItemIsolationRow {
  id: string;
  plan_id: string;
  conversation_id: string;
  task_id: string | null;
  title: string;
  instruction: string;
  agent_id: string;
  workcell_id: string | null;
  isolation_enabled: number;
  reject_count: number;
}

/**
 * 判定一个计划项是否属于"需要隔离的编码类"。
 *
 * ★ 按**关键词与工具**判定，而不是让模型自己声明 —— 模型声明不可信。
 *   判据来自方案 §5.1 调度规则①②。
 */
const WRITE_INTENT_PATTERNS = [
  /实现|新增|添加|编写|开发|重构|修复|修改|删除|替换|重写|迁移/i,
  /implement|add|create|write|refactor|fix|modify|remove|replace|migrate|build/i,
];

const READ_ONLY_PATTERNS = [
  /只读|仅查看|查|检索|搜索|调研|汇总|列出|盘点|分析|解释|说明/i,
  /read[- ]?only|search|look ?up|list|survey|explain|summar/i,
];

export function classifyPlanItemIsolation(input: {
  title: string;
  instruction: string;
  tools?: string[];
}): { needsIsolation: boolean; reason: string } {
  const text = `${input.title}\n${input.instruction}`;
  const tools = input.tools || [];

  // 工具里出现写类工具 ⇒ 需要隔离（这是最强的信号）
  const writeTools = tools.filter((t) =>
    /file_write|file_edit|cmd_exec|python_exec|code_verify|publish|git_worktree/i.test(t));
  if (writeTools.length) {
    return { needsIsolation: true, reason: `声明了写类工具：${writeTools.join('、')}` };
  }

  // 明确只读 ⇒ 不隔离
  if (READ_ONLY_PATTERNS.some((p) => p.test(text))) {
    return { needsIsolation: false, reason: '判定为只读探索类，按方案规则②使用主工作区' };
  }

  // 出现写入意图词 ⇒ 需要隔离
  if (WRITE_INTENT_PATTERNS.some((p) => p.test(text))) {
    return { needsIsolation: true, reason: '包含代码写入意图，按方案规则①申请 Workcell' };
  }

  return { needsIsolation: false, reason: '未检测到写入意图，默认使用主工作区（保守策略）' };
}

/** 读取计划项的隔离状态 */
export function getPlanItemIsolation(planItemId: string): PlanItemIsolationRow | null {
  const row = db.prepare(
    `SELECT id, plan_id, conversation_id, task_id, title, instruction, agent_id,
            workcell_id, isolation_enabled, reject_count
       FROM task_plan_item WHERE id = ?`,
  ).get(planItemId) as any;
  return row || null;
}

/**
 * 为计划项准备隔离工作区。
 *
 * ★ 幂等：已绑定 workcell 时直接返回（重启后重复调用不会建第二个 worktree）。
 */
export async function preparePlanItemWorkcell(
  planItemId: string,
  opts: { repoRoot: string; rootDir?: string | null },
): Promise<{ cell: WorkcellRow | null; created: boolean; reason: string }> {
  const item = getPlanItemIsolation(planItemId);
  if (!item) {
    return { cell: null, created: false, reason: `计划项不存在：${planItemId}` };
  }

  if (item.workcell_id) {
    const existing = getWorkcell(item.workcell_id);
    if (existing) {
      return { cell: existing, created: false, reason: '已绑定 Workcell，复用现有隔离工作区' };
    }
    // 记录指向的 workcell 已消失（被清理）⇒ 清空引用，重新创建
    db.prepare('UPDATE task_plan_item SET workcell_id = NULL WHERE id = ?').run(planItemId);
  }

  const cell = await createWorkcell({
    repoRoot: opts.repoRoot,
    userId: null,
    conversationId: item.conversation_id,
    taskId: item.task_id,
    planItemId,
    executorAgentId: item.agent_id,
    rootDir: opts.rootDir ?? null,
  });

  db.prepare('UPDATE task_plan_item SET workcell_id = ?, isolation_enabled = 1, updated_at = ? WHERE id = ?')
    .run(cell.id, Date.now(), planItemId);

  return { cell, created: true, reason: '已创建隔离 Workcell' };
}

/**
 * 计划项执行期间的写入锁。
 * ★ 返回 false 表示"这个 workcell 已有别人在写"⇒ 该计划项应当失败或等待，
 *   而不是两个 Agent 同时改同一个目录。
 */
export function lockPlanItemWorkcell(planItemId: string): { ok: boolean; workcellId: string | null; reason: string } {
  const item = getPlanItemIsolation(planItemId);
  if (!item?.workcell_id) {
    return { ok: true, workcellId: null, reason: '该计划项未启用隔离' };
  }
  const owner = `${item.workcell_id}:${item.id}`;
  const ok = acquireWorkcellWriteLock(item.workcell_id, owner);
  return {
    ok,
    workcellId: item.workcell_id,
    reason: ok ? '已获取写入锁' : '该 Workcell 已有写入执行者，拒绝并发写入',
  };
}

export function unlockPlanItemWorkcell(planItemId: string): void {
  const item = getPlanItemIsolation(planItemId);
  if (!item?.workcell_id) return;
  releaseWorkcellWriteLock(item.workcell_id, `${item.workcell_id}:${item.id}`);
}

/**
 * 记录计划项的验证证据。
 *
 * ★ 关键：**验证失败必须落成 failed 证据**，不能只在错误消息里说"验收未通过"。
 *   否则 `evaluateTaskCompletion` 看不到失败证据，任务会被误判为可完成。
 */
export function recordPlanItemVerification(
  planItemId: string,
  input: {
    taskId: string | null;
    checks: Array<{ label: string; passed: boolean; ref?: string | null; output?: string | null }>;
  },
): { passed: number; failed: number } {
  const item = getPlanItemIsolation(planItemId);
  const workcellId = item?.workcell_id || null;
  const taskId = input.taskId || item?.task_id || `plan_item:${planItemId}`;

  let passed = 0;
  let failed = 0;
  for (const check of input.checks) {
    if (check.passed) passed++;
    else failed++;
    recordEvidence({
      taskId,
      workcellId,
      kind: 'test',
      label: check.label,
      status: check.passed ? 'passed' : 'failed',
      ref: check.ref ?? null,
      output: check.output ?? null,
      payload: { planItemId },
    });
  }
  return { passed, failed };
}

/**
 * 判定计划项是否满足「可交付」。
 * ★ 无证据 ⇒ 不可交付（方案 §5.2 规则①）。
 */
export function isPlanItemDeliverable(planItemId: string): { deliverable: boolean; reason: string } {
  const item = getPlanItemIsolation(planItemId);
  if (!item) return { deliverable: false, reason: '计划项不存在' };
  const taskId = item.task_id || `plan_item:${planItemId}`;
  const r = evaluateTaskCompletion(taskId);
  return { deliverable: r.completed, reason: r.reason };
}

/** 推进 Workcell 状态（计划项执行流程用） */
export function advancePlanItemWorkcell(planItemId: string, to: Parameters<typeof updateWorkcellStatus>[1]): WorkcellRow | null {
  const item = getPlanItemIsolation(planItemId);
  if (!item?.workcell_id) return null;
  return updateWorkcellStatus(item.workcell_id, to);
}

/** 清理计划项的 Workcell（保留审计记录） */
export async function cleanupPlanItemWorkcell(planItemId: string, opts: { force?: boolean } = {}): Promise<boolean> {
  const item = getPlanItemIsolation(planItemId);
  if (!item?.workcell_id) return false;
  const r = await cleanupWorkcell(item.workcell_id, opts);
  return r.removed;
}
