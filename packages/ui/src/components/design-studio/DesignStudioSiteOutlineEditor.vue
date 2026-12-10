<template>
  <section class="ds-outline-editor" aria-label="基地轮廓编辑">
    <header>
      <span>BASE OUTLINE</span>
      <strong>{{ site.outline ? `${points.length} 个顶点` : '矩形基地' }}</strong>
    </header>
    <svg
      ref="svgRef"
      :viewBox="viewBox"
      role="img"
      aria-label="基地轮廓顶点编辑"
      @pointerdown.self="selectedIndex = -1"
    >
      <polygon
        :points="polygonPoints"
        fill="color-mix(in srgb, var(--color-primary-soft) 45%, var(--color-bg))"
        stroke="var(--color-primary)"
        stroke-width="60"
      />
      <circle
        v-for="(point, index) in points"
        :key="index"
        :cx="point.x"
        :cy="point.y"
        :r="selectedIndex === index ? 260 : 200"
        :fill="selectedIndex === index ? 'var(--color-primary)' : 'var(--color-surface)'"
        stroke="var(--color-primary)"
        stroke-width="70"
        tabindex="0"
        role="button"
        :aria-label="`顶点 ${index + 1}，可用方向键微调`"
        @pointerdown.stop="startDrag(index, $event)"
        @keydown.stop="nudgePoint(index, $event)"
      />
    </svg>
    <div class="ds-outline-actions">
      <button type="button" title="重置为矩形基地" @click="resetRectangle">
        <RotateCcw :size="12" />矩形
      </button>
      <button type="button" title="在最长边添加顶点" @click="addVertex">
        <Plus :size="12" />加顶点
      </button>
      <button
        type="button"
        title="删除选中顶点"
        :disabled="selectedIndex < 0 || points.length <= 3"
        @click="removeSelected"
      >
        <Trash2 :size="12" />删顶点
      </button>
    </div>
    <small v-if="message" :class="{ warning: messageIsError }" role="status">{{ message }}</small>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { Plus, RotateCcw, Trash2 } from 'lucide-vue-next';
import type { SitePoint } from '@yan-zhi/shared';
import { designSiteState, setDesignSiteOutline } from './designStudioSiteStore';

const emit = defineEmits<{
  (event: 'before-change'): void;
  (event: 'changed'): void;
}>();

const site = designSiteState();
const svgRef = ref<SVGSVGElement | null>(null);
const selectedIndex = ref(-1);
const message = ref('');
const messageIsError = ref(false);
let drag: { index: number; points: SitePoint[] } | null = null;

const points = computed<SitePoint[]>(() => site.outline?.length
  ? site.outline
  : [
      { x: 0, y: 0 },
      { x: site.plotWidthMm, y: 0 },
      { x: site.plotWidthMm, y: site.plotDepthMm },
      { x: 0, y: site.plotDepthMm },
    ]);

const polygonPoints = computed(() => points.value.map((point) => `${point.x},${point.y}`).join(' '));
const viewBox = computed(() => {
  const pad = Math.max(800, Math.round(Math.max(site.plotWidthMm, site.plotDepthMm) * 0.08));
  return `${-pad} ${-pad} ${site.plotWidthMm + pad * 2} ${site.plotDepthMm + pad * 2}`;
});

function commit(pointsValue: SitePoint[], text: string): void {
  setDesignSiteOutline(pointsValue);
  message.value = text;
  messageIsError.value = false;
  emit('changed');
}

function pointFromEvent(event: PointerEvent): SitePoint {
  const svg = svgRef.value;
  if (!svg) return { x: 0, y: 0 };
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
  return { x: Math.round(point.x), y: Math.round(point.y) };
}

function startDrag(index: number, event: PointerEvent): void {
  selectedIndex.value = index;
  emit('before-change');
  drag = { index, points: points.value.map((point) => ({ ...point })) };
  window.addEventListener('pointermove', movePoint);
  window.addEventListener('pointerup', finishDrag, { once: true });
}

function movePoint(event: PointerEvent): void {
  if (!drag) return;
  const next = drag.points.map((point) => ({ ...point }));
  next[drag.index] = pointFromEvent(event);
  setDesignSiteOutline(next);
}

function finishDrag(): void {
  window.removeEventListener('pointermove', movePoint);
  if (!drag) return;
  drag = null;
  emit('changed');
}

function addVertex(): void {
  emit('before-change');
  const source = points.value;
  let longest = 0;
  let insertAt = 1;
  for (let index = 0; index < source.length; index += 1) {
    const next = source[(index + 1) % source.length];
    const length = Math.hypot(next.x - source[index].x, next.y - source[index].y);
    if (length > longest) {
      longest = length;
      insertAt = index + 1;
    }
  }
  const a = source[insertAt - 1];
  const b = source[insertAt % source.length];
  const midpoint = { x: Math.round((a.x + b.x) / 2), y: Math.round((a.y + b.y) / 2) };
  const next = [...source.slice(0, insertAt), midpoint, ...source.slice(insertAt)];
  selectedIndex.value = insertAt;
  commit(next, '已添加轮廓顶点');
}

function removeSelected(): void {
  if (selectedIndex.value < 0 || points.value.length <= 3) {
    message.value = '基地轮廓至少保留 3 个顶点';
    messageIsError.value = true;
    return;
  }
  emit('before-change');
  const next = points.value.filter((_, index) => index !== selectedIndex.value);
  selectedIndex.value = -1;
  commit(next, '已删除轮廓顶点');
}

function resetRectangle(): void {
  emit('before-change');
  selectedIndex.value = -1;
  setDesignSiteOutline(null);
  message.value = '已恢复矩形基地';
  messageIsError.value = false;
  emit('changed');
}

function nudgePoint(index: number, event: KeyboardEvent): void {
  const delta = event.shiftKey ? 500 : 100;
  const direction = event.key === 'ArrowLeft' ? [-delta, 0]
    : event.key === 'ArrowRight' ? [delta, 0]
      : event.key === 'ArrowUp' ? [0, -delta]
        : event.key === 'ArrowDown' ? [0, delta]
          : null;
  if (!direction) return;
  event.preventDefault();
  const next = points.value.map((point) => ({ ...point }));
  next[index] = { x: next[index].x + direction[0], y: next[index].y + direction[1] };
  emit('before-change');
  selectedIndex.value = index;
  commit(next, '已微调轮廓顶点');
}
</script>

<style scoped>
.ds-outline-editor {
  margin-top: var(--space-2);
  padding-top: var(--space-2);
  border-top: 1px solid var(--color-border);
}

.ds-outline-editor > header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.ds-outline-editor > header span {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 8px;
}

.ds-outline-editor > header strong {
  color: var(--color-text-secondary);
  font-size: 9px;
}

.ds-outline-editor svg {
  width: 100%;
  height: 150px;
  display: block;
  margin-top: 5px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: var(--color-bg);
  touch-action: none;
}

.ds-outline-editor circle {
  cursor: grab;
  outline: none;
}

.ds-outline-editor circle:active {
  cursor: grabbing;
}

.ds-outline-editor circle:focus-visible {
  filter: drop-shadow(0 0 5px var(--color-primary));
}

.ds-outline-actions {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  margin-top: 5px;
}

.ds-outline-actions button {
  min-height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 0 4px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: var(--color-surface);
  font-size: 8px;
  cursor: pointer;
}

.ds-outline-actions button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ds-outline-editor > small {
  display: block;
  margin-top: 5px;
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.ds-outline-editor > small.warning {
  color: var(--color-error, #b00020);
}
</style>
