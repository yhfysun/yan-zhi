import * as THREE from 'three';

/**
 * 动漫（anime）风格的卡通渲染辅助：
 * - 三阶灰度色阶图供 MeshToonMaterial 做 cel shading。
 * - toonMaterial 工厂（带缓存，key 语义与 dramaSceneRenderer 的 materialCache 一致）。
 * - applyToonToRoot：把整棵子树（含用户 GLB）换成熟卡通材质，保留原贴图与自发光。
 * - applyAnimeOutlines：反向壳描边（几何沿法线外扩 + BackSide 黑壳）。
 */

export type DramaSurfaceMaterial = THREE.MeshStandardMaterial | THREE.MeshToonMaterial;

let toonGradient: THREE.DataTexture | null = null;

export function toonGradientMap(): THREE.DataTexture {
  if (!toonGradient) {
    // 四阶色阶 + 较近的亮度差：保留 cel 硬边但不至于塑料玩具感。
    const data = new Uint8Array([96, 158, 214, 255]);
    toonGradient = new THREE.DataTexture(data, 4, 1, THREE.RedFormat);
    toonGradient.minFilter = THREE.NearestFilter;
    toonGradient.magFilter = THREE.NearestFilter;
    toonGradient.generateMipmaps = false;
    toonGradient.needsUpdate = true;
  }
  return toonGradient;
}

const toonCache = new Map<string, THREE.MeshToonMaterial>();

export interface ToonMaterialOptions {
  map?: THREE.Texture | null;
  emissive?: number;
  emissiveIntensity?: number;
  /** 0~1，动漫配色整体亮度微调。 */
  tone?: number;
}

export function toonMaterial(color: number, options: ToonMaterialOptions = {}): THREE.MeshToonMaterial {
  const key = `toon:${color}:${options.map?.uuid || '0'}:${options.emissive || 0}:${options.emissiveIntensity || 0}:${options.tone ?? 1}`;
  const cached = toonCache.get(key);
  if (cached) return cached;
  const tuned = new THREE.Color(color);
  const hsl = { h: 0, s: 0, l: 0 };
  tuned.getHSL(hsl);
  // 动漫配色：适度提饱和提亮，避免高饱和塑料玩具感。
  tuned.setHSL(hsl.h, Math.min(1, hsl.s * 1.22 + 0.04), Math.min(0.9, hsl.l * (options.tone ?? 1) * 1.08 + 0.03));
  const created = new THREE.MeshToonMaterial({
    color: tuned,
    gradientMap: toonGradientMap(),
    ...(options.map ? { map: options.map } : {}),
    ...(options.emissive
      ? { emissive: options.emissive, emissiveIntensity: options.emissiveIntensity || 1 }
      : {}),
  });
  created.userData.shared = true;
  toonCache.set(key, created);
  return created;
}

export function clearToonCache(): void {
  for (const material of toonCache.values()) material.dispose();
  toonCache.clear();
}

/** 主题色按动漫观感提饱和；供非 toon 场景（灯光色、雾色）复用。 */
export function saturateColor(color: number, saturationBoost = 1.35): number {
  const tuned = new THREE.Color(color);
  const hsl = { h: 0, s: 0, l: 0 };
  tuned.getHSL(hsl);
  tuned.setHSL(hsl.h, Math.min(1, hsl.s * saturationBoost + 0.04), hsl.l);
  return tuned.getHex();
}

function shouldOutline(surface: THREE.Mesh): boolean {
  const material = surface.material;
  if (!material || Array.isArray(material)) return false;
  if (material.userData.noOutline) return false;
  if (surface.userData.part === 'water' || surface.userData.part === 'coffee') return false;
  const standard = material as THREE.MeshStandardMaterial;
  if (standard.transparent) return false;
  if ((standard.emissiveIntensity || 0) > 0.25) return false;
  return true;
}

