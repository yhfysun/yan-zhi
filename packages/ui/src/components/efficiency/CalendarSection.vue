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
        <div class="cal-grid">
          <button v-for="(c, i) in cells" :key="i" type="button" class="cal-cell"
            :class="{ 'is-out': !c.inMonth, 'is-today': c.isToday, 'is-sel': c.key === selKey }"
            :disabled="!c.inMonth" :title="c.titleText"
            @click="c.inMonth && (selKey = c.key)">
            <span class="cal-row1">
              <span class="cal-cday">{{ c.day }}</span>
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
        <div class="cal-dayhead">
          <div class="cal-dayhead-l">
            <span class="cal-dnum">{{ smd[2] }}</span>
            <div class="cal-dmeta">
              <div class="cal-dmeta-1">{{ smd[1] }}月 · {{ selMeta.weekText }} <span class="cal-rel">{{ relText }}</span></div>
              <div class="cal-dmeta-2">农历{{ selMeta.lunarText }} · {{ constellationOf(smd[1], smd[2]) }}<template v-if="selMeta.jieQi"> · {{ selMeta.jieQi }}</template><span v-if="selMeta.festivals.length" class="cal-fest">{{ selMeta.festivals[0] }}</span></div>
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
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../../api/client';
import { useScheduledTaskStore } from '../../stores/scheduledTask';
import { WEEKDAYS, dayKeyOf, dayMeta, relativeText, constellationOf, buildMonthCells, keyToYmd } from '../calendar/calendar-core';
import VoiceInputButton from '../common/VoiceInputButton.vue';
import type { Mark } from '../calendar/calendar-core';

const now = Date.now();
const todayKey = dayKeyOf(new Date(now));
const taskStore = useScheduledTaskStore();

const view = ref({ y: new Date(now).getFullYear(), m: new Date(now).getMonth() });
const selKey = ref(todayKey);
const smd = computed(() => keyToYmd(selKey.value));
const selMeta = computed(() => dayMeta(selKey.value));
const relText = computed(() => relativeText(selKey.value, now));

function shiftMonth(delta: number) { let y = view.value.y; let m = view.value.m + delta; if (m < 0) { m = 11; y--; } else if (m > 11) { m = 0; y++; } view.value = { y, m }; }
function goToday() { view.value = { y: new Date(now).getFullYear(), m: new Date(now).getMonth() }; selKey.value = todayKey; }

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
const cells = computed(() => buildMonthCells(view.value.y, view.value.m, todayKey, marksByDay.value)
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
  if ((r as any).ok) { ElMessage.success('已加入日程'); nl.value = ''; parsed.value = null; selKey.value = dayKeyOf(new Date(p.startTs)); await loadRange(); }
  else ElMessage.error((r as any).error || '失败');
}
async function delEvent(e: any) { const r = await api.delete<any>(`/calendar/events/${e.eventId}`); if ((r as any).ok) { ElMessage.success('已删除'); await loadRange(); } }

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
  void loadRange();
}

onMounted(() => { void loadRange(); void loadPlans(); });
watch(() => `${view.value.y}-${view.value.m}`, () => { void loadRange(); });
</script>

