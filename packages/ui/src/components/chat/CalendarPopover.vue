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
    :width="312"
    :show-after="120"
    :hide-after="220"
    :show-arrow="false"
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
        </div>
      </div>

      <!-- ② 宜 / 忌 -->
      <div class="cal-yiji">
        <div class="cal-yi">
          <span class="cal-yj-tag is-yi">宜</span>
          <span class="cal-yj-list">{{ sel.yi.length ? sel.yi.slice(0, 6).join(' · ') : '诸事不宜（参考）' }}</span>
        </div>
        <div class="cal-ji">
          <span class="cal-yj-tag is-ji">忌</span>
          <span class="cal-yj-list">{{ sel.ji.length ? sel.ji.slice(0, 6).join(' · ') : '—' }}</span>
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
      <div class="cal-grid" @mouseleave="hoverKey = ''">
        <button
          v-for="(cell, i) in grid"
          :key="i"
          type="button"
          class="cal-cell"
          :class="{ 'is-out': !cell.inMonth, 'is-today': cell.isToday, 'is-sel': cell.key === selKey, 'is-hover': cell.key === hoverKey }"
          :disabled="!cell.inMonth"
          :title="cell.titleText"
          @mouseenter="cell.inMonth && (hoverKey = cell.key)"
          @click="cell.inMonth && selectDay(cell.key)"
          @contextmenu="onCellContext($event, cell)"
        >
          <span class="cal-cell-top" :class="cell.labelClass">{{ cell.lunarLabel }}</span>
          <span class="cal-cell-day">{{ cell.day }}</span>
          <span class="cal-dots">
            <i v-if="cell.hasPlan" class="dot dot-plan"></i>
            <i v-if="cell.hasTask" class="dot dot-task"></i>
          </span>
        </button>
      </div>

      <!-- ④ 当日计划 / 任务联动（hover 预览 / 点击选中） -->
      <div class="cal-tasks">
        <div class="cal-tasks-head">
          <span>{{ previewDateText }}<span class="cal-rel">（{{ previewRelativeText }}）</span> · {{ previewTotal ? `${previewTotal} 项安排` : '暂无安排' }}</span>
          <button type="button" class="cal-link" @click.stop="ctxCreate(previewKey)">＋ 新建</button>
          <button type="button" class="cal-link" @click.stop="goTasks">管理 ›</button>
        </div>
        <div v-for="(p, i) in previewPlans" :key="'p' + i" class="cal-task-row">
          <span class="cal-task-dot is-plan"></span>
          <span class="cal-task-name">{{ p.name }}</span>
          <span class="cal-task-time">{{ p.timeText }}</span>
        </div>
        <div v-for="(t, i) in previewScheduled" :key="'s' + i" class="cal-task-row">
          <span class="cal-task-dot is-task"></span>
          <span class="cal-task-name">{{ t.name }}</span>
          <span class="cal-task-time">{{ t.timeText }}</span>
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
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { Clock } from '@element-plus/icons-vue';
import { Solar } from 'lunar-javascript';
import { useScheduledTaskStore } from '../../stores/scheduledTask';
import { api } from '../../api/client';

const props = defineProps<{ now: number }>();

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const KEY = 'yz_calendar_birthday';
const router = useRouter();
const taskStore = useScheduledTaskStore();
const popoverRef = ref<any>(null);
const calRef = ref<HTMLElement | null>(null);

const clockText = computed(() => new Date(props.now).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }));

const today = new Date(props.now);
const pad = (n: number) => String(n).padStart(2, '0');
const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
const todayKey = keyOf(today);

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

function shiftMonth(delta: number) {
  let y = view.value.y;
  let m = view.value.m + delta;
  if (m < 0) { m = 11; y--; } else if (m > 11) { m = 0; y++; }
  view.value = { y, m };
  hoverKey.value = '';
}
function selectDay(key: string) { selKey.value = key; }
const viewTitle = computed(() => `${view.value.y} 年 ${view.value.m + 1} 月`);

