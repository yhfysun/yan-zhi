// 智造设计 · 自有线稿工程格式（.yzline）。
// 导出内容包含恢复当前线稿所需的全部结构化数据：
// 楼层注册表、墙网与门窗、房间多边形 / 名称、家具、基地与上下文；再导入可原样还原。

import type { FloorModel } from './designStudioFloors';
import type { PlanSnapshot } from './designStudioPlanStore';
import type { FurnitureSnapshot } from './designStudioFurnitureStore';
import type { DesignSiteSnapshot } from './designStudioSiteStore';
import type { SitePlanOverrides } from './designStudioSitePlan';
import type { DesignSiteContextSnapshot } from './designStudioContextStore';
import type { DesignPreset } from './designStudioGeometry';

export const DESIGN_LINEART_SCHEMA = 'yanzhi.design.lineart';
export const DESIGN_LINEART_SCHEMA_VERSION = 1;
export const DESIGN_LINEART_EXTENSION = '.yzline';
export const DESIGN_LINEART_MAX_BYTES = 30 * 1024 * 1024;

export interface DesignLineArtDocument {
  schema: typeof DESIGN_LINEART_SCHEMA;
  schemaVersion: typeof DESIGN_LINEART_SCHEMA_VERSION;
  name: string;
  exportedAt: string;
  units: 'mm';
  preset?: DesignPreset;
  floors: FloorModel[];
  plan: PlanSnapshot;
  furniture: FurnitureSnapshot;
  site?: DesignSiteSnapshot;
  sitePlan?: SitePlanOverrides;
  siteContext?: DesignSiteContextSnapshot;
}

