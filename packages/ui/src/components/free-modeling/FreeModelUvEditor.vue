<template>
  <div ref="host" class="uve" :class="{ 'is-empty': !hasUv }">
    <canvas
      ref="canvas"
      class="uve-canvas"
      aria-label="UV 编辑器"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointerleave="onPointerUp"
      @wheel.prevent="onWheel"
    />
    <div v-if="!hasUv" class="uve-empty">
      <strong>还没有 UV 数据</strong>
      <span>在边模式标记 Seam 后点击「展 UV」。</span>
    </div>
    <div v-else class="uve-hint">拖动移动所选岛 · 滚轮缩放 · 空白处拖动平移</div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { getObjectTextureCanvas } from './freeModelTexture';
import { meshToTriangles, type FreeModelObject, type FreePolyMesh } from './freeModelDocument';

type FreeVec2 = [number, number];

const props = defineProps<{ object: FreeModelObject | null }>();
const emit = defineEmits<{ 'update-uvs': [uvs: FreeVec2[]] }>();

const host = ref<HTMLElement | null>(null);
const canvas = ref<HTMLCanvasElement | null>(null);
const view = { zoom: 1, panX: 0, panY: 0 };
let drag: {
  mode: 'island' | 'pan';
  start: [number, number];
  indices: number[];
  delta: [number, number];
} | null = null;
let selectedIsland = new Set<number>();

const hasUv = computed(() => Boolean(props.object?.mesh?.uvs?.length));

function currentMesh(): FreePolyMesh | null {
  const mesh = props.object?.mesh;
  return mesh?.uvs?.length ? mesh : null;
}

/** 取显示用 UV（拖拽中的岛叠加位移，不改文档）。 */
function uvOf(mesh: FreePolyMesh, index: number): FreeVec2 | undefined {
  const origin = mesh.uvs?.[index];
  if (!origin) return undefined;
  if (drag?.mode === 'island' && selectedIsland.has(index)) {
    return [origin[0] + drag.delta[0], origin[1] + drag.delta[1]];
  }
  return origin;
}

function resizeAndDraw(): void {
  const element = canvas.value;
  const parent = host.value;
  if (!element || !parent) return;
  const size = Math.max(80, Math.min(320, parent.clientWidth || 220));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  element.width = Math.round(size * dpr);
  element.height = Math.round(size * dpr);
  element.style.width = `${size}px`;
  element.style.height = `${size}px`;
  draw(dpr);
}

function draw(dpr = Math.min(2, window.devicePixelRatio || 1)): void {
  const element = canvas.value;
  const ctx = element?.getContext('2d');
  if (!element || !ctx) return;
  const size = element.width;
  ctx.clearRect(0, 0, size, size);
  const pad = size * 0.06;
  const area = size - pad * 2;
  const scale = area * view.zoom;
  const toScreen = (uv: FreeVec2): [number, number] => [
    pad + uv[0] * scale + view.panX * area,
    size - pad - uv[1] * scale - view.panY * area,
  ];
  const [x0, y0] = toScreen([0, 0]);
  const [x1, y1] = toScreen([1, 1]);
  ctx.strokeStyle = 'rgba(158, 186, 188, 0.5)';
  ctx.lineWidth = dpr;
  ctx.strokeRect(x0, y1, x1 - x0, y0 - y1);
  const texture = props.object ? getObjectTextureCanvas(props.object) : null;
  if (texture) {
    ctx.globalAlpha = 0.9;
    ctx.drawImage(texture, x0, y1, x1 - x0, y0 - y1);
    ctx.globalAlpha = 1;
  }
  const mesh = currentMesh();
  if (mesh) {
    ctx.lineWidth = dpr;
    for (const [a, b, c] of meshToTriangles(mesh)) {
      const va = uvOf(mesh, a);
      const vb = uvOf(mesh, b);
      const vc = uvOf(mesh, c);
      if (!va || !vb || !vc) continue;
      const selected = selectedIsland.has(a) || selectedIsland.has(b) || selectedIsland.has(c);
      const [ax, ay] = toScreen(va);
      const [bx, by] = toScreen(vb);
      const [cx, cy] = toScreen(vc);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.lineTo(cx, cy);
      ctx.closePath();
      ctx.strokeStyle = selected ? '#ffc35a' : 'rgba(140, 215, 200, 0.6)';
      ctx.stroke();
    }
  }
}

function pointToUv(event: PointerEvent): [number, number] | null {
  const element = canvas.value;
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  const size = rect.width;
  const pad = size * 0.06;
  const area = size - pad * 2;
  const scale = area * view.zoom;
  const px = event.clientX - rect.left;
  const py = event.clientY - rect.top;
  return [
    (px - pad - view.panX * area) / scale,
    (size - pad - py - view.panY * area) / scale,
  ];
}

