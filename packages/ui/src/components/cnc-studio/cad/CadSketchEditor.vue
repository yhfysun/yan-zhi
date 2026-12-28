<template>
  <div class="sketch-backdrop" role="dialog" aria-modal="true" aria-label="二维草图编辑">
    <section class="sketch-dialog">
      <header class="sketch-head">
        <div>
          <span>草图平面 {{ plane }}</span>
          <strong>{{ profileLabel }}</strong>
          <small>单位 mm</small>
        </div>
        <div class="sketch-actions">
          <button type="button" @click="cancel">取消</button>
          <button type="button" class="primary" @click="apply">完成草图</button>
        </div>
      </header>

      <div class="sketch-canvas-wrap">
        <svg
          ref="svg"
          class="sketch-canvas"
          viewBox="-120 -90 240 180"
          preserveAspectRatio="xMidYMid meet"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp"
        >
          <g class="sketch-grid">
            <line
              v-for="x in gridLines"
              :key="`x-${x}`"
              :x1="x"
              :x2="x"
              y1="-90"
              y2="90"
              :class="{ major: x % 50 === 0 }"
            />
            <line
              v-for="y in gridLines"
              :key="`y-${y}`"
              x1="-120"
              x2="120"
              :y1="-y"
              :y2="-y"
              :class="{ major: y % 50 === 0 }"
            />
            <line class="axis-x" x1="-120" x2="120" y1="0" y2="0" />
            <line class="axis-y" x1="0" x2="0" y1="-90" y2="90" />
          </g>

          <g v-if="draft.kind === 'rectangle'">
            <rect
              class="sketch-shape"
              :x="draft.center[0] - draft.widthMm / 2"
              :y="-draft.center[1] - draft.heightMm / 2"
              :width="draft.widthMm"
              :height="draft.heightMm"
              :rx="Math.min(draft.cornerRadiusMm, draft.widthMm / 2, draft.heightMm / 2)"
              @pointerdown="startRectangleMove"
            />
            <g
              v-for="corner in rectangleCorners"
              :key="corner.key"
              class="sketch-handle"
              :transform="`translate(${corner.x} ${-corner.y})`"
              @pointerdown="startRectangleResize"
            >
              <circle r="3.2" />
            </g>
            <text
              class="sketch-dimension"
              :x="draft.center[0]"
              :y="-draft.center[1] - draft.heightMm / 2 - 5"
              text-anchor="middle"
            >
              {{ draft.widthMm.toFixed(1) }} × {{ draft.heightMm.toFixed(1) }} mm
            </text>
          </g>

          <g v-else-if="draft.kind === 'circle'">
            <circle
              class="sketch-shape"
              :cx="draft.center[0]"
              :cy="-draft.center[1]"
              :r="draft.radiusMm"
              @pointerdown="startCircleMove"
            />
            <g
              class="sketch-handle"
              :transform="`translate(${draft.center[0] + draft.radiusMm} ${-draft.center[1]})`"
              @pointerdown="startCircleResize"
            >
              <circle r="3.2" />
            </g>
            <circle
              class="sketch-center"
              :cx="draft.center[0]"
              :cy="-draft.center[1]"
              r="2"
            />
            <text
              class="sketch-dimension"
              :x="draft.center[0]"
              :y="-draft.center[1] - draft.radiusMm - 5"
              text-anchor="middle"
            >
              Ø{{ (draft.radiusMm * 2).toFixed(1) }} mm
            </text>
          </g>

          <g v-else>
            <polygon
              class="sketch-shape"
              :points="polygonPoints"
              @pointerdown="startPolygonMove"
            />
            <g
              v-for="(point, index) in draft.points"
              :key="index"
              class="sketch-handle"
              :transform="`translate(${point[0]} ${-point[1]})`"
              @pointerdown="startPolygonPoint($event, index)"
            >
              <circle r="3.2" />
            </g>
            <text
              class="sketch-dimension"
              :x="polygonBounds.centerX"
              :y="-polygonBounds.maxY - 5"
              text-anchor="middle"
            >
              {{ draft.points.length }} 点闭合轮廓
            </text>
          </g>
        </svg>

        <div class="sketch-help">
          <span>X {{ cursorMm[0].toFixed(1) }}</span>
          <i />
          <span>Y {{ cursorMm[1].toFixed(1) }} mm</span>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  ref,
  watch,
} from 'vue';
import type {
  CadExtrudeProfile,
  CadPlane,
} from './cadDocument';

