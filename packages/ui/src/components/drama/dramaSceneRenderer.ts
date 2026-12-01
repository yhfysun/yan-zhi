import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type {
  DramaProject,
  DramaCharacterAction,
  DramaSceneAnimationTrack,
  DramaSceneComposition,
  DramaSceneEffectPreset,
  DramaSceneLightPreset,
  DramaSceneProp,
  DramaSceneSpacePreset,
  DramaSceneStylePreset,
  DramaShot,
} from '@yan-zhi/shared';
import { builtinVrmOf } from '../../stores/pet';
import { loadVrmFromBuffer, relaxHands } from '../pet/vrmLoader';
import { loadDrama3dFile, loadDramaTextureFile } from './drama3dAssets';
import { applyDramaRigPalette, deriveDramaRigPalette, type DramaRigPalette } from './dramaRig';
import { environmentById, outfitById } from './dramaSceneLibrary';
import { createDramaSurfaceTexture, type DramaSurfaceTextureKind } from './dramaSceneTextures';
import {
  applyAnimeOutlines,
  applyToonToRoot,
  saturateColor,
  toonMaterial,
  type DramaSurfaceMaterial,
} from './dramaSceneToon';

interface RendererEvents {
  onWarning?: (message: string) => void;
  onSelectObject?: (kind: 'prop' | 'character', id: string) => void;
  onTransformChange?: (
    kind: 'prop' | 'character',
    id: string,
    transform: { x: number; y: number; z: number; rotationY: number },
  ) => void;
}

interface CharacterMotionRuntime {
  characterId: string;
  vrm: Awaited<ReturnType<typeof loadVrmFromBuffer>>['vrm'] | null;
  holder: THREE.Object3D;
  action: DramaCharacterAction;
  phase: number;
}

interface LightPreset {
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  keyColor: number;
  keyIntensity: number;
  keyPosition: [number, number, number];
  fillColor: number;
  fillIntensity: number;
  fillPosition: [number, number, number];
  rimColor: number;
  rimIntensity: number;
  rimPosition: [number, number, number];
  fogColor: number;
  fogDensity: number;
  exposure: number;
  floorColor: number;
}

const LIGHT_PRESETS: Record<DramaSceneLightPreset, LightPreset> = {
  'night-city': {
    hemiSky: 0x86A7D4,
    hemiGround: 0x09101A,
    hemiIntensity: 0.72,
    keyColor: 0xFFD5A0,
    keyIntensity: 58,
    keyPosition: [4.2, 5.4, 3.8],
    fillColor: 0x5D8BC7,
    fillIntensity: 22,
    fillPosition: [-4.2, 2.2, 2.7],
    rimColor: 0xFFB664,
    rimIntensity: 34,
    rimPosition: [-1.4, 4.1, -4],
    fogColor: 0x07101B,
    fogDensity: 0.032,
    exposure: 1.08,
    floorColor: 0x111A25,
  },
  'carriage-lantern': {
    hemiSky: 0x6C503A,
    hemiGround: 0x070504,
    hemiIntensity: 0.38,
    keyColor: 0xFFB35F,
    keyIntensity: 72,
    keyPosition: [2.5, 3.7, 2.4],
    fillColor: 0x394F69,
    fillIntensity: 12,
    fillPosition: [-3, 1.7, 2],
    rimColor: 0xD98A3F,
    rimIntensity: 28,
    rimPosition: [-1.8, 2.8, -3.2],
    fogColor: 0x100906,
    fogDensity: 0.055,
    exposure: 1.18,
    floorColor: 0x1A120D,
  },
  'warm-interior': {
    hemiSky: 0xFFE2C2,
    hemiGround: 0x18110D,
    hemiIntensity: 0.92,
    keyColor: 0xFFE2B7,
    keyIntensity: 45,
    keyPosition: [4.5, 4.8, 4.2],
    fillColor: 0xD7B58F,
    fillIntensity: 20,
    fillPosition: [-3.8, 2.4, 2.1],
    rimColor: 0xE49A52,
    rimIntensity: 22,
    rimPosition: [-1.2, 3.4, -3.4],
    fogColor: 0x17110D,
    fogDensity: 0.018,
    exposure: 1.05,
    floorColor: 0x201914,
  },
  'cold-fog': {
    hemiSky: 0xAFC4D0,
    hemiGround: 0x111A20,
    hemiIntensity: 0.82,
    keyColor: 0xD8EDFF,
    keyIntensity: 34,
    keyPosition: [3.2, 4.9, 5.4],
    fillColor: 0x5D7A8B,
    fillIntensity: 24,
    fillPosition: [-4, 2.2, 1.4],
    rimColor: 0xA6D4EA,
    rimIntensity: 18,
    rimPosition: [-1.5, 3.2, -4.4],
    fogColor: 0x17242C,
    fogDensity: 0.075,
    exposure: 0.94,
    floorColor: 0x1D292F,
  },
  daylight: {
    hemiSky: 0xDCE9F4,
    hemiGround: 0x29323A,
    hemiIntensity: 1.35,
    keyColor: 0xF5F8FB,
    keyIntensity: 36,
    keyPosition: [3.8, 6.2, 4.2],
    fillColor: 0xB6D0E3,
    fillIntensity: 24,
    fillPosition: [-4.2, 3.2, 2.7],
    rimColor: 0xE5F2FF,
    rimIntensity: 12,
    rimPosition: [-1.8, 4.2, -4.6],
    fogColor: 0x2A343C,
    fogDensity: 0.022,
    exposure: 1,
    floorColor: 0x2B3238,
  },
  'snow-day': {
    hemiSky: 0xE8EEF6,
    hemiGround: 0x5D6B7A,
    hemiIntensity: 1.6,
    keyColor: 0xEAF2FB,
    keyIntensity: 30,
    keyPosition: [3.6, 5.8, 4.6],
    fillColor: 0xC9D8E8,
    fillIntensity: 26,
    fillPosition: [-4.4, 3.0, 2.5],
    rimColor: 0xDCE8F4,
    rimIntensity: 10,
    rimPosition: [-1.9, 4.0, -4.4],
    fogColor: 0x8D9BA8,
    fogDensity: 0.03,
    exposure: 1.02,
    floorColor: 0xB8C2CC,
  },
};

/** bloom 泛光参数按灯光预设区分：夜景让霓虹/路灯发光，日光只保留高光泛光。 */
const BLOOM_PRESETS: Record<DramaSceneLightPreset, { strength: number; radius: number; threshold: number }> = {
  'night-city': { strength: 0.85, radius: 0.55, threshold: 1.15 },
  'carriage-lantern': { strength: 0.55, radius: 0.5, threshold: 1.2 },
  'warm-interior': { strength: 0.34, radius: 0.45, threshold: 1.3 },
  'cold-fog': { strength: 0.28, radius: 0.45, threshold: 1.3 },
  daylight: { strength: 0.22, radius: 0.4, threshold: 1.55 },
  'snow-day': { strength: 0.26, radius: 0.42, threshold: 1.5 },
};

function disposeObject(root: THREE.Object3D | null): void {
  if (!root) return;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    mesh.geometry?.dispose();
    const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const material of materials) {
      if (material.userData.shared) continue;
      const mapped = material as THREE.MeshStandardMaterial;
      mapped.map?.dispose();
      mapped.normalMap?.dispose();
      mapped.roughnessMap?.dispose();
      mapped.metalnessMap?.dispose();
      material.dispose();
    }
  });
}

const materialCache = new Map<string, DramaSurfaceMaterial>();
const physicalMaterialCache = new Map<string, THREE.MeshPhysicalMaterial>();
const animeTexturedCache = new Map<string, THREE.MeshToonMaterial>();

/** 当前构建道具/空间使用的画面风格；anime 时材质工厂输出卡通材质。 */
let activeSceneStyle: DramaSceneStylePreset = 'cinematic';

function setActiveSceneStyle(style: DramaSceneStylePreset): void {
  activeSceneStyle = style;
}

function material(color: number, roughness = 0.72, metalness = 0.02, emissive = 0x000000): DramaSurfaceMaterial {
  if (activeSceneStyle === 'anime') {
    return toonMaterial(color, { emissive: emissive || 0, emissiveIntensity: emissive ? 1.4 : 0 });
  }
  const key = `basic:${color}:${roughness}:${metalness}:${emissive}`;
  const cached = materialCache.get(key);
  if (cached) return cached;
  const created = new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    emissive,
    emissiveIntensity: emissive ? 1.4 : 0,
  });
  created.userData.shared = true;
  materialCache.set(key, created);
  return created;
}

function texturedMaterial(
  kind: DramaSurfaceTextureKind,
  color: number,
  roughness = 0.72,
  metalness = 0.02,
  repeatX = 2,
  repeatY = 2,
): DramaSurfaceMaterial {
  if (activeSceneStyle === 'anime') {
    const animeKey = `anime-texture:${kind}:${color}:${repeatX}:${repeatY}`;
    const animeCached = animeTexturedCache.get(animeKey);
    if (animeCached) return animeCached;
    const map = createDramaSurfaceTexture(kind, color, repeatX, repeatY);
    const animeScreen = kind === 'screen' || kind === 'neon';
    const animeCreated = toonMaterial(0xFFFFFF, {
      map,
      emissive: animeScreen ? 0xFFFFFF : 0,
      emissiveIntensity: kind === 'neon' ? 2.6 : animeScreen ? 0.34 : 0,
    });
    animeTexturedCache.set(animeKey, animeCreated);
    return animeCreated;
  }
  const key = `texture:${kind}:${color}:${roughness}:${metalness}:${repeatX}:${repeatY}`;
  const cached = materialCache.get(key);
  if (cached) return cached;
  const map = createDramaSurfaceTexture(kind, color, repeatX, repeatY);
  const screen = kind === 'screen' || kind === 'neon';
  // 有颗粒感的表面用同图作 bump，增强凹凸立体感；bumpMap 需要线性空间，颜色贴图近似可用。
  const bumpKinds = new Set(['wood', 'fabric', 'concrete', 'asphalt', 'tile', 'ceramic', 'plaster']);
  const bumpScale = kind === 'asphalt' || kind === 'concrete' || kind === 'plaster' ? 0.045 : 0.022;
  const created = new THREE.MeshStandardMaterial({
    color: 0xFFFFFF,
    map,
    roughness,
    metalness,
    ...(bumpKinds.has(kind) ? { bumpMap: map, bumpScale } : {}),
    ...(screen ? { emissive: 0xFFFFFF, emissiveMap: map, emissiveIntensity: kind === 'neon' ? 2.6 : 0.34 } : {}),
  });
  created.userData.shared = true;
  materialCache.set(key, created);
  return created;
}

function physicalMaterial(
  color: number,
  roughness: number,
  metalness: number,
  clearcoat = 0,
): DramaSurfaceMaterial {
  if (activeSceneStyle === 'anime') {
    // 动漫风格下车漆/塑料也走 toon 平涂；clearcoat 等物理项不参与。
    return toonMaterial(color);
  }
  const key = `physical:${color}:${roughness}:${metalness}:${clearcoat}`;
  const cached = physicalMaterialCache.get(key);
  if (cached) return cached;
  const created = new THREE.MeshPhysicalMaterial({
    color,
    roughness,
    metalness,
    clearcoat,
    clearcoatRoughness: 0.28,
  });
  created.userData.shared = true;
  physicalMaterialCache.set(key, created);
  return created;
}

function glassMaterial(
  color = 0xB9D9EA,
  opacity = 0.46,
  emissive = 0x000000,
  emissiveIntensity = 0,
): THREE.MeshPhysicalMaterial {
  const key = `glass:${color}:${opacity}:${emissive}:${emissiveIntensity}`;
  const cached = physicalMaterialCache.get(key);
  if (cached) return cached;
  const created = new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.12,
    metalness: 0.05,
    transmission: 0.28,
    transparent: true,
    opacity,
    emissive,
    emissiveIntensity,
  });
  created.userData.shared = true;
  physicalMaterialCache.set(key, created);
  return created;
}

function tubeBetween(
  start: THREE.Vector3,
  end: THREE.Vector3,
  radius: number,
  surface: THREE.Material,
): THREE.Mesh {
  const direction = end.clone().sub(start);
  const result = mesh(new THREE.CylinderGeometry(radius, radius, direction.length(), 10), surface);
  result.position.copy(start).add(end).multiplyScalar(0.5);
  result.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  return result;
}

function mesh(geometry: THREE.BufferGeometry, surface: THREE.Material): THREE.Mesh {
  const result = new THREE.Mesh(geometry, surface);
  result.castShadow = true;
  result.receiveShadow = true;
  return result;
}

function emissiveMaterial(color: number, emissive: number, intensity: number): DramaSurfaceMaterial {
  if (activeSceneStyle === 'anime') {
    return toonMaterial(color, { emissive, emissiveIntensity: intensity });
  }
  const key = `emissive:${color}:${emissive}:${intensity}`;
  const cached = materialCache.get(key);
  if (cached) return cached;
  const created = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.3,
    metalness: 0,
    emissive,
    emissiveIntensity: intensity,
  });
  created.userData.shared = true;
  materialCache.set(key, created);
  return created;
}

/**
 * 按「顶点位置哈希」抖动几何体顶点：重复顶点（非索引多面体）得到相同偏移，
 * 既打破球体的几何感，又不会撕开面片。
 */
