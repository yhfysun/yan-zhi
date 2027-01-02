<script setup lang="ts">
import { computed, type Component } from 'vue';
import {
  BarChart3,
  BookOpenText,
  CheckCircle2,
  FolderTree,
  ListChecks,
  Mic,
  NotebookPen,
  PackageCheck,
  History,
  PackagePlus,
  Pencil,
  Search,
  Settings2,
  SunMedium,
  Timer,
  TrendingUp,
  WalletCards,
} from 'lucide-vue-next';
import type {
  NoteDictionaryDefinition,
  NoteTemplateDefinition,
  NoteTemplateKind,
} from '@yan-zhi/shared';
import {
  dateGroupLabel,
  groupNotesByDay,
  noteBusinessTime,
  noteDisplayTitle,
  noteListChips,
  templateForNote,
  templateKindForNote,
  type NoteViewItem,
} from './notes-view-model';

export type MobileNoteFilter =
  | 'today'
  | 'all'
  | 'journal'
  | 'expense'
  | 'income'
  | 'purchase'
  | 'sale'
  | 'time'
  | 'task'
  | 'starred';

export interface MobileNoteCategory {
  id: string;
  name: string;
  parentId: string | null;
  path: string[];
  depth: number;
  count: number;
}

export interface MobileNoteTotals {
  expense: number;
  income: number;
  purchase: number;
  sale: number;
  minutes: number;
  net?: number;
}

const props = defineProps<{
  notes: readonly NoteViewItem[];
  categories: readonly MobileNoteCategory[];
  templates: readonly NoteTemplateDefinition[];
  dictionaries: readonly NoteDictionaryDefinition[];
  loading: boolean;
  query: string;
  filter: MobileNoteFilter;
  categoryId: string;
  todayTotals?: MobileNoteTotals | null;
}>();

const emit = defineEmits<{
  'update:query': [value: string];
  'update:filter': [value: MobileNoteFilter];
  'update:categoryId': [value: string];
  create: [templateId?: string];
  open: [note: NoteViewItem];
  manage: [];
  'manage-directories': [];
  analytics: [];
  archaeology: [];
  toggleTask: [note: NoteViewItem];
  record: [];
}>();

const ICONS: Record<NoteTemplateKind, Component> = {
  note: NotebookPen,
  journal: SunMedium,
  expense: WalletCards,
  income: TrendingUp,
  purchase: PackagePlus,
  sale: PackageCheck,
  time: Timer,
  task: ListChecks,
  custom: BookOpenText,
};
const FILTERS: Array<{ key: MobileNoteFilter; label: string }> = [
  { key: 'today', label: '今天' },
  { key: 'all', label: '全部' },
  { key: 'expense', label: '支出' },
  { key: 'income', label: '收入' },
  { key: 'purchase', label: '进货' },
  { key: 'sale', label: '出货' },
  { key: 'journal', label: '日记' },
  { key: 'time', label: '时间' },
  { key: 'task', label: '计划' },
  { key: 'starred', label: '收藏' },
];
const filteredNotes = computed(() => {
  const now = new Date();
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return props.notes.filter((note) => {
    const kind = templateKindForNote(note, props.templates);
    if (props.filter === 'today' && (noteBusinessTime(note) < start.getTime() || noteBusinessTime(note) >= end.getTime())) return false;
    if (props.filter === 'starred' && !note.starred) return false;
    if (!['today', 'all', 'starred'].includes(props.filter) && kind !== props.filter) return false;
    return true;
  });
});
const groups = computed(() => groupNotesByDay(filteredNotes.value));
const selectedDirectoryLabel = computed(() => {
  if (props.categoryId === '__all__') return '全部目录';
  const selected = props.categories.find((item) => item.id === props.categoryId);
  return selected?.path?.join(' / ') || selected?.name || '全部目录';
});

function templateOf(note: NoteViewItem): NoteTemplateDefinition | undefined {
  return templateForNote(note, props.templates);
}

function kindOf(note: NoteViewItem): NoteTemplateKind {
  return templateKindForNote(note, props.templates);
}

function iconOf(note: NoteViewItem): Component {
  return ICONS[kindOf(note)] || NotebookPen;
}

function moneyLabel(note: NoteViewItem): string {
  const kind = kindOf(note);
  const raw = kind === 'purchase' || kind === 'sale'
    ? note.data.total
    : kind === 'expense' || kind === 'income'
      ? note.data.amount
      : null;
  const number = Number(raw);
  if (!Number.isFinite(number) || number <= 0) return '';
  if (kind === 'expense' || kind === 'purchase') return `-¥${number.toFixed(2)}`;
  if (kind === 'income' || kind === 'sale') return `+¥${number.toFixed(2)}`;
  return '';
}