const props = defineProps<{
  profile: CadExtrudeProfile;
  plane: CadPlane;
}>();

const emit = defineEmits<{
  'update:profile': [profile: CadExtrudeProfile];
  close: [];
}>();

const svg = ref<SVGSVGElement | null>(null);
const cloneProfile = (profile: CadExtrudeProfile): CadExtrudeProfile => (
  JSON.parse(JSON.stringify(profile)) as CadExtrudeProfile
);
const initial = ref(cloneProfile(props.profile));
const draft = ref(cloneProfile(props.profile));
const cursorMm = ref<[number, number]>([0, 0]);
const gridLines = Array.from({ length: 25 }, (_, index) => -120 + index * 10);

const profileLabel = computed(() => {
  if (props.profile.kind === 'circle') return '圆形轮廓';
  if (props.profile.kind === 'polygon') return '多边形轮廓';
  return '矩形轮廓';
});

type DragState =
  | {
      kind: 'rect-move' | 'circle-move' | 'polygon-move';
      pointerId: number;
      start: [number, number];
      center: [number, number];
    }
  | {
      kind: 'rect-resize' | 'circle-resize' | 'polygon-point';
      pointerId: number;
      index?: number;
    };

let drag: DragState | null = null;

const rectangleCorners = computed(() => {
  if (draft.value.kind !== 'rectangle') return [];
  const x = draft.value.center[0];
  const y = draft.value.center[1];
  const halfW = draft.value.widthMm / 2;
  const halfH = draft.value.heightMm / 2;
  return [
    { key: 'tl', x: x - halfW, y: y + halfH },
    { key: 'tr', x: x + halfW, y: y + halfH },
    { key: 'br', x: x + halfW, y: y - halfH },
    { key: 'bl', x: x - halfW, y: y - halfH },
  ];
});

const polygonPoints = computed(() => {
  if (draft.value.kind !== 'polygon') return '';
  return draft.value.points.map((point) => `${point[0]},${-point[1]}`).join(' ');
});

const polygonBounds = computed(() => {
  if (draft.value.kind !== 'polygon') {
    return { centerX: 0, maxY: 0 };
  }
  const xs = draft.value.points.map((point) => point[0]);
  const ys = draft.value.points.map((point) => point[1]);
  return {
    centerX: (Math.min(...xs) + Math.max(...xs)) / 2,
    maxY: Math.max(...ys),
  };
});

function snap(value: number): number {
  return Math.round(value * 2) / 2;
}

function pointerMm(event: PointerEvent): [number, number] {
  const element = svg.value;
  if (!element) return [0, 0];
  const point = element.createSVGPoint();
  point.x = event.clientX;
  point.y = event.clientY;
  const matrix = element.getScreenCTM();
  if (!matrix) return [0, 0];
  const local = point.matrixTransform(matrix.inverse());
  if (event.ctrlKey || event.metaKey) return [local.x, -local.y];
  return [snap(local.x), snap(-local.y)];
}

function capture(event: PointerEvent): void {
  svg.value?.setPointerCapture(event.pointerId);
  event.preventDefault();
}

function startRectangleMove(event: PointerEvent): void {
  if (draft.value.kind !== 'rectangle') return;
  capture(event);
  drag = {
    kind: 'rect-move',
    pointerId: event.pointerId,
    start: pointerMm(event),
    center: [...draft.value.center],
  };
}

function startCircleMove(event: PointerEvent): void {
  if (draft.value.kind !== 'circle') return;
  capture(event);
  drag = {
    kind: 'circle-move',
    pointerId: event.pointerId,
    start: pointerMm(event),
    center: [...draft.value.center],
  };
}

