import { describe, it, expect } from 'vitest';
import {
  evaluateTurnBudget, takeTurnBudgetNudge, turnBudgetNudgedLevels,
  TURN_BUDGET_SOFT_RATIO, TURN_BUDGET_URGENT_RATIO,
} from '../src/services/turn-budget.js';

describe('B2-3 · 轮次预算软提醒', () => {
  it('未达软阈值不提醒，达到软/硬阈值分别给收敛与交付提示', () => {
    expect(evaluateTurnBudget(20, 40).level).toBe('none');
    const soft = evaluateTurnBudget(30, 40);
    expect(soft.level).toBe('soft');
    expect(soft.hint).toContain('收敛');
    const urgent = evaluateTurnBudget(36, 40);
    expect(urgent.level).toBe('urgent');
    expect(urgent.hint).toContain('立即停止新的探索');
    expect(TURN_BUDGET_SOFT_RATIO).toBeLessThan(TURN_BUDGET_URGENT_RATIO);
  });

  it('非法预算不触发（零/负/NaN）', () => {
    for (const b of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(evaluateTurnBudget(100, b).hint).toBeNull();
    }
  });

  it('每档每任务只提醒一次，且不带 FORCE_STOP（不硬截断）', () => {
    const task = {};
    expect(takeTurnBudgetNudge(task, 30, 40)).not.toBeNull();
    expect(takeTurnBudgetNudge(task, 31, 40)).toBeNull();
    expect(takeTurnBudgetNudge(task, 36, 40)).not.toBeNull();
    expect(takeTurnBudgetNudge(task, 37, 40)).toBeNull();
    expect(turnBudgetNudgedLevels(task)).toEqual(['soft', 'urgent']);
    const h = takeTurnBudgetNudge({}, 36, 40);
    expect(h).not.toContain('[FORCE_STOP]');
  });

  it('不同任务互不干扰', () => {
    const a = {}, b = {};
    expect(takeTurnBudgetNudge(a, 30, 40)).not.toBeNull();
    expect(takeTurnBudgetNudge(b, 30, 40)).not.toBeNull();
  });

  it('阈值可配置，用于小步数任务', () => {
    expect(evaluateTurnBudget(6, 10, { softRatio: 0.5, urgentRatio: 0.8 }).level).toBe('soft');
    expect(evaluateTurnBudget(8, 10, { softRatio: 0.5, urgentRatio: 0.8 }).level).toBe('urgent');
  });
});