function jitterGeometry(geometry: THREE.BufferGeometry, amount: number, seed = 7): THREE.BufferGeometry {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  for (let index = 0; index < position.count; index += 1) {
    const x = position.getX(index);
    const y = position.getY(index);
    const z = position.getZ(index);
    const hash = (n: number): number => {
      const value = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + n * 43.117 + seed) * 43758.5453;
      return value - Math.floor(value);
    };
    position.setXYZ(
      index,
      x + (hash(1) - 0.5) * amount,
      y + (hash(2) - 0.5) * amount,
      z + (hash(3) - 0.5) * amount,
    );
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

function createProp(kind: DramaSceneProp['kind']): THREE.Group {
  const root = new THREE.Group();
  const wood = texturedMaterial('wood', 0x765237, 0.76, 0.02, 3, 3);
  const darkWood = texturedMaterial('wood', 0x3E2B1D, 0.82, 0.02, 4, 4);
  const metal = texturedMaterial('metal', 0x59636A, 0.42, 0.72, 3, 3);
  const blackMetal = texturedMaterial('metal', 0x242B30, 0.36, 0.78, 3, 3);
  const leather = texturedMaterial('fabric', 0x3A2A20, 0.68, 0.04, 3, 3);
  const fabric = texturedMaterial('fabric', 0x556068, 0.82, 0.02, 3, 3);
  const paper = texturedMaterial('paper', 0xE6E0D4, 0.86, 0, 2, 2);
  const screen = texturedMaterial('screen', 0x142432, 0.24, 0.18, 1, 1);
  const ceramic = texturedMaterial('ceramic', 0xEAE5D8, 0.44, 0.01, 1, 1);
  const plastic = physicalMaterial(0xCCD2D5, 0.48, 0.02, 0.16);
  const darkPlastic = physicalMaterial(0x22292E, 0.4, 0.03, 0.24);
  const rubber = material(0x111417, 0.9, 0.01);
  const carPaint = physicalMaterial(0x2C5368, 0.3, 0.5, 0.62);
  const glass = glassMaterial();
  const warmEmission = material(0xFFD7A2, 0.18, 0, 0xFFAA5A);
  const plaster = texturedMaterial('plaster', 0xC9BBA6, 0.9, 0.01, 2, 2);
  const plasterWarm = texturedMaterial('plaster', 0xD8C9B0, 0.9, 0.01, 2, 2);
  const plasterTrim = texturedMaterial('plaster', 0xA89577, 0.92, 0.01, 2, 2);
  const floorTile = texturedMaterial('tile', 0x8B8174, 0.8, 0.03, 2, 2);
  const plazaTile = texturedMaterial('tile', 0xB9B2A4, 0.76, 0.03, 3, 3);
  const roadSurface = texturedMaterial('asphalt', 0x484C50, 0.88, 0.02, 4, 4);
  const roofTile = texturedMaterial('tile', 0x4B4A46, 0.82, 0.08, 2, 2);
  const bark = texturedMaterial('wood', 0x4B3424, 0.9, 0, 2, 2);
  const leaves = material(0x3B6D3E, 0.92, 0);
  const leavesDark = material(0x2C5233, 0.92, 0);
  const leavesWarm = material(0x5B8C46, 0.92, 0);
  const flowerLeaf = material(0x4E7E42, 0.88, 0);
  const windowFrame = material(0x3E464C, 0.55, 0.25);
  // —— 精修素材包 v2：建筑 / 植物 / 动物 / 灯具 / 水系 / 地形 ——
  const snowWhite = material(0xE9EEF2, 0.78, 0);
  const snowPack = material(0xDDE6EE, 0.84, 0);
  const terracotta = texturedMaterial('ceramic', 0xA75E42, 0.72, 0.02, 1, 1);
  const ceramicWhite = texturedMaterial('ceramic', 0xEDE8DC, 0.35, 0.02, 1, 1);
  const redWood = material(0x9E3D2E, 0.6, 0.04);
  const goldTrim = material(0xC9A44C, 0.34, 0.72);
  const stoneGray = texturedMaterial('concrete', 0x9A968C, 0.9, 0.01, 2, 2);
  const stoneDark = texturedMaterial('concrete', 0x6E6A62, 0.92, 0.01, 2, 2);
  const brickRed = texturedMaterial('concrete', 0x8A5A48, 0.9, 0.01, 2, 2);
  const leavesPink = material(0xE8A7BC, 0.92, 0);
  const leavesPinkDeep = material(0xD98BA6, 0.92, 0);
  const leavesPinkLight = material(0xF2C3D0, 0.92, 0);
  const pineLeaf = material(0x2E4A30, 0.92, 0);
  const grassMeadow = material(0x5E8C4A, 0.9, 0);
  const glassClear = glassMaterial(0xBFDCE6, 0.42);
  const waterSurface = glassMaterial(0x4E9EB8, 0.5, 0x2C6E84, 0.42);
  const lotusLeaf = material(0x3E7A4A, 0.86, 0);
  const lotusFlower = material(0xE7B6C8, 0.7, 0);
  const pondBed = material(0x2E3A30, 0.95, 0);
  const furOrange = material(0xD98E4A, 0.85, 0);
  const furBrown = material(0x8A6A42, 0.85, 0);
  const furCream = material(0xD8CBB4, 0.85, 0);
  const figureSkin = material(0xD9B18C, 0.8, 0);
  const figureHair = material(0x2A211C, 0.85, 0);
  const figureCloth = material(0x4A5A6A, 0.85, 0);
  const figureTrousers = material(0x2A3138, 0.86, 0);
  const bulbWarm = emissiveMaterial(0xFFF2D8, 0xFFD9A0, 1.8);
  const flame = emissiveMaterial(0xFFB25A, 0xFF8A2A, 2.6);
  const flameCore = emissiveMaterial(0xFFF0C8, 0xFFC86E, 3.2);
  const artCanvas = texturedMaterial('art', 0xD8CFC0, 0.85, 0, 1, 1);
  const rugBase = texturedMaterial('fabric', 0x8A5A48, 0.88, 0.02, 3, 3);
  const rugInner = texturedMaterial('fabric', 0xC9BBA6, 0.86, 0.02, 2, 2);

  const addBox = (
    width: number,
    height: number,
    depth: number,
    surface: THREE.Material,
    x = 0,
    y = 0,
    z = 0,
  ): THREE.Mesh => {
    const object = mesh(new THREE.BoxGeometry(width, height, depth), surface);
    object.position.set(x, y, z);
    root.add(object);
    return object;
  };
  const addCylinder = (
    radiusTop: number,
    radiusBottom: number,
    height: number,
    surface: THREE.Material,
    x = 0,
    y = 0,
    z = 0,
    segments = 20,
  ): THREE.Mesh => {
    const object = mesh(new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments), surface);
    object.position.set(x, y, z);
    root.add(object);
    return object;
  };
  const addWheels = (width: number, zOffset: number, radius = 0.33, xOffset?: number): void => {
    for (const x of [-(xOffset ?? width / 2), xOffset ?? width / 2]) {
      for (const z of [-zOffset, zOffset]) {
        const wheel = mesh(new THREE.CylinderGeometry(radius, radius, 0.2, 20), rubber);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(x, radius, z);
        root.add(wheel);
        const hub = mesh(new THREE.CylinderGeometry(radius * 0.38, radius * 0.38, 0.215, 16), metal);
        hub.rotation.z = Math.PI / 2;
        hub.position.copy(wheel.position);
        root.add(hub);
      }
    }
  };

  if (kind === 'crate') {
    // 板条箱：角柱 + 六面板条 + 金属包角，替换原来的整块木盒。
    for (const x of [-0.42, 0.42]) {
      for (const z of [-0.33, 0.33]) addBox(0.07, 0.72, 0.07, darkWood, x, 0.36, z);
    }
    for (const y of [0.14, 0.36, 0.58]) {
      for (const z of [-0.36, 0.36]) addBox(0.82, 0.15, 0.025, wood, 0, y, z);
      for (const x of [-0.42, 0.42]) addBox(0.025, 0.15, 0.62, wood, x, y, 0);
    }
    addBox(0.9, 0.03, 0.72, darkWood, 0, 0.705, 0);
    addBox(0.9, 0.03, 0.72, darkWood, 0, 0.015, 0);
    for (const x of [-0.41, 0.41]) {
      for (const z of [-0.32, 0.32]) {
        addBox(0.09, 0.04, 0.09, blackMetal, x, 0.73, z);
        addBox(0.09, 0.04, 0.09, blackMetal, x, 0.03, z);
      }
    }
  } else if (kind === 'bench') {
    // 公园长椅：座面/靠背条板 + 铸铁弧腿。
    for (let index = 0; index < 3; index += 1) {
      addBox(2.2, 0.05, 0.16, darkWood, 0, 0.46, -0.18 + index * 0.18);
    }
    for (const y of [0.72, 0.9]) addBox(2.2, 0.09, 0.05, darkWood, 0, y, -0.28);
    for (const x of [-0.9, 0.9]) {
      root.add(tubeBetween(new THREE.Vector3(x, 0, -0.3), new THREE.Vector3(x, 0.44, -0.22), 0.028, blackMetal));
      root.add(tubeBetween(new THREE.Vector3(x, 0, -0.14), new THREE.Vector3(x, 0.44, -0.22), 0.028, blackMetal));
      root.add(tubeBetween(new THREE.Vector3(x, 0.44, -0.22), new THREE.Vector3(x, 0.98, -0.28), 0.028, blackMetal));
    }
  } else if (kind === 'table') {
    addBox(1.7, 0.12, 0.88, wood, 0, 0.78, 0);
    addBox(1.56, 0.07, 0.74, darkWood, 0, 0.7, 0);
    addBox(1.44, 0.045, 0.62, darkWood, 0, 0.32, 0);
    for (const x of [-0.72, 0.72]) {
      for (const z of [-0.32, 0.32]) {
        addBox(0.1, 0.78, 0.1, darkWood, x, 0.39, z);
      }
    }
  } else if (kind === 'chair') {
    addBox(0.52, 0.1, 0.5, darkWood, 0, 0.5, 0);
    addBox(0.46, 0.06, 0.44, fabric, 0, 0.58, 0.01);
    addBox(0.52, 0.7, 0.08, darkWood, 0, 0.85, -0.22);
    for (const y of [0.72, 1.0]) addBox(0.44, 0.09, 0.04, darkWood, 0, y, -0.21);
    for (const x of [-0.2, 0.2]) {
      for (const z of [-0.18, 0.18]) {
        addBox(0.06, 0.52, 0.06, darkWood, x, 0.26, z);
      }
    }
  } else if (kind === 'desk') {
    addBox(1.9, 0.1, 0.82, wood, 0, 0.79, 0);
    addBox(0.08, 0.76, 0.72, metal, -0.78, 0.38, 0);
    addBox(0.08, 0.76, 0.72, metal, 0.78, 0.38, 0);
    addBox(0.62, 0.58, 0.72, texturedMaterial('metal', 0x656B6D, 0.52, 0.45), 0.54, 0.4, 0);
    for (const y of [0.23, 0.43, 0.63]) addBox(0.56, 0.025, 0.75, darkPlastic, 0.54, y, 0.01);
  } else if (kind === 'office-chair') {
    const base = addCylinder(0.34, 0.38, 0.06, darkPlastic, 0, 0.08, 0, 28);
    root.add(tubeBetween(new THREE.Vector3(0, 0.1, 0), new THREE.Vector3(0, 0.47, 0), 0.045, metal));
    for (let index = 0; index < 5; index += 1) {
      const angle = index * Math.PI * 2 / 5;
      root.add(tubeBetween(
        new THREE.Vector3(0, 0.12, 0),
        new THREE.Vector3(Math.sin(angle) * 0.38, 0.08, Math.cos(angle) * 0.38),
        0.025,
        metal,
      ));
    }
    addBox(0.68, 0.12, 0.62, fabric, 0, 0.58, 0);
    const back = addBox(0.68, 0.86, 0.14, fabric, 0, 1.02, -0.27);
    back.rotation.x = -0.12;
    for (const x of [-0.39, 0.39]) addBox(0.06, 0.38, 0.5, darkPlastic, x, 0.69, 0);
    base.userData.part = 'base';
  } else if (kind === 'sofa') {
    // 三人沙发：底座 + 微倾靠背 + 圆柱扶手 + 分体坐垫/靠垫 + 外八木腿。
    addBox(2.25, 0.3, 0.9, fabric, 0, 0.26, 0);
    const sofaBack = addBox(2.25, 0.82, 0.2, fabric, 0, 0.74, -0.36);
    sofaBack.rotation.x = -0.08;
    for (const x of [-1.08, 1.08]) {
      const armrest = mesh(new THREE.CapsuleGeometry(0.16, 0.46, 6, 14), fabric);
      armrest.rotation.x = Math.PI / 2;
      armrest.position.set(x, 0.58, 0.02);
      root.add(armrest);
    }
    for (const x of [-0.54, 0.54]) {
      addBox(1.0, 0.17, 0.7, fabric, x, 0.5, 0.04);
      const cushion = addBox(0.96, 0.46, 0.17, fabric, x, 0.8, -0.26);
      cushion.rotation.x = -0.16;
    }
    for (const x of [-0.9, 0.9]) {
      for (const z of [-0.3, 0.3]) {
        const leg = addCylinder(0.035, 0.055, 0.14, darkWood, x, 0.07, z, 10);
        leg.rotation.z = x > 0 ? -0.1 : 0.1;
      }
    }
  } else if (kind === 'bookshelf') {
    for (const x of [-0.72, 0.72]) addBox(0.1, 2.0, 0.38, darkWood, x, 1, 0);
    for (const y of [0.05, 0.5, 0.96, 1.42, 1.88]) addBox(1.55, 0.08, 0.4, darkWood, 0, y, 0);
    addBox(1.49, 1.98, 0.03, darkWood, 0, 1, -0.17);
    addBox(1.66, 0.06, 0.44, darkWood, 0, 2.03, 0);
    for (const y of [0.3, 0.72, 1.18, 1.65]) {
      for (let index = 0; index < 7; index += 1) {
        const bookMaterial = index % 3 === 0 ? leather : index % 3 === 1 ? fabric : paper;
        addBox(0.12 + (index % 2) * 0.04, 0.32, 0.24, bookMaterial, -0.56 + index * 0.18, y, 0.04);
      }
    }
  } else if (kind === 'cabinet') {
    addBox(0.9, 1.65, 0.54, texturedMaterial('metal', 0x6A7073, 0.48, 0.5), 0, 0.825, 0);
    for (const y of [0.36, 0.82, 1.28]) addBox(0.94, 0.025, 0.58, darkPlastic, 0, y, 0);
    for (const y of [0.59, 1.05, 1.5]) {
      for (const x of [-0.19, 0.19]) addBox(0.04, 0.11, 0.04, metal, x, y, 0.3);
    }
  } else if (kind === 'lantern') {
    const base = mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.09, 20), blackMetal);
    const glass = mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.32, 20), material(0xFFC56E, 0.16, 0, 0xFF9F3C));
    glass.position.y = 0.21;
    const top = mesh(new THREE.CylinderGeometry(0.12, 0.2, 0.09, 20), blackMetal);
    top.position.y = 0.42;
    const handle = mesh(new THREE.TorusGeometry(0.15, 0.015, 8, 24, Math.PI), blackMetal);
    handle.position.y = 0.5;
    const light = new THREE.PointLight(0xFFAA5A, 9, 6, 1.8);
    light.position.y = 0.28;
    light.castShadow = true;
    root.add(base, glass, top, handle, light);
  } else if (kind === 'streetlight') {
    const pole = mesh(new THREE.CylinderGeometry(0.045, 0.07, 3.7, 12), metal);
    pole.position.y = 1.85;
    const arm = mesh(new THREE.BoxGeometry(0.75, 0.06, 0.06), metal);
    arm.position.set(0.33, 3.65, 0);
    const head = mesh(new THREE.CylinderGeometry(0.15, 0.23, 0.16, 16), blackMetal);
    head.position.set(0.69, 3.58, 0);
    const light = new THREE.PointLight(0xFFD19A, 16, 9, 1.7);
    light.position.set(0.69, 3.42, 0);
    light.castShadow = true;
    root.add(pole, arm, head, light);
  } else if (kind === 'doorframe') {
    const left = mesh(new THREE.BoxGeometry(0.16, 2.5, 0.22), darkWood);
    left.position.set(-0.75, 1.25, 0);
    const right = left.clone();
    right.position.x = 0.75;
    const top = mesh(new THREE.BoxGeometry(1.66, 0.18, 0.22), darkWood);
    top.position.y = 2.35;
    root.add(left, right, top);
  } else if (kind === 'suitcase') {
    const body = mesh(new THREE.BoxGeometry(0.9, 0.58, 0.34), leather);
    body.position.y = 0.3;
    const handle = mesh(new THREE.TorusGeometry(0.18, 0.025, 8, 24, Math.PI), blackMetal);
    handle.position.set(0, 0.64, 0);
    root.add(body, handle);
    for (const x of [-0.22, 0.22]) {
      const latch = mesh(new THREE.BoxGeometry(0.08, 0.1, 0.025), metal);
      latch.position.set(x, 0.4, 0.183);
      root.add(latch);
    }
  } else if (kind === 'whiteboard') {
    addBox(1.9, 1.1, 0.07, paper, 0, 1.15, 0);
    addBox(1.98, 0.06, 0.1, metal, 0, 1.74, 0);
    addBox(1.98, 0.06, 0.1, metal, 0, 0.57, 0);
    for (const x of [-0.78, 0.78]) {
      root.add(tubeBetween(new THREE.Vector3(x, 0, 0.12), new THREE.Vector3(x, 1.75, 0), 0.025, metal));
      root.add(tubeBetween(new THREE.Vector3(x, 0.02, 0.12), new THREE.Vector3(x, 0.02, 0.48), 0.025, metal));
    }
    addBox(0.32, 0.05, 0.1, darkPlastic, 0.6, 0.6, 0.09);
  } else if (kind === 'mug') {
    const outerWall = mesh(new THREE.CylinderGeometry(0.13, 0.12, 0.28, 32, 1, true), ceramic);
    outerWall.position.y = 0.14;
    root.add(outerWall);
    const innerWall = mesh(
      new THREE.CylinderGeometry(0.116, 0.108, 0.255, 32, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0xA59B8D,
        roughness: 0.5,
        metalness: 0,
        side: THREE.BackSide,
      }),
    );
    innerWall.position.y = 0.145;
    root.add(innerWall);
    addCylinder(0.12, 0.12, 0.018, ceramic, 0, 0.009, 0, 32);
    const coffee = addCylinder(0.108, 0.108, 0.008, material(0x3A2014, 0.3, 0, 0x120602), 0, 0.235, 0, 28);
    coffee.userData.part = 'coffee';
    const rim = mesh(new THREE.TorusGeometry(0.118, 0.011, 10, 40), ceramic);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.279;
    root.add(rim);
    const handle = mesh(new THREE.TorusGeometry(0.084, 0.018, 10, 28, Math.PI * 1.45), ceramic);
    handle.rotation.z = -Math.PI * 0.72;
    handle.position.set(0.118, 0.16, 0);
    root.add(handle);
  } else if (kind === 'bottle') {
    addCylinder(0.1, 0.12, 0.48, glassMaterial(0x89B6C4, 0.58), 0, 0.25, 0, 24);
    addCylinder(0.07, 0.08, 0.12, plastic, 0, 0.56, 0, 20);
    addBox(0.19, 0.16, 0.012, paper, 0, 0.26, 0.1);
  } else if (kind === 'book-stack') {
    const coverColors = [0x435C73, 0x6B3C34, 0x3D5A49, 0x6B5630];
    for (const [index, width] of [0.52, 0.46, 0.49, 0.4].entries()) {
      const y = 0.04 + index * 0.075;
      const x = (index % 2) * 0.035;
      const cover = texturedMaterial('book-cover', coverColors[index], 0.66, 0.01, 1, 1);
      const pieces = [
        addBox(width * 0.94, 0.052, 0.32, paper, x, y, 0),
        addBox(width, 0.012, 0.34, cover, x, y + 0.032, 0),
        addBox(width, 0.012, 0.34, cover, x, y - 0.032, 0),
        addBox(0.025, 0.075, 0.34, cover, x - width / 2 + 0.012, y, 0),
      ];
      for (const piece of pieces) piece.rotation.y = (index - 1.5) * 0.04;
    }
  } else if (kind === 'phone') {
    const body = addBox(0.22, 0.44, 0.025, darkPlastic, 0, 0.22, 0);
    body.rotation.x = -0.08;
    const display = addBox(0.19, 0.37, 0.006, screen, 0, 0.22, 0.016);
    display.rotation.x = -0.08;
    addBox(0.035, 0.008, 0.008, darkPlastic, 0, 0.42, 0.014);
  } else if (kind === 'umbrella') {
    const canopy = mesh(new THREE.ConeGeometry(0.72, 0.38, 12, 1, true), texturedMaterial('fabric', 0x3D4A52, 0.86, 0, 3, 2));
    canopy.position.y = 1.08;
    root.add(canopy);
    addCylinder(0.018, 0.018, 1.05, metal, 0, 0.55, 0, 10);
    const handle = mesh(new THREE.TorusGeometry(0.1, 0.018, 8, 20, Math.PI), darkWood);
    handle.position.set(0.08, 0.08, 0);
    handle.rotation.z = Math.PI / 2;
    root.add(handle);
  } else if (kind === 'laptop') {
    addBox(0.82, 0.045, 0.56, metal, 0, 0.024, 0);
    addBox(0.72, 0.018, 0.34, darkPlastic, 0, 0.05, -0.04);
    const lid = new THREE.Group();
    const lidBody = mesh(new THREE.BoxGeometry(0.82, 0.5, 0.035), metal);
    const lidScreen = mesh(new THREE.BoxGeometry(0.76, 0.43, 0.006), screen);
    lidBody.position.y = 0.25;
    lidScreen.position.set(0, 0.25, -0.021);
    lid.add(lidBody, lidScreen);
    lid.position.set(0, 0.045, -0.26);
    lid.rotation.x = -0.16;
    root.add(lid);
  } else if (kind === 'monitor') {
    addBox(1.08, 0.62, 0.045, darkPlastic, 0, 0.92, 0);
    addBox(1.0, 0.54, 0.008, screen, 0, 0.92, 0.028);
    addBox(0.09, 0.34, 0.08, metal, 0, 0.38, -0.08);
    addBox(0.46, 0.045, 0.3, metal, 0, 0.2, -0.03);
  } else if (kind === 'keyboard') {
    addBox(0.72, 0.035, 0.28, darkPlastic, 0, 0.02, 0);
    for (let row = 0; row < 4; row += 1) {
      for (let col = 0; col < 12; col += 1) {
        addBox(0.038, 0.014, 0.04, material(0x363E43, 0.6, 0.01), -0.29 + col * 0.052, 0.046, -0.075 + row * 0.05);
      }
    }
    addBox(0.24, 0.014, 0.045, material(0x363E43, 0.6, 0.01), 0, 0.046, 0.095);
  } else if (kind === 'printer') {
    addBox(0.78, 0.52, 0.62, texturedMaterial('metal', 0x7A8083, 0.5, 0.25), 0, 0.27, 0);
    addBox(0.7, 0.04, 0.52, darkPlastic, 0, 0.55, 0);
    addBox(0.42, 0.035, 0.3, paper, 0, 0.58, 0.08);
    addBox(0.5, 0.07, 0.34, darkPlastic, 0, 0.08, 0.47);
    addBox(0.3, 0.08, 0.02, screen, 0, 0.46, 0.318);
    addBox(0.42, 0.02, 0.3, paper, 0, 0.15, 0.46);
  } else if (kind === 'water-cooler') {
    addBox(0.56, 0.9, 0.5, plastic, 0, 0.45, 0);
    addCylinder(0.22, 0.25, 0.62, glassMaterial(0x76B8D0, 0.42), 0, 1.2, 0, 24);
    addCylinder(0.12, 0.12, 0.16, plastic, 0, 1.58, 0, 20);
    for (const x of [-0.13, 0.13]) addBox(0.07, 0.08, 0.08, x < 0 ? material(0x3E98C7, 0.45, 0.1) : material(0xC9563E, 0.45, 0.1), x, 0.55, 0.27);
    addBox(0.3, 0.2, 0.02, screen, 0, 0.8, 0.26);
  } else if (kind === 'bicycle') {
    for (const z of [-0.72, 0.72]) {
      const wheel = mesh(new THREE.TorusGeometry(0.38, 0.035, 10, 30), rubber);
      wheel.rotation.y = Math.PI / 2;
      wheel.position.set(0, 0.4, z);
      root.add(wheel);
      for (let spoke = 0; spoke < 8; spoke += 1) {
        const angle = spoke * Math.PI / 4;
        root.add(tubeBetween(
          new THREE.Vector3(0, 0.4, z),
          new THREE.Vector3(0, 0.4 + Math.sin(angle) * 0.34, z + Math.cos(angle) * 0.34),
          0.006,
          metal,
        ));
      }
    }
    const points = [
      new THREE.Vector3(0, 0.4, 0.72),
      new THREE.Vector3(0, 0.68, 0.2),
      new THREE.Vector3(0, 0.4, -0.72),
      new THREE.Vector3(0, 0.78, -0.05),
      new THREE.Vector3(0, 0.4, 0.72),
    ];
    for (let index = 0; index < points.length - 1; index += 1) {
      root.add(tubeBetween(points[index], points[index + 1], 0.022, texturedMaterial('metal', 0x58768A, 0.4, 0.56)));
    }
    root.add(tubeBetween(new THREE.Vector3(0, 0.78, -0.05), new THREE.Vector3(0, 0.86, 0.16), 0.018, metal));
    addBox(0.4, 0.05, 0.12, leather, 0, 0.88, -0.02);
  } else if (kind === 'sedan') {
    addBox(1.78, 0.46, 3.8, carPaint, 0, 0.55, 0);
    addBox(1.6, 0.22, 1.2, carPaint, 0, 0.92, 1.18);
    addBox(1.58, 0.72, 1.75, glass, 0, 1.08, -0.18);
    addBox(1.62, 0.16, 1.5, carPaint, 0, 1.48, -0.18);
    addWheels(1.82, 1.28, 0.34, 0.94);
    for (const x of [-0.58, 0.58]) {
      addBox(0.34, 0.12, 0.035, warmEmission, x, 0.63, 1.92);
    }
    addBox(0.72, 0.18, 0.03, darkPlastic, 0, 0.42, 1.92);
    addBox(0.42, 0.1, 0.02, paper, 0, 0.42, 1.94);
    for (const x of [-0.8, 0.8]) addBox(0.1, 0.12, 0.24, darkPlastic, x, 0.96, 0.52);
  } else if (kind === 'van') {
    addBox(2.0, 1.55, 4.9, texturedMaterial('metal', 0x7D8487, 0.48, 0.35, 2, 3), 0, 1.08, 0);
    addBox(1.94, 0.85, 1.4, carPaint, 0, 0.94, 2.0);
    addBox(1.78, 0.58, 0.04, glass, 0, 1.3, 2.72);
    addBox(1.36, 0.08, 4.35, physicalMaterial(0xD5D8D7, 0.62, 0.12), 0, 1.92, -0.2);
    addWheels(2.02, 1.62, 0.4, 1.01);
    for (const x of [-0.68, 0.68]) addBox(0.4, 0.16, 0.035, warmEmission, x, 0.76, 2.78);
    addBox(1.2, 0.06, 0.02, darkPlastic, 0, 0.55, 2.72);
  } else if (kind === 'bus') {
    addBox(2.35, 2.3, 6.2, texturedMaterial('metal', 0x6F5C3C, 0.58, 0.25, 3, 2), 0, 1.42, 0);
    addBox(2.16, 0.86, 5.4, glass, 0, 2.1, 0);
    addBox(2.42, 0.12, 6.4, physicalMaterial(0xA8A79B, 0.62, 0.12), 0, 2.63, 0);
    for (const z of [-2.6, -0.9, 0.9, 2.6]) {
      for (const x of [-1.17, 1.17]) addBox(0.06, 0.82, 1.15, glass, x, 1.86, z);
    }
    addWheels(2.38, 1.9, 0.46, 1.18);
    addBox(1.45, 0.22, 0.03, screen, 0, 2.45, 3.12);
    for (const x of [-0.7, 0.7]) addBox(0.42, 0.19, 0.03, warmEmission, x, 0.62, 3.12);
    addBox(2.0, 0.46, 0.03, glass, 0, 1.58, 3.11);
  } else if (kind === 'floor-panel') {
    addBox(1, 0.08, 1, floorTile, 0, 0.04, 0);
  } else if (kind === 'wall-panel') {
    addBox(1, 2.8, 0.12, plaster, 0, 1.4, 0);
    addBox(1.04, 0.12, 0.16, darkWood, 0, 0.06, 0.02);
    addBox(1.04, 0.05, 0.15, darkWood, 0, 2.775, 0.01);
  } else if (kind === 'half-wall') {
    addBox(1, 1.35, 0.12, plaster, 0, 0.675, 0);
    addBox(1.04, 0.1, 0.16, darkWood, 0, 0.05, 0.02);
    addBox(1.06, 0.06, 0.18, darkWood, 0, 1.38, 0);
  } else if (kind === 'window-panel') {
    addBox(1, 0.82, 0.12, plaster, 0, 0.41, 0);
    addBox(1, 0.28, 0.12, plaster, 0, 2.66, 0);
    for (const x of [-0.44, 0.44]) addBox(0.12, 1.7, 0.12, plaster, x, 1.67, 0);
    addBox(0.84, 0.06, 0.14, darkWood, 0, 0.92, 0.01);
    addBox(0.84, 0.06, 0.14, darkWood, 0, 2.4, 0.01);
    for (const x of [-0.38, 0.38]) addBox(0.07, 1.54, 0.14, darkWood, x, 1.66, 0.01);
    addBox(0.76, 1.42, 0.02, glass, 0, 1.66, 0);
    addBox(0.05, 1.42, 0.05, darkWood, 0, 1.66, 0.02);
    addBox(1.04, 0.05, 0.22, darkWood, 0, 0.87, 0.03);
  } else if (kind === 'doorway-panel') {
    for (const x of [-0.38, 0.38]) addBox(0.24, 2.45, 0.12, plaster, x, 1.225, 0);
    addBox(1, 0.35, 0.12, plaster, 0, 2.625, 0);
    addBox(1.06, 0.08, 0.2, darkWood, 0, 2.42, 0.02);
  } else if (kind === 'roof-panel') {
    addBox(1.05, 0.1, 1.05, roofTile, 0, 0.05, 0);
  } else if (kind === 'stairs') {
    for (let index = 0; index < 6; index += 1) {
      addBox(1, 0.16 * (index + 1), 0.25, plaster, 0, 0.08 * (index + 1), -0.625 + index * 0.25);
    }
    for (const x of [-0.48, 0.48]) addBox(0.06, 0.98, 1.55, darkWood, x, 0.49, 0);
    for (const x of [-0.48, 0.48]) {
      root.add(tubeBetween(new THREE.Vector3(x, 0.9, -0.6), new THREE.Vector3(x, 1.72, 0.63), 0.032, darkWood));
      for (let index = 0; index < 4; index += 1) {
        const z = -0.45 + index * 0.34;
        const y = 0.9 + ((z + 0.6) / 1.25) * 0.8;
        root.add(tubeBetween(new THREE.Vector3(x, y - 0.72, z), new THREE.Vector3(x, y, z), 0.02, darkWood));
      }
    }
  } else if (kind === 'tree') {
    // 收分树干 + 两根分枝 + 五球层叠树冠，顶点抖动打破几何球感。
    addCylinder(0.1, 0.21, 2.4, bark, 0, 1.2, 0, 10);
    root.add(tubeBetween(new THREE.Vector3(0.04, 1.5, 0), new THREE.Vector3(0.44, 2.1, 0.12), 0.06, bark));
    root.add(tubeBetween(new THREE.Vector3(-0.03, 1.75, 0), new THREE.Vector3(-0.4, 2.35, -0.14), 0.05, bark));
    const canopySpecs: Array<[number, number, number, number, THREE.Material]> = [
      [0, 2.78, 0, 0.95, leaves],
      [0.55, 2.42, 0.16, 0.62, leavesWarm],
      [-0.52, 2.5, -0.2, 0.64, leavesDark],
      [0.12, 3.34, -0.12, 0.56, leavesDark],
      [-0.18, 2.95, 0.42, 0.5, leavesWarm],
    ];
    let canopySeed = 3;
    for (const [x, y, z, scale, leafMaterial] of canopySpecs) {
      const blob = mesh(jitterGeometry(new THREE.IcosahedronGeometry(Number(scale), 1), 0.16, canopySeed), leafMaterial);
      canopySeed += 11;
      blob.position.set(Number(x), Number(y), Number(z));
      root.add(blob);
    }
  } else if (kind === 'bush') {
    const bushSpecs: Array<[number, number, number, number, THREE.Material]> = [
      [-0.25, 0.36, 0, 0.42, leaves],
      [0.24, 0.4, 0.08, 0.48, leavesDark],
      [0, 0.52, -0.18, 0.4, leavesWarm],
      [-0.05, 0.3, 0.22, 0.34, leavesDark],
    ];
    let bushSeed = 17;
    for (const [x, y, z, scale, leafMaterial] of bushSpecs) {
      const blob = mesh(jitterGeometry(new THREE.IcosahedronGeometry(Number(scale), 1), 0.1, bushSeed), leafMaterial);
      bushSeed += 7;
      blob.position.set(Number(x), Number(y), Number(z));
      root.add(blob);
    }
  } else if (kind === 'flower-bed') {
    for (let index = 0; index < 8; index += 1) {
      const angle = index * 2.4;
      const radius = 0.12 + (index % 3) * 0.12;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      addCylinder(0.012, 0.014, 0.24 + (index % 2) * 0.08, flowerLeaf, x, 0.16, z, 6);
      const petal = mesh(
        new THREE.SphereGeometry(0.055, 10, 8),
        material([0xD9B44A, 0xB96078, 0xD7D1C4][index % 3], 0.58, 0),
      );
      petal.position.set(x, 0.3 + (index % 2) * 0.08, z);
      root.add(petal);
    }
  } else if (kind === 'grass-patch') {
    for (let index = 0; index < 14; index += 1) {
      const angle = index * 2.399;
      const radius = 0.06 + (index % 4) * 0.065;
      const blade = mesh(new THREE.ConeGeometry(0.018, 0.2 + (index % 3) * 0.08, 4), flowerLeaf);
      blade.position.set(Math.cos(angle) * radius, 0.1, Math.sin(angle) * radius);
      blade.rotation.z = Math.cos(angle) * 0.22;
      blade.rotation.x = Math.sin(angle) * 0.16;
      root.add(blade);
    }
  } else if (kind === 'rock') {
    const rock = mesh(
      jitterGeometry(new THREE.DodecahedronGeometry(0.42, 1), 0.14, 29),
      texturedMaterial('concrete', 0x64615D, 0.95, 0),
    );
    rock.position.y = 0.3;
    rock.scale.set(1, 0.68, 0.82);
    root.add(rock);
  } else if (kind === 'plaza-panel') {
    addBox(2, 0.05, 2, plazaTile, 0, 0.025, 0);
  } else if (kind === 'road-panel') {
    addBox(2, 0.045, 2, roadSurface, 0, 0.0225, 0);
  } else if (kind === 'crosswalk') {
    addBox(2, 0.045, 2, roadSurface, 0, 0.0225, 0);
    const stripe = material(0xE4E1D7, 0.72, 0);
    for (const x of [-0.72, -0.36, 0, 0.36, 0.72]) addBox(0.18, 0.012, 1.78, stripe, x, 0.052, 0);
  } else if (kind === 'apartment-building') {
    // 立面：分户线 + 内凹窗框 + 十字窗棂 + 窗台 + 阳台/雨棚 + 屋顶女儿墙 + 空调外机。
    addBox(4, 5.8, 4, plasterWarm, 0, 2.9, 0);
    for (const y of [1.8, 3.0, 4.2]) addBox(4.08, 0.1, 4.08, plasterTrim, 0, y, 0);
    addBox(4.3, 0.3, 4.3, roofTile, 0, 5.9, 0);
    addBox(3.7, 0.14, 3.7, roofTile, 0, 6.08, 0);
    for (const [floorIndex, y] of [1.15, 2.35, 3.55, 4.75].entries()) {
      for (const x of [-1.2, 0, 1.2]) {
        addBox(0.84, 0.84, 0.1, windowFrame, x, y, 2.0);
        addBox(0.7, 0.7, 0.06, glass, x, y, 2.05);
        addBox(0.06, 0.7, 0.03, windowFrame, x, y, 2.08);
        addBox(0.7, 0.06, 0.03, windowFrame, x, y, 2.08);
        addBox(0.94, 0.06, 0.16, plasterTrim, x, y - 0.47, 2.06);
        if (floorIndex % 2 === 1) {
          addBox(0.92, 0.06, 0.44, plasterTrim, x, y - 0.62, 2.24);
          addBox(0.92, 0.44, 0.03, windowFrame, x, y - 0.4, 2.44);
          addBox(0.03, 0.44, 0.44, windowFrame, x - 0.45, y - 0.4, 2.23);
          addBox(0.03, 0.44, 0.44, windowFrame, x + 0.45, y - 0.4, 2.23);
        }
      }
    }
    const acUnit = texturedMaterial('metal', 0x9AA1A5, 0.55, 0.45, 2, 2);
    for (const [x, y] of [[-1.55, 2.0], [1.55, 3.2], [1.55, 1.2]] as Array<[number, number]>) {
      addBox(0.34, 0.28, 0.26, acUnit, x, y, 2.12);
    }
    addBox(0.85, 1.75, 0.08, darkWood, 0, 0.875, 2.06);
    addBox(1.3, 0.08, 0.62, darkPlastic, 0, 1.86, 2.34);
    for (const x of [-0.55, 0.55]) {
      root.add(tubeBetween(new THREE.Vector3(x, 0, 2.58), new THREE.Vector3(x, 1.84, 2.58), 0.03, metal));
    }
    addBox(1.12, 0.12, 0.38, darkPlastic, 0, 0.08, 2.22);
  } else if (kind === 'school-building') {
    // 教学楼：暖色立面 + 檐口 + 分层窗 + 门厅雨棚 + 墙裙 + 走廊灯。
    addBox(8, 3.8, 4.2, plasterWarm, 0, 1.9, 0);
    addBox(8.35, 0.2, 4.42, roofTile, 0, 3.86, 0);
    addBox(8.12, 0.12, 4.32, plasterTrim, 0, 3.66, 0);
    addBox(8.04, 0.5, 0.08, plasterTrim, 0, 0.25, 2.12);
    for (const y of [1.1, 2.35, 3.2]) {
      for (const x of [-3.2, -2.1, -1, 1, 2.1, 3.2]) {
        addBox(0.8, 0.8, 0.08, windowFrame, x, y, 2.1);
        addBox(0.68, 0.68, 0.04, glass, x, y, 2.14);
        addBox(0.86, 0.06, 0.14, plasterTrim, x, y - 0.45, 2.14);
      }
    }
    addBox(1.35, 2.15, 0.1, glass, 0, 1.08, 2.15);
    addBox(1.55, 0.1, 0.08, darkWood, 0, 2.18, 2.15);
    addBox(2.2, 0.12, 1.0, darkPlastic, 0, 2.4, 2.6);
    for (const x of [-0.9, 0.9]) {
      root.add(tubeBetween(new THREE.Vector3(x, 0, 3.02), new THREE.Vector3(x, 2.36, 3.02), 0.035, metal));
    }
    for (const x of [-3.7, -2.5, -1.3, 1.3, 2.5, 3.7]) {
      addBox(0.4, 0.055, 0.16, warmEmission, x, 0.62, 2.2);
    }
  } else if (kind === 'neon-sign') {
    // 竖式霓虹招牌：金属背板 + neon 贴图发光面 + 挑臂支架，bloom 下整块发光。
    addBox(0.62, 1.56, 0.06, blackMetal, 0, 1.08, 0);
    addBox(0.54, 1.48, 0.02, texturedMaterial('neon', 0xFF5E7E, 0.4, 0.05, 1, 1), 0, 1.08, 0.035);
    addBox(0.56, 0.05, 0.14, metal, 0, 1.9, -0.05);
    addBox(0.05, 0.05, 0.3, metal, 0, 1.9, -0.16);
  } else if (kind === 'blackboard') {
    // 移动黑板：木框 + 墨绿板面 + 粉笔槽 + 板书 + A 形支架。
    addBox(2.5, 1.3, 0.06, darkWood, 0, 1.5, 0);
    addBox(2.32, 1.12, 0.03, material(0x2C4A3C, 0.88, 0.02), 0, 1.5, 0.04);
    for (const [x, y, w] of [[-0.55, 1.62, 0.5], [0.2, 1.4, 0.9], [-0.3, 1.18, 0.7]] as Array<[number, number, number]>) {
      addBox(w, 0.045, 0.006, material(0xE8E4D8, 0.85, 0), x, y, 0.062);
    }
    addBox(2.2, 0.05, 0.12, darkWood, 0, 0.88, 0.07);
    addBox(0.09, 0.03, 0.05, material(0xF2EFE6, 0.9, 0), -0.6, 0.92, 0.08);
    for (const x of [-0.95, 0.95]) {
      root.add(tubeBetween(new THREE.Vector3(x, 0, -0.1), new THREE.Vector3(x, 2.05, 0.02), 0.04, darkWood));
      root.add(tubeBetween(new THREE.Vector3(x, 0, 0.18), new THREE.Vector3(x, 2.05, 0.02), 0.04, darkWood));
    }
  } else if (kind === 'traffic-light') {
    // 信号灯：立杆 + 三灯位遮光罩，红灯点亮（emissive 强度供 bloom 拾取）。
    addCylinder(0.05, 0.08, 3.1, metal, 0, 1.55, 0, 12);
    addBox(0.34, 0.98, 0.24, blackMetal, 0, 2.95, 0.1);
    const lampSpecs: Array<[number, number, number]> = [
      [0x330B08, 0xFF3B30, 2.8],
      [0x2E2206, 0xFFB020, 0.35],
      [0x08240E, 0x34D860, 0.3],
    ];
    for (const [index, [body, glow, intensity]] of lampSpecs.entries()) {
      const lamp = mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.05, 16), emissiveMaterial(body, glow, intensity));
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set(0, 3.24 - index * 0.3, 0.235);
      root.add(lamp);
      const visor = mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.1, 16, 1, true), blackMetal);
      visor.rotation.x = Math.PI / 2 + 0.35;
      visor.position.set(0, 3.24 - index * 0.3, 0.27);
      root.add(visor);
    }
  } else if (kind === 'tv-stand') {
    // 电视柜 + 平板电视：柜体抽屉线 + 电视机身/屏幕/底座。
    addBox(1.6, 0.42, 0.42, darkWood, 0, 0.24, 0);
    for (const x of [-0.4, 0.4]) addBox(0.76, 0.02, 0.44, blackMetal, x, 0.45, 0);
    for (const x of [-0.72, 0.72]) addBox(0.08, 0.06, 0.4, blackMetal, x, 0.03, 0);
    addBox(1.3, 0.76, 0.05, darkPlastic, 0, 1.12, 0);
    addBox(1.22, 0.68, 0.012, screen, 0, 1.12, 0.032);
    addBox(0.3, 0.05, 0.22, blackMetal, 0, 0.475, 0);
    addBox(0.09, 0.2, 0.06, blackMetal, 0, 0.6, 0);
  } else if (kind === 'fountain') {
    addCylinder(1.25, 1.35, 0.34, plaster, 0, 0.17, 0, 40);
    const water = addCylinder(1.08, 1.08, 0.035, glassMaterial(0x5BA6BE, 0.48), 0, 0.35, 0, 40);
    water.userData.part = 'water';
    addCylinder(0.18, 0.24, 0.82, plaster, 0, 0.75, 0, 24);
    addCylinder(0.58, 0.42, 0.12, plaster, 0, 1.16, 0, 30);
    addCylinder(0.05, 0.08, 0.48, glassMaterial(0x83C9DA, 0.34), 0, 1.36, 0, 16);
  } else if (kind === 'barrel') {
    const barrel = mesh(new THREE.CylinderGeometry(0.38, 0.42, 0.9, 24), material(0x303A3E, 0.52, 0.66));
    barrel.position.y = 0.45;
    root.add(barrel);
    for (const y of [0.18, 0.45, 0.72]) {
      const band = mesh(new THREE.TorusGeometry(0.405, 0.02, 6, 28), blackMetal);
      band.rotation.x = Math.PI / 2;
      band.position.y = y;
      root.add(band);
    }
  } else if (kind === 'house') {
    // 民居小屋：坡屋顶 + 山墙 + 烟囱 + 门窗 + 台基。
    addBox(3.1, 0.15, 2.5, stoneGray, 0, 0.075, 0);
    addBox(3, 2.1, 2.4, plasterWarm, 0, 1.2, 0);
    const roofL = addBox(3.5, 0.12, 1.9, roofTile, 0, 2.72, -0.6);
    roofL.rotation.x = -0.62;
    const roofR = addBox(3.5, 0.12, 1.9, roofTile, 0, 2.72, 0.6);
    roofR.rotation.x = 0.62;
    addBox(3.55, 0.1, 0.16, darkWood, 0, 3.06, 0);
    for (const x of [-1.44, 1.44]) {
      const gable = mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.12, 3, 1, false, Math.PI / 2), plasterWarm);
      gable.rotation.z = Math.PI / 2;
      gable.position.set(x, 2.6, 0);
      root.add(gable);
    }
    addBox(0.8, 1.6, 0.08, darkWood, 0, 1.0, 1.21);
    addBox(0.9, 0.1, 0.14, darkWood, 0, 0.25, 1.22);
    for (const x of [-1.0, 1.0]) {
      addBox(0.72, 0.72, 0.06, windowFrame, x, 1.75, 1.21);
      addBox(0.6, 0.6, 0.04, glass, x, 1.75, 1.24);
      addBox(0.05, 0.6, 0.03, windowFrame, x, 1.75, 1.26);
      addBox(0.76, 0.07, 0.14, darkWood, x, 1.36, 1.23);
    }
    addBox(0.3, 0.72, 0.3, brickRed, 1.05, 2.95, -0.55);
    addBox(0.36, 0.08, 0.36, stoneDark, 1.05, 3.33, -0.55);
  } else if (kind === 'pavilion') {
    // 中式凉亭：石台 + 六柱 + 双层攒尖顶 + 飞檐翘角 + 宝顶。
    addCylinder(1.5, 1.62, 0.3, stoneGray, 0, 0.15, 0, 24);
    addCylinder(1.28, 1.28, 0.06, stoneDark, 0, 0.33, 0, 24);
    for (let index = 0; index < 6; index += 1) {
      const angle = index * Math.PI / 3;
      addCylinder(0.075, 0.085, 2.1, redWood, Math.cos(angle) * 1.05, 1.4, Math.sin(angle) * 1.05, 12);
    }
    const beam = mesh(new THREE.TorusGeometry(1.05, 0.05, 8, 30), redWood);
    beam.rotation.x = Math.PI / 2;
    beam.position.y = 2.42;
    root.add(beam);
    const eave = mesh(new THREE.CylinderGeometry(0.32, 1.95, 0.72, 6, 1, false, Math.PI / 2), roofTile);
    eave.position.y = 2.85;
    root.add(eave);
    for (let index = 0; index < 6; index += 1) {
      const angle = index * Math.PI / 3 + Math.PI / 6;
      const tip = addBox(0.34, 0.045, 0.14, roofTile, Math.cos(angle) * 1.78, 2.66, Math.sin(angle) * 1.78);
      tip.rotation.y = -angle;
      tip.rotation.z = 0.5;
    }
    const upperEave = mesh(new THREE.CylinderGeometry(0.2, 1.05, 0.5, 6, 1, false, Math.PI / 2), roofTile);
    upperEave.position.y = 3.5;
    root.add(upperEave);
    addCylinder(0.05, 0.08, 0.22, goldTrim, 0, 3.9, 0, 10);
    const finial = mesh(new THREE.SphereGeometry(0.09, 12, 10), goldTrim);
    finial.position.y = 4.04;
    root.add(finial);
    for (const x of [-0.8, 0.8]) {
      const rail = mesh(new THREE.TorusGeometry(0.9, 0.028, 6, 24, Math.PI * 0.42), redWood);
      rail.position.set(x * 0.9, 1.15, 0);
      rail.rotation.y = x > 0 ? Math.PI / 2 : -Math.PI / 2;
      root.add(rail);
    }
  } else if (kind === 'hall') {
    // 中式厅堂：台基踏步 + 前廊立柱 + 大殿 + 重檐庑殿顶 + 匾额。
    addBox(6.4, 0.5, 4.4, stoneGray, 0, 0.25, 0);
    addBox(1.8, 0.14, 0.5, stoneDark, 0, 0.07, 2.45);
    addBox(1.8, 0.14, 0.5, stoneDark, 0, 0.21, 2.15);
    addBox(1.8, 0.14, 0.5, stoneDark, 0, 0.35, 1.85);
    addBox(5.6, 2.0, 3.4, plasterWarm, 0, 1.5, 0);
    for (const x of [-2.4, -1.2, 0, 1.2, 2.4]) {
      addCylinder(0.1, 0.115, 2.15, redWood, x, 1.58, 1.72, 12);
      addCylinder(0.1, 0.115, 2.15, redWood, x, 1.58, -1.72, 12);
    }
    addBox(5.5, 0.16, 0.26, redWood, 0, 2.62, 1.72);
    for (const x of [-1.5, 0, 1.5]) addBox(1.3, 1.5, 0.08, darkWood, x, 1.3, 1.72);
    addBox(0.9, 0.34, 0.06, goldTrim, 0, 2.35, 1.78);
    const lowerRoof = mesh(new THREE.CylinderGeometry(0.06, 3.75, 1.15, 4, 1, false, Math.PI / 4), roofTile);
    lowerRoof.scale.set(1.15, 1, 0.78);
    lowerRoof.position.y = 3.15;
    root.add(lowerRoof);
    const upperRoof = mesh(new THREE.CylinderGeometry(0.05, 2.0, 0.9, 4, 1, false, Math.PI / 4), roofTile);
    upperRoof.scale.set(1.12, 1, 0.8);
    upperRoof.position.y = 3.95;
    root.add(upperRoof);
    for (const x of [-1.35, 1.35]) {
      const ornament = mesh(new THREE.SphereGeometry(0.1, 10, 8), goldTrim);
      ornament.position.set(x, 3.32, 0);
      root.add(ornament);
    }
    const ridgeFinial = mesh(new THREE.ConeGeometry(0.14, 0.3, 8), goldTrim);
    ridgeFinial.position.y = 4.55;
    root.add(ridgeFinial);
  } else if (kind === 'west-building') {
    // 欧式古典：主体 + 檐口 + 三角山花 + 四柱门廊 + 台阶。
    addBox(5, 2.6, 3.4, plasterWarm, 0, 1.3, 0);
    addBox(5.3, 0.2, 3.7, plasterTrim, 0, 2.7, 0);
    addBox(4.2, 0.9, 0.3, plasterWarm, 0, 3.25, 1.55);
    const pediment = mesh(new THREE.CylinderGeometry(1.55, 1.55, 5.2, 3, 1, false, Math.PI / 2), plasterWarm);
    pediment.rotation.z = Math.PI / 2;
    pediment.rotation.y = Math.PI / 2;
    pediment.scale.set(1, 1, 0.42);
    pediment.position.set(0, 3.26, 1.55);
    root.add(pediment);
    for (const x of [-1.8, -0.6, 0.6, 1.8]) {
      addCylinder(0.15, 0.175, 2.25, ceramicWhite, x, 1.55, 1.85, 14);
      addBox(0.42, 0.1, 0.42, ceramicWhite, x, 0.45, 1.85);
      addBox(0.4, 0.09, 0.4, ceramicWhite, x, 2.72, 1.85);
    }
    addBox(3.0, 0.12, 0.06, windowFrame, 0, 1.9, 1.62);
    for (const index of [0, 1, 2]) {
      addBox(2.8 - index * 0.24, 0.13, 0.5, stoneGray, 0, 0.065 + index * 0.13, 2.3 - index * 0.18);
    }
  } else if (kind === 'roof-gable') {
    // 1×2 人字屋顶模块：双斜板 + 屋脊 + 山墙封板 + 檐口梁。
    const leftSlope = addBox(2.1, 0.1, 1.2, roofTile, 0, 0.72, -0.3);
    leftSlope.rotation.x = -0.61;
    const rightSlope = addBox(2.1, 0.1, 1.2, roofTile, 0, 0.72, 0.3);
    rightSlope.rotation.x = 0.61;
    addBox(2.15, 0.09, 0.13, darkWood, 0, 1.0, 0);
    for (const x of [-1.02, 1.02]) {
      const gable = mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.09, 3, 1, false, Math.PI / 2), plasterWarm);
      gable.rotation.z = Math.PI / 2;
      gable.position.set(x, 0.42, 0);
      root.add(gable);
    }
    addBox(2.15, 0.08, 1.25, darkWood, 0, 0.12, 0);
  } else if (kind === 'archway') {
    // 中式牌坊：柱础 + 双柱 + 横枋 + 飞檐小顶 + 匾额。
    for (const x of [-1.35, 1.35]) {
      addBox(0.52, 0.3, 0.52, stoneGray, x, 0.15, 0);
      addCylinder(0.12, 0.135, 3.0, redWood, x, 1.65, 0, 12);
    }
    addBox(3.4, 0.16, 0.26, redWood, 0, 2.28, 0);
    addBox(3.4, 0.16, 0.26, redWood, 0, 2.62, 0);
    addBox(3.0, 0.1, 0.9, roofTile, 0, 3.16, 0);
    const topL = addBox(3.0, 0.07, 0.62, roofTile, 0, 3.3, -0.32);
    topL.rotation.x = -0.42;
    const topR = addBox(3.0, 0.07, 0.62, roofTile, 0, 3.3, 0.32);
    topR.rotation.x = 0.42;
    addBox(3.05, 0.08, 0.12, darkWood, 0, 3.62, 0);
    for (const x of [-1.42, 1.42]) {
      const tip = addBox(0.26, 0.05, 0.12, roofTile, x, 3.5, 0.5);
      tip.rotation.z = x > 0 ? -0.5 : 0.5;
      const tip2 = addBox(0.26, 0.05, 0.12, roofTile, x, 3.5, -0.5);
      tip2.rotation.z = x > 0 ? -0.5 : 0.5;
    }
    addBox(0.8, 0.32, 0.06, goldTrim, 0, 2.94, 0.12);
  } else if (kind === 'stone-bridge') {
    // 石拱桥：弧形桥面（分段）+ 半圆拱洞 + 栏杆望柱。
    const span = 3.6;
    const stepCount = 9;
    for (let index = 0; index < stepCount; index += 1) {
      const t = index / (stepCount - 1);
      const x = -span / 2 + t * span;
      const y = 0.32 + Math.sin(t * Math.PI) * 0.62;
      const slope = Math.cos(t * Math.PI) * -0.62 * (Math.PI / span);
      const slab = addBox(span / stepCount + 0.08, 0.12, 1.3, stoneGray, x, y, 0);
      slab.rotation.z = slope;
    }
    const arch = mesh(new THREE.TorusGeometry(0.85, 0.13, 8, 22, Math.PI), stoneDark);
    arch.position.set(0, 0.28, 0);
    root.add(arch);
    for (const z of [-0.62, 0.62]) {
      for (let index = 0; index <= 6; index += 1) {
        const t = index / 6;
        const x = -span / 2 + t * span;
        const y = 0.38 + Math.sin(t * Math.PI) * 0.62 + 0.24;
        addCylinder(0.045, 0.05, 0.18, stoneDark, x, y, z, 8);
      }
      for (let index = 0; index < 6; index += 1) {
        const t0 = index / 6;
        const t1 = (index + 1) / 6;
        const x0 = -span / 2 + t0 * span;
        const x1 = -span / 2 + t1 * span;
        const y0 = 0.38 + Math.sin(t0 * Math.PI) * 0.62 + 0.36;
        const y1 = 0.38 + Math.sin(t1 * Math.PI) * 0.62 + 0.36;
        root.add(tubeBetween(new THREE.Vector3(x0, y0, z), new THREE.Vector3(x1, y1, z), 0.03, stoneDark));
      }
    }
    for (const x of [-2.05, 2.05]) addBox(0.5, 0.1, 1.5, stoneGray, x, 0.05, 0);
  } else if (kind === 'grass-turf') {
    // 草皮：双层色差 + 草叶簇 + 零星小花，可平铺组成草坪/盆地。
    addBox(2, 0.05, 2, material(0x527E42, 0.92, 0), 0, 0.025, 0);
    addBox(1.94, 0.02, 1.94, grassMeadow, 0, 0.058, 0);
    for (let index = 0; index < 14; index += 1) {
      const x = (Math.random() - 0.5) * 1.8;
      const z = (Math.random() - 0.5) * 1.8;
      const blade = mesh(new THREE.ConeGeometry(0.02, 0.14 + (index % 3) * 0.05, 4), grassMeadow);
      blade.position.set(x, 0.09, z);
      blade.rotation.z = (Math.random() - 0.5) * 0.3;
      root.add(blade);
    }
    for (let index = 0; index < 3; index += 1) {
      const flower = mesh(
        new THREE.SphereGeometry(0.032, 8, 6),
        material([0xD9B44A, 0xB96078, 0xD7D1C4][index], 0.6, 0),
      );
      flower.position.set((Math.random() - 0.5) * 1.5, 0.11, (Math.random() - 0.5) * 1.5);
      root.add(flower);
    }
  } else if (kind === 'sakura-tree') {
    // 樱花树：收分树干 + 分枝 + 五球粉色花冠 + 落花点缀。
    addCylinder(0.09, 0.2, 2.1, bark, 0, 1.05, 0, 10);
    root.add(tubeBetween(new THREE.Vector3(0.04, 1.4, 0), new THREE.Vector3(0.42, 1.95, 0.1), 0.055, bark));
    root.add(tubeBetween(new THREE.Vector3(-0.03, 1.6, 0), new THREE.Vector3(-0.38, 2.2, -0.12), 0.05, bark));
    const canopySpecs: Array<[number, number, number, number, THREE.Material]> = [
      [0, 2.6, 0, 0.9, leavesPink],
      [0.5, 2.3, 0.15, 0.6, leavesPinkDeep],
      [-0.48, 2.4, -0.18, 0.62, leavesPinkLight],
      [0.1, 3.1, -0.1, 0.52, leavesPinkDeep],
      [-0.15, 2.75, 0.4, 0.48, leavesPinkLight],
    ];
    let seed = 23;
    for (const [x, y, z, scale, leafMaterial] of canopySpecs) {
      const blob = mesh(jitterGeometry(new THREE.IcosahedronGeometry(Number(scale), 1), 0.15, seed), leafMaterial);
      seed += 13;
      blob.position.set(Number(x), Number(y), Number(z));
      root.add(blob);
    }
    for (let index = 0; index < 5; index += 1) {
      const petal = mesh(new THREE.SphereGeometry(0.035, 6, 5), leavesPinkLight);
      petal.position.set((Math.random() - 0.5) * 1.6, 0.6 + Math.random() * 1.4, (Math.random() - 0.5) * 1.6);
      root.add(petal);
    }
  } else if (kind === 'pine-tree') {
    // 松树：树干 + 四层锥形塔冠。
    addCylinder(0.08, 0.17, 1.2, bark, 0, 0.6, 0, 10);
    const tiers: Array<[number, number, number]> = [
      [0.95, 0.95, 0.72],
      [1.55, 0.75, 0.66],
      [2.1, 0.55, 0.6],
      [2.55, 0.36, 0.5],
    ];
    for (const [y, radius, height] of tiers) {
      const tier = mesh(new THREE.ConeGeometry(radius, height, 8), pineLeaf);
      tier.position.y = y;
      root.add(tier);
    }
  } else if (kind === 'potted-plant') {
    // 观叶盆栽：陶盆 + 土面 + 散生叶冠。
    addCylinder(0.17, 0.13, 0.28, terracotta, 0, 0.14, 0, 16);
    const rim = mesh(new THREE.TorusGeometry(0.165, 0.02, 8, 24), terracotta);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.28;
    root.add(rim);
    addCylinder(0.145, 0.145, 0.03, pondBed, 0, 0.27, 0, 16);
    const stems: Array<[number, number, number]> = [
      [0.08, 0.62, 0.04],
      [-0.09, 0.55, 0.06],
      [0.02, 0.72, -0.06],
      [-0.05, 0.48, -0.08],
    ];
    let plantSeed = 61;
    for (const [x, y, z] of stems) {
      root.add(tubeBetween(new THREE.Vector3(0, 0.26, 0), new THREE.Vector3(x * 0.5, y * 0.7, z * 0.5), 0.012, flowerLeaf));
      const leaf = mesh(jitterGeometry(new THREE.IcosahedronGeometry(0.12, 1), 0.06, plantSeed), leavesWarm);
      plantSeed += 9;
      leaf.position.set(x * 0.55, y * 0.72, z * 0.55);
      root.add(leaf);
    }
  } else if (kind === 'hedge') {
    // 绿篱：矮墙底座 + 连排叶球 + 小花点缀。
    addBox(1.5, 0.2, 0.5, material(0x3E6E3E, 0.92, 0), 0, 0.1, 0);
    let hedgeSeed = 71;
    for (let index = 0; index < 6; index += 1) {
      const blob = mesh(
        jitterGeometry(new THREE.IcosahedronGeometry(0.26 + (index % 2) * 0.05, 1), 0.09, hedgeSeed),
        index % 2 === 0 ? leaves : leavesDark,
      );
      hedgeSeed += 5;
      blob.position.set(-0.6 + index * 0.24, 0.34, (index % 3 - 1) * 0.06);
      root.add(blob);
    }
    for (const x of [-0.45, 0.1, 0.5]) {
      const flower = mesh(new THREE.SphereGeometry(0.03, 6, 5), leavesPink);
      flower.position.set(x, 0.52, 0.05);
      root.add(flower);
    }
  } else if (kind === 'pond') {
    // 荷塘水池：石沿 + 池床 + 水面 + 荷叶荷花。
    addCylinder(1.9, 2.02, 0.24, stoneGray, 0, 0.12, 0, 28);
    addCylinder(1.6, 1.6, 0.1, pondBed, 0, 0.14, 0, 26);
    const water = addCylinder(1.58, 1.58, 0.035, waterSurface, 0, 0.21, 0, 26);
    water.userData.part = 'water';
    const leafSpecs: Array<[number, number, number, number]> = [
      [0.5, 0.34, 0.22, 0.1],
      [-0.55, 0.1, 0.19, -0.12],
      [0.1, -0.5, 0.24, 0.2],
      [-0.25, 0.55, 0.16, 0.06],
      [0.62, -0.28, 0.14, -0.2],
    ];
    for (const [x, z, radius, tilt] of leafSpecs) {
      const leaf = addCylinder(radius, radius, 0.014, lotusLeaf, x, 0.24, z, 14);
      leaf.rotation.z = tilt;
      const notch = addBox(radius * 1.1, 0.02, radius * 0.24, pondBed, x + radius * 0.5, 0.242, z + radius * 0.4);
      notch.rotation.y = Math.atan2(z, x);
    }
    for (const [x, z, height] of [[0.3, 0.1, 0.34], [-0.4, -0.35, 0.28], [0.05, -0.6, 0.24]] as Array<[number, number, number]>) {
      root.add(tubeBetween(new THREE.Vector3(x, 0.22, z), new THREE.Vector3(x + 0.02, 0.22 + height, z), 0.012, lotusLeaf));
      const bud = mesh(new THREE.ConeGeometry(0.055, 0.11, 7), lotusFlower);
      bud.position.set(x + 0.02, 0.26 + height, z);
      root.add(bud);
      const core = mesh(new THREE.SphereGeometry(0.02, 6, 5), goldTrim);
      core.position.set(x + 0.02, 0.3 + height, z);
      root.add(core);
    }
  } else if (kind === 'puddle') {
    // 小水洼：不规则浅水盘 + 湿边。
    const rim = mesh(jitterGeometry(new THREE.CylinderGeometry(0.62, 0.68, 0.012, 18), 0.05, 83), pondBed);
    rim.scale.set(1.25, 1, 0.85);
    rim.position.y = 0.008;
    root.add(rim);
    const water = mesh(jitterGeometry(new THREE.CylinderGeometry(0.56, 0.56, 0.016, 18), 0.045, 91), waterSurface);
    water.scale.set(1.22, 1, 0.82);
    water.position.y = 0.016;
    water.userData.part = 'water';
    root.add(water);
  } else if (kind === 'hill') {
    // 草丘：抖动半球草坡，可组合出起伏地形与盆地。
    const mound = mesh(jitterGeometry(new THREE.SphereGeometry(1.5, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2), 0.22, 41), leavesWarm);
    mound.scale.set(1.3, 0.72, 1.1);
    mound.position.y = 0;
    root.add(mound);
    for (const [x, z, scale] of [[0.5, 0.3, 0.5], [-0.6, -0.2, 0.36]] as Array<[number, number, number]>) {
      const rock = mesh(jitterGeometry(new THREE.DodecahedronGeometry(Number(scale), 0), 0.08, 97), texturedMaterial('concrete', 0x64615D, 0.95, 0));
      rock.position.set(x, Number(scale) * 0.4, z);
      root.add(rock);
    }
  } else if (kind === 'mountain') {
    // 雪顶山峰：岩体双层锥 + 雪帽，可组合山脉。
    const base = mesh(jitterGeometry(new THREE.ConeGeometry(2.6, 3.4, 9, 3), 0.3, 101), texturedMaterial('concrete', 0x64615D, 0.95, 0));
    base.position.y = 1.7;
    root.add(base);
    const mid = mesh(jitterGeometry(new THREE.ConeGeometry(1.6, 2.4, 8, 3), 0.22, 103), texturedMaterial('concrete', 0x5A5650, 0.95, 0));
    mid.position.y = 3.6;
    root.add(mid);
    const snowCap = mesh(jitterGeometry(new THREE.ConeGeometry(0.95, 1.7, 8, 3), 0.16, 107), snowPack);
    snowCap.position.y = 5.0;
    root.add(snowCap);
    const snowTop = mesh(new THREE.ConeGeometry(0.45, 0.9, 7), snowWhite);
    snowTop.position.y = 5.85;
    root.add(snowTop);
  } else if (kind === 'cliff') {
    // 岩壁：抖动岩体 + 顶部平台 + 碎石。
    const wall = mesh(jitterGeometry(new THREE.BoxGeometry(2.4, 2.6, 1.2, 3, 3, 2), 0.26, 53), texturedMaterial('concrete', 0x64615D, 0.95, 0));
    wall.position.y = 1.3;
    root.add(wall);
    addBox(2.5, 0.2, 1.32, stoneGray, 0, 2.7, 0);
    const rubble = mesh(jitterGeometry(new THREE.DodecahedronGeometry(0.3, 0), 0.08, 109), texturedMaterial('concrete', 0x5A5650, 0.95, 0));
    rubble.position.set(0.7, 0.24, 0.8);
    root.add(rubble);
  } else if (kind === 'forest-patch') {
    // 树丛：草皮底 + 5 棵简化树，快速铺出林地。
    addBox(2.6, 0.045, 2.6, material(0x527E42, 0.92, 0), 0, 0.022, 0);
    const treeSpecs: Array<[number, number, number, number]> = [
      [-0.8, -0.5, 1.35, 1.0],
      [0.6, -0.7, 1.1, 0.85],
      [0.85, 0.5, 1.25, 0.9],
      [-0.5, 0.75, 1.0, 0.75],
      [0.05, -0.05, 1.5, 1.1],
    ];
    let forestSeed = 131;
    for (const [x, z, height, scale] of treeSpecs) {
      const trunk = addCylinder(0.06, 0.1, height * 0.55, bark, x, height * 0.275, z, 8);
      trunk.scale.setScalar(scale);
      for (let blobIndex = 0; blobIndex < 3; blobIndex += 1) {
        const blob = mesh(
          jitterGeometry(new THREE.IcosahedronGeometry(0.3 - blobIndex * 0.05, 1), 0.08, forestSeed),
          blobIndex % 2 === 0 ? leaves : leavesDark,
        );
        forestSeed += 7;
        blob.scale.setScalar(scale);
        blob.position.set(x, height * 0.62 + blobIndex * height * 0.16, z);
        root.add(blob);
      }
    }
  } else if (kind === 'water-panel') {
    // 水域板块：池床 + 半透明水面，可平铺出河流、湖泊与海面。
    addBox(2, 0.05, 2, pondBed, 0, 0.025, 0);
    const water = addBox(1.96, 0.02, 1.96, waterSurface, 0, 0.055, 0);
    water.userData.part = 'water';
    water.receiveShadow = true;
  } else if (kind === 'cat') {
    // 橘猫（坐姿）：身体 + 头 + 耳 + 前腿 + 卷尾。
    const body = mesh(new THREE.CapsuleGeometry(0.11, 0.14, 4, 12), furOrange);
    body.position.y = 0.17;
    root.add(body);
    const chest = mesh(new THREE.SphereGeometry(0.075, 10, 8), furCream);
    chest.position.set(0.02, 0.13, 0.06);
    root.add(chest);
    const head = mesh(new THREE.SphereGeometry(0.085, 12, 10), furOrange);
    head.position.set(0.02, 0.34, 0.01);
    root.add(head);
    for (const x of [-0.05, 0.09]) {
      const ear = mesh(new THREE.ConeGeometry(0.028, 0.05, 4), furOrange);
      ear.position.set(x, 0.43, 0);
      root.add(ear);
    }
    for (const x of [-0.045, 0.085]) {
      addCylinder(0.022, 0.025, 0.12, furOrange, x, 0.06, 0.03, 8);
    }
    root.add(tubeBetween(new THREE.Vector3(-0.09, 0.12, -0.03), new THREE.Vector3(-0.16, 0.3, -0.06), 0.02, furOrange));
    root.add(tubeBetween(new THREE.Vector3(-0.16, 0.3, -0.06), new THREE.Vector3(-0.13, 0.38, -0.02), 0.018, furOrange));
  } else if (kind === 'dog') {
    // 土狗：横身 + 头 + 垂耳 + 四腿 + 上翘尾。
    const body = mesh(new THREE.CapsuleGeometry(0.13, 0.28, 4, 12), furBrown);
    body.rotation.z = Math.PI / 2;
    body.position.y = 0.34;
    root.add(body);
    const head = mesh(new THREE.SphereGeometry(0.12, 12, 10), furBrown);
    head.position.set(0.34, 0.46, 0);
    root.add(head);
    addBox(0.14, 0.09, 0.1, furBrown, 0.47, 0.42, 0);
    const nose = mesh(new THREE.SphereGeometry(0.022, 6, 5), material(0x1A1512, 0.5, 0));
    nose.position.set(0.55, 0.44, 0);
    root.add(nose);
    for (const z of [-0.07, 0.07]) {
      const ear = addBox(0.05, 0.12, 0.03, furCream, 0.3, 0.52, z);
      ear.rotation.x = z > 0 ? 0.5 : -0.5;
    }
    for (const x of [0.16, -0.16]) {
      for (const z of [-0.09, 0.09]) {
        addCylinder(0.04, 0.045, 0.24, furBrown, x, 0.12, z, 8);
      }
    }
    root.add(tubeBetween(new THREE.Vector3(-0.3, 0.36, 0), new THREE.Vector3(-0.42, 0.5, 0.02), 0.03, furBrown));
  } else if (kind === 'bird') {
    // 小鸟：圆身 + 头 + 橙喙 + 尾羽 + 细腿。
    const body = mesh(new THREE.SphereGeometry(0.075, 12, 10), material(0x5B87A8, 0.8, 0));
    body.scale.set(1, 1.1, 1.25);
    body.position.y = 0.11;
    root.add(body);
    const belly = mesh(new THREE.SphereGeometry(0.05, 10, 8), furCream);
    belly.position.set(0, 0.08, 0.05);
    root.add(belly);
    const head = mesh(new THREE.SphereGeometry(0.052, 10, 8), material(0x5B87A8, 0.8, 0));
    head.position.set(0, 0.2, 0.03);
    root.add(head);
    const beak = mesh(new THREE.ConeGeometry(0.02, 0.06, 6), material(0xE09A3E, 0.5, 0));
    beak.rotation.x = Math.PI / 2;
    beak.position.set(0, 0.19, 0.09);
    root.add(beak);
    for (const x of [-0.07, 0.07]) {
      const wing = mesh(new THREE.SphereGeometry(0.045, 8, 6), material(0x43688A, 0.8, 0));
      wing.scale.set(0.5, 1, 1.2);
      wing.position.set(x, 0.11, -0.01);
      root.add(wing);
    }
    addBox(0.025, 0.01, 0.1, material(0x43688A, 0.8, 0), 0, 0.12, -0.11);
    for (const x of [-0.03, 0.03]) addCylinder(0.008, 0.008, 0.06, material(0xB98A4A, 0.6, 0), x, 0.03, 0.01, 6);
  } else if (kind === 'floor-lamp') {
    // 落地灯：底盘 + 长杆 + 布艺灯罩 + 暖光。
    addCylinder(0.16, 0.18, 0.03, blackMetal, 0, 0.015, 0, 20);
    addCylinder(0.018, 0.022, 1.45, metal, 0, 0.75, 0, 10);
    const shade = mesh(new THREE.CylinderGeometry(0.17, 0.22, 0.32, 20, 1, true), material(0xFFE8C4, 0.6, 0, 0xFFC98A));
    shade.position.y = 1.58;
    root.add(shade);
    const bulb = mesh(new THREE.SphereGeometry(0.05, 10, 8), bulbWarm);
    bulb.position.y = 1.52;
    root.add(bulb);
    const light = new THREE.PointLight(0xFFD7A2, 8, 6.5, 1.6);
    light.position.y = 1.5;
    root.add(light);
  } else if (kind === 'desk-lamp') {
    // 台灯：底座 + 双节悬臂 + 半球罩 + 小暖光。
    addCylinder(0.09, 0.11, 0.035, darkPlastic, 0, 0.018, 0, 16);
    root.add(tubeBetween(new THREE.Vector3(0, 0.03, 0), new THREE.Vector3(0.1, 0.32, -0.04), 0.014, metal));
    root.add(tubeBetween(new THREE.Vector3(0.1, 0.32, -0.04), new THREE.Vector3(0.24, 0.28, -0.14), 0.014, metal));
    const shade = mesh(new THREE.SphereGeometry(0.085, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), darkPlastic);
    shade.position.set(0.26, 0.26, -0.16);
    shade.rotation.x = Math.PI * 0.82;
    root.add(shade);
    const bulb = mesh(new THREE.SphereGeometry(0.032, 8, 6), bulbWarm);
    bulb.position.set(0.27, 0.22, -0.17);
    root.add(bulb);
    const light = new THREE.PointLight(0xFFE2B7, 3.5, 2.8, 1.8);
    light.position.set(0.27, 0.2, -0.17);
    root.add(light);
  } else if (kind === 'string-lights') {
    // 灯串：双杆 + 下垂线缆 + 一排暖光灯泡（bloom 发光）。
    for (const x of [-1.6, 1.6]) {
      addCylinder(0.02, 0.026, 2.2, blackMetal, x, 1.1, 0, 8);
      addCylinder(0.1, 0.12, 0.03, blackMetal, x, 0.015, 0, 10);
    }
    const sag = 0.35;
    const points: THREE.Vector3[] = [];
    for (let index = 0; index <= 8; index += 1) {
      const t = index / 8;
      points.push(new THREE.Vector3(-1.6 + t * 3.2, 2.16 - Math.sin(t * Math.PI) * sag, 0));
    }
    for (let index = 0; index < points.length - 1; index += 1) {
      root.add(tubeBetween(points[index], points[index + 1], 0.008, blackMetal));
    }
    for (let index = 1; index < 8; index += 1) {
      const t = index / 8;
      const x = -1.6 + t * 3.2;
      const y = 2.16 - Math.sin(t * Math.PI) * sag;
      addCylinder(0.012, 0.012, 0.04, blackMetal, x, y - 0.03, 0, 6);
      const bulb = mesh(new THREE.SphereGeometry(0.045, 10, 8), bulbWarm);
      bulb.position.set(x, y - 0.08, 0);
      root.add(bulb);
    }
  } else if (kind === 'rug') {
    // 地毯：椭圆双层布艺，外圈深内圈浅。
    const base = addCylinder(1, 1, 0.016, rugBase, 0, 0.01, 0, 36);
    base.scale.set(1.35, 1, 0.88);
    const inner = addCylinder(0.74, 0.74, 0.02, rugInner, 0, 0.012, 0, 36);
    inner.scale.set(1.35, 1, 0.88);
    const pattern = addCylinder(0.46, 0.46, 0.024, rugBase, 0, 0.014, 0, 32);
    pattern.scale.set(1.35, 1, 0.88);
  } else if (kind === 'wall-painting') {
    // 画架油画：A 形支架 + 横托 + 倾斜画布（风景油画贴图）。
    for (const x of [-0.34, 0.34]) {
      root.add(tubeBetween(new THREE.Vector3(x, 0, 0.16), new THREE.Vector3(x * 0.5, 1.5, -0.05), 0.035, darkWood));
    }
    root.add(tubeBetween(new THREE.Vector3(0, 0, 0.2), new THREE.Vector3(0, 1.5, -0.06), 0.03, darkWood));
    root.add(tubeBetween(new THREE.Vector3(-0.3, 0.55, 0.06), new THREE.Vector3(0.3, 0.55, 0.06), 0.025, darkWood));
    addBox(0.5, 0.05, 0.1, darkWood, 0, 0.52, 0.08);
    const backing = addBox(0.78, 0.98, 0.035, darkWood, 0, 1.02, -0.03);
    backing.rotation.x = -0.12;
    const canvas = addBox(0.7, 0.9, 0.012, artCanvas, 0, 1.02, -0.01);
    canvas.rotation.x = -0.12;
  } else if (kind === 'flower-vase') {
    // 玻璃花瓶 + 花束：透明瓶身（玻璃材质）+ 茎叶 + 花头。
    addCylinder(0.085, 0.125, 0.3, glassClear, 0, 0.15, 0, 20);
    addCylinder(0.07, 0.09, 0.12, glassClear, 0, 0.35, 0, 20);
    const lip = mesh(new THREE.TorusGeometry(0.075, 0.012, 8, 22), glassClear);
    lip.rotation.x = Math.PI / 2;
    lip.position.y = 0.41;
    root.add(lip);
    const blooms: Array<[number, number, number, number]> = [
      [0.09, 0.62, 0.03, 0xE7B6C8],
      [-0.08, 0.58, 0.05, 0xD9B44A],
      [0.02, 0.68, -0.04, 0xD7D1C4],
      [-0.03, 0.54, -0.06, 0xB96078],
      [0.06, 0.5, -0.02, 0xE8A7BC],
    ];
    for (const [x, y, z, color] of blooms) {
      root.add(tubeBetween(new THREE.Vector3(0, 0.3, 0), new THREE.Vector3(x * 0.4, y * 0.75, z * 0.4), 0.008, flowerLeaf));
      const bloom = mesh(new THREE.SphereGeometry(0.045, 10, 8), material(color, 0.62, 0));
      bloom.scale.set(1, 0.85, 1);
      bloom.position.set(x, y, z);
      root.add(bloom);
    }
  } else if (kind === 'campfire') {
    // 篝火：石圈 + 交叉木柴 + 分层火焰 + 暖光（火星用“火星”特效叠加）。
    for (let index = 0; index < 8; index += 1) {
      const angle = index * Math.PI / 4;
      const rock = mesh(jitterGeometry(new THREE.DodecahedronGeometry(0.11, 0), 0.04, index * 17 + 3), texturedMaterial('concrete', 0x64615D, 0.95, 0));
      rock.position.set(Math.cos(angle) * 0.52, 0.08, Math.sin(angle) * 0.52);
      root.add(rock);
    }
    for (let index = 0; index < 4; index += 1) {
      const angle = index * Math.PI / 4 + 0.4;
      const log = addCylinder(0.05, 0.06, 0.72, bark, 0, 0.09, 0, 8);
      log.rotation.z = Math.PI / 2 - 0.25;
      log.rotation.y = angle;
      log.position.set(Math.cos(angle) * 0.12, 0.1, Math.sin(angle) * 0.12);
    }
    const char = addCylinder(0.22, 0.26, 0.06, material(0x1C1712, 0.9, 0), 0, 0.05, 0, 12);
    char.userData.part = 'char';
    const flameOuter = mesh(new THREE.ConeGeometry(0.2, 0.42, 8), flame);
    flameOuter.position.y = 0.32;
    root.add(flameOuter);
    const flameInner = mesh(new THREE.ConeGeometry(0.11, 0.26, 8), flameCore);
    flameInner.position.y = 0.36;
    root.add(flameInner);
    const flameTip = mesh(new THREE.ConeGeometry(0.06, 0.18, 6), flameCore);
    flameTip.position.set(0.04, 0.52, 0.01);
    flameTip.rotation.z = -0.15;
    root.add(flameTip);
    const light = new THREE.PointLight(0xFF9A4B, 14, 7.5, 1.5);
    light.position.y = 0.6;
    root.add(light);
  } else if (kind === 'snowman') {
    // 雪人：三段雪球 + 胡萝卜鼻 + 围巾 + 礼帽 + 树枝手臂。
    addCylinder(0.42, 0.48, 0.12, snowPack, 0, 0.06, 0, 20);
    const bottom = mesh(new THREE.SphereGeometry(0.4, 16, 12), snowWhite);
    bottom.position.y = 0.42;
    root.add(bottom);
    const middle = mesh(new THREE.SphereGeometry(0.28, 16, 12), snowWhite);
    middle.position.y = 0.95;
    root.add(middle);
    const head = mesh(new THREE.SphereGeometry(0.2, 14, 12), snowWhite);
    head.position.y = 1.36;
    root.add(head);
    const nose = mesh(new THREE.ConeGeometry(0.03, 0.14, 8), material(0xE09A3E, 0.6, 0));
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, 1.38, 0.26);
    root.add(nose);
    for (const x of [-0.07, 0.07]) {
      const eye = mesh(new THREE.SphereGeometry(0.02, 6, 5), material(0x1A1512, 0.5, 0));
      eye.position.set(x, 1.43, 0.17);
      root.add(eye);
    }
    for (const y of [0.85, 0.98, 1.12]) {
      const button = mesh(new THREE.SphereGeometry(0.022, 6, 5), material(0x1A1512, 0.5, 0));
      button.position.set(0, y, 0.26 - (y - 0.85) * 0.12);
      root.add(button);
    }
    const scarf = mesh(new THREE.TorusGeometry(0.19, 0.045, 8, 20), material(0xA8402E, 0.85, 0));
    scarf.rotation.x = Math.PI / 2;
    scarf.position.y = 1.18;
    root.add(scarf);
    addBox(0.09, 0.26, 0.04, material(0xA8402E, 0.85, 0), 0.14, 1.0, 0.14);
    for (const x of [-0.34, 0.34]) {
      root.add(tubeBetween(new THREE.Vector3(x * 0.8, 1.0, 0), new THREE.Vector3(x, 1.3, 0.05), 0.02, bark));
    }
    addCylinder(0.17, 0.17, 0.02, blackMetal, 0, 1.54, 0, 16);
    addCylinder(0.115, 0.115, 0.18, blackMetal, 0, 1.64, 0, 16);
  } else if (kind === 'figure') {
    // 人形道具（走位/构图参考用哑光人偶）。
    for (const x of [-0.07, 0.07]) {
      addCylinder(0.05, 0.06, 0.52, figureTrousers, x, 0.26, 0, 10);
      addBox(0.1, 0.05, 0.2, figureHair, x, 0.025, 0.04);
    }
    addBox(0.36, 0.52, 0.2, figureCloth, 0, 0.78, 0);
    for (const x of [-0.2, 0.2]) {
      const arm = addCylinder(0.04, 0.045, 0.44, figureCloth, x, 0.76, 0, 8);
      arm.rotation.z = x > 0 ? -0.1 : 0.1;
      const hand = mesh(new THREE.SphereGeometry(0.045, 8, 6), figureSkin);
      hand.position.set(x * 1.15, 0.52, 0);
      root.add(hand);
    }
    const head = mesh(new THREE.SphereGeometry(0.115, 14, 12), figureSkin);
    head.position.y = 1.19;
    root.add(head);
    const hair = mesh(new THREE.SphereGeometry(0.118, 14, 12, 0, Math.PI * 2, 0, Math.PI / 2), figureHair);
    hair.position.y = 1.2;
    root.add(hair);
  }
  return root;
}

