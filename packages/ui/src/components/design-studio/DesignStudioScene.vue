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
      @dblclick="onDoubleClick"
      @keydown="onKeyDown"
      @contextmenu.prevent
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
        :key="room.key"
        type="button"
        :style="{ left: `${room.hotspot[0]}%`, top: `${room.hotspot[1]}%` }"
        :class="{ active: room.roomId === roomId }"
        @click="emit('enter-room', room.key)"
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

    <button
      v-if="presentation === 'tour' && !walkActive"
      type="button"
      class="walk-enter"
      @click.stop="enterWalk"
    >
      进入行走视角 · WASD 移动
    </button>
    <template v-else-if="walkActive">
      <div class="walk-crosshair" aria-hidden="true" />
      <div class="walk-hint" aria-hidden="true">
        {{ walkLocked ? 'WASD 移动 · 空格跳上家具 · E 开门 · Esc 退出' : '点击门开关 · 单指拖动行走 · 双指拖动转视角' }}
      </div>
      <button v-if="!walkLocked" type="button" class="walk-exit" @click.stop="exitWalk">退出行走</button>
    </template>

    <div v-if="assetStatus" class="scene-assets" role="status">
      <span>{{ assetStatus }}</span>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { WebGLPathTracer } from 'three-gpu-pathtracer';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { SSAOPass } from 'three/examples/jsm/postprocessing/SSAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import {
  furnitureFootprint,
  inStairRegion,
  openingVerticalRange,
  openingsForFloor,
  STAIR_SLAB_HOLE,
  STAIRCASE,
  stairProgress,
  type DesignFloor,
  wallLength,
  wallSegments,
  wallUnit,
  wallsForFloor,
} from './designStudioGeometry';
import { furnitureItems, findFurnitureItem, moveFurnitureCenter, type FurnitureItem } from './designStudioFurnitureStore';
import { activePresetName, planOpenings, planRoomPolygons, planWalls, roomDisplayName } from './designStudioPlanStore';
import { currentSitePlan } from './designStudioSitePlan';
import { allFloorIds, elevationOverrideMm, floorLevel, floorModel, floorModels } from './designStudioFloors';
import {
  buildStructuralFrame,
  dynamicShellFloorIds,
  geoOffsetFromExtents,
  hasDynamicShellFloors,
  roofCapForFloor,
  staleDynamicGroupIds,
} from './designStudioSceneFloors';
import { internalSize, JITTER_PATTERN, OFFLINE_RENDER_TILE, planTiles, type OfflineRenderOptions } from './offlineRender';
import { advanceDoorProgress, doorIsPassable, easeDoorOpening } from './designStudioDoorMotion';
import {
  buildQualityBedroomAccessories,
  buildQualityRoomLighting,
  buildQualityRoomShell,
  openingSpanMm,
  QUALITY_BEDROOM_FOV,
  qualityBedroomCamera,
  qualityOrbitLimits,
  qualityRectFromGeo,
  rectangularBoundsMm,
  type QualityBedAnchor,
  type QualityBedroomCamera,
  type QualityBedroomMaterials,
  type QualityOrbitLimits,
  type QualityRectM,
  type QualityRoomOpening,
} from './designStudioQualitySlice';

/** 楼层墙网包络（geo mm），用于参数化楼板/屋顶 */
function wallExtents(floor: DesignFloor): { minX: number; maxX: number; minY: number; maxY: number } {
  const walls = planWalls(floor);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const wall of walls) {
    minX = Math.min(minX, wall.x1, wall.x2);
    maxX = Math.max(maxX, wall.x1, wall.x2);
    minY = Math.min(minY, wall.y1, wall.y2);
    maxY = Math.max(maxY, wall.y1, wall.y2);
  }
  if (!Number.isFinite(minX)) return { minX: 0, maxX: 13600, minY: 0, maxY: 8400 };
  return { minX, maxX, minY, maxY };
}
import {
  DESIGN_ROOMS,
  type DesignDomain,
  type DesignPresentation,
  type DesignRoom,
} from './designStudioModel';

const props = withDefaults(defineProps<{
  domain: DesignDomain;
  presentation: DesignPresentation;
  floor: DesignFloor;
  selectedObjectId?: string;
  roomId?: string;
  roomKey?: string;
  wallColor?: string;
  quality?: 'realtime' | 'realistic' | 'photo';
  paused?: boolean;
  liteAssets?: boolean;
}>(), {
  selectedObjectId: 'sofa-linen',
  roomId: 'living',
  roomKey: '',
  wallColor: '',
  quality: 'realistic',
  paused: false,
  liteAssets: false,
});

const emit = defineEmits<{
  (event: 'select', objectId: string): void;
  (event: 'edit-request', objectId: string): void;
  (event: 'enter-room', roomId: string): void;
  (event: 'floor-change', floor: DesignFloor): void;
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
let orthoCamera: THREE.OrthographicCamera | null = null;
let resizeObserver: ResizeObserver | null = null;
let animationFrame = 0;
let disposed = false;
let loadingManager: THREE.LoadingManager | undefined;
let readyEmitted = false;
let assetStatusTimer: number | null = null;

const shellGroup = new THREE.Group();
const floorOneGroup = new THREE.Group();
const floorTwoGroup = new THREE.Group();
const floorThreeGroup = new THREE.Group();
const furnitureGroup = new THREE.Group();
const furnitureTwoGroup = new THREE.Group();
const furnitureThreeGroup = new THREE.Group();
const extraFloorGroups = new Map<string, THREE.Group>();
const extraFurnitureGroups = new Map<string, THREE.Group>();
const plantFallbackGroup = new THREE.Group();
const structureGroup = new THREE.Group();
const siteGroup = new THREE.Group();
const mainLightGroup = new THREE.Group();
const qualityBedroomGroup = new THREE.Group();
const qualityShellGroup = new THREE.Group();
const qualityDressingGroup = new THREE.Group();
const qualityLightGroup = new THREE.Group();
const qualityModelGroup = new THREE.Group();
qualityBedroomGroup.add(qualityShellGroup, qualityDressingGroup, qualityLightGroup, qualityModelGroup);
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const interactiveMeshes: THREE.Object3D[] = [];
const textureCache = new Map<string, THREE.Texture>();
/** 贴图加载失败时按缓存键登记的回退回调（把材质对应槽位清空，回退基色，避免渲染成纯黑） */
const textureErrorCbs = new Map<string, Set<() => void>>();

const orbit = {
  yaw: 0.64,
  pitch: 0.34,
  radius: 23,
  target: new THREE.Vector3(0, 2.4, 0),
};
let dragStart: { x: number; y: number; yaw: number; pitch: number; moved: boolean } | null = null;
/** 右键拖拽平移（环游视图） */
let panStart: { x: number; y: number } | null = null;
let qualityRoomRect: QualityRectM | null = null;
let qualityCameraSpec: QualityBedroomCamera | null = null;
let qualityOrbitRange: QualityOrbitLimits | null = null;
const qualityRoomName = ref('主卧');
let qualityTopZoom = 1;

// ---------- B1 行走视角（PointerLock + WASD + 墙体碰撞） ----------
const walkActive = ref(false);
const walkLocked = ref(false);
let walkControls: PointerLockControls | null = null;
const walkKeys = new Set<string>();
/** 拖拽行走：活动指针（单指 = 行走，双指 = 转视角） */
const walkPointers = new Map<number, { x: number; y: number }>();
const walkLook = { yaw: 0, pitch: 0 };
/** 锁定态按住左键拖动行走 */
let lockedDrag: { x: number; y: number } | null = null;
/** 跳跃（空格）：离地偏移与垂直速度 */
const jumpState = { y: 0, vy: 0 };
/** 当前地面标高（楼梯井内随进度变化） */
let walkGroundBase = 0;
interface WalkCollider { box: THREE.Box3; floor: DesignFloor }
let walkColliders: WalkCollider[] = [];
let lastFrameTime = 0;
const WALK_EYE = 1.62;
const WALK_RADIUS = 0.28;
const WALK_FOV = 66;
const ORBIT_FOV = 38;
/** 行走地面标高（m）：F1 楼板顶 0.33 / F2 楼板顶 3.23，与场景盒体几何一致 */
const WALK_BASE_DEFAULT: Record<string, number> = { floor1: 0.33, floor2: 3.23, floor3: 6.06 };
/** 楼层墙高（m）：与 WALK_BASE 配对（0.33+2.85=3.18 / 3.23+2.65=5.88） */
const WALL_HEIGHT_DEFAULT: Record<string, number> = { floor1: 2.85, floor2: 2.65, floor3: 2.65 };

/** 行走地面标高：地下层显式标高(含负)优先；否则既有三层沿用实测值，新增楼层按注册表层高累加 */
function walkBaseOf(floor: string): number {
  const override = elevationOverrideMm(floor);
  if (override !== null) return override;
  if (floor in WALK_BASE_DEFAULT) return WALK_BASE_DEFAULT[floor];
  const level = floorLevel(floor);
  let base = 0.33;
  for (const model of floorModels()) {
    if (model.level < level) base += model.heightMm / 1000;
  }
  return base;
}

/** 楼层墙高：既有三层沿用实测值；新增楼层按层高扣楼板厚 */
function wallHeightOf(floor: string): number {
  if (floor in WALL_HEIGHT_DEFAULT) return WALL_HEIGHT_DEFAULT[floor];
  const model = floorModel(floor);
  return model ? Math.max(2.2, model.heightMm / 1000 - 0.35) : 2.65;
}
/** 室内活动范围（m），防止从门窗洞口走出室外 */
const WALK_BOUNDS = { x: 6.55, z: 3.95 } as const;

// ---------- 几何模型 mm → 场景米制映射（原点 = 外墙外皮左下角，Y 向上） ----------
const GEO_OFFSET = { x: 6.8, z: 4.2 };
function setGeoOffsetFromPlan(): void {
  // 按注册表所有“有墙楼层”的包络并集居中，适配非默认尺寸与首层清空只在高层画图的情况
  const offset = geoOffsetFromExtents(
    allFloorIds().map((floor) => ({ ...wallExtents(floor), hasWalls: planWalls(floor).length > 0 })),
  );
  GEO_OFFSET.x = offset.x;
  GEO_OFFSET.z = offset.z;
}
function floorGroupFor(floor: string): THREE.Group {
  if (floor === 'floor1') return floorOneGroup;
  if (floor === 'floor2') return floorTwoGroup;
  if (floor === 'floor3') return floorThreeGroup;
  let group = extraFloorGroups.get(floor);
  if (!group) {
    group = new THREE.Group();
    extraFloorGroups.set(floor, group);
  }
  return group;
}
function allFloorGroups(): Array<[string, THREE.Group]> {
  return [
    ['floor1', floorOneGroup],
    ['floor2', floorTwoGroup],
    ['floor3', floorThreeGroup],
    ...extraFloorGroups.entries(),
  ];
}
function furnitureGroupFor(floor: string): THREE.Group {
  if (floor === 'floor1') return furnitureGroup;
  if (floor === 'floor2') return furnitureTwoGroup;
  if (floor === 'floor3') return furnitureThreeGroup;
  let group = extraFurnitureGroups.get(floor);
  if (!group) {
    group = new THREE.Group();
    extraFurnitureGroups.set(floor, group);
  }
  return group;
}
function allFurnitureGroups(): Array<[string, THREE.Group]> {
  return [
    ['floor1', furnitureGroup],
    ['floor2', furnitureTwoGroup],
    ['floor3', furnitureThreeGroup],
    ...extraFurnitureGroups.entries(),
  ];
}
/** 把动态楼层（floor4+）的壳组与家具组挂进场景（幂等：已挂则跳过） */
function attachDynamicGroups(): void {
  if (!scene) return;
  for (const group of extraFloorGroups.values()) {
    if (!group.parent) shellGroup.add(group);
  }
  for (const group of extraFurnitureGroups.values()) {
    if (!group.parent) scene.add(group);
  }
}
const geoToSceneX = (mm: number): number => mm / 1000 - GEO_OFFSET.x;
const geoToSceneZ = (mm: number): number => mm / 1000 - GEO_OFFSET.z;
const sceneToGeoX = (m: number): number => (m + GEO_OFFSET.x) * 1000;
const sceneToGeoZ = (m: number): number => (m + GEO_OFFSET.z) * 1000;

// ---------- B2 参数化家具（实例来自家具 store，可拖拽 / 改尺寸 / 旋转） ----------
interface FurnitureEntry {
  group: THREE.Group;
  partsGroup: THREE.Group;
  modelGroup: THREE.Group | null;
  modelUrl: string | null;
  dimsKey: string;
}
const furnitureMeshRegistry = new Map<string, FurnitureEntry>();
let invalidFurnitureMaterial: THREE.MeshStandardMaterial | null = null;
let sceneMaterials: SceneMaterials | null = null;
let furnitureDrag: { id: string; plane: THREE.Plane; grab: THREE.Vector3; moved: boolean } | null = null;

// ---------- B5 GLTF 家具资产管道（有模型用模型，失败回落参数化） ----------
interface FurnitureModelSpec { url: string; rotationY: number; fitToDimensions?: boolean }

/** 家具 → GLTF 资产映射（Poly Haven / Khronos CC0 资产；未映射品类使用参数化软体模型） */
function furnitureModelSpec(item: FurnitureItem): FurnitureModelSpec | null {
  const productModelUrl = String(item.product?.modelUrl || '').trim();
  if (productModelUrl) {
    return { url: productModelUrl, rotationY: 0, fitToDimensions: true };
  }
  if (item.kind === 'seating' && item.id.includes('sofa')) {
    // 现代客厅主沙发优先用蓝丝绒弧形沙发；旧沙发仍保留在素材库供替换。
    return { url: 'models/khronos/GlamVelvetSofa.glb', rotationY: 0 };
  }
  if (item.kind === 'decor' && (item.id.includes('plant') || item.name.includes('绿植'))) {
    const variant = item.id.includes('dining') || item.id.includes('terrace') ? 'potted_plant_02' : 'potted_plant_01';
    return { url: `models/polyhaven/${variant}/${variant}_1k.gltf`, rotationY: 0 };
  }
  if (item.kind === 'decor' && (item.id.includes('vase') || item.name.includes('花瓶'))) {
    return { url: 'models/polyhaven/ceramic_vase_01/ceramic_vase_01_1k.gltf', rotationY: 0 };
  }
  if (item.kind === 'seating' && (item.id.includes('armchair') || item.name.includes('单人沙发'))) {
    return { url: 'models/polyhaven/modern_arm_chair_01/modern_arm_chair_01_1k.gltf', rotationY: 0 };
  }
  if (item.kind === 'seating') {
    return { url: 'models/polyhaven/WoodenChair_01/WoodenChair_01_1k.gltf', rotationY: 0 };
  }
  if (item.kind === 'table' && item.shape === 'circle') {
    return { url: 'models/polyhaven/coffee_table_round_01/coffee_table_round_01_1k.gltf', rotationY: 0 };
  }
  if (item.kind === 'bed') {
    // 旧铁架资产与住宅卧室语境冲突；床体由参数化软包/木作/床品组合，尺寸与摆位仍由家具 store 控制。
    return null;
  }
  if (item.kind === 'table' && (item.id.includes('dining-table') || item.name.includes('餐桌'))) {
    return { url: 'models/polyhaven/dining_table/dining_table_1k.gltf', rotationY: 0 };
  }
  if (item.kind === 'table' && (item.id.includes('desk') || item.name.includes('书桌'))) {
    return { url: 'models/polyhaven/metal_office_desk/metal_office_desk_1k.gltf', rotationY: 0 };
  }
  if (item.kind === 'table') {
    return { url: 'models/polyhaven/side_table_01/side_table_01_1k.gltf', rotationY: 0 };
  }
  if (item.kind === 'cabinet' && (item.id.includes('wardrobe') || item.name.includes('衣柜'))) {
    return { url: 'models/polyhaven/modern_wooden_cabinet/modern_wooden_cabinet_1k.gltf', rotationY: 0 };
  }
  if (item.kind === 'cabinet' && (item.id.includes('bookshelf') || item.name.includes('书架'))) {
    return { url: 'models/polyhaven/steel_frame_shelves_01/steel_frame_shelves_01_1k.gltf', rotationY: 0 };
  }
  if (item.kind === 'cabinet' && (item.id.includes('nightstand') || item.name.includes('床头柜'))) {
    return { url: 'models/polyhaven/painted_wooden_nightstand/painted_wooden_nightstand_1k.gltf', rotationY: 0 };
  }
  if (item.kind === 'cabinet') {
    return { url: 'models/polyhaven/drawer_cabinet/drawer_cabinet_1k.gltf', rotationY: 0 };
  }
  if (item.kind === 'tv') {
    return { url: 'models/polyhaven/Television_01/Television_01_1k.gltf', rotationY: 0 };
  }
  return null;
}

const gltfCache = new Map<string, THREE.Object3D | 'loading' | 'failed'>();
const gltfWaiters = new Map<string, Array<() => void>>();

function ensureGltfSource(url: string, onReady: () => void): void {
  if (props.liteAssets) return;
  const cached = gltfCache.get(url);
  if (cached && cached !== 'loading') {
    // failed 状态没有可挂载的模型，不再回调（回调方是定点挂载，重入会无限递归）
    if (cached !== 'failed') onReady();
    return;
  }
  if (cached === 'loading') {
    gltfWaiters.get(url)?.push(onReady);
    return;
  }
  gltfCache.set(url, 'loading');
  gltfWaiters.set(url, [onReady]);
  const loader = new GLTFLoader(loadingManager);
  const resolvedUrl = /^(?:https?:)?\/\//i.test(url) || /^(?:data:|blob:)/i.test(url) || url.startsWith('/api/')
    ? url
    : assetUrl(url);
  const loaded = (gltf: { scene: THREE.Group }): void => {
    gltfCache.set(url, gltf.scene);
    gltfWaiters.get(url)?.forEach((callback) => callback());
    gltfWaiters.delete(url);
  };
  const failed = (): void => {
    gltfCache.set(url, 'failed');
    gltfWaiters.get(url)?.forEach((callback) => callback());
    gltfWaiters.delete(url);
    showAssetStatus('部分家具模型载入失败，已使用参数化软体家具');
  };
  const authenticatedApi = resolvedUrl.startsWith('/api/')
    || (() => {
      try {
        const parsed = new URL(resolvedUrl, window.location.origin);
        return parsed.origin === window.location.origin && parsed.pathname.startsWith('/api/');
      } catch {
        return false;
      }
    })();
  if (authenticatedApi) {
    const token = window.localStorage.getItem('auth_token') || '';
    void fetch(resolvedUrl, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }).then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.arrayBuffer();
    }).then((buffer) => {
      loader.parse(buffer, '', loaded, failed);
    }).catch(failed);
    return;
  }
  loader.load(resolvedUrl, loaded, undefined, failed);
}

/** 把 GLTF 实例按占地尺寸适配进家具组（居中 + 落地 + 等比缩放） */
function mountModelIntoEntry(entry: FurnitureEntry, item: FurnitureItem, spec: FurnitureModelSpec): void {
  const source = gltfCache.get(spec.url);
  if (!source || source === 'loading' || source === 'failed') return;
  // 家具条目已被清掉（组已离场）→ 跳过
  if (!entry.group.parent) return;
  if (entry.modelUrl === spec.url && entry.modelGroup) return;
  if (entry.modelGroup) {
    entry.group.remove(entry.modelGroup);
    disposeGroup(entry.modelGroup);
    entry.modelGroup = null;
    entry.modelUrl = null;
  }
  const inner = new THREE.Group();
  const model = source.clone(true);
  inner.add(model);
  inner.rotation.y = spec.rotationY;
  const box = new THREE.Box3().setFromObject(inner);
  const size = box.getSize(new THREE.Vector3());
  const fp = furnitureFootprint(item);
  // 等比缩放到占地内（不放大余量，避免模型顶穿墙体）
  const footprintScale = Math.min(
    (fp.w / 1000) / Math.max(size.x, 0.01),
    (fp.h / 1000) / Math.max(size.z, 0.01),
  );
  const scale = spec.fitToDimensions
    ? Math.min(footprintScale, (item.height / 1000) / Math.max(size.y, 0.01))
    : footprintScale;
  inner.scale.setScalar(scale);
  const fitted = new THREE.Box3().setFromObject(inner);
  inner.position.y -= fitted.min.y;
  inner.position.x -= (fitted.min.x + fitted.max.x) / 2;
  inner.position.z -= (fitted.min.z + fitted.max.z) / 2;
  const modelGroup = new THREE.Group();
  modelGroup.add(inner);
  entry.group.add(modelGroup);
  entry.modelGroup = modelGroup;
  entry.modelUrl = spec.url;
  if (entry.partsGroup) entry.partsGroup.visible = false;
}

const sceneLabel = computed(() => {
  if (props.domain === 'mechanical') return 'MB-120 · 实时工作视口';
  if (props.domain === 'structure') return '结构模型 · 轴网与构件';
  if (props.presentation === 'quality') return `${qualityRoomName.value} · 品质样板间`;
  if (props.presentation === 'top') return '正交俯视 · 布局检查';
  if (props.presentation === 'tour') return '人眼看房 · 实时';
  if (props.presentation === 'exterior') return '住宅外观 · 实时';
  return `${props.floor === 'floor2' ? 'F2' : 'F1'} · 实时剖切`;
});

