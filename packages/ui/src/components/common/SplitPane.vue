<template>
  <div
    ref="rootRef"
    class="yz-split"
    :class="[`is-${direction}`, { 'is-dragging': dragging, 'is-disabled': disabled, 'is-collapsed': collapsed }]"
    :data-split-key="storageKey"
  >
    <div
      v-show="!collapsed || reverse"
      class="yz-split-pane yz-split-first"
      :style="firstStyle"
    >
      <slot name="first" />
    </div>
    <div
      v-if="!disabled"
      class="yz-split-handle"
      role="separator"
      :aria-orientation="direction === 'horizontal' ? 'vertical' : 'horizontal'"
      :aria-valuenow="Math.round(size)"
      :aria-valuemin="min"
      :aria-valuemax="computedMax"
      :aria-label="ariaLabel"
      tabindex="0"
      :title="`拖动调整分栏，双击重置${collapsible ? '，点箭头收起' : ''}`"
      @mousedown.prevent="startDrag"
      @dblclick.prevent="reset"
      @keydown="onKeydown"
    >
      <span class="yz-split-grip" aria-hidden="true"></span>
      <button
        v-if="collapsible"
        class="yz-split-fold"
        type="button"
        :aria-label="collapsed ? '展开侧栏' : '收起侧栏'"
        @mousedown.stop.prevent
        @click.stop.prevent="toggleCollapse"
      >{{ collapsed ? '›' : '‹' }}</button>
    </div>
    <div v-show="!collapsed || !reverse" class="yz-split-pane yz-split-second" :style="secondStyle">
      <slot name="second" />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 全模式统一可拖动分栏（横向左右 / 纵向上下）。
 * 行为对齐 Postman / Burp / 剪映：拖动即改宽度、双击回默认值、方向键微调、
 * localStorage 记忆、可折叠侧栏、窄屏禁用后由宿主切单栏。
 * 嵌套使用即可构成三栏（requests | (editor | evidence)），每道分隔条独立可调。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

const props = withDefaults(defineProps<{
  direction?: 'horizontal' | 'vertical';
  storageKey: string;
  defaultSize: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  collapsible?: boolean;
  /** true=调节第二栏（右侧/下侧）宽度，拖动向右使第二栏变窄 */
  reverse?: boolean;
  ariaLabel?: string;
}>(), {
  direction: 'horizontal',
  min: 160,
  disabled: false,
  collapsible: false,
  reverse: false,
  ariaLabel: '调整分栏宽度',
});

const emit = defineEmits<{ 'update:size': [value: number] }>();

const rootRef = ref<HTMLElement | null>(null);
const size = ref(props.defaultSize);
const dragging = ref(false);
const collapsed = ref(false);
const containerSize = ref(0);
let observer: ResizeObserver | null = null;
let startPos = 0;
let startSize = 0;
let latestSize = props.defaultSize;

const computedMax = computed(() => {
  const hard = props.max ?? 1200;
  if (!containerSize.value) return hard;
  return Math.max(props.min, Math.min(hard, containerSize.value - props.min));
});

const fixedStyle = computed(() => props.direction === 'horizontal'
  ? { flex: `0 0 ${size.value}px`, width: `${size.value}px` }
  : { flex: `0 0 ${size.value}px`, height: `${size.value}px` });
const firstStyle = computed(() => (props.disabled || props.reverse ? {} : fixedStyle.value));
const secondStyle = computed(() => (props.disabled || !props.reverse ? {} : fixedStyle.value));

function readStored(): void {
  try {
    const raw = localStorage.getItem(`yz_split_${props.storageKey}`);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { size?: number; collapsed?: boolean };
    if (typeof parsed.size === 'number' && Number.isFinite(parsed.size)) {
      size.value = clamp(parsed.size);
    }
    if (props.collapsible && typeof parsed.collapsed === 'boolean') {
      collapsed.value = parsed.collapsed;
    }
  } catch { /* 隐私模式或损坏的本地偏好忽略 */ }
}

function save(): void {
  try {
    localStorage.setItem(`yz_split_${props.storageKey}`, JSON.stringify({ size: size.value, collapsed: collapsed.value }));
  } catch { /* 隐私模式忽略 */ }
}