function createSpacePreset(kind: Exclude<DramaSceneSpacePreset, 'auto' | 'none'>): THREE.Group {
  const root = new THREE.Group();
  const wall = texturedMaterial('concrete', 0x4C5052, 0.92, 0.01, 3, 3);
  const darkWood = texturedMaterial('wood', 0x33241A, 0.82, 0.02, 4, 4);
  const greenLeather = texturedMaterial('fabric', 0x273B35, 0.7, 0.02, 3, 3);
  const coolGlass = glassMaterial(0x8CB8D5, 0.36, 0x33576E, 0.72);
  const warmLamp = material(0xFFD28D, 0.2, 0, 0xFFB66B);

  const add = (item: THREE.Object3D) => {
    item.traverse((child) => {
      const surface = child as THREE.Mesh;
      if (!surface.isMesh) return;
      surface.castShadow = true;
      surface.receiveShadow = true;
    });
    root.add(item);
  };

  if (kind === 'carriage') {
    for (const x of [-2.85, 2.85]) {
      const side = mesh(new THREE.BoxGeometry(0.16, 2.75, 8.2), darkWood);
      side.position.set(x, 1.37, 0);
      add(side);
      const window = mesh(new THREE.BoxGeometry(0.04, 0.82, 6.8), coolGlass);
      window.position.set(x < 0 ? x + 0.1 : x - 0.1, 1.85, 0);
      add(window);
    }
    const ceiling = mesh(new THREE.BoxGeometry(5.8, 0.12, 8.2), darkWood);
    ceiling.position.y = 2.76;
    add(ceiling);
    for (const z of [-2.8, -0.7, 1.4, 3.2]) {
      for (const x of [-1.95, 1.95]) {
        const seat = mesh(new THREE.BoxGeometry(1.05, 0.38, 1.18), greenLeather);
        seat.position.set(x, 0.48, z);
        add(seat);
        const back = mesh(new THREE.BoxGeometry(1.05, 0.8, 0.16), greenLeather);
        back.position.set(x, 0.88, z + (x < 0 ? 0.5 : -0.5));
        add(back);
      }
    }
    for (const z of [-2.8, 0, 2.8]) {
      const lamp = mesh(new THREE.BoxGeometry(0.72, 0.05, 0.18), warmLamp);
      lamp.position.set(0, 2.65, z);
      add(lamp);
    }
  } else if (kind === 'alley') {
    for (const x of [-3.4, 3.4]) {
      const side = mesh(new THREE.BoxGeometry(0.24, 4.2, 10), wall);
      side.position.set(x, 2.1, 0);
      add(side);
      for (const z of [-3.2, -0.8, 1.7, 3.8]) {
        const door = mesh(new THREE.BoxGeometry(0.08, 2.2, 0.9), darkWood);
        door.position.set(x < 0 ? x + 0.15 : x - 0.15, 1.1, z);
        add(door);
      }
    }
    const backLeft = mesh(new THREE.BoxGeometry(2.6, 4.2, 0.24), wall);
    backLeft.position.set(-2.1, 2.1, -5);
    const backRight = backLeft.clone();
    backRight.position.x = 2.1;
    add(backLeft);
    add(backRight);
    const lintel = mesh(new THREE.BoxGeometry(1.55, 1.5, 0.24), wall);
    lintel.position.set(0, 3.45, -5);
    add(lintel);
  } else {
    // 室内房间：暖灰墙面 + 天花板 + 顶灯；墙体提亮让各风格下都不发闷。
    const back = mesh(new THREE.BoxGeometry(7.2, 3.1, 0.18), texturedMaterial('concrete', 0x8D9298, 0.9, 0.01, 3, 3));
    back.position.set(0, 1.55, -3.6);
    add(back);
    for (const x of [-3.55, 3.55]) {
      const side = mesh(new THREE.BoxGeometry(0.18, 3.1, 7.2), texturedMaterial('concrete', 0x84898F, 0.9, 0.01, 3, 3));
      side.position.set(x, 1.55, 0);
      add(side);
    }
    const ceiling = mesh(new THREE.BoxGeometry(7.2, 0.12, 7.2), darkWood);
    ceiling.position.y = 3.1;
    add(ceiling);
    const lamp = mesh(new THREE.BoxGeometry(0.85, 0.06, 0.32), warmLamp);
    lamp.position.set(0, 2.95, -0.5);
    add(lamp);
  }
  return root;
}

