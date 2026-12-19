<template>
  <div class="tt-page">
    <div class="tt-grid">
      <div class="tt-datebar">
        <div class="tt-date-nav">
          <button type="button" title="前一天" aria-label="前一天" @click="shiftDay(-1)">
            <ChevronLeft :size="18" />
          </button>
          <label class="tt-date-label">
            <CalendarDays :size="15" />
            <span>{{ selectedDateTitle }}</span>
            <input type="date" :value="selectedDay" aria-label="选择日期" @change="onDateInput" />
          </label>
          <button type="button" title="后一天" aria-label="后一天" @click="shiftDay(1)">
            <ChevronRight :size="18" />
          </button>
          <button type="button" class="tt-today-btn" :class="{ active: selectedDay === todayKey }" @click="goToday">
            今天
          </button>
        </div>
        <button type="button" class="tt-backfill-btn" @click="openManual()">
          <Plus :size="16" />补记
        </button>
      </div>

      <div class="tt-primary">
        <section v-if="active" class="tt-running">
          <div class="tt-running-head">
            <span class="tt-live-dot"></span>
            <span>正在计时</span>
            <em :style="{ '--cat-color': categoryColor(active.category) }">{{ categoryLabel(active.category) }}</em>
          </div>
          <div class="tt-running-body">
            <div class="tt-running-copy">
              <strong>{{ active.activity }}</strong>
              <span>开始于 {{ formatTime(active.startedAt) }}</span>
            </div>
            <time class="tt-running-clock">{{ formatClock(activeElapsedMs) }}</time>
            <button type="button" class="tt-stop-btn" @click="stopTimer">
              <Square :size="14" fill="currentColor" />停止
            </button>
          </div>
        </section>

        <section v-else class="tt-composer">
          <form class="tt-start-form" @submit.prevent="startTimer">
            <div class="tt-start-input">
              <Play :size="16" />
              <input
                v-model="composerActivity"
                type="text"
                maxlength="80"
                placeholder="正在做什么"
                autocomplete="off"
              />
              <button type="submit" :disabled="starting || !composerActivity.trim()">
                {{ starting ? '开始中…' : '开始' }}
              </button>
            </div>
            <div class="tt-cat-chips" role="group" aria-label="时间分类">
              <button
                v-for="category in allCategories"
                :key="category.key"
                type="button"
                class="tt-cat-chip"
                :class="{ active: composerCategory === category.key }"
                :style="{ '--cat-color': category.color }"
                @click="composerCategory = category.key"
              >
                <i></i>{{ category.label }}
              </button>
              <button type="button" class="tt-cat-chip tt-cat-add" @click="openCustomCategory('composer')">
                <Plus :size="13" />自定义
              </button>
            </div>
            <div v-if="customTarget === 'composer'" class="tt-custom-cat">
              <input
                v-model="customCategoryLabel"
                type="text"
                maxlength="16"
                placeholder="分类名称，例如：剪辑"
                aria-label="自定义时间分类名称"
                @keydown.enter.prevent="saveCustomCategory('composer')"
                @keydown.esc.stop="closeCustomCategory"
              />
              <div class="tt-swatches" aria-label="分类颜色">
                <button
                  v-for="color in CUSTOM_CATEGORY_COLORS"
                  :key="color"
                  type="button"
                  :class="{ active: customCategoryColor === color }"
                  :style="{ '--swatch': color }"
                  :aria-label="`选择颜色 ${color}`"
                  @click="customCategoryColor = color"
                ></button>
              </div>
              <button type="button" class="tt-custom-save" @click="saveCustomCategory('composer')">添加</button>
              <button type="button" class="tt-custom-cancel" @click="closeCustomCategory">取消</button>
            </div>
          </form>
        </section>

        <section class="tt-day-card">
          <header class="tt-section-head">
            <div>
              <h2>当天记录</h2>
              <span>{{ formatDuration(liveDayMs) }}</span>
            </div>
            <span v-if="completedEntries.length">{{ completedEntries.length }} 段</span>
          </header>

          <div v-if="loading && !overview" class="tt-skeleton" aria-busy="true">
            <i></i><i></i><i></i>
          </div>
          <div v-else-if="completedEntries.length" class="tt-timeline">
            <article v-for="entry in completedEntries" :key="entry.id" class="tt-entry">
              <div class="tt-entry-axis">
                <i :style="{ background: categoryColor(entry.category) }"></i>
              </div>
              <button type="button" class="tt-entry-main" @click="openEdit(entry)">
                <div class="tt-entry-top">
                  <strong>{{ entry.activity }}</strong>
                  <span>{{ formatEntryDuration(entry) }}</span>
                </div>
                <div class="tt-entry-meta">
                  <span>{{ formatTime(entry.startedAt) }}–{{ formatTime(entry.endedAt || now) }}</span>
                  <em :style="{ '--cat-color': categoryColor(entry.category) }">{{ categoryLabel(entry.category) }}</em>
                </div>
                <p v-if="entry.note">{{ entry.note }}</p>
              </button>
              <div class="tt-entry-actions">
                <button type="button" title="编辑" aria-label="编辑" @click="openEdit(entry)">
                  <Pencil :size="15" />
                </button>
                <button type="button" class="danger" title="删除" aria-label="删除" @click="removeEntry(entry)">
                  <Trash2 :size="15" />
                </button>
              </div>
            </article>
          </div>
          <div v-else class="tt-empty">
            <Clock3 :size="22" />
            <span>还没有记录。开始计时，或补记一段。</span>
          </div>
        </section>
      </div>

      <aside class="tt-aside">
        <section class="tt-summary-card">
          <header class="tt-section-head">
            <div>
              <h2>当天汇总</h2>
              <span>{{ selectedDateTitle }}</span>
            </div>
            <strong>{{ formatHours(liveDayMs) }}</strong>
          </header>
          <div v-if="dayTotalMs > 0" class="tt-stack-bar" aria-hidden="true">
            <i
              v-for="item in dayBreakdown"
              :key="item.category"
              :style="{ width: `${item.percent}%`, background: categoryColor(item.category) }"
            ></i>
          </div>
          <div v-if="dayBreakdown.length" class="tt-breakdown">
            <div v-for="item in dayBreakdown" :key="item.category">
              <span><i :style="{ background: categoryColor(item.category) }"></i>{{ categoryLabel(item.category) }}</span>
              <b>{{ formatDuration(item.ms) }}</b>
              <em>{{ item.percent }}%</em>
            </div>
          </div>
          <div v-else class="tt-summary-empty">今天还没有时间记录</div>
        </section>

        <section class="tt-week-card">
          <header class="tt-section-head">
            <div>
              <h2>近 7 天</h2>
              <span>合计 {{ formatDuration(weekTotalMs) }}</span>
            </div>
          </header>
          <div class="tt-week-chart">
            <button
              v-for="day in weekDays"
              :key="day.key"
              type="button"
              class="tt-week-col"
              :class="{ active: day.key === selectedDay }"
              :title="`${day.dateLabel} ${formatDuration(day.ms)}`"
              @click="setDay(day.key)"
            >
              <span>{{ formatCompactDuration(day.ms) }}</span>
              <div class="tt-week-bar-wrap">
                <div
                  v-if="day.ms > 0"
                  class="tt-week-bar"
                  :style="{ height: `${Math.max(7, day.ms / maxWeekMs * 100)}%` }"
                >
                  <i
                    v-for="segment in day.segments"
                    :key="segment.category"
                    :style="{
                      height: `${segment.ms / day.ms * 100}%`,
                      background: categoryColor(segment.category),
                    }"
                  ></i>
                </div>
              </div>
              <em>{{ day.weekday }}</em>
              <small>{{ day.dayNumber }}</small>
            </button>
          </div>
        </section>

        <section class="tt-settings-card">
          <header class="tt-settings-head">
            <div>
              <Coffee :size="17" />
              <h2>休息提醒</h2>
            </div>
            <button
              type="button"
              class="tt-switch"
              role="switch"
              :aria-checked="store.preferences.enabled"
              :class="{ on: store.preferences.enabled }"
              @click="toggleReminder"
            >
              <span></span>
            </button>
          </header>
        </section>
      </aside>
    </div>

    <Teleport to="body">
      <div v-if="sheetOpen" class="tt-sheet-mask" @click.self="closeSheet">
        <section class="tt-sheet" role="dialog" aria-modal="true" aria-labelledby="tt-sheet-title">
          <header class="tt-sheet-head">
            <div>
              <small>{{ editingId ? '编辑记录' : '补记' }}</small>
              <h2 id="tt-sheet-title">{{ editingId ? '修改这段时间' : '记录一段时间' }}</h2>
            </div>
            <button type="button" aria-label="关闭" @click="closeSheet"><X :size="19" /></button>
          </header>

          <form class="tt-sheet-form" @submit.prevent="saveSheet">
            <label class="tt-field">
              <span>做了什么</span>
              <input v-model="form.activity" type="text" maxlength="80" placeholder="例如：整理需求文档" required />
            </label>

            <div class="tt-field">
              <span>分类</span>
              <div class="tt-cat-grid">
                <button
                  v-for="category in allCategories"
                  :key="category.key"
                  type="button"
                  :class="{ active: form.category === category.key }"
                  :style="{ '--cat-color': category.color }"
                  @click="form.category = category.key"
                >
                  <i></i>{{ category.label }}
                </button>
                <button type="button" class="tt-cat-grid-add" @click="openCustomCategory('sheet')">
                  <Plus :size="14" />自定义
                </button>
              </div>
              <div v-if="customTarget === 'sheet'" class="tt-custom-cat">
                <input
                  v-model="customCategoryLabel"
                  type="text"
                  maxlength="16"
                  placeholder="分类名称，例如：剪辑"
                  aria-label="自定义时间分类名称"
                  @keydown.enter.prevent="saveCustomCategory('sheet')"
                  @keydown.esc.stop="closeCustomCategory"
                />
                <div class="tt-swatches" aria-label="分类颜色">
                  <button
                    v-for="color in CUSTOM_CATEGORY_COLORS"
                    :key="color"
                    type="button"
                    :class="{ active: customCategoryColor === color }"
                    :style="{ '--swatch': color }"
                    :aria-label="`选择颜色 ${color}`"
                    @click="customCategoryColor = color"
                  ></button>
                </div>
                <button type="button" class="tt-custom-save" @click="saveCustomCategory('sheet')">添加</button>
                <button type="button" class="tt-custom-cancel" @click="closeCustomCategory">取消</button>
              </div>
            </div>

            <div class="tt-field-grid">
              <label class="tt-field">
                <span>日期</span>
                <input v-model="form.day" type="date" required />
              </label>
              <label class="tt-field">
                <span>开始</span>
                <input v-model="form.time" type="time" required />
              </label>
              <label class="tt-field">
                <span>时长（分钟）</span>
                <input v-model.number="form.durationMinutes" type="number" min="1" max="1440" inputmode="numeric" required />
              </label>
            </div>

            <div class="tt-duration-quick">
              <button v-for="minutes in [15, 30, 45, 60, 90]" :key="minutes" type="button" @click="form.durationMinutes = minutes">
                {{ minutes }} 分
              </button>
            </div>

            <label class="tt-field">
              <span>备注</span>
              <textarea v-model="form.note" rows="2" maxlength="240" placeholder="可选"></textarea>
            </label>

            <p v-if="formError" class="tt-form-error" role="alert">{{ formError }}</p>

            <footer class="tt-sheet-footer">
              <button type="button" class="ghost" @click="closeSheet">取消</button>
              <button type="submit" class="solid" :disabled="saving">{{ saving ? '保存中…' : '保存' }}</button>
            </footer>
          </form>
        </section>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Coffee,
  Pencil,
  Play,
  Plus,
  Square,
  Trash2,
  X,
} from 'lucide-vue-next';
import { api } from '../../api/client';
import { useWellbeingStore } from '../../stores/wellbeing';

