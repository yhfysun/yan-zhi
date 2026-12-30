<template>
  <!-- 底栏时钟 → hover/点击弹日历（公历+农历、宜忌、节日节气、任务点、生日运势）。
       数据源：lunar-javascript（农历/干支/生肖/宜忌/节日/节气/八字）；
       ★ 任务点以「个人计划/行程」为主（笔记模块 kind=plan，planAt），定时任务（自动化调度）次标。
       生日存 localStorage（应用无用户生日字段，见 settings.ts）。算命/运势严格标注「娱乐参考」，
       用 (生日+日期) 的稳定哈希推导，不做任何真实预测。
       交互（参考 Windows 日历）：网格每格显示节日/节气/农历；hover 某天在底部预览当天计划/任务；
       右键某天弹出菜单「在此日新建计划 / 管理待办 / 定时任务」。新建走笔记「计划」表单
       （/notes?plan=YYYY-MM-DD 预填日期），不在此重复那份表单。 -->
  <el-popover
    ref="popoverRef"
    placement="top-end"
    trigger="hover"
    :width="340"
    :show-after="120"
    :hide-after="220"
    :show-arrow="false"
    :persistent="true"
    popper-class="cal-pop-popper"
    @show="onOpen"
    @hide="ctx.visible = false"
  >
    <template #reference>
      <span class="st-item st-clock" role="button" tabindex="0" title="查看日历 · 农历/宜忌/待办">
        <el-icon :size="11"><Clock /></el-icon>
        <b>{{ clockText }}</b>
      </span>
    </template>

    <div ref="calRef" class="cal" @click="ctx.visible = false">
      <!-- ① 日期头 -->
      <div class="cal-head">
        <div class="cal-date-line">
          <span class="cal-solar">{{ sel.solarText }}</span>
          <span class="cal-week">{{ sel.weekText }}</span>
        </div>
        <div class="cal-lunar-line">
          <span>农历 {{ sel.lunarText }}</span>
          <span class="cal-gz">{{ sel.ganZhiText }}</span>
        </div>
        <div class="cal-meta">
          <span class="cal-chip">生肖 {{ sel.shengXiao }}</span>
          <span class="cal-chip">{{ constellationOf(sel.md[0], sel.md[1]) }}</span>
          <span v-if="sel.jieQi" class="cal-chip is-jieqi">{{ sel.jieQi }}</span>
          <span v-for="f in sel.festivals" :key="f" class="cal-chip is-fest">{{ f }}</span>
          <span v-if="selHoliday" class="cal-chip" :class="selHoliday.isOffDay ? 'is-rest' : 'is-work'">
            {{ selHoliday.badge }} · {{ selHoliday.name }}
          </span>
        </div>
      </div>

      <!-- ①.5 快捷天气：完整管理和七日预报在效率中心日历页 -->
      <WeatherCard compact @open-calendar="goWeather" />

      <!-- ② 宜 / 忌 -->
      <div class="cal-yiji">
        <div class="cal-yi">
          <span class="cal-yj-tag is-yi">宜</span>
          <span class="cal-yj-list" :title="sel.yi.join(' · ')">{{ sel.yi.length ? sel.yi.slice(0, 3).join(' · ') : '诸事不宜（参考）' }}</span>
        </div>
        <div class="cal-ji">
          <span class="cal-yj-tag is-ji">忌</span>
          <span class="cal-yj-list" :title="sel.ji.join(' · ')">{{ sel.ji.length ? sel.ji.slice(0, 3).join(' · ') : '—' }}</span>
        </div>
      </div>

      <!-- ③ 月历网格 -->
      <div class="cal-grid-head">
        <button type="button" class="cal-nav" title="上一月" @click.stop="shiftMonth(-1)">‹</button>
        <span class="cal-grid-title">{{ viewTitle }}</span>
        <button type="button" class="cal-nav" title="下一月" @click.stop="shiftMonth(1)">›</button>
      </div>
      <div class="cal-weekdays">
        <span v-for="w in WEEKDAYS" :key="w">{{ w }}</span>
      </div>
      <div class="cal-grid" @mouseleave="onGridLeave">
        <button
          v-for="(cell, i) in grid"
          :key="i"
          type="button"
          class="cal-cell"
          :class="{
            'is-out': !cell.inMonth,
            'is-today': cell.isToday,
            'is-sel': cell.key === selKey,
            'is-hover': cell.key === hoverKey,
            'is-rest-day': cell.holidayClass === 'is-rest',
            'is-work-day': cell.holidayClass === 'is-work',
            'has-activity': !!dayActivity(cell.key),
            'ring-double': dayRingOf(dayActivity(cell.key)) === 'double',
          }"
          :style="ringStyle(cell.key)"
          :disabled="!cell.inMonth"
          :title="cell.titleText"
          @mouseenter="onCellEnter($event, cell)"
          @click="cell.inMonth && selectDay(cell.key)"
          @contextmenu="onCellContext($event, cell)"
        >
          <span class="cal-cell-top" :class="cell.labelClass">{{ cell.lunarLabel }}</span>
          <span class="cal-cell-day">{{ cell.day }}</span>
          <span class="cal-dots">
            <i v-if="cell.hasPlan" class="dot dot-plan"></i>
            <i v-if="cell.hasTask" class="dot dot-task"></i>
          </span>
          <span v-if="cell.holidayBadge" class="cal-holiday-badge" :class="cell.holidayClass">{{ cell.holidayBadge }}</span>
        </button>
      </div>

      <!-- ④ 当日计划 / 任务联动（hover 预览 / 点击选中） -->
      <div class="cal-tasks">
        <div class="cal-tasks-head">
          <span>{{ previewDateText }}<span class="cal-rel">（{{ previewRelativeText }}）</span> · {{ previewTotal ? `${previewTotal} 项安排` : '暂无安排' }}</span>
          <button type="button" class="cal-link" @click.stop="ctxCreate(previewKey)">＋ 新建</button>
          <button type="button" class="cal-link" @click.stop="goTasks">管理 ›</button>
        </div>
        <div v-for="(p, i) in visiblePreviewPlans" :key="'p' + i" class="cal-task-row">
          <span class="cal-task-dot is-plan"></span>
          <span class="cal-task-name">{{ p.name }}</span>
          <span class="cal-task-time">{{ p.timeText }}</span>
        </div>
        <div v-for="(t, i) in visiblePreviewScheduled" :key="'s' + i" class="cal-task-row">
          <span class="cal-task-dot is-task"></span>
          <span class="cal-task-name">{{ t.name }}</span>
          <span class="cal-task-time">{{ t.timeText }}</span>
        </div>
        <div v-if="hiddenPreviewCount" class="cal-task-more">
          另有 {{ hiddenPreviewCount }} 项，点「管理」查看全部
        </div>
      </div>

      <!-- ⑤ 今日运势（娱乐） -->
      <div class="cal-fortune">
        <template v-if="!birthday">
          <span class="cal-fortune-hint">设置出生日期，查看星座 · 生肖 · 当日运势（娱乐）</span>
          <input
            v-model="birthdayDraft"
            type="date"
            class="cal-birthday"
            :max="todayKey"
            @change="saveBirthday(birthdayDraft)"
          />
        </template>
        <template v-else>
          <div class="cal-fortune-head">
            <span class="cal-bazi">你的日柱参考 · {{ fortune.baziDay }}</span>
            <button type="button" class="cal-link" @click="clearBirthday">改</button>
          </div>
          <div class="cal-fortune-row">
            <span>{{ constellationOf(bday!.m, bday!.d) }} · 属{{ fortune.shengXiao }}</span>
            <span class="cal-luck">今日指数 {{ fortune.score }} · 幸运数 {{ fortune.lucky }}</span>
          </div>
          <div class="cal-fortune-tip">{{ fortune.tip }}</div>
          <div class="cal-fortune-disc">※ 黄历与运势均为民俗娱乐参考，非决策依据</div>
        </template>
      </div>

      <!-- 右键菜单 -->
      <div
        v-if="ctx.visible"
        class="cal-ctx"
        :style="{ left: ctx.x + 'px', top: ctx.y + 'px' }"
        @click.stop
        @contextmenu.prevent.stop
      >
        <div class="cal-ctx-title">{{ ctx.dateText }}</div>
        <button type="button" class="cal-ctx-item" @click.stop="ctxCreate(ctx.key)">在此日新建计划</button>
        <button type="button" class="cal-ctx-item" @click.stop="goTasks">管理待办 / 行程</button>
        <button type="button" class="cal-ctx-item" @click.stop="goScheduled">定时任务…</button>
      </div>
    </div>
  </el-popover>

  <!-- 当天按任务分类的 hover 气泡 / 点击详情卡（与效率中心整页共用） -->
  <CalendarDayPopover
    :visible="detailDay ? true : hoverVisible"
    :day="detailDay || hoverKey"
    :activity="dayActivity(detailDay || hoverKey)"
    :anchor="hoverAnchor"
    :mode="detailDay ? 'detail' : 'hover'"
    :now="now"
    @enter="onPanelEnter"
    @leave="onPanelLeave"
    @close="closeDayLayer"
    @open-detail="(d) => openDetail(d)"
    @open-ref="onOpenRef"
  />
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { Clock } from '@element-plus/icons-vue';
import { Solar } from 'lunar-javascript';
import { useScheduledTaskStore } from '../../stores/scheduledTask';
import { api } from '../../api/client';
import { WEEKDAYS, dayKeyOf, dayMeta, constellationOf, relativeText, buildMonthCells, dayRingOf, dayRingTones } from '../calendar/calendar-core';
import type { ActivityRefType, Mark } from '../calendar/calendar-core';
import { useChinaHolidaySchedules } from '../calendar/useChinaHolidaySchedules';
import { useCalendarActivity } from '../calendar/useCalendarActivity';
import CalendarDayPopover from '../calendar/CalendarDayPopover.vue';
import WeatherCard from '../wellbeing/WeatherCard.vue';