const presentationTitle = computed(() => {
  if (props.presentation === 'quality') return `${qualityRoomName.value} · 品质样板间`;
  if (props.presentation === 'top') return '正交俯视检查';
  if (props.domain === 'architecture') return props.presentation === 'exterior' ? '完整建筑外观' : '建筑空间';
  if (props.domain === 'interior') return props.presentation === 'tour' ? roomName(props.roomId) : '室内剖切';
  if (props.domain === 'structure') return '结构与轴网';
  return '机械零件';
});

const presentationHint = computed(() => {
  if (props.presentation === 'quality') return '柔光窗景 · 分块软包 · 2K 墙面 · 固定摄影机位';
  if (props.presentation === 'top') return '正交相机 · 滚轮缩放 · 可直接点选与拖拽家具';
  if (props.presentation === 'tour') {
    if (walkActive.value && walkLocked.value) return '行走中 · WASD 或按住鼠标拖动 · 空格跳上家具 · E 开门 · Esc 退出';
    if (walkActive.value) return '点击门开关 · 单指拖动行走 · 双指拖动转视角';
    return '拖动旋转 · 滚轮缩放 · 点「进入行走视角」走进房间';
  }
  if (props.domain === 'structure') return '结构墙、梁柱与楼板为演示语义构件';
  if (props.domain === 'mechanical') return '当前为工程图与几何演示，不是 B-Rep 实体';
  return 'PBR 材质 · 环境光 · 可旋转工作视口';
});

const visibleRooms = computed(() => {
  const rooms = planRoomPolygons(props.floor);
  if (!rooms.length) {
    return DESIGN_ROOMS
      .filter((room) => room.floor === props.floor)
      .map((room) => ({ key: room.id, roomId: room.id, name: room.name, hotspot: room.hotspot }));
  }
  const extent = wallExtents(props.floor);
  const spanX = Math.max(1, extent.maxX - extent.minX);
  const spanY = Math.max(1, extent.maxY - extent.minY);
  return rooms.map((room) => {
    const known = DESIGN_ROOMS.find((item) => item.id === room.roomId && item.floor === props.floor)
      || DESIGN_ROOMS.find((item) => item.id === room.roomId);
    const cx = room.polygon.reduce((sum, point) => sum + point[0], 0) / room.polygon.length;
    const cy = room.polygon.reduce((sum, point) => sum + point[1], 0) / room.polygon.length;
    const left = Math.min(82, Math.max(18, 18 + ((cx - extent.minX) / spanX) * 64));
    const top = Math.min(82, Math.max(18, 18 + ((extent.maxY - cy) / spanY) * 64));
    return {
      key: room.id,
      roomId: room.roomId,
      name: roomDisplayName(room.roomId, room.name),
      hotspot: known?.hotspot ?? [Math.round(left), Math.round(top)] as [number, number],
    };
  });
});
const showRoomHotspots = computed(() => (
  props.presentation !== 'quality'
  && (['cutaway', 'frame'].includes(props.presentation) || allFloorIds().includes(props.presentation))
));

function assetUrl(path: string): string {
  const base = import.meta.env.BASE_URL || '/';
  return `${base.replace(/\/?$/, '/')}design-studio/${path.replace(/^\/+/, '')}`;
}

/** 后处理链（照片级：SSAO 环境光遮蔽 + 轻微 Bloom 泛光）；构建失败静默回退直渲染 */
let composer: EffectComposer | null = null;
let ssaoPass: SSAOPass | null = null;
let bloomPass: UnrealBloomPass | null = null;
let composerBroken = false;

function buildComposer(): void {
  if (!renderer || !scene || !camera || composerBroken) return;
  // 画布尺寸为 0 时 SSAO/Bloom 会以非法参数构建，必须等首帧真实尺寸
  const width = renderer.domElement.width;
  const height = renderer.domElement.height;
  if (!width || !height) return;
  try {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    ssaoPass = new SSAOPass(scene, camera, width, height);
    ssaoPass.kernelRadius = 0.8;
    ssaoPass.minDistance = 0.0008;
    ssaoPass.maxDistance = 0.12;
    composer.addPass(ssaoPass);
    bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.18, 0.5, 0.92);
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());
  } catch (e) {
    console.warn('[design-studio] 后处理初始化失败，回退直渲染', e);
    composer = null;
    ssaoPass = null;
    bloomPass = null;
    composerBroken = true;
  }
}

