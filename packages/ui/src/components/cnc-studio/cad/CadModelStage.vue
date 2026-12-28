<template>
  <div
    ref="host"
    class="cad-stage"
    :class="[`is-${status}`, { 'is-edge-select': edgeSelectMode }]"
  >
    <canvas ref="canvas" class="cad-stage__canvas" aria-label="手动建模三维视口" />
    <div v-if="edgeSelectMode" class="cad-stage__edge-mode">选择边</div>
    <div v-if="busy" class="cad-stage__busy" role="status">
      <span />
      <strong>OCCT 正在重建 B-Rep</strong>
    </div>
    <div v-if="status === 'fallback'" class="cad-stage__fallback" role="status">
      <strong>三维视口暂不可用</strong>
      <span>当前设备无法创建 WebGL 上下文，特征树与文件导出仍可使用。</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  watch,
} from 'vue';
import * as THREE from 'three';
import { useThreeStageRuntime } from '../../learning/visual/threeStageRuntime';
import type { CncPrinterPreset } from '../cncStudioModel';
import type { CadMeshPayload } from './cadEvaluator';

const props = defineProps<{
  payload: CadMeshPayload | null;
  printer: CncPrinterPreset;
  displayMode?: 'solid' | 'wire';
  busy?: boolean;
  edgeSelectMode?: boolean;
}>();

const emit = defineEmits<{
  'edge-select': [edge: CadMeshPayload['edges'][number]];
}>();

let interactiveEdges: THREE.LineSegments | null = null;
let pointerStart: [number, number] | null = null;

const stagePlate = computed(() => ({
  width: props.printer.buildXMm / 10,
  height: props.printer.buildZMm / 10,
  depth: props.printer.buildYMm / 10,
}));

function placedGeometry(
  source: Float32Array,
  bounds: { x: number; y: number; z: number; minY: number },
): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  // Scene placement must not mutate the worker payload; remounting the stage
  // would otherwise apply translate/scale to the same vertices a second time.
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(source), 3));
  geometry.translate(-bounds.x, -bounds.minY, -bounds.z);
  geometry.scale(0.1, 0.1, 0.1);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

function modelPlacedBounds(payload: CadMeshPayload): {
  x: number;
  y: number;
  z: number;
  minY: number;
} {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  const vertices = payload.vertices;
  for (let index = 0; index + 2 < vertices.length; index += 3) {
    minX = Math.min(minX, vertices[index]);
    maxX = Math.max(maxX, vertices[index]);
    minY = Math.min(minY, vertices[index + 1]);
    maxY = Math.max(maxY, vertices[index + 1]);
    minZ = Math.min(minZ, vertices[index + 2]);
    maxZ = Math.max(maxZ, vertices[index + 2]);
  }
  return {
    x: (minX + maxX) / 2,
    y: maxY - minY,
    z: (minZ + maxZ) / 2,
    minY,
  };
}

const runtime = useThreeStageRuntime({
  watchSource: () => [props.payload, props.printer.key, props.displayMode],
  cameraPosition: [34, 27, 36],
  cameraTarget: [0, 3, 0],
  minDistance: 5,
  maxDistance: 118,
  autoRotateSpeed: 0.1,
  mouseButtons: {
    LEFT: THREE.MOUSE.ROTATE,
    MIDDLE: THREE.MOUSE.ROTATE,
    RIGHT: THREE.MOUSE.PAN,
  },
  build: ({ group }) => {
    interactiveEdges = null;
    const plate = stagePlate.value;
    const plateMesh = new THREE.Mesh(
      new THREE.BoxGeometry(plate.width, 0.28, plate.depth),
      new THREE.MeshStandardMaterial({
        color: 0x273038,
        roughness: 0.84,
        metalness: 0.1,
      }),
    );
    plateMesh.position.y = -0.14;
    group.add(plateMesh);

    const grid = new THREE.GridHelper(
      Math.max(plate.width, plate.depth),
      Math.round(Math.max(plate.width, plate.depth)),
      0x7c8d99,
      0x414d57,
    );
    grid.position.y = 0.012;
    group.add(grid);

    const volume = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(plate.width, plate.height, plate.depth)),
      new THREE.LineBasicMaterial({
        color: 0x88a3b5,
        transparent: true,
        opacity: 0.2,
      }),
    );
    volume.position.y = plate.height / 2;
    group.add(volume);

    const payload = props.payload;
    if (!payload || payload.vertices.length === 0) return;
    const placed = modelPlacedBounds(payload);
    const geometry = placedGeometry(payload.vertices, placed);
    geometry.setAttribute('normal', new THREE.BufferAttribute(payload.normals, 3));
    geometry.setIndex(new THREE.BufferAttribute(payload.triangles, 1));

    const solidMaterial = new THREE.MeshStandardMaterial({
      color: 0x4a9a89,
      roughness: 0.58,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, solidMaterial);
    if (props.displayMode === 'wire') solidMaterial.wireframe = true;
    mesh.name = 'cad-occt-model';
    group.add(mesh);

    if (payload.edgeLines.length > 0) {
      const edgeGeometry = placedGeometry(payload.edgeLines, placed);
      const edges = new THREE.LineSegments(
        edgeGeometry,
        new THREE.LineBasicMaterial({
          color: 0xc8e5df,
          transparent: true,
          opacity: props.displayMode === 'wire' ? 0.92 : 0.48,
          depthTest: true,
        }),
      );
      edges.name = 'cad-brep-edges';
      interactiveEdges = edges;
      group.add(edges);
    }
  },
});

