/**
 * 建模工作室材质/纹理的 AI 侧核心：纯函数，不依赖数据库与浏览器，
 * 校验规则与前端 `freeModelDocument.normalizeFreeMaterial` 保持同口径。
 */

export type FreeUvProjection = 'box' | 'cylindrical' | 'spherical' | 'planar' | 'uvw';

export interface TexturePatch {
  kind?: 'noise' | 'gradient' | 'checker' | 'brick' | 'image';
  image?: string;
  colorA?: string;
  colorB?: string;
  scale?: number;
  softness?: number;
  seed?: number;
  direction?: 'u' | 'v' | 'radial';
}

export interface MaterialPatch {
  projection?: FreeUvProjection;
  tile?: [number, number];
  offset?: [number, number];
  rotationDeg?: number;
  diffuse?: number;
  roughness?: number;
  metalness?: number;
  emissive?: string;
  emissiveIntensity?: number;
  opacity?: number;
  texture?: TexturePatch | null;
}

export interface MaterialOperation {
  object: string;
  action: 'set' | 'remove';
  material?: MaterialPatch;
}

const HEX = /^#[0-9a-f]{6}$/i;
const DATA_URL = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/;

function fail(message: string): never {
  throw new Error(message);
}

function num(value: unknown, key: string, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) fail(`${key} 必须是数字`);
  if (parsed < min || parsed > max) fail(`${key} 必须在 ${min}–${max} 之间（收到 ${parsed}）`);
  return Math.round(parsed * 1000) / 1000;
}

function pair(value: unknown, key: string, min: number, max: number): [number, number] {
  if (!Array.isArray(value) || value.length !== 2) fail(`${key} 必须是 [u, v] 两个数字`);
  return [num(value[0], `${key}[0]`, min, max), num(value[1], `${key}[1]`, min, max)];
}

function hexColor(value: unknown, key: string): string {
  if (typeof value !== 'string' || !HEX.test(value)) fail(`${key} 必须是 #rrggbb`);
  return value.toLowerCase();
}

export interface ValidateOptions {
  /** 目标对象是否已有展 UV 数据，决定 uvw 投射是否可用。 */
  hasUvs: boolean;
}

const TEXTURE_DEFAULTS = {
  colorA: '#d8cdb8',
  colorB: '#7c6f58',
  scale: 4,
  softness: 0.15,
  seed: 7,
  direction: 'u' as const,
};

export function validateTexturePatch(raw: unknown): NonNullable<MaterialPatch['texture']> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('material.texture 必须是对象');
  const source = raw as Record<string, unknown>;
  const kind = String(source.kind || '');
  if (!['noise', 'gradient', 'checker', 'brick', 'image'].includes(kind)) {
    fail(`material.texture.kind 只支持 noise/gradient/checker/brick/image（收到 "${kind}"）`);
  }
  const patch: Record<string, unknown> = { kind };
  for (const key of ['colorA', 'colorB'] as const) {
    if (source[key] !== undefined) patch[key] = hexColor(source[key], `material.texture.${key}`);
  }
  if (source.scale !== undefined) patch.scale = num(source.scale, 'material.texture.scale', 1, 16);
  if (source.softness !== undefined) patch.softness = num(source.softness, 'material.texture.softness', 0, 1);
  if (source.seed !== undefined) patch.seed = Math.round(num(source.seed, 'material.texture.seed', 0, 999999));
  if (source.direction !== undefined) {
    const direction = String(source.direction);
    if (!['u', 'v', 'radial'].includes(direction)) fail('material.texture.direction 只支持 u/v/radial');
    patch.direction = direction;
  }
  if (kind === 'image') {
    if (typeof source.image !== 'string' || !DATA_URL.test(source.image)) {
      fail('image 纹理必须提供 image 字段（data:image/png|jpeg|webp;base64,…）');
    }
    if (source.image.length > 4_000_000) fail('image 纹理 dataURL 超过 4MB 上限，请先压缩分辨率');
    patch.image = source.image;
  } else if (source.image !== undefined) {
    fail('material.texture.image 只在 kind=image 时使用');
  }
  return patch as NonNullable<MaterialPatch['texture']>;
}