function renderFrame(): void {
  if (!renderer || !scene || !camera) return;
  const viewCamera = activeCamera();
  if (!viewCamera) return;
  if (props.presentation === 'top') {
    renderer.render(scene, viewCamera);
    return;
  }
  if (!composer && !composerBroken && props.quality !== 'realtime') buildComposer();
  if (composer && props.quality !== 'realtime') {
    try {
      composer.render();
      return;
    } catch (e) {
      console.warn('[design-studio] 后处理渲染失败，回退直渲染', e);
      composer = null;
      composerBroken = true;
    }
  }
  renderer.render(scene, viewCamera);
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
  const cachedTextures = new Set(textureCache.values());
  for (const item of list) {
    for (const value of Object.values(item)) {
      if (value instanceof THREE.Texture && !cachedTextures.has(value)) value.dispose();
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

function clearGroupGeometry(group: THREE.Object3D): void {
  group.traverse((child) => {
    if (child instanceof THREE.Mesh) child.geometry.dispose();
  });
  group.clear();
}

function texture(path: string, srgb = false, repeat = 1, onError?: () => void): THREE.Texture {
  const key = `${path}:${srgb}:${repeat}`;
  const cached = textureCache.get(key);
  if (cached) {
    if (onError) {
      if (cached.userData.failed) queueMicrotask(onError);
      else {
        const cbs = textureErrorCbs.get(key) ?? new Set();
        cbs.add(onError);
        textureErrorCbs.set(key, cbs);
      }
    }
    return cached;
  }
  // 首次加载也必须登记失败回调：否则 404 贴图残留在材质上会渲染成纯黑
  if (onError) {
    const callbacks = textureErrorCbs.get(key) ?? new Set<() => void>();
    callbacks.add(onError);
    textureErrorCbs.set(key, callbacks);
  }
  const map = new THREE.TextureLoader(loadingManager).load(
    assetUrl(path),
    undefined,
    undefined,
    () => {
      map.userData.failed = true;
      const cbs = textureErrorCbs.get(key);
      textureErrorCbs.delete(key);
      cbs?.forEach((cb) => cb());
    },
  );
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(repeat, repeat);
  map.anisotropy = Math.min(renderer?.capabilities.getMaxAnisotropy() || 4, 8);
  if (srgb) map.colorSpace = THREE.SRGBColorSpace;
  textureCache.set(key, map);
  return map;
}

function liteFallbackColor(options: { color: number; diffuse: string }): number {
  if (options.color !== 0xffffff) return options.color;
  const path = options.diffuse.toLowerCase();
  if (/grass|meadow|foliage/.test(path)) return 0x7f9b63;
  if (/clay_roof|ceramic_roof|clay/.test(path)) return 0xb8735f;
  if (/roof|grey_tile/.test(path)) return 0x8f8178;
  if (/wood|oak/.test(path)) return 0xb88c63;
  if (/brick/.test(path)) return 0xb07060;
  if (/paving|concrete|terrazzo|slab/.test(path)) return 0xcac4b6;
  if (/soil|mud/.test(path)) return 0x8d7159;
  if (/linen|fabric|rug/.test(path)) return 0xd5c8b6;
  if (/metal|asphalt/.test(path)) return 0x73797b;
  if (/wall|tile/.test(path)) return 0xe8e2d8;
  return 0xd5d0c5;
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
    color: props.liteAssets ? liteFallbackColor(options) : options.color,
    roughness: options.roughness ?? 0.72,
    metalness: options.metalness ?? 0.02,
  });
  if (props.liteAssets) return material;
  material.map = texture(options.diffuse, true, repeat, () => {
    material.map = null;
    material.needsUpdate = true;
  });
  if (options.normal) {
    material.normalMap = texture(options.normal, false, repeat, () => {
      material.normalMap = null;
      material.needsUpdate = true;
    });
  }
  if (options.arm) {
    const arm = texture(options.arm, false, repeat, () => {
      material.roughnessMap = null;
      material.metalnessMap = null;
      material.needsUpdate = true;
    });
    material.roughnessMap = arm;
    material.metalnessMap = arm;
    // 2026-12-12：不再把 ARM 贴图挂到 aoMap。BoxGeometry 无 uv2，aoMap 采样落到
    // 无效 UV → 屋顶这类材质被压成纯黑（对照实验：去掉 aoMap 即恢复正常红瓦）。
    // roughness/metalness 通道照常使用 ARM 贴图，视觉细节不受影响。
  }
  return material;
}

function addBox(
  parent: THREE.Object3D,
  size: [number, number, number],
  position: [number, number, number],
  material: THREE.Material | THREE.Material[],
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

function buildSite(materials: SceneMaterials): void {
  disposeGroup(siteGroup);
  setGeoOffsetFromPlan();
  const sitePlan = currentSitePlan();
  const siteWidth = sitePlan.plot.w / 1000 + 0.35;
  const siteDepth = sitePlan.plot.h / 1000 + 0.35;

  const site = new THREE.Mesh(new THREE.CircleGeometry(32, 96), materials.meadow);
  site.rotation.x = -Math.PI / 2;
  site.position.y = -0.1;
  site.receiveShadow = true;
  siteGroup.add(site);

  const slab = addBox(siteGroup, [siteWidth, 0.32, siteDepth], [0, 0.06, 0], materials.soilDark);
  slab.receiveShadow = true;

  // 总平面分区实时转成场地盒子；分区几何已经通过越界检查
  for (const zone of sitePlan.zones) {
    if (zone.areaM2 <= 0) continue;
    const zoneMaterial = zone.kind === 'rearGarden'
      ? materials.mud
      : zone.kind === 'parking'
        ? materials.asphalt
        : zone.kind === 'frontCourt'
          ? materials.paving
          : zone.kind === 'farmYard'
            ? materials.antiSlipConcrete
            : zone.paved
              ? materials.concreteTile
              : materials.soil;
    const yard = addBox(
      siteGroup,
      [zone.w / 1000, 0.05, zone.h / 1000],
      [geoToSceneX(zone.x + zone.w / 2), 0.04, geoToSceneZ(zone.y + zone.h / 2)],
      zoneMaterial,
    );
    yard.receiveShadow = true;
  }

  // ---- 场地美化：前院铺装 + 入户步道 + 绿篱 + 乔木 + 侧向车道（全用现有材质，零新素材）----
  // 建筑占位 x∈[-W/2,W/2]、z∈[-D/2,D/2]；入户面（南）= -Z 方向。
  const halfW = siteWidth / 2;
  const halfD = siteDepth / 2;

  // 前院铺装：建筑南侧一圈平台，比建筑略宽，给房子一个"落地基座"。
  const terraceDepth = Math.max(2.4, siteDepth * 0.5);
  const terrace = addBox(
    siteGroup,
    [siteWidth + 1.6, 0.06, terraceDepth],
    [0, 0.03, -halfD - terraceDepth / 2 + 0.1],
    materials.paving,
  );
  terrace.receiveShadow = true;

  // 入户步道：从平台中心延伸到地块边缘，强化"大门正面"构图。
  const walk = addBox(siteGroup, [1.6, 0.07, 6], [0, 0.035, -halfD - terraceDepth - 2.6], materials.paving);
  walk.receiveShadow = true;

  // 侧向车道：建筑东侧一条沥青带，给场地真实感与功能分区。
  const drive = addBox(siteGroup, [2.6, 0.05, siteDepth + 4], [halfW + 2.6, 0.025, 0], materials.asphalt);
  drive.receiveShadow = true;

  // 绿篱：沿步道两侧 + 前院南缘，用连续灌木冠替代规则长条盒子。
  const hedge = (size: [number, number, number], pos: [number, number, number]): void => {
    const alongX = size[0] > size[2];
    const length = alongX ? size[0] : size[2];
    const count = Math.max(4, Math.round(length / 0.3));
    for (let index = 0; index < count; index += 1) {
      const t = count === 1 ? 0 : index / (count - 1) - 0.5;
      const jitter = (index % 5 - 2) * 0.025;
      const shrub = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), materials.foliage);
      shrub.scale.set(
        alongX ? 0.29 : 0.25 + (index % 2) * 0.03,
        size[1] * 0.56 + (index % 3) * 0.018,
        alongX ? 0.25 + (index % 2) * 0.03 : 0.29,
      );
      shrub.position.set(
        pos[0] + (alongX ? t * length : jitter),
        pos[1],
        pos[2] + (alongX ? jitter : t * length),
      );
      shrub.castShadow = true;
      shrub.receiveShadow = true;
      siteGroup.add(shrub);
    }
  };
  hedge([0.42, 0.48, terraceDepth + 5], [-1.4, 0.24, -halfD - (terraceDepth + 5) / 2 + 0.1]);
  hedge([0.42, 0.48, terraceDepth + 5], [1.4, 0.24, -halfD - (terraceDepth + 5) / 2 + 0.1]);
  hedge([siteWidth + 1.6, 0.42, 0.42], [0, 0.21, -halfD - terraceDepth - 0.25]);

  // 乔木：固定几棵分布在四角与院前，避免遮挡主立面。用多簇冠层替代单球，降低卡通感。
  const tree = (x: number, z: number, scale = 1): void => {
    const grassRing = new THREE.Mesh(new THREE.CircleGeometry(0.58 * scale, 28), materials.grassPath);
    grassRing.rotation.x = -Math.PI / 2;
    grassRing.position.set(x, 0.018, z);
    grassRing.receiveShadow = true;
    siteGroup.add(grassRing);
    const soilBed = new THREE.Mesh(new THREE.CircleGeometry(0.34 * scale, 28), materials.soilDark);
    soilBed.rotation.x = -Math.PI / 2;
    soilBed.position.set(x, 0.022, z);
    soilBed.receiveShadow = true;
    siteGroup.add(soilBed);
    addCylinder(siteGroup, 0.1 * scale, 0.15 * scale, 1.55 * scale, 9, [x, 0.775 * scale, z], materials.oakDark);
    const lobes: Array<[number, number, number, number, number, number]> = [
      [0, 2.05, 0, 0.95, 0.88, 0.92],
      [-0.52, 1.9, 0.16, 0.68, 0.62, 0.7],
      [0.5, 1.96, -0.12, 0.72, 0.66, 0.68],
      [0.08, 2.5, 0.12, 0.58, 0.55, 0.6],
    ];
    for (const [dx, y, dz, sx, sy, sz] of lobes) {
      const canopy = new THREE.Mesh(new THREE.SphereGeometry(scale, 12, 10), materials.foliage);
      canopy.scale.set(sx, sy, sz);
      canopy.position.set(x + dx * scale, y * scale, z + dz * scale);
      canopy.castShadow = true;
      canopy.receiveShadow = true;
      siteGroup.add(canopy);
    }
  };
  tree(-halfW - 2.2, -halfD - 1.2, 1.1);
  tree(halfW + 4.6, halfD + 1.0, 0.9);
  tree(-halfW - 3.0, halfD + 2.4, 1.0);
  tree(3.6, -halfD - terraceDepth - 3.4, 0.8);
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

function buildHouse(materials: SceneMaterials): void {
  doorLeafRegistry.clear();
  disposeGroup(shellGroup);
  disposeGroup(floorOneGroup);
  disposeGroup(floorTwoGroup);
  disposeGroup(floorThreeGroup);
  // 动态楼层（floor4+）：每次重建前清空旧壳，避免叠加与泄漏
  for (const group of extraFloorGroups.values()) disposeGroup(group);
  // 注册表已删除的动态层：把空壳从场景与 Map 中回收，避免删层后残留（内存泄漏）
  for (const staleId of staleDynamicGroupIds(extraFloorGroups.keys())) {
    const group = extraFloorGroups.get(staleId);
    if (group) {
      group.removeFromParent();
      disposeGroup(group);
    }
    extraFloorGroups.delete(staleId);
  }
  disposeGroup(structureGroup);

  // 参数化墙体：由几何模型（mm，唯一数据源）生成，含门窗洞口竖向分割与窗玻璃
  const openingsByWall = new Map<string, ReturnType<typeof openingsForFloor>>();
  for (const floor of allFloorIds()) {
    for (const opening of planOpenings(floor)) {
      const list = openingsByWall.get(opening.wallId) || [];
      list.push(opening);
      openingsByWall.set(opening.wallId, list);
    }
  }
  // 楼层壳组来自注册表：既有三层沿用固定组，新增层走 floorGroupFor 动态组
  const floorGroups: Array<[DesignFloor, THREE.Group]> = allFloorGroups();
  for (const [floor, group] of floorGroups) {
    const base = walkBaseOf(floor);
    const wallHeight = wallHeightOf(floor);
    const extent = wallExtents(floor);
    const extentCenterX = (extent.minX + extent.maxX) / 2;
    const extentCenterY = (extent.minY + extent.maxY) / 2;
    for (const wall of planWalls(floor)) {
      const [ux, uy] = wallUnit(wall);
      const length = wallLength(wall);
      const horizontal = Math.abs(uy) < 0.5;
      const thickness = wall.thickness / 1000;
      const segments = wallSegments(wall, openingsByWall.get(wall.id) || []);
      // 外墙：大面外侧=水泥实拍、内侧=白灰；内墙保持白灰（runs 与洞口共用）
      let wallMaterial: THREE.Material | THREE.Material[] = materials.wall;
      if (wall.kind === 'external') {
        const faces: THREE.Material[] = Array(6).fill(materials.wall);
        const outer = horizontal ? (wall.y1 < extentCenterY ? 5 : 4) : (wall.x1 < extentCenterX ? 1 : 0);
        faces[outer] = activePresetName() === 'villa3f' ? materials.whiteTile : materials.cement;
        wallMaterial = faces;
      }
      for (const run of segments.runs) {
        const mid = (run.a + run.b) / 2;
        const len = (run.b - run.a) / 1000;
        const cx = wall.x1 + ux * mid;
        const cy = wall.y1 + uy * mid;
        const mesh = addBox(
          group,
          horizontal ? [len, wallHeight, thickness] : [thickness, wallHeight, len],
          [geoToSceneX(cx), base + wallHeight / 2, geoToSceneZ(cy)],
          wallMaterial,
          wall.id,
        );
        mesh.userData.kind = 'wall';
      }
      for (const opening of openingsByWall.get(wall.id) || []) {
        const spanA = opening.center - opening.width / 2;
        const spanB = opening.center + opening.width / 2;
        const mid = (spanA + spanB) / 2;
        const len = (spanB - spanA) / 1000;
        const cx = wall.x1 + ux * mid;
        const cy = wall.y1 + uy * mid;
        const pos: [number, number, number] = [geoToSceneX(cx), 0, geoToSceneZ(cy)];
        const vertical = openingVerticalRange(opening);
        if (vertical.bottom > 0.01) {
          const lower = addBox(
            group,
            horizontal ? [len, vertical.bottom / 1000, thickness] : [thickness, vertical.bottom / 1000, len],
            [pos[0], base + vertical.bottom / 2000, pos[2]],
            wallMaterial,
            wall.id,
          );
          lower.userData.kind = 'wall';
        }
        if (vertical.top < wallHeight * 1000 - 1) {
          const upperHeight = wallHeight - vertical.top / 1000;
          const upper = addBox(
            group,
            horizontal ? [len, upperHeight, thickness] : [thickness, upperHeight, len],
            [pos[0], base + vertical.top / 1000 + upperHeight / 2, pos[2]],
            wallMaterial,
            wall.id,
          );
          upper.userData.kind = 'wall';
        }
        if (opening.kind === 'window') {
          const glassHeight = (vertical.top - vertical.bottom) / 1000;
          const glass = addBox(
            group,
            horizontal ? [len, glassHeight, 0.02] : [0.02, glassHeight, len],
            [pos[0], base + (vertical.bottom + vertical.top) / 2000, pos[2]],
            materials.glass,
            wall.id,
          );
          glass.userData.kind = 'glass';
          glass.castShadow = false;
          // 农村自建房防盗窗：外窗加竖向铁栅栏（villa3f）
          if (wall.kind === 'external' && activePresetName() === 'villa3f') {
            const bars = Math.max(3, Math.round(len / 0.42));
            const outward = horizontal ? (wall.y1 < extentCenterY ? -1 : 1) : (wall.x1 < extentCenterX ? -1 : 1);
            for (let index = 0; index <= bars; index += 1) {
              const t = spanA + ((spanB - spanA) * index) / bars;
              const bx = wall.x1 + ux * t;
              const by = wall.y1 + uy * t;
              addBox(
                group,
                horizontal ? [0.025, glassHeight, 0.025] : [0.025, glassHeight, 0.025],
                [geoToSceneX(bx) + (horizontal ? 0 : outward * 0.1), base + (vertical.bottom + vertical.top) / 2000, geoToSceneZ(by) + (horizontal ? outward * 0.1 : 0)],
                materials.dark,
              ).userData.kind = 'grill';
            }
            for (const ratio of [0.08, 0.92]) {
              addBox(
                group,
                horizontal ? [len, 0.025, 0.025] : [0.025, 0.025, len],
                [
                  pos[0] + (horizontal ? 0 : outward * 0.1),
                  base + vertical.bottom + glassHeight * ratio,
                  pos[2] + (horizontal ? outward * 0.1 : 0),
                ],
                materials.dark,
              ).userData.kind = 'grill';
            }
          }
          // 外墙窗加深色窗框（外立面可读性）
          if (wall.kind === 'external') {
            const outward = horizontal ? (wall.y1 < extentCenterY ? -1 : 1) : (wall.x1 < extentCenterX ? -1 : 1);
            const frame = addBox(
              group,
              horizontal ? [len + 0.08, glassHeight + 0.08, 0.05] : [0.05, glassHeight + 0.08, len + 0.08],
              horizontal ? [pos[0], pos[1], pos[2] + outward * 0.07] : [pos[0] + outward * 0.07, pos[1], pos[2]],
              materials.oakDark,
              wall.id,
            );
            frame.userData.kind = 'frame';
          }
        } else if (opening.kind === 'door') {
          // 门：门框套 + 开启状态门扇（绕铰链旋转，与 2D 门弧一致）+ 把手
          const leafHeight = (vertical.top - vertical.bottom) / 1000;
          const frameMat = materials.oakDark;
          const jambA = addBox(
            group,
            horizontal ? [0.07, leafHeight + 0.06, thickness + 0.05] : [thickness + 0.05, leafHeight + 0.06, 0.07],
            [geoToSceneX(wall.x1 + ux * (spanA + 0.035)), base + (vertical.bottom + vertical.top) / 2000, geoToSceneZ(wall.y1 + uy * (spanA + 0.035))],
            frameMat,
            opening.id,
          );
          jambA.userData.kind = 'door';
          const jambB = addBox(
            group,
            horizontal ? [0.07, leafHeight + 0.06, thickness + 0.05] : [thickness + 0.05, leafHeight + 0.06, 0.07],
            [geoToSceneX(wall.x1 + ux * (spanB - 0.035)), base + (vertical.bottom + vertical.top) / 2000, geoToSceneZ(wall.y1 + uy * (spanB - 0.035))],
            frameMat,
            opening.id,
          );
          jambB.userData.kind = 'door';
          const isDouble = !!opening.double && opening.width >= 1200;
          const leafCount = isDouble ? 2 : 1;
          const leafSpanM = (spanB - spanA) / leafCount;
          const leafLen = Math.max(0.1, (leafSpanM - (isDouble ? 0.1 : 0.12)) / 1000);
          const doorMaterial = opening.id === 'door-entry' ? materials.entryDoorRed : materials.oak;
          const assembly = new THREE.Group();
          group.add(assembly);
          const leafEntries: Array<{ group: THREE.Group; closedAngle: number; ajarAngle: number }> = [];
          // 入户门：室外台阶 + 入口雨棚（外观一眼认出大门）
          if (opening.id === 'door-entry') {
            const entryX = geoToSceneX(wall.x1 + ux * opening.center);
            const groundZ = geoToSceneZ(0);
            const doorWidthM = opening.width / 1000;
            addBox(floorOneGroup, [doorWidthM + 0.45, 0.22, 0.48], [entryX, 0.11, groundZ - 0.24], materials.brick);
            addBox(floorOneGroup, [doorWidthM + 0.85, 0.11, 0.42], [entryX, 0.055, groundZ - 0.68], materials.brick);
            addBox(floorOneGroup, [doorWidthM + 0.6, 0.1, 1.05], [entryX, 2.58, groundZ + 0.3], materials.concrete);
          }
          for (let leafIndex = 0; leafIndex < leafCount; leafIndex += 1) {
            const direction = leafIndex === 0 ? 1 : -1;
            const hingeT = leafIndex === 0 ? spanA + 0.06 : spanB - 0.06;
            const hingeX = wall.x1 + ux * hingeT;
            const hingeY = wall.y1 + uy * hingeT;
            const leafGroup = new THREE.Group();
            leafGroup.position.set(geoToSceneX(hingeX), base + vertical.bottom / 1000, geoToSceneZ(hingeY));
            const leaf = addBox(
              leafGroup,
              horizontal ? [leafLen, leafHeight, 0.055] : [0.055, leafHeight, leafLen],
              horizontal ? [leafLen / 2, leafHeight / 2, 0] : [0, leafHeight / 2, leafLen / 2],
              doorMaterial,
              opening.id,
            );
            leaf.userData.kind = 'door';
            const knobZ = horizontal ? 0.06 : 0;
            const knobX = horizontal ? 0 : 0.06;
            const knobPos: [number, number, number] = horizontal
              ? [leafLen - 0.14, leafHeight * 0.45, knobZ]
              : [knobX, leafHeight * 0.45, leafLen - 0.14];
            const knob = addCylinder(leafGroup, 0.024, 0.024, 0.1, 12, knobPos, materials.dark);
            knob.rotation.x = horizontal ? Math.PI / 2 : 0;
            knob.rotation.z = horizontal ? 0 : Math.PI / 2;
            const closedDX = ux * direction;
            const closedDZ = uy * direction;
            const closedAngle = Math.atan2(-closedDZ, closedDX);
            const openDX = -uy * (opening.swing ?? 1);
            const openDZ = ux * (opening.swing ?? 1);
            const openAngle = Math.atan2(-openDZ, openDX);
            let angleDiff = openAngle - closedAngle;
            while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
            while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
            const ajarAngle = closedAngle + angleDiff * 0.92;
            leafGroup.rotation.y = closedAngle;
            assembly.add(leafGroup);
            leafEntries.push({ group: leafGroup, closedAngle, ajarAngle });
          }
          // 初始关闭：外观视图能清楚看到双扇门；E 键 / 点击同时打开两扇
          doorLeafRegistry.set(opening.id, {
            group: assembly,
            closedAngle: leafEntries[0]?.closedAngle ?? 0,
            ajarAngle: leafEntries[0]?.ajarAngle ?? 0,
            open: false,
            progress: 0,
            anchor: new THREE.Vector3(pos[0], base + 1.0, pos[2]),
            leaves: leafEntries,
          });
        }
      }
    }
  }

  // 楼板严格跟随每一层真实墙网包络和楼板顶标高，避免楼层之间错位或漂浮
  const f1Ext = wallExtents('floor1');
  addBox(
    floorOneGroup,
    [(f1Ext.maxX - f1Ext.minX) / 1000 + 0.1, 0.18, (f1Ext.maxY - f1Ext.minY) / 1000 + 0.1],
    [
      geoToSceneX((f1Ext.minX + f1Ext.maxX) / 2),
      walkBaseOf('floor1') - 0.09,
      geoToSceneZ((f1Ext.minY + f1Ext.maxY) / 2),
    ],
    materials.terrazzo,
    'slab-floor1',
  );
  if (activePresetName() === 'courtyard') {
    const courtBase = walkBaseOf('floor1');
    const courtSurface = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      height: number,
      material: THREE.Material,
      offset = 0,
    ): THREE.Mesh => {
      const mesh = addBox(
        floorOneGroup,
        [(x2 - x1) / 1000, height, (y2 - y1) / 1000],
        [geoToSceneX((x1 + x2) / 2), courtBase + 0.045 + offset + height / 2, geoToSceneZ((y1 + y2) / 2)],
        material,
      );
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      return mesh;
    };

    // 整个前院先铺青石砖，再用暖色石材做出入院主路与通往正房、厢房的支路。
    courtSurface(240, 240, 13360, 4980, 0.04, materials.concreteTile);
    courtSurface(5500, 240, 8100, 4980, 0.022, materials.paving, 0.04);
    courtSurface(1550, 4050, 5500, 4980, 0.022, materials.paving, 0.04);
    courtSurface(8100, 4050, 12200, 4980, 0.022, materials.paving, 0.04);

    const plantingBed = (x1: number, y1: number, x2: number, y2: number): void => {
      courtSurface(x1, y1, x2, y2, 0.055, materials.meadow, 0.062);
      const border = 0.14;
      const curbY = courtBase + 0.12;
      addBox(floorOneGroup, [(x2 - x1) / 1000, 0.16, border], [geoToSceneX((x1 + x2) / 2), curbY, geoToSceneZ(y1)], materials.concrete);
      addBox(floorOneGroup, [(x2 - x1) / 1000, 0.16, border], [geoToSceneX((x1 + x2) / 2), curbY, geoToSceneZ(y2)], materials.concrete);
      addBox(floorOneGroup, [border, 0.16, (y2 - y1) / 1000], [geoToSceneX(x1), curbY, geoToSceneZ((y1 + y2) / 2)], materials.concrete);
      addBox(floorOneGroup, [border, 0.16, (y2 - y1) / 1000], [geoToSceneX(x2), curbY, geoToSceneZ((y1 + y2) / 2)], materials.concrete);
    };

    plantingBed(650, 850, 3150, 3150);
    plantingBed(10250, 850, 12900, 3150);

    // 中央树池与东西两块草坪，把露天院子从“白板地”变成有层次的合院庭院。
    const islandGrass = new THREE.Mesh(new THREE.CircleGeometry(0.78, 32), materials.meadow);
    islandGrass.rotation.x = -Math.PI / 2;
    islandGrass.position.set(geoToSceneX(9000), courtBase + 0.092, geoToSceneZ(2550));
    islandGrass.receiveShadow = true;
    floorOneGroup.add(islandGrass);
    addCylinder(floorOneGroup, 0.72, 0.72, 0.08, 32, [geoToSceneX(9000), courtBase + 0.055, geoToSceneZ(2550)], materials.concrete);

    const courtyardTree = (xMm: number, yMm: number, scale: number): void => {
      const x = geoToSceneX(xMm);
      const z = geoToSceneZ(yMm);
      addCylinder(floorOneGroup, 0.09 * scale, 0.14 * scale, 1.45 * scale, 9, [x, courtBase + 0.09 + 0.725 * scale, z], materials.oakDark);
      const lobes: Array<[number, number, number, number, number, number]> = [
        [0, 1.92, 0, 0.84, 0.8, 0.84],
        [-0.46, 1.78, 0.12, 0.58, 0.54, 0.6],
        [0.44, 1.82, -0.1, 0.62, 0.58, 0.62],
        [0.05, 2.32, 0.08, 0.5, 0.48, 0.52],
      ];
      for (const [dx, dy, dz, sx, sy, sz] of lobes) {
        const canopy = new THREE.Mesh(new THREE.SphereGeometry(scale, 12, 10), materials.foliage);
        canopy.scale.set(sx, sy, sz);
        canopy.position.set(x + dx * scale, courtBase + 0.09 + dy * scale, z + dz * scale);
        canopy.castShadow = true;
        canopy.receiveShadow = true;
        floorOneGroup.add(canopy);
      }
    };

    courtyardTree(1900, 2000, 0.78);
    courtyardTree(11550, 2000, 0.82);
    courtyardTree(9000, 2550, 1.02);
  }
  const f2Ext = wallExtents('floor2');
  const slabCenterX = geoToSceneX((f2Ext.minX + f2Ext.maxX) / 2);
  const slabCenterZ = geoToSceneZ((f2Ext.minY + f2Ext.maxY) / 2);
  const slabW = (f2Ext.maxX - f2Ext.minX) / 1000 + 0.3;
  const slabD = (f2Ext.maxY - f2Ext.minY) / 1000 + 0.3;
  const slabHalfX = slabW / 2;
  const slabHalfZ = slabD / 2;
  const slabY = walkBaseOf('floor2') - 0.09;
  const hasStairHole = activePresetName() === 'villa118' || activePresetName() === 'villa3f';
  if (!planWalls('floor2').length) {
    // 空楼层不凭空造楼板
  } else if (!hasStairHole) {
    addBox(floorTwoGroup, [slabW, 0.18, slabD], [slabCenterX, slabY, slabCenterZ], materials.concrete, 'ceiling-floor2');
  } else {
    const holeX1 = geoToSceneX(STAIR_SLAB_HOLE.x1);
    const holeX2 = geoToSceneX(STAIR_SLAB_HOLE.x2);
    const holeZ1 = geoToSceneZ(STAIR_SLAB_HOLE.y2);
    const holeZ2 = geoToSceneZ(STAIR_SLAB_HOLE.y1);
    addBox(floorTwoGroup, [holeX1 - (slabCenterX - slabHalfX), 0.18, slabD], [(slabCenterX - slabHalfX + holeX1) / 2, slabY, slabCenterZ], materials.concrete, 'ceiling-floor2');
    addBox(floorTwoGroup, [(slabCenterX + slabHalfX) - holeX2, 0.18, slabD], [(holeX2 + slabCenterX + slabHalfX) / 2, slabY, slabCenterZ], materials.concrete, 'ceiling-floor2');
    addBox(floorTwoGroup, [holeX2 - holeX1, 0.18, slabCenterZ + slabHalfZ - holeZ1], [holeX1 + (holeX2 - holeX1) / 2, slabY, (holeZ1 + slabCenterZ + slabHalfZ) / 2], materials.concrete, 'ceiling-floor2');
    addBox(floorTwoGroup, [holeX2 - holeX1, 0.18, holeZ2 - (slabCenterZ - slabHalfZ)], [holeX1 + (holeX2 - holeX1) / 2, slabY, (slabCenterZ - slabHalfZ + holeZ2) / 2], materials.concrete, 'ceiling-floor2');
  }
  // 三层与动态层同样按自身真实墙网生成楼板；villa3f 的 F3 露台由屋面块一次生成
  for (const floorId of allFloorIds()) {
    if (floorId === 'floor1' || floorId === 'floor2') continue;
    if (floorId === 'floor3' && activePresetName() === 'villa3f') continue;
    if (!planWalls(floorId).length) continue;
    const ext = wallExtents(floorId);
    const width = (ext.maxX - ext.minX) / 1000 + 0.12;
    const depth = (ext.maxY - ext.minY) / 1000 + 0.12;
    addBox(
      floorGroupFor(floorId),
      [width, 0.18, depth],
      [
        geoToSceneX((ext.minX + ext.maxX) / 2),
        walkBaseOf(floorId) - 0.09,
        geoToSceneZ((ext.minY + ext.maxY) / 2),
      ],
      materials.concrete,
      floorId === 'floor3' ? 'ceiling-floor3' : `slab-${floorId}`,
    );
  }
  // 楼梯踏步（悬挑踏板样式，侧面看是明显的楼梯而非实心块）——仅 118㎡ 别墅 preset 生成
  if ((activePresetName() === 'villa118' || activePresetName() === 'villa3f') && planWalls('floor1').length > 0) {
    const treadDepth = (STAIRCASE.y2 - STAIRCASE.y1) / 1000 / STAIRCASE.steps;
    const riser = STAIRCASE.rise / STAIRCASE.steps;
    const stepX = geoToSceneX((STAIRCASE.x1 + STAIRCASE.x2) / 2);
    for (let index = 0; index < STAIRCASE.steps; index += 1) {
      const top = STAIRCASE.bottomBase + ((index + 1) * STAIRCASE.rise) / STAIRCASE.steps;
      const zCenter = geoToSceneZ(STAIRCASE.y1) + (index + 0.5) * treadDepth;
      const step = addBox(floorOneGroup, [0.78, 0.07, treadDepth], [stepX, top - 0.035, zCenter], materials.oak);
      step.userData.kind = 'stair';
      const stepUpper = addBox(floorTwoGroup, [0.78, 0.07, treadDepth], [stepX, top - 0.035, zCenter], materials.oak);
      stepUpper.userData.kind = 'stair';
      if (activePresetName() === 'villa3f') {
        // F2→F3 第二跑：同一楼梯几何整体抬高一个层高
        const stepRise2 = addBox(floorTwoGroup, [0.78, 0.07, treadDepth], [stepX, top - 0.035 + 2.83, zCenter], materials.oak);
        stepRise2.userData.kind = 'stair';
      }
    }
    // 扶手侧板（西侧，高 0.9m，随坡度）
    const railLength = Math.hypot(STAIRCASE.y2 - STAIRCASE.y1, STAIRCASE.rise) / 1000;
    const railAngle = Math.atan2(STAIRCASE.rise, (STAIRCASE.y2 - STAIRCASE.y1) / 1000);
    const rail = addBox(
      floorOneGroup,
      [0.05, 0.06, railLength],
      [geoToSceneX(STAIRCASE.x1 + 40), STAIRCASE.bottomBase + STAIRCASE.rise / 2 + 0.9, geoToSceneZ((STAIRCASE.y1 + STAIRCASE.y2) / 2)],
      materials.oakDark,
    );
    rail.rotation.x = -railAngle;
    const railUpper = addBox(
      floorTwoGroup,
      [0.05, 0.06, railLength],
      [geoToSceneX(STAIRCASE.x1 + 40), STAIRCASE.bottomBase + STAIRCASE.rise / 2 + 0.9, geoToSceneZ((STAIRCASE.y1 + STAIRCASE.y2) / 2)],
      materials.oakDark,
    );
    railUpper.rotation.x = -railAngle;
  }
  // 屋面从最高的有墙楼层派生：檐口标高 = 楼面标高 + 该层墙高，比例随真实进深变化
  const topWalledFloor = [...allFloorIds()].reverse().find((id) => planWalls(id).length > 0) || 'floor2';
  const topExt = wallExtents(topWalledFloor);
  const eaveY = walkBaseOf(topWalledFloor) + wallHeightOf(topWalledFloor) + 0.02;
  const roofMinX = geoToSceneX(topExt.minX) - 0.35;
  const roofMaxX = geoToSceneX(topExt.maxX) + 0.35;
  const roofMinZ = geoToSceneZ(topExt.minY) - 0.35;
  const roofMaxZ = geoToSceneZ(topExt.maxY) + 0.35;
  const roofWidth = roofMaxX - roofMinX;
  const roofDepth = roofMaxZ - roofMinZ;
  const roofCenterX = (roofMinX + roofMaxX) / 2;
  const roofCenterZ = (roofMinZ + roofMaxZ) / 2;
  const roofHalf = roofDepth / 2;
  const roofRise = Math.min(1.75, Math.max(0.8, roofDepth * 0.24));
  const slopeLen = Math.hypot(roofHalf, roofRise) + 0.16;
  const roofAngle = Math.atan2(roofRise, roofHalf);
  const roofRidgeY = eaveY + roofRise;
  if (activePresetName() === 'villa3f') {
    // 三层别墅：平屋顶 + 女儿墙 + F3 露台（南侧开敞）+ F2 挑出阳台
    const f3Ext = wallExtents('floor3');
    const inX = (f3Ext.minX + f3Ext.maxX) / 2;
    const inZ = (f3Ext.minY + f3Ext.maxY) / 2;
    const inW = (f3Ext.maxX - f3Ext.minX) / 1000 + 0.1;
    const inD = (f3Ext.maxY - f3Ext.minY) / 1000 + 0.1;
    // F3 室内楼板（顶 6.06）
    addBox(floorThreeGroup, [inW, 0.18, inD], [geoToSceneX(inX), 5.97, geoToSceneZ(inZ)], materials.concrete, 'ceiling-floor3');
    // F3 露台楼板：南墙以南到外包络（y 120~5120），同一标高
    const terTop = 5120;
    const terBottom = 120;
    const terD = (terTop - terBottom) / 1000;
    const terZ = geoToSceneZ((terTop + terBottom) / 2);
    addBox(floorThreeGroup, [inW, 0.18, terD + 0.1], [geoToSceneX(inX), 5.97, terZ], materials.concreteTile, 'terrace-slab3');
    // 平屋顶（室内顶 8.71 上方）+ 女儿墙
    const flatRoof = addBox(
      floorThreeGroup,
      [inW, 0.18, inD],
      [geoToSceneX(inX), 8.8, geoToSceneZ(inZ)],
      materials.roof,
      'roof-slab3',
    );
    flatRoof.userData.kind = 'roof';
    const parapet = (size: [number, number, number], pos: [number, number, number]): void => {
      addBox(floorThreeGroup, size, pos, materials.redBrick).userData.kind = 'roof';
    };
    parapet([inW, 0.5, 0.12], [geoToSceneX(inX), 8.8 + 0.34, geoToSceneZ(f3Ext.maxY)]);
    parapet([0.12, 0.5, inD], [geoToSceneX(f3Ext.minX), 8.8 + 0.34, geoToSceneZ(inZ)]);
    parapet([0.12, 0.5, inD], [geoToSceneX(f3Ext.maxX), 8.8 + 0.34, geoToSceneZ(inZ)]);
    parapet([inW, 0.5, 0.12], [geoToSceneX(inX), 8.8 + 0.34, geoToSceneZ(f3Ext.minY)]);
    // 露台栏杆（南/西/东三边，高 1.0m）
    const terraceRail = (axis: 'x' | 'z', fixed: number, from: number, to: number): void => {
      const length = Math.abs(to - from) / 1000;
      if (length <= 0.1) return;
      const center = (from + to) / 2;
      const top = 6.06 + 1.0;
      const sizeX: [number, number, number] = axis === 'z' ? [0.06, 0.06, length] : [length, 0.06, 0.06];
      const pos: [number, number, number] = axis === 'z'
        ? [geoToSceneX(fixed), top, geoToSceneZ(center)]
        : [geoToSceneX(center), top, geoToSceneZ(fixed)];
      addBox(floorThreeGroup, sizeX, pos, materials.oakDark).userData.kind = 'roof';
      const posts = Math.max(2, Math.round(length / 1.1));
      for (let index = 0; index <= posts; index += 1) {
        const t = from + (to - from) * (index / posts);
        const postSize: [number, number, number] = axis === 'z' ? [0.05, 1.0, 0.05] : [0.05, 1.0, 0.05];
        const postPos: [number, number, number] = axis === 'z'
          ? [geoToSceneX(fixed), 6.06 + 0.5, geoToSceneZ(t)]
          : [geoToSceneX(t), 6.06 + 0.5, geoToSceneZ(fixed)];
        addBox(floorThreeGroup, postSize, postPos, materials.oakDark).userData.kind = 'roof';
      }
    };
    // 南沿（沿 X，固定 Z=120）；西/东沿（沿 Z，固定 X=120/13480）
    terraceRail('x', 120, 120, 13480);
    terraceRail('z', 120, 120, 5120);
    terraceRail('z', 13480, 120, 5120);
    // F2 挑出阳台（南墙 west 段，挑出 1.4m）+ 三面栏杆
    const bX1 = geoToSceneX(390);
    const bX2 = geoToSceneX(2010);
    const bZ1 = geoToSceneZ(120);
    const bZ2 = geoToSceneZ(-1280);
    // 阳台板加厚到 260mm（外观能看到板的厚度），外沿下方两根支撑柱承托
    const balconyThickness = 0.26;
    addBox(
      floorTwoGroup,
      [bX2 - bX1, balconyThickness, bZ1 - bZ2],
      [(bX1 + bX2) / 2, 3.23 - balconyThickness / 2, (bZ1 + bZ2) / 2],
      materials.concrete,
    ).userData.kind = 'trim';
    const columnZ = (bZ1 + bZ2) / 2;
    const columnTop = 3.23 - balconyThickness;
    for (const cx of [bX1 + 0.22, bX2 - 0.22]) {
      addBox(
        floorOneGroup,
        [0.22, columnTop, 0.22],
        [cx, columnTop / 2, columnZ],
        materials.concrete,
      ).userData.kind = 'column';
      // 柱脚小基座
      addBox(floorOneGroup, [0.34, 0.12, 0.34], [cx, 0.06, columnZ], materials.brick).userData.kind = 'column';
    }
    const balconyRail = (axis: 'x' | 'z', fixed: number, from: number, to: number): void => {
      const length = Math.abs(to - from) / 1000;
      if (length <= 0.05) return;
      const center = (from + to) / 2;
      const sizeX: [number, number, number] = axis === 'z' ? [0.06, 0.06, length] : [length, 0.06, 0.06];
      const pos: [number, number, number] = axis === 'z'
        ? [geoToSceneX(fixed), 3.23 + 1.0, geoToSceneZ(center)]
        : [geoToSceneX(center), 3.23 + 1.0, geoToSceneZ(fixed)];
      addBox(floorTwoGroup, sizeX, pos, materials.oakDark).userData.kind = 'trim';
      const posts = Math.max(2, Math.round(length / 0.9));
      for (let index = 0; index <= posts; index += 1) {
        const t = from + (to - from) * (index / posts);
        const postPos: [number, number, number] = axis === 'z'
          ? [geoToSceneX(fixed), 3.23 + 0.5, geoToSceneZ(t)]
          : [geoToSceneX(t), 3.23 + 0.5, geoToSceneZ(fixed)];
        addBox(floorTwoGroup, [0.05, 1.0, 0.05], postPos, materials.oakDark).userData.kind = 'trim';
      }
    };
    // 南沿（沿 X，固定 Z=-1160）；西/东沿（沿 Z，固定 X=390/2010）
    balconyRail('x', -1160, 390, 2010);
    balconyRail('z', 390, 120, -1280);
    balconyRail('z', 2010, 120, -1280);
  } else {
  const roofSlopeMaterial = activePresetName() === 'courtyard'
    ? materials.greyTile
    : activePresetName() === 'villa118'
      ? materials.ceramicRoof
      : materials.tile;
  const roofGroup = floorGroupFor(topWalledFloor);
  const northSlope = addBox(roofGroup, [roofWidth + 0.4, 0.14, slopeLen], [roofCenterX, eaveY + roofRise / 2, roofCenterZ + roofHalf / 2], roofSlopeMaterial);
  northSlope.rotation.x = roofAngle;
  northSlope.userData.kind = 'roof';
  const southSlope = addBox(roofGroup, [roofWidth + 0.4, 0.14, slopeLen], [roofCenterX, eaveY + roofRise / 2, roofCenterZ - roofHalf / 2], roofSlopeMaterial);
  southSlope.rotation.x = -roofAngle;
  southSlope.userData.kind = 'roof';
  addBox(roofGroup, [roofWidth + 0.6, 0.2, 0.34], [roofCenterX, roofRidgeY + 0.08, roofCenterZ], roofSlopeMaterial).userData.kind = 'roof';
  // 山墙（三角封板）
  const gableMaterial = materials.wall.clone();
  gableMaterial.side = THREE.DoubleSide;
  for (const endX of [roofMinX, roofMaxX]) {
    const shape = new THREE.Shape();
    shape.moveTo(-roofHalf - 0.2, 0);
    shape.lineTo(roofHalf + 0.2, 0);
    shape.lineTo(0, roofRise);
    shape.closePath();
    const gable = new THREE.Mesh(new THREE.ShapeGeometry(shape), gableMaterial);
    gable.rotation.y = Math.PI / 2;
    gable.position.set(endX, eaveY, roofCenterZ);
    gable.userData.kind = 'roof';
    roofGroup.add(gable);
  }
  // 檐口带（屋顶下白色线脚圈）
  addBox(roofGroup, [roofWidth, 0.2, 0.18], [roofCenterX, eaveY - 0.04, roofMaxZ - 0.1], materials.wallDark).userData.kind = 'roof';
  addBox(roofGroup, [roofWidth, 0.2, 0.18], [roofCenterX, eaveY - 0.04, roofMinZ + 0.1], materials.wallDark).userData.kind = 'roof';
  addBox(roofGroup, [0.18, 0.2, roofDepth], [roofMaxX - 0.1, eaveY - 0.04, roofCenterZ], materials.wallDark).userData.kind = 'roof';
  addBox(roofGroup, [0.18, 0.2, roofDepth], [roofMinX + 0.1, eaveY - 0.04, roofCenterZ], materials.wallDark).userData.kind = 'roof';
  }

  // ---- 动态楼层壳（floor4+）：标准层楼板 + 顶层封顶/女儿墙/露台栏杆 ----
  // 注册表来自 designStudioSceneFloors，无墙的动态层不凭空造几何（返回空集合）。
  for (const id of dynamicShellFloorIds()) {
    if (!planWalls(id).length) continue;
    const ext = wallExtents(id);
    const base = walkBaseOf(id);
    const wallHeight = wallHeightOf(id);
    const cx = geoToSceneX((ext.minX + ext.maxX) / 2);
    const cz = geoToSceneZ((ext.minY + ext.maxY) / 2);
    const w = (ext.maxX - ext.minX) / 1000 + 0.3;
    const d = (ext.maxY - ext.minY) / 1000 + 0.3;
    const group = floorGroupFor(id);
    const cap = roofCapForFloor(id);
    if (cap === 'flat' || cap === 'roof') {
      const topY = base + wallHeight;
      addBox(group, [w, 0.18, d], [cx, topY + 0.09, cz], materials.roof, `roofcap-${id}`).userData.kind = 'roof';
      const parapet = (size: [number, number, number], pos: [number, number, number], oid: string): void => {
        addBox(group, size, pos, materials.redBrick, oid).userData.kind = 'roof';
      };
      parapet([w, 0.5, 0.12], [cx, topY + 0.43, cz + d / 2 - 0.06], `parapet-${id}-s`);
      parapet([w, 0.5, 0.12], [cx, topY + 0.43, cz - d / 2 + 0.06], `parapet-${id}-n`);
      parapet([0.12, 0.5, d], [cx + w / 2 - 0.06, topY + 0.43, cz], `parapet-${id}-e`);
      parapet([0.12, 0.5, d], [cx - w / 2 + 0.06, topY + 0.43, cz], `parapet-${id}-w`);
    } else if (cap === 'terrace') {
      const topY = base + wallHeight;
      addBox(group, [w, 0.18, d], [cx, topY + 0.09, cz], materials.concreteTile, `roofcap-${id}`).userData.kind = 'roof';
      const rail = (size: [number, number, number], pos: [number, number, number], oid: string): void => {
        addBox(group, size, pos, materials.oakDark, oid).userData.kind = 'roof';
      };
      rail([w, 0.06, 0.06], [cx, base + 1.0, cz + d / 2 - 0.05], `rail-${id}-s`);
      rail([w, 0.06, 0.06], [cx, base + 1.0, cz - d / 2 + 0.05], `rail-${id}-n`);
      rail([0.06, 0.06, d], [cx + w / 2 - 0.05, base + 1.0, cz], `rail-${id}-e`);
      rail([0.06, 0.06, d], [cx - w / 2 + 0.05, base + 1.0, cz], `rail-${id}-w`);
    }
  }

  // ---- 结构域：按真实动态楼层生成轴网柱 + 楼板（不再写死三层演示）----
  const columnMaterial = new THREE.MeshStandardMaterial({
    color: 0x6f7774,
    roughness: 0.7,
    metalness: 0.04,
    wireframe: true,
  });
  const frameLevels = buildStructuralFrame(
    allFloorIds()
      .filter((id) => planWalls(id).length > 0)
      .map((id) => ({
        id,
        baseM: walkBaseOf(id),
        wallHeightM: wallHeightOf(id),
        extents: { ...wallExtents(id), hasWalls: true },
      })),
  );
  for (const level of frameLevels) {
    for (const col of level.columns) {
      const column = addBox(
        structureGroup,
        [0.28, level.wallHeightM, 0.28],
        [geoToSceneX(col.x), level.baseM + level.wallHeightM / 2, geoToSceneZ(col.z)],
        columnMaterial,
        `frame-column-${level.id}`,
      );
      column.castShadow = false;
      column.userData.kind = 'column';
    }
    // 楼板：站在其上的结构板（中心标高 = 该层 base）
    const slab = addBox(
      structureGroup,
      [level.slab.w / 1000 + 0.1, 0.16, level.slab.d / 1000 + 0.1],
      [geoToSceneX(level.slab.cx), level.baseM - 0.08, geoToSceneZ(level.slab.cy)],
      columnMaterial,
      `struct-slab-${level.id}`,
    );
    slab.castShadow = false;
    slab.userData.kind = 'column';
  }
  // 兜底：无任何有墙楼层时保留一片参考板，避免结构域整片空白（演示语义）
  if (!frameLevels.length) {
    for (const x of [-5.6, 0, 5.6]) {
      for (const z of [-3.4, 0, 3.4]) {
        const column = addBox(structureGroup, [0.28, 5.8, 0.28], [x, 2.9, z], columnMaterial, 'frame-column-a1');
        column.castShadow = false;
      }
    }
    addBox(structureGroup, [13.8, 0.16, 8.6], [0, 3.12, 0], columnMaterial, 'slab-floor2');
  }

  shellGroup.add(floorOneGroup, floorTwoGroup, floorThreeGroup, structureGroup);
}

