/**
 * B2-3 · 单任务轮次预算软提醒（2026-12-30）。
 *
 * 不是硬截断（避免误伤长任务 / 在收尾关头掐死），只在接近轮次预算时
 * 给模型一条「优先交付、停止新探索」的提示，每档每任务最多一次，不重复烧 token。
 *
 * 纯函数（WeakMap 仅做任务级去重），可单测。
 */
export const TURN_BUDGET_SOFT_RATIO = 0.75;
export const TURN_BUDGET_URGENT_RATIO = 0.9;

export type TurnBudgetLevel = 'none' | 'soft' | 'urgent';

export interface TurnBudgetEvaluation {
  level: TurnBudgetLevel;
  hint: string | null;
}

export function evaluateTurnBudget(
  step: number,
  budget: number,
  opts: { softRatio?: number; urgentRatio?: number } = {},
): TurnBudgetEvaluation {
  if (!Number.isFinite(budget) || budget <= 0) return { level: 'none', hint: null };
  const soft = opts.softRatio ?? TURN_BUDGET_SOFT_RATIO;
  const urgent = opts.urgentRatio ?? TURN_BUDGET_URGENT_RATIO;
  const ratio = Math.max(0, step) / budget;
  if (ratio >= urgent) {
    return {
      level: 'urgent',
      hint: `[轮次预算提醒] 已用 ${step}/${budget} 轮，接近上限。立即停止新的探索与工具发现，优先交付当前可验证的结果；`
        + '如实说明已完成与未完成项，不要再开新的子任务或反复试探。',
    };
  }
  if (ratio >= soft) {
    return {
      level: 'soft',
      hint: `[轮次预算提醒] 已用 ${step}/${budget} 轮。请开始收敛：优先完成主目标并交付，`
        + '避免继续做非必需的检索、盘点或边角优化。',
    };
  }
  return { level: 'none', hint: null };
}

/** 每任务已提醒过的档位（soft / urgent 各最多一次；任务对象 GC 即清零） */
const nudgedLevels = new WeakMap<object, Set<TurnBudgetLevel>>();

export function takeTurnBudgetNudge(
  task: object,
  step: number,
  budget: number,
  opts?: { softRatio?: number; urgentRatio?: number },
): string | null {
  const e = evaluateTurnBudget(step, budget, opts);
  if (!e.hint) return null;
  const seen = nudgedLevels.get(task) || new Set<TurnBudgetLevel>();
  if (seen.has(e.level)) return null;
  seen.add(e.level);
  nudgedLevels.set(task, seen);
  return e.hint;
}

/** 观测用：某任务已提醒过的档位 */
export function turnBudgetNudgedLevels(task: object): TurnBudgetLevel[] {
  return [...(nudgedLevels.get(task) || [])];
}
