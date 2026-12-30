import { describe, expect, it } from 'vitest';
import {
  BUILTIN_CHINA_HOLIDAY_SCHEDULES,
  buildChinaHolidayLookup,
  parseChinaHolidaySchedule,
} from './calendar-holidays';

describe('calendar-holidays', () => {
  it('内置 2026/2027 年国务院放假安排，覆盖法定休息日与调休上班日', () => {
    const lookup = buildChinaHolidayLookup(Object.values(BUILTIN_CHINA_HOLIDAY_SCHEDULES));
    expect(lookup.get('2026-01-01')).toMatchObject({ name: '元旦', badge: '休', isOffDay: true });
    expect(lookup.get('2026-01-04')).toMatchObject({ name: '元旦', badge: '班', isOffDay: false });
    expect(lookup.get('2026-02-14')).toMatchObject({ name: '春节', badge: '班' });
    expect(lookup.get('2026-10-10')).toMatchObject({ name: '国庆节', badge: '班' });
    expect(lookup.get('2027-01-01')).toMatchObject({ name: '元旦', badge: '休' });
    expect(lookup.get('2027-01-31')).toMatchObject({ name: '春节', badge: '班' });
    expect(lookup.get('2027-02-05')).toMatchObject({ name: '春节', badge: '休' });
    expect(lookup.get('2027-10-09')).toMatchObject({ name: '国庆节', badge: '班' });
  });

  it('只接受带政府域名公告来源的合法年度数据', () => {
    const valid = parseChinaHolidaySchedule({
      year: 2028,
      papers: ['https://www.gov.cn/zhengce/content/example.htm'],
      days: [{ name: '元旦', date: '2028-01-01', isOffDay: true }],
    }, 2028);
    expect(valid?.days).toHaveLength(1);

    expect(parseChinaHolidaySchedule({
      year: 2028,
      papers: ['https://example.com/notice'],
      days: [{ name: '元旦', date: '2028-01-01', isOffDay: true }],
    }, 2028)).toBeNull();
    expect(parseChinaHolidaySchedule({
      year: 2028,
      papers: ['https://www.gov.cn/notice'],
      days: [{ name: '元旦', date: '2028-02-30', isOffDay: true }],
    }, 2028)).toBeNull();
  });
});