type TimeCategory = string;

interface TimeCategoryOption {
  key: string;
  label: string;
  color: string;
}

interface TimeEntry {
  id: string;
  activity: string;
  category: TimeCategory;
  note: string;
  startedAt: number;
  endedAt: number | null;
  source: 'timer' | 'manual';
  durationMs: number;
  overlapMs: number;
  createdAt: number;
  updatedAt: number;
}

interface TimeOverview {
  from: number;
  to: number;
  weekFrom: number;
  weekTo: number;
  now: number;
  active: TimeEntry | null;
  entries: TimeEntry[];
  weekEntries: TimeEntry[];
  totals: {
    dayMs: number;
    byCategory: Array<{ category: TimeCategory; ms: number }>;
  };
}

const BUILTIN_CATEGORIES: TimeCategoryOption[] = [
  { key: 'focus-work', label: '工作', color: '#5b6bdb' },
  { key: 'business', label: '经营', color: '#c98535' },
  { key: 'study', label: '学习', color: '#3e8b6b' },
  { key: 'chores', label: '家务', color: '#718096' },
  { key: 'commute', label: '通勤', color: '#328ea8' },
  { key: 'rest', label: '休息', color: '#c45c7a' },
];
const CUSTOM_CATEGORY_COLORS = [
  '#5b6bdb', '#c98535', '#3e8b6b', '#328ea8',
  '#c45c7a', '#8b5cf6', '#d05e5e', '#6b7280',
];

