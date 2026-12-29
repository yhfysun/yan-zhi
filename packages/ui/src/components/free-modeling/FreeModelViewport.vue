<template>
  <div ref="host" class="fmv" :class="[`is-${status}`, { 'is-painting': Boolean(paintBrush) }]">
    <canvas
      ref="canvas"
      class="fmv-canvas"
      aria-label="自由建模三维视口"
      @pointerdown="onPointerDown"
      @pointerup="onPointerUp"
      @pointermove="onPointerMove"
      @pointerleave="onPointerLeave"
      @dblclick="fit"
    />
    <div
      v-if="paintBrush && brushCursor"
      class="fmv-brush-cursor"
      :class="{ 'is-erase': paintBrush.erase }"
      :style="{
        left: `${brushCursor.x}px`,
        top: `${brushCursor.y}px`,
        width: `${brushCursor.diameter}px`,
        height: `${brushCursor.diameter}px`,
      }"
      aria-hidden="true"
    />
    <div v-if="status === 'fallback'" class="fmv-fallback" role="status">
      <strong>三维视口暂不可用</strong>
      <span>当前设备无法创建 WebGL 上下文，项目数据仍可保存。</span>
    </div>
    <div class="fmv-axis" aria-hidden="true">
      <span class="x">X</span>
      <span class="y">Y</span>
      <span class="z">Z</span>
    </div>
    <div class="fmv-mode-hint">
      <strong>{{ modeLabel }}</strong>
      <span>{{ hintLabel }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import {
  evaluateObjectMesh,
  meshEdges,
  meshToTriangles,
  objectCanEditComponents,
  type FreeComponentMode,
  type FreeEvaluatedObject,
  type FreeModelDocument,
  type FreeModelObject,
  type FreePolyMesh,
  type FreeTransformMode,
  type FreeVec3,
} from './freeModelDocument';
import {
  buildRenderGeometry,
  createObjectThreeMaterial,
  pruneObjectTextures,
  serializeObjectPaint,
  stampObjectPaint,
  type FreePaintBrush,
} from './freeModelTexture';

const props = withDefaults(defineProps<{
  document: FreeModelDocument;
  selectedObjectId?: string;
  componentMode?: FreeComponentMode;
  transformMode?: FreeTransformMode;
  selectedIndices?: number[];
  paintBrush?: FreePaintBrush | null;
  seamEdges?: [number, number][];
  seamMode?: boolean;
}>(), {
  selectedObjectId: '',
  componentMode: 'object',
  transformMode: 'translate',
  selectedIndices: () => [],
  paintBrush: null,
  seamEdges: () => [],
  seamMode: false,
});

const emit = defineEmits<{
  'select-object': [id: string];
  'select-component': [payload: { indices: number[]; additive: boolean }];
  'toggle-seam': [edgeIndex: number];
  'paint-commit': [payload: { id: string; image: string | null }];
  'commit-object': [payload: {
    id: string;
    positionMm: FreeVec3;
    rotationDeg: FreeVec3;
    scale: FreeVec3;
  }];
  'commit-components': [payload: { id: string; indices: number[]; deltaMm: FreeVec3 }];
}>();

const SCENE_SCALE = 0.1;
const host = ref<HTMLElement | null>(null);
const canvas = ref<HTMLCanvasElement | null>(null);
const status = ref<'loading' | 'ready' | 'fallback'>('loading');
const hoverPoint = ref<[number, number] | null>(null);
const brushCursor = ref<{ x: number; y: number; diameter: number } | null>(null);
let renderer: THREE.WebGLRenderer | null = null;
let scene: THREE.Scene | null = null;
let camera: THREE.PerspectiveCamera | null = null;
let orbit: OrbitControls | null = null;
let transform: TransformControls | null = null;
let transformPivot: THREE.Object3D | null = null;
let modelRoot: THREE.Group | null = null;
let resizeObserver: ResizeObserver | null = null;
let raf = 0;
let pointerDown: [number, number] | null = null;
let draggingTransform = false;
let dragBasePivotWorld: THREE.Vector3 | null = null;
let latestEvaluated: FreeEvaluatedObject[] = [];
let paintStroke: { objectId: string; lastUv: [number, number] } | null = null;
const objectRoots = new Map<string, THREE.Group>();
const objectMeshes = new Map<string, THREE.Mesh>();

const selectedObject = computed(() => (
  props.document.objects.find((item) => item.id === props.selectedObjectId) || null
));
const modeLabel = computed(() => {
  if (props.paintBrush) return '绘制模式';
  if (props.seamMode) return 'Seam 标记';
  return ({
    object: '对象模式',
    vertex: '点模式',
    edge: '边模式',
    face: '面模式',
  } as const)[props.componentMode];
});
const hintLabel = computed(() => {
  if (props.paintBrush) return props.paintBrush.erase ? '拖动擦除笔迹，松手保存笔迹层' : '按住拖动在模型表面绘制，松手保存笔迹层';
  if (props.seamMode) return '点击边切换 Seam 标记，展 UV 前切开需要的边';
  if (props.componentMode === 'object') return '拖动操纵器调整对象，左键旋转视图';
  if (!selectedObject.value || !objectCanEditComponents(selectedObject.value)) return '先转为可编辑多边形';
  if (props.componentMode === 'face') return '点击面选择，Shift 多选';
  if (props.componentMode === 'edge') return '点击循环边，Shift 多选';
  return '点击顶点选择，Shift 多选';
});

function disposeTree(root: THREE.Object3D): void {
  root.traverse((node) => {
    const item = node as THREE.Object3D & {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };
    item.geometry?.dispose();
    const materials = Array.isArray(item.material) ? item.material : item.material ? [item.material] : [];
    for (const material of materials) material.dispose();
  });
}

function clearModel(): void {
  if (modelRoot && scene) {
    scene.remove(modelRoot);
    disposeTree(modelRoot);
  }
  modelRoot = new THREE.Group();
  modelRoot.name = 'free-model-objects';
  scene?.add(modelRoot);
  objectRoots.clear();
  objectMeshes.clear();
}

function scaledVertex(vertex: FreeVec3): [number, number, number] {
  return [vertex[0] * SCENE_SCALE, vertex[1] * SCENE_SCALE, vertex[2] * SCENE_SCALE];
}

function seamEdgeGeometry(mesh: FreePolyMesh, seams: [number, number][]): THREE.BufferGeometry {
  const wanted = new Set(seams.map(([a, b]) => (a < b ? `${a}:${b}` : `${b}:${a}`)));
  const positions: number[] = [];
  for (const [a, b] of meshEdges(mesh)) {
    if (!wanted.has(a < b ? `${a}:${b}` : `${b}:${a}`)) continue;
    const va = mesh.vertices[a];
    const vb = mesh.vertices[b];
    if (va && vb) positions.push(...scaledVertex(va), ...scaledVertex(vb));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

function edgesGeometry(mesh: FreePolyMesh): THREE.BufferGeometry {
  const positions: number[] = [];
  for (const [a, b] of meshEdges(mesh)) {
    const va = mesh.vertices[a];
    const vb = mesh.vertices[b];
    if (!va || !vb) continue;
    positions.push(...scaledVertex(va), ...scaledVertex(vb));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

function pointsGeometry(mesh: FreePolyMesh): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(mesh.vertices.flatMap(scaledVertex), 3),
  );
  return geometry;
}

function selectedFaceGeometry(mesh: FreePolyMesh, indices: number[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const selected = new Set(indices);
  for (let faceIndex = 0; faceIndex < mesh.faces.length; faceIndex += 1) {
    if (!selected.has(faceIndex)) continue;
    const face = mesh.faces[faceIndex];
    for (let i = 1; i + 1 < face.length; i += 1) {
      for (const vertexIndex of [face[0], face[i], face[i + 1]]) {
        const vertex = mesh.vertices[vertexIndex];
        if (vertex) positions.push(...scaledVertex(vertex));
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function selectedEdgeGeometry(mesh: FreePolyMesh, indices: number[]): THREE.BufferGeometry {
  const edges = meshEdges(mesh);
  const positions: number[] = [];
  for (const index of indices) {
    const edge = edges[index];
    if (!edge) continue;
    const a = mesh.vertices[edge[0]];
    const b = mesh.vertices[edge[1]];
    if (a && b) positions.push(...scaledVertex(a), ...scaledVertex(b));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

function makeOverlayLines(geometry: THREE.BufferGeometry, color: number, opacity = 0.9): THREE.LineSegments {
  return new THREE.LineSegments(
    geometry,
    new THREE.LineBasicMaterial({
      color,
      transparent: opacity < 1,
      opacity,
      depthTest: false,
    }),
  );
}

function selectedVertexGeometry(mesh: FreePolyMesh, indices: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const positions: number[] = [];
  for (const index of indices) {
    const vertex = mesh.vertices[index];
    if (vertex) positions.push(...scaledVertex(vertex));
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

function attachTransform(): void {
  if (!transform || !transformPivot) return;
  transform.setMode(props.transformMode);
  transform.attach(transformPivot);
}

function rebuildScene(): void {
  if (!scene || !transform) return;
  transform.detach();
  clearModel();
  latestEvaluated = props.document.objects
    .filter((object) => object.visible)
    .map((object) => ({ object, mesh: evaluateObjectMesh(object) }));
  for (const evaluated of latestEvaluated) {
    const { object, mesh } = evaluated;
    const root = new THREE.Group();
    root.name = object.name;
    root.userData.objectId = object.id;
    root.position.set(
      object.positionMm[0] * SCENE_SCALE,
      object.positionMm[1] * SCENE_SCALE,
      object.positionMm[2] * SCENE_SCALE,
    );
    root.rotation.set(
      THREE.MathUtils.degToRad(object.rotationDeg[0]),
      THREE.MathUtils.degToRad(object.rotationDeg[1]),
      THREE.MathUtils.degToRad(object.rotationDeg[2]),
    );
    root.scale.set(object.scale[0], object.scale[1], object.scale[2]);

    const { geometry, faceMap } = buildRenderGeometry(object, mesh, SCENE_SCALE);
    const material = createObjectThreeMaterial(object);
    const meshNode = new THREE.Mesh(geometry, material);
    meshNode.name = `${object.id}:mesh`;
    meshNode.castShadow = true;
    meshNode.receiveShadow = true;
    meshNode.userData = {
      objectId: object.id,
      faceMap,
      freeMesh: mesh,
    };
    root.add(meshNode);
    objectRoots.set(object.id, root);
    objectMeshes.set(object.id, meshNode);

    if (object.id === props.selectedObjectId) {
      const edgeHelper = makeOverlayLines(edgesGeometry(mesh), 0xf0a44b, props.componentMode === 'object' ? 0.72 : 0.24);
      edgeHelper.renderOrder = 8;
      root.add(edgeHelper);
      if (props.componentMode !== 'object' && objectCanEditComponents(object)) {
        const points = new THREE.Points(
          pointsGeometry(mesh),
          new THREE.PointsMaterial({
            color: 0x80d7c8,
            size: props.componentMode === 'vertex' ? 0.11 : 0.055,
            sizeAttenuation: true,
            depthTest: false,
          }),
        );
        points.renderOrder = 12;
        root.add(points);
        if (props.componentMode === 'vertex' && props.selectedIndices.length) {
          const selectedPoints = new THREE.Points(
            selectedVertexGeometry(mesh, props.selectedIndices),
            new THREE.PointsMaterial({
              color: 0xffc35a,
              size: 0.16,
              sizeAttenuation: true,
              depthTest: false,
            }),
          );
          selectedPoints.renderOrder = 16;
          root.add(selectedPoints);
        }
        if (props.componentMode === 'edge') {
          const fullEdges = makeOverlayLines(edgesGeometry(mesh), 0x8aa8ad, 0.64);
          fullEdges.renderOrder = 10;
          root.add(fullEdges);
          if (props.seamEdges.length) {
            const seamLines = makeOverlayLines(seamEdgeGeometry(mesh, props.seamEdges), 0xff5a4e, 1);
            seamLines.renderOrder = 18;
            root.add(seamLines);
          }
          if (props.selectedIndices.length) {
            const selectedEdges = makeOverlayLines(selectedEdgeGeometry(mesh, props.selectedIndices), 0xffc35a, 1);
            selectedEdges.renderOrder = 16;
            root.add(selectedEdges);
          }
        }
        if (props.componentMode === 'face') {
          const selectedFaces = new THREE.Mesh(
            selectedFaceGeometry(mesh, props.selectedIndices),
            new THREE.MeshBasicMaterial({
              color: 0xffb24c,
              transparent: true,
              opacity: 0.46,
              side: THREE.DoubleSide,
              depthTest: false,
            }),
          );
          selectedFaces.renderOrder = 14;
          root.add(selectedFaces);
        }
      }
    }
    modelRoot?.add(root);
  }
  pruneObjectTextures(new Set(latestEvaluated.map((item) => item.object.id)));

  const active = objectRoots.get(props.selectedObjectId);
  if (active && !props.paintBrush && !props.seamMode) {
    if (props.componentMode === 'object') {
      transformPivot = active;
      attachTransform();
    } else if (
      selectedObject.value
      && objectCanEditComponents(selectedObject.value)
      && props.selectedIndices.length
    ) {
      const mesh = selectedObject.value.mesh!;
      const indices = props.componentMode === 'face'
        ? [...new Set(props.selectedIndices.flatMap((faceIndex) => mesh.faces[faceIndex] || []))]
        : props.componentMode === 'edge'
          ? [...new Set(props.selectedIndices.flatMap((edgeIndex) => meshEdges(mesh)[edgeIndex] || []))]
          : props.selectedIndices;
      const points = indices.map((index) => mesh.vertices[index]).filter(Boolean);
      if (points.length) {
        const center = points.reduce<FreeVec3>((sum, point) => [
          sum[0] + point[0], sum[1] + point[1], sum[2] + point[2],
        ], [0, 0, 0]).map((value) => value / points.length) as FreeVec3;
        active.updateMatrixWorld(true);
        const world = active.localToWorld(new THREE.Vector3(...scaledVertex(center)));
        transformPivot = new THREE.Object3D();
        transformPivot.position.copy(world);
        scene.add(transformPivot);
        attachTransform();
      } else {
        transformPivot = null;
        transform.detach();
      }
    } else {
      transformPivot = null;
      transform.detach();
    }
  } else {
    transformPivot = null;
    transform.detach();
  }
  if (renderer && scene && camera) renderer.render(scene, camera);
}

function createStage(): void {
  if (!scene) return;
  const ambient = new THREE.HemisphereLight(0xe7f0ef, 0x20272d, 2.1);
  const key = new THREE.DirectionalLight(0xfff5e6, 2.4);
  key.position.set(7, 11, 6);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  const fill = new THREE.DirectionalLight(0xa8dcd7, 1.2);
  fill.position.set(-8, 5, -5);
  scene.add(ambient, key, fill);

  const grid = new THREE.GridHelper(18, 36, 0x6b8588, 0x38474b);
  const gridMaterial = grid.material as THREE.Material;
  gridMaterial.transparent = true;
  gridMaterial.opacity = 0.42;
  scene.add(grid);

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(18, 48),
    new THREE.MeshStandardMaterial({ color: 0x233136, roughness: 0.9 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.012;
  floor.receiveShadow = true;
  scene.add(floor);
  modelRoot = new THREE.Group();
  scene.add(modelRoot);
}

function resize(): void {
  if (!renderer || !camera || !host.value) return;
  const rect = host.value.getBoundingClientRect();
  const width = Math.max(1, Math.round(rect.width));
  const height = Math.max(1, Math.round(rect.height));
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}

function render(): void {
  raf = requestAnimationFrame(render);
  if (renderer && scene && camera) {
    orbit?.update();
    renderer.render(scene, camera);
  }
}

function fit(): void {
  if (!camera || !orbit || !modelRoot) return;
  modelRoot.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(modelRoot);
  if (bounds.isEmpty()) return;
  const sphere = bounds.getBoundingSphere(new THREE.Sphere());
  const direction = camera.position.clone().sub(orbit.target);
  if (direction.lengthSq() < 1e-8) direction.set(1, 0.75, 1);
  direction.normalize();
  const vertical = sphere.radius / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const horizontal = vertical / Math.max(0.2, camera.aspect);
  const distance = Math.max(2.2, Math.max(vertical, horizontal) * 1.15);
  camera.position.copy(sphere.center).add(direction.multiplyScalar(distance));
  orbit.target.copy(sphere.center);
  orbit.update();
}

function normalizedPointer(event: PointerEvent): [number, number] | null {
  const element = canvas.value;
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  return [
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1,
  ];
}

let brushScreenSpan = { x: 1, y: 1 };

function refreshBrushSpan(): void {
  if (!camera) return;
  const target = objectRoots.get(props.selectedObjectId) || modelRoot;
  if (!target) return;
  const box = new THREE.Box3().setFromObject(target);
  if (box.isEmpty()) return;
  const corners = [
    new THREE.Vector3(box.min.x, box.min.y, box.min.z),
    new THREE.Vector3(box.max.x, box.min.y, box.min.z),
    new THREE.Vector3(box.min.x, box.max.y, box.min.z),
    new THREE.Vector3(box.max.x, box.max.y, box.min.z),
    new THREE.Vector3(box.min.x, box.min.y, box.max.z),
    new THREE.Vector3(box.max.x, box.min.y, box.max.z),
    new THREE.Vector3(box.min.x, box.max.y, box.max.z),
    new THREE.Vector3(box.max.x, box.max.y, box.max.z),
  ];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const corner of corners) {
    const projected = corner.clone().project(camera);
    minX = Math.min(minX, projected.x);
    maxX = Math.max(maxX, projected.x);
    minY = Math.min(minY, projected.y);
    maxY = Math.max(maxY, projected.y);
  }
  brushScreenSpan = {
    x: Math.max(0.02, maxX - minX),
    y: Math.max(0.02, maxY - minY),
  };
}

function updateBrushCursor(event: PointerEvent): void {
  const element = canvas.value;
  const brush = props.paintBrush;
  if (!element || !brush) {
    brushCursor.value = null;
    return;
  }
  const rect = element.getBoundingClientRect();
  if (!rect.width || !rect.height) {
    brushCursor.value = null;
    return;
  }
  if (paintStroke) refreshBrushSpan();
  const raw = brush.radius * Math.max(brushScreenSpan.x, brushScreenSpan.y) * Math.max(rect.width, rect.height);
  const cap = Math.min(rect.width, rect.height) * 0.9;
  const diameter = Math.max(7, Math.min(cap, raw));
  brushCursor.value = {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
    diameter,
  };
}

function nearestVertex(component: string, point: [number, number]): number | null {
  if (!canvas.value || !camera || !selectedObject.value?.mesh) return null;
  const root = objectRoots.get(selectedObject.value.id);
  if (!root) return null;
  const rect = canvas.value.getBoundingClientRect();
  const pointerX = (point[0] + 1) * 0.5 * rect.width;
  const pointerY = (1 - point[1]) * 0.5 * rect.height;
  let best = Infinity;
  let bestIndex = -1;
  root.updateMatrixWorld(true);
  const vertices = selectedObject.value.mesh.vertices;
  for (let index = 0; index < vertices.length; index += 1) {
    const world = root.localToWorld(new THREE.Vector3(...scaledVertex(vertices[index])));
    const projected = world.project(camera);
    const x = (projected.x + 1) * 0.5 * rect.width;
    const y = (1 - projected.y) * 0.5 * rect.height;
    const distance = Math.hypot(pointerX - x, pointerY - y);
    if (distance < best) {
      best = distance;
      bestIndex = index;
    }
  }
  return best <= (component === 'edge' ? 10 : 13) ? bestIndex : null;
}

function nearestEdge(point: [number, number]): number | null {
  if (!canvas.value || !camera || !selectedObject.value?.mesh) return null;
  const root = objectRoots.get(selectedObject.value.id);
  if (!root) return null;
  const rect = canvas.value.getBoundingClientRect();
  const px = (point[0] + 1) * 0.5 * rect.width;
  const py = (1 - point[1]) * 0.5 * rect.height;
  const vertices = selectedObject.value.mesh.vertices;
  root.updateMatrixWorld(true);
  let best = Infinity;
  let bestEdge = -1;
  meshEdges(selectedObject.value.mesh).forEach(([a, b], index) => {
    const wa = root.localToWorld(new THREE.Vector3(...scaledVertex(vertices[a]))).project(camera!);
    const wb = root.localToWorld(new THREE.Vector3(...scaledVertex(vertices[b]))).project(camera!);
    const ax = (wa.x + 1) * 0.5 * rect.width;
    const ay = (1 - wa.y) * 0.5 * rect.height;
    const bx = (wb.x + 1) * 0.5 * rect.width;
    const by = (1 - wb.y) * 0.5 * rect.height;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
    const distance = Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
    if (distance < best) {
      best = distance;
      bestEdge = index;
    }
  });
  return best <= 9 ? bestEdge : null;
}

function raycastSurface(point: [number, number]): { object: FreeModelObject; uv: [number, number] } | null {
  if (!camera || !props.paintBrush) return null;
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(new THREE.Vector2(point[0], point[1]), camera);
  const hit = raycaster.intersectObjects([...objectMeshes.values()], false)[0];
  if (!hit || !hit.uv) return null;
  const objectId = String(hit.object.userData.objectId || '');
  const object = props.document.objects.find((item) => item.id === objectId);
  if (!object) return null;
  return { object, uv: [hit.uv.x, hit.uv.y] };
}

function stampSegment(object: FreeModelObject, from: [number, number], to: [number, number]): void {
  const brush = props.paintBrush;
  if (!brush) return;
  const distance = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const step = Math.max(brush.radius * 0.3, 1e-4);
  const steps = Math.min(48, Math.max(1, Math.ceil(distance / step)));
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    stampObjectPaint(object, [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t], brush);
  }
}

function onPointerDown(event: PointerEvent): void {
  pointerDown = [event.clientX, event.clientY];
  updateBrushCursor(event);
  if (draggingTransform || !props.paintBrush) return;
  const point = normalizedPointer(event);
  if (!point) return;
  const target = raycastSurface(point);
  if (!target) return;
  paintStroke = { objectId: target.object.id, lastUv: target.uv };
  stampObjectPaint(target.object, target.uv, props.paintBrush);
  if (orbit) orbit.enabled = false;
  if (transform) transform.enabled = false;
}

function onPointerMove(event: PointerEvent): void {
  updateBrushCursor(event);
  if (paintStroke && props.paintBrush) {
    const point = normalizedPointer(event);
    if (!point) return;
    const target = raycastSurface(point);
    if (target && target.object.id === paintStroke.objectId) {
      stampSegment(target.object, paintStroke.lastUv, target.uv);
      paintStroke.lastUv = target.uv;
    }
    hoverPoint.value = null;
    return;
  }
  if (draggingTransform || !canvas.value || !camera || !selectedObject.value?.mesh) {
    hoverPoint.value = null;
    return;
  }
  if (props.componentMode === 'object') return;
  if (!objectCanEditComponents(selectedObject.value)) return;
  const point = normalizedPointer(event);
  if (!point) return;
  const rect = canvas.value.getBoundingClientRect();
  const pointerX = (point[0] + 1) * 0.5 * rect.width;
  const pointerY = (1 - point[1]) * 0.5 * rect.height;
  const root = objectRoots.get(selectedObject.value.id);
  if (!root) return;
  root.updateMatrixWorld(true);
  let nearest = Infinity;
  const vertices = selectedObject.value.mesh.vertices;
  for (const vertex of vertices) {
    const world = root.localToWorld(new THREE.Vector3(...scaledVertex(vertex))).project(camera);
    const x = (world.x + 1) * 0.5 * rect.width;
    const y = (1 - world.y) * 0.5 * rect.height;
    nearest = Math.min(nearest, Math.hypot(pointerX - x, pointerY - y));
  }
  hoverPoint.value = nearest < 10 ? [event.clientX, event.clientY] : null;
}

function onPointerUp(event: PointerEvent): void {
  if (paintStroke) {
    const strokeObjectId = paintStroke.objectId;
    const object = props.document.objects.find((item) => item.id === strokeObjectId);
    const image = object ? serializeObjectPaint(object) : null;
    if (object) emit('paint-commit', { id: object.id, image });
    paintStroke = null;
    if (orbit) orbit.enabled = true;
    if (transform) transform.enabled = true;
    return;
  }
  if (draggingTransform || !transform) return;
  if (pointerDown && Math.hypot(event.clientX - pointerDown[0], event.clientY - pointerDown[1]) > 4) return;
  const point = normalizedPointer(event);
  if (!point || !camera) return;
  const additive = event.shiftKey;
  if (props.seamMode) {
    if (!selectedObject.value?.mesh || !objectCanEditComponents(selectedObject.value)) return;
    const hitIndex = nearestEdge(point);
    if (hitIndex !== null) emit('toggle-seam', hitIndex);
    return;
  }
  if (props.componentMode === 'object' || props.componentMode === 'face') {
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(point[0], point[1]), camera);
    const intersections = raycaster.intersectObjects([...objectMeshes.values()], false);
    const hit = intersections[0];
    if (!hit) {
      if (props.componentMode === 'face') emit('select-component', { indices: [], additive: false });
      return;
    }
    const objectId = String(hit.object.userData.objectId || '');
    if (props.componentMode === 'object') {
      emit('select-object', objectId);
      return;
    }
    if (objectId !== props.selectedObjectId) {
      emit('select-object', objectId);
      return;
    }
    const faceMap = hit.object.userData.faceMap as number[] | undefined;
    const faceIndex = faceMap?.[Math.max(0, hit.faceIndex ?? 0)];
    if (faceIndex === undefined) return;
    const current = additive ? props.selectedIndices : [];
    const next = current.includes(faceIndex)
      ? current.filter((index) => index !== faceIndex)
      : [...current, faceIndex];
    emit('select-component', { indices: next, additive });
    return;
  }
  if (!selectedObject.value?.mesh || !objectCanEditComponents(selectedObject.value)) return;
  const hitIndex = props.componentMode === 'vertex'
    ? nearestVertex('vertex', point)
    : nearestEdge(point);
  if (hitIndex === null) {
    emit('select-component', { indices: [], additive: false });
    return;
  }
  const current = additive ? props.selectedIndices : [];
  const next = current.includes(hitIndex)
    ? current.filter((index) => index !== hitIndex)
    : [...current, hitIndex];
  emit('select-component', { indices: next, additive });
}

function onPointerLeave(): void {
  hoverPoint.value = null;
  brushCursor.value = null;
  if (!paintStroke) return;
  const strokeObjectId = paintStroke.objectId;
  const object = props.document.objects.find((item) => item.id === strokeObjectId);
  const image = object ? serializeObjectPaint(object) : null;
  if (object) emit('paint-commit', { id: object.id, image });
  paintStroke = null;
  if (orbit) orbit.enabled = true;
  if (transform) transform.enabled = true;
}

function onTransformStart(): void {
  draggingTransform = true;
  if (orbit) orbit.enabled = false;
  if (transformPivot) dragBasePivotWorld = transformPivot.getWorldPosition(new THREE.Vector3());
}

function onTransformEnd(): void {
  draggingTransform = false;
  if (orbit) orbit.enabled = true;
  if (!transform || !transformPivot) return;
  if (props.componentMode === 'object') {
    const id = props.selectedObjectId;
    if (!id) return;
    emit('commit-object', {
      id,
      positionMm: [
        transformPivot.position.x / SCENE_SCALE,
        transformPivot.position.y / SCENE_SCALE,
        transformPivot.position.z / SCENE_SCALE,
      ],
      rotationDeg: [
        THREE.MathUtils.radToDeg(transformPivot.rotation.x),
        THREE.MathUtils.radToDeg(transformPivot.rotation.y),
        THREE.MathUtils.radToDeg(transformPivot.rotation.z),
      ],
      scale: [
        transformPivot.scale.x,
        transformPivot.scale.y,
        transformPivot.scale.z,
      ],
    });
    return;
  }
  const object = selectedObject.value;
  const active = object ? objectRoots.get(object.id) : null;
  if (!object || !active || !dragBasePivotWorld || !props.selectedIndices.length) return;
  active.updateMatrixWorld(true);
  const localStart = active.worldToLocal(dragBasePivotWorld.clone());
  const localEnd = active.worldToLocal(transformPivot.position.clone());
  const delta = localEnd.sub(localStart).multiplyScalar(1 / SCENE_SCALE);
  emit('commit-components', {
    id: object.id,
    indices: props.selectedIndices,
    deltaMm: [delta.x, delta.y, delta.z],
  });
  dragBasePivotWorld = null;
}

function onTransformModeChange(): void {
  transform?.setMode(props.transformMode);
}

onMounted(() => {
  const element = canvas.value;
  const parent = host.value;
  if (!element || !parent) return;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas: element,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
  } catch {
    status.value = 'fallback';
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(42, 1, 0.05, 100);
  camera.position.set(9.2, 6.8, 10.6);
  camera.lookAt(0, 1.7, 0);
  orbit = new OrbitControls(camera, element);
  orbit.enableDamping = true;
  orbit.dampingFactor = 0.08;
  orbit.target.set(0, 1.7, 0);
  orbit.minDistance = 1.4;
  orbit.maxDistance = 40;
  orbit.autoRotate = false;
  orbit.mouseButtons = {
    LEFT: THREE.MOUSE.ROTATE,
    MIDDLE: THREE.MOUSE.DOLLY,
    RIGHT: THREE.MOUSE.PAN,
  };
  transform = new TransformControls(camera, element);
  transform.setSize(0.82);
  transform.addEventListener('mouseDown', onTransformStart);
  transform.addEventListener('mouseUp', onTransformEnd);
  scene.add(transform.getHelper());
  createStage();
  resize();
  status.value = 'ready';
  rebuildScene();
  requestAnimationFrame(() => fit());
  raf = requestAnimationFrame(render);
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(parent);
  } else {
    window.addEventListener('resize', resize);
  }
});

watch(
  () => [
    props.document,
    props.selectedObjectId,
    props.componentMode,
    props.selectedIndices,
    props.paintBrush,
    props.seamEdges,
    props.seamMode,
  ],
  () => {
    if (!draggingTransform && !paintStroke) rebuildScene();
  },
  { deep: true },
);

watch(() => props.transformMode, onTransformModeChange);

onBeforeUnmount(() => {
  cancelAnimationFrame(raf);
  resizeObserver?.disconnect();
  resizeObserver = null;
  window.removeEventListener('resize', resize);
  transform?.removeEventListener('mouseDown', onTransformStart);
  transform?.removeEventListener('mouseUp', onTransformEnd);
  transform?.dispose();
  transform = null;
  orbit?.dispose();
  orbit = null;
  if (modelRoot) disposeTree(modelRoot);
  modelRoot = null;
  scene = null;
  camera = null;
  renderer?.dispose();
  renderer = null;
});

defineExpose({ fit });
</script>

<style scoped>
.fmv {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 280px;
  overflow: hidden;
  background:
    radial-gradient(circle at 50% 32%, #38474b 0%, #263238 42%, #1c2529 100%);
  isolation: isolate;
}

.fmv-canvas {
  width: 100%;
  height: 100%;
  display: block;
  outline: none;
  cursor: grab;
  touch-action: none;
}

.fmv-canvas:active {
  cursor: grabbing;
}

.fmv.is-painting .fmv-canvas {
  cursor: none;
}

.fmv-brush-cursor {
  position: absolute;
  transform: translate(-50%, -50%);
  border: 1.5px solid rgba(255, 205, 140, 0.92);
  border-radius: 50%;
  background: radial-gradient(circle, rgba(255, 205, 140, 0.18) 0%, rgba(255, 205, 140, 0) 70%);
  pointer-events: none;
  z-index: 3;
  box-shadow: 0 0 0 1px rgba(20, 28, 31, 0.4);
}

.fmv-brush-cursor.is-erase {
  border-color: rgba(240, 120, 110, 0.92);
  border-style: dashed;
  background: radial-gradient(circle, rgba(240, 120, 110, 0.14) 0%, rgba(240, 120, 110, 0) 70%);
}

.fmv-axis {
  position: absolute;
  top: 11px;
  right: 11px;
  width: 48px;
  height: 48px;
  display: grid;
  place-items: center;
  border: 1px solid rgba(182, 206, 208, 0.24);
  border-radius: 50%;
  color: rgba(221, 235, 234, 0.62);
  background: rgba(20, 28, 31, 0.55);
  font: 700 8px/1 var(--font-mono);
  pointer-events: none;
}

.fmv-axis span {
  position: absolute;
}

.fmv-axis .x { color: #f17c68; transform: translate(13px, 8px); }
.fmv-axis .y { color: #79c69d; transform: translate(-11px, -10px); }
.fmv-axis .z { color: #6cacdf; transform: translate(-2px, 14px); }

.fmv-mode-hint {
  position: absolute;
  left: 12px;
  bottom: 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 9px;
  border: 1px solid rgba(184, 209, 210, 0.18);
  border-radius: 5px;
  color: #dce9e7;
  background: rgba(18, 26, 29, 0.72);
  box-shadow: 0 4px 16px rgba(4, 10, 12, 0.22);
  backdrop-filter: blur(8px);
  pointer-events: none;
}

.fmv-mode-hint strong { font-size: 10px; }
.fmv-mode-hint span { color: #91a8a9; font-size: 8px; }

.fmv-fallback {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 6px;
  color: #a6b7b7;
  background: #1f292d;
  text-align: center;
}

.fmv-fallback strong { color: #e7efed; font-size: 12px; }
.fmv-fallback span { font-size: 10px; }
</style>