interface SceneMaterials {
  terrazzo: THREE.Material;
  wall: THREE.Material;
  cement: THREE.Material;
  whiteTile: THREE.Material;
  redBrick: THREE.Material;
  entryDoorRed: THREE.Material;
  wallDark: THREE.Material;
  clayPlaster: THREE.Material;
  linen: THREE.Material;
  marble: THREE.Material;
  rug: THREE.Material;
  grass: THREE.Material;
  meadow: THREE.Material;
  grassPath: THREE.Material;
  soil: THREE.Material;
  soilDark: THREE.Material;
  mud: THREE.Material;
  foliage: THREE.Material;
  oak: THREE.Material;
  oakDark: THREE.Material;
  terracotta: THREE.Material;
  sage: THREE.Material;
  concrete: THREE.Material;
  antiSlipConcrete: THREE.Material;
  concreteTile: THREE.Material;
  roof: THREE.Material;
  greyTile: THREE.Material;
  ceramicRoof: THREE.Material;
  tile: THREE.Material;
  brick: THREE.Material;
  paving: THREE.Material;
  asphalt: THREE.Material;
  slab: THREE.Material;
  dark: THREE.Material;
  screen: THREE.Material;
  glass: THREE.Material;
  quality: QualityBedroomMaterials;
}

const furnitureVariantMaterials = new Map<string, THREE.MeshStandardMaterial>();

/** 门扇运行时状态（行走中 E 键 / 点击开关） */
const doorLeafRegistry = new Map<string, {
  group: THREE.Group;
  closedAngle: number;
  ajarAngle: number;
  open: boolean;
  progress: number;
  anchor: THREE.Vector3; // 洞口中心（世界坐标），开门后射线打不到门扇时用它就近拾取
  leaves: Array<{ group: THREE.Group; closedAngle: number; ajarAngle: number }>;
}>();

function toggleDoor(openingId: string): void {
  const entry = doorLeafRegistry.get(openingId);
  if (!entry) return;
  entry.open = !entry.open;
}

function updateDoorAnimations(deltaSeconds: number): void {
  if (!doorLeafRegistry.size) return;
  for (const entry of doorLeafRegistry.values()) {
    entry.progress = advanceDoorProgress(entry.progress, entry.open, deltaSeconds);
    const eased = easeDoorOpening(entry.progress);
    if (entry.progress === 0) {
      for (const leaf of entry.leaves) leaf.group.rotation.y = leaf.closedAngle;
      continue;
    }
    if (entry.progress === 1) {
      for (const leaf of entry.leaves) leaf.group.rotation.y = leaf.ajarAngle;
      continue;
    }
    for (const leaf of entry.leaves) {
      leaf.group.rotation.y = THREE.MathUtils.lerp(leaf.closedAngle, leaf.ajarAngle, eased);
    }
  }
}

/** 从相机/点击位置拾取门（返回洞口 id） */
function pickDoorAt(ndcX: number, ndcY: number, maxDistance = 3.5): string | null {
  const viewCamera = activeCamera();
  if (!viewCamera) return null;
  pointer.set(ndcX, ndcY);
  raycaster.setFromCamera(pointer, viewCamera);
  const hits = raycaster.intersectObjects(interactiveMeshes.filter((mesh) => mesh.visible), true);
  for (const hit of hits) {
    if (hit.distance > maxDistance) return null;
    let cursor: THREE.Object3D | null = hit.object;
    while (cursor && cursor.userData.kind !== 'door') cursor = cursor.parent;
    if (cursor?.userData.kind === 'door' && cursor.userData.objectId) {
      return String(cursor.userData.objectId);
    }
  }
  return null;
}

/** 就近拾取门（开门后门扇偏到一侧，准星射线可能打空） */
function nearestDoor(maxDistance = 2.4): string | null {
  if (!camera) return null;
  let best: string | null = null;
  let bestDistance = maxDistance;
  for (const [id, entry] of doorLeafRegistry) {
    const distance = camera.position.distanceTo(entry.anchor);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = id;
    }
  }
  return best;
}

function variantMaterial(key: 'oak' | 'walnut' | 'white' | 'gray'): THREE.MeshStandardMaterial {
  let mat = furnitureVariantMaterials.get(key);
  if (!mat) {
    const colors: Record<string, number> = { oak: 0xa87648, walnut: 0x5b3f2c, white: 0xe8e5df, gray: 0x8a9095 };
    mat = new THREE.MeshStandardMaterial({ color: colors[key], roughness: 0.62 });
    furnitureVariantMaterials.set(key, mat);
  }
  return mat!;
}

function furnitureBaseMaterial(item: FurnitureItem, materials: SceneMaterials): THREE.Material {
  if (item.material) return variantMaterial(item.material);
  if (item.id === 'furn-island') return materials.sage;
  switch (item.kind) {
    case 'seating':
    case 'bed':
      return materials.linen;
    case 'table':
      return materials.oak;
    case 'appliance':
      return materials.dark;
    case 'tv':
      return materials.dark;
    case 'aircon':
      return materials.concrete;
    case 'sanitary':
      return materials.marble;
    default:
      return materials.oak;
  }
}

function dimsKeyOf(item: FurnitureItem): string {
  return `${item.w}|${item.h}|${item.height}|${item.rotation ?? 0}|${item.material ?? ''}`;
}

function buildFurnitureParts(parent: THREE.Group, item: FurnitureItem, materials: SceneMaterials): void {
  const W = item.w / 1000;
  const D = item.h / 1000;
  const H = item.height / 1000;
  const mat = furnitureBaseMaterial(item, materials);
  const box = (size: [number, number, number], pos: [number, number, number], material: THREE.Material = mat): void => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
    mesh.position.set(...pos);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
  };
  const soft = (size: [number, number, number], radius: number, pos: [number, number, number], material: THREE.Material = mat): void => {
    const safe = [Math.max(size[0], 0.02), Math.max(size[1], 0.02), Math.max(size[2], 0.02)] as [number, number, number];
    const mesh = new THREE.Mesh(new RoundedBoxGeometry(safe[0], safe[1], safe[2], 4, Math.min(radius, Math.min(safe[0], safe[1], safe[2]) / 2.1)), material);
    mesh.position.set(...pos);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
  };
  if (item.shape === 'circle') {
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(W / 2, W / 2, H, 32), mat);
    cyl.position.set(0, H / 2, 0);
    cyl.castShadow = true;
    cyl.receiveShadow = true;
    parent.add(cyl);
    return;
  }
  if (item.kind === 'seating') {
    // 靠背在本地 -Z 方向；朝向由 rotation 决定。软包圆角：座箱 + 分体坐垫 + 靠枕
    soft([W, H * 0.42, D], 0.12, [0, H * 0.24, 0]);
    const seatCount = Math.max(2, Math.min(3, Math.round(W / 0.85)));
    for (let index = 0; index < seatCount; index += 1) {
      const cushionW = (W * 0.92) / seatCount;
      soft([cushionW * 0.94, H * 0.16, D * 0.62], 0.07,
        [-W * 0.46 + cushionW * (index + 0.5), H * 0.5, D * 0.12], materials.linen);
    }
    soft([W, H * 0.5, D * 0.24], 0.09, [0, H * 0.68, -(D - D * 0.24) / 2]);
    const backCount = Math.max(2, Math.min(3, Math.round(W / 0.95)));
    for (let index = 0; index < backCount; index += 1) {
      const cushionW = (W * 0.88) / backCount;
      soft([cushionW * 0.9, H * 0.3, D * 0.14], 0.09,
        [-W * 0.44 + cushionW * (index + 0.5), H * 0.78, -(D - D * 0.24) / 2 + D * 0.04], materials.linen);
    }
    soft([D * 0.24, H * 0.58, D], 0.1, [-(W - D * 0.24) / 2, H * 0.4, 0]);
    soft([D * 0.24, H * 0.58, D], 0.1, [(W - D * 0.24) / 2, H * 0.4, 0]);
    return;
  }
  if (item.kind === 'tv') {
    // 电视：矮柜 + 落在柜面上方的亮面屏幕（居中，两面观看都成立）
    soft([W, H * 0.26, D * 0.94], 0.03, [0, (H * 0.26) / 2, 0], materials.oak);
    soft([W * 0.97, H * 0.55, 0.075], 0.02, [0, H * 0.26 + (H * 0.55) / 2, 0], materials.screen);
    return;
  }
  if (item.kind === 'aircon') {
    // 空调挂机：悬在 height（H）高度不落地，深色栅缝在机身下缘
    soft([W, 0.34, D * 0.96], 0.05, [0, H - 0.19, 0], materials.concrete);
    box([W * 0.98, 0.025, D * 0.9], [0, H - 0.375, 0], materials.dark);
    return;
  }
  if (item.kind === 'bed') {
    // 床头在本地 -Z 方向。低床架 + 床垫 + 被层 + 两只睡枕 + 分块软包床头。
    const headboardHeight = Math.max(H * 1.68, 0.96);
    soft([W * 0.98, 0.2, D * 0.96], 0.05, [0, 0.12, 0], materials.quality.oak);
    soft([W * 0.94, 0.25, D * 0.9], 0.075, [0, 0.31, 0.02], materials.linen);
    soft([W * 0.97, 0.075, D * 0.6], 0.035, [0, 0.46, D * 0.16], materials.linen);
    soft([W * 0.99, 0.045, D * 0.34], 0.018, [0, 0.51, D * 0.27], materials.quality.curtainHeavy);
    soft([W * 1.04, headboardHeight, 0.11], 0.045, [0, headboardHeight / 2, -(D / 2 - 0.06)], materials.quality.benchFabric);
    const channelCount = 7;
    const channelWidth = (W * 0.94) / channelCount;
    for (let index = 0; index < channelCount; index += 1) {
      soft(
        [channelWidth * 0.9, headboardHeight * 0.88, 0.035],
        0.01,
        [-W * 0.47 + channelWidth * (index + 0.5), headboardHeight * 0.5, -(D / 2 - 0.115)],
        materials.quality.benchFabric,
      );
    }
    soft([W * 0.34, 0.15, D * 0.17], 0.055, [-W * 0.22, 0.61, -(D / 2 - D * 0.2)], materials.quality.trim);
    soft([W * 0.34, 0.15, D * 0.17], 0.055, [W * 0.22, 0.61, -(D / 2 - D * 0.2)], materials.quality.trim);
    soft([W * 0.22, 0.13, D * 0.13], 0.045, [0, 0.61, -(D / 2 - D * 0.28)], materials.quality.benchFabric);
    return;
  }
  if (item.kind === 'table') {
    soft([W, 0.045, D], 0.02, [0, H - 0.0225, 0], materials.oak);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      box([0.06, H - 0.05, 0.06], [sx * (W / 2 - 0.09), (H - 0.05) / 2, sz * (D / 2 - 0.09)], materials.oakDark);
    }
    return;
  }
  box([W, H, D], [0, H / 2, 0]);
}

