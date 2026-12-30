// 智造设计 · 本地模板库。
// 源模板只读取本机静态资源目录（默认：<server-data>/design-templates，可用 YZ_DESIGN_TEMPLATE_DIR 覆盖）；
// 管理员修订另存独立 design-template-overrides 目录，不覆盖源站下载的原始文件。
// 目录结构：<root>/<面宽>x<进深>/index.json + plan/*.jpg + 3d/*.jpg。

import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { dataDir } from '../db.js';
import type { DesignTemplateFloorplan, DesignTemplateIndexEntry } from '@yan-zhi/shared';

export interface DesignLocalTemplateQuery {
  widthMm: number;
  depthMm: number;
  floors?: number;
  bedrooms?: number;
  hasTerrace?: boolean;
}

export type DesignLocalTemplateCatalogResult =
  | { ok: true; records: DesignTemplateFloorplan[]; warnings: string[]; cached: boolean }
  | { ok: false; message: string };

export type DesignLocalTemplateImageResult =
  | { ok: true; bytes: Buffer; contentType: string }
  | { ok: false; message: string; status?: number };

export interface DesignLocalTemplateEditable {
  sourceKey: string;
  floorCount: number;
  floors: string[];
  override?: DesignLocalTemplateOverride;
}

export type DesignLocalTemplateEditableResult =
  | { ok: true; data: DesignLocalTemplateEditable }
  | { ok: false; message: string; missing?: boolean };

export interface DesignLocalTemplateOverride {
  plan: Record<string, unknown>;
  furniture: Record<string, unknown>;
  updatedAt: number;
  updatedBy: string;
}

export interface SaveLocalTemplateOverrideInput {
  sourceKey: string;
  floorCount: number;
  widthMm: number;
  depthMm: number;
  plan: Record<string, unknown>;
  furniture: Record<string, unknown>;
  updatedBy: string;
}

export type SaveLocalTemplateOverrideResult =
  | { ok: true; data: DesignLocalTemplateOverride }
  | { ok: false; message: string; status?: number };

const DEFAULT_ROOT_NAME = 'design-templates';
const DEFAULT_OVERRIDE_ROOT_NAME = 'design-template-overrides';
const MAX_OVERRIDE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

interface FolderCache {
  mtimeMs: number;
  records: DesignTemplateFloorplan[];
}

const folderCache = new Map<string, FolderCache>();

export function localTemplateRoot(): string {
  const configured = String(process.env.YZ_DESIGN_TEMPLATE_DIR || '').trim();
  return configured ? path.resolve(configured) : path.join(dataDir, DEFAULT_ROOT_NAME);
}

export function localTemplateOverrideRoot(): string {
  const configured = String(process.env.YZ_DESIGN_TEMPLATE_OVERRIDE_DIR || '').trim();
  return configured ? path.resolve(configured) : path.join(dataDir, DEFAULT_OVERRIDE_ROOT_NAME);
}

/** 测试或设置变更后清空内存索引缓存 */
export function clearLocalTemplateCache(): void {
  folderCache.clear();
}

function roundHalf(value: number): number {
  return Math.round(value * 2) / 2;
}

function meterText(value: number): string {
  return String(Math.round(value * 10) / 10);
}

function splitPaths(raw: unknown): string[] {
  return typeof raw === 'string'
    ? raw.split(';').map((item) => item.trim()).filter(Boolean)
    : [];
}

function inferFloors(paths: string[]): number {
  for (const item of paths) {
    const match = /plane\d+-(\d+)-(\d+)-/i.exec(item);
    const floors = Number(match?.[2]);
    if (Number.isInteger(floors) && floors > 0) return floors;
  }
  return 1;
}

function inferMeta(filePath: string): {
  bedrooms: number;
  floors: number;
  hasTerrace: boolean;
  style: string;
} {
  const fileName = filePath.split('?')[0].split('/').at(-1) ?? '';
  const stem = fileName.replace(/\.[a-z]+$/i, '');
  const parts = stem.split('-');
  const rawStyle = parts[2] ?? '';
  const style = rawStyle && !/^plane\d+$/i.test(rawStyle) ? rawStyle : '住宅';
  const bedrooms = Math.max(0, Number(parts[3]) || 0);
  const floors = Math.max(1, Number(parts[4]) || 1);
  const hasTerrace = parts[7]?.startsWith('1') === true;
  return { bedrooms, floors, hasTerrace, style };
}

