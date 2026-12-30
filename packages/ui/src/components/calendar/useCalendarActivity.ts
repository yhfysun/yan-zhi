// 当天活动（按任务分类）共享加载层：底栏浮层与效率中心整页共用一份缓存，
// 同一月份不重复打 /api/calendar/activity；数据变更后可 invalidate 刷新。
import { ref } from 'vue';
import { api } from '../../api/client';
import type { DayActivity } from './calendar-core';

type ActivityMap = Record<string, DayActivity>;
const cache = new Map<string, ActivityMap>();
const byDay = ref<ActivityMap>({});
const degraded = ref(false);
const pending = new Map<string, Promise<ActivityMap | null>>();

export function useCalendarActivity() {
  async function loadRange(from: number, to: number, cacheKey: string): Promise<ActivityMap> {
    const hit = cache.get(cacheKey);
    if (hit) { byDay.value = hit; return hit; }
    const inflight = pending.get(cacheKey);
    if (inflight) { const r = await inflight; if (r) byDay.value = r; return r || {}; }
    const task = (async () => {
      try {
        const r = await api.get<any>(`/calendar/activity?from=${from}&to=${to}`);
        const d: any = (r as any).data ?? r;
        const data: ActivityMap = d && typeof d === 'object' && !d.ok ? d : {};
        cache.set(cacheKey, data);
        degraded.value = false;
        byDay.value = data;
        return data;
      } catch {
        degraded.value = true;
        return null;
      } finally {
        pending.delete(cacheKey);
      }
    })();
    pending.set(cacheKey, task);
    return (await task) || byDay.value;
  }

  /** 后端新接口尚未就绪时，可传本地已有数据的兜底生成器，避免 hover 空空如也 */
  function activityOf(day: string, fallback?: () => DayActivity | null): DayActivity | null {
    if (byDay.value[day]) return byDay.value[day];
    return degraded.value && fallback ? fallback() : null;
  }

  function invalidate() {
    cache.clear();
    degraded.value = false;
  }

  return { byDay, degraded, activityOf, loadRange, invalidate };
}
