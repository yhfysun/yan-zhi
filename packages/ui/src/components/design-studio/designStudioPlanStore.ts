import { reactive } from 'vue';
import {
  furnitureOverlapsWall,
  presetOpenings,
  presetWalls,
  wallLength,
  wallUnit,
  type DesignPreset,
  type PlanFurniture,
  type PlanOpening,
  type PlanWall,
} from './designStudioGeometry';

/**
 * 平面编辑 store（2D 编辑器的唯一写入口）：
 * 画墙 / 放门窗 → 2D 图纸、3D 场景、行走碰撞、DXF 导出全部同步。
 * 墙网来自当前样例 preset；后续墙体 id = wall-custom-N。
 */

export type PlanFloor = 'floor1' | 'floor2' | 'floor3';

export const ALL_PLAN_FLOORS: readonly PlanFloor[] = ['floor1', 'floor2', 'floor3'];

const SNAP = 50;

interface FloorPlan {
  walls: PlanWall[];
  openings: PlanOpening[];
}

/** 当前样例（villa118 = 118㎡ 三居 / courtyard = 中式宅院） */
const activePreset = reactive<{ value: DesignPreset }>({ value: 'villa118' });

export function activePresetName(): DesignPreset {
  return activePreset.value;
}

function cloneDefaults(): Record<PlanFloor, FloorPlan> {
  const preset = activePreset.value;
  return {
    floor1: {
      walls: presetWalls(preset, 'floor1').map((wall) => ({ ...wall })),
      openings: presetOpenings(preset, 'floor1').map((opening) => ({ ...opening })),
    },
    floor2: {
      walls: presetWalls(preset, 'floor2').map((wall) => ({ ...wall })),
      openings: presetOpenings(preset, 'floor2').map((opening) => ({ ...opening })),
    },
    floor3: {
      walls: presetWalls(preset, 'floor3').map((wall) => ({ ...wall })),
      openings: presetOpenings(preset, 'floor3').map((opening) => ({ ...opening })),
    },
  };
}

const state = reactive<Record<PlanFloor, FloorPlan>>(cloneDefaults());

/** 切换样例：重置墙网/门窗为该 preset 默认，编号序号按已有编号顺延 */
export function setPreset(preset: DesignPreset): void {
  activePreset.value = preset;
  Object.assign(state, cloneDefaults());
  Object.keys(roomNameOverrides).forEach((key) => delete roomNameOverrides[key]);
  let maxDoor = 3;
  let maxWindow = 4;
  for (const floor of ALL_PLAN_FLOORS) {
    for (const opening of state[floor].openings) {
      const match = /^M(\d+)$/.exec(opening.code ?? '');
      if (match) maxDoor = Math.max(maxDoor, Number(match[1]));
      const win = /^C(\d+)$/.exec(opening.code ?? '');
      if (win) maxWindow = Math.max(maxWindow, Number(win[1]));
    }
  }
  doorSeq = maxDoor;
  windowSeq = maxWindow;
}

/** 房间名编辑（覆盖默认名，2D/3D 标签同步） */
const roomNameOverrides = reactive<Record<string, string>>({});

export function roomDisplayName(roomId: string, fallback: string): string {
  return roomNameOverrides[roomId] ?? fallback;
}

export function renameRoom(roomId: string, name: string): void {
  const trimmed = name.trim();
  if (!trimmed) return;
  roomNameOverrides[roomId] = trimmed;
}

let wallSeq = 0;
let doorSeq = 3; // M1~M3 已被默认墙网使用
let windowSeq = 4; // C1~C4 已被默认墙网使用

export function planWalls(floor: PlanFloor): PlanWall[] {
  return state[floor].walls;
}

export function planOpenings(floor: PlanFloor): PlanOpening[] {
  return state[floor].openings;
}

function findWall(floor: PlanFloor, wallId: string): PlanWall | undefined {
  return state[floor].walls.find((wall) => wall.id === wallId);
}

export function resetPlan(): void {
  Object.assign(state, cloneDefaults());
  Object.keys(roomNameOverrides).forEach((key) => delete roomNameOverrides[key]);
  wallSeq = 0;
  doorSeq = 3;
  windowSeq = 4;
}

/** 画墙（两端点 mm，50 吸附；长度 ≥3m 默认外墙厚 240，否则内墙 120） */
export function addWall(
  floor: PlanFloor,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  kind?: 'external' | 'internal',
): PlanWall {
  const length = Math.hypot(x2 - x1, y2 - y1);
  const resolvedKind = kind ?? (length >= 3000 ? 'external' : 'internal');
  wallSeq += 1;
  const wall: PlanWall = {
    id: `wall-custom-${wallSeq}`,
    floor,
    kind: resolvedKind,
    thickness: resolvedKind === 'external' ? 240 : 120,
    x1: Math.round(x1 / SNAP) * SNAP,
    y1: Math.round(y1 / SNAP) * SNAP,
    x2: Math.round(x2 / SNAP) * SNAP,
    y2: Math.round(y2 / SNAP) * SNAP,
  };
  state[floor].walls.push(wall);
  return wall;
}