function startPolygonMove(event: PointerEvent): void {
  if (draft.value.kind !== 'polygon') return;
  capture(event);
  drag = {
    kind: 'polygon-move',
    pointerId: event.pointerId,
    start: pointerMm(event),
    center: [
      polygonBounds.value.centerX,
      polygonBounds.value.maxY,
    ],
  };
}

function startRectangleResize(event: PointerEvent): void {
  capture(event);
  drag = {
    kind: 'rect-resize',
    pointerId: event.pointerId,
  };
}

function startCircleResize(event: PointerEvent): void {
  capture(event);
  drag = {
    kind: 'circle-resize',
    pointerId: event.pointerId,
  };
}

function startPolygonPoint(event: PointerEvent, index: number): void {
  capture(event);
  drag = {
    kind: 'polygon-point',
    pointerId: event.pointerId,
    index,
  };
}

function onPointerMove(event: PointerEvent): void {
  cursorMm.value = pointerMm(event);
  if (!drag || drag.pointerId !== event.pointerId) return;
  const point = pointerMm(event);
  if (drag.kind === 'rect-move' && draft.value.kind === 'rectangle') {
    draft.value = {
      ...draft.value,
      center: [
        snap(drag.center[0] + point[0] - drag.start[0]),
        snap(drag.center[1] + point[1] - drag.start[1]),
      ],
    };
    return;
  }
  if (drag.kind === 'circle-move' && draft.value.kind === 'circle') {
    draft.value = {
      ...draft.value,
      center: [
        snap(drag.center[0] + point[0] - drag.start[0]),
        snap(drag.center[1] + point[1] - drag.start[1]),
      ],
    };
    return;
  }
  if (drag.kind === 'polygon-move' && draft.value.kind === 'polygon') {
    const dx = point[0] - drag.start[0];
    const dy = point[1] - drag.start[1];
    draft.value = {
      ...draft.value,
      points: draft.value.points.map(([x, y]) => [snap(x + dx), snap(y + dy)]),
    };
    return;
  }
  if (drag.kind === 'rect-resize' && draft.value.kind === 'rectangle') {
    const width = Math.max(1, snap(Math.abs(point[0] - draft.value.center[0]) * 2));
    const height = Math.max(1, snap(Math.abs(point[1] - draft.value.center[1]) * 2));
    draft.value = {
      ...draft.value,
      widthMm: width,
      heightMm: height,
      cornerRadiusMm: Math.min(draft.value.cornerRadiusMm, width / 2, height / 2),
    };
    return;
  }
  if (drag.kind === 'circle-resize' && draft.value.kind === 'circle') {
    draft.value = {
      ...draft.value,
      radiusMm: Math.max(
        0.5,
        snap(Math.hypot(
          point[0] - draft.value.center[0],
          point[1] - draft.value.center[1],
        )),
      ),
    };
    return;
  }
  if (
    drag.kind === 'polygon-point'
    && draft.value.kind === 'polygon'
    && drag.index !== undefined
  ) {
    const points = draft.value.points.map((value) => [...value] as [number, number]);
    points[drag.index] = point;
    draft.value = { ...draft.value, points };
  }
}

function onPointerUp(event: PointerEvent): void {
  if (!drag || drag.pointerId !== event.pointerId) return;
  try {
    svg.value?.releasePointerCapture(event.pointerId);
  } catch {
    // ignore
  }
  drag = null;
  emit('update:profile', cloneProfile(draft.value));
}

function cancel(): void {
  emit('update:profile', cloneProfile(initial.value));
  emit('close');
}

function apply(): void {
  emit('update:profile', cloneProfile(draft.value));
  emit('close');
}

function nudge(dx: number, dy: number): void {
  if (draft.value.kind === 'polygon') {
    draft.value = {
      ...draft.value,
      points: draft.value.points.map(([x, y]) => [snap(x + dx), snap(y + dy)]),
    };
  } else {
    draft.value = {
      ...draft.value,
      center: [
        snap(draft.value.center[0] + dx),
        snap(draft.value.center[1] + dy),
      ],
    };
  }
  emit('update:profile', cloneProfile(draft.value));
}

