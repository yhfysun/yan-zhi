// 国家法定节假日同步服务。
// 优先读取每日抓取国务院公告的 holiday-cn 年度 JSON；网络异常时回退到共享层内置、
// 已按国务院办公厅通知逐日核对的数据。缓存 1 小时，避免每次打开日历都访问外网。
import {
  BUILTIN_CHINA_HOLIDAY_SCHEDULES,
  parseChinaHolidaySchedule,
  type ChinaHolidaySchedule,
} from '@yan-zhi/shared';

export type ChinaHolidayScheduleSource = 'remote' | 'builtin' | 'unavailable';

export interface SyncedChinaHolidaySchedule extends ChinaHolidaySchedule {
  source: ChinaHolidayScheduleSource;
  fetchedAt: number;
  stale: boolean;
}

interface CacheEntry {
  year: number;
  schedule: ChinaHolidaySchedule | null;
  source: ChinaHolidayScheduleSource;
  fetchedAt: number;
  expiresAt: number;
  stale: boolean;
}

const CACHE_TTL_MS = 60 * 60 * 1000;
const FALLBACK_TTL_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 5000;
const REMOTE_MIRRORS = [
  (year: number) => `https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/${year}.json`,
  (year: number) => `https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/${year}.json`,
  (year: number) => `https://fastly.jsdelivr.net/gh/NateScarlet/holiday-cn@master/${year}.json`,
];

const cache = new Map<number, CacheEntry>();
const inflight = new Map<number, Promise<CacheEntry>>();

function cloneSchedule(schedule: ChinaHolidaySchedule): ChinaHolidaySchedule {
  return {
    year: schedule.year,
    papers: [...schedule.papers],
    days: schedule.days.map((day) => ({ ...day })),
  };
}

function fallbackEntry(year: number, now: number): CacheEntry {
  const builtin = BUILTIN_CHINA_HOLIDAY_SCHEDULES[year];
  return {
    year,
    schedule: builtin ? cloneSchedule(builtin) : null,
    source: builtin ? 'builtin' : 'unavailable',
    fetchedAt: now,
    expiresAt: now + (builtin ? FALLBACK_TTL_MS : CACHE_TTL_MS),
    stale: false,
  };
}

async function fetchFromMirror(
  year: number,
  url: string,
  fetchImpl: typeof fetch,
): Promise<ChinaHolidaySchedule | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const payload = await response.json();
    return parseChinaHolidaySchedule(payload, year);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRemoteSchedule(year: number, fetchImpl: typeof fetch): Promise<ChinaHolidaySchedule | null> {
  for (const mirror of REMOTE_MIRRORS) {
    const schedule = await fetchFromMirror(year, mirror(year), fetchImpl);
    if (schedule) return schedule;
  }
  return null;
}

async function loadYear(year: number, now: number, forceRefresh: boolean, fetchImpl: typeof fetch): Promise<CacheEntry> {
  const cached = cache.get(year);
  if (!forceRefresh && cached && cached.expiresAt > now) return cached;

  const running = inflight.get(year);
  if (running) return running;

  const task = (async () => {
    const remote = await fetchRemoteSchedule(year, fetchImpl);
    if (remote) {
      const entry: CacheEntry = {
        year,
        schedule: remote,
        source: 'remote',
        fetchedAt: now,
        expiresAt: now + CACHE_TTL_MS,
        stale: false,
      };
      cache.set(year, entry);
      return entry;
    }

    const fallback = fallbackEntry(year, now);
    if (cached?.schedule) {
      const staleEntry: CacheEntry = {
        ...cached,
        expiresAt: now + FALLBACK_TTL_MS,
        stale: true,
      };
      cache.set(year, staleEntry);
      return staleEntry;
    }
    cache.set(year, fallback);
    return fallback;
  })().finally(() => {
    inflight.delete(year);
  });

  inflight.set(year, task);
  return task;
}

function publicResult(entry: CacheEntry): SyncedChinaHolidaySchedule {
  const schedule = entry.schedule || { year: entry.year, papers: [], days: [] };
  return {
    ...cloneSchedule(schedule),
    source: entry.source,
    fetchedAt: entry.fetchedAt,
    stale: entry.stale,
  };
}

export interface ChinaHolidayFetchOptions {
  forceRefresh?: boolean;
  now?: number;
  fetchImpl?: typeof fetch;
}

export async function getChinaHolidaySchedules(
  years: number[],
  options: ChinaHolidayFetchOptions = {},
): Promise<{
  schedules: SyncedChinaHolidaySchedule[];
  fetchedAt: number;
  ttlMs: number;
}> {
  const at = options.now ?? Date.now();
  const uniqueYears = [...new Set(years)]
    .filter((year) => Number.isInteger(year) && year >= 2000 && year <= 2100)
    .sort((a, b) => a - b);
  const fetchImpl = options.fetchImpl || fetch;
  const entries = await Promise.all(
    uniqueYears.map((year) => loadYear(year, at, !!options.forceRefresh, fetchImpl)),
  );
  return {
    schedules: entries.map(publicResult),
    fetchedAt: at,
    ttlMs: CACHE_TTL_MS,
  };
}

export function clearChinaHolidayCache(): void {
  cache.clear();
  inflight.clear();
}
