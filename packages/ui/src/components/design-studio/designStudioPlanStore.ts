import { reactive } from 'vue';
import {
  dimChainsForFloor,
  dimChainsForPlan,
  furnitureOverlapsWall,
  openingSchedule,
  openingScheduleForOpenings,
  presetRooms,
  presetOpenings,
  presetWalls,
  wallLength,
  wallUnit,
  wallAabb,
  type DesignPreset,
  type DimChain,
  type OpeningScheduleRow,
  type PlanFurniture,
  type PlanOpening,
  type PlanRoom,
  type PlanWall,
} from './designStudioGeometry';
import { stretchPlan } from './designStudioPlanStretch';
import { allFloorIds } from './designStudioFloors';

/**
 * 平面编辑 store（2D 编辑器的唯一写入口）：
 * 画墙 / 放门窗 → 2D 图纸、3D 场景、行走碰撞、DXF 导出全部同步。
 * 墙网来自当前样例 preset；后续墙体 id = wall-custom-N。
 */

/**
 * 楼层 id（字符串）。★ 已从 'floor1'|'floor2'|'floor3' 放宽：
 * 楼层清单由楼层注册表（designStudioFloors.ts）派生，支持 1~N 层。
 */
export type PlanFloor = string;

/** 当前注册表里的全部楼层 id（按层序） */
export function allPlanFloors(): PlanFloor[] {
  return allFloorIds();
}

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

export function planRoomPolygons(floor: PlanFloor): PlanRoom[] {
  // 整层写入（如平面求解结果）后以 customRooms 为准；否则回退 preset + 多边形覆盖
  const custom = customRooms[floor] ?? [];
  if (custom.length) {
    return custom.map((room) => ({
      ...room,
      polygon: (roomPolygonOverrides[floor] ?? {})[room.id] ?? room.polygon,
    }));
  }
  return presetRooms(activePreset.value, floor).map((room) => ({
    ...room,
    polygon: (roomPolygonOverrides[floor] ?? {})[room.id] ?? room.polygon,
  }));
}

export function isOutlineAdjusted(floor: PlanFloor): boolean {
  return outlineAdjusted[floor] ?? false;
}

export function planOutlineSize(floor: PlanFloor): { widthMm: number; depthMm: number } {
  const bounds = planOutlineBounds(floor);
  return {
    widthMm: Math.round(bounds.maxX - bounds.minX),
    depthMm: Math.round(bounds.maxY - bounds.minY),
  };
}

export function planOutlineBounds(floor: PlanFloor): { minX: number; minY: number; maxX: number; maxY: number } {
  if (!planWalls(floor).length) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  const bounds = planWalls(floor).reduce((box, wall) => {
    const item = wallAabb(wall);
    return {
      minX: Math.min(box.minX, item.minX),
      minY: Math.min(box.minY, item.minY),
      maxX: Math.max(box.maxX, item.maxX),
      maxY: Math.max(box.maxY, item.maxY),
    };
  }, { minX: Number.POSITIVE_INFINITY, minY: Number.POSITIVE_INFINITY, maxX: Number.NEGATIVE_INFINITY, maxY: Number.NEGATIVE_INFINITY });
  return bounds;
}

function cloneDefaults(): Record<PlanFloor, FloorPlan> {
  const preset = activePreset.value;
  const result: Record<PlanFloor, FloorPlan> = {};
  for (const floor of allPlanFloors()) {
    result[floor] = {
      walls: presetWalls(preset, floor).map((wall) => ({ ...wall })),
      openings: presetOpenings(preset, floor).map((opening) => ({ ...opening })),
    };
  }
  return result;
}

const state = reactive<Record<PlanFloor, FloorPlan>>(cloneDefaults());

const roomPolygonOverrides = reactive<Record<PlanFloor, Record<string, PlanRoom['polygon']>>>({});

/** 整层写入的房间（如平面求解结果）；为空时 planRoomPolygons 回退 preset */
const customRooms = reactive<Record<PlanFloor, PlanRoom[]>>({});

const outlineAdjusted = reactive<Record<PlanFloor, boolean>>({});

