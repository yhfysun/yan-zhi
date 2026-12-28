<script setup lang="ts">
import { computed, ref } from 'vue';

export interface DramaImageRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

const props = defineProps<{
  src: string;
  modelValue: DramaImageRegion;
  disabled?: boolean;
}>();
const emit = defineEmits<{
  (event: 'update:modelValue', value: DramaImageRegion): void;
}>();

const box = ref<HTMLElement | null>(null);
const drawing = ref(false);
let start = { x: 0, y: 0 };

function clamp(value: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));
}

function pointOf(event: PointerEvent): { x: number; y: number } | null {
  const rect = box.value?.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;
  return {
    x: clamp((event.clientX - rect.left) / rect.width),
    y: clamp((event.clientY - rect.top) / rect.height),
  };
}

function onPointerDown(event: PointerEvent): void {
  if (props.disabled) return;
  const point = pointOf(event);
  if (!point) return;
  drawing.value = true;
  start = point;
  try { box.value?.setPointerCapture(event.pointerId); } catch { /* noop */ }
  emit('update:modelValue', { x: point.x, y: point.y, width: 0.01, height: 0.01 });
}

function onPointerMove(event: PointerEvent): void {
  if (!drawing.value || props.disabled) return;
  const point = pointOf(event);
  if (!point) return;
  const x = Math.min(start.x, point.x);
  const y = Math.min(start.y, point.y);
  emit('update:modelValue', {
    x,
    y,
    width: Math.max(0.01, Math.min(1 - x, Math.abs(point.x - start.x))),
    height: Math.max(0.01, Math.min(1 - y, Math.abs(point.y - start.y))),
  });
}

function onPointerUp(event: PointerEvent): void {
  if (!drawing.value) return;
  drawing.value = false;
  try { box.value?.releasePointerCapture(event.pointerId); } catch { /* noop */ }
}

const rectStyle = computed(() => {
  const x = clamp(props.modelValue.x);
  const y = clamp(props.modelValue.y);
  const width = clamp(props.modelValue.width, 0.01, 1 - x);
  const height = clamp(props.modelValue.height, 0.01, 1 - y);
  return {
    left: `${x * 100}%`,
    top: `${y * 100}%`,
    width: `${width * 100}%`,
    height: `${height * 100}%`,
  };
});
</script>

<template>
  <div
    ref="box"
    class="drp"
    :class="{ 'is-disabled': disabled }"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
  >
    <img :src="src" alt="" draggable="false" />
    <div class="drp-rect" :style="rectStyle" />
  </div>
</template>

<style scoped>
.drp {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-bg);
  cursor: crosshair;
  touch-action: none;
  user-select: none;
}
.drp.is-disabled { cursor: not-allowed; opacity: .7; }
.drp img { display: block; width: 100%; height: auto; pointer-events: none; }
.drp-rect {
  position: absolute;
  box-sizing: border-box;
  border: 1.5px solid var(--color-surface);
  box-shadow: 0 0 0 9999px color-mix(in srgb, var(--color-text) 38%, transparent);
  pointer-events: none;
}
</style>
