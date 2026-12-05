<template>
  <section class="design-scene" aria-label="智造设计三维工作视口">
    <canvas
      ref="canvasRef"
      class="design-scene-canvas"
      tabindex="0"
      aria-label="可旋转和缩放的住宅三维模型"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @pointerleave="onPointerUp"
      @wheel.prevent="onWheel"
      @dblclick="focusSelected"
      @keydown="onKeyDown"
    />

    <div class="scene-atmosphere" aria-hidden="true" />

    <div class="scene-head">
      <span class="scene-kicker">
        <span class="scene-live-dot" />
        {{ sceneLabel }}
      </span>
      <strong>{{ presentationTitle }}</strong>
      <small>{{ presentationHint }}</small>
    </div>

    <div v-if="loading" class="scene-state" role="status">
      <span class="scene-loader" />
      <strong>正在载入真实材质与家具</strong>
      <small>{{ loadingMessage }}</small>
    </div>

    <div v-if="errorMessage" class="scene-state is-error" role="alert">
      <strong>三维视口载入失败</strong>
      <small>{{ errorMessage }}</small>
      <button type="button" @click="retry">重新载入</button>
    </div>

    <div
      v-if="showRoomHotspots"
      class="room-hotspots"
      aria-label="房间入口"
    >
      <button
        v-for="room in visibleRooms"
        :key="room.id"
        type="button"
        :style="{ left: `${room.hotspot[0]}%`, top: `${room.hotspot[1]}%` }"
        :class="{ active: room.id === roomId }"
        @click="emit('enter-room', room.id)"
      >
        <span />
        {{ room.name }}
      </button>
    </div>

    <div class="scene-scale" aria-hidden="true">
      <span />
      <strong>{{ domain === 'mechanical' ? '120 mm' : '2 400 mm' }}</strong>
    </div>

    <div class="scene-help" aria-hidden="true">
      <span>拖动旋转</span>
      <span>滚轮缩放</span>
      <span>双击聚焦</span>
    </div>

    <div v-if="assetStatus" class="scene-assets" role="status">
      <span>{{ assetStatus }}</span>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {
  DESIGN_ROOMS,
  type DesignDomain,
  type DesignPresentation,
  type DesignRoom,
} from './designStudioModel';

const props = withDefaults(defineProps<{
  domain: DesignDomain;
  presentation: DesignPresentation;
  floor: 'floor1' | 'floor2';
  selectedObjectId?: string;
  roomId?: string;
  quality?: 'realtime' | 'realistic' | 'photo';
}>(), {
  selectedObjectId: 'sofa-linen',
  roomId: 'living',
  quality: 'realistic',
});

const emit = defineEmits<{
  (event: 'select', objectId: string): void;
  (event: 'enter-room', roomId: string): void;
  (event: 'ready'): void;
  (event: 'error', message: string): void;
}>();

const canvasRef = ref<HTMLCanvasElement | null>(null);
const loading = ref(true);
const loadingMessage = ref('准备材质');
const errorMessage = ref('');
const assetStatus = ref('');

let renderer: THREE.WebGLRenderer | null = null;
let scene: THREE.Scene | null = null;
let camera: THREE.PerspectiveCamera | null = null;
let resizeObserver: ResizeObserver | null = null;
let animationFrame = 0;
let disposed = false;
let loadingManager: THREE.LoadingManager | undefined;
let readyEmitted = false;
let assetStatusTimer: number | null = null;

const shellGroup = new THREE.Group();
const floorOneGroup = new THREE.Group();
const floorTwoGroup = new THREE.Group();
const furnitureGroup = new THREE.Group();
const furnitureTwoGroup = new THREE.Group();
const plantFallbackGroup = new THREE.Group();
const structureGroup = new THREE.Group();
const siteGroup = new THREE.Group();
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const interactiveMeshes: THREE.Object3D[] = [];
const textureCache = new Map<string, THREE.Texture>();

const orbit = {
  yaw: 0.64,
  pitch: 0.34,
  radius: 23,
  target: new THREE.Vector3(0, 2.4, 0),
};
let dragStart: { x: number; y: number; yaw: number; pitch: number; moved: boolean } | null = null;

const sceneLabel = computed(() => {
  if (props.domain === 'mechanical') return 'MB-120 · 实时工作视口';
  if (props.domain === 'structure') return '结构模型 · 轴网与构件';
  if (props.presentation === 'tour') return '人眼看房 · 实时';
  if (props.presentation === 'exterior') return '住宅外观 · 实时';
  return `${props.floor === 'floor2' ? 'F2' : 'F1'} · 实时剖切`;
});

const presentationTitle = computed(() => {
  if (props.domain === 'architecture') return props.presentation === 'exterior' ? '完整建筑外观' : '建筑空间';
  if (props.domain === 'interior') return props.presentation === 'tour' ? roomName(props.roomId) : '室内剖切';
  if (props.domain === 'structure') return '结构与轴网';
  return '机械零件';
});

const presentationHint = computed(() => {
  if (props.presentation === 'tour') return 'WASD / 方向键移动，Esc 退出人眼视角';
  if (props.domain === 'structure') return '结构墙、梁柱与楼板为演示语义构件';
  if (props.domain === 'mechanical') return '当前为工程图与几何演示，不是 B-Rep 实体';
  return 'PBR 材质 · 环境光 · 可旋转工作视口';
});

const visibleRooms = computed(() => DESIGN_ROOMS.filter((room) => room.floor === props.floor));
const showRoomHotspots = computed(() => ['cutaway', 'frame', 'floor1', 'floor2'].includes(props.presentation));

function assetUrl(path: string): string {
  const base = import.meta.env.BASE_URL || '/';
  return `${base.replace(/\/?$/, '/')}design-studio/${path.replace(/^\/+/, '')}`;
}

function showAssetStatus(message: string, duration = 3600): void {
  assetStatus.value = message;
  if (assetStatusTimer !== null) window.clearTimeout(assetStatusTimer);
  assetStatusTimer = window.setTimeout(() => {
    assetStatus.value = '';
    assetStatusTimer = null;
  }, duration);
}

function markSceneReady(message = ''): void {
  if (disposed) return;
  loading.value = false;
  if (message) showAssetStatus(message, 4200);
  if (readyEmitted) return;
  readyEmitted = true;
  emit('ready');
}