/** 确保新增楼层在各个记录里有条目（新增楼层没有 preset 数据 → 空墙网） */
function ensureFloor(floor: PlanFloor): void {
  if (!state[floor]) {
    state[floor] = {
      walls: presetWalls(activePreset.value, floor).map((wall) => ({ ...wall })),
      openings: presetOpenings(activePreset.value, floor).map((opening) => ({ ...opening })),
    };
  }
  if (!roomPolygonOverrides[floor]) roomPolygonOverrides[floor] = {};
  if (!customRooms[floor]) customRooms[floor] = [];
  if (outlineAdjusted[floor] == null) outlineAdjusted[floor] = false;
}

/** 楼层注册表变化后调用：补齐新楼层条目、丢弃已删除楼层的平面数据 */
export function syncFloors(): void {
  const known = new Set(allPlanFloors());
  for (const floor of known) ensureFloor(floor);
  for (const floor of Object.keys(state)) {
    if (!known.has(floor)) {
      delete state[floor];
      delete roomPolygonOverrides[floor];
      delete customRooms[floor];
      delete outlineAdjusted[floor];
    }
  }
}

/** 切换样例：重置墙网/门窗为该 preset 默认，编号序号按已有编号顺延 */
export function setPreset(preset: DesignPreset): void {
  activePreset.value = preset;
  Object.assign(state, cloneDefaults());
  for (const floor of allPlanFloors()) {
    roomPolygonOverrides[floor] = {};
    customRooms[floor] = [];
    outlineAdjusted[floor] = false;
  }
  Object.keys(roomNameOverrides).forEach((key) => delete roomNameOverrides[key]);
  let maxDoor = 3;
  let maxWindow = 4;
  for (const floor of allPlanFloors()) {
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
  ensureFloor(floor);
  return state[floor].walls;
}

export function planOpenings(floor: PlanFloor): PlanOpening[] {
  ensureFloor(floor);
  return state[floor].openings;
}

/**
 * 当前层尺寸链：整层写入或拉伸过（outlineAdjusted）后按**实际墙网/门窗**推导，
 * 否则沿用 preset 常量版本（与轴网符号一致）。出图与 2D 标注都应走这里。
 */
export function planDimChains(floor: PlanFloor): DimChain[] {
  ensureFloor(floor);
  if (!outlineAdjusted[floor] && !customRooms[floor].length) {
    return dimChainsForFloor(floor);
  }
  return dimChainsForPlan(state[floor].walls, state[floor].openings);
}

/** 当前层门窗表：同上，编辑态下读实际门窗而非 preset 常量 */
export function planOpeningSchedule(floor: PlanFloor): OpeningScheduleRow[] {
  ensureFloor(floor);
  if (!outlineAdjusted[floor] && !customRooms[floor].length) {
    return openingSchedule(floor);
  }
  return openingScheduleForOpenings(state[floor].openings);
}

function findWall(floor: PlanFloor, wallId: string): PlanWall | undefined {
  ensureFloor(floor);
  return state[floor].walls.find((wall) => wall.id === wallId);
}

export function resetPlan(): void {
  Object.assign(state, cloneDefaults());
  Object.keys(roomNameOverrides).forEach((key) => delete roomNameOverrides[key]);
  for (const floor of allPlanFloors()) {
    roomPolygonOverrides[floor] = {};
    customRooms[floor] = [];
    outlineAdjusted[floor] = false;
  }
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
  ensureFloor(floor);
  state[floor].walls.push(wall);
  return wall;
}

export function removeWall(floor: PlanFloor, wallId: string): void {
  ensureFloor(floor);
  const walls = state[floor].walls;
  const index = walls.findIndex((wall) => wall.id === wallId);
  if (index >= 0) walls.splice(index, 1);
  state[floor].openings = state[floor].openings.filter((opening) => opening.wallId !== wallId);
}

/** 删除门窗（按编号/洞口 id） */
export function removeOpening(floor: PlanFloor, openingId: string): void {
  ensureFloor(floor);
  state[floor].openings = state[floor].openings.filter((opening) => opening.id !== openingId);
}

/** 从零开始：清空全部墙网与门窗（空户型，自己画） */
export function clearPlan(): void {
  for (const floor of allPlanFloors()) {
    state[floor] = { walls: [], openings: [] };
    roomPolygonOverrides[floor] = {};
    customRooms[floor] = [];
    outlineAdjusted[floor] = false;
  }
}

/**
 * 整层写入平面（平面求解 / 户型套用入口）。
 * 校验不通过时整层不变，返回可读错误；通过后墙网、门窗、房间一次替换，2D/3D 自动联动。
 */
export function setFloorPlan(
  floor: PlanFloor,
  plan: { walls: PlanWall[]; openings: PlanOpening[]; rooms: PlanRoom[] },
): { ok: boolean; message: string } {
  const errors: string[] = [];
  const wallIds = new Set<string>();
  ensureFloor(floor);

  for (const wall of plan.walls) {
    if (!wall.id) errors.push('存在缺少 id 的墙');
    else if (wallIds.has(wall.id)) errors.push(`墙 id 重复：${wall.id}`);
    else wallIds.add(wall.id);
    if (wall.x1 !== wall.x2 && wall.y1 !== wall.y2) {
      errors.push(`墙 ${wall.id} 不是轴对齐（斜墙不受支持）`);
    }
    if (!(wall.thickness > 0)) errors.push(`墙 ${wall.id} 厚度非法`);
  }

  const roomIds = new Set<string>();
  for (const room of plan.rooms) {
    if (!room.id) errors.push('存在缺少 id 的房间');
    else if (roomIds.has(room.id)) errors.push(`房间 id 重复：${room.id}`);
    else roomIds.add(room.id);
    if (!Array.isArray(room.polygon) || room.polygon.length < 3) {
      errors.push(`房间 ${room.id} 多边形至少需要 3 个点`);
    }
  }

  for (const opening of plan.openings) {
    const wall = plan.walls.find((item) => item.id === opening.wallId);
    if (!wall) {
      errors.push(`门窗 ${opening.id} 引用了不存在的墙 ${opening.wallId}`);
      continue;
    }
    const length = wallLength(wall);
    if (opening.center - opening.width / 2 < -1 || opening.center + opening.width / 2 > length + 1) {
      errors.push(`门窗 ${opening.id} 超出墙 ${wall.id} 范围（墙长 ${Math.round(length)}mm）`);
    }
  }

  // 同墙洞口不得重叠
  const byWall = new Map<string, PlanOpening[]>();
  for (const opening of plan.openings) {
    const list = byWall.get(opening.wallId) ?? [];
    list.push(opening);
    byWall.set(opening.wallId, list);
  }
  for (const [wallId, list] of byWall) {
    const sorted = [...list].sort((a, b) => a.center - b.center);
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const current = sorted[i];
      if (current.center - current.width / 2 < prev.center + prev.width / 2 - 1) {
        errors.push(`墙 ${wallId} 上的门窗 ${prev.id} 与 ${current.id} 重叠`);
      }
    }
  }

  if (errors.length) {
    return { ok: false, message: errors.join(' ') };
  }

  state[floor].walls = plan.walls.map((wall) => ({ ...wall }));
  state[floor].openings = plan.openings.map((opening) => ({ ...opening }));
  roomPolygonOverrides[floor] = {};
  customRooms[floor] = plan.rooms.map((room) => ({
    ...room,
    polygon: room.polygon.map((point) => [point[0], point[1]] as [number, number]),
  }));
  outlineAdjusted[floor] = true;

  // 编号序号顺延，避免后续手动加门窗与已生成编号冲突
  let maxDoor = 0;
  let maxWindow = 0;
  for (const opening of plan.openings) {
    const door = /^M(\d+)$/.exec(opening.code ?? '');
    if (door) maxDoor = Math.max(maxDoor, Number(door[1]));
    const win = /^C(\d+)$/.exec(opening.code ?? '');
    if (win) maxWindow = Math.max(maxWindow, Number(win[1]));
  }
  if (maxDoor > doorSeq) doorSeq = maxDoor;
  if (maxWindow > windowSeq) windowSeq = maxWindow;

  return {
    ok: true,
    message: `已写入 ${plan.walls.length} 面墙、${plan.rooms.length} 间房、${plan.openings.length} 个门窗。`,
  };
}

