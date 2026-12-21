<!--
  FormStackSwitch.vue — 形态切换器（工作 / 审查）

  交互约束（2026-12-17 用户定稿）：
  - 两个图标左右层叠成一组，默认不显示中文；
  - 点击切换时，一个图标左移成为当前形态，另一个右移退后；
  - hover / focus 才浮出「工作 / 审查」，当前形态高亮；
  - 首次进入工作台自动提示一次（约 3.2 秒），之后仅在 hover / focus 显示；
  - 支持 ↑ / ↓（Home / End）键在两种形态间切换；
  - 桌面紧凑 42×34，触屏 56×44；
  - 图标固定：工作 = Sparkles，审查 = ClipboardCheck。
-->
<template>
  <button
    ref="stackEl"
    type="button"
    class="form-stack"
    :class="`is-${modelValue}`"
    data-form-stack
    :data-current-form="modelValue"
    role="switch"
    :aria-checked="modelValue === 'review'"
    :aria-label="ariaLabel"
    @click="toggle"
    @keydown="onKeydown"
    @mouseenter="onHoverEnter"
    @mouseleave="hideTip"
    @focus="showTip"
    @blur="hideTip"
  >
    <span class="form-stack__layer form-stack__layer--work" data-form="work" aria-hidden="true">
      <Sparkles :size="13" :stroke-width="2.1" />
    </span>
    <span class="form-stack__layer form-stack__layer--review" data-form="review" aria-hidden="true">
      <ClipboardCheck :size="13" :stroke-width="2.1" />
    </span>
  </button>

  <Teleport to="body">
    <span v-if="tipOpen" class="form-stack__tip" :style="tipStyle" role="tooltip">
      <b :class="{ 'is-active': modelValue === 'work' }">工作</b>
      <i aria-hidden="true">/</i>
      <b :class="{ 'is-active': modelValue === 'review' }">审查</b>
    </span>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { ClipboardCheck, Sparkles } from 'lucide-vue-next';
import {
  MODE_FORM_LABELS,
  type AppMode,
  type ModeForm,
} from '../../stores/mode';

const props = withDefaults(defineProps<{
  modelValue: ModeForm;
  /** 当前模式（仅用于无障碍文案；视觉与提示始终是「工作 / 审查」） */
  mode?: AppMode;
  /** 首次进入自动提示的 localStorage key；不传则不自动提示 */
  hintStorageKey?: string;
}>(), {
  mode: 'office',
});

const emit = defineEmits<{
  (e: 'update:modelValue', value: ModeForm): void;
}>();

const stackEl = ref<HTMLElement | null>(null);
const tipOpen = ref(false);
const tipStyle = ref<Record<string, string>>({});
let hintTimer: ReturnType<typeof setTimeout> | null = null;
let hintHideTimer: ReturnType<typeof setTimeout> | null = null;

const ariaLabel = computed(() => {
  const current = MODE_FORM_LABELS[props.modelValue];
  const next = props.modelValue === 'work' ? '审查' : '工作';
  return `形态：当前${current}，点击切换到${next}`;
});

function select(form: ModeForm): void {
  if (form === props.modelValue) return;
  emit('update:modelValue', form);
}

function toggle(): void {
  markHintSeen();
  clearHintTimers();
  select(props.modelValue === 'work' ? 'review' : 'work');
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'ArrowUp' || event.key === 'Home') {
    event.preventDefault();
    select('work');
  } else if (event.key === 'ArrowDown' || event.key === 'End') {
    event.preventDefault();
    select('review');
  }
}

function positionTip(): void {
  const el = stackEl.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const half = 46;
  const viewport = typeof window === 'undefined' ? 1024 : window.innerWidth;
  const left = Math.min(
    Math.max(rect.left + rect.width / 2, half + 8),
    Math.max(half + 8, viewport - half - 8),
  );
  tipStyle.value = {
    left: `${Math.round(left)}px`,
    top: `${Math.round(rect.bottom + 8)}px`,
  };
}

function showTip(): void {
  if (hintHideTimer) {
    clearTimeout(hintHideTimer);
    hintHideTimer = null;
  }
  positionTip();
  tipOpen.value = true;
}

function onHoverEnter(): void {
  clearHintTimers();
  markHintSeen();
  showTip();
}

function hideTip(): void {
  if (tipOpen.value) markHintSeen();
  tipOpen.value = false;
}

function clearHintTimers(): void {
  if (hintTimer) {
    clearTimeout(hintTimer);
    hintTimer = null;
  }
  if (hintHideTimer) {
    clearTimeout(hintHideTimer);
    hintHideTimer = null;
  }
}

function hintAlreadySeen(): boolean {
  if (!props.hintStorageKey || typeof window === 'undefined') return true;
  try {
    return localStorage.getItem(props.hintStorageKey) === '1';
  } catch {
    return true;
  }
}

function markHintSeen(): void {
  if (!props.hintStorageKey || typeof window === 'undefined') return;
  try {
    localStorage.setItem(props.hintStorageKey, '1');
  } catch { /* 隐私模式忽略 */ }
}

