<!-- 效率中心 · 日历段（深色精修版）。历法内核复用 calendar-core，与顶栏浮层同源。
     数据：/api/calendar(range) + 笔记计划 + 定时任务；月格显示每天事件条，右侧当日时间轴 + 一句话建事件。 -->
<template>
  <div class="cal-page">
    <div class="cal-cols">
      <!-- 左：月历 -->
      <section class="cal-side">
        <div class="cal-toolbar">
          <div class="cal-navgroup">
            <button class="ic" @click="shiftMonth(-1)">‹</button>
            <span class="cal-mtitle">{{ view.y }} 年 {{ view.m + 1 }} 月</span>
            <button class="ic" @click="shiftMonth(1)">›</button>
          </div>
          <button class="pill" :class="{ on: selKey === todayKey }" @click="goToday">今天</button>
        </div>
        <div class="cal-weekdays"><span v-for="(w, i) in WEEKDAYS" :key="w" :class="{ we: i === 0 || i === 6 }">{{ w }}</span></div>
        <div class="cal-grid" @mouseleave="onGridLeave">
          <button v-for="(c, i) in cells" :key="i" type="button" class="cal-cell"
            :class="{
              'is-out': !c.inMonth,
              'is-today': c.isToday,
              'is-sel': c.key === selKey,
              'is-rest-day': c.holidayClass === 'is-rest',
              'is-work-day': c.holidayClass === 'is-work',
              'has-activity': !!dayActivity(c.key),
              'ring-double': dayRingOf(dayActivity(c.key)) === 'double',
            }"
            :style="ringStyle(c.key)"
            :disabled="!c.inMonth" :title="c.titleText"
            @mouseenter="onCellEnter($event, c)"
            @click="c.inMonth && selectCell(c.key)">
            <span class="cal-row1">
              <span class="cal-cday">{{ c.day }}</span>
              <span v-if="c.holidayBadge" class="cal-holiday-badge" :class="c.holidayClass">{{ c.holidayBadge }}</span>
              <span v-if="c.count" class="cal-count">{{ c.count }}</span>
            </span>
            <span class="cal-clabel" :class="c.labelClass">{{ c.lunarLabel }}</span>
            <span class="cal-dots">
              <i v-for="(col, j) in c.dotColors" :key="j" class="dt" :style="{ background: col }"></i>
            </span>
          </button>
        </div>
      </section>

      <!-- 右：当日 + 建事件 -->
      <section class="cal-main">
        <WeatherCard />
        <div class="cal-dayhead">
          <div class="cal-dayhead-l">
            <span class="cal-dnum">{{ smd[2] }}</span>
            <div class="cal-dmeta">
              <div class="cal-dmeta-1">{{ smd[1] }}月 · {{ selMeta.weekText }} <span class="cal-rel">{{ relText }}</span></div>
              <div class="cal-dmeta-2">
                农历{{ selMeta.lunarText }} · {{ constellationOf(smd[1], smd[2]) }}<template v-if="selMeta.jieQi"> · {{ selMeta.jieQi }}</template><span v-if="selMeta.festivals.length" class="cal-fest">{{ selMeta.festivals[0] }}</span>
                <span v-if="selHoliday" class="cal-holiday-detail" :class="selHoliday.isOffDay ? 'is-rest' : 'is-work'">{{ selHoliday.badge }} · {{ selHoliday.name }}</span>
              </div>
            </div>
          </div>
        </div>

        <!-- 一句话建事件（input group） -->
        <div class="cal-ig">
          <input v-model="nl" class="cal-nl" placeholder="一句话安排：明天下午3点产品评审 1小时 提前15分钟" @keyup.enter="doParse" />
          <VoiceInputButton @text="(t)=>nl = (nl ? nl + ' ' : '') + t" />
          <button class="cal-btn ghost" :disabled="!nl.trim()" @click="doParse">解析</button>
          <button class="cal-btn solid" :disabled="!parsed" @click="addFromNl">＋ 记入日程</button>
        </div>
        <div v-if="parsed" class="cal-preview">
          <b>{{ parsed.title || '（无标题）' }}</b>
          <span>{{ fmtStart(parsed.startTs) }}{{ parsed.allDay ? ' 全天' : ' → ' + fmtTime(parsed.endTs) }}</span>
          <span v-if="parsed.remindAtTs">提前提醒 {{ fmtStart(parsed.remindAtTs) }}</span>
        </div>

        <div class="cal-tools">
          <button class="cal-btn ghost" @click="checkConflict">查冲突</button>
          <button class="cal-btn ghost" @click="findSlots">找空闲 · 未来7天</button>
          <button class="cal-btn ghost" @click="exportIcs">导出 .ics</button>
          <button class="cal-btn ghost" @click="pickIcs">导入 .ics</button>
          <input ref="icsFile" type="file" accept=".ics,text/calendar" style="display:none" @change="onIcsFile" />
          <span v-if="conflictMsg" class="cal-msg">{{ conflictMsg }}</span>
        </div>
        <div v-if="slots.length" class="cal-slots">
          <span class="cal-slots-h">推荐空闲</span>
          <button v-for="(s, i) in slots" :key="i" class="cal-slot" @click="useSlot(s)">{{ fmtDay(s.start) }} {{ fmtTime(s.start) }}</button>
        </div>

        <!-- 当日日程：时间轴 -->
        <div class="cal-daylist">
          <div class="cal-daylist-h">当天安排 <em>{{ dayEvents.length + dayOthers.length }}</em></div>
          <div class="cal-tl">
            <div v-for="e in dayEvents" :key="e.uid" class="cal-item is-event">
              <span class="cal-time">{{ e.allDay ? '全天' : fmtTime(e.start) }}</span>
              <span class="cal-bar" :style="{ background: e.color }"></span>
              <div class="cal-item-main">
                <div class="cal-item-t">{{ e.title }}<span v-if="e.recurFreq !== 'none'" class="cal-recur">🔁 {{ recurLabel(e.recurFreq) }}</span></div>
                <div class="cal-item-sub">{{ e.allDay ? '' : fmtTime(e.start) + '–' + fmtTime(e.end) }}<template v-if="e.remindAt"> · ⏰提醒</template></div>
              </div>
              <button class="cal-del" title="删除" @click="delEvent(e)">✕</button>
            </div>
            <div v-for="(o, i) in dayOthers" :key="'o' + i" class="cal-item" :class="'is-' + o.kind">
              <span class="cal-time">{{ o.timeText }}</span>
              <span class="cal-bar" :class="'bar-' + o.kind"></span>
              <div class="cal-item-main"><div class="cal-item-t">{{ o.name }}</div><div class="cal-item-sub">{{ o.kind === 'plan' ? '笔记计划' : '定时任务' }}</div></div>
            </div>
            <div v-if="!dayEvents.length && !dayOthers.length" class="cal-empty">这天还没有安排，试试上面的「一句话安排」。</div>
          </div>
        </div>
      </section>
    </div>

    <!-- 当天按任务分类的 hover 气泡 / 点击详情卡，与底栏浮层共用 -->
    <CalendarDayPopover
      :visible="detailDay ? true : hoverVisible"
      :day="detailDay || hoverDay"
      :activity="dayActivity(detailDay || hoverDay)"
      :anchor="hoverAnchor"
      :mode="detailDay ? 'detail' : 'hover'"
      :now="now"
      @enter="onPanelEnter"
      @leave="onPanelLeave"
      @close="closeDayLayer"
      @open-detail="(d) => openDetail(d)"
      @open-ref="onOpenRef"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api } from '../../api/client';