function outlineGeometry(source: THREE.BufferGeometry, thickness: number): THREE.BufferGeometry | null {
  const position = source.getAttribute('position');
  const normal = source.getAttribute('normal');
  if (!position || !normal) return null;
  const result = source.clone();
  const positions = result.getAttribute('position') as THREE.BufferAttribute;
  const normals = result.getAttribute('normal') as THREE.BufferAttribute;
  for (let index = 0; index < positions.count; index += 1) {
    const nx = normals.getX(index);
    const ny = normals.getY(index);
    const nz = normals.getZ(index);
    positions.setXYZ(
      index,
      positions.getX(index) + nx * thickness,
      positions.getY(index) + ny * thickness,
      positions.getZ(index) + nz * thickness,
    );
  }
  positions.needsUpdate = true;
  return result;
}

let outlineMaterial: THREE.MeshBasicMaterial | null = null;

function getOutlineMaterial(): THREE.MeshBasicMaterial {
  if (!outlineMaterial) {
    // 描边用暖调深灰而非纯黑，贴近动画手绘线稿的柔和线条。
    outlineMaterial = new THREE.MeshBasicMaterial({
      color: 0x2e2836,
      side: THREE.BackSide,
    });
    outlineMaterial.userData.shared = true;
    outlineMaterial.userData.noOutline = true;
  }
  return outlineMaterial;
}

/**
 * 给道具子树加反向壳描边。厚度按每个几何体的包围球自适应：
 * 小物件 0.008m，大道具最高 0.035m，保证远景和建筑立面都有可见轮廓。
 */
export function applyAnimeOutlines(root: THREE.Object3D, thickness = 0.014): void {
  const surfaceMaterial = getOutlineMaterial();
  const targets: THREE.Mesh[] = [];
  root.traverse((object) => {
    const surface = object as THREE.Mesh;
    if (surface.isMesh && shouldOutline(surface)) targets.push(surface);
  });
  for (const surface of targets) {
    if (!surface.geometry.boundingSphere) surface.geometry.computeBoundingSphere();
    const radius = surface.geometry.boundingSphere?.radius || 0.3;
    // 细描边：动画线稿感，避免粗黑描边带来的贴纸玩具感。
    const meshThickness = Math.max(0.007, Math.min(0.04, radius * 0.04));
    const geometry = outlineGeometry(surface.geometry, meshThickness);
    if (!geometry) continue;
    const shell = new THREE.Mesh(geometry, surfaceMaterial);
    shell.castShadow = false;
    shell.receiveShadow = false;
    shell.userData.noOutline = true;
    surface.add(shell);
  }
}

/** 判断子树是否已经带描边（避免风格切换重复克隆几何）。 */
export function hasAnimeOutlines(root: THREE.Object3D): boolean {
  let found = false;
  root.traverse((object) => {
    if ((object as THREE.Mesh).userData?.noOutline) found = true;
  });
  return found;
}

/**
 * 把子树上的 PBR 材质换成 toon 材质（保留贴图与自发光），用于用户 GLB 模型的动漫化。
 * 共享缓存材质按参数命中，不会无限增长。
 */
export function applyToonToRoot(root: THREE.Object3D): void {
  root.traverse((object) => {
    const surface = object as THREE.Mesh;
    if (!surface.isMesh) return;
    const materials = Array.isArray(surface.material) ? surface.material : [surface.material];
    const next = materials.map((item) => {
      const standard = item as THREE.MeshStandardMaterial;
      if (!standard || standard.transparent || standard.userData.shared) return item;
      return toonMaterial(
        typeof standard.color?.getHex === 'function' ? standard.color.getHex() : 0xcccccc,
        {
          map: standard.map || null,
          emissive: standard.emissive?.getHex?.() || 0,
          emissiveIntensity: standard.emissiveIntensity || 0,
        },
      );
    });
    surface.material = Array.isArray(surface.material) ? next : next[0];
  });
}