onMounted(() => {
  if (hintAlreadySeen()) return;
  hintTimer = setTimeout(() => {
    hintTimer = null;
    showTip();
    hintHideTimer = setTimeout(() => {
      hintHideTimer = null;
      if (tipOpen.value) {
        tipOpen.value = false;
        markHintSeen();
      }
    }, 3200);
  }, 450);
});

onBeforeUnmount(clearHintTimers);
</script>

<style scoped>
.form-stack {
  position: relative;
  display: inline-grid;
  width: 36px;
  height: 28px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  cursor: pointer;
  place-items: center;
  -webkit-app-region: no-drag;
  pointer-events: auto;
  transition: background 0.16s ease, border-color 0.16s ease;
}

.form-stack:hover {
  background: color-mix(in srgb, var(--color-primary) 8%, transparent);
  border-color: color-mix(in srgb, var(--color-border) 60%, transparent);
}

.form-stack:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--color-primary) 58%, transparent);
  outline-offset: 2px;
}

.form-stack__layer {
  position: absolute;
  top: 50%;
  left: 50%;
  z-index: 1;
  display: grid;
  width: 19px;
  height: 19px;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--color-border) 82%, transparent);
  border-radius: 6px;
  background: var(--el-bg-color, #fff);
  color: var(--color-text-secondary, #64748b);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--color-text) 10%, transparent);
  opacity: 0.5;
  pointer-events: none;
  transition:
    transform 0.26s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.18s ease,
    color 0.18s ease,
    border-color 0.18s ease,
    background 0.18s ease,
    box-shadow 0.18s ease;
  will-change: transform;
}

.form-stack__layer--work {
  transform: translate(-50%, -50%) translateX(4px) scale(0.86);
}

.form-stack__layer--review {
  transform: translate(-50%, -50%) translateX(4px) scale(0.86);
}

/* 当前形态左移并置顶；另一形态右移退后。点击切换时两者自然交换左右位置。 */
.form-stack.is-work .form-stack__layer--work,
.form-stack.is-review .form-stack__layer--review {
  z-index: 2;
  border-color: color-mix(in srgb, var(--color-primary) 42%, var(--color-border));
  background: color-mix(in srgb, var(--color-primary) 13%, var(--el-bg-color, #fff));
  color: var(--color-primary, #2563eb);
  box-shadow: 0 3px 8px color-mix(in srgb, var(--color-primary) 22%, transparent);
  opacity: 1;
  transform: translate(-50%, -50%) translateX(-6px) scale(1);
}

.form-stack.is-work .form-stack__layer--review,
.form-stack.is-review .form-stack__layer--work {
  z-index: 1;
  opacity: 0.52;
  transform: translate(-50%, -50%) translateX(6px) scale(0.86);
}

.form-stack:hover.is-work .form-stack__layer--work,
.form-stack:hover.is-review .form-stack__layer--review {
  transform: translate(-50%, -50%) translateX(-7px) scale(1.02);
}

.form-stack__tip {
  position: fixed;
  z-index: 10050;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border: 1px solid color-mix(in srgb, var(--color-border) 78%, transparent);
  border-radius: 6px;
  background: var(--el-bg-color-overlay, var(--el-bg-color, #fff));
  color: var(--color-text-secondary, #64748b);
  box-shadow: 0 4px 14px color-mix(in srgb, var(--color-text) 12%, transparent);
  font-size: 11px;
  line-height: 1.4;
  white-space: nowrap;
  pointer-events: none;
  transform: translateX(-50%);
  animation: form-stack-tip-in 0.14s ease both;
}

.form-stack__tip b {
  font-weight: 600;
  opacity: 0.55;
}

.form-stack__tip b.is-active {
  color: var(--color-primary, #2563eb);
  opacity: 1;
}

.form-stack__tip i {
  font-style: normal;
  opacity: 0.4;
}

@keyframes form-stack-tip-in {
  from { opacity: 0; transform: translateX(-50%) translateY(-2px); }
  to { opacity: 1; transform: translateX(-50%) translateY(0); }
}

/* 触屏 / 窄屏：保持 44px 高触控区，左右层叠仍可清楚分辨且不显示中文。 */
@media (max-width: 900px), (hover: none) {
  .form-stack {
    width: 56px;
    height: 44px;
    border-radius: 11px;
  }

  .form-stack__layer {
    width: 25px;
    height: 25px;
    border-radius: 8px;
  }

  .form-stack__layer :deep(svg) {
    width: 15px;
    height: 15px;
  }

  .form-stack.is-work .form-stack__layer--work,
  .form-stack.is-review .form-stack__layer--review {
    transform: translate(-50%, -50%) translateX(-8px) scale(1);
  }

  .form-stack.is-work .form-stack__layer--review,
  .form-stack.is-review .form-stack__layer--work {
    transform: translate(-50%, -50%) translateX(8px) scale(0.86);
  }
}

@media (prefers-reduced-motion: reduce) {
  .form-stack,
  .form-stack__layer,
  .form-stack__tip {
    transition: none;
    animation: none;
  }
}
</style>
