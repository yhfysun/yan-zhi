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