function pointInTriangle(p: FreeVec2, a: FreeVec2, b: FreeVec2, c: FreeVec2): boolean {
  const sign = (u: FreeVec2, v: FreeVec2, w: FreeVec2): number =>
    (u[0] - w[0]) * (v[1] - w[1]) - (v[0] - w[0]) * (u[1] - w[1]);
  const d1 = sign(p, a, b);
  const d2 = sign(p, b, c);
  const d3 = sign(p, c, a);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}

/** 命中三角形后按共享 UV 顶点扩散出整岛（unwrap 已按 chart 拆分索引）。 */
function islandAt(uv: [number, number]): Set<number> {
  const mesh = currentMesh();
  if (!mesh) return new Set();
  const tris = meshToTriangles(mesh);
  let seed = -1;
  for (let i = 0; i < tris.length; i += 1) {
    const va = uvOf(mesh, tris[i][0]);
    const vb = uvOf(mesh, tris[i][1]);
    const vc = uvOf(mesh, tris[i][2]);
    if (va && vb && vc && pointInTriangle(uv, va, vb, vc)) {
      seed = i;
      break;
    }
  }
  if (seed < 0) return new Set();
  const vertexTris = mesh.vertices.map<number[]>(() => []);
  tris.forEach((triangle, index) => {
    for (const vertex of triangle) vertexTris[vertex]?.push(index);
  });
  const visitedTris = new Set<number>([seed]);
  const island = new Set<number>(tris[seed]);
  const queue = [seed];
  while (queue.length) {
    const triangleIndex = queue.shift()!;
    for (const vertex of tris[triangleIndex]) {
      for (const next of vertexTris[vertex] || []) {
        if (visitedTris.has(next)) continue;
        visitedTris.add(next);
        for (const member of tris[next]) island.add(member);
        queue.push(next);
      }
    }
  }
  return island;
}

function onPointerDown(event: PointerEvent): void {
  const uv = pointToUv(event);
  if (!uv || !currentMesh()) return;
  (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
  const island = islandAt(uv);
  if (island.size) {
    selectedIsland = island;
    drag = { mode: 'island', start: uv, indices: [...island], delta: [0, 0] };
  } else {
    selectedIsland = new Set();
    drag = { mode: 'pan', start: [event.clientX, event.clientY], indices: [], delta: [0, 0] };
  }
  draw();
}

function onPointerMove(event: PointerEvent): void {
  if (!drag) return;
  if (drag.mode === 'pan') {
    const element = canvas.value;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const area = Math.max(1, rect.width * 0.88 * view.zoom);
    view.panX += (event.clientX - drag.start[0]) / area;
    view.panY -= (event.clientY - drag.start[1]) / area;
    drag.start = [event.clientX, event.clientY];
    draw();
    return;
  }
  const uv = pointToUv(event);
  if (!uv) return;
  drag.delta = [uv[0] - drag.start[0], uv[1] - drag.start[1]];
  draw();
}

function onPointerUp(): void {
  const mesh = currentMesh();
  if (drag?.mode === 'island' && mesh && (drag.delta[0] || drag.delta[1])) {
    const dx = drag.delta[0];
    const dy = drag.delta[1];
    emit('update-uvs', mesh.uvs!.map((uv, index) => (
      selectedIsland.has(index) ? [uv[0] + dx, uv[1] + dy] as FreeVec2 : [...uv] as FreeVec2
    )));
  }
  drag = null;
  draw();
}

function onWheel(event: WheelEvent): void {
  view.zoom = Math.min(8, Math.max(0.4, view.zoom * (event.deltaY < 0 ? 1.12 : 0.89)));
  draw();
}

onMounted(resizeAndDraw);

watch(
  () => [props.object?.id, props.object?.mesh?.uvs, props.object?.material],
  () => {
    selectedIsland = new Set();
    draw();
  },
  { deep: true },
);
</script>

<style scoped>
.uve {
  position: relative;
  width: 100%;
  display: grid;
  place-items: center;
  padding: 6px 0;
}

.uve-canvas {
  border: 1px solid rgba(184, 209, 210, 0.2);
  border-radius: 6px;
  background: #1c2529;
  touch-action: none;
  cursor: crosshair;
}

.uve-empty .uve-canvas {
  opacity: 0.35;
}

.uve-empty {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 4px;
  text-align: center;
  pointer-events: none;
}

.uve-empty strong { color: #dce9e7; font-size: 11px; }
.uve-empty span { color: #91a8a9; font-size: 9px; }

.uve-hint {
  color: #7e9598;
  font-size: 8.5px;
  padding-top: 2px;
}
</style>