function fitRoot(root: THREE.Object3D, height: number): THREE.Group {
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  if (size.y > 0.0001) root.scale.multiplyScalar(height / size.y);
  root.updateMatrixWorld(true);
  const fitted = new THREE.Box3().setFromObject(root);
  const center = fitted.getCenter(new THREE.Vector3());
  root.position.x -= center.x;
  root.position.z -= center.z;
  root.position.y -= fitted.min.y;
  const holder = new THREE.Group();
  holder.add(root);
  return holder;
}

function fitCustomProp(root: THREE.Object3D): THREE.Group {
  const initial = new THREE.Box3().setFromObject(root);
  const size = initial.getSize(new THREE.Vector3());
  const span = Math.max(size.x, size.y, size.z);
  // 优先保留以米为单位的真实尺寸；只有明显是厘米/毫米单位或异常大小时才归一化。
  if (span > 8 || (span > 0 && span < 0.08)) {
    root.scale.multiplyScalar(1.8 / span);
    root.updateMatrixWorld(true);
  }
  const fitted = new THREE.Box3().setFromObject(root);
  const center = fitted.getCenter(new THREE.Vector3());
  root.position.x -= center.x;
  root.position.z -= center.z;
  root.position.y -= fitted.min.y;
  const holder = new THREE.Group();
  holder.add(root);
  return holder;
}

