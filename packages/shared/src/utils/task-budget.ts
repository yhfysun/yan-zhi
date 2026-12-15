/**
 * 任务预算（2026-12-15）—— 就一个意思：**这个任务最多花多少钱（¥），到点停**。
 *
 * ★ 刻意极简：不设步数/token/时长那些花活。`maxCostCny > 0` = 启用并在累计花费到该金额时停止；
 *   `0 / 未设` = 不自动停（默认，与旧「费用只提醒不停」行为一致）。
 *
 * 三层优先级（缺省逐级回落）：会话覆盖 session > 智能体 config task > 全局 global > 默认(0)。
 * 金额口径与现有费用账本一致（`conversation_usage.cost_cny`），纯函数判定、无副作用、可单测。
 */

export interface TaskBudgetConfig {
  /** 费用预算上限（元）。0/未设 = 不自动停；> 0 = 累计花费到达即停。 */
  maxCostCny: number;
}

/** 出厂默认：不自动停（零回归）。 */
export const DEFAULT_TASK_BUDGET: TaskBudgetConfig = { maxCostCny: 0 };

export interface TaskBudgetSources {
  session?: Partial<TaskBudgetConfig> | null;
  task?: Partial<TaskBudgetConfig> | null;
  global?: Partial<TaskBudgetConfig> | null;
}

/** 取第一个"显式设了且 > 0"的金额；都没有 → 0（不停）。会话填了就赢，没填回落智能体，再回落全局。 */
export function resolveTaskBudget(s: TaskBudgetSources): TaskBudgetConfig {
  const pick = (n?: number | null) => (typeof n === 'number' && n > 0 ? n : undefined);
  const v = pick(s.session?.maxCostCny) ?? pick(s.task?.maxCostCny) ?? pick(s.global?.maxCostCny);
  return { maxCostCny: v ?? 0 };
}

/** 到点判定：预算 > 0 且累计已用 ≥ 预算 → 停。纯函数、可单测。 */
export function shouldAutoStop(cfg: TaskBudgetConfig, usedCny: number): { stop: boolean; reason?: string } {
  if (cfg.maxCostCny > 0 && usedCny >= cfg.maxCostCny) {
    return { stop: true, reason: `本任务费用已达预算上限 ¥${cfg.maxCostCny.toFixed(2)}（已花约 ¥${usedCny.toFixed(2)}），已停止。如需继续：调高预算或留空。` };
  }
  return { stop: false };
}