const props = defineProps<{ now: number }>();

const KEY = 'yz_calendar_birthday';
const router = useRouter();
const taskStore = useScheduledTaskStore();
const popoverRef = ref<any>(null);
const calRef = ref<HTMLElement | null>(null);

const clockText = computed(() => new Date(props.now).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }));

const today = new Date(props.now);
const keyOf = (d: Date) => dayKeyOf(d);
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
const todayKey = keyOf(today);
const { holidayLookup, syncHolidays } = useChinaHolidaySchedules();
const holidayYearsAround = (year: number) => [year - 1, year, year + 1];

// 生日（localStorage）
const birthday = ref<string>(localStorage.getItem(KEY) || '');
const birthdayDraft = ref(birthday.value);
const bday = computed(() => (birthday.value ? { y: +birthday.value.slice(0, 4), m: +birthday.value.slice(5, 7), d: +birthday.value.slice(8, 10) } : null));
function saveBirthday(v: string) {
  if (!v) return;
  birthday.value = v;
  localStorage.setItem(KEY, v);
}
function clearBirthday() {
  birthday.value = '';
  birthdayDraft.value = '';
  localStorage.removeItem(KEY);
}

// 月视图 + 选中日 + hover 预览日
const view = ref({ y: today.getFullYear(), m: today.getMonth() });
const selKey = ref(todayKey);
const hoverKey = ref('');

