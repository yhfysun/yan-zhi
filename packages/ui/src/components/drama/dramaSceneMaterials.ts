import * as THREE from 'three';
import type { DramaSceneStylePreset } from '@yan-zhi/shared';
import { createDramaSurfaceTexture, type DramaSurfaceTextureKind } from './dramaSceneTextures';
import { toonMaterial, type DramaSurfaceMaterial } from './dramaSceneToon';

// 材质工厂：从渲染器中拆出的公共层，供渲染器与道具注册表（dramaSceneProps）共用。
// 所有工厂按参数哈希缓存，并在 userData.shared 标记共享，dispose 时跳过。

const materialCache = new Map<string, DramaSurfaceMaterial>();
const physicalMaterialCache = new Map<string, THREE.MeshPhysicalMaterial>();
const animeTexturedCache = new Map<string, THREE.MeshToonMaterial>();

/** 当前构建道具/空间使用的画面风格；anime 时材质工厂输出卡通材质。 */
let activeSceneStyle: DramaSceneStylePreset = 'cinematic';

export function setActiveSceneStyle(style: DramaSceneStylePreset): void {
  activeSceneStyle = style;
}

export function material(color: number, roughness = 0.72, metalness = 0.02, emissive = 0x000000): DramaSurfaceMaterial {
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

export function texturedMaterial(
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
  const bumpKinds = new Set([
    'wood',
    'fabric',
    'concrete',
    'asphalt',
    'tile',
    'ceramic',
    'plaster',
    'leather',
    'brick',
    'leaves',
  ]);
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

export function physicalMaterial(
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

export function glassMaterial(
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

export function emissiveMaterial(color: number, emissive: number, intensity: number): DramaSurfaceMaterial {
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

export function tubeBetween(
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

export function mesh(geometry: THREE.BufferGeometry, surface: THREE.Material): THREE.Mesh {
  const result = new THREE.Mesh(geometry, surface);
  result.castShadow = true;
  result.receiveShadow = true;
  return result;
}

/**
 * 按「顶点位置哈希」抖动几何体顶点：重复顶点（非索引多面体）得到相同偏移，
 * 既打破球体的几何感，又不会撕开面片。
 */
export function jitterGeometry(geometry: THREE.BufferGeometry, amount: number, seed = 7): THREE.BufferGeometry {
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