function fitEnvironment(root: THREE.Object3D): THREE.Group {
  const initial = new THREE.Box3().setFromObject(root);
  const size = initial.getSize(new THREE.Vector3());
  const span = Math.max(size.x, size.y, size.z);
  if (span > 0.0001) root.scale.multiplyScalar(9 / span);
  root.updateMatrixWorld(true);
  const fitted = new THREE.Box3().setFromObject(root);
  const center = fitted.getCenter(new THREE.Vector3());
  root.position.x -= center.x;
  root.position.z -= center.z;
  root.position.y -= fitted.min.y;
  const holder = new THREE.Group();
  holder.add(root);
  return holder;
}

function paletteFromAppearance(appearance: string): DramaRigPalette {
  return deriveDramaRigPalette(appearance);
}

function applyNeutralPose(vrm: Awaited<ReturnType<typeof loadVrmFromBuffer>>['vrm']): void {
  relaxHands(vrm);
  const set = (name: string, x: number, y: number, z: number) => {
    try {
      vrm.humanoid?.getNormalizedBoneNode(name as never)?.rotation.set(x, y, z);
    } catch {
      // 第三方 VRM 可能缺少某根骨骼，能显示优先。
    }
  };
  set('leftShoulder', 0, 0, 0.05);
  set('rightShoulder', 0, 0, -0.05);
  set('leftUpperArm', 0, -0.04, 1.3);
  set('rightUpperArm', 0, 0.04, -1.3);
  set('leftLowerArm', 0, -0.22, 0.06);
  set('rightLowerArm', 0, 0.22, -0.06);
}

