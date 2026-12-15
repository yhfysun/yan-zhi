import { describe, it, expect } from 'vitest';
import { resolveTaskBudget, shouldAutoStop, DEFAULT_TASK_BUDGET } from './task-budget';

describe('resolveTaskBudget 金额三层回落', () => {
  it('都没设 ⇒ 0（不自动停，零回归）', () => {
    expect(resolveTaskBudget({})).toEqual(DEFAULT_TASK_BUDGET);
  });
  it('session > task > global 取第一个 >0 的金额', () => {
    expect(resolveTaskBudget({ global: { maxCostCny: 5 }, task: { maxCostCny: 8 }, session: { maxCostCny: 2 } }).maxCostCny).toBe(2);
    expect(resolveTaskBudget({ global: { maxCostCny: 5 }, task: { maxCostCny: 8 } }).maxCostCny).toBe(8);
    expect(resolveTaskBudget({ global: { maxCostCny: 5 } }).maxCostCny).toBe(5);
  });
  it('0/未设 视为"没填"，继续往下落', () => {
    expect(resolveTaskBudget({ global: { maxCostCny: 5 }, session: { maxCostCny: 0 } }).maxCostCny).toBe(5);
  });
});

describe('shouldAutoStop 到点停', () => {
  it('预算 0 ⇒ 花多少都不停', () => {
    expect(shouldAutoStop(DEFAULT_TASK_BUDGET, 9999).stop).toBe(false);
  });
  it('累计 < 预算 ⇒ 不停；≥ 预算 ⇒ 停并带原因', () => {
    const cfg = { maxCostCny: 5 };
    expect(shouldAutoStop(cfg, 4.99).stop).toBe(false);
    const r = shouldAutoStop(cfg, 5);
    expect(r.stop).toBe(true);
    expect(r.reason).toContain('¥5.00');
  });
});