defineExpose({ apply, cancel });

function onKeydown(event: KeyboardEvent): void {
  const target = event.target as HTMLElement | null;
  const typing = target?.tagName === 'INPUT'
    || target?.tagName === 'SELECT'
    || target?.tagName === 'TEXTAREA';
  if (event.key === 'Escape') {
    event.preventDefault();
    cancel();
    return;
  }
  if (event.key === 'Enter' && !typing) {
    event.preventDefault();
    apply();
    return;
  }
  if (typing || !event.key.startsWith('Arrow')) return;
  event.preventDefault();
  const step = event.shiftKey ? 1 : 0.5;
  if (event.key === 'ArrowLeft') nudge(-step, 0);
  else if (event.key === 'ArrowRight') nudge(step, 0);
  else if (event.key === 'ArrowUp') nudge(0, step);
  else if (event.key === 'ArrowDown') nudge(0, -step);
}

watch(
  () => props.profile,
  (profile) => {
    initial.value = cloneProfile(profile);
    draft.value = cloneProfile(profile);
  },
  { deep: true },
);

window.addEventListener('keydown', onKeydown);
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<style scoped>
.sketch-backdrop {
  position: absolute;
  inset: 0;
  z-index: 30;
  display: grid;
  place-items: center;
  padding: 24px;
  background: color-mix(in srgb, #0c1318 38%, transparent);
  backdrop-filter: blur(3px);
}

.sketch-dialog {
  width: min(760px, 100%);
  max-height: 100%;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
  box-shadow: var(--shadow-2);
}

.sketch-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 13px 15px;
  border-bottom: 1px solid var(--color-border);
}

.sketch-head span,
.sketch-head strong,
.sketch-head small { display: block; }
.sketch-head span { color: var(--color-primary); font-size: 9px; font-weight: 800; }
.sketch-head strong { margin-top: 2px; font-size: 13px; }
.sketch-head small { margin-top: 2px; color: var(--color-text-tertiary); font-size: 9px; }

.sketch-actions { display: flex; gap: 6px; }
.sketch-actions button {
  height: 31px;
  padding: 0 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font-size: 10px;
}
.sketch-actions button.primary {
  color: #fff;
  border-color: var(--color-primary);
  background: var(--color-primary);
}

.sketch-canvas-wrap {
  position: relative;
  min-height: 420px;
  background:
    radial-gradient(circle at 50% 40%, color-mix(in srgb, var(--color-surface) 82%, #87a0ad 18%), transparent 62%),
    var(--color-bg);
}

.sketch-canvas {
  width: 100%;
  height: 100%;
  min-height: 420px;
  display: block;
  touch-action: none;
}

.sketch-grid line { stroke: color-mix(in srgb, var(--color-border) 55%, transparent); stroke-width: 0.35; }
.sketch-grid line.major { stroke: color-mix(in srgb, var(--color-text-tertiary) 42%, transparent); stroke-width: 0.6; }
.sketch-grid .axis-x,
.sketch-grid .axis-y { stroke: color-mix(in srgb, var(--color-primary) 52%, transparent); stroke-width: 0.8; }

.sketch-shape {
  fill: color-mix(in srgb, var(--color-primary) 13%, transparent);
  stroke: var(--color-primary);
  stroke-width: 1.4;
  cursor: move;
}

.sketch-handle { cursor: crosshair; }
.sketch-handle circle {
  fill: var(--color-surface);
  stroke: var(--color-primary);
  stroke-width: 1.3;
}
.sketch-handle:hover circle { fill: var(--color-primary); }

.sketch-center { fill: var(--color-primary); }

.sketch-dimension {
  fill: var(--color-text);
  font-size: 5px;
  font-weight: 700;
  paint-order: stroke;
  stroke: var(--color-bg);
  stroke-width: 2;
}

.sketch-help {
  position: absolute;
  left: 12px;
  bottom: 10px;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 9px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: color-mix(in srgb, var(--color-surface) 90%, transparent);
  font-size: 8px;
}
.sketch-help i { width: 5px; height: 5px; border-radius: 99px; background: var(--color-primary); }
</style>