import { useScheduledTaskStore } from '../../stores/scheduledTask';
import { WEEKDAYS, dayKeyOf, dayMeta, relativeText, constellationOf, buildMonthCells, keyToYmd, dayRingOf, dayRingTones } from '../calendar/calendar-core';
import { useChinaHolidaySchedules } from '../calendar/useChinaHolidaySchedules';
import { useCalendarActivity } from '../calendar/useCalendarActivity';
import CalendarDayPopover from '../calendar/CalendarDayPopover.vue';
import VoiceInputButton from '../common/VoiceInputButton.vue';
import WeatherCard from '../wellbeing/WeatherCard.vue';
import type { ActivityRefType, Mark } from '../calendar/calendar-core';

const now = Date.now();
const todayKey = dayKeyOf(new Date(now));
const router = useRouter();
const taskStore = useScheduledTaskStore();
const { holidayLookup, syncHolidays } = useChinaHolidaySchedules();
const { activityOf, loadRange: loadActivity, invalidate: invalidateActivity } = useCalendarActivity();

const view = ref({ y: new Date(now).getFullYear(), m: new Date(now).getMonth() });
const selKey = ref(todayKey);
const smd = computed(() => keyToYmd(selKey.value));
const selMeta = computed(() => dayMeta(selKey.value));
const selHoliday = computed(() => holidayLookup.value.get(selKey.value) || null);
const relText = computed(() => relativeText(selKey.value, now));