function clamp(value: number): number {
  return Math.min(computedMax.value, Math.max(props.min, Math.round(value)));
}

function apply(value: number, persist = false): void {
  const next = clamp(value);
  latestSize = next;
  size.value = next;
  emit('update:size', next);
  if (persist) save();
}

function onMove(event: MouseEvent): void {
  if (!dragging.value) return;
  const pos = props.direction === 'horizontal' ? event.clientX : event.clientY;
  apply(startSize + (pos - startPos) * (props.reverse ? -1 : 1));
}

function stopDrag(): void {
  if (!dragging.value) return;
  dragging.value = false;
  document.removeEventListener('mousemove', onMove);
  document.removeEventListener('mouseup', stopDrag);
  document.body.style.cursor = '';
  document.body.style.userSelect = '';
  save();
}

function startDrag(event: MouseEvent): void {
  if (event.button !== 0 || props.disabled) return;
  dragging.value = true;
  startPos = props.direction === 'horizontal' ? event.clientX : event.clientY;
  startSize = size.value;
  latestSize = size.value;
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', stopDrag);
  document.body.style.cursor = props.direction === 'horizontal' ? 'col-resize' : 'row-resize';
  document.body.style.userSelect = 'none';
  event.preventDefault();
}

function reset(): void {
  collapsed.value = false;
  apply(props.defaultSize, true);
}

function toggleCollapse(): void {
  collapsed.value = !collapsed.value;
  save();
}

function onKeydown(event: KeyboardEvent): void {
  const step = event.shiftKey ? 32 : 16;
  const grow = props.direction === 'horizontal' ? 'ArrowRight' : 'ArrowDown';
  const shrink = props.direction === 'horizontal' ? 'ArrowLeft' : 'ArrowUp';
  if (event.key === grow) { apply(size.value + step, true); event.preventDefault(); }
  else if (event.key === shrink) { apply(size.value - step, true); event.preventDefault(); }
  else if (event.key === 'Home') { apply(props.min, true); event.preventDefault(); }
  else if (event.key === 'End') { apply(computedMax.value, true); event.preventDefault(); }
  else if (event.key === 'Enter' && props.collapsible) { toggleCollapse(); event.preventDefault(); }
}

watch(() => props.storageKey, () => {
  size.value = props.defaultSize;
  collapsed.value = false;
  readStored();
});

onMounted(() => {
  readStored();
  if (typeof ResizeObserver !== 'undefined' && rootRef.value) {
    observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      containerSize.value = props.direction === 'horizontal' ? rect.width : rect.height;
      if (!dragging.value && size.value > computedMax.value) apply(computedMax.value);
    });
    observer.observe(rootRef.value);
  }
});

onBeforeUnmount(() => {
  stopDrag();
  observer?.disconnect();
  observer = null;
});
</script>

<style scoped>
.yz-split {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.yz-split.is-horizontal { flex-direction: row; }
.yz-split.is-vertical { flex-direction: column; }
.yz-split.is-disabled { flex-direction: column; }
.yz-split-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  flex: 1 1 0;
  overflow: hidden;
}
.yz-split-handle {
  position: relative;
  flex: 0 0 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--color-border, #d9dee5);
  cursor: col-resize;
  transition: background 120ms ease;
  user-select: none;
  z-index: 2;
}
.yz-split.is-vertical > .yz-split-handle { cursor: row-resize; }
.yz-split-handle:hover,
.yz-split.is-dragging > .yz-split-handle {
  background: var(--color-primary, #0f766e);
}
.yz-split-handle:focus-visible {
  outline: 2px solid var(--color-primary, #0f766e);
  outline-offset: -2px;
}
.yz-split-grip {
  width: 2px;
  height: 28px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--color-text-secondary, #667085) 45%, transparent);
  pointer-events: none;
}
.yz-split.is-vertical .yz-split-grip { width: 28px; height: 2px; }
.yz-split-fold {
  position: absolute;
  top: 8px;
  left: 50%;
  transform: translateX(-50%);
  width: 16px;
  height: 16px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: var(--color-surface, #fff);
  color: var(--color-text-secondary, #667085);
  font-size: 12px;
  line-height: 16px;
  cursor: pointer;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
}
.yz-split.is-collapsed > .yz-split-handle { flex-basis: 10px; }
</style>
