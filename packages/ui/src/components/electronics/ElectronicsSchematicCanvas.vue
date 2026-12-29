<template>
  <div ref="host" class="esc">
    <svg
      ref="svg"
      class="esc-svg"
      :viewBox="`${view.x} ${view.y} ${view.w} ${view.h}`"
      preserveAspectRatio="xMidYMid meet"
      aria-label="自由电路原理图画布"
      @pointerdown="onBackgroundDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @wheel.prevent="onWheel"
      @click.self="emit('clear-selection')"
    >
      <defs>
        <pattern id="esc-grid-small" :width="20" :height="20" patternUnits="userSpaceOnUse">
          <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#a9b9b8" stroke-width="0.6" opacity="0.17" />
        </pattern>
        <pattern id="esc-grid-large" :width="100" :height="100" patternUnits="userSpaceOnUse">
          <rect width="100" height="100" fill="url(#esc-grid-small)" />
          <path d="M 100 0 L 0 0 0 100" fill="none" stroke="#9db1b0" stroke-width="1" opacity="0.15" />
        </pattern>
        <filter id="esc-shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#17312d" flood-opacity="0.13" />
        </filter>
      </defs>

      <rect :x="view.x - 80" :y="view.y - 80" :width="view.w + 160" :height="view.h + 160" fill="url(#esc-grid-large)" />

      <g class="esc-wires">
        <template v-for="item in document.wires" :key="item.id">
          <path
            :d="schematicWirePath(document, item)"
            class="esc-wire-hit"
            @pointerdown.stop="selectWire(item.id)"
          />
          <path
            :d="schematicWirePath(document, item)"
            class="esc-wire"
            :class="{ selected: selectedWireId === item.id }"
            :style="{ stroke: wireColor(item) }"
          />
        </template>
        <path
          v-if="pendingPin && hoverPoint"
          :d="previewPath"
          class="esc-wire-preview"
        />
      </g>

      <g
        v-for="component in document.components"
        :key="component.id"
        class="esc-component"
        :class="{
          selected: selectedComponentId === component.id,
          focused: focusedIds.includes(component.id),
          dragging: drag?.componentId === component.id,
        }"
        :transform="`translate(${component.x} ${component.y})`"
        @pointerdown.stop="onComponentDown($event, component)"
        @click.stop="selectComponent(component.id)"
      >
        <rect
          class="esc-component-body"
          :width="symbolDef(component.kind).width"
          :height="symbolDef(component.kind).height"
          fill="#f7f4eb"
          :stroke="symbolDef(component.kind).defaultColor"
          rx="7"
          filter="url(#esc-shadow)"
        />

        <g v-if="component.kind === 'resistor'" class="esc-glyph">
          <path :d="`M 8 15 H 20 L 24 8 L 31 22 L 38 8 L 45 22 L 52 8 L 56 15 H 66`" />
        </g>
        <g v-else-if="component.kind === 'capacitor'" class="esc-glyph">
          <path d="M 4 21 H 16 M 26 21 H 38" />
          <path d="M 16 7 V 35 M 26 7 V 35" />
        </g>
        <g v-else-if="component.kind === 'led' || component.kind === 'diode'" class="esc-glyph">
          <path d="M 8 18 H 17 M 39 18 H 50 M 17 8 L 17 28 L 34 18 Z M 36 8 V 28" />
          <template v-if="component.kind === 'led'">
            <path d="M 22 7 L 28 1 M 29 9 L 35 3" />
          </template>
        </g>
        <g v-else-if="component.kind === 'button'" class="esc-glyph">
          <path d="M 8 21 H 18 M 46 21 H 56 M 18 15 V 27 M 46 15 V 27 M 18 16 L 34 7 L 46 16" />
        </g>
        <g v-else-if="component.kind === 'ground'" class="esc-glyph">
          <path d="M 21 4 V 17 M 8 17 H 34 M 13 24 H 29 M 18 31 H 24" />
        </g>
        <g v-else-if="component.kind === 'power-5v' || component.kind === 'power-3v3'" class="esc-glyph">
          <circle cx="30" cy="24" r="11" />
          <path d="M 24 24 H 36 M 30 18 V 30" />
        </g>
        <g v-else-if="component.kind === 'relay-module' || component.kind === 'relay'" class="esc-glyph">
          <rect x="24" y="15" width="40" height="30" rx="4" />
          <path d="M 31 22 H 57 M 31 29 H 57 M 31 36 H 57" />
          <path d="M 69 30 H 88" />
        </g>
        <g v-else-if="component.kind === 'mcu-esp32c3'" class="esc-glyph">
          <rect x="38" y="54" width="74" height="72" rx="7" />
          <path d="M 52 68 H 88 M 52 79 H 98 M 52 90 H 91 M 52 101 H 98 M 52 112 H 84" />
          <path d="M 30 28 H 54 M 96 28 H 120 M 30 61 H 54 M 96 61 H 120 M 30 94 H 54 M 96 94 H 120 M 30 122 H 54" />
        </g>
        <g v-else-if="component.kind === 'sensor-module' || component.kind === 'i2c-sensor' || component.kind === 'connector-3p'" class="esc-glyph">
          <rect x="28" y="16" width="52" height="38" rx="6" />
          <circle cx="40" cy="29" r="4" />
          <circle cx="52" cy="29" r="4" />
          <circle cx="64" cy="29" r="4" />
          <path d="M 37 43 H 70" />
        </g>

        <text x="10" y="-9" class="esc-ref">{{ component.ref }}</text>
        <text :x="symbolDef(component.kind).width - 8" y="-9" text-anchor="end" class="esc-value">{{ component.value }}</text>
        <text
          :x="symbolDef(component.kind).width / 2"
          :y="symbolDef(component.kind).height - 7"
          text-anchor="middle"
          class="esc-name"
        >{{ component.name }}</text>

        <g
          v-for="pin in symbolDef(component.kind).pins"
          :key="pin.id"
          :transform="`translate(${pin.x} ${pin.y})`"
          class="esc-pin"
          :class="{
            pending: pendingPin?.componentId === component.id && pendingPin?.pinId === pin.id,
            connected: Boolean(pinNet(component.id, pin.id)),
          }"
          @pointerdown.stop
          @click.stop="onPinClick(component.id, pin.id)"
        >
          <circle r="7" class="esc-pin-hit" />
          <circle r="4.2" class="esc-pin-dot" />
          <text
            :x="pin.x === 0 ? 12 : pin.x === symbolDef(component.kind).width ? -12 : 0"
            :y="pin.x === 0 || pin.x === symbolDef(component.kind).width ? 3.2 : pin.y === 0 ? -10 : 15"
            :text-anchor="pin.x === 0 ? 'start' : pin.x === symbolDef(component.kind).width ? 'end' : 'middle'"
            class="esc-pin-label"
          >{{ pin.label }}</text>
        </g>
      </g>
    </svg>

    <div class="esc-tool-hint">
      <Waypoints :size="13" />
      <span v-if="activeTool === 'wire'">{{ pendingPin ? '点击第二个引脚完成连接，Esc 取消' : '点击任一引脚开始连线' }}</span>
      <span v-else>拖动器件调整布局，点击导线或器件选择</span>
    </div>

    <div class="esc-zoom">
      <button type="button" title="缩小" aria-label="缩小" @click="zoomBy(1.18)">−</button>
      <span>{{ Math.round((1200 / view.w) * 100) }}%</span>
      <button type="button" title="放大" aria-label="放大" @click="zoomBy(0.84)">+</button>
      <button type="button" title="适应全部" aria-label="适应全部" @click="fit"><Maximize2 :size="13" /></button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Maximize2, Waypoints } from 'lucide-vue-next';
