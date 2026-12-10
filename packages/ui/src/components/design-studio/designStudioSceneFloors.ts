// 智造设计 · 3D 场景动态楼层判定（纯逻辑，可单测，不依赖 three / WebGL）。
//
// 背景（交接 T5）：DesignStudioScene.vue 此前把墙网、楼板、屋顶、家具、碰撞都锁在
// floor1/floor2/floor3 三层。楼层注册表（designStudioFloors.ts）已支持 1~N 层，这里把
// “哪些层由 preset 手写几何负责、哪些层需要动态建模、顶层怎么封顶”这类决策抽出来，
// 让 3D 组件消费同一套事实来源，并为这些规则提供可回归的单元测试。
//
// 约定：
//   - preset（villa118 / villa3f / courtyard）已为前三层手写了楼板与屋顶，floor4 起为“动态层”。
//   - 动态层若没有画墙（planWalls 为空）→ 不凭空造几何，返回空集合。

import { allFloorIds, floorLevel, floorModel, isKnownFloor } from './designStudioFloors';

/** preset 已手写墙/楼板/屋顶几何的楼层（floor4+ 才走动态壳逻辑），历史语义不可改动。 */
export const PRESET_SHELL_FLOOR_IDS: readonly string[] = ['floor1', 'floor2', 'floor3'];

/** 需要动态建模的“超出 preset 手写范围”的注册楼层，按层序升序。 */
export function dynamicShellFloorIds(): string[] {
  return allFloorIds().filter((id) => !PRESET_SHELL_FLOOR_IDS.includes(id));
}

/** 是否存在动态层（顶层若为动态层时，preset 自带坡屋顶会与动态壳并存，需降级提示）。 */
export function hasDynamicShellFloors(): boolean {
  return dynamicShellFloorIds().length > 0;
}

/** 最高的注册楼层（按 level），用于判断哪一层需要封顶。 */
export function topShellFloorId(): string | undefined {
  const ids = allFloorIds();
  if (!ids.length) return undefined;
  return ids.reduce((top, id) => (floorLevel(id) > floorLevel(top) ? id : top), ids[0]);
}

export type RoofCapKind = 'roof' | 'terrace' | 'flat' | 'none';

/**
 * 顶层动态层的封顶方式：
 *   roof    → 屋顶层：平屋顶 + 女儿墙
 *   terrace → 露台层：露台板 + 栏杆
 *   flat    → 标准层作为最高层：给一个平屋顶封盖
 *   none    → 该层之上还有更高层，或不是顶层 → 不封顶
 */
export function roofCapForFloor(id: string): RoofCapKind {
  if (topShellFloorId() !== id) return 'none';
  const kind = floorModel(id)?.kind;
  if (kind === 'roof') return 'roof';
  if (kind === 'terrace') return 'terrace';
  return 'flat';
}

/** 单层墙网包络（geo mm）。`hasWalls=false` 表示该层无墙，不参与场地居中。 */
export interface FloorExtents {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  hasWalls: boolean;
}

/** 无任何墙网时的回退视口中心（mm 换算成米后的默认 GEO_OFFSET，与历史一致）。 */
export const DEFAULT_GEO_OFFSET = { x: 6.8, z: 4.2 } as const;

/**
 * 由“所有有墙楼层”的包络并集算场地中心偏移（米），让 3D 视口适配非默认尺寸，
 * 且首层被清空、只在高层画墙时仍能把建筑居中。无墙可参照时回退默认中心，绝不返回 NaN。
 * 输出与 geoToScene 换算一致：中心 mm / 1000。
 */
export function geoOffsetFromExtents(list: readonly FloorExtents[]): { x: number; z: number } {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const item of list) {
    if (!item || !item.hasWalls) continue;
    minX = Math.min(minX, item.minX);
    maxX = Math.max(maxX, item.maxX);
    minY = Math.min(minY, item.minY);
    maxY = Math.max(maxY, item.maxY);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY) || maxX <= minX || maxY <= minY) {
    return { x: DEFAULT_GEO_OFFSET.x, z: DEFAULT_GEO_OFFSET.z };
  }
  return { x: (minX + maxX) / 2000, z: (minY + maxY) / 2000 };
}

/**
 * 动态楼层壳/家具组 Map 中已失效的键：注册表删层后，组对象仍需从场景与 Map 中移除，
 * 避免 floor4+ 删除后空壳残留造成的内存泄漏。只回收非注册楼层（含已删动态层）。
 */
export function staleDynamicGroupIds(keys: Iterable<string>): string[] {
  return [...keys].filter((id) => !isKnownFloor(id));
}

/** 结构轴网目标柱距（mm）。真实农房/别墅柱跨约 3.6m，据此在包络内均分。 */
export const STRUCTURAL_GRID_TARGET_MM = 3600;
/** 单轴最多划分跨数，避免大平面 × 多层的柱体爆量（每层 ≤ 7×7=49 根）。 */
const STRUCTURAL_MAX_DIVISIONS = 6;

