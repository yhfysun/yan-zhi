<template>
  <section class="design-plan" :aria-label="`${title}视图`">
    <header class="plan-head">
      <div>
        <span>{{ floor === 'floor2' ? 'F2' : 'F1' }} · PLAN</span>
        <strong>{{ title }}</strong>
        <small>{{ rooms.length }} 个空间 · 1:100</small>
      </div>
      <div class="plan-zoom" role="group" aria-label="平面图缩放">
        <button type="button" title="缩小平面图" aria-label="缩小平面图" @click="zoomBy(-0.25)">
          <ZoomOut :size="15" />
        </button>
        <output aria-live="polite">{{ zoomPercent }}%</output>
        <button type="button" title="放大平面图" aria-label="放大平面图" @click="zoomBy(0.25)">
          <ZoomIn :size="15" />
        </button>
        <button type="button" title="适合窗口" aria-label="适合窗口" @click="resetView">
          <Maximize2 :size="14" />
        </button>
      </div>
    </header>

    <div
      ref="viewportRef"
      class="plan-viewport"
      tabindex="0"
      :class="{ 'is-zoomed': zoom > 1, 'is-dragging': dragging }"
      @wheel.prevent="onWheel"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @keydown="onKeyDown"
    >
      <div class="plan-grid" aria-hidden="true" />
      <div class="plan-transform" :style="transformStyle">
        <svg
          class="plan-sheet"
          viewBox="0 0 280 170"
          role="img"
          :aria-labelledby="`plan-title-${floor}`"
        >
          <title :id="`plan-title-${floor}`">{{ title }}</title>
          <rect class="plan-paper" x="4" y="4" width="272" height="162" />
          <rect class="plan-boundary" x="30" y="26" width="220" height="116" />

          <g
            v-for="room in rooms"
            :key="room.id"
            class="plan-room"
            :class="{ 'is-selected': room.roomId === selectedRoomId }"
            role="button"
            tabindex="0"
            :aria-label="`${room.label}，${room.area}`"
            @click="chooseRoom(room.roomId)"
            @keydown.enter.prevent="chooseRoom(room.roomId)"
            @keydown.space.prevent="chooseRoom(room.roomId)"
          >
            <rect
              class="plan-room-bg"
              :x="room.x"
              :y="room.y"
              :width="room.w"
              :height="room.h"
              rx="1"
            />
            <text
              class="plan-room-name"
              :x="room.x + room.w / 2"
              :y="room.y + room.h / 2 - 2"
              text-anchor="middle"
            >
              {{ room.label }}
            </text>
            <text
              class="plan-room-area"
              :x="room.x + room.w / 2"
              :y="room.y + room.h / 2 + 7"
              text-anchor="middle"
            >
              {{ room.area }}
            </text>
          </g>

          <g class="plan-openings" aria-hidden="true">
            <path d="M74 30v-4M74 30a4 4 0 0 1 4 4" />
            <path d="M170 84h4M174 84a4 4 0 0 1-4 4" />
            <path d="M112 54h-4M112 54a4 4 0 0 0-4 4" />
            <path d="M160 102h-4M160 102a4 4 0 0 0-4-4" />
          </g>

          <g class="plan-dimensions" aria-hidden="true">
            <path d="M30 150h220M30 147v6M250 147v6" />
            <text x="140" y="160" text-anchor="middle">13 600 mm</text>
            <path d="M18 26v116M15 26h6M15 142h6" />
            <text x="12" y="86" text-anchor="middle" transform="rotate(-90 12 86)">8 400 mm</text>
          </g>

          <text class="plan-meta" x="34" y="18">云栖 118㎡ 三居 · {{ title }}</text>
          <text class="plan-meta" x="250" y="18" text-anchor="end">演示图纸 · 非施工依据</text>
        </svg>
      </div>
      <div class="plan-focus-ring" aria-hidden="true" />
    </div>

    <footer class="plan-foot">
      <div class="plan-foot-copy">
        <span>基础模型源</span>
        <strong>{{ rooms.length }} 个房间边界 · 墙板与楼层</strong>
      </div>
      <span class="plan-axis">A1—A4 / B1—B3</span>
      <button type="button" class="plan-generate" @click="emit('create-model')">
        <Box :size="15" />
        生成基础 3D
      </button>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { Box, Maximize2, ZoomIn, ZoomOut } from 'lucide-vue-next';
import {
  planRoomsForFloor,
  type DesignFloor,
} from './designStudioModel';

const props = withDefaults(defineProps<{
  floor: DesignFloor;
  selectedRoomId?: string;
}>(), {
  selectedRoomId: 'living',
});