// 星座（lunar-javascript 无此字段，按标准公历区间计算）
function constellationOf(m: number, d: number): string {
  const arr: [number, string][] = [[19, '摩羯'], [18, '水瓶'], [20, '双鱼'], [19, '白羊'], [20, '金牛'], [21, '双子'], [22, '巨蟹'], [22, '狮子'], [22, '处女'], [22, '天秤'], [21, '天蝎'], [21, '射手'], [21, '摩羯']];
  return arr[m - 1][1] + '座';
}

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
const previewDateText = computed(() => {
  const [, m, d] = previewKey.value.split('-').map(Number);
  return `${m}月${d}日`;
});
// 相对今天的友好提示：今天/明天/后天/昨天/前天，超出则「N 天后 / N 天前」。
const previewRelativeText = computed(() => {
  const [y, m, d] = previewKey.value.split('-').map(Number);
  const target = new Date(y, m - 1, d).getTime();
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const diff = Math.round((target - base) / 86400000);
  if (diff === 0) return '今天';
  if (diff === 1) return '明天';
  if (diff === 2) return '后天';
  if (diff === -1) return '昨天';
  if (diff === -2) return '前天';
  return diff > 0 ? `${diff} 天后` : `${-diff} 天前`;
});

// 选中日的农历/宜忌/节日
const sel = computed(() => {
  const [sy, sm, sd] = selKey.value.split('-').map(Number);
  const s = Solar.fromYmd(sy, sm, sd);
  const lu = s.getLunar();
  const festivals = [...s.getFestivals(), ...lu.getFestivals()];
  return {
    md: [sm, sd] as [number, number],
    solarText: `${sy}年${sm}月${sd}日`,
    weekText: '星期' + WEEKDAYS[new Date(sy, sm - 1, sd).getDay()],
    lunarText: `${lu.getYearInChinese()}年 ${lu.getMonthInChinese()}月${lu.getDayInChinese()}`,
    ganZhiText: `${lu.getYearInGanZhi()}年 ${lu.getDayInGanZhi()}日`,
    shengXiao: lu.getYearShengXiao(),
    jieQi: lu.getJieQi() || '',
    festivals,
    yi: lu.getDayYi(),
    ji: lu.getDayJi(),
  };
});

// 月历网格（日首，6 行）。每格标注：节日(红) > 节气(绿) > 农历(灰)，并带计划/任务点与悬浮提示。
const grid = computed(() => {
  const { y, m } = view.value;
  const first = new Date(y, m, 1);
  const start = first.getDay();
  const days = new Date(y, m + 1, 0).getDate();
  type Cell = { key: string; day: number; m: number; inMonth: boolean; isToday: boolean; hasPlan: boolean; hasTask: boolean; lunarLabel: string; labelClass: string; titleText: string };
  const cells: Cell[] = [];
  const outCell = (d: Date): Cell => ({
    key: keyOf(d), day: d.getDate(), m: d.getMonth() + 1, inMonth: false, isToday: false, hasPlan: false, hasTask: false, lunarLabel: '', labelClass: '', titleText: '',
  });
  for (let i = 0; i < start; i++) cells.push(outCell(new Date(y, m, i - start + 1)));
  for (let dd = 1; dd <= days; dd++) {
    const d = new Date(y, m, dd);
    const k = keyOf(d);
    const s = Solar.fromYmd(y, m + 1, dd);
    const lu = s.getLunar();
    const fest = [...s.getFestivals(), ...lu.getFestivals()];
    const jq = lu.getJieQi();
    const cn = lu.getDayInChinese();
    const lunarShort = cn === '初一' ? lu.getMonthInChinese() + '月' : cn;
    let lunarLabel = lunarShort;
    let labelClass = 'is-lunar';
    if (fest.length) { lunarLabel = fest[0]; labelClass = 'is-fest'; }
    else if (jq) { lunarLabel = jq; labelClass = 'is-jieqi'; }
    const dayPlans = plansByDay.value.get(k) || [];
    const dayTasks = scheduledByDay.value.get(k) || [];
    const titleParts = [`${m + 1}月${dd}日 农历${lunarShort}`];
    if (fest.length) titleParts.push(fest.join(' '));
    if (jq) titleParts.push(jq);
    if (dayPlans.length) titleParts.push('计划：' + dayPlans.map((p) => `${p.timeText} ${p.name}`).join('、'));
    if (dayTasks.length) titleParts.push('定时任务：' + dayTasks.map((t) => `${t.timeText} ${t.name}`).join('、'));
    cells.push({ key: k, day: dd, m: m + 1, inMonth: true, isToday: k === todayKey, hasPlan: dayPlans.length > 0, hasTask: dayTasks.length > 0, lunarLabel, labelClass, titleText: titleParts.join(' · ') });
  }
  while (cells.length % 7 !== 0) cells.push(outCell(new Date(y, m + 1, cells.length - start - days + 1)));
  return cells;
});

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
  // 新建走笔记「计划」：深链 ?plan= 预填日期
  router.push({ path: '/notes', query: { plan: key } })
    .catch(() => ElMessage.info('请在主界面打开「笔记 → 计划」'));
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