function roomName(roomId = 'living'): string {
  return DESIGN_ROOMS.find((room) => room.id === roomId)?.name || '客厅 · 会客区';
}

function disposeMaterial(material: THREE.Material | THREE.Material[]): void {
  const list = Array.isArray(material) ? material : [material];
  for (const item of list) {
    for (const value of Object.values(item)) {
      if (value instanceof THREE.Texture && !textureCache.has(value.uuid)) value.dispose();
    }
    item.dispose();
  }
}

function disposeGroup(group: THREE.Object3D): void {
  group.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.geometry.dispose();
    disposeMaterial(child.material);
  });
  group.clear();
}

function texture(path: string, srgb = false, repeat = 1): THREE.Texture {
  const key = `${path}:${srgb}:${repeat}`;
  const cached = textureCache.get(key);
  if (cached) return cached;
  const map = new THREE.TextureLoader(loadingManager).load(assetUrl(path));
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(repeat, repeat);
  map.anisotropy = Math.min(renderer?.capabilities.getMaxAnisotropy() || 4, 8);
  if (srgb) map.colorSpace = THREE.SRGBColorSpace;
  textureCache.set(key, map);
  return map;
}

function pbrMaterial(options: {
  color: number;
  diffuse: string;
  arm?: string;
  normal?: string;
  repeat?: number;
  roughness?: number;
  metalness?: number;
}): THREE.MeshStandardMaterial {
  const repeat = options.repeat || 1;
  const material = new THREE.MeshStandardMaterial({
    color: options.color,
    map: texture(options.diffuse, true, repeat),
    roughness: options.roughness ?? 0.72,
    metalness: options.metalness ?? 0.02,
  });
  if (options.normal) material.normalMap = texture(options.normal, false, repeat);
  if (options.arm) {
    const arm = texture(options.arm, false, repeat);
    material.roughnessMap = arm;
    material.metalnessMap = arm;
    material.aoMap = arm;
  }
  return material;
}

function addBox(
  parent: THREE.Object3D,
  size: [number, number, number],
  position: [number, number, number],
  material: THREE.Material,
  objectId?: string,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (objectId) {
    mesh.userData.objectId = objectId;
    interactiveMeshes.push(mesh);
  }
  parent.add(mesh);
  return mesh;
}

function addRoundedBox(
  parent: THREE.Object3D,
  size: [number, number, number],
  radius: number,
  position: [number, number, number],
  material: THREE.Material,
  objectId?: string,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(...size, 4, radius), material);
  mesh.position.set(...position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (objectId) {
    mesh.userData.objectId = objectId;
    interactiveMeshes.push(mesh);
  }
  parent.add(mesh);
  return mesh;
}

function addCylinder(
  parent: THREE.Object3D,
  radiusTop: number,
  radiusBottom: number,
  height: number,
  segments: number,
  position: [number, number, number],
  material: THREE.Material,
  objectId?: string,
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments),
    material,
  );
  mesh.position.set(...position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (objectId) {
    mesh.userData.objectId = objectId;
    interactiveMeshes.push(mesh);
  }
  parent.add(mesh);
  return mesh;
}

function buildSite(materials: {
  grass: THREE.Material;
  slab: THREE.Material;
}): void {
  disposeGroup(siteGroup);

  const site = new THREE.Mesh(new THREE.CircleGeometry(32, 96), materials.grass);
  site.rotation.x = -Math.PI / 2;
  site.position.y = -0.1;
  site.receiveShadow = true;
  siteGroup.add(site);

  const slab = addBox(siteGroup, [17.2, 0.32, 11.2], [0, 0.06, 0], materials.slab);
  slab.receiveShadow = true;

  const pathMaterial = new THREE.MeshStandardMaterial({ color: 0xd8d4c9, roughness: 0.94 });
  addBox(siteGroup, [2.8, 0.05, 5.2], [3.9, 0.22, 7.8], pathMaterial);
}

function addWindow(
  parent: THREE.Object3D,
  position: [number, number, number],
  size: [number, number],
  vertical = false,
): void {
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0xb7d2d8,
    metalness: 0.05,
    roughness: 0.18,
    transmission: 0.24,
    transparent: true,
    opacity: 0.64,
    thickness: 0.03,
  });
  const frame = new THREE.MeshStandardMaterial({ color: 0x313a3a, roughness: 0.44, metalness: 0.5 });
  const [width, height] = size;
  const rotation: [number, number, number] = vertical
    ? [0, Math.PI / 2, 0]
    : [0, 0, 0];
  const glassMesh = addBox(parent, [width, height, 0.035], position, glass, 'window-south');
  glassMesh.rotation.set(...rotation);
  const frameGroup = new THREE.Group();
  frameGroup.position.set(...position);
  frameGroup.rotation.set(...rotation);
  addBox(frameGroup, [width + 0.16, 0.08, 0.08], [0, height / 2, 0], frame);
  addBox(frameGroup, [width + 0.16, 0.08, 0.08], [0, -height / 2, 0], frame);
  addBox(frameGroup, [0.08, height, 0.08], [-width / 2, 0, 0], frame);
  addBox(frameGroup, [0.08, height, 0.08], [width / 2, 0, 0], frame);
  addBox(frameGroup, [0.06, height, 0.06], [0, 0, 0], frame);
  parent.add(frameGroup);
}