<style scoped>
.cal-page { height: 100%; overflow: hidden; display: flex; flex-direction: column; padding: 14px; color: var(--yz-text, #e6ecf8); }
.cal-cols { flex: 1; display: grid; grid-template-columns: minmax(360px, 460px) 1fr; gap: 16px; min-height: 0; }
.cal-side, .cal-main { background: rgba(255, 255, 255, 0.025); border: 1px solid rgba(255, 255, 255, 0.07); border-radius: 12px; display: flex; flex-direction: column; min-height: 0; }
.cal-side { padding: 14px; }
.cal-main { padding: 16px 18px; overflow-y: auto; }

.cal-toolbar { display: flex; align-items: center; justify-content: space-between; height: 32px; margin-bottom: 10px; }
.cal-navgroup { display: flex; align-items: center; gap: 8px; }
.cal-mtitle { font-size: 16px; font-weight: 650; letter-spacing: .2px; }
.ic { border: none; background: transparent; cursor: pointer; font-size: 18px; line-height: 1; width: 26px; height: 26px; border-radius: 8px; color: var(--yz-text-2, #aeb6c2); }
.ic:hover { background: rgba(255, 255, 255, 0.08); color: #fff; }
.pill { border: 1px solid rgba(255, 255, 255, 0.14); background: transparent; color: var(--yz-text-2, #aeb6c2); border-radius: 999px; padding: 4px 14px; cursor: pointer; font-size: 13px; }
.pill:hover { background: rgba(255, 255, 255, 0.07); } .pill.on { border-color: #6382ff; color: #8fa8ff; }

.cal-weekdays, .cal-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; }
.cal-weekdays span { text-align: center; font-size: 12px; font-weight: 500; color: var(--yz-text-2, #9aa3b2); padding-bottom: 4px; }
.cal-weekdays span.we { color: #7c88a3; }
.cal-grid { grid-auto-rows: 52px; align-content: start; }
.cal-cell { position: relative; border: 1px solid transparent; background: transparent; cursor: pointer; border-radius: 9px; padding: 4px 5px; display: flex; flex-direction: column; gap: 1px; color: var(--yz-text, #e6ecf8); text-align: left; overflow: hidden; }
.cal-cell:hover:not(:disabled) { background: rgba(255, 255, 255, 0.05); }
.cal-cell.is-out { opacity: 0.25; cursor: default; }
.cal-row1 { display: flex; align-items: center; justify-content: space-between; }
.cal-cday { font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; line-height: 18px; }
.cal-cell.is-today .cal-cday { color: #8fa8ff; }
.cal-count { font-size: 10.5px; font-weight: 600; color: #9fb2ff; background: rgba(99, 130, 255, 0.18); border-radius: 999px; padding: 0 5px; min-width: 16px; text-align: center; }
.cal-clabel { font-size: 10px; color: var(--yz-text-2, #8b95a6); line-height: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cal-clabel.is-jieqi { color: #34d399; } .cal-clabel.is-fest { color: #f87171; }
.cal-dots { display: flex; gap: 3px; height: 6px; align-items: center; }
.dt { width: 6px; height: 6px; border-radius: 50%; }
.cal-cell.is-sel { background: rgba(99, 130, 255, 0.14); border-color: rgba(99, 130, 255, 0.5); }

.cal-dayhead { display: flex; align-items: flex-end; margin-bottom: 14px; }
.cal-dayhead-l { display: flex; align-items: center; gap: 12px; }
.cal-dnum { font-size: 34px; font-weight: 700; line-height: 1; color: #fff; font-variant-numeric: tabular-nums; }
.cal-dmeta-1 { font-size: 14px; font-weight: 600; } .cal-rel { color: #8fa8ff; font-weight: 500; margin-left: 4px; }
.cal-dmeta-2 { font-size: 12px; color: var(--yz-text-2, #9aa3b2); margin-top: 3px; }
.cal-fest { margin-left: 6px; color: #f87171; }

.cal-ig { display: flex; align-items: center; gap: 8px; background: rgba(0, 0, 0, 0.22); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 10px; padding: 5px 5px 5px 12px; }
.cal-ig:focus-within { border-color: rgba(99, 130, 255, 0.55); }
.cal-ig :deep(.voice-btn) {
  border-color: rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: #cfd8e8;
}
.cal-ig :deep(.voice-btn:hover) { background: rgba(255, 255, 255, 0.11); color: #fff; }
.cal-nl { flex: 1; border: none; background: transparent; color: #e6ecf8; font-size: 13.5px; outline: none; padding: 6px 0; }
.cal-nl::placeholder { color: #7c88a3; }
.cal-btn { border-radius: 8px; padding: 7px 14px; cursor: pointer; font-size: 13px; white-space: nowrap; border: 1px solid transparent; }
.cal-btn.ghost { background: rgba(255, 255, 255, 0.06); border-color: rgba(255, 255, 255, 0.12); color: #c4ccda; }
.cal-btn.ghost:hover:not(:disabled) { background: rgba(255, 255, 255, 0.11); color: #fff; }
.cal-btn.solid { background: #4e6b80; color: #fff; } .cal-btn.solid:hover:not(:disabled) { background: #5a7c95; }
.cal-btn:disabled { opacity: 0.4; cursor: default; }

.cal-preview { display: flex; flex-wrap: wrap; gap: 6px 16px; align-items: center; margin-top: 10px; padding: 9px 12px; background: rgba(99, 130, 255, 0.1); border: 1px solid rgba(99, 130, 255, 0.28); border-radius: 10px; font-size: 13px; }
.cal-preview b { color: #fff; } .cal-preview span { color: #9fb2ff; }

.cal-tools { display: flex; align-items: center; gap: 10px; margin: 12px 0; }
.cal-msg { font-size: 12.5px; color: #f0b429; }
.cal-slots { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 12px; }
.cal-slots-h { font-size: 12.5px; color: var(--yz-text-2, #9aa3b2); }
.cal-slot { border: 1px solid rgba(52, 211, 153, 0.4); background: rgba(52, 211, 153, 0.12); color: #4ade80; border-radius: 8px; padding: 4px 10px; cursor: pointer; font-size: 12.5px; }

.cal-daylist-h { font-size: 13px; font-weight: 600; color: var(--yz-text-2, #aeb6c2); margin: 6px 0 10px; padding-bottom: 8px; border-bottom: 1px solid rgba(255, 255, 255, 0.07); }
.cal-daylist-h em { font-style: normal; color: #8fa8ff; margin-left: 4px; }
.cal-tl { display: flex; flex-direction: column; gap: 8px; }
.cal-item { display: flex; align-items: stretch; gap: 12px; padding: 8px 10px; border-radius: 10px; background: rgba(255, 255, 255, 0.035); }
.cal-item:hover { background: rgba(255, 255, 255, 0.06); }
.cal-time { flex: 0 0 46px; font-size: 12px; color: var(--yz-text-2, #9aa3b2); padding-top: 2px; font-variant-numeric: tabular-nums; }
.cal-bar { flex: 0 0 3px; border-radius: 3px; background: #64748b; }
.bar-plan { background: #4e9bff; } .bar-task { background: #f59e0b; }
.cal-item-main { flex: 1; min-width: 0; }
.cal-item-t { font-size: 14px; font-weight: 550; color: #eef2f8; }
.cal-item-sub { font-size: 12px; color: var(--yz-text-2, #9aa3b2); margin-top: 2px; }
.cal-recur { margin-left: 8px; font-size: 11px; color: #8fa8ff; font-weight: 400; }
.cal-del { border: none; background: transparent; color: #6b7688; cursor: pointer; font-size: 14px; opacity: 0; transition: opacity .12s; padding: 0 4px; }
.cal-item:hover .cal-del { opacity: 1; } .cal-del:hover { color: #f87171; }
.cal-empty { color: var(--yz-text-2, #9aa3b2); font-size: 13px; padding: 26px 0; text-align: center; }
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
  .chip, .chip.more { display: none; }
}
</style>