function toRecord(folder: string, entry: DesignTemplateIndexEntry, position: number): DesignTemplateFloorplan | null {
  const sourceKey = String(entry.key ?? '').trim();
  const planPaths = splitPaths(entry.plan);
  if (!sourceKey || !planPaths.length) return null;
  const exteriorPaths = splitPaths(entry.d3);
  const index = Number.isFinite(Number(entry.idx)) ? Number(entry.idx) : position;
  const dims = /^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/i.exec(folder);
  const widthMeters = Number.isFinite(Number(entry.w)) && Number(entry.w) > 0
    ? Number(entry.w)
    : Number(dims?.[1]) || 0;
  const depthMeters = Number.isFinite(Number(entry.h)) && Number(entry.h) > 0
    ? Number(entry.h)
    : Number(dims?.[2]) || 0;
  if (!widthMeters || !depthMeters) return null;
  const meta = inferMeta(exteriorPaths[0] ?? planPaths[0]);
  const floors = inferFloors(planPaths) || meta.floors;
  return {
    id: `tpl_${sourceKey}_${widthMeters}x${depthMeters}_${index}`,
    sourceKey,
    name: `${widthMeters}m × ${depthMeters}m ${meta.style} ${floors}层`,
    widthMm: Math.round(widthMeters * 1000),
    depthMm: Math.round(depthMeters * 1000),
    floors,
    bedrooms: meta.bedrooms,
    hasTerrace: meta.hasTerrace,
    style: meta.style,
    planImageUrls: planPaths.map((item) => `${folder}/${item.replace(/^\/+/, '')}`),
    exteriorImageUrls: exteriorPaths.map((item) => `${folder}/${item.replace(/^\/+/, '')}`),
    attribution: '本地模板库',
    license: '本地静态资源，仅作设计参考',
  };
}

function readFolder(root: string, folder: string): { records: DesignTemplateFloorplan[]; cached: boolean } | null {
  const indexFile = path.join(root, folder, 'index.json');
  if (!existsSync(indexFile)) return null;
  const mtimeMs = statSync(indexFile).mtimeMs;
  const cacheKey = `${root}|${folder}`;
  const cached = folderCache.get(cacheKey);
  if (cached && cached.mtimeMs === mtimeMs) return { records: cached.records, cached: true };
  try {
    const raw = JSON.parse(readFileSync(indexFile, 'utf8')) as unknown;
    if (!Array.isArray(raw)) return null;
    const records: DesignTemplateFloorplan[] = [];
    raw.forEach((item, position) => {
      if (!item || typeof item !== 'object') return;
      const record = toRecord(folder, item as DesignTemplateIndexEntry, position);
      if (record) records.push(record);
    });
    folderCache.set(cacheKey, { mtimeMs, records });
    return { records, cached: false };
  } catch {
    return null;
  }
}

function candidateFolders(widthMm: number, depthMm: number): string[] {
  const width = roundHalf(widthMm / 1000);
  const depth = roundHalf(depthMm / 1000);
  const offsets = [0, -0.5, 0.5, -1, 1];
  const combos: Array<{ folder: string; distance: number }> = [];
  for (const dw of offsets) {
    for (const dh of offsets) {
      const w = width + dw;
      const d = depth + dh;
      if (w < 3 || d < 3) continue;
      combos.push({
        folder: `${meterText(w)}x${meterText(d)}`,
        distance: Math.abs(dw) + Math.abs(dh),
      });
    }
  }
  return combos
    .sort((a, b) => a.distance - b.distance)
    .filter((item, index, list) => list.findIndex((entry) => entry.folder === item.folder) === index)
    .map((item) => item.folder);
}

export function listLocalTemplateFloorplans(query: DesignLocalTemplateQuery): DesignLocalTemplateCatalogResult {
  const root = localTemplateRoot();
  if (!existsSync(root)) {
    return {
      ok: true,
      records: [],
      warnings: [`本地模板库尚未安装（目录：${root}），不影响平面设计、3D 与生图功能。`],
      cached: true,
    };
  }
  const warnings: string[] = [];
  const folders = candidateFolders(query.widthMm, query.depthMm);
  const filterRecords = (records: DesignTemplateFloorplan[]) => records.filter((record) => (
      (query.floors == null || record.floors === query.floors)
      && (query.bedrooms == null || record.bedrooms === query.bedrooms)
      && (query.hasTerrace == null || record.hasTerrace === query.hasTerrace)
  ));
  // 精确（就近半米取整）目录存在时只返回该目录结果，筛选为空也不串到其他尺寸。
  const primary = readFolder(root, folders[0]);
  if (primary) {
    return { ok: true, records: filterRecords(primary.records), warnings, cached: primary.cached };
  }
  for (const folder of folders.slice(1)) {
    const result = readFolder(root, folder);
    if (!result) continue;
    const filtered = filterRecords(result.records);
    if (filtered.length) {
      return { ok: true, records: filtered, warnings, cached: result.cached };
    }
  }
  return { ok: true, records: [], warnings, cached: true };
}