function buildHouse(materials: {
  wall: THREE.Material;
  wallDark: THREE.Material;
  wood: THREE.Material;
  roof: THREE.Material;
  concrete: THREE.Material;
}): void {
  disposeGroup(shellGroup);
  disposeGroup(floorOneGroup);
  disposeGroup(floorTwoGroup);
  disposeGroup(structureGroup);
  interactiveMeshes.length = 0;

  addBox(floorOneGroup, [13.6, 0.18, 8.5], [0, 0.24, 0], materials.wood, 'slab-floor2');
  addBox(floorOneGroup, [13.6, 2.9, 0.24], [0, 1.65, -4.1], materials.wall, 'wall-living-south');
  addBox(floorOneGroup, [0.24, 2.9, 8.4], [-6.7, 1.65, 0], materials.wall, 'wall-living-south');
  addBox(floorOneGroup, [0.24, 2.9, 8.4], [6.7, 1.65, 0], materials.wallDark, 'wall-living-south');
  addBox(floorOneGroup, [5.2, 2.9, 0.24], [-4.2, 1.65, 4.1], materials.wall, 'wall-living-south');
  addBox(floorOneGroup, [3.1, 2.9, 0.24], [5.25, 1.65, 4.1], materials.wallDark, 'wall-living-south');
  addBox(floorOneGroup, [5.3, 0.7, 0.24], [0, 2.85, 4.1], materials.wall, 'wall-living-south');
  addWindow(floorOneGroup, [0.2, 1.55, 4.2], [5.2, 2.35]);

  addBox(floorOneGroup, [13.7, 0.18, 8.6], [0, 3.14, 0], materials.concrete, 'ceiling-floor2');
  addBox(floorTwoGroup, [10.9, 2.65, 0.24], [0, 4.55, -3.4], materials.wall, 'wall-floor2');
  addBox(floorTwoGroup, [0.24, 2.65, 6.8], [-5.45, 4.55, 0], materials.wall, 'wall-floor2');
  addBox(floorTwoGroup, [0.24, 2.65, 6.8], [5.45, 4.55, 0], materials.wallDark, 'wall-floor2');
  addBox(floorTwoGroup, [2.2, 2.65, 0.24], [-4.35, 4.55, 3.4], materials.wall, 'wall-floor2');
  addBox(floorTwoGroup, [2.4, 2.65, 0.24], [4.2, 4.55, 3.4], materials.wallDark, 'wall-floor2');
  addBox(floorTwoGroup, [3.5, 0.9, 0.24], [0, 5.55, 3.4], materials.wall, 'wall-floor2');
  addWindow(floorTwoGroup, [-2.7, 4.65, 3.55], [2.4, 1.55]);
  addWindow(floorTwoGroup, [3.2, 4.65, 3.55], [2.2, 1.55]);
  addWindow(floorTwoGroup, [-5.62, 4.52, -0.8], [2.5, 1.65], true);
  addBox(floorTwoGroup, [11.5, 0.22, 7.2], [0, 5.92, 0], materials.roof);

  const columnMaterial = new THREE.MeshStandardMaterial({
    color: 0x6f7774,
    roughness: 0.7,
    metalness: 0.04,
    wireframe: true,
  });
  for (const x of [-5.6, 0, 5.6]) {
    for (const z of [-3.4, 0, 3.4]) {
      const column = addBox(structureGroup, [0.28, 5.8, 0.28], [x, 2.9, z], columnMaterial, 'frame-column-a1');
      column.castShadow = false;
    }
  }
  addBox(structureGroup, [13.8, 0.16, 8.6], [0, 3.12, 0], columnMaterial, 'slab-floor2');

  shellGroup.add(floorOneGroup, floorTwoGroup, structureGroup);
}