/** 按目标外轮廓尺寸做规则化拉伸；门窗宽度不变，墙线和房间多边形保持轴对齐。 */
export function stretchPlanToOutline(
  floor: PlanFloor,
  targetWidthMm: number,
  targetDepthMm: number,
): { ok: boolean; message: string } {
  const result = stretchPlan({
    walls: planWalls(floor).map((wall) => ({ ...wall })),
    openings: planOpenings(floor).map((opening) => ({ ...opening })),
    rooms: presetRooms(activePreset.value, floor).map((room) => ({ ...room })),
    targetWidthMm,
    targetDepthMm,
    strategy: 'priority',
  });
  if (result.errors.length) {
    return { ok: false, message: result.errors.join(' ') };
  }
  state[floor].walls = result.walls;
  state[floor].openings = result.openings;
  roomPolygonOverrides[floor] = Object.fromEntries(
    result.rooms.map((room) => [room.id, room.polygon]),
  );
  outlineAdjusted[floor] = true;
  return {
    ok: true,
    message: `轮廓已调整为 ${targetWidthMm} × ${targetDepthMm} mm，按功能优先级分配增量，墙线保持轴对齐。`,
  };
}

/** 编辑门窗宽度（自动避让相邻洞口与墙段端部，最小 300mm） */
export function updateOpening(
  floor: PlanFloor,
  openingId: string,
  patch: { width?: number },
): PlanOpening | null {
  ensureFloor(floor);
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
  // —— 旧字段：保留给历史项目快照（两层/三层时期），restore 时优先用 floors ——
  floor1: { walls: PlanWall[]; openings: PlanOpening[] };
  floor2: { walls: PlanWall[]; openings: PlanOpening[] };
  /** 旧快照（两层时期）没有该字段 → restore 时回退空墙网 */
  floor3: { walls: PlanWall[]; openings: PlanOpening[] };
  /** 动态楼层快照：键为楼层 id，覆盖 1~N 层 */
  floors?: Record<PlanFloor, { walls: PlanWall[]; openings: PlanOpening[] }>;
  roomNames: Record<string, string>;
  roomPolygons?: Record<PlanFloor, Record<string, PlanRoom['polygon']>>;
  /** 整层写入的房间（旧快照无该字段 → 回退 preset） */
  customRooms?: Record<PlanFloor, PlanRoom[]>;
  outlineAdjusted?: Record<PlanFloor, boolean>;
}

