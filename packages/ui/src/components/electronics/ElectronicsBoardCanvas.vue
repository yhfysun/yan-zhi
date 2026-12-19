<template>
  <svg
    ref="svgRef"
    class="ebc-svg"
    :viewBox="`-8 -8 ${project.widthMm + 16} ${project.heightMm + 16}`"
    preserveAspectRatio="xMidYMid meet"
    aria-label="PCB 板布局"
    @pointermove="onPointerMove"
    @pointerup="stopDrag"
    @pointercancel="stopDrag"
  >
    <defs>
      <pattern id="ebc-grid" width="5" height="5" patternUnits="userSpaceOnUse">
        <path d="M 5 0 L 0 0 0 5" fill="none" stroke="currentColor" stroke-width="0.12" opacity="0.16" />
      </pattern>
      <pattern id="ebc-keepout" width="2" height="2" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line x1="0" y1="0" x2="0" y2="2" stroke="#d25a3c" stroke-width="0.45" opacity="0.52" />
      </pattern>
      <filter id="ebc-shadow" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0.3" dy="0.5" stdDeviation="0.5" flood-color="#172a33" flood-opacity="0.14" />
      </filter>
    </defs>

    <rect x="-8" y="-8" :width="project.widthMm + 16" :height="project.heightMm + 16" rx="3" class="ebc-backdrop" />
    <rect x="0" y="0" :width="project.widthMm" :height="project.heightMm" fill="url(#ebc-grid)" class="ebc-grid" />
    <rect x="0" y="0" :width="project.widthMm" :height="project.heightMm" rx="2.2" class="ebc-board" />
    <text x="2" y="-2.8" class="ebc-axis">0,0 mm</text>
    <text :x="project.widthMm - 1" :y="project.heightMm + 4.4" text-anchor="end" class="ebc-axis">{{ project.widthMm }} × {{ project.heightMm }} mm</text>

    <g v-if="showTraces">
      <template v-for="net in project.nets" :key="net.id">
        <path
          v-for="(path, index) in routeNetwork(net)"
          :key="`${net.id}-${index}`"
          :d="pathToD(path)"
          class="ebc-trace"
          :style="{ stroke: net.color }"
        />
      </template>
    </g>

    <g v-for="part in project.parts" :key="part.id">
      <rect
        v-if="part.keepout"
        :x="keepoutBox(part).x"
        :y="keepoutBox(part).y"
        :width="keepoutBox(part).w"
        :height="keepoutBox(part).h"
        fill="url(#ebc-keepout)"
        class="ebc-keepout"
      />
      <g
        class="ebc-part"
        :class="{
          selected: selectedId === part.id,
          compact: part.w < 12 || part.h < 11,
          [`is-${part.kind}`]: true,
        }"
        :transform="`translate(${part.x} ${part.y})`"
        @pointerdown.stop="startDrag($event, part)"
        @click.stop="emit('select', part.id)"
      >
        <title>{{ part.ref }} · {{ part.name }}（拖动调整位置）</title>
        <rect :width="part.w" :height="part.h" rx="1.3" class="ebc-part-body" filter="url(#ebc-shadow)" />
        <text x="1.8" y="4" class="ebc-ref">{{ part.ref }}</text>
        <text :x="part.w - 1.8" y="4" text-anchor="end" class="ebc-kind">{{ shortKind(part.kind) }}</text>
        <text :x="part.w / 2" :y="part.h / 2 + 2.7" text-anchor="middle" class="ebc-part-name">{{ compactName(part.name) }}</text>
        <g v-for="pin in part.pins" :key="pin.id" :transform="`translate(${pin.x} ${pin.y})`">
          <circle r="1.25" class="ebc-pin" :class="{ isolation: pin.isolation }" />
          <circle r="0.48" class="ebc-pin-hole" />
          <text y="-2" text-anchor="middle" class="ebc-pin-label">{{ pin.label }}</text>
        </g>
      </g>
    </g>
  </svg>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import {
  routeBoardNet,
  type BoardNet,
  type BoardPart,
  type BoardProject,
} from './electronicsStudioModel';

const props = withDefaults(defineProps<{
  project: BoardProject;
  selectedId?: string;
  showTraces?: boolean;
}>(), {
  selectedId: '',
  showTraces: true,
});

const emit = defineEmits<{
  select: [id: string];
  move: [payload: { id: string; x: number; y: number }];
}>();

const svgRef = ref<SVGSVGElement | null>(null);
let drag: { id: string; offsetX: number; offsetY: number } | null = null;

function routeNetwork(net: BoardNet) {
  return routeBoardNet(props.project, net);
}