function shiftMonth(delta: number) { let y = view.value.y; let m = view.value.m + delta; if (m < 0) { m = 11; y--; } else if (m > 11) { m = 0; y++; } view.value = { y, m }; }
function goToday() { view.value = { y: new Date(now).getFullYear(), m: new Date(now).getMonth() }; selKey.value = todayKey; }

// 当天活动（按任务分类）：hover 气泡 + 点击详情卡
const hoverDay = ref('');
const hoverAnchor = ref<HTMLElement | null>(null);
const hoverVisible = ref(false);
const detailDay = ref('');
let hoverTimer: ReturnType<typeof setTimeout> | null = null;
function clearHoverTimer() { if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; } }
function onCellEnter(e: MouseEvent, c: { inMonth: boolean; key: string }) {
  if (!c.inMonth) return;
  hoverDay.value = c.key;
  hoverAnchor.value = e.currentTarget as HTMLElement;
  clearHoverTimer();
  if (detailDay.value) return;
  hoverTimer = setTimeout(() => { hoverVisible.value = true; }, 120);
}
function scheduleHoverHide() {
  clearHoverTimer();
  hoverTimer = setTimeout(() => { hoverVisible.value = false; }, 180);
}
function onGridLeave() { hoverDay.value = ''; scheduleHoverHide(); }
function onPanelEnter() { clearHoverTimer(); }
function onPanelLeave() { scheduleHoverHide(); }
function openDetail(key: string) { clearHoverTimer(); detailDay.value = key; hoverVisible.value = false; }
function closeDayLayer() { clearHoverTimer(); detailDay.value = ''; hoverVisible.value = false; }
function selectCell(key: string) { selKey.value = key; openDetail(key); }
function fallbackActivity(day: string) {
  const groups: any[] = [];
  const evs = byDay.value.get(day) || [];
  const [y, m, d] = day.split('-').map(Number);
  const allDayTs = new Date(y, m - 1, d, 9).getTime();
  if (evs.length) groups.push({
    category: 'schedule', label: '日程安排', count: evs.length,
    items: evs.map((o, i) => ({
      id: `e${i}`, title: o.title, time: o.allDay ? allDayTs : o.start,
      ref: { type: 'calendar-event', id: o.eventId },
    })),
  });
  const ps = plans.value.filter((p: any) => p.planAt && dayKeyOf(new Date(p.planAt)) === day);
  if (ps.length) groups.push({
    category: 'schedule', label: '日程安排', count: ps.length,
    items: ps.map((p: any, i: number) => ({
      id: `p${i}`, title: p.title || '未命名计划', time: p.planAt, ref: { type: 'note', id: p.id },
    })),
  });
  const ts = (taskStore.tasks as any[]).filter((t) => t.nextRunAt && dayKeyOf(new Date(t.nextRunAt)) === day);
  if (ts.length) groups.push({
    category: 'automation', label: '定时任务', count: ts.length,
    items: ts.map((t: any) => ({
      id: `t${t.id}`, title: t.name, time: t.nextRunAt, ref: { type: 'scheduled-task', id: t.id },
    })),
  });
  return groups.length ? { day, groups, total: groups.reduce((n, g) => n + g.count, 0) } : null;
}
function dayActivity(key: string) {
  return activityOf(key, () => fallbackActivity(key));
}
function ringStyle(key: string) {
  const tones = dayRingTones(dayActivity(key));
  return {
    '--cad-ring-1': `var(--cad-${tones[0] || 'task'})`,
    '--cad-ring-2': `var(--cad-${tones[1] || tones[0] || 'task'})`,
  };
}
const REF_ROUTE: Record<ActivityRefType, string> = {
  conversation: '/chat', note: '/notes', 'scheduled-task': '/scheduled-tasks',
  'calendar-event': '', learning: '/learning', file: '/chat',
};
function onOpenRef(ref: { type: ActivityRefType; id: string }) {
  const target = REF_ROUTE[ref.type];
  closeDayLayer();
  if (!target) return;
  router.push(target).catch(() => ElMessage.info('请在主界面打开对应模块'));
}
function syncActivity(from: number, to: number) {
  void loadActivity(from, to, `${view.value.y}-${view.value.m}`);
}