function buildFurniture(materials: {
  linen: THREE.Material;
  marble: THREE.Material;
  oak: THREE.Material;
  oakDark: THREE.Material;
  rug: THREE.Material;
  sage: THREE.Material;
  dark: THREE.Material;
  wall: THREE.Material;
}): void {
  disposeGroup(furnitureGroup);
  disposeGroup(furnitureTwoGroup);
  disposeGroup(plantFallbackGroup);
  addBox(furnitureGroup, [9.2, 1.12, 0.15], [-0.6, 0.8, -3.88], materials.wall);
  addBox(furnitureGroup, [0.15, 1.12, 6.8], [-6.48, 0.8, 0], materials.wall);
  addBox(furnitureGroup, [0.15, 1.12, 6.8], [6.28, 0.8, 0], materials.wall);
  addBox(furnitureTwoGroup, [9.1, 1.05, 0.14], [0, 3.78, -3.2], materials.wall);
  addBox(furnitureTwoGroup, [0.14, 1.05, 6.1], [-5.25, 3.78, 0], materials.wall);
  addBox(furnitureTwoGroup, [0.14, 1.05, 6.1], [5.25, 3.78, 0], materials.wall);

  const sofa = addRoundedBox(furnitureGroup, [3.3, 0.5, 1.25], 0.12, [-2.7, 0.62, -0.3], materials.linen, 'sofa-linen');
  sofa.rotation.y = 0.08;
  addRoundedBox(furnitureGroup, [3.45, 0.72, 0.2], 0.08, [-2.7, 1.05, -0.95], materials.linen, 'sofa-linen');
  addRoundedBox(furnitureGroup, [0.22, 0.6, 1.25], 0.07, [-4.42, 0.83, -0.3], materials.linen, 'sofa-linen');
  addRoundedBox(furnitureGroup, [0.22, 0.6, 1.25], 0.07, [-0.98, 0.83, -0.3], materials.linen, 'sofa-linen');
  addRoundedBox(furnitureGroup, [1.02, 0.16, 0.92], 0.07, [-3.55, 0.83, -0.25], materials.linen, 'sofa-linen');
  addRoundedBox(furnitureGroup, [1.02, 0.16, 0.92], 0.07, [-2.0, 0.83, -0.25], materials.linen, 'sofa-linen');
  addRoundedBox(furnitureGroup, [0.48, 0.48, 0.12], 0.04, [-3.75, 1.05, -0.72], materials.sage, 'sofa-linen').rotation.z = -0.16;
  addRoundedBox(furnitureGroup, [0.48, 0.48, 0.12], 0.04, [-1.72, 1.05, -0.72], materials.rug, 'sofa-linen').rotation.z = 0.13;

  addBox(furnitureGroup, [5.1, 0.045, 3.5], [-2.8, 0.35, -0.1], materials.rug, 'rug-warm');
  addCylinder(furnitureGroup, 0.78, 0.78, 0.09, 48, [-2.8, 0.58, 1.25], materials.marble, 'coffee-table-marble');
  addCylinder(furnitureGroup, 0.12, 0.22, 0.45, 20, [-2.8, 0.36, 1.25], materials.oakDark, 'coffee-table-marble');

  addBox(furnitureGroup, [2.6, 0.16, 1.2], [2.7, 0.91, 0.65], materials.oak, 'dining-table-oak');
  for (const [x, z] of [[1.7, -0.1], [3.7, -0.1], [1.7, 1.4], [3.7, 1.4]]) {
    addBox(furnitureGroup, [0.12, 0.68, 0.12], [x, 0.54, z], materials.oakDark, 'dining-table-oak');
  }
  for (const [x, z] of [[1.9, 2.05], [2.75, 2.05], [3.6, 2.05], [1.9, 0.02], [2.75, 0.02], [3.6, 0.02]]) {
    addRoundedBox(furnitureGroup, [0.46, 0.07, 0.46], 0.025, [x, 0.66, z], materials.linen, 'dining-chair-set');
    addRoundedBox(furnitureGroup, [0.42, 0.64, 0.08], 0.025, [x, 0.95, z + (z > 1 ? 0.2 : -0.2)], materials.linen, 'dining-chair-set');
    for (const lx of [-0.16, 0.16]) {
      for (const lz of [-0.16, 0.16]) {
        addBox(furnitureGroup, [0.045, 0.52, 0.045], [x + lx, 0.38, z + lz], materials.oakDark);
      }
    }
  }

  addBox(furnitureGroup, [2.9, 0.92, 1.1], [3.2, 0.8, -2.35], materials.sage, 'kitchen-island');
  addBox(furnitureGroup, [3.02, 0.08, 1.2], [3.2, 1.3, -2.35], materials.marble, 'kitchen-island');
  addBox(furnitureGroup, [2.8, 0.7, 0.55], [-4.3, 0.62, 3.35], materials.oakDark, 'entry-cabinet');

  addRoundedBox(furnitureTwoGroup, [2.5, 0.48, 2.15], 0.08, [2.0, 3.62, 0.2], materials.linen, 'bed-master');
  addRoundedBox(furnitureTwoGroup, [2.28, 0.7, 0.16], 0.06, [2.0, 3.94, -0.94], materials.oak, 'bed-master');
  addBox(furnitureTwoGroup, [3.2, 2.4, 0.6], [4.7, 4.45, 2.45], materials.oak, 'wardrobe-oak');
  addRoundedBox(furnitureTwoGroup, [1.15, 0.46, 2.0], 0.06, [-3.3, 3.6, 0.3], materials.linen, 'bed-child');
  addBox(furnitureTwoGroup, [1.1, 0.08, 0.56], [-1.5, 3.56, 2.3], materials.oak, 'desk-child');
  addBox(furnitureTwoGroup, [1.4, 0.08, 0.68], [1.7, 3.58, 2.3], materials.oakDark, 'desk-study');
  addBox(furnitureTwoGroup, [1.75, 2.15, 0.34], [-2.2, 4.3, 2.7], materials.oakDark, 'bookshelf-study');

  const potMaterial = new THREE.MeshStandardMaterial({ color: 0x9b765d, roughness: 0.86 });
  const leafMaterial = new THREE.MeshStandardMaterial({ color: 0x4f7458, roughness: 0.92 });
  addCylinder(plantFallbackGroup, 0.2, 0.15, 0.38, 24, [4.8, 0.54, 2.5], potMaterial);
  for (const [x, y, z, scale] of [[4.8, 1.05, 2.5, 0.38], [4.58, 1.16, 2.48, 0.28], [5.02, 1.2, 2.54, 0.3]]) {
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(scale, 16, 12), leafMaterial);
    leaf.position.set(x, y, z);
    leaf.castShadow = true;
    plantFallbackGroup.add(leaf);
  }
  furnitureGroup.add(plantFallbackGroup);

  const pendantMetal = new THREE.MeshStandardMaterial({ color: 0x2e3632, roughness: 0.4, metalness: 0.52 });
  const pendantGlow = new THREE.MeshStandardMaterial({ color: 0xf2ddba, emissive: 0xffb96b, emissiveIntensity: 0.9 });
  addCylinder(furnitureGroup, 0.018, 0.018, 1.35, 8, [2.7, 2.42, 0.65], pendantMetal);
  addCylinder(furnitureGroup, 0.32, 0.22, 0.2, 32, [2.7, 1.78, 0.65], pendantMetal);
  addCylinder(furnitureGroup, 0.23, 0.23, 0.05, 32, [2.7, 1.7, 0.65], pendantGlow);
}

function mountGltfModel(
  source: THREE.Object3D,
  options: {
    targetSize: number;
    position: [number, number, number];
    rotationY?: number;
    objectId: string;
    floorY?: number;
  },
): THREE.Object3D {
  const model = source.clone(true);
  const initial = new THREE.Box3().setFromObject(model);
  const initialSize = initial.getSize(new THREE.Vector3());
  const scale = options.targetSize / Math.max(initialSize.x, initialSize.y, initialSize.z, 0.001);
  model.scale.setScalar(scale);
  model.rotation.y = options.rotationY || 0;
  model.position.set(...options.position);
  const bounds = new THREE.Box3().setFromObject(model);
  model.position.y += (options.floorY ?? 0.33) - bounds.min.y;
  model.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.castShadow = true;
    child.receiveShadow = true;
    child.userData.objectId = options.objectId;
    interactiveMeshes.push(child);
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    for (const material of materials) {
      if (material instanceof THREE.MeshStandardMaterial) material.envMapIntensity = 1.05;
    }
  });
  return model;
}

function hideFallbackById(objectId: string): void {
  for (const mesh of interactiveMeshes) {
    if (mesh.userData.objectId === objectId) mesh.visible = false;
  }
}

function loadSofa(
  materials: {
    linen: THREE.Material;
  },
): void {
  if (props.domain !== 'interior' && props.domain !== 'architecture') return;
  loadingMessage.value = '载入 GLTF 家具';
  const loader = new GLTFLoader(loadingManager);
  loader.load(
    assetUrl('models/khronos/GlamVelvetSofa.glb'),
    (gltf) => {
      if (disposed || !scene) return;
      const model = gltf.scene;
      const bounds = new THREE.Box3().setFromObject(model);
      const size = bounds.getSize(new THREE.Vector3());
      const scale = 3.3 / Math.max(size.x, size.z, 1);
      model.scale.setScalar(scale);
      model.rotation.y = 0.2;
      model.position.set(-2.7, 0.38, -0.2);
      model.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        child.castShadow = true;
        child.receiveShadow = true;
        child.userData.objectId = 'sofa-linen';
        if (child.material instanceof THREE.MeshStandardMaterial) {
          child.material.envMapIntensity = 0.9;
        }
      });
      const fallbackSofa = interactiveMeshes.find((mesh) => mesh.userData.objectId === 'sofa-linen');
      if (fallbackSofa) fallbackSofa.visible = false;
      furnitureGroup.add(model);
      assetStatus.value = 'GLTF 沙发 · PBR 材质 · HDRI 环境光';
      window.setTimeout(() => { assetStatus.value = ''; }, 3200);
    },
    undefined,
    () => {
      assetStatus.value = 'GLTF 家具不可用，已保留程序化软装';
      window.setTimeout(() => { assetStatus.value = ''; }, 3600);
    },
  );
}