function timeLabel(note: NoteViewItem): string {
  if (kindOf(note) !== 'time') return '';
  const minutes = Number(note.data.durationMinutes);
  if (!Number.isFinite(minutes) || minutes <= 0) return '';
  if (minutes < 60) return `${minutes}分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}小时${rest}分` : `${hours}小时`;
}

function rowTime(note: NoteViewItem): string {
  const date = new Date(noteBusinessTime(note));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function chipsOf(note: NoteViewItem): string[] {
  return noteListChips(note, templateOf(note), props.dictionaries)
    .filter((chip) => !/^[-+]?¥/.test(chip));
}
</script>

<template>
  <div class="nmh-page">
    <section class="nmh-toolbar" aria-label="搜索笔记">
      <label class="nmh-search">
        <Search :size="19" />
        <input
          :value="query"
          type="search"
          aria-label="搜索笔记"
          placeholder="搜索笔记"
          @input="emit('update:query', ($event.target as HTMLInputElement).value)"
        />
      </label>
      <button type="button" class="nmh-manage" aria-label="管理模板与字典" @click="emit('manage')">
        <Settings2 :size="20" />
      </button>
    </section>

    <header class="nmh-heading">
      <div class="nmh-title-block">
        <h1 class="nmh-title">笔记列表</h1>
        <span aria-hidden="true"></span>
      </div>
      <div class="nmh-head-actions">
        <button type="button" aria-label="选择目录" @click="emit('manage-directories')">
          <FolderTree :size="21" />
        </button>
        <button type="button" aria-label="新建笔记" @click="emit('create')">
          <Pencil :size="21" />
        </button>
      </div>
    </header>

    <div class="nmh-context-line">
      <span>{{ selectedDirectoryLabel }}</span>
      <button type="button" @click="emit('analytics')">
        <BarChart3 :size="14" />统计
      </button>
      <button type="button" aria-label="决策考古" @click="emit('archaeology')">
        <History :size="14" />考古
      </button>
    </div>

    <div class="nmh-filter-rail" role="tablist" aria-label="笔记筛选">
      <button
        v-for="item in FILTERS"
        :key="item.key"
        type="button"
        role="tab"
        :aria-selected="filter === item.key"
        :class="{ active: filter === item.key }"
        @click="emit('update:filter', item.key)"
      >{{ item.label }}</button>
    </div>

    <section class="nmh-feed" aria-live="polite">
      <div v-if="loading" class="nmh-state" aria-busy="true">
        <span class="nmh-skeleton"></span>
        <span class="nmh-skeleton"></span>
        <span class="nmh-skeleton"></span>
      </div>
      <div v-else-if="!filteredNotes.length" class="nmh-empty">
        <span class="nmh-empty-art" aria-hidden="true">
          <NotebookPen :size="36" />
        </span>
        <strong>{{ query ? '没有匹配的笔记' : '还没有笔记' }}</strong>
        <span>{{ query ? '换个关键词试试' : '点击录音，说一句就留下一条笔记' }}</span>
      </div>
      <template v-else>
        <section v-for="group in groups" :key="group.day" class="nmh-day">
          <header>
            <strong>{{ dateGroupLabel(group.day) }}</strong>
            <span>{{ group.items.length }} 条</span>
          </header>
          <article
            v-for="note in group.items"
            :key="note.id"
            class="nmh-record"
            :class="{ 'is-task': kindOf(note) === 'task' }"
            :data-kind="kindOf(note)"
          >
            <button type="button" class="nmh-record-open" @click="emit('open', note)">
              <span class="nmh-record-icon"><component :is="iconOf(note)" :size="18" /></span>
              <span class="nmh-record-main">
                <span class="nmh-record-title">
                  <b :class="{ done: kindOf(note) === 'task' && note.data.done === true }">{{ noteDisplayTitle(note, templateOf(note)) }}</b>
                  <em v-if="moneyLabel(note)" :class="{ expense: kindOf(note) === 'expense' || kindOf(note) === 'purchase' }">
                    {{ moneyLabel(note) }}
                  </em>
                  <em v-else-if="timeLabel(note)">{{ timeLabel(note) }}</em>
                </span>
                <span v-if="chipsOf(note).length" class="nmh-chips">
                  <i v-for="chip in chipsOf(note)" :key="chip">{{ chip }}</i>
                </span>
                <span class="nmh-record-meta">
                  {{ rowTime(note) }}
                  <template v-if="note.categoryName"> · {{ note.categoryName }}</template>
                  <template v-if="note.starred"> · 已收藏</template>
                </span>
              </span>
            </button>
            <button
              v-if="kindOf(note) === 'task'"
              type="button"
              class="nmh-task-toggle"
              :class="{ done: note.data.done === true }"
              :aria-label="note.data.done === true ? '标记任务为未完成' : '标记任务为已完成'"
              @click="emit('toggleTask', note)"
            >
              <CheckCircle2 :size="20" />
            </button>
          </article>
        </section>
      </template>
    </section>

    <button type="button" class="nmh-record-cta" aria-label="录音记笔记" @click="emit('record')">
      <Mic :size="23" />
      <span>录音</span>
    </button>
  </div>
</template>

<style scoped>
.nmh-page {
  position: relative;
  height: 100%;
  overflow-y: auto;
  padding: 12px 0 calc(112px + env(safe-area-inset-bottom, 0px));
  background: var(--color-bg);
  color: var(--color-text);
}

.nmh-toolbar {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 44px;
  gap: 9px;
  padding: 0 16px;
}

.nmh-search {
  display: flex;
  min-height: 50px;
  align-items: center;
  gap: 10px;
  padding: 0 16px;
  border: 1px solid color-mix(in srgb, var(--color-border) 70%, transparent);
  border-radius: 999px;
  background: var(--color-surface);
  color: color-mix(in srgb, var(--color-primary) 64%, var(--color-text-tertiary));
  box-shadow: 0 3px 12px color-mix(in srgb, var(--color-text) 5%, transparent);
}

.nmh-search input {
  min-width: 0;
  flex: 1;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: 16px;
}

.nmh-search input::placeholder {
  color: var(--color-text-tertiary);
}

.nmh-manage {
  display: grid;
  width: 44px;
  height: 50px;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--color-text-secondary);
}