const emit = defineEmits<{
  (event: 'select-room', roomId: string): void;
  (event: 'create-model'): void;
}>();

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const viewportRef = ref<HTMLDivElement | null>(null);
const zoom = ref(1);
const pan = reactive({ x: 0, y: 0 });
const dragging = ref(false);
let dragStart: { x: number; y: number; panX: number; panY: number; moved: boolean } | null = null;
let suppressClick = false;

const rooms = computed(() => planRoomsForFloor(props.floor));
const title = computed(() => props.floor === 'floor2' ? '二层平面' : '一层平面');
const zoomPercent = computed(() => Math.round(zoom.value * 100));
const transformStyle = computed(() => ({
  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom.value})`,
}));

function clampPan(): void {
  const viewport = viewportRef.value;
  if (!viewport || zoom.value <= 1) {
    pan.x = 0;
    pan.y = 0;
    return;
  }
  const limitX = viewport.clientWidth * (zoom.value - 1) * 0.5;
  const limitY = viewport.clientHeight * (zoom.value - 1) * 0.5;
  pan.x = Math.max(-limitX, Math.min(limitX, pan.x));
  pan.y = Math.max(-limitY, Math.min(limitY, pan.y));
}

function setZoom(nextZoom: number): void {
  zoom.value = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
  clampPan();
}

function zoomBy(delta: number): void {
  setZoom(zoom.value + delta);
}

function resetView(): void {
  zoom.value = 1;
  pan.x = 0;
  pan.y = 0;
  viewportRef.value?.focus();
}

function onWheel(event: WheelEvent): void {
  zoomBy(event.deltaY > 0 ? -0.25 : 0.25);
}

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0 || zoom.value <= 1) return;
  dragging.value = true;
  dragStart = {
    x: event.clientX,
    y: event.clientY,
    panX: pan.x,
    panY: pan.y,
    moved: false,
  };
  viewportRef.value?.setPointerCapture(event.pointerId);
}

function onPointerMove(event: PointerEvent): void {
  if (!dragStart) return;
  const dx = event.clientX - dragStart.x;
  const dy = event.clientY - dragStart.y;
  dragStart.moved = dragStart.moved || Math.abs(dx) + Math.abs(dy) > 3;
  pan.x = dragStart.panX + dx;
  pan.y = dragStart.panY + dy;
  clampPan();
}

function onPointerUp(event: PointerEvent): void {
  if (!dragStart) return;
  suppressClick = dragStart.moved;
  dragStart = null;
  dragging.value = false;
  if (viewportRef.value?.hasPointerCapture(event.pointerId)) {
    viewportRef.value.releasePointerCapture(event.pointerId);
  }
}

function onKeyDown(event: KeyboardEvent): void {
  const panStep = event.shiftKey ? 48 : 20;
  if (event.key === '+' || event.key === '=') zoomBy(0.25);
  else if (event.key === '-') zoomBy(-0.25);
  else if (event.key === '0') resetView();
  else if (zoom.value > 1 && event.key === 'ArrowLeft') pan.x += panStep;
  else if (zoom.value > 1 && event.key === 'ArrowRight') pan.x -= panStep;
  else if (zoom.value > 1 && event.key === 'ArrowUp') pan.y += panStep;
  else if (zoom.value > 1 && event.key === 'ArrowDown') pan.y -= panStep;
  else return;
  event.preventDefault();
  clampPan();
}

function chooseRoom(roomId: string): void {
  if (suppressClick) {
    suppressClick = false;
    return;
  }
  emit('select-room', roomId);
}

watch(() => props.floor, resetView);

defineExpose({ resetView });
</script>

<style scoped>
.design-plan {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--color-text);
  background: var(--color-surface);
}

.plan-head,
.plan-foot {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  background: color-mix(in srgb, var(--color-surface) 94%, transparent);
}

.plan-head {
  justify-content: space-between;
  border-bottom: 1px solid var(--color-border);
}

.plan-head > div:first-child {
  min-width: 0;
}

.plan-head span,
.plan-head strong,
.plan-head small {
  display: block;
}

.plan-head span {
  color: var(--color-primary);
  font-family: var(--font-mono);
  font-size: 9px;
}

.plan-head strong {
  margin-top: 1px;
  font-size: var(--font-size-sm);
}

.plan-head small {
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.plan-zoom {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.plan-zoom button {
  width: 27px;
  height: 27px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
  cursor: pointer;
}

.plan-zoom button:hover,
.plan-zoom button:focus-visible {
  color: var(--color-primary);
  background: var(--color-surface);
  outline: none;
}

.plan-zoom output {
  min-width: 42px;
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 9px;
  text-align: center;
}

.plan-viewport {
  position: relative;
  min-height: 0;
  flex: 1;
  overflow: hidden;
  touch-action: none;
  background-color: color-mix(in srgb, var(--color-bg) 84%, white);
  outline: none;
}

.plan-viewport:focus-visible {
  box-shadow: inset 0 0 0 2px var(--color-primary-ring);
}

.plan-grid {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image:
    linear-gradient(color-mix(in srgb, var(--color-border) 55%, transparent) 1px, transparent 1px),
    linear-gradient(90deg, color-mix(in srgb, var(--color-border) 55%, transparent) 1px, transparent 1px);
  background-size: 24px 24px;
}

.plan-transform {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  transform-origin: center;
  transition: transform 120ms var(--ease-standard);
  will-change: transform;
}

.is-dragging .plan-transform {
  transition: none;
}

.plan-sheet {
  width: min(84%, 980px);
  max-height: calc(100% - 42px);
  overflow: visible;
  filter: drop-shadow(0 12px 24px color-mix(in srgb, var(--color-text) 12%, transparent));
}

.plan-paper {
  fill: var(--color-surface);
}

.plan-boundary {
  fill: color-mix(in srgb, var(--color-bg) 72%, white);
  stroke: var(--color-text-secondary);
  stroke-width: 1.2;
}

.plan-room-bg {
  fill: color-mix(in srgb, var(--color-surface) 86%, var(--color-primary-soft));
  stroke: var(--color-text-secondary);
  stroke-width: 0.8;
  transition: fill 120ms var(--ease-standard);
}

.plan-room {
  cursor: pointer;
  outline: none;
}

.plan-room:hover .plan-room-bg,
.plan-room:focus-visible .plan-room-bg {
  fill: color-mix(in srgb, var(--color-primary-soft) 76%, white);
  stroke: var(--color-primary);
}

.plan-room.is-selected .plan-room-bg {
  fill: color-mix(in srgb, var(--color-primary-soft) 88%, white);
  stroke: var(--color-primary);
  stroke-width: 1.2;
}

.plan-room-name {
  fill: var(--color-text);
  font-family: var(--font-body);
  font-size: 6.5px;
  font-weight: 600;
  pointer-events: none;
}

.plan-room-area {
  fill: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 4.6px;
  pointer-events: none;
}

.plan-openings {
  fill: none;
  stroke: var(--color-text-tertiary);
  stroke-width: 0.7;
}

.plan-dimensions {
  fill: none;
  stroke: var(--color-text-tertiary);
  stroke-width: 0.55;
}

.plan-dimensions text,
.plan-meta {
  fill: var(--color-text-tertiary);
  stroke: none;
  font-family: var(--font-mono);
  font-size: 5px;
}

.plan-meta {
  font-size: 5.5px;
}

.plan-focus-ring {
  position: absolute;
  inset: var(--space-2);
  pointer-events: none;
  border: 1px solid color-mix(in srgb, var(--color-border) 76%, transparent);
  border-radius: var(--radius-sm);
}

.plan-viewport.is-zoomed {
  cursor: grab;
}

.plan-viewport.is-dragging {
  cursor: grabbing;
}

.plan-foot {
  min-height: 56px;
  border-top: 1px solid var(--color-border);
}

.plan-foot-copy {
  min-width: 0;
  flex: 1;
}

.plan-foot-copy span,
.plan-foot-copy strong {
  display: block;
}

.plan-foot-copy span {
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.plan-foot-copy strong {
  margin-top: 2px;
  overflow: hidden;
  font-size: var(--font-size-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.plan-axis {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 9px;
}

.plan-generate {
  min-height: 34px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 13px;
  border: 1px solid var(--color-primary);
  border-radius: var(--radius-sm);
  color: var(--viz-on-solid);
  background: var(--color-primary);
  font-size: var(--font-size-xs);
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}

.plan-generate:hover,
.plan-generate:focus-visible {
  background: var(--color-primary-dark);
  outline: 2px solid var(--color-primary-ring);
  outline-offset: 2px;
}

@media (max-width: 820px) {
  .plan-sheet {
    width: min(92%, 720px);
  }
}

@media (max-width: 560px) {
  .plan-head,
  .plan-foot {
    padding: var(--space-2);
  }

  .plan-head small,
  .plan-axis {
    display: none;
  }

  .plan-foot-copy strong {
    font-size: 10px;
  }

  .plan-generate {
    padding: 0 10px;
  }
}
</style>