function loadFurnitureModels(): void {
  if (props.domain !== 'interior' && props.domain !== 'architecture') return;
  loadingMessage.value = '载入真实家具材质';
  const loader = new GLTFLoader(loadingManager);
  const loadedLabels: string[] = [];

  const load = (url: string, onReady: (scene: THREE.Group) => void) => {
    loader.load(
      assetUrl(url),
      (gltf) => {
        if (disposed) return;
        onReady(gltf.scene);
      },
      undefined,
      () => {
        if (!disposed) assetStatus.value = '部分 GLTF 家具不可用，已保留演示占位';
      },
    );
  };

  load('models/polyhaven/coffee_table_round_01/coffee_table_round_01_1k.gltf', (source) => {
    hideFallbackById('coffee-table-marble');
    const table = mountGltfModel(source, {
      targetSize: 0.92,
      position: [-2.8, 0.34, 1.25],
      objectId: 'coffee-table-marble',
    });
    furnitureGroup.add(table);
    loadedLabels.push('圆茶几');
  });

  load('models/polyhaven/dining_chair_02/dining_chair_02_1k.gltf', (source) => {
    hideFallbackById('dining-chair-set');
    const placements: Array<[number, number, number]> = [
      [1.95, 2.0, Math.PI],
      [2.7, 2.0, Math.PI],
      [3.45, 2.0, Math.PI],
      [1.95, -0.75, 0],
      [2.7, -0.75, 0],
      [3.45, -0.75, 0],
    ];
    for (const [x, z, rotationY] of placements) {
      furnitureGroup.add(mountGltfModel(source, {
        targetSize: 0.88,
        position: [x, 0.34, z],
        rotationY,
        objectId: 'dining-chair-set',
      }));
    }
    loadedLabels.push('餐椅');
  });

  load('models/polyhaven/potted_plant_01/potted_plant_01_1k.gltf', (source) => {
    const plant = mountGltfModel(source, {
      targetSize: 1.45,
      position: [4.8, 0.34, 2.5],
      rotationY: -0.4,
      objectId: 'plant-living',
    });
    furnitureGroup.add(plant);
    plantFallbackGroup.visible = false;
    loadedLabels.push('绿植');
  });

  window.setTimeout(() => {
    if (loadedLabels.length) assetStatus.value = `GLTF ${loadedLabels.join(' · ')} · PBR 材质 · HDRI 环境光`;
  }, 900);
}

function buildEnvironment(): void {
  if (!scene) return;
  const hemi = new THREE.HemisphereLight(0xeaf4ff, 0x786b55, 1.05);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffefd8, 2.65);
  sun.position.set(-9, 15, 8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(props.quality === 'photo' ? 2048 : 1024, props.quality === 'photo' ? 2048 : 1024);
  sun.shadow.camera.left = -18;
  sun.shadow.camera.right = 18;
  sun.shadow.camera.top = 18;
  sun.shadow.camera.bottom = -18;
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xbcd7ff, 0.72);
  fill.position.set(8, 7, -8);
  scene.add(fill);
  const warm = new THREE.PointLight(0xffc98b, 5.2, 6.5, 2);
  warm.position.set(-2.5, 2.6, 1.2);
  scene.add(warm);
  const kitchen = new THREE.PointLight(0xffd0a0, 4.5, 5.5, 2);
  kitchen.position.set(3.2, 2.25, -1.8);
  scene.add(kitchen);
}

function buildMaterials() {
  return {
    wood: pbrMaterial({
      color: 0xb88c63,
      diffuse: 'textures/wood_floor/wood_floor_diff_1k.jpg',
      arm: 'textures/wood_floor/wood_floor_arm_1k.jpg',
      normal: 'textures/wood_floor/wood_floor_nor_gl_1k.jpg',
      repeat: 4,
    }),
    wall: pbrMaterial({
      color: 0xe6dfd2,
      diffuse: 'textures/plastered_wall/plastered_wall_diff_1k.jpg',
      arm: 'textures/plastered_wall/plastered_wall_arm_1k.jpg',
      normal: 'textures/plastered_wall/plastered_wall_nor_gl_1k.jpg',
      repeat: 2,
      roughness: 0.85,
    }),
    wallDark: pbrMaterial({
      color: 0x6c746f,
      diffuse: 'textures/plastered_wall/plastered_wall_diff_1k.jpg',
      arm: 'textures/plastered_wall/plastered_wall_arm_1k.jpg',
      normal: 'textures/plastered_wall/plastered_wall_nor_gl_1k.jpg',
      repeat: 2,
      roughness: 0.8,
    }),
    linen: pbrMaterial({
      color: 0xc6c0b4,
      diffuse: 'textures/rough_linen/rough_linen_diff_1k.jpg',
      arm: 'textures/rough_linen/rough_linen_arm_1k.jpg',
      normal: 'textures/rough_linen/rough_linen_nor_gl_1k.jpg',
      repeat: 2,
      roughness: 0.9,
    }),
    marble: pbrMaterial({
      color: 0xe7e6e1,
      diffuse: 'textures/marble_01/marble_01_diff_1k.jpg',
      arm: 'textures/marble_01/marble_01_arm_1k.jpg',
      normal: 'textures/marble_01/marble_01_nor_gl_1k.jpg',
      repeat: 1.5,
      roughness: 0.34,
    }),
    rug: pbrMaterial({
      color: 0xb7aa93,
      diffuse: 'textures/wool_boucle/wool_boucle_diff_1k.jpg',
      arm: 'textures/wool_boucle/wool_boucle_arm_1k.jpg',
      normal: 'textures/wool_boucle/wool_boucle_nor_gl_1k.jpg',
      repeat: 3,
      roughness: 1,
    }),
    grass: pbrMaterial({
      color: 0x7d8f69,
      diffuse: 'textures/grass_ground/grass_ground_diff_1k.jpg',
      arm: 'textures/grass_ground/grass_ground_arm_1k.jpg',
      normal: 'textures/grass_ground/grass_ground_nor_gl_1k.jpg',
      repeat: 8,
      roughness: 1,
    }),
    oak: new THREE.MeshStandardMaterial({ color: 0xa87648, roughness: 0.62 }),
    oakDark: new THREE.MeshStandardMaterial({ color: 0x5b3f2c, roughness: 0.58 }),
    sage: new THREE.MeshStandardMaterial({ color: 0x718b79, roughness: 0.68 }),
    concrete: new THREE.MeshStandardMaterial({ color: 0xb8b6ae, roughness: 0.88 }),
    roof: new THREE.MeshStandardMaterial({ color: 0xd6d2c8, roughness: 0.82 }),
    slab: new THREE.MeshStandardMaterial({ color: 0xd7d4ca, roughness: 0.9 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x303634, roughness: 0.45 }),
  };
}