export function validateMaterialPatch(raw: unknown, options: ValidateOptions): MaterialPatch {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('material 必须是对象');
  const source = raw as Record<string, unknown>;
  for (const key of Object.keys(source)) {
    if (!['projection', 'tile', 'offset', 'rotationDeg', 'diffuse', 'roughness', 'metalness', 'emissive', 'emissiveIntensity', 'opacity', 'texture'].includes(key)) {
      fail(`material.${key} 不支持由 AI 设置；Seam/展UV/笔迹绘制需要渲染画布，请引导用户在建模工作室手工完成`);
    }
  }
  const patch: MaterialPatch = {};
  if (source.projection !== undefined) {
    const projection = String(source.projection);
    if (!['box', 'cylindrical', 'spherical', 'planar', 'uvw'].includes(projection)) {
      fail('material.projection 只支持 box/cylindrical/spherical/planar/uvw');
    }
    if (projection === 'uvw' && !options.hasUvs) {
      fail('该对象还没有展 UV 数据，无法使用 uvw 投射；请先引导用户在边模式标记 Seam 并展 UV');
    }
    patch.projection = projection as FreeUvProjection;
  }
  if (source.tile !== undefined) patch.tile = pair(source.tile, 'material.tile', 0.05, 32);
  if (source.offset !== undefined) patch.offset = pair(source.offset, 'material.offset', -8, 8);
  if (source.rotationDeg !== undefined) patch.rotationDeg = num(source.rotationDeg, 'material.rotationDeg', -360, 360);
  if (source.diffuse !== undefined) patch.diffuse = num(source.diffuse, 'material.diffuse', 0, 1.5);
  if (source.roughness !== undefined) patch.roughness = num(source.roughness, 'material.roughness', 0.02, 1);
  if (source.metalness !== undefined) patch.metalness = num(source.metalness, 'material.metalness', 0, 1);
  if (source.emissive !== undefined) patch.emissive = hexColor(source.emissive, 'material.emissive');
  if (source.emissiveIntensity !== undefined) {
    patch.emissiveIntensity = num(source.emissiveIntensity, 'material.emissiveIntensity', 0, 4);
  }
  if (source.opacity !== undefined) patch.opacity = num(source.opacity, 'material.opacity', 0.04, 1);
  if (source.texture !== undefined) patch.texture = source.texture === null ? null : validateTexturePatch(source.texture);
  if (!Object.keys(patch).length) fail('material 至少要包含一个可应用字段');
  return patch;
}

/** 与前端 createDefaultFreeMaterial 同值。 */
export function defaultFreeMaterial(): Record<string, unknown> {
  return {
    projection: 'box',
    tile: [1, 1],
    offset: [0, 0],
    rotationDeg: 0,
    diffuse: 1,
    roughness: 0.56,
    metalness: 0.06,
    emissive: '#000000',
    emissiveIntensity: 0,
    opacity: 1,
  };
}

export interface AppliedMaterialOperation {
  objectId: string;
  objectName: string;
  action: 'set' | 'remove';
  projection: string;
  textureKind: string;
}

export interface FreeModelApplyResult {
  document: Record<string, unknown>;
  applied: AppliedMaterialOperation[];
  objectNames: string[];
}

interface FreeObjectLike {
  id?: string;
  name?: string;
  color?: string;
  mesh?: { uvs?: unknown[] } | null;
  material?: Record<string, unknown> | null;
  [key: string]: unknown;
}

function readObjects(document: Record<string, unknown>): { freeModel: Record<string, unknown>; objects: FreeObjectLike[] } {
  const freeModel = document.freeModel;
  if (!freeModel || typeof freeModel !== 'object' || Array.isArray(freeModel)) {
    fail('项目文档里还没有自由建模数据（freeModel），请先在工作台创建或导入模型并保存');
  }
  const model = freeModel as Record<string, unknown>;
  if (!Array.isArray(model.objects)) fail('freeModel.objects 结构非法');
  return { freeModel: model, objects: model.objects as FreeObjectLike[] };
}

function matchObject(objects: FreeObjectLike[], query: string): FreeObjectLike {
  const needle = query.trim().toLowerCase();
  if (!needle) fail('operations[].object 不能为空');
  const hits = objects.filter((object) => (
    String(object.id || '') === query.trim()
    || String(object.name || '').toLowerCase() === needle
  ));
  if (hits.length > 1) fail(`对象名 "${query}" 有 ${hits.length} 个匹配，请改用对象 id`);
  if (!hits.length) {
    fail(`找不到对象 "${query}"；当前可用：${objects.map((o) => o.name || o.id).filter(Boolean).join('、') || '（空）'}`);
  }
  return hits[0];
}

