// 成长守护 · 解锁与娱乐时间唯一出口守门（方案 §4.6 / §6）。
import { describe, expect, it } from 'vitest';
import {
  applyStudyProgress,
  applyUnlockAction,
  computeEntitlement,
  createInitialSession,
  isCalendarBlocked,
  isWithinAllowedWindows,
  normalizeUnlockAction,
} from '../src/learning/guardian/entitlement.js';
import { defaultRuleForTemplate } from '../src/learning/guardian/service.js';
import type { GuardianRule } from '../src/learning/guardian/types.js';

const NOW = new Date(2027, 0, 1, 19, 0, 0).getTime(); // 19:00，在默认 18:00-21:00 窗口内
const ruleFor = (template: 'study_first' | 'limited' | 'review_first' = 'study_first'): GuardianRule => ({
  childId: 'c1', ...defaultRuleForTemplate(template), updatedAt: NOW,
});

describe('成长守护 · 时段与日历', () => {
  it('允许窗口含跨午夜与窗口外锁定', () => {
    expect(isWithinAllowedWindows(NOW, [{ start: '18:00', end: '21:00' }])).toBe(true);
    expect(isWithinAllowedWindows(NOW, [{ start: '22:00', end: '02:00' }])).toBe(false);
    const late = new Date(2027, 0, 1, 23, 30).getTime();
    expect(isWithinAllowedWindows(late, [{ start: '22:00', end: '02:00' }])).toBe(true);
  });

  it('考试日与网课时段阻断娱乐，给出真实原因', () => {
    const exam = isCalendarBlocked(NOW, { examDays: ['2027-01-01'] });
    expect(exam).toContain('考试日');
    const online = isCalendarBlocked(NOW, { onlineClassWindows: [{ start: '18:30', end: '19:30' }] });
    expect(online).toContain('网课');
  });
});

describe('成长守护 · 达标发奖与家长动作', () => {
  it('达到解锁题量后奖励分钟并进入 free 状态', () => {
    const rule = ruleFor();
    let state = createInitialSession('c1', NOW);
    expect(computeEntitlement(rule, state, NOW).canPlay).toBe(false);
    for (let i = 0; i < rule.unlockRequirement.questions; i += 1) {
      state = applyStudyProgress(rule, state, true, NOW);
    }
    expect(state.earnedMin).toBe(rule.rewardMin);
    expect(state.freeUntil).toBeGreaterThan(NOW);
    expect(computeEntitlement(rule, state, NOW).status).toBe('free');
    expect(computeEntitlement(rule, state, NOW).canPlay).toBe(true);
  });

  it('到时锁定、加时/减时、暂停/恢复、临时解锁与取消全部收口', () => {
    const rule = ruleFor();
    const base = createInitialSession('c1', NOW);
    const add = applyUnlockAction(base, 'add', 20, NOW);
    expect(add.state.overrideMin).toBe(20);
    expect(computeEntitlement(rule, add.state, NOW).remainingPlayMin).toBe(50);

    const reduce = applyUnlockAction(add.state, 'reduce', 100, NOW);
    expect(reduce.minutes).toBe(-20); // 不允许减到负数

    const paused = applyUnlockAction(base, 'pause', 0, NOW);
    expect(computeEntitlement(rule, paused.state, NOW).status).toBe('paused');
    expect(computeEntitlement(rule, paused.state, NOW).canLearn).toBe(true);
    expect(computeEntitlement(rule, applyUnlockAction(paused.state, 'resume', 0, NOW).state, NOW).status).toBe('study');

    const temp = applyUnlockAction(base, 'temporary', 15, NOW);
    expect(temp.validUntil).toBe(NOW + 15 * 60_000);
    expect(computeEntitlement(rule, temp.state, NOW).canPlay).toBe(true);
    expect(computeEntitlement(rule, temp.state, NOW + 16 * 60_000).canPlay).toBe(false);
    expect(computeEntitlement(rule, applyUnlockAction(temp.state, 'cancel_temporary', 0, NOW).state, NOW).canPlay).toBe(false);

    const shutdown = applyUnlockAction(base, 'until_shutdown', 0, NOW);
    expect(computeEntitlement(rule, shutdown.state, NOW).reason).toContain('本次关机前有效');
  });

  it('不在允许时段时永久额度仍在，但状态锁定且说明原因', () => {
    const early = new Date(2027, 0, 1, 9, 0).getTime();
    const state = { ...createInitialSession('c1', NOW), freeUntil: early + 60_000 };
    const view = computeEntitlement(ruleFor(), state, early);
    expect(view.status).toBe('locked');
    expect(view.canPlay).toBe(false);
    expect(view.canLearn).toBe(true);
    expect(view.reason).toContain('允许娱乐时段');
    expect(normalizeUnlockAction('unknown')).toBeNull();
  });
});