// 当天活动（按任务分类）气泡与详情层
const { activityOf, loadRange: loadActivity } = useCalendarActivity();
const hoverAnchor = ref<HTMLElement | null>(null);
const hoverVisible = ref(false);
const detailDay = ref('');
let hoverTimer: ReturnType<typeof setTimeout> | null = null;
function clearHoverTimer() { if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; } }
function onCellEnter(e: MouseEvent, cell: { inMonth: boolean; key: string }) {
  if (!cell.inMonth) return;
  hoverKey.value = cell.key;
  hoverAnchor.value = e.currentTarget as HTMLElement;
  clearHoverTimer();
  if (detailDay.value) return;
  hoverTimer = setTimeout(() => { hoverVisible.value = true; }, 120);
}
function scheduleHoverHide() {
  clearHoverTimer();
  hoverTimer = setTimeout(() => { hoverVisible.value = false; }, 180);
}
function onGridLeave() { hoverKey.value = ''; scheduleHoverHide(); }
function onPanelEnter() { clearHoverTimer(); }
function onPanelLeave() { scheduleHoverHide(); }
function openDetail(key: string) { clearHoverTimer(); detailDay.value = key; hoverVisible.value = false; }
function closeDayLayer() { clearHoverTimer(); detailDay.value = ''; hoverVisible.value = false; }
function dayTimeOf(day: string, hhmm: string): number {
  const [y, m, d] = day.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  return new Date(y, m - 1, d, h || 0, mi || 0).getTime();
}
function fallbackActivity(day: string) {
  const groups: any[] = [];
  const ps = plansByDay.value.get(day) || [];
  if (ps.length) groups.push({
    category: 'schedule', label: '日程安排', count: ps.length,
    items: ps.map((x, i) => ({ id: `p${i}`, title: x.name, time: dayTimeOf(day, x.timeText), ref: { type: 'note', id: `${day}-${i}` } })),
  });
  const ts = scheduledByDay.value.get(day) || [];
  if (ts.length) groups.push({
    category: 'automation', label: '定时任务', count: ts.length,
    items: ts.map((x, i) => ({ id: `s${i}`, title: x.name, time: dayTimeOf(day, x.timeText), ref: { type: 'scheduled-task', id: `${day}-${i}` } })),
  });
  return groups.length ? { day, groups, total: ps.length + ts.length } : null;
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

function shiftMonth(delta: number) {
  let y = view.value.y;
  let m = view.value.m + delta;
  if (m < 0) { m = 11; y--; } else if (m > 11) { m = 0; y++; }
  view.value = { y, m };
  hoverKey.value = '';
}
function selectDay(key: string) { selKey.value = key; openDetail(key); }
const viewTitle = computed(() => `${view.value.y} 年 ${view.value.m + 1} 月`);
watch(() => `${view.value.y}-${view.value.m}`, () => {
  void syncHolidays(holidayYearsAround(view.value.y));
  void syncActivity();
});

// 个人计划（笔记 kind=plan）：主数据源
const plans = ref<any[]>([]);
async function loadPlans() {
  const r = await api.get<any[]>('/notes/notes?kind=plan&sort=plan');
  plans.value = 'data' in r && Array.isArray(r.data) ? r.data : [];
}

type DayItem = { name: string; timeText: string };
// 计划按日聚合
const plansByDay = computed(() => {
  const map = new Map<string, DayItem[]>();
  for (const p of plans.value) {
    if (!p.planAt) continue;
    const k = keyOf(new Date(p.planAt));
    const item: DayItem = { name: p.title || '未命名计划', timeText: hhmm(p.planAt) };
    const arr = map.get(k);
    if (arr) arr.push(item); else map.set(k, [item]);
  }
  return map;
});
// 定时任务（自动化）按日聚合 —— 次级标记
const scheduledByDay = computed(() => {
  const map = new Map<string, DayItem[]>();
  for (const t of taskStore.tasks as any[]) {
    if (!t.nextRunAt) continue;
    const k = keyOf(new Date(t.nextRunAt));
    const item: DayItem = { name: t.name, timeText: hhmm(t.nextRunAt) };
    const arr = map.get(k);
    if (arr) arr.push(item); else map.set(k, [item]);
  }
  return map;
});

// 预览日：hover 优先，否则选中日
const previewKey = computed(() => hoverKey.value || selKey.value);
const previewPlans = computed(() => plansByDay.value.get(previewKey.value) || []);
const previewScheduled = computed(() => scheduledByDay.value.get(previewKey.value) || []);
const previewTotal = computed(() => previewPlans.value.length + previewScheduled.value.length);
const visiblePreviewPlans = computed(() => previewPlans.value.slice(0, 2));
const visiblePreviewScheduled = computed(() => previewScheduled.value.slice(0, 2));
const hiddenPreviewCount = computed(() => Math.max(
  0,
  previewTotal.value - visiblePreviewPlans.value.length - visiblePreviewScheduled.value.length,
));
const previewDateText = computed(() => {
  const [, m, d] = previewKey.value.split('-').map(Number);
  return `${m}月${d}日`;
});
// 相对今天的友好提示：复用内核
const previewRelativeText = computed(() => relativeText(previewKey.value, props.now));
const selHoliday = computed(() => holidayLookup.value.get(selKey.value) || null);

// 选中日的农历/宜忌/节日（复用内核 dayMeta）
const sel = computed(() => {
  const [, sm, sd] = selKey.value.split('-').map(Number);
  return { ...dayMeta(selKey.value), md: [sm, sd] as [number, number] };
});

// 月历网格：复用内核 buildMonthCells，角标来自计划/任务聚合
const marksByDay = computed(() => {
  const map = new Map<string, Mark>();
  for (const [k, arr] of plansByDay.value) if (arr.length) map.set(k, { ...(map.get(k) || {}), hasPlan: true, planText: arr.map((x) => `${x.timeText} ${x.name}`).join('、').slice(0, 60) });
  for (const [k, arr] of scheduledByDay.value) if (arr.length) map.set(k, { ...(map.get(k) || {}), hasTask: true, taskText: arr.map((x) => `${x.timeText} ${x.name}`).join('、').slice(0, 60) });
  return map;
});
const grid = computed(() => buildMonthCells(
  view.value.y,
  view.value.m,
  todayKey,
  marksByDay.value,
  holidayLookup.value,
));

// 右键菜单
const ctx = reactive({ visible: false, x: 0, y: 0, key: '', dateText: '' });
function onCellContext(e: MouseEvent, cell: { inMonth: boolean; key: string; m: number; day: number }) {
  if (!cell.inMonth) return;
  e.preventDefault();
  e.stopPropagation();
  const rect = calRef.value?.getBoundingClientRect();
  const [sm, sd] = [cell.m, cell.day];
  ctx.key = cell.key;
  ctx.dateText = `${sm}月${sd}日`;
  ctx.visible = true;
  if (rect) {
    ctx.x = Math.max(4, Math.min(e.clientX - rect.left, rect.width - 150));
    ctx.y = Math.max(4, Math.min(e.clientY - rect.top, rect.height - 104));
  } else {
    ctx.x = 8; ctx.y = 8;
  }
}
function ctxCreate(key: string) {
  ctx.visible = false;
  popoverRef.value?.hide?.();
  // 新建走效率中心「任务」段（原笔记计划已迁出）
  router.push({ path: '/efficiency', query: { tab: 'tasks' } })
    .catch(() => ElMessage.info('请在主界面打开「效率 → 任务」'));
}

// 运势：由 (生日 + 今日) 稳定哈希推导，纯娱乐，绝不宣称预测
const fortune = computed(() => {
  if (!bday.value) return { baziDay: '', shengXiao: '', score: 0, lucky: 0, tip: '' };
  const lu = Solar.fromYmd(bday.value.y, bday.value.m, bday.value.d).getLunar();
  const ec = lu.getEightChar();
  const seed = (bday.value.y * 372 + bday.value.m * 31 + bday.value.d + today.getFullYear() * 12 + today.getMonth() + today.getDate());
  const score = 60 + (seed % 41); // 60–100
  const lucky = 1 + (seed % 99);
  const tips = [
    '宜整理桌面与待办，先把最久没动的那件事推进一小步。',
    '宜沟通与合作，今天开口比闷头做更容易有回响。',
    '宜学习与沉淀，读点新东西、记点笔记，回报在未来。',
    '宜理财与复盘，别冲动下单，先看看上个月的账。',
    '宜运动与作息，早睡半小时，明天状态会明显不同。',
    '宜表达感谢与修复关系，一句软话胜过很多道理。',
  ];
  return {
    baziDay: ec.getDay(),
    shengXiao: lu.getYearShengXiao(),
    score,
    lucky,
    tip: tips[seed % tips.length],
  };
});

function syncActivity() {
  const from = new Date(view.value.y, view.value.m, 1).getTime() - 7 * 86400000;
  const to = new Date(view.value.y, view.value.m + 1, 0).getTime() + 7 * 86400000;
  void loadActivity(from, to, `${view.value.y}-${view.value.m}`);
}
function onOpen() {
  void syncHolidays(holidayYearsAround(view.value.y));
  if (!taskStore.tasks.length) void taskStore.loadTasks();
  void loadPlans();
  void syncActivity();
}
function goTasks() {
  ctx.visible = false;
  popoverRef.value?.hide?.();
  router.push({ path: '/efficiency', query: { tab: 'tasks' } }).catch(() => ElMessage.info('请在主界面打开「效率 → 任务」'));
}
function goScheduled() {
  ctx.visible = false;
  popoverRef.value?.hide?.();
  router.push('/scheduled-tasks').catch(() => ElMessage.info('请在主界面打开「定时任务」'));
}
function goWeather() {
  ctx.visible = false;
  popoverRef.value?.hide?.();
  router.push({
    path: '/efficiency',
    query: { tab: 'calendar', weather: '1' },
  }).catch(() => ElMessage.info('请在主界面打开「效率 → 日历」'));
}
</script>

<style scoped>
.st-clock { display: inline-flex; align-items: center; gap: 4px; line-height: 1; vertical-align: middle; }
.st-clock :deep(.el-icon) { display: inline-flex; align-items: center; }
.st-clock b { font-variant-numeric: tabular-nums; font-weight: 500; line-height: 1; }
.cal { position: relative; font-size: 11.5px; color: var(--color-text, #1f2328); }
.cal-head { padding-bottom: 5px; border-bottom: 1px solid var(--color-border, rgba(0, 0, 0, 0.06)); }
.cal-date-line { display: flex; align-items: baseline; gap: 6px; }
.cal-solar { font-size: 14px; font-weight: 650; line-height: 1.25; }
.cal-week { color: var(--color-text-secondary, #8a8f98); font-size: 11px; }
.cal-lunar-line { display: flex; justify-content: space-between; margin-top: 1px; color: var(--color-text-secondary, #6b7280); font-size: 11px; line-height: 1.35; }
.cal-meta { display: flex; flex-wrap: wrap; gap: 3px; margin-top: 4px; }
.cal-chip { padding: 0 5px; border-radius: 999px; background: var(--color-fill-2, rgba(0, 0, 0, 0.05)); font-size: 10px; line-height: 16px; }
.cal-chip.is-jieqi { background: rgba(16, 185, 129, 0.12); color: #0f7b5f; }
.cal-chip.is-fest { background: rgba(244, 63, 94, 0.12); color: #c02a4a; }
.cal-chip.is-rest { background: rgba(225, 29, 72, 0.14); color: #be123c; font-weight: 600; }
.cal-chip.is-work { background: rgba(37, 99, 235, 0.13); color: #1d4ed8; font-weight: 600; }
.cal :deep(.weather-card.is-compact) { margin-bottom: 6px; border-radius: var(--radius-sm); box-shadow: none; }
.cal :deep(.weather-card.is-compact .weather-compact-line) { min-height: 34px; padding: 0 8px; gap: 5px; }
.cal :deep(.weather-card.is-compact .weather-compact-city) { font-size: 12px; }
.cal :deep(.weather-card.is-compact .weather-compact-line strong) { font-size: 15px; }
.cal :deep(.weather-card.is-compact .weather-compact-condition) { font-size: 11px; }
.cal-yiji { display: flex; gap: 8px; padding: 5px 0; }
.cal-yi, .cal-ji { flex: 1; display: flex; align-items: flex-start; gap: 4px; min-width: 0; }
.cal-yj-tag { flex: 0 0 auto; width: 15px; height: 15px; border-radius: 4px; display: inline-flex; align-items: center; justify-content: center; color: #fff; font-size: 10px; }
.cal-yj-tag.is-yi { background: #10b981; }
.cal-yj-tag.is-ji { background: #ef4444; }
.cal-yj-list { overflow: hidden; line-height: 1.35; color: var(--color-text-secondary, #57606a); text-overflow: ellipsis; white-space: nowrap; }
.cal-grid-head { display: flex; align-items: center; justify-content: space-between; padding: 1px 0 3px; }
.cal-grid-title { font-weight: 600; }
.cal-nav { border: none; background: transparent; cursor: pointer; font-size: 15px; line-height: 1; color: var(--color-text-secondary, #8a8f98); padding: 0 6px; border-radius: 4px; }
.cal-nav:hover { background: var(--color-fill-2, rgba(0, 0, 0, 0.05)); color: var(--color-text, #1f2328); }
.cal-weekdays, .cal-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 1px 2px; }
.cal-weekdays span { text-align: center; font-size: 9.5px; color: var(--color-text-secondary, #8a8f98); padding-bottom: 1px; }
.cal-cell { position: relative; height: 29px; border: none; background: transparent; cursor: pointer; border-radius: 5px; padding: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0; color: var(--color-text, #1f2328); }
.cal-cell:hover:not(:disabled) { background: var(--color-fill-2, rgba(0, 0, 0, 0.05)); }
.cal-cell.is-out { opacity: 0.25; cursor: default; }
.cal-cell.is-rest-day .cal-cell-top { padding-right: 10px; }
.cal-cell.is-work-day .cal-cell-top { padding-right: 10px; }
.cal-cell-day { font-size: 12px; line-height: 1.1; }
.cal-cell-top { font-size: 8.5px; height: 8px; line-height: 1; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text-secondary, #a8adb5); }
.cal-cell-top.is-lunar { color: var(--color-text-secondary, #a8adb5); }
.cal-cell-top.is-jieqi { color: #0f7b5f; }
.cal-cell-top.is-fest { color: #c02a4a; font-weight: 600; }
.cal-cell.is-today .cal-cell-day { background: var(--el-color-primary, #409eff); color: #fff; border-radius: 50%; width: 18px; height: 18px; display: inline-flex; align-items: center; justify-content: center; }
/* 有活动的日子加彩色描边圈（多类双圈），与事件日历一致 */
.cal-cell.has-activity .cal-cell-day { position: relative; display: inline-flex; align-items: center; justify-content: center; min-width: 18px; height: 18px; }
.cal-cell.has-activity .cal-cell-day::after {
  content: '';
  position: absolute;
  inset: -2px;
  border: 1.4px solid var(--cad-ring-1, var(--color-warning));
  border-radius: 50%;
  pointer-events: none;
}
.cal-cell.has-activity.ring-double .cal-cell-day::after {
  box-shadow: 0 0 0 1.5px var(--surface-modal, var(--color-bg)), 0 0 0 3px var(--cad-ring-2, var(--color-primary));
}
.cal-cell.is-sel { box-shadow: inset 0 0 0 1.5px var(--el-color-primary, #409eff); }
.cal-cell.is-hover { background: var(--color-fill-2, rgba(0, 0, 0, 0.05)); }
.cal-dots { display: inline-flex; gap: 2px; height: 4px; margin-top: 1px; }
.cal-dots .dot { width: 3px; height: 3px; border-radius: 50%; }
.cal-dots .dot-plan { background: var(--el-color-primary, #409eff); }
.cal-dots .dot-task { background: #f59e0b; }
.cal-holiday-badge {
  position: absolute;
  top: 1px;
  right: 1px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 12px;
  height: 12px;
  padding: 0 2px;
  border-radius: 4px;
  font-size: 8px;
  font-weight: 700;
  line-height: 12px;
}
.cal-holiday-badge.is-rest { background: rgba(225, 29, 72, 0.15); color: #be123c; }
.cal-holiday-badge.is-work { background: rgba(37, 99, 235, 0.14); color: #1d4ed8; }
.cal-tasks { margin-top: 5px; padding-top: 5px; border-top: 1px dashed var(--color-border, rgba(0, 0, 0, 0.08)); }
.cal-tasks-head { display: flex; align-items: center; gap: 6px; color: var(--color-text-secondary, #8a8f98); font-size: 11px; }
.cal-tasks-head > span:first-child { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cal-rel { color: var(--el-color-primary, #409eff); font-weight: 500; }
.cal-link { border: none; background: transparent; cursor: pointer; color: var(--el-color-primary, #409eff); font-size: 11px; padding: 0; }
.cal-task-row { display: flex; align-items: center; gap: 6px; margin-top: 2px; font-size: 11px; }
.cal-task-dot { width: 5px; height: 5px; border-radius: 50%; flex: 0 0 auto; }
.cal-task-dot.is-plan { background: var(--el-color-primary, #409eff); }
.cal-task-dot.is-task { background: #f59e0b; }
.cal-task-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cal-task-time { color: var(--color-text-secondary, #8a8f98); font-variant-numeric: tabular-nums; }
.cal-task-more { margin-top: 2px; color: var(--color-text-secondary, #8a8f98); font-size: 10.5px; }
.cal-fortune { margin-top: 5px; padding-top: 5px; border-top: 1px dashed var(--color-border, rgba(0, 0, 0, 0.08)); }
.cal-fortune-hint { display: block; color: var(--color-text-secondary, #8a8f98); margin-bottom: 3px; font-size: 10.5px; line-height: 1.35; }
.cal-birthday { width: 100%; height: 26px; padding: 2px 6px; border: 1px solid var(--color-border, rgba(0, 0, 0, 0.12)); border-radius: 6px; background: var(--color-bg-1, #fff); color: inherit; font-size: 11px; }
.cal-fortune-head { display: flex; align-items: center; justify-content: space-between; }
.cal-bazi { font-weight: 600; }
.cal-fortune-row { display: flex; justify-content: space-between; margin-top: 2px; color: var(--color-text-secondary, #57606a); font-size: 11px; }
.cal-luck { color: #0f7b5f; }
.cal-fortune-tip { margin-top: 3px; font-size: 11px; line-height: 1.4; }
.cal-fortune-disc { margin-top: 2px; font-size: 10px; color: var(--color-text-secondary, #a8adb5); }
.cal-ctx { position: absolute; z-index: 10; min-width: 140px; padding: 4px; border-radius: 8px; background: var(--color-bg-1, #fff); border: 1px solid var(--color-border, rgba(0, 0, 0, 0.1)); box-shadow: 0 6px 20px rgba(0, 0, 0, 0.16); }
.cal-ctx-title { padding: 4px 8px 2px; font-size: 10.5px; color: var(--color-text-secondary, #8a8f98); }
.cal-ctx-item { display: block; width: 100%; text-align: left; border: none; background: transparent; cursor: pointer; padding: 6px 8px; border-radius: 6px; font-size: 12px; color: var(--color-text, #1f2328); }
.cal-ctx-item:hover { background: var(--color-fill-2, rgba(0, 0, 0, 0.05)); color: var(--el-color-primary, #409eff); }
</style>

<style>
.cal-pop-popper.el-popper {
  max-height: calc(100vh - 54px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 8px 10px !important;
  border-radius: 12px !important;
}
</style>