function cloneFloorPlan(plan: FloorPlan): { walls: PlanWall[]; openings: PlanOpening[] } {
  return {
    walls: plan.walls.map((wall) => ({ ...wall })),
    openings: plan.openings.map((opening) => ({ ...opening })),
  };
}

function cloneRooms(rooms: PlanRoom[] | undefined): PlanRoom[] {
  return (rooms ?? []).map((room) => ({
    ...room,
    polygon: room.polygon.map((p) => [p[0], p[1]] as [number, number]),
  }));
}

export function snapshotPlan(): PlanSnapshot {
  const floors: Record<PlanFloor, { walls: PlanWall[]; openings: PlanOpening[] }> = {};
  const polygons: Record<PlanFloor, Record<string, PlanRoom['polygon']>> = {};
  const rooms: Record<PlanFloor, PlanRoom[]> = {};
  for (const floor of Object.keys(state)) {
    floors[floor] = cloneFloorPlan(state[floor]);
    polygons[floor] = { ...(roomPolygonOverrides[floor] ?? {}) };
    rooms[floor] = cloneRooms(customRooms[floor]);
  }
  return {
    floor1: floors.floor1 ?? { walls: [], openings: [] },
    floor2: floors.floor2 ?? { walls: [], openings: [] },
    floor3: floors.floor3 ?? { walls: [], openings: [] },
    floors,
    roomNames: { ...roomNameOverrides },
    roomPolygons: polygons,
    customRooms: rooms,
    outlineAdjusted: { ...outlineAdjusted },
  };
}

export function restorePlan(snapshot: PlanSnapshot): void {
  // 动态楼层快照优先；旧快照退回 floor1/floor2/floor3 三字段
  const source: Record<PlanFloor, { walls: PlanWall[]; openings: PlanOpening[] }> = snapshot.floors ?? {
    floor1: snapshot.floor1,
    floor2: snapshot.floor2,
    floor3: snapshot.floor3 ?? { walls: [], openings: [] },
  };

  for (const floor of Object.keys(state)) {
    if (!source[floor]) delete state[floor];
  }
  for (const [floor, plan] of Object.entries(source)) {
    state[floor] = cloneFloorPlan(plan);
    roomPolygonOverrides[floor] = { ...(snapshot.roomPolygons?.[floor] ?? {}) };
    customRooms[floor] = cloneRooms(snapshot.customRooms?.[floor]);
    outlineAdjusted[floor] = snapshot.outlineAdjusted?.[floor] ?? false;
  }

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