export class DramaSceneRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly project: DramaProject;
  private readonly shot: DramaShot;
  private readonly events: RendererEvents;
  private composition: DramaSceneComposition;
  private renderer: THREE.WebGLRenderer | null = null;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private controls: OrbitControls | null = null;
  private hemi: THREE.HemisphereLight | null = null;
  private key: THREE.SpotLight | null = null;
  private fill: THREE.SpotLight | null = null;
  private rim: THREE.SpotLight | null = null;
  private floor: THREE.Mesh | null = null;
  private environmentModel: THREE.Group | null = null;
  private spaceModel: THREE.Group | null = null;
  private effectPoints: THREE.Points | null = null;
  private effectVelocities: Float32Array | null = null;
  private effectKind: DramaSceneEffectPreset = 'none';
  private lightningBolt: THREE.Group | null = null;
  private lightningLight: THREE.PointLight | null = null;
  private nextBoltAt = 0;
  private boltUntil = 0;
  private characterModels: THREE.Object3D[] = [];
  private actorRoots = new Map<string, THREE.Group>();
  private characterMotion = new Map<string, CharacterMotionRuntime>();
  private desiredCharacterActions = new Map<string, DramaCharacterAction>();
  private propRoots = new Map<string, THREE.Object3D>();
  private vrmRuntimes = new Set<{ update: (delta: number) => void; dispose?: () => void }>();
  private resizeObserver: ResizeObserver | null = null;
  private timer = new THREE.Timer();
  private raf = 0;
  private disposed = false;
  private lastVisibilityUpdate = 0;
  private pointerDownAt = { x: 0, y: 0 };
  private dragTarget:
    | {
      kind: 'prop' | 'character';
      id: string;
      root: THREE.Object3D;
      offsetX: number;
      offsetZ: number;
      startX: number;
      startZ: number;
      lastX: number;
      lastZ: number;
      lastAt: number;
      velocityX: number;
      velocityZ: number;
      moved: boolean;
    }
    | null = null;
  private inertiaBodies = new Map<
    THREE.Object3D,
    {
      kind: 'prop' | 'character';
      id: string;
      velocityX: number;
      velocityZ: number;
      friction: number;
    }
  >();
  private animationTime: number | null = null;
  private environmentVersion = 0;
  private environmentTexture: THREE.Texture | null = null;
  private exportCanvas: HTMLCanvasElement | null = null;
  private exportContext: CanvasRenderingContext2D | null = null;
  private recording:
    | {
      startedAt: number;
      durationSec: number;
      startAngle: number;
      radius: number;
      height: number;
      target: THREE.Vector3;
    }
    | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    project: DramaProject,
    shot: DramaShot,
    composition: DramaSceneComposition,
    events: RendererEvents = {},
  ) {
    this.canvas = canvas;
    this.project = project;
    this.shot = shot;
    this.composition = composition;
    this.events = events;
  }

  async init(): Promise<void> {
    const probe = document.createElement('canvas');
    if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) {
      throw new Error('当前设备未启用 WebGL，无法打开 3D 场景预演台');
    }
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene = new THREE.Scene();
    this.timer.connect(document);
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.05, 80);
    // 后处理：RenderPass → UnrealBloom（参数按灯光/风格在 applyLighting 中更新）→ OutputPass（色调映射 + sRGB）。
    const composerTarget = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(this.renderer, composerTarget);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.35, 0.5, 1.2);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.065;
    this.controls.enablePan = true;
    this.controls.minDistance = 1.4;
    this.controls.maxDistance = 18;
    this.controls.minPolarAngle = Math.PI * 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.54;
    this.controls.addEventListener('change', () => this.renderFrame());
    this.createStage();
    this.createLights();
    this.applyCamera(this.composition);
    this.applyStylePreset(this.composition.stylePreset);
    this.applyLighting(this.composition.lightPreset);
    this.syncProps(this.composition.props);
    this.syncSpacePreset();
    if (this.composition.stylePreset === 'anime' && this.spaceModel) {
      applyAnimeOutlines(this.spaceModel);
    }
    this.syncEffect(this.composition.effectPreset);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    if (this.canvas.parentElement) this.resizeObserver.observe(this.canvas.parentElement);
    this.resize();
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerUp);
    this.animate();
    this.updateVisibilityCulling();
    void Promise.allSettled([
      this.loadEnvironmentModel(),
      this.loadCharacterModels(),
      this.applyEnvironment(this.composition.environmentPreset),
    ]).then((results) => {
      for (const result of results) {
        if (result.status === 'rejected') {
          this.events.onWarning?.(result.reason instanceof Error ? result.reason.message : String(result.reason));
        }
      }
    });
  }

  private onPointerDown = (event: PointerEvent): void => {
    this.pointerDownAt = { x: event.clientX, y: event.clientY };
    const hit = this.pickObject(event);
    if (!hit || !this.controls) return;
    this.animationTime = null;
    this.events.onSelectObject?.(hit.kind, hit.id);
    const point = this.objectDragPoint(event, hit.root);
    if (!point) return;
    this.controls.enabled = false;
    this.canvas.setPointerCapture?.(event.pointerId);
    this.inertiaBodies.delete(hit.root);
    this.dragTarget = {
      kind: hit.kind,
      id: hit.id,
      root: hit.root,
      offsetX: hit.root.position.x - point.x,
      offsetZ: hit.root.position.z - point.z,
      startX: hit.root.position.x,
      startZ: hit.root.position.z,
      lastX: hit.root.position.x,
      lastZ: hit.root.position.z,
      lastAt: performance.now(),
      velocityX: 0,
      velocityZ: 0,
      moved: false,
    };
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (!this.dragTarget) return;
    const point = this.objectDragPoint(event, this.dragTarget.root);
    if (!point) return;
    let x = Math.max(-7, Math.min(7, point.x + this.dragTarget.offsetX));
    let z = Math.max(-7, Math.min(7, point.z + this.dragTarget.offsetZ));
    const parent = this.dragTarget.root.parent && this.dragTarget.root.parent !== this.scene
      ? this.dragTarget.root.parent
      : null;
    if (parent) {
      const bounds = this.attachedSurfaceBounds(parent);
      x = Math.max(-bounds.x, Math.min(bounds.x, x));
      z = Math.max(-bounds.z, Math.min(bounds.z, z));
    } else {
      const bounds = this.walkableBounds();
      const radius = this.footprintRadius(this.dragTarget.root) * 0.8;
      const propKind = this.composition.props.find((prop) => prop.id === this.dragTarget?.id)?.kind;
      const gridStep = this.gridStepFor(propKind);
      if (gridStep > 0) {
        x = Math.round(x / gridStep) * gridStep;
        z = Math.round(z / gridStep) * gridStep;
      }
      x = Math.max(bounds.minX + radius, Math.min(bounds.maxX - radius, x));
      z = Math.max(bounds.minZ + radius, Math.min(bounds.maxZ - radius, z));
      if (!this.canPlaceOnGround(this.dragTarget.root, x, z)) return;
    }
    this.dragTarget.root.position.x = x;
    this.dragTarget.root.position.z = z;
    const now = performance.now();
    const elapsed = Math.max(0.008, (now - this.dragTarget.lastAt) / 1000);
    const instantX = (x - this.dragTarget.lastX) / elapsed;
    const instantZ = (z - this.dragTarget.lastZ) / elapsed;
    this.dragTarget.velocityX = this.dragTarget.velocityX * 0.55 + instantX * 0.45;
    this.dragTarget.velocityZ = this.dragTarget.velocityZ * 0.55 + instantZ * 0.45;
    this.dragTarget.lastX = x;
    this.dragTarget.lastZ = z;
    this.dragTarget.lastAt = now;
    this.dragTarget.moved = this.dragTarget.moved || Math.hypot(
      x - this.dragTarget.startX,
      z - this.dragTarget.startZ,
    ) > 0.015;
    this.events.onTransformChange?.(this.dragTarget.kind, this.dragTarget.id, {
      x,
      y: this.dragTarget.root.position.y,
      z,
      rotationY: this.dragTarget.root.rotation.y,
    });
    this.renderFrame();
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.dragTarget) {
      const target = this.dragTarget;
      this.dragTarget = null;
      if (this.controls) this.controls.enabled = true;
      this.canvas.releasePointerCapture?.(event.pointerId);
      if (target.moved) {
        if (target.root.parent === this.scene) {
          const kind = this.composition.props.find((prop) => prop.id === target.id)?.kind;
          if (kind !== 'roof-panel') target.root.position.y = 0;
          delete target.root.userData.footprintRadius;
        }
        this.events.onTransformChange?.(target.kind, target.id, {
          x: target.root.position.x,
          y: target.root.position.y,
          z: target.root.position.z,
          rotationY: target.root.rotation.y,
        });
        if (target.kind === 'prop' && Math.hypot(target.velocityX, target.velocityZ) > 0.08) {
          this.inertiaBodies.set(target.root, {
            kind: target.kind,
            id: target.id,
            velocityX: target.velocityX * 0.55,
            velocityZ: target.velocityZ * 0.55,
            friction: target.root.parent === this.scene ? 2.9 : 7.5,
          });
        }
      }
      return;
    }
    if (Math.hypot(event.clientX - this.pointerDownAt.x, event.clientY - this.pointerDownAt.y) <= 5) {
      const hit = this.pickObject(event);
      if (hit) this.events.onSelectObject?.(hit.kind, hit.id);
    }
  };

  private attachedSurfaceBounds(parent: THREE.Object3D): { x: number; z: number } {
    const parentId = String(parent.userData.propId || '');
    const kind = this.composition.props.find((prop) => prop.id === parentId)?.kind;
    if (kind === 'desk' || kind === 'table') return { x: 0.72, z: 0.3 };
    if (kind === 'cabinet') return { x: 0.34, z: 0.16 };
    if (kind === 'bookshelf') return { x: 0.55, z: 0.1 };
    if (kind === 'sofa') return { x: 0.72, z: 0.24 };
    return { x: 0.5, z: 0.5 };
  }

  private gridStepFor(kind: DramaSceneProp['kind'] | undefined): number {
    if (!kind) return 0;
    if (['floor-panel', 'wall-panel', 'half-wall', 'window-panel', 'doorway-panel', 'roof-panel', 'roof-gable', 'stairs'].includes(kind)) {
      return 1;
    }
    if ([
      'plaza-panel',
      'road-panel',
      'crosswalk',
      'apartment-building',
      'school-building',
      'fountain',
      'house',
      'pavilion',
      'hall',
      'west-building',
      'archway',
      'stone-bridge',
      'pond',
      'water-panel',
      'grass-turf',
      'mountain',
    ].includes(kind)) return 2;
    if (['tree', 'bush', 'flower-bed', 'grass-patch', 'rock', 'sakura-tree', 'pine-tree', 'potted-plant', 'hedge', 'hill', 'forest-patch', 'cliff'].includes(kind)) return 0.5;
    return 0;
  }

  private footprintRadius(root: THREE.Object3D): number {
    if (Number(root.userData.footprintRadius) > 0) return Number(root.userData.footprintRadius);
    const size = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
    const radius = Math.max(0.14, Math.min(1.2, Math.max(size.x, size.z) * 0.5));
    root.userData.footprintRadius = radius;
    return radius;
  }

  private canPlaceOnGround(root: THREE.Object3D, x: number, z: number): boolean {
    if (!this.scene) return true;
    const bounds = this.walkableBounds();
    if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) return false;
    const radius = this.footprintRadius(root);
    const others = [...this.propRoots.values(), ...this.actorRoots.values()]
      .filter((item) => {
        if (item === root || item.parent !== this.scene) return false;
        const propId = String(item.userData.propId || '');
        const kind = this.composition.props.find((prop) => prop.id === propId)?.kind;
        return !kind || !['floor-panel', 'plaza-panel', 'road-panel', 'crosswalk', 'grass-patch', 'grass-turf', 'rug', 'puddle', 'water-panel', 'hill'].includes(kind);
      });
    for (const other of others) {
      const otherRadius = this.footprintRadius(other);
      const minDistance = (radius + otherRadius) * 0.58;
      if (Math.hypot(x - other.position.x, z - other.position.z) < minDistance) return false;
    }
    return true;
  }

  private walkableBounds(): { minX: number; maxX: number; minZ: number; maxZ: number } {
    if (this.environmentModel) {
      const box = new THREE.Box3().setFromObject(this.environmentModel);
      if (!box.isEmpty()) {
        const inset = 0.28;
        return {
          minX: box.min.x + inset,
          maxX: box.max.x - inset,
          minZ: box.min.z + inset,
          maxZ: box.max.z - inset,
        };
      }
    }
    const kind = this.inferredSpacePreset();
    if (kind === 'carriage') return { minX: -2.52, maxX: 2.52, minZ: -3.78, maxZ: 3.78 };
    if (kind === 'alley') return { minX: -3.12, maxX: 3.12, minZ: -4.72, maxZ: 4.72 };
    if (kind === 'room') return { minX: -3.28, maxX: 3.28, minZ: -3.35, maxZ: 3.45 };
    return { minX: -14, maxX: 14, minZ: -14, maxZ: 14 };
  }

  private constrainCameraToSpace(): void {
    if (!this.camera || !this.controls) return;
    const kind = this.inferredSpacePreset();
    if (kind === 'none' || this.environmentModel) return;
    const bounds = this.walkableBounds();
    const margin = 0.12;
    this.camera.position.x = Math.max(bounds.minX + margin, Math.min(bounds.maxX - margin, this.camera.position.x));
    this.camera.position.z = Math.max(bounds.minZ + margin, Math.min(bounds.maxZ - margin, this.camera.position.z));
    const maxY = kind === 'alley' ? 5.5 : 2.62;
    this.camera.position.y = Math.max(0.3, Math.min(maxY, this.camera.position.y));
    this.controls.target.x = Math.max(bounds.minX + margin, Math.min(bounds.maxX - margin, this.controls.target.x));
    this.controls.target.z = Math.max(bounds.minZ + margin, Math.min(bounds.maxZ - margin, this.controls.target.z));
  }

  private updateInertia(delta: number): void {
    for (const [root, body] of this.inertiaBodies) {
      if (!root.parent) {
        this.inertiaBodies.delete(root);
        continue;
      }
      let nextX = root.position.x + body.velocityX * delta;
      let nextZ = root.position.z + body.velocityZ * delta;
      const parent = root.parent !== this.scene ? root.parent : null;
      if (parent) {
        const bounds = this.attachedSurfaceBounds(parent);
        const clampedX = Math.max(-bounds.x, Math.min(bounds.x, nextX));
        const clampedZ = Math.max(-bounds.z, Math.min(bounds.z, nextZ));
        if (clampedX !== nextX) body.velocityX = 0;
        if (clampedZ !== nextZ) body.velocityZ = 0;
        nextX = clampedX;
        nextZ = clampedZ;
      } else if (!this.canPlaceOnGround(root, nextX, nextZ)) {
        const bounds = this.walkableBounds();
        const radius = this.footprintRadius(root) * 0.8;
        nextX = Math.max(bounds.minX + radius, Math.min(bounds.maxX - radius, nextX));
        nextZ = Math.max(bounds.minZ + radius, Math.min(bounds.maxZ - radius, nextZ));
        body.velocityX = 0;
        body.velocityZ = 0;
      }
      root.position.x = nextX;
      root.position.z = nextZ;
      const decay = Math.exp(-body.friction * delta);
      body.velocityX *= decay;
      body.velocityZ *= decay;
      if (Math.hypot(body.velocityX, body.velocityZ) < 0.025) {
        this.inertiaBodies.delete(root);
        delete root.userData.footprintRadius;
        this.events.onTransformChange?.(body.kind, body.id, {
          x: root.position.x,
          y: root.position.y,
          z: root.position.z,
          rotationY: root.rotation.y,
        });
      }
    }
  }

  private createStage(): void {
    if (!this.scene) return;
    const floorMaterial = new THREE.MeshStandardMaterial({
      color: 0xFFFFFF,
      roughness: 0.82,
      metalness: 0.08,
      map: createDramaSurfaceTexture('asphalt', 0x363A3D, 8, 8),
    });
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(28, 28), floorMaterial);
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = -0.006;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);

    const grid = new THREE.GridHelper(28, 56, 0x3A5367, 0x1B2C3A);
    const gridMaterial = grid.material as THREE.Material;
    gridMaterial.transparent = true;
    gridMaterial.opacity = 0.24;
    grid.position.y = 0.002;
    this.scene.add(grid);
  }

  private createLights(): void {
    if (!this.scene) return;
    this.hemi = new THREE.HemisphereLight(0x86A7D4, 0x09101A, 0.72);
    this.key = new THREE.SpotLight(0xFFD5A0, 58, 26, Math.PI / 4.1, 0.54, 1.2);
    this.fill = new THREE.SpotLight(0x5D8BC7, 22, 22, Math.PI / 3.8, 0.72, 1.3);
    this.rim = new THREE.SpotLight(0xFFB664, 34, 22, Math.PI / 4.2, 0.65, 1.2);
    for (const light of [this.key, this.fill, this.rim]) {
      light.castShadow = light === this.key;
      light.shadow.mapSize.set(1024, 1024);
      light.shadow.bias = -0.00025;
      light.target.position.set(0, 1, 0);
      this.scene.add(light, light.target);
    }
    this.scene.add(this.hemi);
  }

  private applyLighting(preset: DramaSceneLightPreset): void {
    if (!this.scene || !this.renderer || !this.floor) return;
    const config = LIGHT_PRESETS[preset] || LIGHT_PRESETS['night-city'];
    const style = this.composition.stylePreset;
    const styleMultiplier = style === 'anime'
      ? { hemi: 2.6, key: 1.15, fill: 0.85, rim: 0.9, exposure: 1.15, fog: 0.3 }
      : style === 'documentary'
        ? { hemi: 1.12, key: 0.92, fill: 1.08, rim: 0.7, exposure: 0.92, fog: 0.82 }
        : style === 'noir'
          ? { hemi: 0.58, key: 1.05, fill: 0.24, rim: 0.5, exposure: 0.82, fog: 1.24 }
          : { hemi: 1, key: 1, fill: 1, rim: 1, exposure: 1, fog: 1 };
    if (this.hemi) {
      this.hemi.color.setHex(style === 'anime' ? saturateColor(config.hemiSky) : config.hemiSky);
      // 动漫风格不吃 HDRI 环境贴图（MeshToonMaterial 无 IBL），把地面反弹色提亮，避免室内发闷。
      const ground = new THREE.Color(config.hemiGround);
      if (style === 'anime') ground.lerp(new THREE.Color(config.hemiSky), 0.45);
      this.hemi.groundColor.copy(ground);
      this.hemi.intensity = config.hemiIntensity * styleMultiplier.hemi;
    }
    const setSpot = (spot: THREE.SpotLight | null, color: number, intensity: number, position: [number, number, number]) => {
      if (!spot) return;
      spot.color.setHex(style === 'anime' ? saturateColor(color, 1.22) : color);
      spot.intensity = intensity;
      spot.position.set(...position);
    };
    setSpot(this.key, config.keyColor, config.keyIntensity * styleMultiplier.key, config.keyPosition);
    setSpot(this.fill, config.fillColor, config.fillIntensity * styleMultiplier.fill, config.fillPosition);
    setSpot(this.rim, config.rimColor, config.rimIntensity * styleMultiplier.rim, config.rimPosition);
    const effectFog = this.composition.effectPreset === 'fog' ? 2.25 : this.composition.effectPreset === 'storm' ? 1.4 : 1;
    this.scene.fog = new THREE.FogExp2(
      style === 'anime' ? saturateColor(config.fogColor) : config.fogColor,
      config.fogDensity * styleMultiplier.fog * effectFog,
    );
    this.renderer.toneMappingExposure = config.exposure * styleMultiplier.exposure;
    const floorSurface = this.floor.material as THREE.MeshStandardMaterial;
    const floorColor = new THREE.Color(config.floorColor);
    if (style === 'anime') floorColor.lerp(new THREE.Color(config.hemiSky), 0.55);
    floorSurface.color.copy(floorColor);
    // 雨天/雷暴让地面变湿：低粗糙度 + 高环境反射，配合 bloom 呈现夜雨反光。
    const wet = this.composition.effectPreset === 'rain' || this.composition.effectPreset === 'storm';
    floorSurface.roughness = wet ? 0.22 : 0.9;
    floorSurface.metalness = wet ? 0.12 : 0.02;
    floorSurface.envMapIntensity = wet ? 1.5 : 0.55;
    if (this.bloomPass) {
      const bloom = BLOOM_PRESETS[preset] || BLOOM_PRESETS['night-city'];
      this.bloomPass.strength = bloom.strength * (style === 'anime' ? 1.3 : 1);
      this.bloomPass.radius = bloom.radius;
      this.bloomPass.threshold = Math.max(0.45, bloom.threshold - (style === 'anime' ? 0.1 : 0));
    }
  }

  private applyStylePreset(style: DramaSceneStylePreset): void {
    if (!this.renderer) return;
    setActiveSceneStyle(style);
    this.renderer.toneMapping = style === 'anime'
      ? THREE.NoToneMapping
      : THREE.ACESFilmicToneMapping;
    // 空间模型（车厢/小巷/房间）同样走材质工厂，风格切换时重建才能换到卡通材质。
    if (this.spaceModel && this.scene) {
      this.scene.remove(this.spaceModel);
      disposeObject(this.spaceModel);
      this.spaceModel = null;
      this.syncSpacePreset();
      if (style === 'anime' && this.spaceModel) applyAnimeOutlines(this.spaceModel);
    }
    this.applyLighting(this.composition.lightPreset);
  }

  private syncEffect(kind: DramaSceneEffectPreset): void {
    if (!this.scene) return;
    if (this.lightningBolt && this.scene) {
      this.scene.remove(this.lightningBolt);
      disposeObject(this.lightningBolt);
      this.lightningBolt = null;
    }
    if (this.lightningLight && this.scene) {
      this.scene.remove(this.lightningLight);
      this.lightningLight.dispose();
      this.lightningLight = null;
    }
    if (this.effectPoints) {
      this.scene.remove(this.effectPoints);
      disposeObject(this.effectPoints);
      this.effectPoints = null;
      this.effectVelocities = null;
    }
    this.effectKind = kind;
    if (kind === 'none' || kind === 'fog') return;
    const count = kind === 'rain' ? 720 : kind === 'storm' ? 980 : kind === 'snow' ? 480 : kind === 'dust' ? 260 : 140;
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count);
    for (let index = 0; index < count; index += 1) {
      positions[index * 3] = (Math.random() - 0.5) * 12;
      positions[index * 3 + 1] = Math.random() * (kind === 'rain' || kind === 'storm' ? 7 : 4.5);
      positions[index * 3 + 2] = (Math.random() - 0.5) * 12;
      velocities[index] = kind === 'rain'
        ? 4.5 + Math.random() * 4
        : kind === 'storm'
          ? 6.5 + Math.random() * 4
          : kind === 'snow'
            ? 0.5 + Math.random() * 0.4
            : kind === 'sparks'
              ? 0.45 + Math.random() * 0.65
              : 0.08 + Math.random() * 0.12;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const color = kind === 'rain'
      ? 0xB7D8E9
      : kind === 'storm'
        ? 0x9FB6C8
        : kind === 'snow'
          ? 0xF2F6FA
          : kind === 'dust'
            ? 0xD3BB98
            : 0xFF9A4B;
    const size = kind === 'rain'
      ? 0.032
      : kind === 'storm'
        ? 0.03
        : kind === 'snow'
          ? 0.05
          : kind === 'dust'
            ? 0.022
            : 0.038;
    const surface = new THREE.PointsMaterial({
      color,
      size,
      transparent: true,
      opacity: kind === 'rain'
        ? 0.58
        : kind === 'storm'
          ? 0.62
          : kind === 'snow'
            ? 0.85
            : kind === 'dust'
              ? 0.34
              : 0.72,
      depthWrite: false,
      blending: kind === 'sparks' ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.effectPoints = new THREE.Points(geometry, surface);
    this.effectPoints.frustumCulled = false;
    this.effectVelocities = velocities;
    this.scene.add(this.effectPoints);
    if (kind === 'storm') {
      this.lightningBolt = new THREE.Group();
      const boltMaterial = emissiveMaterial(0xF2F7FF, 0xCBDCFF, 3.4);
      const segments: Array<[number, number, number, number, number, number]> = [];
      let x = (Math.random() - 0.5) * 9;
      let z = (Math.random() - 0.5) * 9;
      let y = 8.5;
      while (y > 0.4) {
        const nextY = Math.max(0.4, y - (1.1 + Math.random() * 0.7));
        const nextX = x + (Math.random() - 0.5) * 1.7;
        const nextZ = z + (Math.random() - 0.5) * 1.7;
        segments.push([x, y, z, nextX, nextY, nextZ]);
        x = nextX;
        z = nextZ;
        y = nextY;
      }
      for (const [sx, sy, sz, ex, ey, ez] of segments) {
        this.lightningBolt.add(tubeBetween(
          new THREE.Vector3(sx, sy, sz),
          new THREE.Vector3(ex, ey, ez),
          0.05,
          boltMaterial,
        ));
      }
      this.lightningBolt.visible = false;
      this.scene.add(this.lightningBolt);
      this.lightningLight = new THREE.PointLight(0xCBDFFF, 0, 46, 1.4);
      this.lightningLight.position.set(x, 3.5, z);
      this.scene.add(this.lightningLight);
      this.nextBoltAt = performance.now() + 800;
    }
  }

  private updateLightning(): void {
    if (!this.lightningBolt || !this.lightningLight) return;
    const now = performance.now();
    if (now >= this.nextBoltAt && now >= this.boltUntil) {
      this.nextBoltAt = now + 2400 + Math.random() * 3400;
      this.boltUntil = now + 150;
      this.placeLightningBolt();
    }
    const active = now < this.boltUntil;
    this.lightningBolt.visible = active;
    this.lightningLight.intensity = active ? 130 : 0;
  }

  private placeLightningBolt(): void {
    if (!this.lightningBolt || !this.lightningLight) return;
    this.lightningBolt.visible = false;
    this.scene?.remove(this.lightningBolt);
    disposeObject(this.lightningBolt);
    this.lightningBolt = new THREE.Group();
    const boltMaterial = emissiveMaterial(0xF2F7FF, 0xCBDCFF, 3.4);
    let x = (Math.random() - 0.5) * 9;
    let z = (Math.random() - 0.5) * 9;
    let y = 8.5;
    while (y > 0.4) {
      const nextY = Math.max(0.4, y - (1.1 + Math.random() * 0.7));
      const nextX = x + (Math.random() - 0.5) * 1.7;
      const nextZ = z + (Math.random() - 0.5) * 1.7;
      this.lightningBolt.add(tubeBetween(
        new THREE.Vector3(x, y, z),
        new THREE.Vector3(nextX, nextY, nextZ),
        0.05,
        boltMaterial,
      ));
      x = nextX;
      z = nextZ;
      y = nextY;
    }
    this.scene?.add(this.lightningBolt);
    this.lightningLight.position.set(x, 3.2, z);
  }

  private updateEffect(delta: number): void {
    if (!this.effectPoints || !this.effectVelocities || this.effectKind === 'none' || this.effectKind === 'fog') return;
    if (this.effectKind === 'storm') this.updateLightning();
    const attribute = this.effectPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
    const positions = attribute.array as Float32Array;
    const elapsed = performance.now() * 0.001;
    for (let index = 0; index < this.effectVelocities.length; index += 1) {
      const xIndex = index * 3;
      const yIndex = xIndex + 1;
      const zIndex = xIndex + 2;
      if (this.effectKind === 'rain' || this.effectKind === 'storm') {
        positions[yIndex] -= this.effectVelocities[index] * delta;
        positions[xIndex] += delta * 0.36;
        if (positions[yIndex] < 0) {
          positions[yIndex] = 6.5 + Math.random() * 1.5;
          positions[xIndex] = (Math.random() - 0.5) * 12;
          positions[zIndex] = (Math.random() - 0.5) * 12;
        }
      } else if (this.effectKind === 'snow') {
        positions[yIndex] -= this.effectVelocities[index] * delta;
        positions[xIndex] += Math.sin(elapsed * 0.8 + index * 0.7) * delta * 0.22;
        if (positions[yIndex] < 0) {
          positions[yIndex] = 4 + Math.random() * 1.2;
          positions[xIndex] = (Math.random() - 0.5) * 12;
          positions[zIndex] = (Math.random() - 0.5) * 12;
        }
      } else if (this.effectKind === 'sparks') {
        positions[yIndex] += this.effectVelocities[index] * delta;
        if (positions[yIndex] > 4) {
          positions[yIndex] = Math.random() * 0.3;
          positions[xIndex] = (Math.random() - 0.5) * 7;
          positions[zIndex] = (Math.random() - 0.5) * 7;
        }
      } else {
        positions[yIndex] += this.effectVelocities[index] * delta;
        positions[xIndex] += Math.sin(elapsed * 0.45 + index) * delta * 0.025;
        if (positions[yIndex] > 4.2) positions[yIndex] = 0.1;
      }
    }
    attribute.needsUpdate = true;
  }

  private async applyEnvironment(id: DramaSceneComposition['environmentPreset']): Promise<void> {
    if (!this.scene) return;
    const version = ++this.environmentVersion;
    const option = environmentById(id);
    try {
      const texture = await Promise.race([
        new HDRLoader().loadAsync(option.url),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('HDRI 加载超时')), 15000)),
      ]);
      if (this.disposed || version !== this.environmentVersion || !this.scene) {
        texture.dispose();
        return;
      }
      texture.mapping = THREE.EquirectangularReflectionMapping;
      const pmrem = new THREE.PMREMGenerator(this.renderer!);
      const envMap = pmrem.fromEquirectangular(texture).texture;
      pmrem.dispose();
      this.environmentTexture?.dispose();
      this.environmentTexture = envMap;
      this.scene.environment = envMap;
      this.scene.background = new THREE.Color(LIGHT_PRESETS[this.composition.lightPreset].fogColor);
      texture.dispose();
    } catch (error) {
      this.scene.background = new THREE.Color(LIGHT_PRESETS[this.composition.lightPreset].fogColor);
      this.events.onWarning?.(
        `${option.label}环境光加载失败，已使用本地灯光预设。${error instanceof Error ? error.message : ''}`,
      );
    }
  }

  private async loadEnvironmentModel(): Promise<void> {
    if (!this.scene) return;
    const asset = this.project.scenes.find((scene) => scene.id === this.shot.sceneId)?.modelAsset;
    if (!asset || asset.status !== 'ready' || asset.kind !== 'mesh' || !asset.assetId) return;
    const record = await loadDrama3dFile(asset.assetId);
    if (!record) throw new Error('场景 GLB 不在本机资产库，请重新导入');
    const gltf = await new GLTFLoader().parseAsync(await record.blob.arrayBuffer(), '');
    const holder = fitEnvironment(gltf.scene);
    holder.traverse((object) => {
      const surface = object as THREE.Mesh;
      if (!surface.isMesh) return;
      surface.castShadow = true;
      surface.receiveShadow = true;
    });
    if (this.disposed) {
      disposeObject(holder);
      return;
    }
    if (this.environmentModel) {
      this.scene.remove(this.environmentModel);
      disposeObject(this.environmentModel);
    }
    this.environmentModel = holder;
    this.scene.add(holder);
    this.syncSpacePreset();
    if (!this.composition.camera) this.frameScene(holder);
  }

  private frameScene(root: THREE.Object3D): void {
    if (!this.camera || !this.controls) return;
    const box = new THREE.Box3().setFromObject(root);
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const span = Math.max(2.4, size.x, size.z, size.y * 1.6);
    const target = new THREE.Vector3(
      center.x,
      Math.max(0.9, box.min.y + size.y * 0.34),
      center.z,
    );
    this.camera.position.set(
      center.x + span * 0.12,
      target.y + Math.max(0.65, span * 0.12),
      center.z + span * 0.32,
    );
    this.camera.fov = 46;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(target);
    this.controls.update();
  }

  private frameSpacePreset(kind: Exclude<DramaSceneSpacePreset, 'auto' | 'none'>): void {
    if (!this.camera || !this.controls) return;
    const cameraByKind = {
      carriage: {
        position: [0, 1.78, 2.9] as [number, number, number],
        target: [0, 1.15, 0] as [number, number, number],
        fov: 56,
      },
      alley: {
        position: [0, 1.85, 3.4] as [number, number, number],
        target: [0, 1.35, -0.4] as [number, number, number],
        fov: 58,
      },
      room: {
        position: [0, 1.75, 2.9] as [number, number, number],
        target: [0, 1.15, -0.4] as [number, number, number],
        fov: 52,
      },
    }[kind];
    this.camera.position.set(...cameraByKind.position);
    this.camera.fov = cameraByKind.fov;
    this.camera.updateProjectionMatrix();
    this.controls.target.set(...cameraByKind.target);
    this.controls.update();
  }

  private actorTransform(characterId: string): { x: number; z: number; rotationY: number } {
    const actor = this.shot.stage.actors.find((item) => item.characterId === characterId);
    const x = ((actor?.x ?? 0.5) - 0.5) * 5.4;
    const z = ((actor?.y ?? 0.58) - 0.5) * 4.2;
    const rotationY = actor?.facing === 'left'
      ? -Math.PI / 2
      : actor?.facing === 'right'
        ? Math.PI / 2
        : 0;
    return { x, z, rotationY };
  }

  private async loadCharacterModels(): Promise<void> {
    if (!this.scene) return;
    const outfit = outfitById(this.composition.outfitPresetId);
    const tasks = this.project.characters.map(async (character) => {
      const asset = character.modelAsset;
      if (!asset || (asset.kind !== 'vrm' && asset.kind !== 'mesh') || !asset.assetId) return;
      if (asset.status === 'missing') return;
      const actorTransform = this.actorTransform(character.id);
      const actorRoot = new THREE.Group();
      actorRoot.userData.characterId = character.id;
      actorRoot.position.set(actorTransform.x, 0, actorTransform.z);
      actorRoot.rotation.y = actorTransform.rotationY;
      let motionVrm: Awaited<ReturnType<typeof loadVrmFromBuffer>>['vrm'] | null = null;
      let motionHolder: THREE.Object3D | null = null;
      if (asset.source === 'builtin' || asset.status === 'proxy') {
        const meta = builtinVrmOf(asset.assetId);
        if (!meta) throw new Error(`${character.name} 的内置 VRM 资源不存在`);
        const response = await fetch(`/vrm/${meta.file}`);
        if (!response.ok) throw new Error(`${character.name} 的站位替身读取失败`);
        const loaded = await loadVrmFromBuffer(await response.arrayBuffer(), 1.78, { optimize: false });
        motionVrm = loaded.vrm;
        applyNeutralPose(loaded.vrm);
        const appearance = [
          character.baseAnchor,
          character.variants.find((variant) => variant.id === character.selectedVariantId)?.anchor || '',
          outfit.appearance,
        ].join(' ');
        applyDramaRigPalette(loaded.holder, paletteFromAppearance(appearance));
        this.vrmRuntimes.add(loaded.vrm as unknown as { update: (delta: number) => void; dispose?: () => void });
        motionHolder = loaded.holder;
        actorRoot.add(loaded.holder);
      } else {
        const record = await loadDrama3dFile(asset.assetId);
        if (!record) throw new Error(`${character.name} 的 3D 模型不在本机资产库`);
        let holder: THREE.Group;
        if (asset.format === 'vrm') {
          const loaded = await loadVrmFromBuffer(await record.blob.arrayBuffer(), 1.78, { optimize: false });
          holder = loaded.holder;
          motionVrm = loaded.vrm;
          applyNeutralPose(loaded.vrm);
          this.vrmRuntimes.add(loaded.vrm as unknown as { update: (delta: number) => void; dispose?: () => void });
        } else {
          const gltf = await new GLTFLoader().parseAsync(await record.blob.arrayBuffer(), '');
          holder = fitRoot(gltf.scene, 1.78);
        }
        const appearance = [
          character.baseAnchor,
          character.variants.find((variant) => variant.id === character.selectedVariantId)?.anchor || '',
          outfit.appearance,
        ].join(' ');
        applyDramaRigPalette(holder, paletteFromAppearance(appearance));
        motionHolder = holder;
        actorRoot.add(holder);
      }
      actorRoot.traverse((object) => {
        const surface = object as THREE.Mesh;
        if (!surface.isMesh) return;
        surface.castShadow = true;
        surface.receiveShadow = true;
      });
      if (this.disposed || !this.scene) {
        disposeObject(actorRoot);
        return;
      }
      this.characterModels.push(actorRoot);
      this.actorRoots.set(character.id, actorRoot);
      this.characterMotion.set(character.id, {
        characterId: character.id,
        vrm: motionVrm,
        holder: motionHolder || actorRoot,
        action: this.desiredCharacterActions.get(character.id) || 'idle',
        phase: Math.random() * Math.PI * 2,
      });
      this.scene.add(actorRoot);
    });
    const results = await Promise.allSettled(tasks);
    for (const result of results) {
      if (result.status === 'rejected') {
        this.events.onWarning?.(result.reason instanceof Error ? result.reason.message : String(result.reason));
      }
    }
  }

  private applyCharacterActions(): void {
    const elapsed = performance.now() * 0.001;
    for (const runtime of this.characterMotion.values()) {
      const t = elapsed + runtime.phase;
      const action = runtime.action;
      const vrm = runtime.vrm;
      if (vrm) {
        const set = (name: string, x: number, y: number, z: number) => {
          try {
            vrm.humanoid?.getNormalizedBoneNode(name as never)?.rotation.set(x, y, z);
          } catch {
            // 第三方 VRM 骨骼可能不完整，缺失骨骼不影响整体预演。
          }
        };
        set('spine', 0, 0, 0);
        set('chest', 0, 0, 0);
        set('neck', 0, 0, 0);
        set('head', 0, 0, 0);
        set('leftShoulder', 0, 0, 0.05);
        set('rightShoulder', 0, 0, -0.05);
        set('leftUpperArm', 0, -0.04, 1.3);
        set('rightUpperArm', 0, 0.04, -1.3);
        set('leftLowerArm', 0, -0.22, 0.06);
        set('rightLowerArm', 0, 0.22, -0.06);
        set('leftUpperLeg', 0, 0, 0);
        set('rightUpperLeg', 0, 0, 0);
        set('leftLowerLeg', 0, 0, 0);
        set('rightLowerLeg', 0, 0, 0);
        if (action === 'walk' || action === 'run') {
          const amplitude = action === 'run' ? 1.45 : 0.72;
          const swing = Math.sin(t * (action === 'run' ? 9 : 6));
          set('leftUpperArm', swing * 0.42, -0.04, 1.26 - amplitude * 0.08);
          set('rightUpperArm', -swing * 0.42, 0.04, -1.26 + amplitude * 0.08);
          set('leftUpperLeg', -swing * amplitude * 0.55, 0, 0);
          set('rightUpperLeg', swing * amplitude * 0.55, 0, 0);
          set('leftLowerLeg', Math.max(0, swing) * amplitude * 0.38, 0, 0);
          set('rightLowerLeg', Math.max(0, -swing) * amplitude * 0.38, 0, 0);
          runtime.holder.position.y = Math.abs(Math.sin(t * (action === 'run' ? 9 : 6))) * 0.028;
        } else if (action === 'wave') {
          set('leftUpperArm', -0.08, -0.14, -0.32);
          set('leftLowerArm', 0, 0.18, -0.58 + Math.sin(t * 9) * 0.22);
          set('rightUpperArm', 0, 0.04, -1.27);
        } else if (action === 'point') {
          set('rightUpperArm', 0.05, -0.16, 0.22);
          set('rightLowerArm', -0.2, 0.05, 0.08);
        } else if (action === 'talk') {
          set('leftUpperArm', 0, -0.04, 1.12 + Math.sin(t * 2.2) * 0.08);
          set('rightUpperArm', 0, 0.04, -1.12 - Math.sin(t * 2.6 + 0.8) * 0.1);
          set('rightLowerArm', -0.1, 0.18, -0.28 + Math.sin(t * 2.2) * 0.12);
          set('head', 0, Math.sin(t * 1.4) * 0.04, 0);
        } else if (action === 'sit') {
          set('leftUpperLeg', 1.25, 0, 0.08);
          set('rightUpperLeg', 1.25, 0, -0.08);
          set('leftLowerLeg', -1.28, 0, 0);
          set('rightLowerLeg', -1.28, 0, 0);
          set('leftUpperArm', 0, -0.04, 1.2);
          set('rightUpperArm', 0, 0.04, -1.2);
        } else if (action === 'bow') {
          set('spine', 0.46, 0, 0);
          set('chest', 0.22, 0, 0);
          set('neck', 0.12, 0, 0);
        } else if (action === 'look-left') {
          set('neck', 0, 0.18, 0);
          set('head', 0, 0.42, 0);
        } else if (action === 'look-right') {
          set('neck', 0, -0.18, 0);
          set('head', 0, -0.42, 0);
        } else {
          set('leftUpperArm', 0, -0.04, 1.3 + Math.sin(t * 1.2) * 0.012);
          set('rightUpperArm', 0, 0.04, -1.3 - Math.sin(t * 1.2) * 0.012);
        }
        runtime.holder.position.y = action === 'sit' ? -0.28 : (action === 'walk' || action === 'run'
          ? runtime.holder.position.y
          : 0);
      } else {
        runtime.holder.rotation.z = action === 'walk' || action === 'run'
          ? Math.sin(t * (action === 'run' ? 9 : 6)) * 0.025
          : 0;
      }
    }
  }

  setCharacterAction(characterId: string, action: DramaCharacterAction): void {
    this.desiredCharacterActions.set(characterId, action);
    const runtime = this.characterMotion.get(characterId);
    if (runtime) runtime.action = action;
  }

  getCharacterAction(characterId: string): DramaCharacterAction {
    return this.characterMotion.get(characterId)?.action || 'idle';
  }

  private sampleAnimationTrack(
    track: DramaSceneAnimationTrack,
    time: number,
  ): DramaSceneAnimationTrack['keyframes'][number] | null {
    const keyframes = [...track.keyframes].sort((a, b) => a.time - b.time);
    if (!keyframes.length) return null;
    if (time <= keyframes[0].time) return keyframes[0];
    const last = keyframes[keyframes.length - 1];
    if (time >= last.time) return last;
    const nextIndex = keyframes.findIndex((keyframe) => keyframe.time >= time);
    const next = keyframes[nextIndex];
    const previous = keyframes[Math.max(0, nextIndex - 1)];
    const span = Math.max(0.0001, next.time - previous.time);
    const progress = Math.max(0, Math.min(1, (time - previous.time) / span));
    const lerp = (from: number, to: number) => from + (to - from) * progress;
    return {
      id: previous.id,
      time,
      x: lerp(previous.x, next.x),
      y: lerp(previous.y, next.y),
      z: lerp(previous.z, next.z),
      rotationY: lerp(previous.rotationY, next.rotationY),
      scale: lerp(previous.scale, next.scale),
      ...(previous.action ? { action: previous.action } : {}),
    };
  }

  setAnimationTime(time: number | null): void {
    this.inertiaBodies.clear();
    this.animationTime = time === null
      ? null
      : Math.max(0, Math.min(this.composition.animation?.duration || 6, time));
    if (this.animationTime === null) {
      for (const prop of this.composition.props) {
        const root = this.propRoots.get(prop.id);
        if (!root) continue;
        root.position.set(prop.x, prop.y, prop.z);
        root.rotation.y = prop.rotationY;
        root.scale.setScalar(prop.scale);
      }
      for (const [characterId, root] of this.actorRoots) {
        const transform = this.actorTransform(characterId);
        root.position.set(transform.x, 0, transform.z);
        root.rotation.y = transform.rotationY;
        root.scale.setScalar(1);
        this.setCharacterAction(characterId, 'idle');
      }
      return;
    }
    for (const track of this.composition.animation?.tracks || []) {
      const sample = this.sampleAnimationTrack(track, this.animationTime);
      if (!sample) continue;
      const root = track.targetKind === 'prop'
        ? this.propRoots.get(track.targetId)
        : this.actorRoots.get(track.targetId);
      if (!root) continue;
      root.position.set(sample.x, sample.y, sample.z);
      root.rotation.y = sample.rotationY;
      root.scale.setScalar(sample.scale);
      if (track.targetKind === 'character') this.setCharacterAction(track.targetId, sample.action || 'idle');
    }
  }

  getObjectTransform(
    kind: 'prop' | 'character',
    id: string,
  ): { x: number; y: number; z: number; rotationY: number; scale: number } | null {
    const root = kind === 'prop' ? this.propRoots.get(id) : this.actorRoots.get(id);
    if (!root) return null;
    return {
      x: root.position.x,
      y: root.position.y,
      z: root.position.z,
      rotationY: root.rotation.y,
      scale: root.scale.x,
    };
  }

  setObjectTransform(
    kind: 'prop' | 'character',
    id: string,
    transform: Partial<{ x: number; y: number; z: number; rotationY: number; scale: number }>,
  ): void {
    const root = kind === 'prop' ? this.propRoots.get(id) : this.actorRoots.get(id);
    if (!root) return;
    if (Number.isFinite(transform.x)) root.position.x = Number(transform.x);
    if (Number.isFinite(transform.y)) root.position.y = Number(transform.y);
    if (Number.isFinite(transform.z)) root.position.z = Number(transform.z);
    if (Number.isFinite(transform.rotationY)) root.rotation.y = Number(transform.rotationY);
    if (Number.isFinite(transform.scale)) root.scale.setScalar(Math.max(0.1, Number(transform.scale)));
    this.renderFrame();
  }

  private syncProps(props: DramaSceneProp[]): void {
    if (!this.scene) return;
    for (const root of this.propRoots.values()) root.parent?.remove(root);
    const nextIds = new Set(props.map((prop) => prop.id));
    for (const [id, root] of this.propRoots) {
      if (nextIds.has(id)) continue;
      this.inertiaBodies.delete(root);
      disposeObject(root);
      this.propRoots.delete(id);
    }
    for (const prop of props) {
      let root = this.propRoots.get(prop.id);
      const contentSignature = `${this.composition.stylePreset}|${prop.kind}|${prop.assetId || ''}|${prop.textureAssetId || ''}`;
      if (root && root.userData.contentSignature !== contentSignature) {
        this.inertiaBodies.delete(root);
        disposeObject(root);
        this.propRoots.delete(prop.id);
        root = undefined;
      }
      if (!root) {
        root = createProp(prop.kind);
        if (this.composition.stylePreset === 'anime') applyAnimeOutlines(root);
        root.userData.propId = prop.id;
        root.userData.contentSignature = contentSignature;
        this.propRoots.set(prop.id, root);
        void this.hydratePropContent(prop, root);
      }
    }
    for (const prop of props) {
      const root = this.propRoots.get(prop.id);
      if (!root) continue;
      const parent = prop.parentId ? this.propRoots.get(prop.parentId) : null;
      if (parent && parent !== root) parent.add(root);
      else this.scene.add(root);
      root.position.set(prop.x, prop.y, prop.z);
      root.rotation.y = prop.rotationY;
      root.scale.setScalar(prop.scale);
    }
  }

  private async applyTextureToRoot(root: THREE.Object3D, texture: THREE.Texture): Promise<void> {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(2, 2);
    root.traverse((object) => {
      const surface = object as THREE.Mesh;
      if (!surface.isMesh) return;
      const materials = Array.isArray(surface.material) ? surface.material : surface.material ? [surface.material] : [];
      const nextMaterials = materials.map((item) => {
        const standard = (item.userData.shared ? item.clone() : item) as THREE.MeshStandardMaterial;
        standard.userData.shared = false;
        if (!standard.color || standard.transparent) return standard;
        standard.map = texture;
        standard.color.setHex(0xFFFFFF);
        standard.needsUpdate = true;
        return standard;
      });
      surface.material = Array.isArray(surface.material) ? nextMaterials : nextMaterials[0];
    });
  }

  private async hydratePropContent(prop: DramaSceneProp, root: THREE.Object3D): Promise<void> {
    const generation = Number(root.userData.contentGeneration || 0) + 1;
    root.userData.contentGeneration = generation;
    try {
      if (prop.kind === 'custom-model' && prop.assetId) {
        const record = await loadDrama3dFile(prop.assetId);
        if (!record) throw new Error(`自定义模型「${prop.assetName || prop.label}」不在本机素材库`);
        const gltf = await new GLTFLoader().parseAsync(await record.blob.arrayBuffer(), '');
        if (root.userData.contentGeneration !== generation) {
          disposeObject(gltf.scene);
          return;
        }
        for (const child of [...root.children]) {
          root.remove(child);
          disposeObject(child);
        }
        const holder = fitCustomProp(gltf.scene);
        holder.traverse((object) => {
          const surface = object as THREE.Mesh;
          if (!surface.isMesh) return;
          surface.castShadow = true;
          surface.receiveShadow = true;
        });
        if (this.composition.stylePreset === 'anime') {
          applyToonToRoot(holder);
          applyAnimeOutlines(holder);
        }
        root.add(holder);
      }
      if (prop.textureAssetId) {
        const textureRecord = await loadDramaTextureFile(prop.textureAssetId);
        if (!textureRecord) throw new Error(`贴图「${prop.textureName || prop.textureAssetId}」不在本机素材库`);
        const url = URL.createObjectURL(textureRecord.blob);
        try {
          const texture = await new THREE.TextureLoader().loadAsync(url);
          if (root.userData.contentGeneration !== generation) {
            texture.dispose();
            return;
          }
          await this.applyTextureToRoot(root, texture);
        } finally {
          URL.revokeObjectURL(url);
        }
      }
      delete root.userData.footprintRadius;
      delete root.userData.cullCenter;
      delete root.userData.cullRadius;
    } catch (error) {
      this.events.onWarning?.(error instanceof Error ? error.message : String(error));
    }
  }

  private inferredSpacePreset(): Exclude<DramaSceneSpacePreset, 'auto'> {
    if (this.composition.spacePreset !== 'auto') {
      return this.composition.spacePreset;
    }
    if (this.environmentModel) return 'none';
    const scene = this.project.scenes.find((item) => item.id === this.shot.sceneId);
    const text = `${scene?.name || ''} ${scene?.anchor || ''} ${this.shot.stage.location}`;
    if (/车厢|巴士|列车|车内/.test(text)) return 'carriage';
    if (/街|巷|路|桥|广场|码头/.test(text)) return 'alley';
    return 'room';
  }

  private syncSpacePreset(): void {
    if (!this.scene) return;
    const kind = this.inferredSpacePreset();
    this.updateFloorTexture(kind === 'carriage' || kind === 'room' ? 'tile' : 'asphalt');
    if (this.spaceModel?.userData.spacePreset === kind) return;
    if (this.spaceModel) {
      this.scene.remove(this.spaceModel);
      disposeObject(this.spaceModel);
      this.spaceModel = null;
    }
    if (kind === 'none') return;
    const next = createSpacePreset(kind);
    next.userData.spacePreset = kind;
    this.spaceModel = next;
    this.scene.add(next);
    if (!this.composition.camera) this.frameSpacePreset(kind);
    this.clampObjectsToSpace();
  }

  private updateFloorTexture(kind: 'tile' | 'asphalt'): void {
    if (!this.floor) return;
    const surface = this.floor.material as THREE.MeshStandardMaterial;
    if (surface.userData.surfaceKind === kind) return;
    surface.map?.dispose();
    surface.map = createDramaSurfaceTexture(kind, kind === 'tile' ? 0x6A655E : 0x363A3D, kind === 'tile' ? 6 : 8, kind === 'tile' ? 6 : 8);
    surface.userData.surfaceKind = kind;
    surface.needsUpdate = true;
  }

  private clampObjectsToSpace(): void {
    const bounds = this.walkableBounds();
    for (const [id, root] of this.propRoots) {
      if (root.parent !== this.scene) continue;
      const radius = this.footprintRadius(root) * 0.8;
      const x = Math.max(bounds.minX + radius, Math.min(bounds.maxX - radius, root.position.x));
      const z = Math.max(bounds.minZ + radius, Math.min(bounds.maxZ - radius, root.position.z));
      if (x === root.position.x && z === root.position.z) continue;
      root.position.set(x, 0, z);
      this.events.onTransformChange?.('prop', id, {
        x,
        y: 0,
        z,
        rotationY: root.rotation.y,
      });
    }
    for (const [id, root] of this.actorRoots) {
      const radius = 0.32;
      const x = Math.max(bounds.minX + radius, Math.min(bounds.maxX - radius, root.position.x));
      const z = Math.max(bounds.minZ + radius, Math.min(bounds.maxZ - radius, root.position.z));
      if (x === root.position.x && z === root.position.z) continue;
      root.position.set(x, 0, z);
      this.events.onTransformChange?.('character', id, {
        x,
        y: 0,
        z,
        rotationY: root.rotation.y,
      });
    }
  }

  private applyCamera(composition: DramaSceneComposition): void {
    if (!this.camera || !this.controls) return;
    const camera = composition.camera;
    if (camera) {
      this.camera.position.set(camera.x, camera.y, camera.z);
      this.camera.fov = camera.fov;
      this.controls.target.set(camera.targetX, camera.targetY, camera.targetZ);
    } else {
      this.camera.position.set(4.2, 2.25, 6.4);
      this.camera.fov = 42;
      this.controls.target.set(0, 1.05, 0);
    }
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  updateComposition(next: DramaSceneComposition): void {
    const previousEnvironment = this.composition.environmentPreset;
    const previousLight = this.composition.lightPreset;
    const previousSpace = this.composition.spacePreset;
    const previousStyle = this.composition.stylePreset;
    const previousEffect = this.composition.effectPreset;
    this.composition = next;
    // 材质工厂按风格分流，必须在 syncProps 之前生效；切风格时道具按签名重建并重描边。
    setActiveSceneStyle(next.stylePreset);
    this.syncProps(next.props);
    if (previousLight !== next.lightPreset) this.applyLighting(next.lightPreset);
    if (previousStyle !== next.stylePreset) this.applyStylePreset(next.stylePreset);
    if (previousEnvironment !== next.environmentPreset) void this.applyEnvironment(next.environmentPreset);
    if (previousSpace !== next.spacePreset) this.syncSpacePreset();
    if (previousEffect !== next.effectPreset) {
      this.syncEffect(next.effectPreset);
      this.applyLighting(next.lightPreset);
    }
    if (this.animationTime !== null) this.setAnimationTime(this.animationTime);
  }

  resetCamera(): void {
    const spaceKind = this.inferredSpacePreset();
    if (spaceKind !== 'none') {
      this.frameSpacePreset(spaceKind);
      return;
    }
    if (this.environmentModel) {
      this.frameScene(this.environmentModel);
      return;
    }
    this.applyCamera({ ...this.composition, camera: undefined });
  }

  getCameraSnapshot(): DramaSceneComposition['camera'] {
    if (!this.camera || !this.controls) return undefined;
    return {
      x: this.camera.position.x,
      y: this.camera.position.y,
      z: this.camera.position.z,
      targetX: this.controls.target.x,
      targetY: this.controls.target.y,
      targetZ: this.controls.target.z,
      fov: this.camera.fov,
    };
  }

  setCameraSnapshot(snapshot: NonNullable<DramaSceneComposition['camera']>): void {
    this.applyCamera({ ...this.composition, camera: snapshot });
  }

  private pointerRaycaster(event: PointerEvent): THREE.Raycaster | null {
    if (!this.camera) return null;
    const rect = this.canvas.getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(pointer, this.camera);
    return raycaster;
  }

  private groundPoint(event: PointerEvent): THREE.Vector3 | null {
    const raycaster = this.pointerRaycaster(event);
    if (!raycaster) return null;
    return raycaster.ray.intersectPlane(
      new THREE.Plane(new THREE.Vector3(0, 1, 0), 0),
      new THREE.Vector3(),
    );
  }

  private objectDragPoint(event: PointerEvent, root: THREE.Object3D): THREE.Vector3 | null {
    const world = this.groundPoint(event);
    if (!world) return null;
    if (root.parent && root.parent !== this.scene) {
      root.parent.updateMatrixWorld(true);
      return root.parent.worldToLocal(world.clone());
    }
    return world;
  }

  private pickObject(
    event: PointerEvent,
  ): { kind: 'prop' | 'character'; id: string; root: THREE.Object3D } | null {
    if (!this.scene) return null;
    const raycaster = this.pointerRaycaster(event);
    if (!raycaster) return null;
    const roots = [...this.propRoots.values(), ...this.actorRoots.values()].filter((root) => root.visible);
    const hits = raycaster.intersectObjects(roots, true);
    let object: THREE.Object3D | null = hits[0]?.object || null;
    while (object && !object.userData.propId && !object.userData.characterId) object = object.parent;
    if (object?.userData.propId) {
      return {
        kind: 'prop',
        id: String(object.userData.propId),
        root: this.propRoots.get(String(object.userData.propId)) || object,
      };
    }
    if (object?.userData.characterId) {
      return {
        kind: 'character',
        id: String(object.userData.characterId),
        root: this.actorRoots.get(String(object.userData.characterId)) || object,
      };
    }
    return null;
  }

  private resize(): void {
    const host = this.canvas.parentElement;
    if (!this.renderer || !this.camera || !host) return;
    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    this.renderer.setSize(width, height, false);
    this.composer?.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderFrame();
  }

  private updateTurntable(): void {
    if (!this.recording || !this.camera || !this.controls) return;
    const elapsed = Math.min(
      this.recording.durationSec,
      (performance.now() - this.recording.startedAt) / 1000,
    );
    const angle = this.recording.startAngle + (elapsed / this.recording.durationSec) * Math.PI * 2;
    this.camera.position.set(
      this.recording.target.x + Math.sin(angle) * this.recording.radius,
      this.recording.height,
      this.recording.target.z + Math.cos(angle) * this.recording.radius,
    );
    this.camera.lookAt(this.recording.target);
  }

  private targetAspect(): number {
    if (this.project.aspect === '16:9') return 16 / 9;
    if (this.project.aspect === '1:1') return 1;
    return 9 / 16;
  }

  private sourceCrop(): { x: number; y: number; width: number; height: number } {
    const width = this.canvas.width;
    const height = this.canvas.height;
    const aspect = this.targetAspect();
    if (width / height > aspect) {
      const cropWidth = height * aspect;
      return { x: (width - cropWidth) / 2, y: 0, width: cropWidth, height };
    }
    const cropHeight = width / aspect;
    return { x: 0, y: (height - cropHeight) / 2, width, height: cropHeight };
  }

  private exportSize(maxLongEdge: number): { width: number; height: number } {
    const aspect = this.targetAspect();
    if (aspect >= 1) {
      return {
        width: Math.round(maxLongEdge / 2) * 2,
        height: Math.round((maxLongEdge / aspect) / 2) * 2,
      };
    }
    return {
      width: Math.round((maxLongEdge * aspect) / 2) * 2,
      height: Math.round(maxLongEdge / 2) * 2,
    };
  }

  private drawExportFrame(): void {
    if (!this.exportContext || !this.exportCanvas) return;
    const crop = this.sourceCrop();
    this.exportContext.drawImage(
      this.canvas,
      crop.x,
      crop.y,
      crop.width,
      crop.height,
      0,
      0,
      this.exportCanvas.width,
      this.exportCanvas.height,
    );
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.animate);
    this.updateTurntable();
    if (!this.recording) this.controls?.update();
    this.constrainCameraToSpace();
    this.timer.update();
    const delta = Math.min(0.05, this.timer.getDelta());
    this.updateEffect(delta);
    this.updateInertia(delta);
    for (const runtime of this.vrmRuntimes) runtime.update(delta);
    this.applyCharacterActions();
    if (performance.now() - this.lastVisibilityUpdate > 220) this.updateVisibilityCulling();
    this.renderFrame();
  };

  private updateVisibilityCulling(): void {
    if (!this.camera || !this.scene) return;
    this.lastVisibilityUpdate = performance.now();
    this.camera.updateMatrixWorld();
    const frustum = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse),
    );
    const roots = [...this.propRoots.values(), ...this.actorRoots.values()]
      .filter((root) => root.parent === this.scene);
    for (const root of roots) {
      if (Number.isFinite(root.userData.cullRadius) && root.userData.cullCenter instanceof THREE.Vector3) {
        const scale = root.getWorldScale(new THREE.Vector3());
        const radius = Math.max(0.35, Number(root.userData.cullRadius) * Math.max(scale.x, scale.y, scale.z));
        const center = root.localToWorld((root.userData.cullCenter as THREE.Vector3).clone());
        const distance = this.camera.position.distanceTo(center);
        const maxDistance = 24 + radius * 7;
        root.visible = distance <= maxDistance && frustum.intersectsSphere(new THREE.Sphere(center, radius));
        continue;
      }
      const sphere = new THREE.Box3().setFromObject(root).getBoundingSphere(new THREE.Sphere());
      if (!Number.isFinite(sphere.radius) || sphere.radius <= 0) {
        root.visible = true;
        continue;
      }
      const scale = root.getWorldScale(new THREE.Vector3()).length() / Math.sqrt(3);
      const centerLocal = sphere.center.clone();
      root.worldToLocal(centerLocal);
      root.userData.cullCenter = centerLocal;
      root.userData.cullRadius = Math.max(0.2, sphere.radius / Math.max(0.01, scale));
      const distance = this.camera.position.distanceTo(sphere.center);
      const maxDistance = 24 + sphere.radius * 7;
      root.visible = distance <= maxDistance && frustum.intersectsSphere(sphere);
    }
  }

  private renderFrame(): void {
    if (!this.renderer || !this.scene || !this.camera) return;
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
    this.drawExportFrame();
  }

  captureStill(maxEdge = 1920): { dataUrl: string; width: number; height: number } {
    this.renderFrame();
    const crop = this.sourceCrop();
    const size = this.exportSize(maxEdge);
    const out = document.createElement('canvas');
    out.width = size.width;
    out.height = size.height;
    const context = out.getContext('2d');
    if (!context) throw new Error('演播帧画布创建失败');
    context.drawImage(
      this.canvas,
      crop.x,
      crop.y,
      crop.width,
      crop.height,
      0,
      0,
      out.width,
      out.height,
    );
    return { dataUrl: out.toDataURL('image/png'), width: out.width, height: out.height };
  }

  async recordTurntable(
    durationSec = 4,
    onProgress?: (progress: number) => void,
  ): Promise<{ dataUrl: string; mimeType: string; width: number; height: number; durationSec: number }> {
    if (!this.camera || !this.controls || typeof MediaRecorder === 'undefined') {
      throw new Error('当前运行环境不支持画布视频录制');
    }
    const exportSize = this.exportSize(1280);
    this.exportCanvas = document.createElement('canvas');
    this.exportCanvas.width = exportSize.width;
    this.exportCanvas.height = exportSize.height;
    this.exportContext = this.exportCanvas.getContext('2d');
    if (!this.exportContext) throw new Error('转台视频导出画布创建失败');
    this.drawExportFrame();
    const capture = (this.exportCanvas as HTMLCanvasElement & {
      captureStream?: (fps?: number) => MediaStream;
    }).captureStream;
    if (!capture) {
      this.exportCanvas = null;
      this.exportContext = null;
      throw new Error('当前运行环境不支持 canvas.captureStream');
    }
    let stream: MediaStream | null = null;
    try {
      stream = capture.call(this.exportCanvas, 30);
      const preferred = 'video/webm;codecs=vp9';
      const fallback = 'video/webm;codecs=vp8';
      const mimeType = MediaRecorder.isTypeSupported(preferred)
        ? preferred
        : MediaRecorder.isTypeSupported(fallback)
          ? fallback
          : 'video/webm';
      const recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: 6_000_000,
      });
      const chunks: Blob[] = [];
      const target = this.controls.target.clone();
      const delta = this.camera.position.clone().sub(target);
      const radius = Math.max(1, Math.hypot(delta.x, delta.z));
      const animation = this.composition.animation;
      if (!animation?.tracks.some((track) => track.keyframes.length)) {
        this.recording = {
          startedAt: performance.now(),
          durationSec,
          startAngle: Math.atan2(delta.x, delta.z),
          radius,
          height: this.camera.position.y,
          target,
        };
      }
      const stopped = new Promise<void>((resolve, reject) => {
        recorder.addEventListener('stop', () => resolve(), { once: true });
        recorder.addEventListener('error', () => reject(new Error('预演视频录制失败')), { once: true });
      });
      recorder.addEventListener('dataavailable', (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      });
      recorder.start(250);
      const startedAt = performance.now();
      await new Promise<void>((resolve) => {
        const tick = () => {
          const progress = Math.min(1, (performance.now() - startedAt) / (durationSec * 1000));
          if (animation?.tracks.some((track) => track.keyframes.length)) {
            this.setAnimationTime(progress * animation.duration);
          }
          onProgress?.(progress);
          if (progress >= 1) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      recorder.stop();
      await stopped;
      this.recording = null;
      if (!animation?.tracks.some((track) => track.keyframes.length)) {
        this.camera.position.set(
          target.x + Math.sin(Math.atan2(delta.x, delta.z)) * radius,
          this.camera.position.y,
          target.z + Math.cos(Math.atan2(delta.x, delta.z)) * radius,
        );
        this.controls.target.copy(target);
        this.controls.update();
      }
      this.setAnimationTime(null);
      const blob = new Blob(chunks, { type: mimeType });
      if (!blob.size) throw new Error('预演视频为空');
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error || new Error('预演视频读取失败'));
        reader.readAsDataURL(blob);
      });
      return {
        dataUrl,
        mimeType,
        width: exportSize.width,
        height: exportSize.height,
        durationSec,
      };
    } catch (error) {
      this.recording = null;
      throw error;
    } finally {
      stream?.getTracks().forEach((track) => track.stop());
      this.exportCanvas = null;
      this.exportContext = null;
    }
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.environmentVersion += 1;
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerUp);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.controls?.dispose();
    this.controls = null;
    for (const runtime of this.vrmRuntimes) runtime.dispose?.();
    this.vrmRuntimes.clear();
    this.inertiaBodies.clear();
    for (const model of this.characterModels) disposeObject(model);
    this.characterModels = [];
    if (this.environmentModel) disposeObject(this.environmentModel);
    this.environmentModel = null;
    if (this.spaceModel) disposeObject(this.spaceModel);
    this.spaceModel = null;
    if (this.effectPoints) disposeObject(this.effectPoints);
    this.effectPoints = null;
    this.effectVelocities = null;
    for (const root of this.propRoots.values()) disposeObject(root);
    this.propRoots.clear();
    if (this.scene) {
      this.scene.traverse((object) => {
        const value = object as THREE.Mesh;
        if (!value.isMesh) return;
        value.geometry?.dispose();
        const materials = Array.isArray(value.material) ? value.material : value.material ? [value.material] : [];
        materials.forEach((item) => item.dispose());
      });
    }
    this.environmentTexture?.dispose();
    this.environmentTexture = null;
    this.composer?.dispose();
    this.composer = null;
    this.bloomPass = null;
    this.renderer?.dispose();
    this.timer.dispose();
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.floor = null;
  }
}
