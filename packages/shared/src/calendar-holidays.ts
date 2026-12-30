// 中国法定节假日与调休安排（国务院办公厅口径）。
// 内置数据用于离线兜底；服务端会从每日抓取国务院公告的 holiday-cn 数据源增量同步。

export type ChinaHolidayBadge = '休' | '班';

export interface ChinaHolidayDay {
  name: string;
  date: string;
  isOffDay: boolean;
}

export interface ChinaHolidaySchedule {
  year: number;
  papers: string[];
  days: ChinaHolidayDay[];
}

export interface ChinaHolidayStatus {
  key: string;
  name: string;
  isOffDay: boolean;
  badge: ChinaHolidayBadge;
}

function days(name: string, dates: string[], isOffDay: boolean): ChinaHolidayDay[] {
  return dates.map((date) => ({ name, date, isOffDay }));
}

export const BUILTIN_CHINA_HOLIDAY_SCHEDULES: Record<number, ChinaHolidaySchedule> = {
  2026: {
    year: 2026,
    papers: ['https://www.gov.cn/zhengce/content/202511/content_7047090.htm'],
    days: [
      ...days('元旦', ['2026-01-01', '2026-01-02', '2026-01-03'], true),
      ...days('元旦', ['2026-01-04'], false),
      ...days('春节', ['2026-02-14'], false),
      ...days('春节', [
        '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19',
        '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
      ], true),
      ...days('春节', ['2026-02-28'], false),
      ...days('清明节', ['2026-04-04', '2026-04-05', '2026-04-06'], true),
      ...days('劳动节', ['2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05'], true),
      ...days('劳动节', ['2026-05-09'], false),
      ...days('端午节', ['2026-06-19', '2026-06-20', '2026-06-21'], true),
      ...days('国庆节', ['2026-09-20'], false),
      ...days('中秋节', ['2026-09-25', '2026-09-26', '2026-09-27'], true),
      ...days('国庆节', [
        '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07',
      ], true),
      ...days('国庆节', ['2026-10-10'], false),
    ],
  },
  2027: {
    year: 2027,
    papers: ['https://www.gov.cn/zhengce/content/202611/content_7085101.htm'],
    days: [
      ...days('元旦', ['2027-01-01', '2027-01-02', '2027-01-03'], true),
      ...days('春节', ['2027-01-31'], false),
      ...days('春节', [
        '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09',
        '2027-02-10', '2027-02-11', '2027-02-12', '2027-02-13',
      ], true),
      ...days('春节', ['2027-02-14'], false),
      ...days('清明节', ['2027-04-03', '2027-04-04', '2027-04-05'], true),
      ...days('劳动节', ['2027-05-01', '2027-05-02', '2027-05-03', '2027-05-04', '2027-05-05'], true),
      ...days('劳动节', ['2027-05-08'], false),
      ...days('端午节', ['2027-06-09'], true),
      ...days('中秋节', ['2027-09-15'], true),
      ...days('国庆节', ['2027-09-26'], false),
      ...days('国庆节', [
        '2027-10-01', '2027-10-02', '2027-10-03', '2027-10-04', '2027-10-05', '2027-10-06', '2027-10-07',
      ], true),
      ...days('国庆节', ['2027-10-09'], false),
    ],
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isOfficialPaper(raw: string): boolean {
  try {
    const url = new URL(raw);
    return (url.protocol === 'https:' || url.protocol === 'http:')
      && (url.hostname === 'gov.cn' || url.hostname.endsWith('.gov.cn'));
  } catch {
    return false;
  }
}

function isValidDateKey(raw: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const [year, month, day] = raw.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

/** 校验外部同步数据；只接受带国务院域名来源的合法年度安排。 */
export function parseChinaHolidaySchedule(value: unknown, expectedYear?: number): ChinaHolidaySchedule | null {
  if (!isRecord(value)) return null;
  const year = Number(value.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
  if (expectedYear !== undefined && year !== expectedYear) return null;

  const papers = Array.isArray(value.papers)
    ? value.papers.map((item) => String(item || '').trim()).filter(isOfficialPaper)
    : [];
  if (!papers.length) return null;

  if (!Array.isArray(value.days) || !value.days.length) return null;
  const seen = new Set<string>();
  const parsedDays: ChinaHolidayDay[] = [];
  for (const item of value.days) {
    if (!isRecord(item)) return null;
    const name = String(item.name || '').trim();
    const date = String(item.date || '').trim();
    if (!name || name.length > 20 || !isValidDateKey(date) || seen.has(date) || typeof item.isOffDay !== 'boolean') {
      return null;
    }
    seen.add(date);
    parsedDays.push({ name, date, isOffDay: item.isOffDay });
  }
  parsedDays.sort((a, b) => a.date.localeCompare(b.date));
  return { year, papers, days: parsedDays };
}

/** 将多份年度安排展开为按日索引；后发布年份覆盖旧年份中的冲突日期。 */
export function buildChinaHolidayLookup(
  schedules: Iterable<ChinaHolidaySchedule>,
): Map<string, ChinaHolidayStatus> {
  const sorted = [...schedules].sort((a, b) => a.year - b.year);
  const lookup = new Map<string, ChinaHolidayStatus>();
  for (const schedule of sorted) {
    for (const day of schedule.days) {
      lookup.set(day.date, {
        key: day.date,
        name: day.name,
        isOffDay: day.isOffDay,
        badge: day.isOffDay ? '休' : '班',
      });
    }
  }
  return lookup;
}