export interface StructuralLevelInput {
  id: string;
  /** 楼板顶标高（米，与 walkBaseOf 对齐） */
  baseM: number;
  /** 该层墙/柱高（米） */
  wallHeightM: number;
  extents: FloorExtents;
}

export interface StructuralColumn {
  x: number;
  z: number;
}

export interface StructuralLevel {
  id: string;
  baseM: number;
  wallHeightM: number;
  /** 柱位（geo mm），由包络按目标柱距均分得到，含四角 */
  columns: StructuralColumn[];
  /** 楼板（geo mm）中心与净尺寸 */
  slab: { cx: number; cy: number; w: number; d: number };
}

/** 在 [min,max] 内按目标柱距均分出网格坐标（含两端），返回 geo mm 数组 */
function gridAxis(min: number, max: number, targetMm = STRUCTURAL_GRID_TARGET_MM): number[] {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  const span = hi - lo;
  if (span <= 1) return [Math.round(lo)];
  const divisions = Math.min(STRUCTURAL_MAX_DIVISIONS, Math.max(1, Math.round(span / targetMm)));
  const step = span / divisions;
  const points: number[] = [];
  for (let i = 0; i <= divisions; i += 1) points.push(Math.round(lo + step * i));
  return [...new Set(points)];
}

/**
 * 由真实注册楼层（层数 / 层高 / 墙网包络）算出结构域轴网：每层一圈柱网 + 一块楼板。
 * 无墙楼层跳过（不凭空造结构），保证结构域跟随动态楼层而非写死三层。
 *
 * 跨层竖向对位（#1）：柱网不是各层各算各的，而是先取所有有墙楼层包络的并集，
 * 在并集上按目标柱距均分出「共用轴网」，每层再在自己的 footprint 范围内取用共用轴上的柱点。
 * 这样上下层落在同一竖直面内的柱子严格共线（柱位来自同一套 xs/zs），实现竖向柱网对齐；
 * 每层楼板仍按自身包络，避免为缩小的上层凭空补出悬空柱。
 * 纯 geo/米数据，渲染时由组件换算到场景坐标，便于单测。
 */
export function buildStructuralFrame(levels: readonly StructuralLevelInput[]): StructuralLevel[] {
  const built = levels.filter((level) => level.extents && level.extents.hasWalls);
  if (!built.length) return [];

  // 共用轴网：所有有墙层包络并集
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const level of built) {
    const ext = level.extents;
    minX = Math.min(minX, ext.minX, ext.maxX);
    maxX = Math.max(maxX, ext.minX, ext.maxX);
    minY = Math.min(minY, ext.minY, ext.maxY);
    maxY = Math.max(maxY, ext.minY, ext.maxY);
  }
  const commonXs = gridAxis(minX, maxX);
  const commonZs = gridAxis(minY, maxY);

  const result: StructuralLevel[] = [];
  for (const level of built) {
    const ext = level.extents;
    const loX = Math.min(ext.minX, ext.maxX);
    const hiX = Math.max(ext.minX, ext.maxX);
    const loZ = Math.min(ext.minY, ext.maxY);
    const hiZ = Math.max(ext.minY, ext.maxY);
    // 取用落在本层 footprint 内的共用轴柱点（含等值边界），保证与上下层共线
    const columns: StructuralColumn[] = [];
    for (const x of commonXs) {
      if (x < loX - 1 || x > hiX + 1) continue;
      for (const z of commonZs) {
        if (z < loZ - 1 || z > hiZ + 1) continue;
        columns.push({ x, z });
      }
    }
    result.push({
      id: level.id,
      baseM: level.baseM,
      wallHeightM: level.wallHeightM,
      columns,
      slab: {
        cx: (ext.minX + ext.maxX) / 2,
        cy: (ext.minY + ext.maxY) / 2,
        w: Math.max(0, ext.maxX - ext.minX),
        d: Math.max(0, ext.maxY - ext.minY),
      },
    });
  }
  return result;
}

/**
 * 判断多层结构柱是否竖向共线：取占地最大的参考层，要求其它每一层的每根柱都落在
 * 参考层的 X/Z 轴集合上（即上下层共用同一套轴网）。参考层自身恒成立；空/单层视为已对齐。
 * 旧版"每层各算各的柱距"会让上层出现参考层没有的坐标 → 该函数返回 false。
 */
export function columnsVerticallyAligned(levels: readonly StructuralLevel[]): boolean {
  if (levels.length <= 1) return true;
  let ref = levels[0];
  for (const level of levels) {
    if (level.slab.w * level.slab.d >= ref.slab.w * ref.slab.d) ref = level;
  }
  const refX = new Set(ref.columns.map((col) => col.x));
  const refZ = new Set(ref.columns.map((col) => col.z));
  return levels.every((level) =>
    level.columns.every((col) => refX.has(col.x) && refZ.has(col.z)),
  );
}