import {
  extractSchematicNets,
  schematicPinNet,
  schematicPinPosition,
  schematicSymbolDef,
  schematicWirePath,
  type SchematicDocument,
  type SchematicEndpoint,
  type SchematicWire,
} from './electronicsSchematicModel';

const props = withDefaults(defineProps<{
  document: SchematicDocument;
  selectedComponentId?: string;
  selectedWireId?: string;
  activeTool?: 'select' | 'wire';
  focusedIds?: string[];
}>(), {
  selectedComponentId: '',
  selectedWireId: '',
  activeTool: 'select',
  focusedIds: () => [],
});

const emit = defineEmits<{
  'select-component': [id: string];
  'select-wire': [id: string];
  'move-component': [payload: { id: string; x: number; y: number }];
  connect: [payload: { from: SchematicEndpoint; to: SchematicEndpoint }];
  'clear-selection': [];
}>();

const host = ref<HTMLElement | null>(null);
const svg = ref<SVGSVGElement | null>(null);
const view = ref({ x: 0, y: 0, w: 1200, h: 760 });
const pendingPin = ref<SchematicEndpoint | null>(null);
const hoverPoint = ref<{ x: number; y: number } | null>(null);
const nets = computed(() => extractSchematicNets(props.document));
let drag: {
  componentId: string;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
} | null = null;
let pan: {
  clientX: number;
  clientY: number;
  viewX: number;
  viewY: number;
} | null = null;

function symbolDef(kind: Parameters<typeof schematicSymbolDef>[0]) {
  return schematicSymbolDef(kind);
}

function pinNet(componentId: string, pinId: string) {
  return schematicPinNet(nets.value, componentId, pinId);
}

function wireColor(item: SchematicWire): string {
  const from = pinNet(item.from.componentId, item.from.pinId);
  const to = pinNet(item.to.componentId, item.to.pinId);
  return item.color || from?.color || to?.color || '#568d9c';
}