const store = useWellbeingStore();
const now = ref(Date.now());
const selectedDay = ref(dayKey(new Date()));
const todayKey = dayKey(new Date());
const overview = ref<TimeOverview | null>(null);
const loading = ref(false);
const starting = ref(false);
const composerActivity = ref('');
const composerCategory = ref<TimeCategory>('focus-work');
const sheetOpen = ref(false);
const editingId = ref('');
const saving = ref(false);
const formError = ref('');
const customTarget = ref<'' | 'composer' | 'sheet'>('');
const customCategoryLabel = ref('');
const customCategoryColor = ref(CUSTOM_CATEGORY_COLORS[0]);
const form = reactive({
  activity: '',
  category: 'focus-work',
  day: selectedDay.value,
  time: '09:00',
  durationMinutes: 30,
  note: '',
});
let clockTimer: ReturnType<typeof setInterval> | null = null;

const selectedDate = computed(() => parseDayKey(selectedDay.value));
const selectedDateTitle = computed(() => {
  const date = selectedDate.value;
  const weekday = `周${'日一二三四五六'[date.getDay()]}`;
  const prefix = selectedDay.value === todayKey ? '今天 · ' : '';
  return `${prefix}${date.getMonth() + 1}月${date.getDate()}日 ${weekday}`;
});
const active = computed(() => overview.value?.active || null);
const activeElapsedMs = computed(() => (
  active.value ? Math.max(0, now.value - active.value.startedAt) : 0
));
const completedEntries = computed(() => (
  (overview.value?.entries || [])
    .filter((entry) => entry.endedAt != null)
    .slice()
    .sort((a, b) => a.startedAt - b.startedAt)
));

function dayKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parseDayKey(key: string): Date {
  const [year, month, day] = key.split('-').map(Number);
  const value = new Date(year, (month || 1) - 1, day || 1);
  return Number.isFinite(value.getTime()) ? value : new Date();
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function addDays(date: Date, delta: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + delta);
}

const customCategories = computed<TimeCategoryOption[]>(() => (
  (store.preferences.timeCategories || []).filter((item) => item && item.key && item.label)
));

const allCategories = computed<TimeCategoryOption[]>(() => {
  const seen = new Set(BUILTIN_CATEGORIES.map((item) => item.key));
  const out = [...BUILTIN_CATEGORIES];
  for (const item of customCategories.value) {
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    out.push({ key: item.key, label: item.label, color: item.color || CUSTOM_CATEGORY_COLORS[0] });
  }
  return out;
});

function fallbackCategoryColor(key: string): string {
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = ((hash << 5) - hash + key.charCodeAt(index)) | 0;
  }
  return CUSTOM_CATEGORY_COLORS[Math.abs(hash) % CUSTOM_CATEGORY_COLORS.length];
}

function categoryOf(key: TimeCategory) {
  return allCategories.value.find((item) => item.key === key)
    || { key, label: key || '未分类', color: fallbackCategoryColor(key || 'unknown') };
}

function categoryColor(key: TimeCategory): string {
  return categoryOf(key).color;
}

function categoryLabel(key: TimeCategory): string {
  return categoryOf(key).label;
}

function openCustomCategory(target: 'composer' | 'sheet'): void {
  customTarget.value = target;
  customCategoryLabel.value = '';
  customCategoryColor.value = CUSTOM_CATEGORY_COLORS[allCategories.value.length % CUSTOM_CATEGORY_COLORS.length];
}

function closeCustomCategory(): void {
  customTarget.value = '';
  customCategoryLabel.value = '';
}

