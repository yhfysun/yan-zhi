import { beforeEach, describe, expect, it, vi } from 'vitest';

const getMock = vi.hoisted(() => vi.fn());
vi.mock('../../api/client', () => ({ api: { get: getMock } }));

import { useCalendarActivity } from './useCalendarActivity';
import type { DayActivity } from './calendar-core';

const FALLBACK: DayActivity = {
  day: '2026-12-26', total: 1,
  groups: [{ category: 'schedule', label: '日程安排', count: 1, items: [
    { id: 'e1', title: '产品评审', time: 1798200000000, ref: { type: 'calendar-event', id: 'e1' } },
  ] }],
};

describe('useCalendarActivity · 缓存与降级', () => {
  beforeEach(() => { getMock.mockReset(); });

  it('接口失败时标记降级并允许用本地已有安排兜底，不显示空白', async () => {
    getMock.mockRejectedValue(new Error('404'));
    const { loadRange, activityOf, degraded } = useCalendarActivity();
    await loadRange(1798000000000, 1799000000000, 'fallback-test');
    expect(degraded.value).toBe(true);
    expect(activityOf('2026-12-26', () => FALLBACK)).toEqual(FALLBACK);
  });

  it('接口成功时以服务端按任务分类数据为准，且同月份只请求一次', async () => {
    const serverDay: DayActivity = {
      day: '2026-12-26', total: 2,
      groups: [{ category: 'task:novel_rewrite', label: '小说改写', count: 2, items: [] }],
    };
    getMock.mockResolvedValue({ data: { '2026-12-26': serverDay } });
    const { loadRange, activityOf, degraded } = useCalendarActivity();
    await loadRange(1798000000000, 1799000000000, 'ok-test');
    await loadRange(1798000000000, 1799000000000, 'ok-test');
    expect(getMock).toHaveBeenCalledTimes(1);
    expect(degraded.value).toBe(false);
    expect(activityOf('2026-12-26', () => FALLBACK)).toEqual(serverDay);
  });
});
