import { describe, expect, it } from 'vitest';
import { BUILTIN_CHINA_HOLIDAY_SCHEDULES, buildChinaHolidayLookup } from '@yan-zhi/shared';
import { activityDateTitle, activityToneOf, buildMonthCells, dayRingOf, dayRingTones } from './calendar-core';
import type { DayActivity } from './calendar-core';

const holidays = buildChinaHolidayLookup(Object.values(BUILTIN_CHINA_HOLIDAY_SCHEDULES));

describe('calendar-core · 国家放假安排角标', () => {
  it('2027 年 1 月显示元旦休、春节调休班，并写入悬浮说明', () => {
    const cells = buildMonthCells(2027, 0, '2027-01-01', new Map(), holidays);
    const byKey = new Map(cells.map((cell) => [cell.key, cell]));

    expect(byKey.get('2027-01-01')).toMatchObject({
      holidayBadge: '休',
      holidayName: '元旦',
      holidayClass: 'is-rest',
    });
    expect(byKey.get('2027-01-02')).toMatchObject({ holidayBadge: '休' });
    expect(byKey.get('2027-01-31')).toMatchObject({
      holidayBadge: '班',
      holidayName: '春节',
      holidayClass: 'is-work',
    });
    expect(byKey.get('2027-01-01')?.titleText).toContain('休 · 元旦');
    expect(byKey.get('2027-01-31')?.titleText).toContain('班 · 春节调休');
  });

  it('2026 年调休上班日显示班，普通工作日不显示角标', () => {
    const cells = buildMonthCells(2026, 0, '2026-01-01', new Map(), holidays);
    const byKey = new Map(cells.map((cell) => [cell.key, cell]));
    expect(byKey.get('2026-01-04')).toMatchObject({ holidayBadge: '班' });
    expect(byKey.get('2026-01-05')?.holidayBadge).toBe('');
  });
});

describe('calendar-core · 按任务分类的活动日期标记', () => {
  const day = (categories: string[]): DayActivity => ({
    day: '2026-12-26',
    total: categories.length,
    groups: categories.map((category) => ({ category, label: category, count: 1, items: [] })),
  });

  it('无活动不画圈，单类单圈，多类双圈', () => {
    expect(dayRingOf(null)).toBe('');
    expect(dayRingOf(day([]))).toBe('');
    expect(dayRingOf(day(['task:novel_rewrite']))).toBe('single');
    expect(dayRingOf(day(['schedule', 'learning']))).toBe('double');
  });

  it('日期圈取去重后的前两类色槽，任务分类统一落到 task 槽', () => {
    expect(dayRingTones(day(['schedule', 'automation', 'learning']))).toEqual(['schedule', 'automation']);
    expect(dayRingTones(day(['task:novel_rewrite', 'task:novel_rewrite']))).toEqual(['task']);
    expect(activityToneOf('schedule')).toBe('schedule');
    expect(activityToneOf('learning')).toBe('learning');
    expect(activityToneOf('artifacts')).toBe('artifacts');
    expect(activityToneOf('task:anything')).toBe('task');
  });

  it('活动气泡日期头带星期', () => {
    expect(activityDateTitle('2026-12-26')).toBe('2026年12月26日 星期六');
  });
});