function applyTexture(existing: Record<string, unknown> | undefined, patch: NonNullable<MaterialPatch['texture']>): Record<string, unknown> {
  if (patch.kind !== 'image') {
    return { ...TEXTURE_DEFAULTS, ...(existing || {}), ...patch };
  }
  return { ...TEXTURE_DEFAULTS, ...(existing && existing.kind === 'image' ? existing : {}), ...patch };
}

/**
 * 在文档深拷贝上应用材质操作；返回新文档与应用结果。
 * 只碰 material，几何、UV、修改器一律不动。
 */
export function applyMaterialOperations(
  documentRaw: Record<string, unknown>,
  operationsRaw: unknown,
): FreeModelApplyResult {
  const document = JSON.parse(JSON.stringify(documentRaw)) as Record<string, unknown>;
  const { freeModel, objects } = readObjects(document);
  if (!Array.isArray(operationsRaw) || !operationsRaw.length) fail('operations 至少一条');
  if (operationsRaw.length > 20) fail('operations 单次最多 20 条');
  const applied: AppliedMaterialOperation[] = [];
  for (const raw of operationsRaw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('operations 每一项必须是对象');
    const operation = raw as Record<string, unknown>;
    const action = String(operation.action || 'set');
    if (action !== 'set' && action !== 'remove') fail('operations[].action 只支持 set/remove');
    const target = matchObject(objects, String(operation.object || ''));
    if (action === 'remove') {
      delete target.material;
      applied.push({ objectId: String(target.id || ''), objectName: String(target.name || ''), action, projection: 'none', textureKind: 'none' });
      continue;
    }
    const hasUvs = Array.isArray(target.mesh?.uvs) && (target.mesh?.uvs as unknown[]).length > 0;
    const patch = validateMaterialPatch(operation.material, { hasUvs });
    const base = (target.material && typeof target.material === 'object' && !Array.isArray(target.material))
      ? target.material
      : defaultFreeMaterial();
    const next: Record<string, unknown> = { ...base };
    for (const key of ['projection', 'tile', 'offset', 'rotationDeg', 'diffuse', 'roughness', 'metalness', 'emissive', 'emissiveIntensity', 'opacity'] as const) {
      if (patch[key] !== undefined) next[key] = patch[key];
    }
    if (patch.texture === null) delete next.texture;
    else if (patch.texture !== undefined) next.texture = applyTexture(next.texture as Record<string, unknown> | undefined, patch.texture);
    target.material = next;
    applied.push({
      objectId: String(target.id || ''),
      objectName: String(target.name || ''),
      action,
      projection: String(next.projection || 'box'),
      textureKind: String((next.texture as Record<string, unknown> | undefined)?.kind || 'none'),
    });
  }
  freeModel.updatedAt = new Date().toISOString();
  document.freeModel = freeModel;
  return { document, applied, objectNames: objects.map((object) => String(object.name || object.id || '')) };
}

/** 只读摘要：给 AI 看每个对象当前的材质状态。 */
export function summarizeFreeModelMaterials(documentRaw: Record<string, unknown>): Array<Record<string, unknown>> {
  const { objects } = readObjects(documentRaw);
  return objects.map((object) => {
    const material = object.material && typeof object.material === 'object' ? object.material : null;
    const texture = material && material.texture && typeof material.texture === 'object' ? material.texture as Record<string, unknown> : null;
    const mesh = object.mesh && typeof object.mesh === 'object' ? object.mesh as Record<string, unknown> : null;
    return {
      id: object.id,
      name: object.name,
      color: object.color,
      hasMesh: Boolean(mesh),
      faces: Array.isArray(mesh?.faces) ? (mesh?.faces as unknown[]).length : 0,
      hasUvs: Array.isArray(mesh?.uvs) && (mesh?.uvs as unknown[]).length > 0,
      material: material
        ? {
            projection: material.projection,
            tile: material.tile,
            offset: material.offset,
            roughness: material.roughness,
            metalness: material.metalness,
            opacity: material.opacity,
            textureKind: texture?.kind ?? 'none',
            hasPaint: Boolean(material.paint),
            seams: Array.isArray(material.seams) ? (material.seams as unknown[]).length : 0,
          }
        : null,
    };
  });
}