const pad = (n: number) => String(n).padStart(2, '0');
const fmtTime = (ts: number) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtDay = (ts: number) => { const d = new Date(ts); return `${d.getMonth() + 1}/${d.getDate()}`; };
const fmtStart = (ts: number) => { const d = new Date(ts); return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const recurLabel = (f: string) => ({ daily: '每天', weekly: '每周', monthly: '每月' } as any)[f] || f;
const chipStyle = (color: string) => { const c = color && /^#[0-9a-f]{6}$/i.test(color) ? color : '#6382ff'; return { background: c + '24', borderLeft: '3px solid ' + c }; };

// —— 数据 ——
const occs = ref<any[]>([]);
const plans = ref<any[]>([]);
async function loadRange() {
  const from = new Date(view.value.y, view.value.m, 1).getTime() - 7 * 86400000;
  const to = new Date(view.value.y, view.value.m + 1, 0).getTime() + 7 * 86400000;
  const r = await api.get<any>(`/calendar/range?from=${from}&to=${to}`);
  const d: any = (r as any).data ?? r; occs.value = d.occurrences || [];
  syncActivity(from, to);
}
async function loadPlans() { const r = await api.get<any>('/notes/notes?kind=plan&sort=plan'); plans.value = (r as any).data || []; }
if (!(taskStore.tasks as any[]).length) void taskStore.loadTasks();

const byDay = computed(() => {
  const m = new Map<string, any[]>();
  for (const o of occs.value) { const a = m.get(o.occDay) || []; a.push(o); m.set(o.occDay, a); }
  for (const a of m.values()) a.sort((x, y) => (x.allDay ? -1 : x.start) - (y.allDay ? -1 : y.start));
  return m;
});
const marksByDay = computed(() => {
  const map = new Map<string, Mark>();
  const touch = (k: string) => { let x = map.get(k); if (!x) { x = {}; map.set(k, x); } return x; };
  for (const [k, arr] of byDay.value) { const x = touch(k); x.hasEvent = true; x.eventText = arr.map((o) => o.title).join('、').slice(0, 80); }
  for (const p of plans.value) { if (!p.planAt) continue; const k = dayKeyOf(new Date(p.planAt)); const x = touch(k); x.hasPlan = true; x.planText = (p.title || '计划').slice(0, 40); }
  for (const t of taskStore.tasks as any[]) { if (!t.nextRunAt) continue; const k = dayKeyOf(new Date(t.nextRunAt)); touch(k).hasTask = true; }
  return map;
});
const cells = computed(() => buildMonthCells(view.value.y, view.value.m, todayKey, marksByDay.value, holidayLookup.value)
  .map((c) => {
    const arr = byDay.value.get(c.key) || [];
    const dotColors = arr.slice(0, 4).map((o) => (o.color && /^#[0-9a-f]{6}$/i.test(o.color) ? o.color : '#6382ff'));
    if (c.hasPlan) dotColors.push('#4e9bff');
    if (c.hasTask) dotColors.push('#f59e0b');
    return { ...c, count: arr.length + (c.hasPlan ? 1 : 0) + (c.hasTask ? 1 : 0), dotColors: dotColors.slice(0, 5) };
  }));

const dayEvents = computed(() => (byDay.value.get(selKey.value) || []).map((o, i) => ({ uid: o.eventId + '-' + i + '-' + o.start, ...o })));
const dayOthers = computed(() => {
  const out: { kind: string; name: string; timeText: string }[] = [];
  for (const p of plans.value) { if (p.planAt && dayKeyOf(new Date(p.planAt)) === selKey.value) out.push({ kind: 'plan', name: p.title || '未命名计划', timeText: fmtTime(p.planAt) }); }
  for (const t of taskStore.tasks as any[]) { if (t.nextRunAt && dayKeyOf(new Date(t.nextRunAt)) === selKey.value) out.push({ kind: 'task', name: t.name, timeText: fmtTime(t.nextRunAt) }); }
  return out;
});

// —— 一句话建事件 ——
const nl = ref('');
const parsed = ref<any>(null);
async function doParse() {
  if (!nl.value.trim()) return;
  const r = await api.post<any>('/calendar/parse', { text: nl.value });
  const item: any = (r as any).data ?? r;
  if (!item || !item.ok) { ElMessage.warning('没解析出内容'); parsed.value = null; return; }
  parsed.value = item;
}
async function addFromNl() {
  const p = parsed.value; if (!p) return;
  const r = await api.post<any>('/calendar/events', { title: p.title, start: p.startTs, end: p.endTs, allDay: p.allDay, remindAt: p.remindAtTs, recur: { freq: 'none' } });
  if ((r as any).ok) { ElMessage.success('已加入日程'); nl.value = ''; parsed.value = null; selKey.value = dayKeyOf(new Date(p.startTs)); invalidateActivity(); await loadRange(); }
  else ElMessage.error((r as any).error || '失败');
}
async function delEvent(e: any) { const r = await api.delete<any>(`/calendar/events/${e.eventId}`); if ((r as any).ok) { ElMessage.success('已删除'); invalidateActivity(); await loadRange(); } }

const conflictMsg = ref('');
const slots = ref<{ start: number; end: number }[]>([]);
async function checkConflict() {
  const r = await api.get<any>(`/calendar/conflicts?from=${now}&to=${now + 90 * 86400000}`);
  const d: any = (r as any).data ?? r; conflictMsg.value = d.count ? `未来发现 ${d.count} 处冲突` : '暂无冲突';
}
async function findSlots() {
  const r = await api.post<any>('/calendar/free-slots', { days: 7, slotMin: 60 });
  const d: any = (r as any).data ?? r; slots.value = d.items || []; if (!slots.value.length) ElMessage.info('近 7 天工作时间已排满');
}
function useSlot(s: { start: number }) { selKey.value = dayKeyOf(new Date(s.start)); nl.value = `${fmtDay(s.start)} ${fmtTime(s.start)} 安排一件事`; void doParse(); }

const icsFile = ref<HTMLInputElement>();
async function exportIcs() {
  const r = await api.get<any>('/calendar/export-ics');
  const text: string = (r as any).data ?? '';
  if (!text || !text.includes('BEGIN:VCALENDAR')) { ElMessage.info('没有可导出的日程'); return; }
  const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar' }));
  const a = document.createElement('a'); a.href = url; a.download = 'calendar.ics'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function pickIcs() { icsFile.value?.click(); }
async function onIcsFile(ev: Event) {
  const f = (ev.target as HTMLInputElement).files?.[0];
  if (icsFile.value) icsFile.value.value = '';
  if (!f) return;
  const text = await f.text();
  const r = await api.post<any>('/calendar/import', { text });
  const d: any = (r as any).data ?? r;
  ElMessage.success(`导入完成：新增 ${d.added}/${d.total} 条`);
  invalidateActivity();
  void loadRange();
}

onMounted(() => {
  void syncHolidays([view.value.y - 1, view.value.y, view.value.y + 1]);
  void loadRange();
  void loadPlans();
});
watch(() => `${view.value.y}-${view.value.m}`, () => {
  void syncHolidays([view.value.y - 1, view.value.y, view.value.y + 1]);
  void loadRange();
});
</script>

<style scoped>
.cal-page {
  height: 100%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  padding: 14px;
  color: var(--color-text);
}
.cal-cols {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(360px, 460px) minmax(0, 1fr);
  gap: 16px;
  min-height: 0;
}
.cal-side,
.cal-main {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border: 1px solid var(--glass-border, var(--color-border));
  border-radius: var(--radius-card);
  background: var(--color-surface);
  box-shadow: var(--shadow-sm);
  backdrop-filter: var(--glass-filter);
  -webkit-backdrop-filter: var(--glass-filter);
}
.cal-side { padding: 14px; }
.cal-main { padding: 16px 18px; overflow-y: auto; }

.cal-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 34px;
  margin-bottom: 10px;
}
.cal-navgroup { display: flex; align-items: center; gap: 8px; }
.cal-mtitle { font-size: 16px; font-weight: 680; letter-spacing: 0; }
.ic {
  display: inline-grid;
  width: 30px;
  height: 30px;
  place-items: center;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
  font-size: 18px;
  line-height: 1;
}
.ic:hover {
  border-color: var(--glass-border, var(--color-border));
  background: var(--color-surface-hover);
  color: var(--color-text);
}
.pill {
  min-height: 32px;
  padding: 0 13px;
  border: 1px solid var(--glass-border, var(--color-border));
  border-radius: 999px;
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: 12.5px;
}
.pill:hover { background: var(--color-surface-hover); color: var(--color-text); }
.pill.on {
  border-color: color-mix(in srgb, var(--color-primary) 48%, var(--glass-border, var(--color-border)));
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.cal-weekdays,
.cal-grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 4px;
}
.cal-weekdays span {
  padding-bottom: 4px;
  color: var(--color-text-tertiary);
  font-size: 12px;
  font-weight: 550;
  text-align: center;
}
.cal-weekdays span.we { color: var(--color-text-secondary); }
.cal-grid { grid-auto-rows: 52px; align-content: start; }
.cal-cell {
  position: relative;
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 1px;
  overflow: hidden;
  padding: 4px 5px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text);
  cursor: pointer;
  text-align: left;
  transition: background var(--motion-fast) var(--ease-standard), border-color var(--motion-fast) var(--ease-standard);
}
.cal-cell:hover:not(:disabled) { background: var(--color-surface-hover); }
.cal-cell.is-out { opacity: 0.28; cursor: default; }
.cal-row1 { display: flex; align-items: center; justify-content: space-between; }
.cal-cday {
  font-size: 14px;
  font-weight: 620;
  font-variant-numeric: tabular-nums;
  line-height: 18px;
}
.cal-cell.is-today .cal-cday { color: var(--color-primary); }
.cal-count {
  min-width: 16px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-size: 10.5px;
  font-weight: 650;
  text-align: center;
}
.cal-holiday-badge {
  display: inline-flex;
  min-width: 16px;
  height: 14px;
  align-items: center;
  justify-content: center;
  padding: 0 3px;
  border-radius: 4px;
  font-size: 9px;
  font-weight: 700;
  line-height: 14px;
}
.cal-holiday-badge.is-rest { background: rgba(225, 29, 72, 0.14); color: #be123c; }
.cal-holiday-badge.is-work { background: rgba(37, 99, 235, 0.13); color: #1d4ed8; }
.cal-clabel {
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cal-clabel.is-jieqi { color: var(--color-success); }
.cal-clabel.is-fest { color: var(--color-danger); }
.cal-dots { display: flex; height: 6px; align-items: center; gap: 3px; }
.dt { width: 6px; height: 6px; border-radius: 50%; }
.cal-cell.is-sel {
  border-color: color-mix(in srgb, var(--color-primary) 44%, transparent);
  background: var(--color-primary-soft);
}
/* 有活动的日子加彩色描边圈（多类双圈），与底栏浮层一致 */
.cal-cell.has-activity .cal-cday { position: relative; display: inline-flex; align-items: center; justify-content: center; min-width: 18px; height: 18px; }
.cal-cell.has-activity .cal-cday::after {
  content: '';
  position: absolute;
  inset: -2px;
  border: 1.4px solid var(--cad-ring-1, var(--color-warning));
  border-radius: 50%;
  pointer-events: none;
}
.cal-cell.has-activity.ring-double .cal-cday::after {
  box-shadow: 0 0 0 1.5px var(--surface-modal, var(--color-bg)), 0 0 0 3px var(--cad-ring-2, var(--color-primary));
}

.cal-dayhead { display: flex; align-items: flex-end; margin-bottom: 14px; }
.cal-dayhead-l { display: flex; align-items: center; gap: 12px; }
.cal-dnum {
  color: var(--color-text);
  font-size: 34px;
  font-weight: 720;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.cal-dmeta-1 { font-size: 14px; font-weight: 620; }
.cal-rel { margin-left: 4px; color: var(--color-primary); font-weight: 550; }
.cal-dmeta-2 { margin-top: 3px; color: var(--color-text-secondary); font-size: 12px; }
.cal-fest { margin-left: 6px; color: var(--color-danger); }
.cal-holiday-detail {
  display: inline-flex;
  align-items: center;
  margin-left: 8px;
  padding: 1px 7px;
  border-radius: 999px;
  font-weight: 650;
}
.cal-holiday-detail.is-rest { background: rgba(225, 29, 72, 0.12); color: #be123c; }
.cal-holiday-detail.is-work { background: rgba(37, 99, 235, 0.12); color: #1d4ed8; }

.cal-ig {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 5px 5px 12px;
  border: 1px solid var(--glass-border-strong, var(--color-border-strong));
  border-radius: var(--radius-sm);
  background: var(--el-fill-color-blank, var(--color-bg));
}
.cal-ig:focus-within {
  border-color: color-mix(in srgb, var(--color-primary) 56%, var(--glass-border, var(--color-border)));
  box-shadow: 0 0 0 2px var(--color-primary-ring);
}
.cal-ig :deep(.voice-btn) {
  border-color: var(--glass-border, var(--color-border));
  background: var(--color-surface);
  color: var(--color-text-secondary);
}
.cal-ig :deep(.voice-btn:hover) {
  background: var(--color-surface-hover);
  color: var(--color-text);
}
.cal-nl {
  flex: 1;
  min-width: 0;
  padding: 6px 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--color-text);
  font-size: 13.5px;
}
.cal-nl::placeholder { color: var(--color-text-tertiary); }
.cal-btn {
  min-height: 34px;
  padding: 0 13px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  cursor: pointer;
  font: inherit;
  font-size: 12.5px;
  font-weight: 560;
  white-space: nowrap;
}
.cal-btn.ghost {
  border-color: var(--glass-border, var(--color-border));
  background: var(--color-surface);
  color: var(--color-text-secondary);
}
.cal-btn.ghost:hover:not(:disabled) {
  background: var(--color-surface-hover);
  color: var(--color-text);
}
.cal-btn.solid {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--skin-on-primary, #fff);
}
.cal-btn.solid:hover:not(:disabled) { filter: brightness(1.05); }
.cal-btn:disabled { opacity: 0.45; cursor: default; }

.cal-preview {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 16px;
  margin-top: 10px;
  padding: 9px 12px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 24%, var(--glass-border, var(--color-border)));
  border-radius: var(--radius-sm);
  background: var(--color-primary-soft);
  font-size: 13px;
}
.cal-preview b { color: var(--color-text); }
.cal-preview span { color: var(--color-primary); }

.cal-tools { display: flex; align-items: center; gap: 8px; margin: 12px 0; }
.cal-msg { color: var(--color-warning); font-size: 12.5px; }
.cal-slots { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 12px; }
.cal-slots-h { color: var(--color-text-secondary); font-size: 12.5px; }
.cal-slot {
  padding: 4px 10px;
  border: 1px solid color-mix(in srgb, var(--color-success) 38%, transparent);
  border-radius: var(--radius-sm);
  background: var(--color-success-soft);
  color: var(--color-success);
  cursor: pointer;
  font: inherit;
  font-size: 12.5px;
}

.cal-daylist-h {
  margin: 6px 0 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--glass-border, var(--color-border));
  color: var(--color-text-secondary);
  font-size: 13px;
  font-weight: 620;
}
.cal-daylist-h em { margin-left: 4px; color: var(--color-primary); font-style: normal; }
.cal-tl { display: flex; flex-direction: column; gap: 8px; }
.cal-item {
  display: flex;
  align-items: stretch;
  gap: 12px;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-surface) 76%, transparent);
}
.cal-item:hover {
  border-color: var(--glass-border, var(--color-border));
  background: var(--color-surface-hover);
}
.cal-time {
  flex: 0 0 46px;
  padding-top: 2px;
  color: var(--color-text-secondary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.cal-bar { flex: 0 0 3px; border-radius: 3px; background: var(--color-text-tertiary); }
.bar-plan { background: var(--color-primary); }
.bar-task { background: var(--color-warning); }
.cal-item-main { flex: 1; min-width: 0; }
.cal-item-t { color: var(--color-text); font-size: 14px; font-weight: 580; }
.cal-item-sub { margin-top: 2px; color: var(--color-text-secondary); font-size: 12px; }
.cal-recur { margin-left: 8px; color: var(--color-primary); font-size: 11px; font-weight: 400; }
.cal-del {
  padding: 0 4px;
  border: 0;
  background: transparent;
  color: var(--color-text-tertiary);
  cursor: pointer;
  font-size: 14px;
  opacity: 0;
  transition: opacity var(--motion-fast) var(--ease-standard);
}
.cal-item:hover .cal-del,
.cal-del:focus-visible { opacity: 1; }
.cal-del:hover { color: var(--color-danger); }
.cal-empty {
  padding: 26px 0;
  color: var(--color-text-tertiary);
  font-size: 13px;
  text-align: center;
}
@media (max-width: 900px) {
  .cal-page {
    height: 100%;
    overflow-y: auto;
    padding: 10px;
  }
  .cal-cols {
    display: flex;
    flex: none;
    min-height: 0;
    flex-direction: column;
    gap: 10px;
  }
  .cal-side,
  .cal-main {
    flex: none;
    min-height: auto;
    overflow: visible;
    padding: 12px;
  }
  .cal-toolbar { margin-bottom: 8px; }
  .cal-grid { grid-auto-rows: 48px; gap: 3px; }
  .cal-cell { min-height: 46px; padding: 3px 4px; border-radius: 8px; }
  .cal-cday { font-size: 13px; }
  .cal-clabel { font-size: 9px; }
  .cal-dayhead { margin-bottom: 10px; }
  .cal-dnum { font-size: 30px; }

  .cal-ig {
    display: grid;
    grid-template-columns: 0.8fr 0.8fr 1.2fr;
    gap: 6px;
    padding: 8px;
  }
  .cal-nl {
    grid-column: 1 / -1;
    width: 100%;
    min-height: 44px;
    padding: 0 8px;
  }
  .cal-ig > :deep(.voice-btn),
  .cal-ig > .cal-btn {
    width: 100%;
    min-height: 44px;
    justify-content: center;
    padding: 0 6px;
  }
  .cal-tools {
    flex-wrap: wrap;
    gap: 8px;
    margin: 10px 0;
  }
  .cal-tools .cal-btn {
    flex: 1 1 calc(50% - 4px);
    min-height: 44px;
    padding: 7px 8px;
  }
  .cal-msg { flex: 1 1 100%; }
  .cal-item { gap: 8px; padding: 8px; }
  .cal-time { flex-basis: 42px; }
  .cal-del { width: 36px; min-height: 36px; opacity: .7; }
}
</style>