function pathToD(points: Array<{ x: number; y: number }>): string {
  return points.map((point, index) => `${index ? 'L' : 'M'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ');
}

function keepoutBox(part: BoardPart) {
  const k = part.keepout!;
  if (k.side === 'right') return { x: part.x + part.w, y: part.y, w: k.depth, h: part.h };
  if (k.side === 'left') return { x: part.x - k.depth, y: part.y, w: k.depth, h: part.h };
  if (k.side === 'top') return { x: part.x, y: part.y - k.depth, w: part.w, h: k.depth };
  return { x: part.x, y: part.y + part.h, w: part.w, h: k.depth };
}

function shortKind(kind: BoardPart['kind']): string {
  if (kind === 'mcu') return 'MCU';
  if (kind === 'power') return 'PWR';
  if (kind === 'relay') return 'RELAY';
  if (kind === 'driver') return 'DRV';
  if (kind === 'button') return 'BTN';
  if (kind === 'led') return 'LED';
  if (kind === 'resistor') return 'RC';
  if (kind === 'sensor') return 'SENS';
  return 'HDR';
}

function compactName(name: string): string {
  if (name.length <= 8) return name;
  return `${name.slice(0, 7)}…`;
}

function pointerInBoard(event: PointerEvent): { x: number; y: number } | null {
  const svg = svgRef.value;
  if (!svg || typeof svg.createSVGPoint !== 'function' || typeof svg.getScreenCTM !== 'function') return null;
  const matrix = svg.getScreenCTM();
  if (!matrix) return null;
  const point = svg.createSVGPoint();
  point.x = event.clientX;
  point.y = event.clientY;
  const local = point.matrixTransform(matrix.inverse());
  return { x: local.x, y: local.y };
}

function startDrag(event: PointerEvent, part: BoardPart): void {
  const point = pointerInBoard(event);
  if (!point) return;
  drag = { id: part.id, offsetX: point.x - part.x, offsetY: point.y - part.y };
  (event.currentTarget as Element | null)?.setPointerCapture?.(event.pointerId);
  emit('select', part.id);
}

function onPointerMove(event: PointerEvent): void {
  if (!drag) return;
  const point = pointerInBoard(event);
  const part = props.project.parts.find((item) => item.id === drag!.id);
  if (!point || !part) return;
  const x = Math.max(0, Math.min(props.project.widthMm - part.w, Math.round((point.x - drag.offsetX) * 2) / 2));
  const y = Math.max(0, Math.min(props.project.heightMm - part.h, Math.round((point.y - drag.offsetY) * 2) / 2));
  emit('move', { id: part.id, x, y });
}

function stopDrag(): void {
  drag = null;
}
</script>

<style scoped>
.ebc-svg {
  width: 100%;
  height: 100%;
  display: block;
  color: #56707c;
  touch-action: none;
  user-select: none;
}

.ebc-backdrop {
  fill: color-mix(in srgb, var(--color-surface) 70%, #dfe9ec 30%);
}

.ebc-grid {
  color: #54707d;
}

.ebc-board {
  fill: #174b3f;
  stroke: #0c3229;
  stroke-width: 0.45;
}

.ebc-axis {
  fill: #6a808b;
  font-family: var(--font-mono);
  font-size: 2.3px;
}

.ebc-trace {
  fill: none;
  stroke-width: 0.42;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.86;
}

.ebc-keepout {
  stroke: #d25a3c;
  stroke-width: 0.25;
  stroke-dasharray: 1.1 0.8;
}

.ebc-part {
  cursor: grab;
}

.ebc-part:active {
  cursor: grabbing;
}

.ebc-part-body {
  fill: #e7eef0;
  stroke: #7d929a;
  stroke-width: 0.3;
}

.ebc-part.is-mcu .ebc-part-body { fill: #dce8ed; stroke: #4f7890; }
.ebc-part.is-relay .ebc-part-body { fill: #f0e2d7; stroke: #b56d3f; }
.ebc-part.is-power .ebc-part-body { fill: #f0dcd7; stroke: #b85a48; }
.ebc-part.is-driver .ebc-part-body { fill: #e4ddcf; stroke: #967744; }
.ebc-part.selected .ebc-part-body {
  stroke: #2f9b82;
  stroke-width: 0.75;
}

.ebc-ref {
  fill: #1e343c;
  font-family: var(--font-mono);
  font-size: 2.25px;
  font-weight: 700;
}

.ebc-kind {
  fill: #72868e;
  font-family: var(--font-mono);
  font-size: 1.7px;
}

.ebc-part-name {
  fill: #40565f;
  font-size: 2.05px;
  pointer-events: none;
}

.ebc-part.compact .ebc-part-name {
  font-size: 1.72px;
}

.ebc-pin {
  fill: #f3ede0;
  stroke: #8c6e3e;
  stroke-width: 0.22;
}

.ebc-pin.isolation {
  fill: #f5d2c6;
  stroke: #b54f38;
}

.ebc-pin-hole {
  fill: #27343a;
}

.ebc-pin-label {
  fill: #596a70;
  font-family: var(--font-mono);
  font-size: 1.35px;
  pointer-events: none;
  transition: opacity 120ms ease;
}

.ebc-part.compact:not(.selected) .ebc-pin-label {
  opacity: 0;
}
</style>