function placeFurnitureGroup(group: THREE.Group, item: FurnitureItem, floor: DesignFloor): void {
  const fp = furnitureFootprint(item);
  group.position.set(geoToSceneX(fp.x + fp.w / 2), walkBaseOf(floor), geoToSceneZ(fp.y + fp.h / 2));
  group.rotation.y = THREE.MathUtils.degToRad(-(item.rotation ?? 0));
}

function refreshFurniture(materials: SceneMaterials): void {
  if (!invalidFurnitureMaterial) {
    invalidFurnitureMaterial = new THREE.MeshStandardMaterial({ color: 0xd2543e, roughness: 0.6, transparent: true, opacity: 0.92 });
  }
  const seen = new Set<string>();
  for (const floor of allFloorIds()) {
    const parent = furnitureGroupFor(floor);
    for (const item of furnitureItems(floor)) {
      seen.add(item.id);
      let entry = furnitureMeshRegistry.get(item.id);
      if (!entry) {
        // 新增家具（家具库放置）：建组并注册拾取
        const group = new THREE.Group();
        const partsGroup = new THREE.Group();
        group.add(partsGroup);
        group.userData.objectId = item.id;
        parent.add(group);
        interactiveMeshes.push(group);
        entry = { group, partsGroup, modelGroup: null, modelUrl: null, dimsKey: '' };
        furnitureMeshRegistry.set(item.id, entry);
      }
      const key = dimsKeyOf(item);
      if (entry.dimsKey !== key) {
        disposeGroup(entry.partsGroup);
        buildFurnitureParts(entry.partsGroup, item, materials);
        entry.dimsKey = key;
        // 尺寸变了 → GLTF 模型需按新占地重新适配
        if (entry.modelGroup) {
          entry.group.remove(entry.modelGroup);
          disposeGroup(entry.modelGroup);
          entry.modelGroup = null;
          entry.modelUrl = null;
        }
      }
      // GLTF 资产管道：有映射且模型就绪 → 挂模型、隐藏参数化替身；失败保持参数化
      // 注意：就绪回调只做定点挂载，不得重入 refreshFurniture（同步递归 → 栈溢出）
      const spec = furnitureModelSpec(item);
      if (spec && !props.liteAssets) {
        ensureGltfSource(spec.url, () => mountModelIntoEntry(entry, item, spec));
        mountModelIntoEntry(entry, item, spec);
      } else if (entry.partsGroup) {
        entry.partsGroup.visible = true;
        if (entry.modelGroup) {
          entry.group.remove(entry.modelGroup);
          disposeGroup(entry.modelGroup);
          entry.modelGroup = null;
          entry.modelUrl = null;
        }
      }
      placeFurnitureGroup(entry.group, item, floor);
      entry.group.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          if (!child.userData.origMaterial) child.userData.origMaterial = child.material;
          child.material = item.invalid ? invalidFurnitureMaterial : child.userData.origMaterial;
        }
      });
    }
  }
  // 已删除的家具：清理组与拾取注册
  for (const [id, entry] of furnitureMeshRegistry) {
    if (seen.has(id)) continue;
    entry.group.parent?.remove(entry.group);
    disposeGroup(entry.group);
    const index = interactiveMeshes.indexOf(entry.group);
    if (index >= 0) interactiveMeshes.splice(index, 1);
    furnitureMeshRegistry.delete(id);
  }
}

function buildFurniture(materials: SceneMaterials): void {
  disposeGroup(furnitureGroup);
  disposeGroup(furnitureTwoGroup);
  disposeGroup(furnitureThreeGroup);
  for (const group of extraFurnitureGroups.values()) disposeGroup(group);
  // 注册表已删除的动态层：回收其家具组，避免删层后残留
  for (const staleId of staleDynamicGroupIds(extraFurnitureGroups.keys())) {
    const group = extraFurnitureGroups.get(staleId);
    if (group) {
      group.removeFromParent();
      disposeGroup(group);
    }
    extraFurnitureGroups.delete(staleId);
  }
  disposeGroup(plantFallbackGroup);
  furnitureMeshRegistry.clear();
  for (let index = interactiveMeshes.length - 1; index >= 0; index -= 1) {
    if (String(interactiveMeshes[index].userData.objectId || '').startsWith('furn-')) {
      interactiveMeshes.splice(index, 1);
    }
  }

  // 旧的固定地毯与绿植只服务现代客厅；中式宅院改用自身分层陈设与庭院景观。
  if (activePresetName() !== 'courtyard') {
    addBox(furnitureGroup, [3.6, 0.045, 2.6], [-4.9, walkBaseOf('floor1') + 0.02, 1.05], materials.rug, 'rug-warm');
    const potMaterial = materials.terracotta;
    const leafMaterial = materials.foliage;
    addCylinder(plantFallbackGroup, 0.2, 0.15, 0.38, 24, [4.8, 0.87, 2.5], potMaterial);
    for (const [x, y, z, scale] of [[4.8, 1.38, 2.5, 0.38], [4.58, 1.49, 2.48, 0.28], [5.02, 1.53, 2.54, 0.3]]) {
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(scale, 16, 12), leafMaterial);
      leaf.position.set(x, y, z);
      leaf.castShadow = true;
      plantFallbackGroup.add(leaf);
    }
    furnitureGroup.add(plantFallbackGroup);
  }

  // 参数化家具 + GLTF 资产管道：实例来自家具响应式 store（几何模型 mm 数据源）
  for (const floor of allFloorIds()) {
    const parent = furnitureGroupFor(floor);
    for (const item of furnitureItems(floor)) {
      const group = new THREE.Group();
      const partsGroup = new THREE.Group();
      group.add(partsGroup);
      group.userData.objectId = item.id;
      buildFurnitureParts(partsGroup, item, materials);
      placeFurnitureGroup(group, item, floor);
      parent.add(group);
      furnitureMeshRegistry.set(item.id, { group, partsGroup, modelGroup: null, modelUrl: null, dimsKey: dimsKeyOf(item) });
      interactiveMeshes.push(group);
    }
  }
}

function buildWalkColliders(): void {
  walkColliders = [];
  const groups: Array<[DesignFloor, THREE.Group]> = allFloorGroups();
  for (const [floor, group] of groups) {
    for (const mesh of group.children) {
      if (!(mesh instanceof THREE.Mesh)) continue;
      if (mesh.userData.kind !== 'wall') continue;
      walkColliders.push({ box: new THREE.Box3().setFromObject(mesh), floor });
    }
  }
}

/** 行走碰撞：圆柱半径 WALK_RADIUS 与所在楼层墙体 + 家具 AABB 求交（轴分离移动）；可踏上的矮家具不阻挡 */
function walkBlocked(x: number, z: number, base: number, feet = base): boolean {
  const yMin = base + 0.15;
  const yMax = base + 1.75;
  for (const collider of walkColliders) {
    if (collider.floor !== props.floor) continue;
    const box = collider.box;
    if (box.max.y < yMin || box.min.y > yMax) continue;
    if (x < box.min.x - WALK_RADIUS || x > box.max.x + WALK_RADIUS) continue;
    if (z < box.min.z - WALK_RADIUS || z > box.max.z + WALK_RADIUS) continue;
    return true;
  }
  // 关闭的门扇阻挡通行：打开后才能穿过（AABB 取世界坐标，含墙高过滤）
  for (const entry of doorLeafRegistry.values()) {
    if (doorIsPassable(entry.progress)) continue;
    const box = new THREE.Box3().setFromObject(entry.group);
    if (box.max.y < yMin || box.min.y > yMax) continue;
    if (x < box.min.x - WALK_RADIUS || x > box.max.x + WALK_RADIUS) continue;
    if (z < box.min.z - WALK_RADIUS || z > box.max.z + WALK_RADIUS) continue;
    return true;
  }
  // 家具阻挡（占地外接矩形，来自家具 store）——顶部在 feet+0.55 内的可踏家具不阻挡
  for (const item of furnitureItems(props.floor)) {
    const fp = furnitureFootprint(item);
    const minX = fp.x / 1000 - GEO_OFFSET.x;
    const maxX = (fp.x + fp.w) / 1000 - GEO_OFFSET.x;
    const minZ = fp.y / 1000 - GEO_OFFSET.z;
    const maxZ = (fp.y + fp.h) / 1000 - GEO_OFFSET.z;
    if (x < minX - WALK_RADIUS || x > maxX + WALK_RADIUS) continue;
    if (z < minZ - WALK_RADIUS || z > maxZ + WALK_RADIUS) continue;
    const top = walkBaseOf(props.floor) + item.height / 1000;
    if (top <= feet + 0.55) continue;
    return true;
  }
  return false;
}

/** 行走地面高度：楼梯井 > 可踏家具顶（feet+0.55 内） > 楼层地板 */
function groundAt(geoX: number, geoY: number): number {
  const hasStair = activePresetName() === 'villa118' && planWalls('floor1').length > 0;
  if (hasStair && inStairRegion(geoX, geoY)) {
    return STAIRCASE.bottomBase + stairProgress(geoY) * STAIRCASE.rise;
  }
  let base = walkBaseOf(props.floor);
  const feet = walkGroundBase + jumpState.y;
  for (const item of furnitureItems(props.floor)) {
    if (item.invalid) continue;
    const fp = furnitureFootprint(item);
    if (geoX <= fp.x || geoX >= fp.x + fp.w || geoY <= fp.y || geoY >= fp.y + fp.h) continue;
    const top = walkBaseOf(item.floor) + item.height / 1000;
    if (top <= feet + 0.55) base = Math.max(base, top);
  }
  return base;
}

/** 统一移动入口：键鼠 WASD 与拖拽行走共用（轴分离 + 碰撞 + 室内限位 + 楼梯爬升 + 跳跃 + 家具顶站立） */
function tryMove(forwardAmount: number, strafeAmount: number): void {
  if (!camera) return;
  let geoX = sceneToGeoX(camera.position.x);
  let geoY = sceneToGeoZ(camera.position.z);
  const base = groundAt(geoX, geoY);
  walkGroundBase = base;
  camera.position.y = base + WALK_EYE + jumpState.y;
  const forward = new THREE.Vector3();
  camera.getWorldDirection(forward);
  forward.y = 0;
  if (forward.lengthSq() < 1e-6) return;
  forward.normalize();
  const right = new THREE.Vector3(-forward.z, 0, forward.x);
  const move = new THREE.Vector3()
    .addScaledVector(forward, forwardAmount)
    .addScaledVector(right, strafeAmount);
  if (move.lengthSq() === 0) return;
  const position = camera.position;
  const nextX = THREE.MathUtils.clamp(position.x + move.x, -WALK_BOUNDS.x, WALK_BOUNDS.x);
  const nextZ = THREE.MathUtils.clamp(position.z + move.z, -WALK_BOUNDS.z, WALK_BOUNDS.z);
  const feet = base + jumpState.y;
  if (!walkBlocked(nextX, position.z, base, feet)) position.x = nextX;
  if (!walkBlocked(position.x, nextZ, base, feet)) position.z = nextZ;
  // 楼梯井：钳位梯段宽度，按行进进度插值高度，到顶/到底自动切层（从零模式无楼梯）
  geoX = sceneToGeoX(position.x);
  geoY = sceneToGeoZ(position.z);
  if (activePresetName() === 'villa118' && planWalls('floor1').length > 0 && inStairRegion(geoX, geoY)) {
    position.x = THREE.MathUtils.clamp(position.x, geoToSceneX(STAIRCASE.x1 + 60), geoToSceneX(STAIRCASE.x2 - 60));
    geoY = sceneToGeoZ(position.z);
    const progress = stairProgress(geoY);
    walkGroundBase = STAIRCASE.bottomBase + progress * STAIRCASE.rise;
    if (progress >= 0.97 && props.floor === 'floor1') emit('floor-change', 'floor2');
    else if (progress <= 0.03 && props.floor === 'floor2') emit('floor-change', 'floor1');
    else if (progress >= 0.97 && props.floor === 'floor2' && activePresetName() === 'villa3f') emit('floor-change', 'floor3');
    else if (progress <= 0.03 && props.floor === 'floor3' && activePresetName() === 'villa3f') emit('floor-change', 'floor2');
  } else {
    walkGroundBase = groundAt(geoX, geoY);
  }
  position.y = walkGroundBase + WALK_EYE + jumpState.y;
}

function updateWalk(now: number): void {
  if (!camera) return;
  const dt = Math.min((now - lastFrameTime) / 1000, 0.05);
  if (dt <= 0) return;
  // 跳跃物理：重力回落
  if (jumpState.vy !== 0 || jumpState.y > 0) {
    jumpState.y += jumpState.vy * dt;
    jumpState.vy -= 9.8 * dt;
    if (jumpState.y <= 0) {
      jumpState.y = 0;
      jumpState.vy = 0;
    }
  }
  const speed = (walkKeys.has('shift') ? 4.6 : 2.4) * dt;
  let forwardAmount = 0;
  let strafeAmount = 0;
  if (walkKeys.has('w') || walkKeys.has('arrowup')) forwardAmount += speed;
  if (walkKeys.has('s') || walkKeys.has('arrowdown')) forwardAmount -= speed;
  if (walkKeys.has('a') || walkKeys.has('arrowleft')) strafeAmount -= speed;
  if (walkKeys.has('d') || walkKeys.has('arrowright')) strafeAmount += speed;
  tryMove(forwardAmount, strafeAmount);
}

/** 进入行走：桌面尝试 PointerLock（鼠标转视角），触屏 / 拒锁时进入拖拽行走（单指走 / 双指转） */
function enterWalk(): void {
  if (!camera || !canvasRef.value) return;
  walkActive.value = true;
  walkPointers.clear();
  camera.fov = WALK_FOV;
  camera.updateProjectionMatrix();
  const room = DESIGN_ROOMS.find((item) => item.id === props.roomId)
    || DESIGN_ROOMS.find((item) => item.floor === props.floor)
    || DESIGN_ROOMS[0];
  const eyeY = walkBaseOf(props.floor) + WALK_EYE;
  camera.position.set(room.camera[0], eyeY, room.camera[2]);
  camera.rotation.order = 'YXZ';
  camera.lookAt(room.look[0], eyeY, room.look[2]);
  const euler = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
  walkLook.yaw = euler.y;
  walkLook.pitch = euler.x;
  applyPresentation();
  const canLock = typeof canvasRef.value.requestPointerLock === 'function'
    && !window.matchMedia('(pointer: coarse)').matches;
  if (canLock) walkControls?.lock();
}

function exitWalk(): void {
  walkActive.value = false;
  walkKeys.clear();
  walkPointers.clear();
  if (camera) {
    camera.fov = ORBIT_FOV;
    camera.updateProjectionMatrix();
  }
  applyPresentation();
}

