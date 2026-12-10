// 智造设计 · 动态楼层模型（替代 'floor1' | 'floor2' | 'floor3' 硬编码）。
//
// 交接文档第五节 2：楼层不再是三个字面量，而是可增删的模型：
//   interface FloorModel { id; level; kind; heightMm }
// 本模块是楼层注册表（唯一事实来源）：preset 表、store 状态、平面/3D 的楼层清单都从这里派生。
//
// 兼容约定：id 仍沿用 `floor{level}` 命名，因此历史项目快照与 preset 数据无需迁移；
// 新增楼层没有 preset 数据时以空墙网开始，不伪造几何。

import { reactive } from 'vue';

export type FloorKind = 'ground' | 'standard' | 'roof' | 'basement' | 'terrace';

export const FLOOR_KINDS: readonly FloorKind[] = ['ground', 'standard', 'roof', 'basement', 'terrace'];

export interface FloorModel {
  id: string;
  /** 楼层序号，从 1 开始 */
  level: number;
  kind: FloorKind;
  /** 层高（mm） */
  heightMm: number;
}

/** 楼层 id：历史上就是 'floor1' 这类字符串，迁移后不再限定为三个 */
export type DesignFloorId = string;

export const DEFAULT_FLOOR_HEIGHT_MM = 3000;
export const MAX_FLOORS = 12;

const DEFAULT_FLOORS: readonly FloorModel[] = [
  { id: 'floor1', level: 1, kind: 'ground', heightMm: 3300 },
  { id: 'floor2', level: 2, kind: 'standard', heightMm: 3000 },
  { id: 'floor3', level: 3, kind: 'standard', heightMm: 3000 },
];

const registry = reactive<{ items: FloorModel[] }>({
  items: DEFAULT_FLOORS.map((floor) => ({ ...floor })),
});

export function floorModels(): FloorModel[] {
  return registry.items;
}

/** 按 level 升序的楼层 id 清单 */
export function allFloorIds(): string[] {
  return [...registry.items].sort((a, b) => a.level - b.level).map((floor) => floor.id);
}

export function floorModel(id: string): FloorModel | undefined {
  return registry.items.find((floor) => floor.id === id);
}

export function isKnownFloor(id: string): boolean {
  return floorModel(id) != null;
}

export function floorIdForLevel(level: number): string {
  return `floor${level}`;
}