const previewPath = computed(() => {
  const start = pendingPin.value ? schematicPinPosition(props.document, pendingPin.value) : null;
  const end = hoverPoint.value;
  if (!start || !end) return '';
  const midX = Math.round((start.x + end.x) / 2);
  return `M ${start.x} ${start.y} L ${midX} ${start.y} L ${midX} ${end.y} L ${end.x} ${end.y}`;
});

function svgPoint(event: PointerEvent | WheelEvent): { x: number; y: number } | null {
  const element = svg.value;
  if (!element || typeof element.createSVGPoint !== 'function' || typeof element.getScreenCTM !== 'function') return null;
  const matrix = element.getScreenCTM();
  if (!matrix) return null;
  const point = element.createSVGPoint();
  point.x = event.clientX;
  point.y = event.clientY;
  const local = point.matrixTransform(matrix.inverse());
  return { x: local.x, y: local.y };
}

function selectComponent(id: string): void {
  if (props.activeTool === 'wire') return;
  emit('select-component', id);
}

function selectWire(id: string): void {
  if (props.activeTool === 'wire') return;
  emit('select-wire', id);
}

function onComponentDown(event: PointerEvent, component: SchematicDocument['components'][number]): void {
  if (props.activeTool !== 'select' || event.button !== 0) return;
  const point = svgPoint(event);
  if (!point) return;
  drag = {
    componentId: component.id,
    startX: point.x,
    startY: point.y,
    originX: component.x,
    originY: component.y,
  };
  emit('select-component', component.id);
}

function onBackgroundDown(event: PointerEvent): void {
  if (props.activeTool === 'wire' && event.button === 0) {
    pendingPin.value = null;
    hoverPoint.value = null;
    emit('clear-selection');
    return;
  }
  if (event.button === 0) emit('clear-selection');
  if (event.button === 0 || event.button === 1 || event.button === 2) {
    pan = {
      clientX: event.clientX,
      clientY: event.clientY,
      viewX: view.value.x,
      viewY: view.value.y,
    };
  }
}

function onPointerMove(event: PointerEvent): void {
  const point = svgPoint(event);
  if (point) hoverPoint.value = point;
  if (drag && point) {
    emit('move-component', {
      id: drag.componentId,
      x: Math.round((drag.originX + point.x - drag.startX) / 10) * 10,
      y: Math.round((drag.originY + point.y - drag.startY) / 10) * 10,
    });
    return;
  }
  if (pan && host.value) {
    const rect = host.value.getBoundingClientRect();
    const dx = (event.clientX - pan.clientX) / Math.max(1, rect.width) * view.value.w;
    const dy = (event.clientY - pan.clientY) / Math.max(1, rect.height) * view.value.h;
    view.value = {
      ...view.value,
      x: pan.viewX - dx,
      y: pan.viewY - dy,
    };
  }
}

function onPointerUp(): void {
  drag = null;
  pan = null;
}

function onPinClick(componentId: string, pinId: string): void {
  if (props.activeTool !== 'wire') {
    emit('select-component', componentId);
    return;
  }
  const endpoint = { componentId, pinId };
  if (!pendingPin.value) {
    pendingPin.value = endpoint;
    return;
  }
  if (pendingPin.value.componentId === componentId && pendingPin.value.pinId === pinId) {
    pendingPin.value = null;
    return;
  }
  emit('connect', { from: pendingPin.value, to: endpoint });
  pendingPin.value = null;
}

function onWheel(event: WheelEvent): void {
  const point = svgPoint(event);
  if (!point) return;
  const ratio = event.deltaY > 0 ? 1.12 : 0.89;
  const nextW = Math.min(2800, Math.max(420, view.value.w * ratio));
  const nextH = nextW * (view.value.h / view.value.w);
  const fx = (point.x - view.value.x) / view.value.w;
  const fy = (point.y - view.value.y) / view.value.h;
  view.value = {
    x: point.x - fx * nextW,
    y: point.y - fy * nextH,
    w: nextW,
    h: nextH,
  };
}

function zoomBy(ratio: number): void {
  const cx = view.value.x + view.value.w / 2;
  const cy = view.value.y + view.value.h / 2;
  const w = Math.min(2800, Math.max(420, view.value.w * ratio));
  const h = w * (view.value.h / view.value.w);
  view.value = { x: cx - w / 2, y: cy - h / 2, w, h };
}