function setupWalkControls(canvas: HTMLCanvasElement): void {
  if (!camera) return;
  walkControls?.disconnect();
  walkControls = new PointerLockControls(camera, canvas);
  walkControls.addEventListener('lock', () => {
    walkLocked.value = true;
    if (!camera) return;
    camera.fov = WALK_FOV;
    camera.updateProjectionMatrix();
    camera.position.y = walkBaseOf(props.floor) + WALK_EYE;
    applyPresentation();
  });
  walkControls.addEventListener('unlock', () => {
    walkLocked.value = false;
    exitWalk();
  });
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
  if (props.liteAssets) return;
  if (activePresetName() === 'courtyard' || (props.domain !== 'interior' && props.domain !== 'architecture')) return;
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
  if (props.liteAssets) return;
  if (activePresetName() === 'courtyard' || (props.domain !== 'interior' && props.domain !== 'architecture')) return;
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
  mainLightGroup.clear();
  const lite = props.liteAssets;
  const hemi = new THREE.HemisphereLight(0xeaf4ff, 0x786b55, lite ? 1.05 : 0.7);
  mainLightGroup.add(hemi);
  const sun = new THREE.DirectionalLight(0xffefd8, lite ? 1.9 : 1.7);
  sun.position.set(-9, 15, 8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(props.quality === 'photo' ? 2048 : 1024, props.quality === 'photo' ? 2048 : 1024);
  sun.shadow.radius = 4;
  sun.shadow.bias = -0.0004;
  sun.shadow.camera.left = -18;
  sun.shadow.camera.right = 18;
  sun.shadow.camera.top = 18;
  sun.shadow.camera.bottom = -18;
  mainLightGroup.add(sun);
  const fill = new THREE.DirectionalLight(0xbcd7ff, lite ? 0.65 : 0.5);
  fill.position.set(8, 7, -8);
  mainLightGroup.add(fill);
  const warm = new THREE.PointLight(0xffc98b, 2.4, 6.5, 2);
  warm.position.set(-2.5, 2.6, 1.2);
  mainLightGroup.add(warm);
  const kitchen = new THREE.PointLight(0xffd0a0, 2.0, 5.5, 2);
  kitchen.position.set(3.2, 2.25, -1.8);
  mainLightGroup.add(kitchen);
  scene.add(mainLightGroup);
}

function resolveQualityBedroomData(): {
  roomId: string;
  roomName: string;
  rect: QualityRectM;
  openings: QualityRoomOpening[];
  bed?: QualityBedAnchor;
} | null {
  if (props.liteAssets) return null;
  const floor = props.floor || 'floor2';
  const rooms = planRoomPolygons(floor);
  const preferred = [props.roomKey, props.roomId].filter(Boolean);
  const room = rooms.find((candidate) => preferred.includes(candidate.id) || preferred.includes(candidate.roomId))
    || rooms.find((candidate) => candidate.roomId === 'master')
    || rooms[0];
  if (!room) return null;
  const bounds = rectangularBoundsMm(room.polygon);
  if (!bounds) return null;
  const rect = qualityRectFromGeo(bounds, geoToSceneX, geoToSceneZ);
  const walls = planWalls(floor);
  const openings: QualityRoomOpening[] = [];
  for (const opening of planOpenings(floor)) {
    const wall = walls.find((candidate) => candidate.id === opening.wallId);
    if (!wall) continue;
    const horizontal = Math.abs(wall.y2 - wall.y1) <= 1;
    const side: QualityRoomOpening['side'] | null = horizontal
      ? (
          Math.abs(wall.y1 - bounds.maxY) <= wall.thickness / 2 + 90
            ? 'north'
            : Math.abs(wall.y1 - bounds.minY) <= wall.thickness / 2 + 90
              ? 'south'
              : null
        )
      : (
          Math.abs(wall.x1 - bounds.maxX) <= wall.thickness / 2 + 90
            ? 'east'
            : Math.abs(wall.x1 - bounds.minX) <= wall.thickness / 2 + 90
              ? 'west'
              : null
        );
    if (!side) continue;
    let start = 0;
    let end = 0;
    if (horizontal) {
      const span = openingSpanMm(wall, opening);
      if (!span) continue;
      if (span.maxX <= bounds.minX || span.minX >= bounds.maxX) continue;
      start = geoToSceneX(span.minX);
      end = geoToSceneX(span.maxX);
    } else {
      const ascending = wall.y2 >= wall.y1;
      const center = ascending ? wall.y1 + opening.center : wall.y1 - opening.center;
      const min = center - opening.width / 2;
      const max = center + opening.width / 2;
      if (max <= bounds.minY || min >= bounds.maxY) continue;
      start = geoToSceneZ(min);
      end = geoToSceneZ(max);
    }
    const isWindow = opening.kind === 'window';
    const sillM = isWindow ? (opening.sillHeight ?? 900) / 1000 : 0;
    const lintelM = (opening.lintelHeight ?? (isWindow ? 2400 : 2100)) / 1000;
    openings.push({
      id: opening.id,
      side,
      kind: opening.kind,
      start: Math.min(start, end),
      end: Math.max(start, end),
      sillM,
      lintelM,
    });
  }
  const isMasterRoom = room.id === 'room-master' || room.id === 'cy2-master' || room.name.includes('主卧');
  const bedItem = isMasterRoom ? findFurnitureItem('furn-bed-master') : undefined;
  let bed: QualityBedAnchor | undefined;
  if (bedItem) {
    const footprint = furnitureFootprint(bedItem);
    bed = {
      x: geoToSceneX(footprint.x + footprint.w / 2),
      z: geoToSceneZ(footprint.y + footprint.h / 2),
      width: footprint.w / 1000,
      depth: footprint.h / 1000,
      rotation: THREE.MathUtils.degToRad(-(bedItem.rotation ?? 0)),
    };
  }
  return {
    roomId: room.roomId,
    roomName: roomDisplayName(room.roomId, room.name),
    rect,
    openings,
    bed,
  };
}

function rebuildQualityBedroom(materials: SceneMaterials): void {
  clearGroupGeometry(qualityShellGroup);
  clearGroupGeometry(qualityDressingGroup);
  qualityLightGroup.clear();
  const data = resolveQualityBedroomData();
  if (!data) {
    qualityRoomRect = null;
    qualityCameraSpec = null;
    qualityOrbitRange = null;
    return;
  }
  const floor = props.floor || 'floor2';
  const floorY = walkBaseOf(floor);
  qualityRoomName.value = data.roomName;
  qualityRoomRect = data.rect;
  qualityCameraSpec = qualityBedroomCamera(data.rect, floorY);
  qualityOrbitRange = qualityOrbitLimits(qualityCameraSpec);
  if (materials.quality.wall instanceof THREE.MeshStandardMaterial) {
    const wallColor = /^#[0-9a-f]{6}$/i.test(props.wallColor || '') ? props.wallColor! : '#f1ebe1';
    materials.quality.wall.color.set(wallColor);
  }
  qualityShellGroup.add(buildQualityRoomShell({
    rect: data.rect,
    floorY,
    wallHeight: wallHeightOf(floor),
    openings: data.openings,
    materials: materials.quality,
    showArt: data.roomId === 'master',
  }));
  if (data.bed) {
    qualityDressingGroup.add(buildQualityBedroomAccessories({
      bed: data.bed,
      floorY,
      materials: materials.quality,
    }));
  }
  qualityLightGroup.add(buildQualityRoomLighting({
    rect: data.rect,
    floorY,
    openings: data.openings,
  }));
}

function loadQualityHeroModels(): void {
  if (props.liteAssets || activePresetName() === 'courtyard') return;
  const master = planRoomPolygons('floor2').find((room) => (
    room.id === 'room-master' || room.id === 'cy2-master' || room.name.includes('主卧')
  ));
  const bounds = master ? rectangularBoundsMm(master.polygon) : null;
  if (!bounds) return;
  const masterRect = qualityRectFromGeo(bounds, geoToSceneX, geoToSceneZ);
  qualityModelGroup.clear();
  const loader = new GLTFLoader(loadingManager);
  const floorY = walkBaseOf('floor2');
  const load = (url: string, onReady: (source: THREE.Group) => void): void => {
    loader.load(
      assetUrl(url),
      (gltf) => {
        if (disposed) return;
        onReady(gltf.scene);
      },
      undefined,
      () => {
        if (!disposed) showAssetStatus('品质卧室单件陈设载入失败，已保留基础场景', 3600);
      },
    );
  };
  load('models/polyhaven/modern_arm_chair_01/modern_arm_chair_01_1k.gltf', (source) => {
    qualityModelGroup.add(mountGltfModel(source, {
      targetSize: 0.88,
      position: [masterRect.minX + 0.62, floorY, masterRect.minZ + 0.86],
      rotationY: Math.PI * 0.72,
      objectId: 'quality-master-chair',
      floorY,
    }));
  });
  load('models/polyhaven/potted_plant_01/potted_plant_01_1k.gltf', (source) => {
    qualityModelGroup.add(mountGltfModel(source, {
      targetSize: 1.28,
      position: [masterRect.maxX - 0.42, floorY, masterRect.maxZ - 0.48],
      rotationY: -0.5,
      objectId: 'quality-master-plant',
      floorY,
    }));
  });
}

function buildMaterials() {
  return {
    wood: pbrMaterial({
      color: 0xb88c63,
      diffuse: 'textures/wood_floor/wood_floor_diff_1k.jpg',
      arm: 'textures/wood_floor/wood_floor_arm_1k.jpg',
      normal: 'textures/wood_floor/wood_floor_nor_gl_1k.jpg',
      repeat: 8,
    }),
    wall: pbrMaterial({
      // 室内白墙用细砂灰泥，不再拿外墙水泥充当内墙。
      color: 0xffffff,
      diffuse: 'textures/beige_wall_001/beige_wall_001_diff_1k.jpg',
      arm: 'textures/beige_wall_001/beige_wall_001_arm_1k.jpg',
      normal: 'textures/beige_wall_001/beige_wall_001_nor_gl_1k.jpg',
      repeat: 4,
      roughness: 0.88,
    }),
    // 农村自建房白瓷砖外墙（照片风格）
    whiteTile: pbrMaterial({
      color: 0xffffff,
      diffuse: 'textures/long_white_tiles/long_white_tiles_diff_2k.jpg',
      arm: 'textures/long_white_tiles/long_white_tiles_arm_2k.jpg',
      normal: 'textures/long_white_tiles/long_white_tiles_nor_gl_2k.jpg',
      repeat: 4,
      roughness: 0.35,
    }),
    // 红砖压顶 / 门套
    redBrick: pbrMaterial({
      color: 0xffffff,
      diffuse: 'textures/red_brick/red_brick_diff_2k.jpg',
      arm: 'textures/red_brick/red_brick_arm_2k.jpg',
      normal: 'textures/red_brick/red_brick_nor_gl_2k.jpg',
      repeat: 3,
      roughness: 0.9,
    }),
    // 红漆双开大门
    entryDoorRed: pbrMaterial({
      color: 0x9a4a3e,
      diffuse: 'textures/metal_plate_02/metal_plate_02_diff_1k.jpg',
      arm: 'textures/metal_plate_02/metal_plate_02_arm_1k.jpg',
      normal: 'textures/metal_plate_02/metal_plate_02_nor_gl_1k.jpg',
      repeat: 1,
      roughness: 0.48,
      metalness: 0.28,
    }),
    // 外墙水泥抹面（2K 实拍）：外墙外表面用，内表面仍是白灰墙
    cement: pbrMaterial({
      color: 0xffffff,
      diffuse: 'textures/concrete_wall_001/concrete_wall_001_diff_2k.jpg',
      arm: 'textures/concrete_wall_001/concrete_wall_001_arm_2k.jpg',
      normal: 'textures/concrete_wall_001/concrete_wall_001_nor_gl_2k.jpg',
      repeat: 4,
      roughness: 0.95,
    }),
    wallDark: pbrMaterial({
      color: 0x9da6a0,
      diffuse: 'textures/plastered_wall/plastered_wall_diff_1k.jpg',
      arm: 'textures/plastered_wall/plastered_wall_arm_1k.jpg',
      normal: 'textures/plastered_wall/plastered_wall_nor_gl_1k.jpg',
      repeat: 2,
      roughness: 0.84,
    }),
    clayPlaster: pbrMaterial({
      color: 0xdad3c5,
      diffuse: 'textures/clay_plaster/clay_plaster_diff_1k.jpg',
      arm: 'textures/clay_plaster/clay_plaster_arm_1k.jpg',
      normal: 'textures/clay_plaster/clay_plaster_nor_gl_1k.jpg',
      repeat: 3,
      roughness: 0.9,
    }),
    linen: pbrMaterial({
      color: 0xc6c0b4,
      diffuse: 'textures/rough_linen/rough_linen_diff_1k.jpg',
      arm: 'textures/rough_linen/rough_linen_arm_1k.jpg',
      normal: 'textures/rough_linen/rough_linen_nor_gl_1k.jpg',
      repeat: 4,
      roughness: 0.9,
    }),
    marble: pbrMaterial({
      color: 0xe7e6e1,
      diffuse: 'textures/marble_01/marble_01_diff_1k.jpg',
      arm: 'textures/marble_01/marble_01_arm_1k.jpg',
      normal: 'textures/marble_01/marble_01_nor_gl_1k.jpg',
      repeat: 3,
      roughness: 0.34,
    }),
    rug: pbrMaterial({
      color: 0xffffff,
      diffuse: 'textures/poly_wool_herringbone/poly_wool_herringbone_diff_1k.jpg',
      arm: 'textures/poly_wool_herringbone/poly_wool_herringbone_arm_1k.jpg',
      normal: 'textures/poly_wool_herringbone/poly_wool_herringbone_nor_gl_1k.jpg',
      repeat: 4,
      roughness: 1,
    }),
    grass: pbrMaterial({
      color: 0xffffff,
      diffuse: 'textures/leafy_grass/leafy_grass_diff_2k.jpg',
      arm: 'textures/leafy_grass/leafy_grass_arm_2k.jpg',
      normal: 'textures/leafy_grass/leafy_grass_nor_gl_2k.jpg',
      repeat: 20,
      roughness: 1,
    }),
    meadow: pbrMaterial({
      color: 0xe6eadc,
      diffuse: 'textures/grass_ground/grass_ground_diff_1k.jpg',
      arm: 'textures/grass_ground/grass_ground_arm_1k.jpg',
      normal: 'textures/grass_ground/grass_ground_nor_gl_1k.jpg',
      repeat: 34,
      roughness: 1,
    }),
    grassPath: pbrMaterial({
      color: 0xffffff,
      diffuse: 'textures/grass_path_2/grass_path_2_diff_1k.jpg',
      arm: 'textures/grass_path_2/grass_path_2_arm_1k.jpg',
      normal: 'textures/grass_path_2/grass_path_2_nor_gl_1k.jpg',
      repeat: 8,
      roughness: 1,
    }),
    soil: pbrMaterial({
      color: 0xf0eadf,
      diffuse: 'textures/farm_soil/farm_soil_diff_1k.jpg',
      arm: 'textures/farm_soil/farm_soil_arm_1k.jpg',
      normal: 'textures/farm_soil/farm_soil_nor_gl_1k.jpg',
      repeat: 12,
      roughness: 1,
    }),
    soilDark: pbrMaterial({
      color: 0xd6cec2,
      diffuse: 'textures/brown_mud_02/brown_mud_02_diff_1k.jpg',
      arm: 'textures/brown_mud_02/brown_mud_02_arm_1k.jpg',
      normal: 'textures/brown_mud_02/brown_mud_02_nor_gl_1k.jpg',
      repeat: 10,
      roughness: 0.98,
    }),
    mud: pbrMaterial({
      color: 0xffffff,
      diffuse: 'textures/brown_mud/brown_mud_diff_1k.jpg',
      arm: 'textures/brown_mud/brown_mud_arm_1k.jpg',
      normal: 'textures/brown_mud/brown_mud_nor_gl_1k.jpg',
      repeat: 11,
      roughness: 0.96,
    }),
    foliage: pbrMaterial({
      color: 0x9fb38e,
      diffuse: 'textures/leafy_grass/leafy_grass_diff_2k.jpg',
      arm: 'textures/leafy_grass/leafy_grass_arm_2k.jpg',
      normal: 'textures/leafy_grass/leafy_grass_nor_gl_2k.jpg',
      repeat: 5,
      roughness: 1,
    }),
    oak: pbrMaterial({
      color: 0xe0b891,
      diffuse: 'textures/rectangular_parquet/rectangular_parquet_diff_1k.jpg',
      arm: 'textures/rectangular_parquet/rectangular_parquet_arm_1k.jpg',
      normal: 'textures/rectangular_parquet/rectangular_parquet_nor_gl_1k.jpg',
      repeat: 2,
      roughness: 0.7,
    }),
    oakDark: pbrMaterial({
      color: 0x8d775f,
      diffuse: 'textures/wood_floor/wood_floor_diff_1k.jpg',
      arm: 'textures/wood_floor/wood_floor_arm_1k.jpg',
      normal: 'textures/wood_floor/wood_floor_nor_gl_1k.jpg',
      repeat: 2,
      roughness: 0.66,
    }),
    terracotta: pbrMaterial({
      color: 0xa87960,
      diffuse: 'textures/clay_plaster/clay_plaster_diff_1k.jpg',
      arm: 'textures/clay_plaster/clay_plaster_arm_1k.jpg',
      normal: 'textures/clay_plaster/clay_plaster_nor_gl_1k.jpg',
      repeat: 2,
      roughness: 0.9,
    }),
    sage: pbrMaterial({
      color: 0x7c9984,
      diffuse: 'textures/painted_plaster_wall/painted_plaster_wall_diff_1k.jpg',
      arm: 'textures/painted_plaster_wall/painted_plaster_wall_arm_1k.jpg',
      normal: 'textures/painted_plaster_wall/painted_plaster_wall_nor_gl_1k.jpg',
      repeat: 2,
      roughness: 0.76,
    }),
    concrete: pbrMaterial({
      color: 0xffffff,
      diffuse: 'textures/anti_slip_concrete/anti_slip_concrete_diff_1k.jpg',
      arm: 'textures/anti_slip_concrete/anti_slip_concrete_arm_1k.jpg',
      normal: 'textures/anti_slip_concrete/anti_slip_concrete_nor_gl_1k.jpg',
      repeat: 5,
      roughness: 0.94,
    }),
    antiSlipConcrete: pbrMaterial({
      color: 0xffffff,
      diffuse: 'textures/anti_slip_concrete/anti_slip_concrete_diff_1k.jpg',
      arm: 'textures/anti_slip_concrete/anti_slip_concrete_arm_1k.jpg',
      normal: 'textures/anti_slip_concrete/anti_slip_concrete_nor_gl_1k.jpg',
      repeat: 8,
      roughness: 0.96,
    }),
    concreteTile: pbrMaterial({
      color: 0xffffff,
      diffuse: 'textures/concrete_tiles_02/concrete_tiles_02_diff_1k.jpg',
      arm: 'textures/concrete_tiles_02/concrete_tiles_02_arm_1k.jpg',
      normal: 'textures/concrete_tiles_02/concrete_tiles_02_nor_gl_1k.jpg',
      repeat: 7,
      roughness: 0.9,
    }),
    roof: pbrMaterial({
      color: 0xffffff,
      diffuse: 'textures/grey_roof_01/grey_roof_01_diff_1k.jpg',
      arm: 'textures/grey_roof_01/grey_roof_01_arm_1k.jpg',
      normal: 'textures/grey_roof_01/grey_roof_01_nor_gl_1k.jpg',
      repeat: 5,
      roughness: 0.86,
    }),
    greyTile: pbrMaterial({
      color: 0xffffff,
      diffuse: 'textures/grey_roof_tiles_02/grey_roof_tiles_02_diff_1k.jpg',
      arm: 'textures/grey_roof_tiles_02/grey_roof_tiles_02_arm_1k.jpg',
      normal: 'textures/grey_roof_tiles_02/grey_roof_tiles_02_nor_gl_1k.jpg',
      repeat: 7,
      roughness: 0.9,
    }),
    ceramicRoof: pbrMaterial({
      color: 0xffffff,
      diffuse: 'textures/ceramic_roof_01/ceramic_roof_01_diff_1k.jpg',
      arm: 'textures/ceramic_roof_01/ceramic_roof_01_arm_1k.jpg',
      normal: 'textures/ceramic_roof_01/ceramic_roof_01_nor_gl_1k.jpg',
      repeat: 7,
      roughness: 0.88,
    }),
    tile: pbrMaterial({
      color: 0xffffff,
      diffuse: 'textures/clay_roof_tiles/clay_roof_tiles_diff_2k.jpg',
      arm: 'textures/clay_roof_tiles/clay_roof_tiles_arm_2k.jpg',
      normal: 'textures/clay_roof_tiles/clay_roof_tiles_nor_gl_2k.jpg',
      repeat: 7,
      roughness: 0.85,
    }),
    brick: pbrMaterial({
      color: 0xa8796a,
      diffuse: 'textures/brick_wall_003/brick_wall_003_diff_1k.jpg',
      arm: 'textures/brick_wall_003/brick_wall_003_arm_1k.jpg',
      normal: 'textures/brick_wall_003/brick_wall_003_nor_gl_1k.jpg',
      repeat: 3,
      roughness: 0.9,
    }),
    // 实拍材质包（Poly Haven CC0）：石板铺装 / 水磨石地面 / 水泥外墙备用
    paving: pbrMaterial({
      color: 0xffffff,
      diffuse: 'textures/rectangular_paving/rectangular_paving_diff_2k.jpg',
      arm: 'textures/rectangular_paving/rectangular_paving_arm_2k.jpg',
      normal: 'textures/rectangular_paving/rectangular_paving_nor_gl_2k.jpg',
      repeat: 8,
      roughness: 0.92,
    }),
    terrazzo: pbrMaterial({
      color: 0xffffff,
      diffuse: 'textures/terrazzo_tiles/terrazzo_tiles_diff_2k.jpg',
      arm: 'textures/terrazzo_tiles/terrazzo_tiles_arm_2k.jpg',
      normal: 'textures/terrazzo_tiles/terrazzo_tiles_nor_gl_2k.jpg',
      repeat: 6,
      roughness: 0.42,
    }),
    asphalt: pbrMaterial({
      color: 0x5c5f61,
      diffuse: 'textures/asphalt_02/asphalt_02_diff_1k.jpg',
      arm: 'textures/asphalt_02/asphalt_02_arm_1k.jpg',
      normal: 'textures/asphalt_02/asphalt_02_nor_gl_1k.jpg',
      repeat: 14,
      roughness: 0.94,
    }),
    slab: pbrMaterial({
      color: 0xe4e1d9,
      diffuse: 'textures/brushed_concrete_04/brushed_concrete_04_diff_1k.jpg',
      arm: 'textures/brushed_concrete_04/brushed_concrete_04_arm_1k.jpg',
      normal: 'textures/brushed_concrete_04/brushed_concrete_04_nor_gl_1k.jpg',
      repeat: 3,
      roughness: 0.92,
    }),
    dark: pbrMaterial({
      color: 0x6b7071,
      diffuse: 'textures/metal_plate_02/metal_plate_02_diff_1k.jpg',
      arm: 'textures/metal_plate_02/metal_plate_02_arm_1k.jpg',
      normal: 'textures/metal_plate_02/metal_plate_02_nor_gl_1k.jpg',
      repeat: 2,
      roughness: 0.48,
      metalness: 0.55,
    }),
    screen: new THREE.MeshStandardMaterial({ color: 0x10161a, roughness: 0.16, metalness: 0.35 }),
    glass: new THREE.MeshStandardMaterial({ color: 0xcfe4ea, transparent: true, opacity: 0.25, roughness: 0.12, metalness: 0.05 }),
    quality: {
      floor: pbrMaterial({
        color: 0xffffff,
        diffuse: 'textures/wood_floor/wood_floor_diffuse_1k.jpg',
        arm: 'textures/wood_floor/wood_floor_arm_1k.jpg',
        normal: 'textures/wood_floor/wood_floor_nor_gl_1k.jpg',
        repeat: 2.4,
        roughness: 0.44,
      }),
      wall: pbrMaterial({
        color: 0xf1ebe1,
        diffuse: 'textures/painted_plaster_wall/painted_plaster_wall_diff_2k.jpg',
        arm: 'textures/painted_plaster_wall/painted_plaster_wall_arm_2k.jpg',
        normal: 'textures/painted_plaster_wall/painted_plaster_wall_nor_gl_2k.jpg',
        repeat: 1.8,
        roughness: 0.9,
      }),
      ceiling: new THREE.MeshStandardMaterial({ color: 0xf4f1eb, roughness: 0.94, metalness: 0 }),
      trim: new THREE.MeshStandardMaterial({ color: 0xe9e3d8, roughness: 0.48, metalness: 0 }),
      oak: pbrMaterial({
        color: 0xd8c6ad,
        diffuse: 'textures/rectangular_parquet/rectangular_parquet_diff_1k.jpg',
        arm: 'textures/rectangular_parquet/rectangular_parquet_arm_1k.jpg',
        normal: 'textures/rectangular_parquet/rectangular_parquet_nor_gl_1k.jpg',
        repeat: 1.25,
        roughness: 0.56,
      }),
      stone: pbrMaterial({
        color: 0xe9e4dc,
        diffuse: 'textures/marble_01/marble_01_diff_1k.jpg',
        arm: 'textures/marble_01/marble_01_arm_1k.jpg',
        normal: 'textures/marble_01/marble_01_nor_gl_1k.jpg',
        repeat: 1.2,
        roughness: 0.34,
      }),
      metal: new THREE.MeshStandardMaterial({ color: 0x786b5c, roughness: 0.28, metalness: 0.68 }),
      glass: new THREE.MeshBasicMaterial({
        color: 0xb7cecd,
        transparent: true,
        opacity: 0.08,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      rug: pbrMaterial({
        color: 0xd8cfbf,
        diffuse: 'textures/poly_wool_herringbone/poly_wool_herringbone_diff_1k.jpg',
        arm: 'textures/poly_wool_herringbone/poly_wool_herringbone_arm_1k.jpg',
        normal: 'textures/poly_wool_herringbone/poly_wool_herringbone_nor_gl_1k.jpg',
        repeat: 4,
        roughness: 0.98,
      }),
      curtainSheer: new THREE.MeshStandardMaterial({
        color: 0xd7d2c9,
        roughness: 1,
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      curtainHeavy: new THREE.MeshStandardMaterial({
        color: 0x8a806c,
        roughness: 0.88,
        side: THREE.DoubleSide,
      }),
      benchFabric: new THREE.MeshStandardMaterial({ color: 0x9b806e, roughness: 0.94 }),
      lampShade: new THREE.MeshStandardMaterial({
        color: 0xf2ddbd,
        emissive: 0xffad5a,
        emissiveIntensity: 0.68,
        transparent: true,
        opacity: 0.86,
        roughness: 0.86,
        side: THREE.DoubleSide,
      }),
      recessedLight: new THREE.MeshStandardMaterial({
        color: 0xfff5e4,
        emissive: 0xffc884,
        emissiveIntensity: 2.8,
        roughness: 0.4,
      }),
      artWarm: new THREE.MeshStandardMaterial({ color: 0xc6a18a, roughness: 0.95 }),
      artCool: new THREE.MeshStandardMaterial({ color: 0x8f9b99, roughness: 0.95 }),
      vase: new THREE.MeshStandardMaterial({ color: 0xb7a895, roughness: 0.72 }),
      windowSky: new THREE.MeshBasicMaterial({ color: 0xb9c8c6, toneMapped: false }),
      windowGarden: new THREE.MeshBasicMaterial({ color: 0x82907d, toneMapped: false }),
    },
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
  textureErrorCbs.clear();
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
    renderer.toneMappingExposure = props.quality === 'realtime' ? 0.82 : 0.88;
    renderer.shadowMap.enabled = props.quality !== 'realtime';
    renderer.shadowMap.type = props.quality === 'photo' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(props.liteAssets ? 0xbcd2df : 0xdde7e6);
    camera = new THREE.PerspectiveCamera(38, 1, 0.08, 180);
    orthoCamera = new THREE.OrthographicCamera(-8, 8, 6, -6, 0.1, 120);
    buildComposer();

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
    sceneMaterials = materials;
    buildSite(materials);
    buildHouse(materials);
    buildWalkColliders();
    buildFurniture(materials);
    rebuildQualityBedroom(materials);
    scene.add(siteGroup, shellGroup, furnitureGroup, furnitureTwoGroup, furnitureThreeGroup, qualityBedroomGroup);
    // 动态楼层（floor4+）：把注册表里新建的楼层壳与家具组挂进场景
    attachDynamicGroups();
    if (hasDynamicShellFloors()) {
      showAssetStatus('已为新增楼层生成楼板与屋顶：示例三层自带屋顶仍按预设渲染，外观请人工复核', 5200);
    }
    buildEnvironment();
    loadQualityHeroModels();

    if (!props.liteAssets) {
      const hdriLoader = new HDRLoader(loadingManager);
      hdriLoader.load(
        assetUrl(
          props.domain === 'interior'
            ? 'hdri/belfast_sunset_puresky_1k.hdr'
            : props.quality === 'realtime'
              ? 'hdri/autumn_field_puresky_1k.hdr'
              : 'hdri/kloofendal_48d_partly_cloudy_puresky_1k.hdr',
        ),
        (hdr) => {
          if (!scene || disposed) return;
          hdr.mapping = THREE.EquirectangularReflectionMapping;
          scene.environment = hdr;
          // ★ 天空 HDRI 本身高亮，此前 1.2~1.45 叠加强平行光导致「过曝离谱」；降到常规建筑可视化区间。
          const qualitySample = props.presentation === 'quality';
          scene.environmentIntensity = qualitySample ? 0.26 : props.quality === 'photo' ? 0.9 : 0.75;
          // 实拍 HDRI 天空背景：比纯色渐变真实得多；虚化避免抢房子细节
          scene.background = hdr;
          scene.backgroundBlurriness = 0.34;
          scene.backgroundIntensity = qualitySample ? 0.46 : props.quality === 'photo' ? 0.62 : 0.5;
        },
        undefined,
        () => {
          showAssetStatus('HDRI 环境光不可用，已切换本地灯光');
        },
      );
    }

    setupWalkControls(canvas);
    refreshFurniture(materials);
    applyPresentation();
    resize();
    animate();

    window.requestAnimationFrame(() => {
      if (disposed || !renderer || !scene || !camera) return;
      renderFrame();
      markSceneReady(props.liteAssets ? '场景已就绪 · 轻量着色' : '场景已就绪 · PBR 材质与家具后台载入');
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
  const quality = props.presentation === 'quality';
  const top = props.presentation === 'top';
  const structure = props.domain === 'structure';
  const singleFloorView = allFloorIds().includes(props.presentation);
  const cutaway = props.presentation === 'cutaway' || singleFloorView || tour || top;
  // 多层剖切（cutaway 按钮）= 上下堆叠；单层按钮 / 看房 = 仅当前层
  const multi = props.presentation === 'cutaway';
  const active = props.floor;

  if (quality) {
    siteGroup.visible = false;
    structureGroup.visible = false;
    qualityBedroomGroup.visible = !!qualityRoomRect;
    qualityModelGroup.visible = qualityRoomName.value === '主卧';
    mainLightGroup.visible = false;
    for (const [, group] of allFloorGroups()) group.visible = false;
    for (const [id, group] of allFurnitureGroups()) group.visible = id === active;
    for (const [id, entry] of furnitureMeshRegistry) entry.group.visible = id !== 'furn-ac-master';
    camera.fov = QUALITY_BEDROOM_FOV;
    camera.updateProjectionMatrix();
    if (scene) {
      scene.environmentIntensity = 0.26;
      scene.backgroundIntensity = 0.46;
    }
    if (!walkActive.value) setView('quality', false);
    return;
  }

  qualityBedroomGroup.visible = false;
  mainLightGroup.visible = true;
  for (const [, entry] of furnitureMeshRegistry) entry.group.visible = true;
  if (camera.fov !== ORBIT_FOV) {
    camera.fov = ORBIT_FOV;
    camera.updateProjectionMatrix();
  }
  if (scene) {
    scene.environmentIntensity = props.quality === 'photo' ? 0.9 : 0.75;
    scene.backgroundIntensity = props.quality === 'photo' ? 0.62 : 0.5;
  }

  // 地坪/场地是建筑坐落的地面，任何视图都不应消失（此前 tour/interior 隐藏导致房子"悬空、地面没了"）。
  siteGroup.visible = !top;
  structureGroup.visible = structure;

  // 楼层壳 / 家具可见性以注册表为准，支持 floor4+：
  //   整栋（外观）或多层堆叠（剖切 / 行走）→ 全显示；单层视图 → 仅当前层
  for (const [id, group] of allFloorGroups()) {
    group.visible = !structure && (exterior || multi || walkActive.value || id === active);
  }
  for (const [id, group] of allFurnitureGroups()) {
    group.visible = !structure && (exterior || multi || walkActive.value || id === active);
  }

  // 屋顶：仅外观与结构域显示；单层 2F / 3F 视图必须露出室内剖切面
  shellGroup.traverse((object) => {
    if (object.userData.kind === 'roof') object.visible = exterior || structure;
  });

  if (props.domain === 'interior' || cutaway) {
    // 人眼看房待机时，把上一层楼板当天花隐藏（俯视看进房间）；当前层它是地板必须显示
    for (const mesh of interactiveMeshes) {
      const objectId = String(mesh.userData.objectId || '');
      if (
        objectId === 'ceiling-floor2'
        && !walkActive.value
        && props.presentation === 'tour'
        && props.floor === 'floor1'
      ) {
        mesh.visible = false;
      }
      if (
        objectId === 'ceiling-floor3'
        && !walkActive.value
        && props.presentation === 'tour'
        && props.floor === 'floor2'
      ) {
        mesh.visible = false;
      }
    }
    structureGroup.visible = false;
    // 室内/剖切/看房保留地坪与场地（建筑坐落其上，隐藏会让房子悬空）；
    // 仅把场地楼板降到地坪以下，避免遮挡首层室内地面。
    siteGroup.visible = true;
  }

  if (structure) {
    // 结构域：隐藏墙体与玻璃，只留柱网与楼板；首层恒显示，二层按当前层
    floorGroupFor('floor1').visible = true;
    floorGroupFor('floor2').visible = props.floor === 'floor2';
    structureGroup.visible = true;
    for (const [, group] of allFurnitureGroups()) group.visible = false;
    for (const mesh of interactiveMeshes) {
      if (mesh.userData.kind === 'wall' || mesh.userData.kind === 'glass') mesh.visible = false;
    }
  }
  if (top) {
    siteGroup.visible = false;
    structureGroup.visible = false;
  }

  if (!walkActive.value) {
    setView(top ? 'top' : tour ? 'tour' : exterior ? 'exterior' : frame ? 'frame' : 'cutaway', false);
  }
}

function setView(view: 'exterior' | 'cutaway' | 'frame' | 'tour' | 'quality' | 'top', animate = true): void {
  if (!camera) return;
  if (view === 'top') {
    qualityTopZoom = 1;
    const width = canvasRef.value?.clientWidth || 1;
    const height = canvasRef.value?.clientHeight || 1;
    updateTopCamera(width, height);
    return;
  }
  if (view === 'quality') {
    if (!qualityCameraSpec) return;
    orbit.target.set(...qualityCameraSpec.target);
    orbit.yaw = qualityCameraSpec.yaw;
    orbit.pitch = qualityCameraSpec.pitch;
    orbit.radius = qualityCameraSpec.radius;
    applyCamera(animate);
    return;
  }
  if (view === 'tour') {
    // 看房待机 = 环游视图：可拖旋转/滚轮缩放/点选，进入行走才锁定鼠标
    const room = DESIGN_ROOMS.find((item) => item.id === props.roomId) || DESIGN_ROOMS[0];
    orbit.target.set(room.look[0], room.look[1], room.look[2]);
    orbit.yaw = 0.78;
    orbit.pitch = 0.4;
    orbit.radius = 7.5;
    applyCamera(animate);
    return;
  }
  const tallHouse = activePresetName() === 'villa3f';
  const singleFloor = allFloorIds().includes(props.presentation);
  const floorRise = Math.max(0, walkBaseOf(props.floor) - walkBaseOf('floor1'));
  const cutawayY = 2.7 + floorRise;
  orbit.target.set(0, view === 'exterior' ? (tallHouse ? 4.4 : 2.6) : view === 'cutaway' ? cutawayY : 1.15, 0);
  // 大门在南墙（geo 南 = scene -Z）：exterior 视角方位角取 π−0.62，相机转到南侧正对大门
  orbit.yaw = view === 'exterior' ? Math.PI - 0.62 : 0.72;
  orbit.pitch = view === 'frame' ? 0.64 : view === 'cutaway' ? 0.55 : 0.32;
  orbit.radius = view === 'exterior'
    ? (tallHouse ? 30 : 23.5)
    : view === 'frame'
      ? 20.5
      : singleFloor
        ? 15.5
        : 16.8;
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

function activeCamera(): THREE.Camera | null {
  return props.presentation === 'top' && orthoCamera ? orthoCamera : camera;
}

function updateTopCamera(width: number, height: number): void {
  if (!orthoCamera) return;
  const extent = wallExtents(props.floor);
  const spanX = Math.max(4, (extent.maxX - extent.minX) / 1000);
  const spanY = Math.max(4, (extent.maxY - extent.minY) / 1000);
  const centerX = geoToSceneX((extent.minX + extent.maxX) / 2);
  const centerZ = geoToSceneZ((extent.minY + extent.maxY) / 2);
  const floorY = walkBaseOf(props.floor);
  let halfWidth = spanX / 2 + 1.1;
  let halfHeight = spanY / 2 + 1.1;
  const aspect = Math.max(0.1, width / Math.max(1, height));
  if (aspect > halfWidth / halfHeight) halfWidth = halfHeight * aspect;
  else halfHeight = halfWidth / aspect;
  orthoCamera.position.set(centerX, floorY + 24, centerZ);
  orthoCamera.up.set(0, 0, 1);
  orthoCamera.lookAt(centerX, floorY, centerZ);
  orthoCamera.left = -halfWidth;
  orthoCamera.right = halfWidth;
  orthoCamera.top = halfHeight;
  orthoCamera.bottom = -halfHeight;
  orthoCamera.zoom = qualityTopZoom;
  orthoCamera.updateProjectionMatrix();
}

function resize(): void {
  if (!canvasRef.value || !renderer || !camera) return;
  const width = Math.max(canvasRef.value.clientWidth, 1);
  const height = Math.max(canvasRef.value.clientHeight, 1);
  renderer.setSize(width, height, false);
  composer?.setSize(width, height);
  camera.aspect = width / height;
  if (props.presentation === 'quality') {
    camera.fov = THREE.MathUtils.clamp(
      QUALITY_BEDROOM_FOV * Math.sqrt(0.95 / Math.min(camera.aspect, 0.95)),
      QUALITY_BEDROOM_FOV,
      78,
    );
  }
  camera.updateProjectionMatrix();
  updateTopCamera(width, height);
}

function animate(): void {
  if (disposed) return;
  animationFrame = requestAnimationFrame(animate);
  if (!renderer || !scene || !camera) return;
  const now = performance.now();
  if (props.paused) {
    lastFrameTime = now;
    return;
  }
  const deltaSeconds = Math.min((now - lastFrameTime) / 1000, 0.05);
  updateDoorAnimations(deltaSeconds);
  if (walkActive.value && props.presentation === 'tour') updateWalk(now);
  else if (props.presentation === 'tour') applyCamera(true);
  lastFrameTime = now;
  renderFrame();
}

/** 拾取家具组（objectId 以 furn- 开头） */
function furnitureGroupAt(event: PointerEvent): THREE.Object3D | null {
  if (!canvasRef.value) return null;
  const viewCamera = activeCamera();
  if (!viewCamera) return null;
  const rect = canvasRef.value.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, viewCamera);
  const hits = raycaster.intersectObjects(interactiveMeshes.filter((mesh) => mesh.visible), true);
  for (const hit of hits) {
    let cursor: THREE.Object3D | null = hit.object;
    while (cursor) {
      if (String(cursor.userData.objectId || '').startsWith('furn-')) return cursor;
      cursor = cursor.parent;
    }
  }
  return null;
}

function onPointerDown(event: PointerEvent): void {
  if (walkActive.value) {
    // 点击门 → 开/关门（触屏与拒锁模式）
    if (!walkControls?.isLocked) {
      const doorId = pickDoorAt(
        (event.clientX / window.innerWidth) * 2 - 1,
        -(event.clientY / window.innerHeight) * 2 + 1,
      );
      if (doorId) {
        toggleDoor(doorId);
        return;
      }
      walkPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      canvasRef.value?.setPointerCapture(event.pointerId);
    } else if (event.button === 0) {
      // 锁定态按住左键拖动 = 行走（拖动期间关闭鼠标转向）
      lockedDrag = { x: event.clientX, y: event.clientY };
      if ('pointerSpeed' in walkControls) walkControls.pointerSpeed = 0;
      canvasRef.value?.setPointerCapture(event.pointerId);
    }
    return;
  }
  // 待机（环游视图）与剖切共用：右键平移 → 家具拾取拖拽 → 左键环游旋转
  if (event.button === 2 && props.presentation !== 'quality' && props.presentation !== 'top') {
    panStart = { x: event.clientX, y: event.clientY };
    canvasRef.value?.setPointerCapture(event.pointerId);
    return;
  }
  const target = furnitureGroupAt(event);
  if (target) {
    const id = String(target.userData.objectId);
    const item = findFurnitureItem(id);
    if (item) {
      canvasRef.value?.setPointerCapture(event.pointerId);
      emit('select', id);
      // 家具拖拽只在编辑语境可用（室内域 / 剖切与单层视图）；外观等展示模式仅选中
      const dragEnabled = props.presentation !== 'quality' && (
        props.domain === 'interior'
        || props.presentation === 'cutaway'
        || props.presentation === 'top'
        || allFloorIds().includes(props.presentation)
      );
      if (!dragEnabled) {
        dragStart = { x: event.clientX, y: event.clientY, yaw: orbit.yaw, pitch: orbit.pitch, moved: false };
        return;
      }
      const base = walkBaseOf(item.floor);
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -base);
      const hitPoint = new THREE.Vector3();
      raycaster.ray.intersectPlane(plane, hitPoint);
      furnitureDrag = {
        id,
        plane,
        grab: hitPoint.clone().sub(target.position),
        moved: false,
      };
      return;
    }
  }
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
  if (walkActive.value && props.presentation === 'tour') {
    if (walkControls?.isLocked) {
      if (lockedDrag) {
        const dx = event.clientX - lockedDrag.x;
        const dy = event.clientY - lockedDrag.y;
        lockedDrag.x = event.clientX;
        lockedDrag.y = event.clientY;
        tryMove(-dy * 0.008, dx * 0.008);
      }
      return;
    }
    const record = walkPointers.get(event.pointerId);
    if (record && camera) {
      const dx = event.clientX - record.x;
      const dy = event.clientY - record.y;
      record.x = event.clientX;
      record.y = event.clientY;
      const primaryId = walkPointers.keys().next().value;
      if (walkPointers.size >= 2) {
        // 双指拖动：转视角（只取主指针增量，避免双倍）
        if (event.pointerId !== primaryId) return;
        walkLook.yaw -= dx * 0.0045;
        walkLook.pitch = THREE.MathUtils.clamp(walkLook.pitch - dy * 0.003, -1.2, 1.2);
        camera.rotation.set(walkLook.pitch, walkLook.yaw, 0, 'YXZ');
      } else {
        // 单指 / 鼠标拖动：上拖前进、左右平移
        tryMove(-dy * 0.008, dx * 0.008);
      }
    }
    return;
  }
  if (panStart && camera) {
    const dx = event.clientX - panStart.x;
    const dy = event.clientY - panStart.y;
    panStart.x = event.clientX;
    panStart.y = event.clientY;
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
    const scale = orbit.radius * 0.0016;
    orbit.target.addScaledVector(right, -dx * scale).addScaledVector(up, dy * scale);
    applyCamera();
    return;
  }
  if (furnitureDrag) {
    if (!canvasRef.value) return;
    const viewCamera = activeCamera();
    if (!viewCamera) return;
    const rect = canvasRef.value.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, viewCamera);
    const hitPoint = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(furnitureDrag.plane, hitPoint)) {
      const target = hitPoint.clone().sub(furnitureDrag.grab);
      const entry = furnitureMeshRegistry.get(furnitureDrag.id);
      if (entry && (Math.abs(entry.group.position.x - target.x) > 0.003 || Math.abs(entry.group.position.z - target.z) > 0.003)) {
        furnitureDrag.moved = true;
      }
      // mm 中心点（50mm 吸附 + 室内夹取在 store 内完成）
      moveFurnitureCenter(furnitureDrag.id, sceneToGeoX(target.x), sceneToGeoZ(target.z));
    }
    return;
  }
  if (props.presentation === 'top') return;
  if (!dragStart) return;
  const dx = event.clientX - dragStart.x;
  const dy = event.clientY - dragStart.y;
  dragStart.moved = dragStart.moved || Math.abs(dx) + Math.abs(dy) > 3;
  orbit.yaw = dragStart.yaw - dx * 0.006;
  orbit.pitch = THREE.MathUtils.clamp(dragStart.pitch + dy * 0.004, -0.04, 1.16);
  if (props.presentation === 'quality' && qualityOrbitRange) {
    orbit.yaw = THREE.MathUtils.clamp(orbit.yaw, qualityOrbitRange.yawMin, qualityOrbitRange.yawMax);
    orbit.pitch = THREE.MathUtils.clamp(orbit.pitch, qualityOrbitRange.pitchMin, qualityOrbitRange.pitchMax);
  }
  applyCamera();
}

function onPointerUp(event: PointerEvent): void {
  if (walkActive.value) {
    walkPointers.delete(event.pointerId);
    if (lockedDrag) {
      lockedDrag = null;
      if (walkControls && 'pointerSpeed' in walkControls) walkControls.pointerSpeed = 1;
    }
    return;
  }
  if (panStart) {
    panStart = null;
    return;
  }
  if (furnitureDrag) {
    furnitureDrag = null;
    return;
  }
  const drag = dragStart;
  dragStart = null;
  if (!drag || drag.moved) return;
  selectAt(event);
}

function onWheel(event: WheelEvent): void {
  if (walkActive.value) return;
  if (props.presentation === 'top') {
    qualityTopZoom = THREE.MathUtils.clamp(qualityTopZoom - event.deltaY * 0.0012, 0.6, 3.2);
    updateTopCamera(canvasRef.value?.clientWidth || 1, canvasRef.value?.clientHeight || 1);
    return;
  }
  const minRadius = props.presentation === 'quality' ? qualityOrbitRange?.radiusMin ?? 2.1 : 10;
  const maxRadius = props.presentation === 'quality' ? qualityOrbitRange?.radiusMax ?? 2.95 : 42;
  orbit.radius = THREE.MathUtils.clamp(orbit.radius + event.deltaY * 0.015, minRadius, maxRadius);
  applyCamera();
}

function onKeyDown(event: KeyboardEvent): void {
  if (walkActive.value) {
    // 行走移动由 window 键盘监听接管（PointerLock 期间画布不持焦点）
    return;
  }
  if (props.presentation === 'top' && (event.key === '+' || event.key === '=' || event.key === '-')) {
    qualityTopZoom = THREE.MathUtils.clamp(
      qualityTopZoom + (event.key === '-' ? -0.12 : 0.12),
      0.6,
      3.2,
    );
    updateTopCamera(canvasRef.value?.clientWidth || 1, canvasRef.value?.clientHeight || 1);
    return;
  }
  const minRadius = props.presentation === 'quality' ? qualityOrbitRange?.radiusMin ?? 2.1 : 10;
  const maxRadius = props.presentation === 'quality' ? qualityOrbitRange?.radiusMax ?? 2.95 : 42;
  const step = props.presentation === 'quality' ? 0.16 : 1.2;
  if (event.key === '+' || event.key === '=') orbit.radius = Math.max(minRadius, orbit.radius - step);
  if (event.key === '-') orbit.radius = Math.min(maxRadius, orbit.radius + step);
  applyCamera();
}

function objectAt(event: MouseEvent | PointerEvent): THREE.Object3D | null {
  if (!canvasRef.value) return null;
  const viewCamera = activeCamera();
  if (!viewCamera) return null;
  const rect = canvasRef.value.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, viewCamera);
  const hits = raycaster.intersectObjects(interactiveMeshes.filter((mesh) => mesh.visible), true);
  const hit = hits[0]?.object;
  if (!hit) return null;
  let cursor: THREE.Object3D | null = hit;
  while (cursor && !cursor.userData.objectId) cursor = cursor.parent;
  return cursor?.userData.objectId ? cursor : null;
}

function selectAt(event: PointerEvent): void {
  const hit = objectAt(event);
  if (hit?.userData.objectId) emit('select', String(hit.userData.objectId));
}

function focusObject(object: THREE.Object3D): void {
  const box = new THREE.Box3().setFromObject(object);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  orbit.target.copy(center);
  orbit.radius = Math.max(8, Math.max(size.x, size.y, size.z) * 5.2);
  applyCamera();
}

/** 双击三维对象：选中、聚焦并打开检查器编辑；空白处双击才回退到聚焦当前选择。 */
function onDoubleClick(event: MouseEvent): void {
  if (walkActive.value) return;
  const hit = objectAt(event);
  if (!hit?.userData.objectId) {
    focusSelected();
    return;
  }
  const id = String(hit.userData.objectId);
  emit('select', id);
  emit('edit-request', id);
  focusObject(hit);
}

function focusSelected(): void {
  if (!props.selectedObjectId) return;
  const selected = interactiveMeshes.find((mesh) => mesh.userData.objectId === props.selectedObjectId);
  if (!selected) return;
  focusObject(selected);
}

function retry(): void {
  buildScene();
}

function resetView(): void {
  setView(
    props.presentation === 'quality'
      ? 'quality'
      : props.presentation === 'top'
        ? 'top'
      : props.presentation === 'exterior'
        ? 'exterior'
        : props.presentation === 'frame'
          ? 'frame'
          : 'cutaway',
    false,
  );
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
  updateTopCamera(width, height);
  renderFrame();
  const result = canvasRef.value.toDataURL('image/png');
  renderer.setPixelRatio(oldPixelRatio);
  renderer.setSize(oldSize.x, oldSize.y, false);
  camera.aspect = oldAspect;
  camera.updateProjectionMatrix();
  resize();
  renderFrame();
  return result;
}

/**
 * 离线渲染（照片级出图）：离屏 WebGL 上下文 + camera.setViewOffset 分块渲染后拼合。
 * 质量增强：SSAO 环境光遮蔽 + 泛光后处理、亚像素抖动多采样累积（SSAA）、阴影贴图 4096。
 * 边界：仍是实时 PBR 管线的离线增强（非全局光照 path tracing），比视口实时画面显著更真实，耗时也更长。
 */
async function renderOffline(options: OfflineRenderOptions, onProgress?: (ratio: number) => void): Promise<Blob> {
  if (!scene || !camera) throw new Error('三维视口尚未就绪');
  if (walkActive.value) throw new Error('行走视角下不可离线渲染，请先退出行走');
  const { width: fullW, height: fullH } = internalSize(options);
  const samples = Math.max(1, Math.min(JITTER_PATTERN.length, Math.round(options.samples || 1)));

  // 相机状态保存；按需切到指定视角
  const savedView = { yaw: orbit.yaw, pitch: orbit.pitch, radius: orbit.radius, target: orbit.target.clone() };
  const savedAspect = camera.aspect;
  if (options.viewpoint === 'exterior') setView('exterior', false);
  else if (options.viewpoint === 'interior') setView('tour', false);

  // 阴影强化：阴影贴图临时提到 4096（dispose 触发重初始化），渲染完恢复
  const shadowLights: Array<{ light: THREE.DirectionalLight; size: number; radius: number }> = [];
  scene.traverse((object) => {
    const light = object as THREE.DirectionalLight;
    if (light.isDirectionalLight && light.castShadow) {
      shadowLights.push({ light, size: light.shadow.mapSize.x, radius: light.shadow.radius });
      light.shadow.mapSize.set(4096, 4096);
      light.shadow.radius = 6;
      light.shadow.map?.dispose();
      light.shadow.map = null;
    }
  });

  // 独立离屏上下文：与主画布互不干扰（场景资源会按需上传到该上下文）
  const offCanvas = document.createElement('canvas');
  const off = new THREE.WebGLRenderer({ canvas: offCanvas, antialias: true, preserveDrawingBuffer: true });
  off.outputColorSpace = THREE.SRGBColorSpace;
  off.toneMapping = THREE.ACESFilmicToneMapping;
  off.toneMappingExposure = props.quality === 'realtime' ? 0.96 : 1.02;
  off.shadowMap.enabled = true;
  off.shadowMap.type = THREE.PCFSoftShadowMap;

  // 离屏后处理链：SSAO 环境光遮蔽 + 轻泛光（与主视口同款）
  let offComposer: EffectComposer | null = null;
  let offSsao: SSAOPass | null = null;
  try {
    offComposer = new EffectComposer(off);
    offComposer.addPass(new RenderPass(scene, camera));
    offSsao = new SSAOPass(scene, camera, OFFLINE_RENDER_TILE, OFFLINE_RENDER_TILE);
    offSsao.kernelRadius = 0.8;
    offSsao.minDistance = 0.0008;
    offSsao.maxDistance = 0.12;
    offComposer.addPass(offSsao);
    offComposer.addPass(new UnrealBloomPass(new THREE.Vector2(OFFLINE_RENDER_TILE, OFFLINE_RENDER_TILE), 0.14, 0.5, 0.94));
    offComposer.addPass(new OutputPass());
  } catch (error) {
    console.warn('[design-studio] 离线后处理构建失败，回退直渲染', error);
    offComposer = null;
    offSsao = null;
  }

  const tiles = planTiles(fullW, fullH);
  const out = document.createElement('canvas');
  out.width = fullW;
  out.height = fullH;
  const ctx = out.getContext('2d');

  try {
    for (let index = 0; index < tiles.length; index += 1) {
      const tile = tiles[index];
      off.setSize(tile.w, tile.h, false);
      offComposer?.setSize(tile.w, tile.h);
      for (let sample = 0; sample < samples; sample += 1) {
        const [jx, jy] = JITTER_PATTERN[sample % JITTER_PATTERN.length];
        camera.setViewOffset(fullW, fullH, tile.x + jx, tile.y + jy, tile.w, tile.h);
        camera.aspect = fullW / fullH;
        camera.updateProjectionMatrix();
        if (offComposer) {
          try {
            offComposer.render();
          } catch {
            // 后处理在这块崩了 → 退直渲染，保出图不中断
            offComposer = null;
            off.render(scene, camera);
          }
        } else {
          off.render(scene, camera);
        }
        // 多帧累积（running average）：第 k 帧（k 从 0 计）以 alpha=1/(k+1) 混入
        if (ctx) {
          ctx.globalAlpha = sample === 0 ? 1 : 1 / (sample + 1);
          ctx.drawImage(offCanvas, 0, 0, tile.w, tile.h, tile.x, tile.y, tile.w, tile.h);
          ctx.globalAlpha = 1;
        }
        onProgress?.((index + (sample + 1) / samples) / tiles.length);
        // 让出主线程：进度条可刷新，主视口不卡死
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }
    }
  } finally {
    // 恢复相机 / 阴影 / 主视口渲染
    camera.aspect = savedAspect;
    camera.clearViewOffset();
    orbit.yaw = savedView.yaw;
    orbit.pitch = savedView.pitch;
    orbit.radius = savedView.radius;
    orbit.target.copy(savedView.target);
    applyCamera(false);
    for (const { light, size, radius } of shadowLights) {
      light.shadow.mapSize.set(size, size);
      light.shadow.radius = radius;
      light.shadow.map?.dispose();
      light.shadow.map = null;
    }
    offComposer?.dispose?.();
    off.dispose();
    resize();
    renderFrame();
  }

  return await new Promise<Blob>((resolve, reject) => {
    out.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('离线渲染 PNG 编码失败'))), 'image/png');
  });
}

/**
 * 当前视口真实渲染：CPU/GPU 路径追踪（全局光照 + 真实反射/软阴影，Poly Haven HDRI 环境）。
 * 与 SSAO 增强版的天壤之别：这是物理级光线模拟，出图接近照片。
 */
async function renderPreview(onProgress?: (ratio: number) => void): Promise<string> {
  if (!scene || !camera || !canvasRef.value) throw new Error('三维视口尚未就绪');
  const canvas = canvasRef.value;
  const width = Math.max(320, Math.round((canvas.clientWidth || 1024) * 0.75));
  const height = Math.max(240, Math.round((canvas.clientHeight || 640) * 0.75));
  const targetSamples = 24;
  const offCanvas = document.createElement('canvas');
  const offRenderer = new THREE.WebGLRenderer({ canvas: offCanvas, antialias: false, preserveDrawingBuffer: true });
  offRenderer.setPixelRatio(1);
  offRenderer.setSize(width, height, false);
  offRenderer.outputColorSpace = THREE.SRGBColorSpace;
  offRenderer.toneMapping = THREE.ACESFilmicToneMapping;
  offRenderer.toneMappingExposure = 1.0;

  let tracer: WebGLPathTracer | null = null;
  try {
    tracer = new WebGLPathTracer(offRenderer);
    tracer.renderToCanvas = true;
    tracer.rasterizeScene = false;
    tracer.fadeDuration = 0;
    tracer.renderDelay = 0;
    tracer.minSamples = 0;
    tracer.tiles.set(2, 2);
    tracer.bounces = 4;
    tracer.multipleImportanceSampling = true;
    tracer.filterGlossyFactor = 0.4;
    await tracer.setSceneAsync(scene, activeCamera() || camera);
    tracer.reset();
    for (let step = 0; step < targetSamples * 2 && tracer.samples < targetSamples; step += 1) {
      tracer.renderSample();
      onProgress?.(Math.min(1, tracer.samples / targetSamples));
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    }
    return offCanvas.toDataURL('image/png');
  } catch (error) {
    console.warn('[design-studio] 路径追踪失败，回退 SSAO 渲染', error);
    // 回落：上一版 SSAO + 多采样（能力弱但保证出图不中断）
    const blob = await renderOffline(
      { width, height, supersampling: 1, samples: 4, viewpoint: 'current' },
      onProgress,
    );
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('视口渲染结果读取失败'));
      reader.readAsDataURL(blob);
    });
  } finally {
    tracer?.dispose();
    offRenderer.dispose();
  }
}