const { canvas, host, status } = runtime;

function canvasPoint(event: MouseEvent): [number, number] | null {
  const element = canvas.value;
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return [
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1,
  ];
}

function onPointerDown(event: PointerEvent): void {
  pointerStart = [event.clientX, event.clientY];
}

function onDoubleClick(): void {
  if (!props.edgeSelectMode) runtime.fit();
}

function onCanvasClick(event: MouseEvent): void {
  if (!props.edgeSelectMode || !interactiveEdges || !props.payload) return;
  if (
    pointerStart
    && Math.hypot(event.clientX - pointerStart[0], event.clientY - pointerStart[1]) > 5
  ) {
    return;
  }
  const point = canvasPoint(event);
  if (!point) return;
  const raycaster = new THREE.Raycaster();
  raycaster.params.Line.threshold = 0.4;
  const camera = runtime.getCamera();
  if (!camera) return;
  raycaster.setFromCamera(new THREE.Vector2(point[0], point[1]), camera);
  const intersections = raycaster.intersectObject(interactiveEdges, false);
  for (const intersection of intersections) {
    const segmentIndex = Math.floor((intersection.index || 0) / 2);
    const edgeId = props.payload.edgeIds[segmentIndex];
    if (edgeId === undefined) continue;
    const edge = props.payload.edges.find((item) => item.id === edgeId);
    if (!edge) continue;
    highlightEdge(edgeId);
    emit('edge-select', edge);
    return;
  }
}

function highlightEdge(edgeId: number): void {
  const payload = props.payload;
  if (!payload) return;
  const selected: number[] = [];
  for (let segment = 0; segment < payload.edgeIds.length; segment += 1) {
    if (payload.edgeIds[segment] !== edgeId) continue;
    const offset = segment * 6;
    selected.push(...payload.edgeLines.slice(offset, offset + 6));
  }
  if (!selected.length) return;
  const placed = modelPlacedBounds(payload);
  const geometry = placedGeometry(Float32Array.from(selected), placed);
  const highlight = new THREE.LineSegments(
    geometry,
    new THREE.LineBasicMaterial({
      color: 0xffb347,
      depthTest: false,
      transparent: true,
      opacity: 1,
    }),
  );
  highlight.renderOrder = 20;
  runtime.setOverlay(highlight);
}

onMounted(() => {
  canvas.value?.addEventListener('pointerdown', onPointerDown);
  canvas.value?.addEventListener('click', onCanvasClick);
  canvas.value?.addEventListener('dblclick', onDoubleClick);
});

watch(
  () => props.edgeSelectMode,
  (active) => {
    if (!active) runtime.setOverlay(null);
    if (canvas.value) canvas.value.style.cursor = active ? 'crosshair' : '';
  },
);

watch(
  () => props.payload,
  () => runtime.setOverlay(null),
);

onBeforeUnmount(() => {
  canvas.value?.removeEventListener('pointerdown', onPointerDown);
  canvas.value?.removeEventListener('click', onCanvasClick);
  canvas.value?.removeEventListener('dblclick', onDoubleClick);
});

defineExpose({
  fit: runtime.fit,
});
</script>

<style scoped>
.cad-stage {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 260px;
  overflow: hidden;
  background:
    radial-gradient(circle at 50% 35%, color-mix(in srgb, var(--color-surface) 78%, #91a5b3 22%), transparent 58%),
    linear-gradient(180deg, color-mix(in srgb, var(--color-bg) 86%, #22303a 14%), var(--color-bg));
}

.cad-stage__canvas {
  width: 100%;
  height: 100%;
  display: block;
  cursor: grab;
  touch-action: none;
}

.cad-stage__canvas:active {
  cursor: grabbing;
}

.cad-stage.is-edge-select .cad-stage__canvas,
.cad-stage.is-edge-select .cad-stage__canvas:active {
  cursor: crosshair;
}

.cad-stage__edge-mode {
  position: absolute;
  z-index: 3;
  top: 12px;
  left: 12px;
  padding: 6px 9px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 44%, var(--color-border));
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  background: color-mix(in srgb, var(--color-surface) 90%, transparent);
  box-shadow: var(--shadow-1);
  font-size: 10px;
  font-weight: 700;
}

.cad-stage__busy,
.cad-stage__fallback {
  position: absolute;
  z-index: 2;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 11px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: color-mix(in srgb, var(--color-surface) 90%, transparent);
  box-shadow: var(--shadow-1);
  backdrop-filter: blur(8px);
  font-size: 11px;
}

.cad-stage__busy {
  top: 12px;
}

.cad-stage__busy span {
  width: 8px;
  height: 8px;
  border-radius: 99px;
  background: var(--color-primary);
  animation: cad-pulse 0.8s ease-in-out infinite alternate;
}

.cad-stage__fallback {
  inset: 0;
  left: 0;
  transform: none;
  border: 0;
  border-radius: 0;
  flex-direction: column;
  justify-content: center;
  background: var(--color-bg);
  box-shadow: none;
}

@keyframes cad-pulse {
  from { opacity: 0.35; transform: scale(0.8); }
  to { opacity: 1; transform: scale(1.15); }
}
</style>