function buildScene(): void {
  if (!canvasRef.value) return;
  disposed = false;
  readyEmitted = false;
  errorMessage.value = '';
  loading.value = true;
  loadingMessage.value = '准备 PBR 材质';
  if (renderer) {
    renderer.dispose();
    renderer.domElement.remove();
  }
  textureCache.clear();
  interactiveMeshes.length = 0;

  try {
    const canvas = canvasRef.value;
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, props.quality === 'photo' ? 2 : 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = props.quality === 'realtime' ? 0.96 : 1.02;
    renderer.shadowMap.enabled = props.quality !== 'realtime';
    renderer.shadowMap.type = THREE.PCFShadowMap;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0xdde7e6);
    camera = new THREE.PerspectiveCamera(38, 1, 0.08, 180);

    loadingManager = new THREE.LoadingManager(
      () => {
        if (disposed) return;
        showAssetStatus('PBR 材质与家具已就绪', 2200);
        markSceneReady();
      },
      (url) => {
        const name = url.split('/').filter(Boolean).at(-1) || url;
        loadingMessage.value = `载入 ${decodeURIComponent(name)}`;
      },
      () => {
        if (disposed) return;
        showAssetStatus('部分材质载入失败，已使用本地材质回退');
        markSceneReady();
      },
    );

    const materials = buildMaterials();
    buildSite({ grass: materials.grass, slab: materials.slab });
    buildHouse(materials);
    buildFurniture(materials);
    scene.add(siteGroup, shellGroup, furnitureGroup, furnitureTwoGroup);
    buildEnvironment();

    const hdriLoader = new HDRLoader(loadingManager);
    hdriLoader.load(
      assetUrl('hdri/autumn_field_puresky_1k.hdr'),
      (hdr) => {
        if (!scene || disposed) return;
        hdr.mapping = THREE.EquirectangularReflectionMapping;
        scene.environment = hdr;
        scene.environmentIntensity = props.quality === 'photo' ? 1.3 : 1.0;
      },
      undefined,
      () => {
        showAssetStatus('HDRI 环境光不可用，已切换本地灯光');
      },
    );

    loadSofa(materials);
    loadFurnitureModels();
    applyPresentation();
    resize();
    animate();

    window.requestAnimationFrame(() => {
      if (disposed || !renderer || !scene || !camera) return;
      renderer.render(scene, camera);
      markSceneReady('场景已就绪 · PBR 材质与家具后台载入');
    });
  } catch (error) {
    loading.value = false;
    errorMessage.value = error instanceof Error ? error.message : 'WebGL 初始化失败';
    emit('error', errorMessage.value);
  }
}

function applyPresentation(): void {
  if (!scene || !camera) return;
  const exterior = props.presentation === 'exterior';
  const frame = props.presentation === 'frame' || props.domain === 'structure';
  const tour = props.presentation === 'tour';
  const floorOne = props.floor === 'floor1';
  const floorTwo = props.floor === 'floor2';
  const cutaway = props.presentation === 'cutaway' || props.presentation === 'floor1' || props.presentation === 'floor2' || tour;

  siteGroup.visible = !tour;
  floorOneGroup.visible = !floorTwo || exterior;
  floorTwoGroup.visible = (!floorOne || exterior) && !tour && !cutaway;
  furnitureGroup.visible = props.domain !== 'structure';

  if (props.domain === 'interior' || cutaway) {
    floorTwoGroup.visible = props.floor === 'floor2' && props.presentation !== 'tour';
    floorOneGroup.visible = props.floor === 'floor1';
    for (const mesh of interactiveMeshes) {
      const objectId = String(mesh.userData.objectId || '');
      if (objectId.startsWith('wall-') || objectId.startsWith('frame-') || objectId.startsWith('ceiling-') || objectId === 'window-south') {
        mesh.visible = false;
      }
    }
    structureGroup.visible = false;
    furnitureGroup.visible = props.domain !== 'structure' && props.floor === 'floor1';
    furnitureTwoGroup.visible = props.domain !== 'structure' && props.floor === 'floor2';
    siteGroup.visible = false;
  }

  if (props.domain === 'structure') {
    floorOneGroup.visible = true;
    floorTwoGroup.visible = props.floor === 'floor2';
    structureGroup.visible = true;
    furnitureGroup.visible = false;
    furnitureTwoGroup.visible = false;
    for (const mesh of interactiveMeshes) {
      const objectId = String(mesh.userData.objectId || '');
      if (objectId.startsWith('wall-')) mesh.visible = false;
    }
  }

  setView(tour ? 'tour' : exterior ? 'exterior' : frame ? 'frame' : 'cutaway', false);
}