async function exportGlb(): Promise<ArrayBuffer> {
  if (!scene) throw new Error('三维场景尚未就绪');
  const exportRoot = new THREE.Group();
  const furnitureRoot = new THREE.Group();
  const roomRect = props.presentation === 'quality' ? qualityRoomRect : null;
  for (const [id, entry] of furnitureMeshRegistry) {
    const item = findFurnitureItem(id);
    if (!item || item.floor !== props.floor) continue;
    if (roomRect) {
      const fp = furnitureFootprint(item);
      const centerX = geoToSceneX(fp.x + fp.w / 2);
      const centerZ = geoToSceneZ(fp.y + fp.h / 2);
      if (centerX < roomRect.minX - 0.1 || centerX > roomRect.maxX + 0.1
        || centerZ < roomRect.minZ - 0.1 || centerZ > roomRect.maxZ + 0.1) continue;
    }
    furnitureRoot.add(entry.group.clone(true));
  }
  exportRoot.add(furnitureRoot);
  if (props.presentation === 'quality' && roomRect) {
    const roomRoot = qualityBedroomGroup.clone(true);
    roomRoot.visible = true;
    exportRoot.add(roomRoot);
  } else {
    exportRoot.add(floorGroupFor(props.floor).clone(true));
    if (props.domain === 'structure') exportRoot.add(structureGroup.clone(true));
  }
  exportRoot.updateMatrixWorld(true);
  const exporter = new GLTFExporter();
  return await new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(
      exportRoot,
      (result) => {
        if (result instanceof ArrayBuffer) resolve(result);
        else reject(new Error('GLB 导出器未返回二进制结果'));
      },
      (error) => reject(error instanceof Error ? error : new Error(String(error))),
      { binary: true, onlyVisible: true, trs: false, maxTextureSize: 1024 },
    );
  });
}