export function floorLevel(id: string): number {
  const found = floorModel(id);
  if (found) return found.level;
  const parsed = Number(/^floor(\d+)$/.exec(id)?.[1]);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function floorLabel(id: string): string {
  const found = floorModel(id);
  const level = found?.level ?? floorLevel(id);
  const kindLabel: Record<FloorKind, string> = {
    ground: '首层',
    standard: '标准层',
    roof: '屋顶层',
    basement: '地下层',
    terrace: '露台层',
  };
  return found ? `${level}F ${kindLabel[found.kind]}` : `${level || '?'}F`;
}

const CHINESE_LEVELS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'] as const;

/** 图纸图名：一至十层沿用中文楼层名，更高层回退为 11F 这类稳定标签。 */
export function floorPlanName(id: string): string {
  const level = floorLevel(id);
  const name = level >= 1 && level < CHINESE_LEVELS.length
    ? `${CHINESE_LEVELS[level]}层`
    : `${level || '?'}F`;
  return `${name}平面`;
}

export function resetFloors(): void {
  registry.items = DEFAULT_FLOORS.map((floor) => ({ ...floor }));
}

/** 楼层元数据快照；工作台持久化与撤销历史使用。 */
export function snapshotFloorModels(): FloorModel[] {
  return [...registry.items]
    .sort((a, b) => a.level - b.level)
    .map((floor) => ({ ...floor }));
}

/**
 * 从项目快照恢复楼层元数据。
 * 旧项目没有 floors 字段时回退默认三层；损坏快照整体拒绝，不留下半套注册表。
 */
export function restoreFloorModels(models?: readonly FloorModel[] | null): FloorMutationResult {
  resetFloors();
  if (models == null) return { ok: true, message: '已恢复默认三层' };
  if (!Array.isArray(models) || models.length === 0) {
    return { ok: false, message: '楼层快照为空，已恢复默认三层' };
  }
  if (models.length > MAX_FLOORS) {
    return { ok: false, message: `楼层数不能超过 ${MAX_FLOORS}，已恢复默认三层` };
  }

  const seenLevels = new Set<number>();
  const restored: FloorModel[] = [];
  for (const item of models) {
    const level = Number(item?.level);
    const id = typeof item?.id === 'string' ? item.id : '';
    const kind = item?.kind;
    const heightMm = Number(item?.heightMm);
    if (!Number.isInteger(level) || level < 1 || id !== floorIdForLevel(level)) {
      return { ok: false, message: '楼层快照包含非法 id 或序号，已恢复默认三层' };
    }
    if (seenLevels.has(level)) {
      return { ok: false, message: `楼层快照重复包含 ${level}F，已恢复默认三层` };
    }
    if (!kind || !FLOOR_KINDS.includes(kind)) {
      return { ok: false, message: `楼层 ${id} 类型非法，已恢复默认三层` };
    }
    if (!Number.isFinite(heightMm) || heightMm <= 0) {
      return { ok: false, message: `楼层 ${id} 层高非法，已恢复默认三层` };
    }
    seenLevels.add(level);
    restored.push({ id, level, kind, heightMm: Math.round(heightMm) });
  }

  registry.items = restored.sort((a, b) => a.level - b.level);
  return { ok: true, message: `已恢复 ${restored.length} 层` };
}

export interface FloorMutationResult {
  ok: boolean;
  message: string;
  floor?: FloorModel;
}

/** 新增楼层：level 必须是未占用的正整数；id 由 level 派生，保证与历史命名一致 */
export function addFloor(input: { level: number; kind?: FloorKind; heightMm?: number }): FloorMutationResult {
  const level = Number(input?.level);
  if (!Number.isInteger(level) || level < 1) {
    return { ok: false, message: '楼层序号必须是正整数' };
  }
  if (registry.items.length >= MAX_FLOORS) {
    return { ok: false, message: `楼层数不能超过 ${MAX_FLOORS}` };
  }
  const id = floorIdForLevel(level);
  if (registry.items.some((floor) => floor.id === id)) {
    return { ok: false, message: `楼层 ${id} 已存在` };
  }
  const heightMm = Number(input.heightMm);
  const floor: FloorModel = {
    id,
    level,
    kind: input.kind ?? (level === 1 ? 'ground' : 'standard'),
    heightMm: Number.isFinite(heightMm) && heightMm > 0 ? Math.round(heightMm) : DEFAULT_FLOOR_HEIGHT_MM,
  };
  registry.items.push(floor);
  registry.items.sort((a, b) => a.level - b.level);
  return { ok: true, message: `已新增 ${floorLabel(id)}`, floor };
}

/** 删除楼层：至少保留一层；删除后返回是否成功 */
export function removeFloor(id: string): FloorMutationResult {
  if (registry.items.length <= 1) {
    return { ok: false, message: '至少要保留一层' };
  }
  const index = registry.items.findIndex((floor) => floor.id === id);
  if (index < 0) return { ok: false, message: `楼层 ${id} 不存在` };
  const [removed] = registry.items.splice(index, 1);
  return { ok: true, message: `已删除 ${floorLabel(removed.id)}`, floor: removed };
}

/** 更新层高/类型 */
export function updateFloor(id: string, patch: { kind?: FloorKind; heightMm?: number }): FloorMutationResult {
  const floor = floorModel(id);
  if (!floor) return { ok: false, message: `楼层 ${id} 不存在` };
  if (patch.kind !== undefined && !FLOOR_KINDS.includes(patch.kind)) {
    return { ok: false, message: `楼层 ${id} 类型非法` };
  }
  if (patch.heightMm !== undefined) {
    const heightMm = Number(patch.heightMm);
    if (!Number.isFinite(heightMm) || heightMm <= 0) {
      return { ok: false, message: `楼层 ${id} 层高必须是大于 0 的数字` };
    }
    floor.heightMm = Math.round(heightMm);
  }
  if (patch.kind !== undefined) floor.kind = patch.kind;
  return { ok: true, message: `已更新 ${floorLabel(id)}`, floor };
}