function setView(view: 'exterior' | 'cutaway' | 'frame' | 'tour', animate = true): void {
  if (!camera) return;
  if (view === 'tour') {
    const room = DESIGN_ROOMS.find((item) => item.id === props.roomId) || DESIGN_ROOMS[0];
    camera.position.set(...room.camera);
    orbit.target.set(...room.look);
    camera.lookAt(orbit.target);
    return;
  }
  orbit.target.set(0, view === 'exterior' ? 2.6 : 1.15, 0);
  orbit.yaw = view === 'exterior' ? 0.62 : 0.72;
  orbit.pitch = view === 'frame' ? 0.64 : view === 'cutaway' ? 0.5 : 0.32;
  orbit.radius = view === 'exterior' ? 23.5 : view === 'frame' ? 20.5 : 16.8;
  applyCamera(animate);
}

function applyCamera(animate = false): void {
  if (!camera || !renderer) return;
  const x = Math.sin(orbit.yaw) * Math.cos(orbit.pitch) * orbit.radius;
  const y = Math.sin(orbit.pitch) * orbit.radius;
  const z = Math.cos(orbit.yaw) * Math.cos(orbit.pitch) * orbit.radius;
  const desired = new THREE.Vector3(orbit.target.x + x, orbit.target.y + y, orbit.target.z + z);
  if (animate) {
    camera.position.lerp(desired, 0.18);
  } else {
    camera.position.copy(desired);
  }
  camera.lookAt(orbit.target);
}

function resize(): void {
  if (!canvasRef.value || !renderer || !camera) return;
  const width = Math.max(canvasRef.value.clientWidth, 1);
  const height = Math.max(canvasRef.value.clientHeight, 1);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}

function animate(): void {
  if (disposed) return;
  animationFrame = requestAnimationFrame(animate);
  if (!renderer || !scene || !camera) return;
  if (props.presentation === 'tour') applyCamera(true);
  renderer.render(scene, camera);
}

function onPointerDown(event: PointerEvent): void {
  if (props.presentation === 'tour') return;
  canvasRef.value?.setPointerCapture(event.pointerId);
  dragStart = {
    x: event.clientX,
    y: event.clientY,
    yaw: orbit.yaw,
    pitch: orbit.pitch,
    moved: false,
  };
}

function onPointerMove(event: PointerEvent): void {
  if (!dragStart || props.presentation === 'tour') return;
  const dx = event.clientX - dragStart.x;
  const dy = event.clientY - dragStart.y;
  dragStart.moved = dragStart.moved || Math.abs(dx) + Math.abs(dy) > 3;
  orbit.yaw = dragStart.yaw - dx * 0.006;
  orbit.pitch = THREE.MathUtils.clamp(dragStart.pitch + dy * 0.004, -0.04, 1.16);
  applyCamera();
}

function onPointerUp(event: PointerEvent): void {
  const drag = dragStart;
  dragStart = null;
  if (!drag || drag.moved || props.presentation === 'tour') return;
  selectAt(event);
}

function onWheel(event: WheelEvent): void {
  if (props.presentation === 'tour') return;
  orbit.radius = THREE.MathUtils.clamp(orbit.radius + event.deltaY * 0.015, 10, 42);
  applyCamera();
}

function onKeyDown(event: KeyboardEvent): void {
  if (props.presentation === 'tour') {
    const speed = event.shiftKey ? 0.3 : 0.14;
    const forward = new THREE.Vector3();
    camera?.getWorldDirection(forward);
    forward.y = 0;
    forward.normalize();
    const right = new THREE.Vector3(forward.z, 0, -forward.x);
    if (event.key === 'w' || event.key === 'ArrowUp') camera?.position.addScaledVector(forward, speed);
    if (event.key === 's' || event.key === 'ArrowDown') camera?.position.addScaledVector(forward, -speed);
    if (event.key === 'a' || event.key === 'ArrowLeft') camera?.position.addScaledVector(right, speed);
    if (event.key === 'd' || event.key === 'ArrowRight') camera?.position.addScaledVector(right, -speed);
    if (['w', 'a', 's', 'd', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault();
    }
    return;
  }
  if (event.key === '+' || event.key === '=') orbit.radius = Math.max(10, orbit.radius - 1.2);
  if (event.key === '-') orbit.radius = Math.min(42, orbit.radius + 1.2);
  applyCamera();
}

function selectAt(event: PointerEvent): void {
  if (!canvasRef.value || !camera) return;
  const rect = canvasRef.value.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(interactiveMeshes.filter((mesh) => mesh.visible), true);
  const hit = hits[0]?.object;
  if (!hit) return;
  let cursor: THREE.Object3D | null = hit;
  while (cursor && !cursor.userData.objectId) cursor = cursor.parent;
  if (cursor?.userData.objectId) emit('select', String(cursor.userData.objectId));
}

function focusSelected(): void {
  if (!props.selectedObjectId) return;
  const selected = interactiveMeshes.find((mesh) => mesh.userData.objectId === props.selectedObjectId);
  if (!selected) return;
  const box = new THREE.Box3().setFromObject(selected);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  orbit.target.copy(center);
  orbit.radius = Math.max(8, Math.max(size.x, size.y, size.z) * 5.2);
  applyCamera();
}

function retry(): void {
  buildScene();
}

function resetView(): void {
  setView(props.presentation === 'exterior' ? 'exterior' : props.presentation === 'frame' ? 'frame' : 'cutaway', false);
}

function capturePng(width = 3840, height = 2160): string {
  if (!renderer || !scene || !camera || !canvasRef.value) {
    throw new Error('三维视口尚未就绪');
  }
  const oldSize = renderer.getSize(new THREE.Vector2());
  const oldAspect = camera.aspect;
  const oldPixelRatio = renderer.getPixelRatio();
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  applyCamera();
  renderer.render(scene, camera);
  const result = canvasRef.value.toDataURL('image/png');
  renderer.setPixelRatio(oldPixelRatio);
  renderer.setSize(oldSize.x, oldSize.y, false);
  camera.aspect = oldAspect;
  camera.updateProjectionMatrix();
  resize();
  renderer.render(scene, camera);
  return result;
}

watch(
  () => [props.domain, props.presentation, props.floor, props.quality],
  () => {
    if (!scene) buildScene();
    else {
      applyPresentation();
      resize();
    }
  },
);

onMounted(() => {
  void nextTick(() => buildScene());
  if (canvasRef.value) {
    resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvasRef.value);
  }
  window.addEventListener('resize', resize);
});