watch(
  () => [props.domain, props.presentation, props.floor, props.quality, props.roomKey, props.roomId, props.wallColor],
  () => {
    if (!scene) buildScene();
    else {
      if (sceneMaterials) rebuildQualityBedroom(sceneMaterials);
      applyPresentation();
      resize();
    }
  },
);

// 家具 store 变化 → 同步 3D（移动 / 改尺寸 / 旋转 / 穿墙高亮），覆盖注册表全部楼层
watch(
  () => allFloorIds().flatMap((floor) => furnitureItems(floor)),
  () => {
    if (scene && sceneMaterials) {
      refreshFurniture(sceneMaterials);
      rebuildQualityBedroom(sceneMaterials);
      if (props.presentation === 'quality') applyPresentation();
    }
  },
  { deep: true },
);

// 平面编辑 store 变化（画墙 / 放门窗）或楼层增删 → 重建墙体壳体 + 行走碰撞 + 动态壳挂载 + 家具同步
watch(
  () => [
    // 楼层清单签名：新增/删除楼层即使墙网为空也要触发重建
    allFloorIds().join('|'),
    ...allFloorIds().flatMap((floor) => [planWalls(floor), planOpenings(floor)]),
  ],
  () => {
    if (!scene || !sceneMaterials || !camera) return;
    // 仅清非家具拾取项（家具注册保留）
    for (let index = interactiveMeshes.length - 1; index >= 0; index -= 1) {
      const objectId = String(interactiveMeshes[index].userData.objectId || '');
      if (!objectId.startsWith('furn-')) interactiveMeshes.splice(index, 1);
    }
    buildHouse(sceneMaterials);
    buildWalkColliders();
    attachDynamicGroups();
    refreshFurniture(sceneMaterials);
    rebuildQualityBedroom(sceneMaterials);
    applyPresentation();
  },
  { deep: true },
);

/** 行走中切层：UI 点击切层瞬移到该层机位；楼梯爬升触发的切层不瞬移（保持连续） */
watch(() => props.floor, (floor) => {
  if (!walkActive.value || !camera) return;
  const geoX = sceneToGeoX(camera.position.x);
  const geoY = sceneToGeoZ(camera.position.z);
  if (inStairRegion(geoX, geoY)) return;
  const room = DESIGN_ROOMS.find((item) => item.floor === floor) || DESIGN_ROOMS[0];
  const eyeY = walkBaseOf(floor) + WALK_EYE;
  camera.position.set(room.camera[0], eyeY, room.camera[2]);
  camera.lookAt(room.look[0], eyeY, room.look[2]);
  const euler = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
  walkLook.yaw = euler.y;
  walkLook.pitch = euler.x;
});

function onWindowKeyDown(event: KeyboardEvent): void {
  if (!walkActive.value) return;
  if (event.key === 'Escape') {
    exitWalk();
    return;
  }
  if (event.key === ' ' && jumpState.y === 0 && jumpState.vy === 0) {
    jumpState.vy = 3.6;
    event.preventDefault();
    return;
  }
  if (event.key === 'e' || event.key === 'E') {
    if (event.repeat) return; // 长按 E 不反复开关
    // 准星所指的门；射线打空时（门已开到一侧）按洞口中心就近拾取
    const doorId = pickDoorAt(0, 0) ?? nearestDoor();
    if (doorId) toggleDoor(doorId);
    event.preventDefault();
    return;
  }
  const key = event.key.toLowerCase();
  if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) {
    walkKeys.add(key);
    event.preventDefault();
  } else if (key === 'shift') {
    walkKeys.add('shift');
  }
}

function onWindowKeyUp(event: KeyboardEvent): void {
  walkKeys.delete(event.key.toLowerCase());
}

onMounted(() => {
  void nextTick(() => buildScene());
  if (canvasRef.value) {
    resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvasRef.value);
  }
  window.addEventListener('resize', resize);
  window.addEventListener('keydown', onWindowKeyDown);
  window.addEventListener('keyup', onWindowKeyUp);
});

onBeforeUnmount(() => {
  disposed = true;
  cancelAnimationFrame(animationFrame);
  walkControls?.disconnect();
  window.removeEventListener('keydown', onWindowKeyDown);
  window.removeEventListener('keyup', onWindowKeyUp);
  if (assetStatusTimer !== null) window.clearTimeout(assetStatusTimer);
  resizeObserver?.disconnect();
  window.removeEventListener('resize', resize);
  for (const group of [
    siteGroup,
    shellGroup,
    furnitureGroup,
    furnitureTwoGroup,
    furnitureThreeGroup,
    floorThreeGroup,
    structureGroup,
    qualityBedroomGroup,
    mainLightGroup,
  ]) disposeGroup(group);
  // 动态楼层（floor4+）组随组件卸载一并释放，避免 GPU 资源泄漏
  for (const group of extraFloorGroups.values()) disposeGroup(group);
  for (const group of extraFurnitureGroups.values()) disposeGroup(group);
  extraFloorGroups.clear();
  extraFurnitureGroups.clear();
  textureCache.forEach((value) => value.dispose());
  textureCache.clear();
  textureErrorCbs.clear();
  scene?.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.geometry.dispose();
      disposeMaterial(child.material);
    }
  });
  renderer?.dispose();
});

defineExpose({ capturePng, renderOffline, renderPreview, exportGlb, resetView, focusSelected });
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
  font-size: 10px;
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
  font-size: 10px;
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
  font-size: 10px;
  pointer-events: none;
}

.scene-help span {
  padding: 3px 6px;
  border: 1px solid rgba(255, 255, 255, 0.38);
  border-radius: var(--radius-xs);
  background: rgba(247, 250, 248, 0.45);
}

.walk-enter {
  position: absolute;
  z-index: 5;
  left: 50%;
  bottom: 44px;
  transform: translateX(-50%);
  padding: 8px 18px;
  border: 1px solid rgba(255, 255, 255, 0.6);
  border-radius: 999px;
  color: #17251f;
  background: rgba(250, 253, 251, 0.86);
  font-size: var(--font-size-xs);
  font-weight: 600;
  cursor: pointer;
  backdrop-filter: blur(6px);
}

.walk-enter:hover,
.walk-enter:focus-visible {
  background: var(--color-surface);
  outline: 2px solid var(--color-primary-ring);
  outline-offset: 2px;
}

.walk-crosshair {
  position: absolute;
  z-index: 5;
  left: 50%;
  top: 50%;
  width: 6px;
  height: 6px;
  transform: translate(-50%, -50%);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.92);
  box-shadow: 0 0 0 1px rgba(23, 37, 31, 0.55);
  pointer-events: none;
}

.walk-hint {
  position: absolute;
  z-index: 5;
  left: 50%;
  bottom: 44px;
  transform: translateX(-50%);
  padding: 5px 14px;
  border: 1px solid rgba(255, 255, 255, 0.4);
  border-radius: 999px;
  color: rgba(255, 255, 255, 0.95);
  background: rgba(23, 37, 31, 0.55);
  font-size: 10px;
  pointer-events: none;
  backdrop-filter: blur(4px);
}

.walk-exit {
  position: absolute;
  z-index: 5;
  right: var(--space-3);
  bottom: 44px;
  padding: 6px 14px;
  border: 1px solid rgba(255, 255, 255, 0.5);
  border-radius: 999px;
  color: rgba(255, 255, 255, 0.95);
  background: rgba(23, 37, 31, 0.6);
  font-size: 10px;
  cursor: pointer;
  backdrop-filter: blur(4px);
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
  font-size: 10px;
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
