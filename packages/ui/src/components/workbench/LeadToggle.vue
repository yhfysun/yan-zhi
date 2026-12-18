<!--
  LeadToggle.vue — 兼容形态切换按钮（工作 / 审查）

  - 形态（Form）：工作 = 大模型执行；审查 = 人工审查大模型的工作结果。
  - 默认全局隐藏（由顶栏 WorkspaceModeSwitch 承担唯一入口，避免同页两个切换器）。
  - 保留单图标按钮作为兼容入口；点一下就互换形态。
  - 图标 = 目标形态的图标（当前工作 → 显示审查图标，反之显示工作图标）。
  - 右下角悬浮（position:absolute; right:16px; bottom:16px），不占布局行。
  - 历史 prop 值仍为 'ai' | 'human'：ai = 工作，human = 审查。
-->
<template>
  <div class="lead-toggle-wrap">
    <button
      type="button"
      class="lead-fab"
      :title="hint"
      :aria-label="hint"
      @click="toggle"
    >
      <component :is="nextIcon" :size="15" :stroke-width="2.1" />
      <span class="lead-fab-tip">{{ nextLabel }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { ClipboardCheck, Sparkles } from 'lucide-vue-next';
import type { AppMode, LeadMode } from '../../stores/mode';

const props = withDefaults(defineProps<{
  modelValue: LeadMode;
  /** 当前模式（保留参数以便调用方兼容；视觉文案统一为工作 / 审查） */
  mode?: AppMode;
}>(), {
  mode: 'office',
});

const emit = defineEmits<{
  (e: 'update:modelValue', v: LeadMode): void;
}>();

const isWork = computed(() => props.modelValue === 'ai');
const currentLabel = computed(() => (isWork.value ? '工作' : '审查'));
const nextLabel = computed(() => (isWork.value ? '审查' : '工作'));
const nextIcon = computed(() => (isWork.value ? ClipboardCheck : Sparkles));
const hint = computed(() => `当前：${currentLabel.value}形态 → 点击切到${nextLabel.value}`);

function toggle() {
  emit('update:modelValue', isWork.value ? 'human' : 'ai');
}
</script>

<style scoped>
/* 外层 wrapper：只定位不拦截事件，按钮本身 pointer-events:auto。
   默认隐藏：顶栏形态切换器是唯一常驻入口，这里只保留兼容挂载能力。 */
.lead-toggle-wrap {
  display: none;
  position: absolute;
  right: 16px;
  bottom: 16px;
  z-index: 30;
  pointer-events: none;
}

/* 单图标圆钮（毛玻璃），hover 才浮出文字 */
.lead-fab {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 1px solid var(--glass-border, color-mix(in srgb, var(--color-text) 12%, transparent));
  border-radius: 50%;
  background: var(--el-bg-color, #fff);
  color: var(--color-text-secondary, #64748b);
  cursor: pointer;
  box-shadow: 0 4px 16px color-mix(in srgb, var(--color-text) 10%, transparent);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  pointer-events: auto;
  transition: color 0.15s ease, border-color 0.15s ease;
}

.lead-fab:hover {
  color: var(--color-primary, #2563eb);
  border-color: color-mix(in srgb, var(--color-primary, #2563eb) 45%, transparent);
}

/* 名称：默认隐藏，hover / focus 时浮出 */
.lead-fab-tip {
  position: absolute;
  right: 0;
  bottom: calc(100% + 6px);
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid var(--glass-border, color-mix(in srgb, var(--color-text) 12%, transparent));
  background: var(--el-bg-color, #fff);
  color: var(--color-text, #1f2430);
  font-size: 11.5px;
  line-height: 1.4;
  white-space: nowrap;
  box-shadow: 0 4px 14px color-mix(in srgb, var(--color-text) 12%, transparent);
  opacity: 0;
  transform: translateY(3px);
  pointer-events: none;
  transition: opacity 0.15s ease, transform 0.15s ease;
}

.lead-fab:hover .lead-fab-tip,
.lead-fab:focus-visible .lead-fab-tip {
  opacity: 1;
  transform: translateY(0);
}
</style>
