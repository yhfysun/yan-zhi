import * as THREE from 'three';
import type {
  FreeModelMaterial,
  FreeModelObject,
  FreePolyMesh,
  FreeTextureLayer,
} from './freeModelDocument';
import { faceNormals, meshBounds, projectPointUv, transformUv } from './freeModelUv';

/**
 * 纹理工厂：把 C4D 风格的纹理层（噪波/渐变/棋盘/砖块/图像）烘焙为画布，
 * 叠加 BodyPaint 笔迹层，产出 THREE.CanvasTexture。全部派生自文档 JSON，
 * 不引入额外二进制资产，符合确定性回放约定。
 */

function createCanvas(size: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

function hexToRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.replace('#', ''), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function mixRgb(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function valueNoise(x: number, y: number, seed: number): number {
  const hash = (ix: number, iy: number): number => {
    let h = ix * 374761393 + iy * 668265263 + seed * 1013904223;
    h = (h ^ (h >> 13)) * 1274126177;
    h ^= h >> 16;
    return (h >>> 0) / 4294967295;
  };
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const top = hash(x0, y0) + (hash(x0 + 1, y0) - hash(x0, y0)) * sx;
  const bottom = hash(x0, y0 + 1) + (hash(x0 + 1, y0 + 1) - hash(x0, y0 + 1)) * sx;
  return top + (bottom - top) * sy;
}

function fract(value: number): number {
  return value - Math.floor(value);
}

/** 同步烘焙程序化纹理层（image 类型由贴图缓存异步合成，这里先铺 colorA 兜底）。 */
export function bakeTextureLayer(layer: FreeTextureLayer, size: number): HTMLCanvasElement {
  const canvas = createCanvas(size);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const colorA = hexToRgb(layer.colorA);
  const colorB = hexToRgb(layer.colorB);
  if (layer.kind === 'image') {
    ctx.fillStyle = layer.colorA;
    ctx.fillRect(0, 0, size, size);
    return canvas;
  }
  const image = ctx.createImageData(size, size);
  const scale = Math.max(1, Math.min(16, layer.scale));
  const soft = Math.max(0, Math.min(1, layer.softness));
  for (let py = 0; py < size; py += 1) {
    const v = py / (size - 1 || 1);
    for (let px = 0; px < size; px += 1) {
      const u = px / (size - 1 || 1);
      let t = 0;
      if (layer.kind === 'noise') {
        let amplitude = 1;
        let frequency = scale;
        let total = 0;
        let weight = 0;
        for (let octave = 0; octave < 4; octave += 1) {
          total += valueNoise(u * frequency, v * frequency, layer.seed + octave * 101) * amplitude;
          weight += amplitude;
          amplitude *= 0.5;
          frequency *= 2;
        }
        t = total / weight;
        t = Math.min(1, Math.max(0, (t - 0.5) * (1 + 2 * (1 - soft)) + 0.5));
      } else if (layer.kind === 'gradient') {
        const raw = layer.direction === 'u'
          ? u
          : layer.direction === 'v'
            ? 1 - v
            : Math.min(1, Math.hypot(u - 0.5, v - 0.5) * 2);
        t = fract(raw * scale);
      } else if (layer.kind === 'checker') {
        const cells = Math.max(1, Math.round(scale * 2));
        const su = u * cells;
        const sv = v * cells;
        const inside = (Math.floor(su) + Math.floor(sv)) % 2 === 0;
        const edge = Math.min(fract(su), 1 - fract(su), fract(sv), 1 - fract(sv));
        const blend = soft > 1e-3 ? Math.min(1, edge / (soft * 0.5)) : 1;
        t = inside ? blend : 1 - blend;
      } else {
        // brick：奇数行错开半砖，灰缝宽度随柔和度增大
        const columns = Math.max(1, Math.round(scale));
        const rows = Math.max(1, Math.round(scale / 2));
        const row = Math.floor(v * rows);
        const shifted = u + (row % 2 ? 0.5 / columns : 0);
        const cellU = fract(shifted * columns);
        const cellV = fract(v * rows);
        const mortar = 0.06 + soft * 0.12;
        t = cellU < mortar || cellV < mortar ? 0 : 1;
      }
      const rgb = mixRgb(colorB, colorA, Math.min(1, Math.max(0, t)));
      const index = (py * size + px) * 4;
      image.data[index] = rgb[0];
      image.data[index + 1] = rgb[1];
      image.data[index + 2] = rgb[2];
      image.data[index + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

const imageCache = new Map<string, Promise<HTMLImageElement>>();

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  const existing = imageCache.get(dataUrl);
  if (existing) return existing;
  const task = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('纹理图片加载失败'));
    img.src = dataUrl;
  });
  imageCache.set(dataUrl, task);
  if (imageCache.size > 48) {
    const oldest = imageCache.keys().next().value;
    if (oldest !== undefined) imageCache.delete(oldest);
  }
  return task;
}

function layerSignature(material: FreeModelMaterial): string {
  const { paint: _paint, seams: _seams, ...rest } = material;
  return JSON.stringify(rest);
}

interface TextureEntry {
  final: HTMLCanvasElement;
  context: CanvasRenderingContext2D | null;
  base: HTMLCanvasElement | null;
  baseKey: string;
  paint: HTMLCanvasElement | null;
  paintSource: string | null;
  texture: THREE.CanvasTexture;
  lastUsed: number;
  touched: boolean;
  painted: boolean;
  lastSerialized: string | null;
}

const entries = new Map<string, TextureEntry>();
let clock = 0;

function createEntry(objectId: string, resolution: number): TextureEntry {
  const final = createCanvas(resolution);
  const context = final.getContext('2d');
  const texture = new THREE.CanvasTexture(final);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return { final, context, base: null, baseKey: '', paint: null, paintSource: null, texture, lastUsed: ++clock, touched: false, painted: false, lastSerialized: null };
}

function compose(entry: TextureEntry, size: number): void {
  const ctx = entry.context;
  if (!ctx) return;
  ctx.clearRect(0, 0, size, size);
  if (entry.base) ctx.drawImage(entry.base, 0, 0, size, size);
  else {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
  }
  if (entry.paint) ctx.drawImage(entry.paint, 0, 0, size, size);
  entry.texture.needsUpdate = true;
}

/**
 * 取得对象的合成纹理（基础纹理 × 笔迹层）。纹理层或分辨率变化时重建烘焙。
 */
export function ensureObjectTexture(object: FreeModelObject): TextureEntry | null {
  const material = object.material;
  if (!material) return null;
  const resolution = material.paint?.resolution || 512;
  let entry = entries.get(object.id);
  if (entry && entry.final.width !== resolution) {
    entry.texture.dispose();
    entries.delete(object.id);
    entry = undefined;
  }
  if (!entry) {
    entry = createEntry(object.id, resolution);
    entries.set(object.id, entry);
  }
  entry.lastUsed = ++clock;
  entry.touched = true;
  const size = entry.final.width;
  const signature = layerSignature(material);
  if (entry.baseKey !== signature) {
    entry.baseKey = signature;
    if (material.texture) {
      entry.base = bakeTextureLayer(material.texture, size);
      if (material.texture.kind === 'image' && material.texture.image) {
        const dataUrl = material.texture.image;
        const captured = entry;
        void loadImage(dataUrl).then((img) => {
          if (captured.baseKey !== signature) return;
          const ctx = captured.base?.getContext('2d');
          if (!ctx || !captured.base) return;
          ctx.clearRect(0, 0, size, size);
          ctx.drawImage(img, 0, 0, size, size);
          captured.touched = true;
          compose(captured, size);
        }).catch(() => { /* 保留 colorA 兜底 */ });
      }
    } else {
      entry.base = null;
    }
    entry.paint = null;
    entry.paintSource = null;
  }
  const paintData = material.paint?.image || null;
  if (entry.paintSource !== paintData) {
    entry.paintSource = paintData;
    if (paintData && paintData === entry.lastSerialized && entry.paint) {
      // 刚序列化回写的数据不必重新解码
      entry.painted = false;
    } else if (paintData) {
      const captured = entry;
      const canvas = createCanvas(size);
      const ctx = canvas.getContext('2d');
      entry.paint = ctx ? canvas : null;
      void loadImage(paintData).then((img) => {
        if (captured.paintSource !== paintData) return;
        ctx?.drawImage(img, 0, 0, size, size);
        compose(captured, size);
      }).catch(() => { /* 忽略损坏的笔迹层 */ });
    } else {
      entry.paint = null;
    }
  }
  compose(entry, size);
  return entry;
}

export interface FreePaintBrush {
  color: string;
  /** 半径，UV 归一化单位（相对纹理画布宽度的比例）。 */
  radius: number;
  strength: number;
  erase: boolean;
}

/** 3D 视口笔刷落点：uv 为 0–1 纹理坐标（已含平铺偏移后的 wrap 由调用方处理）。 */
export function stampObjectPaint(
  object: FreeModelObject,
  uv: [number, number],
  brush: FreePaintBrush,
): boolean {
  const entry = ensureObjectTexture(object);
  const material = object.material;
  if (!entry || !material) return false;
  const size = entry.final.width;
  if (!entry.paint) {
    entry.paint = createCanvas(size);
    entry.paintSource = material.paint?.image || null;
  }
  const ctx = entry.paint.getContext('2d');
  if (!ctx) return false;
  const x = fract(uv[0]) * size;
  const y = (1 - fract(uv[1])) * size;
  const radius = Math.max(1, brush.radius * size);
  ctx.save();
  ctx.globalCompositeOperation = brush.erase ? 'destination-out' : 'source-over';
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  const rgb = hexToRgb(brush.color);
  gradient.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${Math.min(1, Math.max(0.05, brush.strength))})`);
  gradient.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  entry.touched = true;
  entry.painted = true;
  compose(entry, size);
  return true;
}

/** 笔迹层导出 PNG dataURL；未画过返回 null。 */
export function serializeObjectPaint(object: FreeModelObject): string | null {
  const entry = entries.get(object.id);
  if (!entry?.paint || !entry.painted) return null;
  const data = entry.paint.toDataURL('image/png');
  entry.lastSerialized = data;
  return data;
}

/** 合成后的最终贴图画布（UV 编辑器背景用）。 */
export function getObjectTextureCanvas(object: FreeModelObject): HTMLCanvasElement | null {
  const entry = ensureObjectTexture(object);
  return entry ? entry.final : null;
}

export function clearObjectPaint(object: FreeModelObject): void {
  const entry = entries.get(object.id);
  if (entry) {
    entry.paint = null;
    entry.paintSource = null;
    entry.touched = false;
    entry.painted = false;
    compose(entry, entry.final.width);
  }
}

/** 合成后的完整贴图快照（供“下载贴图 PNG”）。 */
export function serializeObjectTexturePng(object: FreeModelObject): string | null {
  const entry = ensureObjectTexture(object);
  return entry ? entry.final.toDataURL('image/png') : null;
}

export function disposeObjectTexture(objectId: string): void {
  const entry = entries.get(objectId);
  if (!entry) return;
  entry.texture.dispose();
  entries.delete(objectId);
}

/** 文档重建后清理不再存在的对象缓存；对仍存在但长期未用的条目做 LRU 淘汰。 */
export function pruneObjectTextures(activeIds: Set<string>): void {
  for (const [id, entry] of entries) {
    if (!activeIds.has(id) || !entry.touched) {
      entry.texture.dispose();
      entries.delete(id);
      continue;
    }
    entry.touched = false;
  }
  if (entries.size > 120) {
    const sorted = [...entries.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    for (const [id, entry] of sorted.slice(0, entries.size - 120)) {
      entry.texture.dispose();
      entries.delete(id);
    }
  }
}

export interface RenderGeometryResult {
  geometry: THREE.BufferGeometry;
  faceMap: number[];
  hasUv: boolean;
}

/**
 * 统一的可渲染几何：逐面扇形三角化（faceMap 支持拾取），并在对象带材质时
 * 写入 uv —— 展 UV 网格用 mesh.uvs，其余按投射方式在包围盒内求值。
 */
export function buildRenderGeometry(
  object: FreeModelObject,
  mesh: FreePolyMesh,
  sceneScale: number,
): RenderGeometryResult {
  const material = object.material;
  const positions: number[] = [];
  const uvs: number[] = [];
  const faceMap: number[] = [];
  const useMeshUv = Boolean(material?.projection === 'uvw' && mesh.uvs) || Boolean(mesh.uvs && material);
  const bounds = material ? meshBounds(mesh) : null;
  const normals = material && !useMeshUv ? faceNormals(mesh) : null;
  let hasUv = false;
  for (let faceIndex = 0; faceIndex < mesh.faces.length; faceIndex += 1) {
    const face = mesh.faces[faceIndex];
    const normal = normals ? normals[faceIndex] : null;
    for (let i = 1; i + 1 < face.length; i += 1) {
      for (const vertexIndex of [face[0], face[i], face[i + 1]]) {
        const vertex = mesh.vertices[vertexIndex];
        if (!vertex) continue;
        positions.push(
          vertex[0] * sceneScale,
          vertex[1] * sceneScale,
          vertex[2] * sceneScale,
        );
        if (material && bounds) {
          let uv: [number, number];
          if (useMeshUv && mesh.uvs && mesh.uvs[vertexIndex]) {
            uv = mesh.uvs[vertexIndex];
          } else {
            uv = projectPointUv(material.projection, bounds, vertex, normal || [0, 1, 0]);
          }
          uv = transformUv(uv, material.tile, material.offset, material.rotationDeg);
          uvs.push(uv[0], uv[1]);
        }
      }
      faceMap.push(faceIndex);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (material && uvs.length) {
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    hasUv = true;
  }
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return { geometry, faceMap, hasUv };
}

/** 依据对象材质生成 THREE 标准材质（含纹理、发光、透明度）。 */
export function createObjectThreeMaterial(object: FreeModelObject): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(object.color),
    roughness: 0.56,
    metalness: 0.06,
    side: THREE.DoubleSide,
  });
  const custom = object.material;
  if (!custom) return material;
  material.color.multiplyScalar(custom.diffuse);
  material.roughness = custom.roughness;
  material.metalness = custom.metalness;
  if (custom.emissiveIntensity > 0 && custom.emissive !== '#000000') {
    material.emissive = new THREE.Color(custom.emissive);
    material.emissiveIntensity = custom.emissiveIntensity;
  }
  if (custom.opacity < 1) {
    material.transparent = true;
    material.opacity = custom.opacity;
  }
  const entry = ensureObjectTexture(object);
  if (entry) {
    material.map = entry.texture;
    material.needsUpdate = true;
  }
  return material;
}