onBeforeUnmount(() => {
  disposed = true;
  cancelAnimationFrame(animationFrame);
  if (assetStatusTimer !== null) window.clearTimeout(assetStatusTimer);
  resizeObserver?.disconnect();
  window.removeEventListener('resize', resize);
  for (const group of [siteGroup, shellGroup, furnitureGroup, furnitureTwoGroup, structureGroup]) disposeGroup(group);
  textureCache.forEach((value) => value.dispose());
  textureCache.clear();
  scene?.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.geometry.dispose();
      disposeMaterial(child.material);
    }
  });
  renderer?.dispose();
});

defineExpose({ capturePng, resetView, focusSelected });
</script>

<style scoped>
.design-scene {
  position: relative;
  min-width: 0;
  min-height: 280px;
  height: 100%;
  overflow: hidden;
  border-radius: var(--radius-card);
  background:
    radial-gradient(circle at 72% 12%, rgba(197, 221, 218, 0.8), transparent 38%),
    linear-gradient(180deg, #d8e3e0, #c1ccc5 64%, #7d8b72);
  isolation: isolate;
}

.design-scene-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  cursor: grab;
  outline: none;
}

.design-scene-canvas:active {
  cursor: grabbing;
}

.design-scene-canvas:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -3px;
}

.scene-atmosphere {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  background:
    linear-gradient(180deg, rgba(255,255,255,.12), transparent 22%, transparent 66%, rgba(17, 31, 26, .12)),
    radial-gradient(ellipse at center, transparent 44%, rgba(34, 48, 42, .12) 100%);
}

.scene-head {
  position: absolute;
  z-index: 3;
  top: var(--space-3);
  left: var(--space-3);
  max-width: min(420px, 54%);
  padding: var(--space-2) var(--space-3);
  border: 1px solid rgba(255, 255, 255, 0.45);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-surface) 84%, transparent);
  box-shadow: var(--shadow-1);
  backdrop-filter: blur(12px);
  pointer-events: none;
}

.scene-head strong,
.scene-head small {
  display: block;
}

.scene-head strong {
  margin-top: 3px;
  color: var(--color-text);
  font-size: var(--font-size-md);
}

.scene-head small {
  margin-top: 2px;
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.scene-kicker {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 9px;
}

.scene-live-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-success);
  box-shadow: 0 0 0 3px var(--color-success-soft);
}

.scene-state {
  position: absolute;
  z-index: 5;
  inset: 50% auto auto 50%;
  width: min(320px, calc(100% - var(--space-6)));
  display: grid;
  justify-items: center;
  gap: var(--space-2);
  padding: var(--space-4);
  border: 1px solid rgba(255, 255, 255, 0.5);
  border-radius: var(--radius-card);
  background: color-mix(in srgb, var(--color-surface) 88%, transparent);
  box-shadow: var(--shadow-2);
  transform: translate(-50%, -50%);
  text-align: center;
  backdrop-filter: blur(12px);
}

.scene-state strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.scene-state small {
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
}

.scene-state.is-error {
  border-color: color-mix(in srgb, var(--color-danger) 34%, var(--color-border));
}

.scene-state button {
  min-height: 30px;
  padding: 0 var(--space-3);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  color: var(--color-text);
  background: var(--color-surface);
  cursor: pointer;
}

.scene-loader {
  width: 24px;
  height: 24px;
  border: 2px solid var(--color-border);
  border-top-color: var(--color-primary);
  border-radius: 50%;
  animation: scene-spin 0.8s linear infinite;
}

.room-hotspots {
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
}

.room-hotspots button {
  position: absolute;
  min-height: 30px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 var(--space-2);
  border: 1px solid rgba(255, 255, 255, 0.58);
  border-radius: 999px;
  color: #23312d;
  background: rgba(248, 251, 249, 0.86);
  box-shadow: 0 3px 10px rgba(37, 52, 46, 0.14);
  font-size: var(--font-size-xs);
  white-space: nowrap;
  cursor: pointer;
  pointer-events: auto;
  transform: translate(-50%, -50%);
  backdrop-filter: blur(10px);
}

.room-hotspots button span {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-primary);
}

.room-hotspots button:hover,
.room-hotspots button:focus-visible,
.room-hotspots button.active {
  border-color: var(--color-primary);
  outline: none;
  background: var(--color-surface);
}

.scene-scale {
  position: absolute;
  z-index: 3;
  right: var(--space-4);
  bottom: var(--space-4);
  display: grid;
  justify-items: end;
  gap: 3px;
  color: rgba(21, 34, 29, 0.72);
  pointer-events: none;
}

.scene-scale span {
  width: 115px;
  height: 8px;
  border-right: 1px solid currentColor;
  border-bottom: 1px solid currentColor;
  border-left: 1px solid currentColor;
}

.scene-scale strong {
  font-family: var(--font-mono);
  font-size: 9px;
  font-weight: 500;
}

.scene-help {
  position: absolute;
  z-index: 3;
  left: var(--space-3);
  bottom: var(--space-3);
  display: flex;
  gap: var(--space-2);
  color: rgba(22, 34, 29, 0.62);
  font-size: 9px;
  pointer-events: none;
}

.scene-help span {
  padding: 3px 6px;
  border: 1px solid rgba(255, 255, 255, 0.38);
  border-radius: var(--radius-xs);
  background: rgba(247, 250, 248, 0.45);
}

.scene-assets {
  position: absolute;
  z-index: 4;
  right: var(--space-3);
  top: var(--space-3);
  max-width: 260px;
  padding: 5px var(--space-2);
  border: 1px solid rgba(255, 255, 255, 0.46);
  border-radius: var(--radius-xs);
  color: rgba(25, 37, 32, 0.74);
  background: rgba(246, 250, 248, 0.7);
  font-size: 9px;
  line-height: 1.4;
  backdrop-filter: blur(8px);
}

@keyframes scene-spin {
  to { transform: rotate(360deg); }
}

@media (max-width: 760px) {
  .scene-head {
    max-width: calc(100% - 72px);
  }

  .scene-head small,
  .scene-help {
    display: none;
  }

  .scene-assets {
    top: auto;
    bottom: 44px;
  }

  .room-hotspots button {
    min-height: 36px;
    padding: 0 9px;
  }
}
</style>
