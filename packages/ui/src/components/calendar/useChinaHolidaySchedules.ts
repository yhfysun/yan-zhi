import { computed, ref } from 'vue';
import {
  BUILTIN_CHINA_HOLIDAY_SCHEDULES,
  buildChinaHolidayLookup,
  parseChinaHolidaySchedule,
  type ChinaHolidaySchedule,
} from '@yan-zhi/shared';
import { api } from '../../api/client';

const REFRESH_AFTER_MS = 30 * 60 * 1000;

const schedules = ref<ChinaHolidaySchedule[]>(
  Object.values(BUILTIN_CHINA_HOLIDAY_SCHEDULES).map((schedule) => ({
    year: schedule.year,
    papers: [...schedule.papers],
    days: schedule.days.map((day) => ({ ...day })),
  })),
);
const holidayLookup = computed(() => buildChinaHolidayLookup(schedules.value));
const refreshedAtByYear = new Map<number, number>();
let inFlight: Promise<void> | null = null;

async function syncHolidays(years: number[], force = false): Promise<void> {
  const requested = [...new Set(years)]
    .filter((year) => Number.isInteger(year) && year >= 2000 && year <= 2100)
    .sort((a, b) => a - b);
  if (!requested.length) return;

  const now = Date.now();
  if (!force && requested.every((year) => now - (refreshedAtByYear.get(year) || 0) < REFRESH_AFTER_MS)) {
    return;
  }
  if (inFlight) {
    await inFlight;
    if (!force && requested.every((year) => Date.now() - (refreshedAtByYear.get(year) || 0) < REFRESH_AFTER_MS)) {
      return;
    }
  }

  const task = (async () => {
    const result = await api.get<{ schedules?: unknown[] }>(
      `/calendar/holidays?years=${requested.join(',')}`,
    );
    const payload = (result as any)?.data;
    if (!payload || !Array.isArray(payload.schedules)) return;

    const byYear = new Map(schedules.value.map((schedule) => [schedule.year, schedule]));
    for (const raw of payload.schedules) {
      const schedule = parseChinaHolidaySchedule(raw);
      if (schedule) byYear.set(schedule.year, schedule);
    }
    schedules.value = [...byYear.values()].sort((a, b) => a.year - b.year);

    const syncedAt = Date.now();
    for (const year of requested) refreshedAtByYear.set(year, syncedAt);
  })().finally(() => {
    inFlight = null;
  });
  inFlight = task;
  await task;
}

export function useChinaHolidaySchedules() {
  return { holidayLookup, syncHolidays };
}