function fit(): void {
  if (!props.document.components.length) {
    view.value = { x: 0, y: 0, w: 1200, h: 760 };
    return;
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const component of props.document.components) {
    const def = schematicSymbolDef(component.kind);
    minX = Math.min(minX, component.x);
    minY = Math.min(minY, component.y);
    maxX = Math.max(maxX, component.x + def.width);
    maxY = Math.max(maxY, component.y + def.height);
  }
  const pad = 110;
  const w = Math.max(520, maxX - minX + pad * 2);
  const h = Math.max(360, maxY - minY + pad * 2);
  const targetRatio = 1200 / 760;
  let finalW = w;
  let finalH = h;
  if (w / h > targetRatio) finalH = w / targetRatio;
  else finalW = h * targetRatio;
  view.value = {
    x: (minX + maxX) / 2 - finalW / 2,
    y: (minY + maxY) / 2 - finalH / 2,
    w: finalW,
    h: finalH,
  };
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') pendingPin.value = null;
}

watch(() => props.activeTool, (tool) => {
  if (tool !== 'wire') pendingPin.value = null;
});

watch(
  () => [props.document.components.length, props.selectedComponentId],
  (_next, previous) => {
    if (previous && previous[0] === 0 && props.document.components.length > 0) requestAnimationFrame(fit);
  },
);

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
  requestAnimationFrame(fit);
});

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));

defineExpose({ fit });
</script>

<style scoped>
.esc {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 320px;
  overflow: hidden;
  background:
    linear-gradient(180deg, #f5f3ec 0%, #eeece4 100%);
  color: #2f4245;
}

.esc-svg {
  width: 100%;
  height: 100%;
  display: block;
  cursor: default;
  touch-action: none;
  user-select: none;
}

.esc-wire-hit {
  fill: none;
  stroke: transparent;
  stroke-width: 14;
  cursor: pointer;
  pointer-events: stroke;
}

.esc-wire {
  fill: none;
  stroke-width: 4;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
}

.esc-wire.selected {
  stroke-width: 6;
  filter: drop-shadow(0 0 3px rgba(214, 96, 77, 0.42));
}

.esc-wire-preview {
  fill: none;
  stroke: #d26853;
  stroke-width: 3;
  stroke-dasharray: 8 6;
  stroke-linecap: round;
  pointer-events: none;
}

.esc-component { cursor: grab; }
.esc-component.dragging { cursor: grabbing; }
.esc-component-body {
  stroke-width: 2.2;
  transition: stroke-width 120ms ease, filter 120ms ease;
}

.esc-component:hover .esc-component-body { stroke-width: 3; }

.esc-component.selected .esc-component-body {
  stroke: #218d78 !important;
  stroke-width: 4;
}

.esc-component.focused .esc-component-body {
  stroke: #d47d38 !important;
  stroke-width: 4.2;
  filter: drop-shadow(0 0 7px rgba(223, 145, 67, 0.42));
}

.esc-glyph {
  fill: none;
  stroke: #475e62;
  stroke-width: 3.4;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
}

.esc-ref {
  fill: #1e3438;
  font: 700 14px/1 var(--font-mono);
  pointer-events: none;
}

.esc-value {
  fill: #64777a;
  font: 11px/1 var(--font-mono);
  pointer-events: none;
}

.esc-name {
  fill: #607477;
  font: 10px/1 var(--font-sans);
  pointer-events: none;
}

.esc-pin { cursor: crosshair; }

.esc-pin-hit {
  fill: transparent;
}

.esc-pin-dot {
  fill: #f4efe1;
  stroke: #7f6843;
  stroke-width: 2.2;
}

.esc-pin.connected .esc-pin-dot {
  fill: #dbeee8;
  stroke: #2d907b;
}

.esc-pin.pending .esc-pin-dot {
  fill: #ffd58a;
  stroke: #c56e24;
  stroke-width: 3;
  filter: drop-shadow(0 0 5px rgba(209, 112, 34, 0.55));
}

.esc-pin-label {
  fill: #526669;
  font: 10px/1 var(--font-mono);
  pointer-events: none;
}

.esc-tool-hint,
.esc-zoom {
  position: absolute;
  z-index: 4;
  display: flex;
  align-items: center;
  border: 1px solid rgba(67, 94, 94, 0.18);
  border-radius: 5px;
  background: rgba(250, 248, 242, 0.9);
  box-shadow: 0 4px 14px rgba(38, 59, 58, 0.1);
  backdrop-filter: blur(8px);
}

.esc-tool-hint {
  left: 12px;
  bottom: 12px;
  gap: 6px;
  padding: 6px 9px;
  color: #5e7375;
  font-size: 10px;
  pointer-events: none;
}

.esc-zoom {
  right: 12px;
  bottom: 12px;
  gap: 2px;
  padding: 3px;
}

.esc-zoom button {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 3px;
  color: #4d6466;
  background: transparent;
  font: 700 16px/1 var(--font-sans);
  cursor: pointer;
}

.esc-zoom button:hover { color: #1f8a76; background: rgba(42, 138, 118, 0.1); }
.esc-zoom span {
  min-width: 42px;
  color: #677b7d;
  font: 10px/1 var(--font-mono);
  text-align: center;
}
</style>