/**
 * 读取本地模板图片。relPath 来自目录索引，只允许解析到模板根目录内部的图片文件。
 */
export function getLocalTemplateImage(relPath: string): DesignLocalTemplateImageResult {
  const raw = String(relPath || '').trim();
  if (!raw) return { ok: false, message: '图片路径不能为空', status: 400 };
  if (raw.includes('\0') || path.isAbsolute(raw) || /^[a-z]+:/i.test(raw)) {
    return { ok: false, message: '图片路径非法', status: 400 };
  }
  const normalized = raw.replace(/\\/g, '/');
  if (normalized.split('/').some((segment) => segment === '..')) {
    return { ok: false, message: '图片路径非法', status: 400 };
  }
  const root = path.resolve(localTemplateRoot());
  const candidate = path.resolve(root, normalized);
  const relative = path.relative(root, candidate);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    return { ok: false, message: '图片路径不在模板目录内', status: 403 };
  }
  const contentType = IMAGE_TYPES[path.extname(candidate).toLowerCase()];
  if (!contentType) return { ok: false, message: '不支持的图片格式', status: 415 };
  if (!existsSync(candidate)) return { ok: false, message: '模板图片不存在', status: 404 };
  try {
    return { ok: true, bytes: readFileSync(candidate), contentType };
  } catch {
    return { ok: false, message: '读取模板图片失败', status: 500 };
  }
}

/**
 * 可选侧车：<root>/editable/<sourceKey>.json 内含原始可编辑楼层文本。
 * 静态包没有随附时明确返回 missing，不伪造可编辑构件。
 */