.nmh-heading {
  display: flex;
  min-height: 58px;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px 0;
}

.nmh-title-block {
  position: relative;
  padding-bottom: 8px;
}

.nmh-title {
  margin: 0;
  font-size: 25px;
  font-weight: 800;
  line-height: 1.2;
  letter-spacing: -.02em;
}

.nmh-title-block > span {
  position: absolute;
  bottom: 0;
  left: 0;
  width: 68px;
  height: 3px;
  border-radius: 99px;
  background: currentColor;
}

.nmh-head-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.nmh-head-actions button {
  display: grid;
  min-height: 44px;
  width: 44px;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: var(--color-text);
}

.nmh-head-actions button:active,
.nmh-manage:active {
  background: var(--color-surface-hover);
}

.nmh-context-line {
  display: flex;
  min-height: 34px;
  align-items: center;
  justify-content: space-between;
  padding: 0 16px;
  color: var(--color-text-tertiary);
  font-size: 11px;
}

.nmh-context-line > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nmh-context-line button {
  display: inline-flex;
  min-height: 34px;
  align-items: center;
  gap: 4px;
  padding: 0 5px;
  border: 0;
  background: transparent;
  color: var(--color-text-tertiary);
  font: inherit;
  font-size: 11px;
}

.nmh-filter-rail {
  display: flex;
  gap: 5px;
  overflow-x: auto;
  padding: 2px 16px 12px;
  scrollbar-width: none;
}

.nmh-filter-rail::-webkit-scrollbar {
  display: none;
}

.nmh-filter-rail button {
  min-height: 38px;
  flex: none;
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 11px;
  font-weight: 650;
}

.nmh-filter-rail button.active {
  background: color-mix(in srgb, var(--color-primary) 10%, var(--color-surface));
  color: var(--color-primary);
}

.nmh-feed {
  min-height: 320px;
  border-top: 1px solid var(--color-border);
}

.nmh-day > header {
  display: flex;
  min-height: 40px;
  align-items: center;
  justify-content: space-between;
  padding: 0 16px;
  color: var(--color-text-secondary);
}

.nmh-day > header strong {
  font-size: 12px;
}