async function saveCustomCategory(target: 'composer' | 'sheet'): Promise<void> {
  const label = customCategoryLabel.value.replace(/\s+/g, ' ').trim().slice(0, 16);
  if (!label) {
    ElMessage.warning('请输入分类名称');
    return;
  }
  const existing = allCategories.value.find((item) => item.label === label || item.key === label);
  if (existing) {
    if (target === 'composer') composerCategory.value = existing.key;
    else form.category = existing.key;
    closeCustomCategory();
    return;
  }
  const item: TimeCategoryOption = {
    key: label,
    label,
    color: customCategoryColor.value,
  };
  await store.savePreferences({
    timeCategories: [...(store.preferences.timeCategories || []), item],
  });
  if (target === 'composer') composerCategory.value = item.key;
  else form.category = item.key;
  closeCustomCategory();
  ElMessage.success(`已添加分类「${label}」`);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatTime(ts: number): string {
  const date = new Date(ts);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
}

function formatDuration(ms: number): string {
  if (ms <= 0) return '0 分钟';
  if (ms < 60_000) return '<1 分钟';
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} 分钟`;
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
}

function formatHours(ms: number): string {
  if (ms <= 0) return '0 分钟';
  if (ms < 60_000) return '<1 分钟';
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = minutes / 60;
  return `${hours.toFixed(hours >= 10 ? 1 : 2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')} 小时`;
}

function formatCompactDuration(ms: number): string {
  if (ms <= 0) return '0';
  if (ms < 60_000) return '<1m';
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  return `${(minutes / 60).toFixed(1).replace(/\.0$/, '')}h`;
}

function formatEntryDuration(entry: TimeEntry): string {
  const ms = entry.endedAt != null ? entry.durationMs : Math.max(0, now.value - entry.startedAt);
  if (ms < 60_000) return '<1 分钟';
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} 分钟`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function unwrap<T>(response: unknown): T | null {
  if (!response || typeof response !== 'object' || !('data' in response)) return null;
  return ((response as { data?: T }).data ?? null);
}

function errorText(response: unknown, fallback: string): string {
  if (response && typeof response === 'object' && 'error' in response) {
    return String((response as { error?: unknown }).error || fallback);
  }
  return fallback;
}

const dayBounds = computed(() => {
  const date = parseDayKey(selectedDay.value);
  const from = startOfDay(date);
  const to = startOfDay(addDays(date, 1));
  const weekFrom = startOfDay(addDays(date, -6));
  return { from, to, weekFrom, weekTo: to };
});

async function loadOverview(): Promise<void> {
  loading.value = true;
  try {
    const b = dayBounds.value;
    const params = new URLSearchParams({
      from: String(b.from),
      to: String(b.to),
      weekFrom: String(b.weekFrom),
      weekTo: String(b.weekTo),
      now: String(Date.now()),
    });
    const response = await api.get<{ ok: boolean; data: TimeOverview }>(
      `/wellbeing/time/overview?${params.toString()}`,
    );
    const data = unwrap<TimeOverview>(response);
    if (!data) {
      ElMessage.error(errorText(response, '时间记录加载失败'));
      return;
    }
    overview.value = data;
  } finally {
    loading.value = false;
  }
}

function entryDuration(entry: TimeEntry): number {
  return Math.max(0, (entry.endedAt ?? now.value) - entry.startedAt);
}

const liveDayMs = computed(() => {
  const entries = overview.value?.entries || [];
  return entries.reduce((sum, entry) => sum + entryDuration(entry), 0);
});

const dayTotalMs = computed(() => liveDayMs.value);

const dayBreakdown = computed(() => {
  const totals = new Map<TimeCategory, number>();
  for (const entry of overview.value?.entries || []) {
    const ms = entryDuration(entry);
    if (ms > 0) totals.set(entry.category, (totals.get(entry.category) || 0) + ms);
  }
  const total = [...totals.values()].reduce((sum, value) => sum + value, 0);
  return [...totals.entries()]
    .map(([category, ms]) => ({
      category,
      ms,
      percent: total > 0 ? Math.max(1, Math.round(ms / total * 100)) : 0,
    }))
    .sort((a, b) => b.ms - a.ms);
});

interface WeekDaySummary {
  key: string;
  dateLabel: string;
  weekday: string;
  dayNumber: string;
  ms: number;
  segments: Array<{ category: TimeCategory; ms: number }>;
}

const weekDays = computed<WeekDaySummary[]>(() => {
  const endDate = parseDayKey(selectedDay.value);
  const days: WeekDaySummary[] = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    const date = addDays(endDate, offset);
    const from = startOfDay(date);
    const to = startOfDay(addDays(date, 1));
    const segmentMap = new Map<TimeCategory, number>();
    let ms = 0;
    for (const entry of overview.value?.weekEntries || []) {
      if (entry.startedAt < from || entry.startedAt >= to) continue;
      const duration = entryDuration(entry);
      if (!duration) continue;
      ms += duration;
      segmentMap.set(entry.category, (segmentMap.get(entry.category) || 0) + duration);
    }
    days.push({
      key: dayKey(date),
      dateLabel: `${date.getMonth() + 1}月${date.getDate()}日`,
      weekday: `周${'日一二三四五六'[date.getDay()]}`,
      dayNumber: String(date.getDate()),
      ms,
      segments: [...segmentMap.entries()].map(([category, segmentMs]) => ({
        category,
        ms: segmentMs,
      })),
    });
  }
  return days;
});

const maxWeekMs = computed(() => Math.max(1, ...weekDays.value.map((day) => day.ms)));
const weekTotalMs = computed(() => weekDays.value.reduce((sum, day) => sum + day.ms, 0));

function shiftDay(delta: number): void {
  const next = addDays(parseDayKey(selectedDay.value), delta);
  selectedDay.value = dayKey(next);
}

function setDay(key: string): void {
  selectedDay.value = key;
}

function goToday(): void {
  selectedDay.value = dayKey(new Date());
}

function onDateInput(event: Event): void {
  const value = (event.target as HTMLInputElement).value;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) selectedDay.value = value;
}

async function startTimer(): Promise<void> {
  const activity = composerActivity.value.trim();
  if (!activity || starting.value) return;
  starting.value = true;
  try {
    const response = await api.post<{ ok: boolean; data: { item: TimeEntry } }>('/wellbeing/time/start', {
      activity,
      category: composerCategory.value,
    });
    if (!unwrap(response)) {
      ElMessage.error(errorText(response, '开始计时失败'));
      return;
    }
    composerActivity.value = '';
    if (selectedDay.value !== todayKey) selectedDay.value = todayKey;
    await loadOverview();
  } finally {
    starting.value = false;
  }
}

async function stopTimer(): Promise<void> {
  const response = await api.post('/wellbeing/time/stop', {});
  if (!unwrap(response)) {
    ElMessage.error(errorText(response, '停止计时失败'));
    return;
  }
  await loadOverview();
}

function openManual(): void {
  editingId.value = '';
  formError.value = '';
  closeCustomCategory();
  const date = new Date();
  const minutes = Math.floor(date.getMinutes() / 5) * 5;
  form.activity = '';
  form.category = composerCategory.value;
  form.day = selectedDay.value;
  form.time = selectedDay.value === todayKey
    ? `${pad2(date.getHours())}:${pad2(minutes)}`
    : '09:00';
  form.durationMinutes = 30;
  form.note = '';
  sheetOpen.value = true;
}

function openEdit(entry: TimeEntry): void {
  editingId.value = entry.id;
  formError.value = '';
  closeCustomCategory();
  const started = new Date(entry.startedAt);
  form.activity = entry.activity;
  form.category = entry.category;
  form.day = dayKey(started);
  form.time = `${pad2(started.getHours())}:${pad2(started.getMinutes())}`;
  const elapsed = (entry.endedAt ?? Date.now()) - entry.startedAt;
  form.durationMinutes = Math.max(1, Math.round(elapsed / 60_000));
  form.note = entry.note;
  sheetOpen.value = true;
}

function closeSheet(): void {
  if (saving.value) return;
  closeCustomCategory();
  sheetOpen.value = false;
}

function formStartedAt(): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.day) || !/^\d{2}:\d{2}$/.test(form.time)) return null;
  const [year, month, day] = form.day.split('-').map(Number);
  const [hour, minute] = form.time.split(':').map(Number);
  const value = new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
  return Number.isFinite(value) ? value : null;
}

async function saveSheet(): Promise<void> {
  formError.value = '';
  const activity = form.activity.trim();
  if (!activity) {
    formError.value = '请填写做了什么';
    return;
  }
  const minutes = Number(form.durationMinutes);
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440) {
    formError.value = '时长需在 1 到 1440 分钟之间';
    return;
  }
  const startedAt = formStartedAt();
  if (startedAt == null) {
    formError.value = '日期或开始时间无效';
    return;
  }
  const payload = {
    activity,
    category: form.category,
    note: form.note.trim(),
    startedAt,
    endedAt: startedAt + Math.round(minutes * 60_000),
  };
  saving.value = true;
  try {
    const response = editingId.value
      ? await api.patch<{ ok: boolean; data: { item: TimeEntry } }>(
          `/wellbeing/time/entries/${encodeURIComponent(editingId.value)}`,
          payload,
        )
      : await api.post<{ ok: boolean; data: { item: TimeEntry } }>('/wellbeing/time/entries', payload);
    if (!unwrap(response)) {
      formError.value = errorText(response, '保存失败');
      return;
    }
    sheetOpen.value = false;
    await loadOverview();
  } finally {
    saving.value = false;
  }
}

async function removeEntry(entry: TimeEntry): Promise<void> {
  try {
    await ElMessageBox.confirm(`删除“${entry.activity}”这段记录？`, '删除记录', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      confirmButtonClass: 'yz-confirm-danger',
    });
  } catch {
    return;
  }
  const response = await api.delete(`/wellbeing/time/entries/${encodeURIComponent(entry.id)}`);
  if (errorText(response, '')) {
    ElMessage.error(errorText(response, '删除失败'));
    return;
  }
  await loadOverview();
}

async function toggleReminder(): Promise<void> {
  await store.savePreferences({ enabled: !store.preferences.enabled });
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !sheetOpen.value) return;
  event.preventDefault();
  closeSheet();
}

onMounted(async () => {
  window.addEventListener('keydown', onWindowKeydown);
  await store.ensureLoaded();
  await loadOverview();
  clockTimer = setInterval(() => { now.value = Date.now(); }, 1000);
});

onBeforeUnmount(() => {
  if (clockTimer) clearInterval(clockTimer);
  window.removeEventListener('keydown', onWindowKeydown);
});

watch(selectedDay, () => { void loadOverview(); });
</script>

<style scoped>
.tt-page {
  height: 100%;
  box-sizing: border-box;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  padding: 14px;
  color: var(--color-text);
}

.tt-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(340px, 0.85fr);
  grid-template-rows: auto minmax(0, 1fr);
  gap: 14px;
  align-items: stretch;
  max-width: 1440px;
  min-height: 100%;
  margin: 0 auto;
}

.tt-primary {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
  gap: 12px;
}

.tt-aside {
  display: grid;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  grid-template-areas:
    "summary settings"
    "week week";
  grid-template-rows: auto minmax(0, 1fr);
  align-content: stretch;
  align-items: stretch;
  gap: 12px;
}

.tt-datebar,
.tt-running,
.tt-composer,
.tt-day-card,
.tt-summary-card,
.tt-week-card,
.tt-settings-card {
  min-width: 0;
  box-sizing: border-box;
  border: 1px solid var(--glass-border, var(--color-border));
  border-radius: var(--radius-card);
  background: var(--color-surface);
  box-shadow: var(--shadow-sm);
  backdrop-filter: var(--glass-filter);
  -webkit-backdrop-filter: var(--glass-filter);
}

.tt-datebar {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 10px;
}

.tt-date-nav {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 5px;
}

.tt-date-nav > button:not(.tt-today-btn),
.tt-backfill-btn {
  display: inline-flex;
  min-height: 36px;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 0 9px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
}

.tt-date-nav > button:not(.tt-today-btn):hover {
  background: var(--color-surface-hover);
  color: var(--color-text);
}

.tt-date-label {
  position: relative;
  display: inline-flex;
  min-width: 0;
  min-height: 36px;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  color: var(--color-text);
  font-size: 13px;
  font-weight: 650;
  white-space: nowrap;
}

.tt-date-label input {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
}

.tt-today-btn {
  min-height: 34px;
  padding: 0 10px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.tt-today-btn.active {
  border-color: color-mix(in srgb, var(--color-primary) 42%, var(--color-border));
  background: color-mix(in srgb, var(--color-primary) 10%, transparent);
  color: var(--color-primary);
}

.tt-backfill-btn {
  flex: none;
  border-color: color-mix(in srgb, var(--color-primary) 35%, var(--glass-border, var(--color-border)));
  background: color-mix(in srgb, var(--color-primary) 9%, var(--color-surface));
  color: var(--color-primary);
  font-weight: 600;
}

.tt-running,
.tt-composer {
  padding: 14px;
}

.tt-running {
  border-color: color-mix(in srgb, var(--color-primary) 44%, var(--glass-border, var(--color-border)));
  background: color-mix(in srgb, var(--color-primary) 6%, var(--color-surface));
}

.tt-running-head {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-bottom: 12px;
  color: var(--color-text-secondary);
  font-size: 11.5px;
}

.tt-live-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--color-success);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--color-success) 16%, transparent);
}

.tt-running-head em,
.tt-entry-meta em {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--cat-color) 12%, transparent);
  color: var(--cat-color);
  font-size: 10.5px;
  font-style: normal;
  font-weight: 600;
}

.tt-running-head em {
  margin-left: auto;
}

.tt-running-head em::before,
.tt-entry-meta em::before {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
  content: '';
}

.tt-running-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 14px;
}

.tt-running-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 3px;
}

.tt-running-copy strong {
  overflow: hidden;
  font-size: 16px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tt-running-copy span {
  color: var(--color-text-tertiary);
  font-size: 11.5px;
}

.tt-running-clock {
  color: var(--color-text);
  font-size: clamp(25px, 3vw, 36px);
  font-weight: 720;
  letter-spacing: 0;
  font-variant-numeric: tabular-nums;
}

.tt-stop-btn {
  display: inline-flex;
  min-height: 42px;
  align-items: center;
  gap: 6px;
  padding: 0 15px;
  border: 0;
  border-radius: 9px;
  background: var(--color-danger);
  color: var(--skin-on-primary, #fff);
  font: inherit;
  font-size: 13px;
  font-weight: 650;
  cursor: pointer;
}

.tt-start-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.tt-start-input {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 3px 4px 3px 11px;
  border: 1px solid var(--glass-border-strong, var(--color-border-strong));
  border-radius: 10px;
  background: var(--el-fill-color-blank, var(--color-bg));
  color: var(--color-text-tertiary);
}

.tt-start-input:focus-within {
  border-color: color-mix(in srgb, var(--color-primary) 55%, var(--glass-border, var(--color-border)));
  box-shadow: 0 0 0 2px var(--color-primary-ring);
}

.tt-start-input input {
  flex: 1;
  min-width: 0;
  height: 36px;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: 13.5px;
}

.tt-start-input button {
  align-self: stretch;
  min-width: 74px;
  padding: 0 14px;
  border: 0;
  border-radius: 8px;
  background: var(--color-primary);
  color: var(--skin-on-primary, #fff);
  font: inherit;
  font-size: 12.5px;
  font-weight: 650;
  cursor: pointer;
}

.tt-start-input button:disabled {
  cursor: default;
  opacity: 0.45;
}

.tt-cat-chips {
  display: flex;
  min-width: 0;
  max-width: 100%;
  gap: 6px;
  overflow-x: auto;
  padding: 1px;
  scrollbar-width: none;
}

.tt-cat-chips::-webkit-scrollbar {
  display: none;
}

.tt-cat-chip {
  display: inline-flex;
  flex: none;
  min-height: 32px;
  align-items: center;
  gap: 5px;
  padding: 0 10px;
  border: 1px solid var(--glass-border, var(--color-border));
  border-radius: 999px;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
}

.tt-cat-chip i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--cat-color);
}

.tt-cat-chip.active {
  border-color: color-mix(in srgb, var(--cat-color) 50%, var(--glass-border, var(--color-border)));
  background: color-mix(in srgb, var(--cat-color) 11%, transparent);
  color: var(--color-text);
  font-weight: 620;
}

.tt-cat-add {
  border-style: dashed;
  color: var(--color-primary);
}

.tt-cat-add:hover {
  background: var(--color-primary-soft);
  border-color: color-mix(in srgb, var(--color-primary) 46%, var(--glass-border, var(--color-border)));
}

.tt-custom-cat {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 9px;
  border: 1px solid var(--glass-border, var(--color-border));
  border-radius: var(--radius-sm);
  background: var(--color-surface);
}

.tt-custom-cat input {
  flex: 1 1 180px;
  min-width: 0;
  min-height: 36px;
  padding: 0 10px;
  border: 1px solid var(--glass-border-strong, var(--color-border-strong));
  border-radius: var(--radius-sm);
  outline: 0;
  background: var(--el-fill-color-blank, var(--color-bg));
  color: var(--color-text);
  font: inherit;
  font-size: 13px;
}

.tt-custom-cat input:focus {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 2px var(--color-primary-ring);
}

.tt-swatches {
  display: flex;
  align-items: center;
  gap: 5px;
}

.tt-swatches button {
  width: 24px;
  height: 24px;
  padding: 0;
  border: 2px solid var(--color-surface);
  border-radius: 50%;
  background: var(--swatch);
  box-shadow: 0 0 0 1px var(--glass-border-strong, var(--color-border-strong));
  cursor: pointer;
}

.tt-swatches button.active {
  box-shadow: 0 0 0 2px var(--color-primary);
}

.tt-custom-save,
.tt-custom-cancel {
  min-height: 34px;
  padding: 0 11px;
  border: 1px solid var(--glass-border, var(--color-border));
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.tt-custom-save {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--skin-on-primary, #fff);
}

.tt-day-card,
.tt-summary-card,
.tt-week-card,
.tt-settings-card {
  padding: 13px;
}

.tt-day-card {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
}

.tt-summary-card { grid-area: summary; }
.tt-week-card { grid-area: week; }
.tt-settings-card { grid-area: settings; }

.tt-section-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.tt-section-head > div {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.tt-section-head h2,
.tt-settings-head h2 {
  margin: 0;
  font-size: 13.5px;
  font-weight: 680;
}

.tt-section-head span,
.tt-section-head > div > span {
  color: var(--color-text-tertiary);
  font-size: 11px;
}

.tt-section-head > strong {
  font-size: 16px;
  font-variant-numeric: tabular-nums;
}

.tt-timeline {
  display: flex;
  flex: 1;
  flex-direction: column;
}

.tt-entry {
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr) auto;
  gap: 8px;
  padding: 10px 4px;
  border-top: 1px solid var(--color-border);
}

.tt-entry:first-child {
  border-top: 0;
}

.tt-entry-axis {
  position: relative;
  display: flex;
  justify-content: center;
}

.tt-entry-axis::after {
  position: absolute;
  top: 15px;
  bottom: -18px;
  width: 1px;
  background: var(--color-border);
  content: '';
}

.tt-entry:last-child .tt-entry-axis::after {
  display: none;
}

.tt-entry-axis i {
  position: relative;
  z-index: 1;
  width: 8px;
  height: 8px;
  margin-top: 5px;
  border-radius: 50%;
  box-shadow: 0 0 0 3px var(--color-surface);
}

.tt-entry-main {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 5px;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.tt-entry-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
}

.tt-entry-top strong {
  overflow: hidden;
  font-size: 13.5px;
  font-weight: 620;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tt-entry-top span {
  flex: none;
  color: var(--color-text-secondary);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}

.tt-entry-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--color-text-tertiary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.tt-entry-main p {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: 11.5px;
  line-height: 1.5;
}

.tt-entry-actions {
  display: flex;
  align-items: flex-start;
  gap: 2px;
  opacity: 0;
  transition: opacity 0.15s ease;
}

.tt-entry:hover .tt-entry-actions,
.tt-entry:focus-within .tt-entry-actions {
  opacity: 1;
}

.tt-entry-actions button {
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--color-text-tertiary);
  cursor: pointer;
}

.tt-entry-actions button:hover {
  background: var(--color-surface-hover);
  color: var(--color-primary);
}

.tt-entry-actions button.danger:hover {
  color: var(--color-danger);
}

.tt-empty,
.tt-summary-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 96px;
  color: var(--color-text-tertiary);
  font-size: 12px;
  text-align: center;
}

.tt-empty { flex: 1; }
.tt-summary-empty { min-height: 48px; }

.tt-skeleton {
  display: grid;
  flex: 1;
  align-content: start;
  gap: 8px;
}

.tt-skeleton i {
  height: 52px;
  border-radius: 9px;
  background: linear-gradient(90deg, var(--color-surface-hover), var(--color-bg), var(--color-surface-hover));
  background-size: 220% 100%;
  animation: tt-shimmer 1.2s linear infinite;
}

.tt-stack-bar {
  display: flex;
  height: 9px;
  gap: 2px;
  overflow: hidden;
  margin: 4px 0 13px;
  border-radius: 999px;
  background: var(--color-surface-hover);
}

.tt-stack-bar i {
  display: block;
  height: 100%;
}

.tt-breakdown {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tt-breakdown > div {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 38px;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
}

.tt-breakdown span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--color-text-secondary);
}

.tt-breakdown span i {
  width: 7px;
  height: 7px;
  border-radius: 2px;
}

.tt-breakdown b {
  color: var(--color-text);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.tt-breakdown em {
  color: var(--color-text-tertiary);
  font-style: normal;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.tt-week-chart {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 4px;
  align-items: end;
}

.tt-week-col {
  display: grid;
  min-width: 0;
  place-items: center;
  gap: 4px;
  padding: 5px 2px 4px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--color-text-tertiary);
  font: inherit;
  cursor: pointer;
}

.tt-week-col:hover {
  background: var(--color-surface-hover);
}

.tt-week-col.active {
  border-color: color-mix(in srgb, var(--color-primary) 38%, var(--color-border));
  background: color-mix(in srgb, var(--color-primary) 8%, transparent);
}

.tt-week-col > span {
  min-height: 14px;
  color: var(--color-text-secondary);
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
}

.tt-week-bar-wrap {
  display: flex;
  width: 100%;
  height: 96px;
  align-items: flex-end;
  justify-content: center;
}

.tt-week-bar {
  display: flex;
  width: min(24px, 72%);
  min-height: 4px;
  flex-direction: column-reverse;
  overflow: hidden;
  border-radius: 5px 5px 2px 2px;
}

.tt-week-bar i {
  display: block;
  width: 100%;
}

.tt-week-col em {
  font-size: 10.5px;
  font-style: normal;
}

.tt-week-col small {
  font-size: 9.5px;
}

.tt-settings-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.tt-settings-head > div {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--color-text-secondary);
}

.tt-settings-head h2 {
  color: var(--color-text);
}

.tt-settings-body {
  display: flex;
  flex-direction: column;
  gap: 11px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--color-border);
}

.tt-setting-row {
  display: flex;
  min-height: 34px;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  color: var(--color-text-secondary);
  font-size: 12px;
}

.tt-segmented {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border-radius: 8px;
  background: var(--color-surface-hover);
}

.tt-segmented button {
  min-height: 30px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 10.5px;
  cursor: pointer;
}

.tt-segmented button.active {
  background: var(--color-surface);
  color: var(--color-primary);
  font-weight: 650;
  box-shadow: var(--shadow-sm);
}

.tt-switch {
  position: relative;
  width: 42px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: var(--color-border-strong);
  cursor: pointer;
  transition: background 0.16s ease;
}

.tt-switch span {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
  transition: transform 0.16s ease;
}

.tt-switch.on {
  background: var(--color-primary);
}

.tt-switch.on span {
  transform: translateX(18px);
}

.tt-switch.small {
  width: 38px;
  height: 22px;
}

.tt-switch.small span {
  width: 16px;
  height: 16px;
}

.tt-switch.small.on span {
  transform: translateX(16px);
}

.tt-sheet-mask {
  position: fixed;
  inset: 0;
  z-index: 6400;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.44);
}
:global(html[data-skin="on"] .tt-sheet-mask) {
  --color-bg: color-mix(in srgb, var(--skin-surface-sunken) 78%, transparent);
  --color-surface: color-mix(in srgb, var(--skin-surface-raised) 88%, transparent);
  --color-surface-hover: color-mix(in srgb, var(--skin-surface-raised) 96%, transparent);
  --color-border: var(--glass-border);
  --color-border-strong: var(--glass-border-strong);
  --color-bg-elevated: color-mix(in srgb, var(--skin-surface-raised) 96%, transparent);
}

.tt-sheet {
  display: flex;
  width: min(580px, 100%);
  max-height: min(88dvh, 760px);
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--glass-border, var(--color-border));
  border-radius: var(--radius-lg);
  background: var(--skin-popover-veil, var(--color-bg-elevated));
  color: var(--color-text);
  box-shadow: var(--shadow-lg);
}

.tt-sheet-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 16px 12px;
  border-bottom: 1px solid var(--color-border);
}

.tt-sheet-head small {
  color: var(--color-text-tertiary);
  font-size: 10.5px;
}

.tt-sheet-head h2 {
  margin: 2px 0 0;
  font-size: 18px;
}

.tt-sheet-head button {
  display: grid;
  width: 40px;
  height: 40px;
  place-items: center;
  border: 0;
  border-radius: 9px;
  background: var(--color-surface-hover);
  color: var(--color-text-secondary);
  cursor: pointer;
}

.tt-sheet-form {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  gap: 13px;
  overflow-y: auto;
  padding: 14px 16px calc(14px + env(safe-area-inset-bottom, 0px));
}

.tt-field {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 5px;
  color: var(--color-text-secondary);
  font-size: 11.5px;
}

.tt-field input,
.tt-field textarea {
  width: 100%;
  border: 1px solid var(--color-border-strong);
  border-radius: 9px;
  outline: 0;
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: 13px;
}

.tt-field input {
  min-height: 42px;
  padding: 0 10px;
}

.tt-field textarea {
  resize: vertical;
  padding: 9px 10px;
  line-height: 1.5;
}

.tt-field input:focus,
.tt-field textarea:focus {
  border-color: color-mix(in srgb, var(--color-primary) 55%, var(--color-border));
}

.tt-cat-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.tt-cat-grid button {
  display: inline-flex;
  min-height: 40px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px solid var(--color-border);
  border-radius: 9px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.tt-cat-grid button i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--cat-color);
}

.tt-cat-grid button.active {
  border-color: color-mix(in srgb, var(--cat-color) 52%, var(--color-border));
  background: color-mix(in srgb, var(--cat-color) 10%, var(--color-surface));
  color: var(--color-text);
}

.tt-field-grid {
  display: grid;
  grid-template-columns: 1.15fr 0.85fr 1fr;
  gap: 9px;
}

.tt-duration-quick {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: -6px;
}

.tt-duration-quick button {
  min-height: 30px;
  padding: 0 10px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.tt-duration-quick button:hover {
  border-color: color-mix(in srgb, var(--color-primary) 40%, var(--color-border));
  color: var(--color-primary);
}

.tt-form-error {
  margin: 0;
  color: var(--color-danger);
  font-size: 12px;
}

.tt-sheet-footer {
  position: sticky;
  bottom: calc(-14px - env(safe-area-inset-bottom, 0px));
  display: grid;
  grid-template-columns: 0.8fr 1.2fr;
  gap: 8px;
  margin: 2px -16px calc(-14px - env(safe-area-inset-bottom, 0px));
  padding: 10px 16px calc(12px + env(safe-area-inset-bottom, 0px));
  border-top: 1px solid var(--color-border);
  background: var(--color-bg-elevated);
}

.tt-sheet-footer button {
  min-height: 44px;
  border: 1px solid var(--color-border);
  border-radius: 9px;
  font: inherit;
  font-size: 13px;
  font-weight: 650;
  cursor: pointer;
}

.tt-sheet-footer button.ghost {
  background: transparent;
  color: var(--color-text-secondary);
}

.tt-sheet-footer button.solid {
  border-color: transparent;
  background: var(--color-primary);
  color: var(--skin-on-primary, #fff);
}

.tt-sheet-footer button:disabled {
  opacity: 0.55;
}

@keyframes tt-shimmer {
  from { background-position: 100% 0; }
  to { background-position: -100% 0; }
}

@media (hover: none) {
  .tt-entry-actions {
    opacity: 1;
  }
}

@media (max-width: 980px) {
  .tt-grid {
    grid-template-columns: 1fr;
    grid-template-rows: none;
    min-height: 0;
  }

  .tt-aside {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-template-areas:
      "summary settings"
      "week week";
    grid-template-rows: auto auto;
  }
}

@media (max-width: 680px) {
  .tt-page {
    padding: 10px 10px calc(14px + env(safe-area-inset-bottom, 0px));
  }

  .tt-grid,
  .tt-primary,
  .tt-aside {
    gap: 9px;
  }

  .tt-aside {
    display: flex;
    flex-direction: column;
  }

  .tt-datebar {
    padding: 7px 8px;
  }

  .tt-date-label {
    padding: 0 4px;
    font-size: 12px;
  }

  .tt-date-label svg {
    display: none;
  }

  .tt-today-btn {
    padding: 0 8px;
  }

  .tt-backfill-btn {
    min-width: 68px;
    padding: 0 9px;
  }

  .tt-running,
  .tt-composer,
  .tt-day-card,
  .tt-summary-card,
  .tt-week-card,
  .tt-settings-card {
    padding: 11px;
    border-radius: 10px;
  }

  .tt-running-body {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 9px;
  }

  .tt-running-clock {
    grid-column: 1 / -1;
    grid-row: 2;
    font-size: 32px;
  }

  .tt-stop-btn {
    grid-column: 2;
    grid-row: 1;
    min-height: 40px;
  }

  .tt-start-input {
    min-height: 46px;
  }

  .tt-start-input input {
    font-size: 16px;
  }

  .tt-cat-chip {
    min-height: 36px;
  }

  .tt-entry {
    grid-template-columns: 14px minmax(0, 1fr) auto;
    gap: 6px;
    padding: 10px 0;
  }

  .tt-entry-actions {
    flex-direction: column;
  }

  .tt-entry-actions button {
    width: 36px;
    height: 36px;
  }

  .tt-week-bar-wrap {
    height: 86px;
  }

  .tt-sheet-mask {
    align-items: flex-end;
    padding: 0;
  }

  .tt-sheet {
    width: 100%;
    max-height: 92dvh;
    border-right: 0;
    border-bottom: 0;
    border-left: 0;
    border-radius: 20px 20px 0 0;
  }

  .tt-sheet-head {
    padding: 14px 14px 11px;
  }

  .tt-sheet-form {
    padding: 12px 14px calc(12px + env(safe-area-inset-bottom, 0px));
  }

  .tt-field-grid {
    grid-template-columns: 1fr 1fr;
  }

  .tt-field-grid .tt-field:last-child {
    grid-column: 1 / -1;
  }

  .tt-field input {
    min-height: 46px;
    font-size: 16px;
  }

  .tt-sheet-footer {
    bottom: calc(-12px - env(safe-area-inset-bottom, 0px));
    margin: 2px -14px calc(-12px - env(safe-area-inset-bottom, 0px));
    padding: 10px 14px calc(12px + env(safe-area-inset-bottom, 0px));
  }
}

@media (max-width: 390px) {
  .tt-date-nav {
    gap: 1px;
  }

  .tt-today-btn {
    display: none;
  }

  .tt-cat-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (prefers-reduced-motion: reduce) {
  .tt-skeleton i {
    animation: none;
  }
}
</style>