export function getLocalTemplateEditable(sourceKey: string): DesignLocalTemplateEditableResult {
  const key = String(sourceKey || '').trim();
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(key)) {
    return { ok: false, message: '模板编号非法' };
  }
  const override = readLocalTemplateOverride(key);
  if (override) {
    return {
      ok: true,
      data: {
        sourceKey: key,
        floorCount: override.floorCount,
        floors: [],
        override: override.data,
      },
    };
  }
  const editableDir = String(process.env.YZ_DESIGN_TEMPLATE_EDITABLE_DIR || '').trim()
    ? path.resolve(String(process.env.YZ_DESIGN_TEMPLATE_EDITABLE_DIR))
    : path.join(dataDir, 'design-template-editable');
  const candidates = [
    path.join(editableDir, `${key}.json`),
    path.join(localTemplateRoot(), 'editable', `${key}.json`),
  ];
  const file = candidates.find((candidate) => existsSync(candidate)) || candidates[0];
  if (!existsSync(file)) {
    return {
      ok: false,
      missing: true,
      message: '该本地模板只有静态平面图片，没有随附可编辑构件数据',
    };
  }
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { floorCount?: unknown; floors?: unknown };
    const floors = Array.isArray(raw.floors) ? raw.floors.filter((item): item is string => typeof item === 'string') : [];
    const floorCount = Math.max(1, Math.floor(Number(raw.floorCount) || floors.length));
    if (!floors.length || floors.length < floorCount) {
      return { ok: false, message: '模板可编辑侧车数据不完整' };
    }
    return { ok: true, data: { sourceKey: key, floorCount, floors: floors.slice(0, floorCount) } };
  } catch {
    return { ok: false, message: '模板可编辑侧车数据无法解析' };
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function validTemplateKey(value: string): string {
  const key = String(value || '').trim();
  return /^[A-Za-z0-9_-]{4,64}$/.test(key) ? key : '';
}

function overrideFile(sourceKey: string): string {
  return path.join(localTemplateOverrideRoot(), `${sourceKey}.json`);
}

function validSnapshotFloors(
  plan: Record<string, unknown>,
  furniture: Record<string, unknown>,
  floorCount: number,
): boolean {
  const planFloors = record(plan.floors);
  const furnitureFloors = record(furniture.floors);
  if (!planFloors) return false;
  for (let level = 1; level <= floorCount; level += 1) {
    const floorId = `floor${level}`;
    const floor = record(planFloors[floorId]);
    if (!floor || !Array.isArray(floor.walls) || !Array.isArray(floor.openings)) return false;
    if (furnitureFloors && furnitureFloors[floorId] != null && !Array.isArray(furnitureFloors[floorId])) {
      return false;
    }
  }
  return true;
}

function readLocalTemplateOverride(sourceKey: string): {
  floorCount: number;
  widthMm: number;
  depthMm: number;
  data: DesignLocalTemplateOverride;
} | null {
  const key = validTemplateKey(sourceKey);
  if (!key) return null;
  const file = overrideFile(key);
  if (!existsSync(file)) return null;
  try {
    const raw = record(JSON.parse(readFileSync(file, 'utf8')));
    if (!raw || raw.version !== 1 || raw.sourceKey !== key) return null;
    const floorCount = Math.floor(Number(raw.floorCount));
    const widthMm = Math.round(Number(raw.widthMm));
    const depthMm = Math.round(Number(raw.depthMm));
    const plan = record(raw.plan);
    const furniture = record(raw.furniture);
    if (
      !Number.isInteger(floorCount) || floorCount < 1 || floorCount > 6
      || !Number.isFinite(widthMm) || widthMm < 3000 || widthMm > 30000
      || !Number.isFinite(depthMm) || depthMm < 3000 || depthMm > 30000
      || !plan || !furniture || !validSnapshotFloors(plan, furniture, floorCount)
    ) return null;
    const updatedAt = Number(raw.updatedAt);
    return {
      floorCount,
      widthMm,
      depthMm,
      data: {
        plan,
        furniture,
        updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
        updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : '',
      },
    };
  } catch {
    return null;
  }
}

export function saveLocalTemplateOverride(input: SaveLocalTemplateOverrideInput): SaveLocalTemplateOverrideResult {
  const sourceKey = validTemplateKey(input.sourceKey);
  if (!sourceKey) return { ok: false, message: '模板编号非法', status: 400 };
  const floorCount = Math.floor(Number(input.floorCount));
  const widthMm = Math.round(Number(input.widthMm));
  const depthMm = Math.round(Number(input.depthMm));
  if (!Number.isInteger(floorCount) || floorCount < 1 || floorCount > 6) {
    return { ok: false, message: '模板层数必须为 1~6 的整数', status: 400 };
  }
  if (!Number.isFinite(widthMm) || widthMm < 3000 || widthMm > 30000
    || !Number.isFinite(depthMm) || depthMm < 3000 || depthMm > 30000) {
    return { ok: false, message: '模板尺寸必须在 3~30 米之间', status: 400 };
  }
  if (!validSnapshotFloors(input.plan, input.furniture, floorCount)) {
    return { ok: false, message: '模板修订数据缺少完整楼层、墙体或门窗', status: 400 };
  }
  const updatedAt = Date.now();
  const updatedBy = String(input.updatedBy || '').trim().slice(0, 128) || 'admin';
  const data: DesignLocalTemplateOverride = {
    plan: input.plan,
    furniture: input.furniture,
    updatedAt,
    updatedBy,
  };
  const payload = JSON.stringify({
    version: 1,
    sourceKey,
    floorCount,
    widthMm,
    depthMm,
    ...data,
  });
  if (Buffer.byteLength(payload, 'utf8') > MAX_OVERRIDE_BYTES) {
    return { ok: false, message: '模板修订数据超过 5MB 上限', status: 413 };
  }
  const root = localTemplateOverrideRoot();
  const file = overrideFile(sourceKey);
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    mkdirSync(root, { recursive: true });
    writeFileSync(temp, payload, 'utf8');
    renameSync(temp, file);
    return { ok: true, data };
  } catch {
    try {
      if (existsSync(temp)) unlinkSync(temp);
    } catch { /* 清理临时文件失败不覆盖原始错误 */ }
    return { ok: false, message: '保存模板修订失败', status: 500 };
  }
}

export function deleteLocalTemplateOverride(
  sourceKey: string,
): { ok: true; removed: boolean } | { ok: false; message: string; status: number } {
  const key = validTemplateKey(sourceKey);
  if (!key) return { ok: false, message: '模板编号非法', status: 400 };
  const file = overrideFile(key);
  if (!existsSync(file)) return { ok: true, removed: false };
  try {
    unlinkSync(file);
    return { ok: true, removed: true };
  } catch {
    return { ok: false, message: '还原源模板失败', status: 500 };
  }
}