.nmh-day > header span {
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.nmh-record {
  display: grid;
  width: 100%;
  min-height: 66px;
  grid-template-columns: minmax(0, 1fr);
  align-items: center;
  border-top: 1px solid color-mix(in srgb, var(--color-border) 76%, transparent);
  background: var(--color-surface);
  color: var(--color-text);
}

.nmh-record.is-task {
  grid-template-columns: minmax(0, 1fr) 48px;
}

.nmh-record-open {
  display: grid;
  min-width: 0;
  grid-template-columns: 38px minmax(0, 1fr);
  align-items: start;
  gap: 9px;
  padding: 11px 16px;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
}

.nmh-record.is-task .nmh-record-open {
  padding-right: 2px;
}

.nmh-record-open:active {
  background: var(--color-surface-hover);
}

.nmh-record-icon {
  display: grid;
  width: 38px;
  height: 38px;
  place-items: center;
  border-radius: 10px;
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.nmh-record[data-kind='expense'] .nmh-record-icon,
.nmh-record[data-kind='purchase'] .nmh-record-icon {
  background: #fff3f0;
  color: #a6503e;
}

.nmh-record[data-kind='income'] .nmh-record-icon,
.nmh-record[data-kind='sale'] .nmh-record-icon {
  background: #edf8f2;
  color: #2f7a5b;
}

.nmh-record-main {
  min-width: 0;
}

.nmh-record-title {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.nmh-record-title b {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  font-size: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nmh-record-title b.done {
  color: var(--color-text-tertiary);
  text-decoration: line-through;
}

.nmh-task-toggle {
  display: grid;
  width: 44px;
  height: 44px;
  place-items: center;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--color-text-tertiary);
}

.nmh-task-toggle.done {
  color: #2f7a5b;
}

.nmh-task-toggle:active {
  background: var(--color-surface-hover);
}

.nmh-record-title em {
  flex: none;
  color: #2f7a5b;
  font-size: 12px;
  font-style: normal;
  font-weight: 750;
  font-variant-numeric: tabular-nums;
}

.nmh-record-title em.expense {
  color: #a6503e;
}

.nmh-chips {
  display: flex;
  gap: 4px;
  margin-top: 4px;
  overflow: hidden;
}

.nmh-chips i {
  flex: none;
  max-width: 108px;
  overflow: hidden;
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--color-surface-hover);
  color: var(--color-text-secondary);
  font-size: 9px;
  font-style: normal;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nmh-record-meta {
  display: block;
  margin-top: 4px;
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nmh-state {
  display: grid;
  gap: 8px;
  padding: 12px 14px;
}

.nmh-skeleton {
  height: 62px;
  border-radius: 10px;
  background: linear-gradient(90deg, var(--color-surface-hover), var(--color-surface), var(--color-surface-hover));
  background-size: 220% 100%;
  animation: nmh-shimmer 1.2s linear infinite;
}

.nmh-empty {
  display: grid;
  justify-items: center;
  gap: 8px;
  min-height: 52vh;
  align-content: center;
  padding: 28px 24px 110px;
  color: var(--color-text-tertiary);
  text-align: center;
}

.nmh-empty-art {
  position: relative;
  display: grid;
  width: 88px;
  height: 88px;
  margin-bottom: 8px;
  place-items: center;
  border: 1.5px solid color-mix(in srgb, var(--color-text) 58%, transparent);
  border-radius: 28px 20px 24px 20px;
  color: var(--color-text);
  transform: rotate(-5deg);
}

.nmh-empty-art::before,
.nmh-empty-art::after {
  content: "";
  position: absolute;
  width: 10px;
  height: 10px;
  background:
    linear-gradient(45deg, transparent 43%, var(--color-text) 44%, var(--color-text) 56%, transparent 57%),
    linear-gradient(-45deg, transparent 43%, var(--color-text) 44%, var(--color-text) 56%, transparent 57%);
}

.nmh-empty-art::before {
  top: 1px;
  right: -17px;
}

.nmh-empty-art::after {
  bottom: -12px;
  left: -14px;
}

.nmh-empty strong {
  color: var(--color-text);
  font-size: 16px;
}

.nmh-empty span {
  max-width: 280px;
  font-size: 12px;
  line-height: 1.6;
}

.nmh-record-cta {
  position: fixed;
  left: 50%;
  bottom: calc(var(--mobile-tabbar-h, 60px) + 14px + env(safe-area-inset-bottom, 0px));
  z-index: 90;
  display: inline-flex;
  width: min(190px, calc(100vw - 96px));
  min-height: 58px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 24px;
  transform: translateX(-50%);
  border: 1px solid color-mix(in srgb, var(--color-border) 48%, transparent);
  border-radius: 999px;
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: 17px;
  font-weight: 650;
  box-shadow: 0 12px 30px color-mix(in srgb, var(--color-text) 16%, transparent);
}

.nmh-record-cta:active {
  transform: scale(0.97);
}

@keyframes nmh-shimmer {
  from { background-position: 100% 0; }
  to { background-position: -100% 0; }
}

@media (prefers-reduced-motion: reduce) {
  .nmh-skeleton {
    animation: none;
  }
}
</style>
