import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearChinaHolidayCache,
  getChinaHolidaySchedules,
} from '../src/services/china-holidays.js';

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const REMOTE_2027 = {
  year: 2027,
  papers: ['https://www.gov.cn/zhengce/zhengceku/202611/content_7085102.htm'],
  days: [
    { name: '元旦', date: '2027-01-01', isOffDay: true },
    { name: '春节', date: '2027-01-31', isOffDay: false },
  ],
};

beforeEach(() => {
  clearChinaHolidayCache();
});

describe('china-holidays service', () => {
  it('优先使用带国务院公告来源的年度同步数据', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(REMOTE_2027));
    const result = await getChinaHolidaySchedules([2027], {
      now: 1_800_000_000_000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.schedules[0]).toMatchObject({
      year: 2027,
      source: 'remote',
      stale: false,
      papers: REMOTE_2027.papers,
    });
    expect(result.schedules[0].days).toHaveLength(2);
  });

  it('外网失败或来源不合规时回退到内置 2026/2027 年官方数据', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('offline');
    });
    const result = await getChinaHolidaySchedules([2026, 2027], {
      now: 1_800_000_000_000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(result.schedules.map((item) => item.source)).toEqual(['builtin', 'builtin']);
    expect(result.schedules[0].days.find((day) => day.date === '2026-01-04')?.isOffDay).toBe(false);
    expect(result.schedules[1].days.find((day) => day.date === '2027-01-01')?.isOffDay).toBe(true);
  });

  it('一小时内复用缓存，强制刷新时才重新请求', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(REMOTE_2027));
    const firstNow = 1_800_000_000_000;
    await getChinaHolidaySchedules([2027], {
      now: firstNow,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    await getChinaHolidaySchedules([2027], {
      now: firstNow + 10 * 60 * 1000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await getChinaHolidaySchedules([2027], {
      now: firstNow + 11 * 60 * 1000,
      forceRefresh: true,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