function onOpen() {
  if (!taskStore.tasks.length) void taskStore.loadTasks();
  void loadPlans();
}
function goTasks() {
  ctx.visible = false;
  popoverRef.value?.hide?.();
  router.push({ path: '/notes', query: { view: 'plan' } }).catch(() => ElMessage.info('请在主界面打开「笔记 → 计划」'));
}
function goScheduled() {
  ctx.visible = false;
  popoverRef.value?.hide?.();
  router.push('/scheduled-tasks').catch(() => ElMessage.info('请在主界面打开「定时任务」'));
}
</script>

<style scoped>
.st-clock { gap: 4px; }
.st-clock b { font-variant-numeric: tabular-nums; font-weight: 500; }
.cal { position: relative; font-size: 12px; color: var(--color-text, #1f2328); }
.cal-head { padding-bottom: 8px; border-bottom: 1px solid var(--color-border, rgba(0, 0, 0, 0.06)); }
.cal-date-line { display: flex; align-items: baseline; gap: 8px; }
.cal-solar { font-size: 15px; font-weight: 600; }
.cal-week { color: var(--color-text-secondary, #8a8f98); }
.cal-lunar-line { display: flex; justify-content: space-between; margin-top: 2px; color: var(--color-text-secondary, #6b7280); }
.cal-meta { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.cal-chip { padding: 1px 7px; border-radius: 999px; background: var(--color-fill-2, rgba(0, 0, 0, 0.05)); font-size: 11px; }
.cal-chip.is-jieqi { background: rgba(16, 185, 129, 0.12); color: #0f7b5f; }
.cal-chip.is-fest { background: rgba(244, 63, 94, 0.12); color: #c02a4a; }
.cal-yiji { display: flex; gap: 10px; padding: 8px 0; }
.cal-yi, .cal-ji { flex: 1; display: flex; gap: 6px; min-width: 0; }
.cal-yj-tag { flex: 0 0 auto; width: 16px; height: 16px; border-radius: 4px; display: inline-flex; align-items: center; justify-content: center; color: #fff; font-size: 11px; }
.cal-yj-tag.is-yi { background: #10b981; }
.cal-yj-tag.is-ji { background: #ef4444; }
.cal-yj-list { line-height: 1.5; color: var(--color-text-secondary, #57606a); }
.cal-grid-head { display: flex; align-items: center; justify-content: space-between; padding: 2px 0 6px; }
.cal-grid-title { font-weight: 600; }
.cal-nav { border: none; background: transparent; cursor: pointer; font-size: 16px; line-height: 1; color: var(--color-text-secondary, #8a8f98); padding: 0 8px; border-radius: 4px; }
.cal-nav:hover { background: var(--color-fill-2, rgba(0, 0, 0, 0.05)); color: var(--color-text, #1f2328); }
.cal-weekdays, .cal-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px; }
.cal-weekdays span { text-align: center; font-size: 10px; color: var(--color-text-secondary, #8a8f98); padding-bottom: 2px; }
.cal-cell { position: relative; border: none; background: transparent; cursor: pointer; border-radius: 6px; padding: 3px 0 5px; display: flex; flex-direction: column; align-items: center; gap: 1px; color: var(--color-text, #1f2328); }
.cal-cell:hover:not(:disabled) { background: var(--color-fill-2, rgba(0, 0, 0, 0.05)); }
.cal-cell.is-out { opacity: 0.25; cursor: default; }
.cal-cell-day { font-size: 12px; line-height: 1.2; }
.cal-cell-top { font-size: 9px; height: 11px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text-secondary, #a8adb5); }
.cal-cell-top.is-lunar { color: var(--color-text-secondary, #a8adb5); }
.cal-cell-top.is-jieqi { color: #0f7b5f; }
.cal-cell-top.is-fest { color: #c02a4a; font-weight: 600; }
.cal-cell.is-today .cal-cell-day { background: var(--el-color-primary, #409eff); color: #fff; border-radius: 50%; width: 20px; height: 20px; display: inline-flex; align-items: center; justify-content: center; }
.cal-cell.is-sel { box-shadow: inset 0 0 0 1.5px var(--el-color-primary, #409eff); }
.cal-cell.is-hover { background: var(--color-fill-2, rgba(0, 0, 0, 0.05)); }
.cal-dots { display: inline-flex; gap: 2px; height: 5px; }
.cal-dots .dot { width: 4px; height: 4px; border-radius: 50%; }
.cal-dots .dot-plan { background: var(--el-color-primary, #409eff); }
.cal-dots .dot-task { background: #f59e0b; }
.cal-tasks { margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--color-border, rgba(0, 0, 0, 0.08)); }
.cal-tasks-head { display: flex; align-items: center; gap: 8px; color: var(--color-text-secondary, #8a8f98); }
.cal-tasks-head > span:first-child { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cal-rel { color: var(--el-color-primary, #409eff); font-weight: 500; }
.cal-link { border: none; background: transparent; cursor: pointer; color: var(--el-color-primary, #409eff); font-size: 11.5px; padding: 0; }
.cal-task-row { display: flex; align-items: center; gap: 6px; margin-top: 4px; }
.cal-task-dot { width: 5px; height: 5px; border-radius: 50%; flex: 0 0 auto; }
.cal-task-dot.is-plan { background: var(--el-color-primary, #409eff); }
.cal-task-dot.is-task { background: #f59e0b; }
.cal-task-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cal-task-time { color: var(--color-text-secondary, #8a8f98); font-variant-numeric: tabular-nums; }
.cal-fortune { margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--color-border, rgba(0, 0, 0, 0.08)); }
.cal-fortune-hint { display: block; color: var(--color-text-secondary, #8a8f98); margin-bottom: 4px; }
.cal-birthday { width: 100%; padding: 4px 6px; border: 1px solid var(--color-border, rgba(0, 0, 0, 0.12)); border-radius: 6px; background: var(--color-bg-1, #fff); color: inherit; font-size: 12px; }
.cal-fortune-head { display: flex; align-items: center; justify-content: space-between; }
.cal-bazi { font-weight: 600; }
.cal-fortune-row { display: flex; justify-content: space-between; margin-top: 3px; color: var(--color-text-secondary, #57606a); }
.cal-luck { color: #0f7b5f; }
.cal-fortune-tip { margin-top: 4px; line-height: 1.5; }
.cal-fortune-disc { margin-top: 4px; font-size: 10.5px; color: var(--color-text-secondary, #a8adb5); }
.cal-ctx { position: absolute; z-index: 10; min-width: 140px; padding: 4px; border-radius: 8px; background: var(--color-bg-1, #fff); border: 1px solid var(--color-border, rgba(0, 0, 0, 0.1)); box-shadow: 0 6px 20px rgba(0, 0, 0, 0.16); }
.cal-ctx-title { padding: 4px 8px 2px; font-size: 10.5px; color: var(--color-text-secondary, #8a8f98); }
.cal-ctx-item { display: block; width: 100%; text-align: left; border: none; background: transparent; cursor: pointer; padding: 6px 8px; border-radius: 6px; font-size: 12px; color: var(--color-text, #1f2328); }
.cal-ctx-item:hover { background: var(--color-fill-2, rgba(0, 0, 0, 0.05)); color: var(--el-color-primary, #409eff); }
</style>

<style>
.cal-pop-popper.el-popper { padding: 10px 12px !important; border-radius: 12px !important; }
</style>
