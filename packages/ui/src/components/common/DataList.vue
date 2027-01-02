<!-- DataList.vue —— 统一数据列表（应用全面重构总方案 §四，批次 3，2027-01-02）
     泛型 + 具名插槽行模板（架构审查 §八-16：禁配置驱动万能组件）。
     契约：行高 --row-h（密度档可调）、发丝线分隔、加载/空态/键盘导航内聚；
     空态复用 common/EmptyState.vue（不造第二套）。 -->
<template>
  <div class="yz-datalist" data-yz-id="data-list" role="listbox" :aria-label="ariaLabel">
    <div v-if="loading" class="dl-loading" role="status">加载中…</div>
    <template v-else-if="rows.length">
      <div
        v-for="(row, i) in rows"
        :key="rowKeyOf(row, i)"
        class="dl-row"
        role="option"
        :aria-selected="i === activeIndex"
        :class="{ 'dl-row-active': i === activeIndex }"
        :tabindex="i === activeIndex ? 0 : -1"
        @click="emit('row-click', row, i)"
        @keydown="onRowKeydown($event, i)"
      >
        <slot name="row" :row="row" :index="i">{{ String(row) }}</slot>
      </div>
    </template>
    <slot v-else name="empty">
      <EmptyState title="这里还没有内容" compact />
    </slot>
  </div>
</template>

<script lang="ts" setup generic="T">
import { ref } from 'vue';
import EmptyState from './EmptyState.vue';

const props = withDefaults(
  defineProps<{
    rows: T[];
    rowKey?: (row: T, index: number) => string | number;
    loading?: boolean;
    ariaLabel?: string;
  }>(),
  { rowKey: undefined, loading: false, ariaLabel: '数据列表' },
);

const emit = defineEmits<{
  (e: 'row-click', row: T, index: number): void;
  (e: 'active-change', index: number): void;
}>();

function rowKeyOf(row: T, i: number): string | number {
  return props.rowKey ? props.rowKey(row, i) : i;
}

/** 键盘导航：↑↓ 移动选择、Enter 确认（桌面原生感验收项） */
const activeIndex = ref(0);
function onRowKeydown(ev: KeyboardEvent, i: number) {
  if (ev.key === 'ArrowDown' && i < props.rows.length - 1) {
    ev.preventDefault();
    activeIndex.value = i + 1;
    emit('active-change', activeIndex.value);
    focusActive();
  } else if (ev.key === 'ArrowUp' && i > 0) {
    ev.preventDefault();
    activeIndex.value = i - 1;
    emit('active-change', activeIndex.value);
    focusActive();
  } else if (ev.key === 'Enter') {
    ev.preventDefault();
    emit('row-click', props.rows[i], i);
  }
}
function focusActive() {
  requestAnimationFrame(() => {
    (hostEl?.querySelectorAll<HTMLElement>('.dl-row')[activeIndex.value])?.focus();
  });
}
let hostEl: HTMLElement | null = null;
function captureHost() {
  hostEl = document.querySelector('[data-yz-id="data-list"]');
}
captureHost();
</script>

<style scoped>
.yz-datalist {
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.dl-row {
  min-height: var(--row-h, 36px);
  display: flex;
  align-items: center;
  padding: var(--space-1, 4px) var(--space-3, 12px);
  border-bottom: var(--hairline, 1px) solid var(--color-border);
  cursor: pointer;
  transition: background var(--motion-fast, 120ms) var(--ease-standard);
}
.dl-row:hover {
  background: var(--color-surface-hover);
}
.dl-row-active {
  background: var(--color-surface-hover);
}
.dl-row:focus-visible {
  outline: var(--focus-ring, 2px solid rgb(59 130 246 / 100%));
  outline-offset: calc(-1 * var(--focus-ring-offset, 2px));
}
.dl-loading {
  padding: var(--space-5, 24px);
  text-align: center;
  color: var(--color-text-tertiary);
  font-size: var(--font-size-sm, 12px);
}
</style>