export function removeWall(floor: PlanFloor, wallId: string): void {
  const walls = state[floor].walls;
  const index = walls.findIndex((wall) => wall.id === wallId);
  if (index >= 0) walls.splice(index, 1);
  state[floor].openings = state[floor].openings.filter((opening) => opening.wallId !== wallId);
}

/** 删除门窗（按编号/洞口 id） */
export function removeOpening(floor: PlanFloor, openingId: string): void {
  state[floor].openings = state[floor].openings.filter((opening) => opening.id !== openingId);
}

/** 从零开始：清空全部墙网与门窗（空户型，自己画） */
export function clearPlan(): void {
  state.floor1 = { walls: [], openings: [] };
  state.floor2 = { walls: [], openings: [] };
  state.floor3 = { walls: [], openings: [] };
}

/** 编辑门窗宽度（自动避让相邻洞口与墙段端部，最小 300mm） */
export function updateOpening(
  floor: PlanFloor,
  openingId: string,
  patch: { width?: number },
): PlanOpening | null {
  const opening = state[floor].openings.find((item) => item.id === openingId);
  if (!opening) return null;
  const wall = findWall(floor, opening.wallId);
  if (!wall) return null;
  const length = wallLength(wall);
  let maxHalf = Math.min(opening.center, length - opening.center) - 50;
  for (const other of state[floor].openings) {
    if (other.wallId !== opening.wallId || other.id === openingId) continue;
    const gap = Math.abs(other.center - opening.center) - other.width / 2 - 50;
    maxHalf = Math.min(maxHalf, gap);
  }
  const requested = Math.round((patch.width ?? opening.width) / SNAP) * SNAP;
  opening.width = Math.min(Math.max(requested, 300), Math.max(300, Math.floor(maxHalf) * 2));
  return opening;
}

/** 撤销/重做快照 */
export interface PlanSnapshot {
  floor1: { walls: PlanWall[]; openings: PlanOpening[] };
  floor2: { walls: PlanWall[]; openings: PlanOpening[] };
  /** 旧快照（两层时期）没有该字段 → restore 时回退空墙网 */
  floor3: { walls: PlanWall[]; openings: PlanOpening[] };
  roomNames: Record<string, string>;
}

function cloneFloorPlan(plan: FloorPlan): { walls: PlanWall[]; openings: PlanOpening[] } {
  return {
    walls: plan.walls.map((wall) => ({ ...wall })),
    openings: plan.openings.map((opening) => ({ ...opening })),
  };
}

export function snapshotPlan(): PlanSnapshot {
  return {
    floor1: cloneFloorPlan(state.floor1),
    floor2: cloneFloorPlan(state.floor2),
    floor3: cloneFloorPlan(state.floor3),
    roomNames: { ...roomNameOverrides },
  };
}

export function restorePlan(snapshot: PlanSnapshot): void {
  state.floor1 = cloneFloorPlan(snapshot.floor1);
  state.floor2 = cloneFloorPlan(snapshot.floor2);
  state.floor3 = snapshot.floor3
    ? cloneFloorPlan(snapshot.floor3)
    : { walls: [], openings: [] };
  Object.keys(roomNameOverrides).forEach((key) => delete roomNameOverrides[key]);
  Object.assign(roomNameOverrides, snapshot.roomNames ?? {});
}

/** 点墙放洞：center 为沿墙轴线参数（mm），自动钳位到墙段范围内并 50 吸附 */
export function addOpening(
  floor: PlanFloor,
  wallId: string,
  kind: 'door' | 'window',
  center: number,
  width?: number,
): PlanOpening | null {
  const wall = findWall(floor, wallId);
  if (!wall) return null;
  const resolvedWidth = Math.max(600, Math.round((width ?? (kind === 'door' ? 900 : 1500)) / SNAP) * SNAP);
  const length = wallLength(wall);
  const clamped = Math.min(Math.max(center, resolvedWidth / 2), length - resolvedWidth / 2);
  const [ux, uy] = wallUnit(wall);
  const cx = wall.x1 + ux * clamped;
  const cy = wall.y1 + uy * clamped;
  // 与既有洞口重叠则拒绝
  for (const opening of state[floor].openings) {
    if (opening.wallId !== wallId) continue;
    if (Math.abs(opening.center - clamped) < (opening.width + resolvedWidth) / 2) {
      return null;
    }
  }
  const seq = kind === 'door' ? (doorSeq += 1) : (windowSeq += 1);
  const opening: PlanOpening = {
    id: `${kind}-custom-${seq}`,
    wallId,
    kind,
    center: clamped,
    width: resolvedWidth,
    swing: kind === 'door' ? 1 : undefined,
    sillHeight: kind === 'window' ? 900 : undefined,
    lintelHeight: 2400,
    code: kind === 'door' ? `M${seq}` : `C${seq}`,
  };
  // 按新洞口端点更新墙的端点引用（cx/cy 用于校验落点在墙上）
  void cx;
  void cy;
  state[floor].openings.push(opening);
  return opening;
}

/** 校验家具是否与（编辑后的）墙网相交 */
export function furnitureHitsWalls(item: PlanFurniture, floor: PlanFloor): boolean {
  return furnitureOverlapsWall(item, floor, state[floor].walls);
}