export interface DesignLineArtSource {
  name: string;
  preset?: DesignPreset;
  floors: FloorModel[];
  plan: PlanSnapshot;
  furniture: FurnitureSnapshot;
  site?: DesignSiteSnapshot;
  sitePlan?: SitePlanOverrides;
  siteContext?: DesignSiteContextSnapshot;
  exportedAt?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function createDesignLineArtDocument(source: DesignLineArtSource): DesignLineArtDocument {
  return {
    schema: DESIGN_LINEART_SCHEMA,
    schemaVersion: DESIGN_LINEART_SCHEMA_VERSION,
    name: source.name || '未命名线稿',
    exportedAt: source.exportedAt || new Date().toISOString(),
    units: 'mm',
    ...(source.preset ? { preset: source.preset } : {}),
    floors: source.floors.map((floor) => ({ ...floor })),
    plan: JSON.parse(JSON.stringify(source.plan)) as PlanSnapshot,
    furniture: JSON.parse(JSON.stringify(source.furniture)) as FurnitureSnapshot,
    ...(source.site ? { site: JSON.parse(JSON.stringify(source.site)) as DesignSiteSnapshot } : {}),
    ...(source.sitePlan ? { sitePlan: JSON.parse(JSON.stringify(source.sitePlan)) as SitePlanOverrides } : {}),
    ...(source.siteContext
      ? { siteContext: JSON.parse(JSON.stringify(source.siteContext)) as DesignSiteContextSnapshot }
      : {}),
  };
}

export function serializeDesignLineArt(document: DesignLineArtDocument): string {
  return JSON.stringify(document, null, 2);
}

function validateFloor(value: unknown, index: number): string | null {
  if (!isRecord(value)) return `floors[${index}] 不是对象`;
  if (typeof value.id !== 'string' || !/^floor\d+$/.test(value.id)) return `floors[${index}].id 非法`;
  if (!Number.isInteger(value.level) || Number(value.level) < 1) return `floors[${index}].level 非法`;
  if (!isFiniteNumber(value.heightMm) || value.heightMm <= 0) return `floors[${index}].heightMm 非法`;
  if (typeof value.kind !== 'string') return `floors[${index}].kind 非法`;
  return null;
}

function validatePlan(value: unknown): string | null {
  if (!isRecord(value)) return 'plan 不是对象';
  const source = isRecord(value.floors)
    ? value.floors
    : { floor1: value.floor1, floor2: value.floor2, floor3: value.floor3 };
  const entries = Object.entries(source).filter(([, item]) => item !== undefined);
  if (!entries.length) return 'plan 缺少楼层墙网数据';
  for (const [floorId, floorPlan] of entries) {
    if (!isRecord(floorPlan)) return `plan.${floorId} 不是对象`;
    if (!Array.isArray(floorPlan.walls) || !Array.isArray(floorPlan.openings)) {
      return `plan.${floorId} 缺少 walls / openings 数组`;
    }
    for (const [index, wall] of floorPlan.walls.entries()) {
      if (!isRecord(wall)) return `plan.${floorId}.walls[${index}] 不是对象`;
      if (typeof wall.id !== 'string' || !wall.id) return `plan.${floorId}.walls[${index}].id 非法`;
      for (const key of ['x1', 'y1', 'x2', 'y2'] as const) {
        if (!isFiniteNumber(wall[key])) return `plan.${floorId}.walls[${index}].${key} 非数字`;
      }
      if (!isFiniteNumber(wall.thickness) || wall.thickness <= 0) {
        return `plan.${floorId}.walls[${index}].thickness 必须为正数`;
      }
    }
    for (const [index, opening] of floorPlan.openings.entries()) {
      if (!isRecord(opening)) return `plan.${floorId}.openings[${index}] 不是对象`;
      if (typeof opening.id !== 'string' || !opening.id) return `plan.${floorId}.openings[${index}].id 非法`;
      if (typeof opening.wallId !== 'string' || !opening.wallId) return `plan.${floorId}.openings[${index}].wallId 非法`;
      if (!['door', 'window', 'opening'].includes(String(opening.kind))) {
        return `plan.${floorId}.openings[${index}].kind 非法`;
      }
      if (!isFiniteNumber(opening.center) || !isFiniteNumber(opening.width) || opening.width <= 0) {
        return `plan.${floorId}.openings[${index}] 尺寸非法`;
      }
    }
  }
  return null;
}

function validateFurniture(value: unknown): string | null {
  if (!isRecord(value)) return 'furniture 不是对象';
  const source = isRecord(value.floors)
    ? value.floors
    : { floor1: value.floor1, floor2: value.floor2, floor3: value.floor3 };
  for (const [floorId, list] of Object.entries(source)) {
    if (list === undefined) continue;
    if (!Array.isArray(list)) return `furniture.${floorId} 不是数组`;
    for (const [index, item] of list.entries()) {
      if (!isRecord(item)) return `furniture.${floorId}[${index}] 不是对象`;
      if (typeof item.id !== 'string' || !item.id) return `furniture.${floorId}[${index}].id 非法`;
      if (typeof item.name !== 'string') return `furniture.${floorId}[${index}].name 非法`;
      if (typeof item.floor !== 'string') return `furniture.${floorId}[${index}].floor 非法`;
      for (const key of ['x', 'y', 'w', 'h', 'height'] as const) {
        if (!isFiniteNumber(item[key])) return `furniture.${floorId}[${index}].${key} 非数字`;
      }
    }
  }
  return null;
}

/**
 * 解析并校验 .yzline 文件。
 * 失败返回可读原因；成功返回已通过结构校验的文档，可交给各 store 原样恢复。
 */
export function parseDesignLineArt(raw: string): { ok: true; document: DesignLineArtDocument } | { ok: false; message: string } {
  if (typeof raw !== 'string' || !raw.trim()) return { ok: false, message: '文件内容为空' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, message: '不是有效的 .yzline 线稿文件（JSON 解析失败）' };
  }
  if (!isRecord(parsed)) return { ok: false, message: '线稿文件顶层必须是对象' };
  if (parsed.schema !== DESIGN_LINEART_SCHEMA) {
    return { ok: false, message: `不是 YanZhi 线稿文件：schema 应为 ${DESIGN_LINEART_SCHEMA}` };
  }
  if (parsed.schemaVersion !== DESIGN_LINEART_SCHEMA_VERSION) {
    return {
      ok: false,
      message: `线稿文件版本不兼容：当前支持 v${DESIGN_LINEART_SCHEMA_VERSION}，文件为 v${String(parsed.schemaVersion)}`,
    };
  }
  if (!Array.isArray(parsed.floors) || !parsed.floors.length) {
    return { ok: false, message: '线稿文件缺少楼层清单 floors' };
  }
  for (const [index, floor] of parsed.floors.entries()) {
    const issue = validateFloor(floor, index);
    if (issue) return { ok: false, message: issue };
  }
  const planIssue = validatePlan(parsed.plan);
  if (planIssue) return { ok: false, message: planIssue };
  const furnitureIssue = validateFurniture(parsed.furniture);
  if (furnitureIssue) return { ok: false, message: furnitureIssue };
  if (typeof parsed.name !== 'string') return { ok: false, message: 'name 非法' };
  if (parsed.units !== 'mm') return { ok: false, message: '仅支持毫米单位（units: mm）的线稿文件' };

  return { ok: true, document: parsed as unknown as DesignLineArtDocument };
}
