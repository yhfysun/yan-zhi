<template>
  <!-- 垂直拖动条（调节左右两栏宽度）：拖动改 localStorage，下次挂载还原 -->
  <div
    class="kb-splitter"
    :class="{ dragging }"
    @mousedown.prevent="onDown"
  />
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue';

const props = defineProps<{
  /** localStorage 键（记住拖动后的宽度） */
  storageKey: string;
  /** 左侧栏宽度（px）—— v-model */
  modelValue: number;
  min?: number;
  max?: number;
}>();
const emit = defineEmits<{ (e: 'update:modelValue', v: number): void }>();

const dragging = ref(false);
let startX = 0;
let startWidth = 0;

function onMove(e: MouseEvent): void {
  if (!dragging.value) return;
  const delta = e.clientX - startX;
  const next = Math.min(props.max ?? 600, Math.max(props.min ?? 160, startWidth + delta));
  emit('update:modelValue', next);
}

function onUp(): void {
  if (!dragging.value) return;
  dragging.value = false;
  try { localStorage.setItem(props.storageKey, String(props.modelValue)); } catch { /* 隐私模式等 */ }
  document.removeEventListener('mousemove', onMove);
  document.removeEventListener('mouseup', onUp);
  document.body.style.cursor = '';
  document.body.style.userSelect = '';
}

function onDown(e: MouseEvent): void {
  dragging.value = true;
  startX = e.clientX;
  startWidth = props.modelValue;
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
  document.body.style.cursor = 'col-resize';
  document.body.style.userSelect = 'none';
}

onMounted(() => {
  try {
    const saved = Number(localStorage.getItem(props.storageKey));
    if (Number.isFinite(saved) && saved > 0) {
      emit('update:modelValue', Math.min(props.max ?? 600, Math.max(props.min ?? 160, saved)));
    }
  } catch { /* ignore */ }
});
onBeforeUnmount(() => {
  document.removeEventListener('mousemove', onMove);
  document.removeEventListener('mouseup', onUp);
});
</script>

<style scoped>
.kb-splitter {
  flex: 0 0 5px;
  cursor: col-resize;
  border-radius: 3px;
  background: transparent;
  transition: background 0.15s;
  align-self: stretch;
}
.kb-splitter:hover, .kb-splitter.dragging {
  background: var(--el-color-primary-light-5);
}
</style>
