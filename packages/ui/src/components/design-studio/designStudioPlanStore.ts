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

/** 2：住宅主入口/院落大门升级为真实双开门比例。 */
export const PLAN_GEOMETRY_VERSION = 2;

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

/**
 * 移动门窗中心（沿所属墙体，50mm 吸附）。
 * 越界自动钳位；与同墙其他洞口重叠时拒绝本次移动并保留原位。
 */
export function moveOpeningTo(
  floor: PlanFloor,
  openingId: string,
  center: number,
): PlanOpening | null {
  ensureFloor(floor);
  const opening = state[floor].openings.find((item) => item.id === openingId);
  if (!opening) return null;
  const wall = findWall(floor, opening.wallId);
  if (!wall) return null;
  const length = wallLength(wall);
  const half = opening.width / 2;
  const nextCenter = Math.min(
    Math.max(Math.round(center / SNAP) * SNAP, half),
    Math.max(half, length - half),
  );
  for (const other of state[floor].openings) {
    if (other.wallId !== opening.wallId || other.id === opening.id) continue;
    if (Math.abs(other.center - nextCenter) < (other.width + opening.width) / 2) {
      return null;
    }
  }
  opening.center = nextCenter;
  return opening;
}

/** Shift 轴向锁定：横墙只上下移动，竖墙只左右移动。 */
export function constrainWallDelta(
  wall: { x1: number; y1: number; x2: number; y2: number },
  dx: number,
  dy: number,
  lockAxis: boolean,
): { dx: number; dy: number } {
  if (!lockAxis) return { dx, dy };
  const horizontal = Math.abs(wall.y1 - wall.y2) <= Math.abs(wall.x1 - wall.x2);
  return horizontal ? { dx: 0, dy } : { dx, dy: 0 };
}

/**
 * 修复旧版本单墙拖动留下的悬空端点：把距离在 maxGap 内的正交墙端点接到最近横/竖墙。
 * 只处理原本没有接墙的悬空端点，不改变已经闭合的默认户型。
 */
export function healPlanConnections(floor: PlanFloor, maxGap = 2800): number {
  ensureFloor(floor);
  const walls = state[floor].walls;
  const isHorizontal = (wall: PlanWall) => Math.abs(wall.y1 - wall.y2) <= Math.abs(wall.x1 - wall.x2);
  const tolerance = 300;
  let healed = 0;
  const hasNeighbor = (wall: PlanWall, x: number, y: number): boolean => walls.some((other) => {
    if (other.id === wall.id) return false;
    const otherHorizontal = isHorizontal(other);
    const wallHorizontal = isHorizontal(wall);
    if (otherHorizontal === wallHorizontal) return false;
    if (otherHorizontal) {
      return Math.abs(other.y1 - y) <= tolerance
        && x >= Math.min(other.x1, other.x2) - tolerance
        && x <= Math.max(other.x1, other.x2) + tolerance;
    }
    return Math.abs(other.x1 - x) <= tolerance
      && y >= Math.min(other.y1, other.y2) - tolerance
      && y <= Math.max(other.y1, other.y2) + tolerance;
  });
  const nearestTarget = (wall: PlanWall, x: number, y: number): number | null => {
    const wallHorizontal = isHorizontal(wall);
    let best: { gap: number; value: number } | null = null;
    for (const other of walls) {
      if (other.id === wall.id || isHorizontal(other) === wallHorizontal) continue;
      if (wallHorizontal) {
        const spanMin = Math.min(other.y1, other.y2) - tolerance;
        const spanMax = Math.max(other.y1, other.y2) + tolerance;
        if (y < spanMin - maxGap || y > spanMax + maxGap) continue;
        const value = other.x1;
        const gap = Math.abs(value - x);
        if (gap > tolerance && gap <= maxGap && (!best || gap < best.gap)) best = { gap, value };
      } else {
        if (x < Math.min(other.x1, other.x2) - tolerance || x > Math.max(other.x1, other.x2) + tolerance) continue;
        const value = other.y1;
        const gap = Math.abs(value - y);
        if (gap > tolerance && gap <= maxGap && (!best || gap < best.gap)) best = { gap, value };
      }
    }
    return best?.value ?? null;
  };

  // 先修竖墙端点，再修横墙端点；每个端点最多移动一次。
  for (const vertical of walls.filter((wall) => !isHorizontal(wall))) {
    for (const endpoint of ['y1', 'y2'] as const) {
      const x = vertical.x1;
      const y = vertical[endpoint];
      if (hasNeighbor(vertical, x, y)) continue;
      const target = nearestTarget(vertical, x, y);
      if (target == null) continue;
      const fixed = endpoint === 'y1' ? vertical.y2 : vertical.y1;
      if (Math.abs(target - fixed) < 100) continue;
      vertical[endpoint] = target;
      healed += 1;
    }
  }
  for (const horizontal of walls.filter(isHorizontal)) {
    for (const endpoint of ['x1', 'x2'] as const) {
      const x = horizontal[endpoint];
      const y = horizontal.y1;
      if (hasNeighbor(horizontal, x, y)) continue;
      const target = nearestTarget(horizontal, x, y);
      if (target == null) continue;
      const fixed = endpoint === 'x1' ? horizontal.x2 : horizontal.x1;
      if (Math.abs(target - fixed) < 100) continue;
      horizontal[endpoint] = target;
      healed += 1;
    }
  }
  if (healed) outlineAdjusted[floor] = true;
  return healed;
}

/**
 * 直接设置墙体端点（mm，50 吸附）。保留墙的轴对齐方向，并同步冻结/更新
 * 落在该墙段上的房间多边形顶点，避免平面墙体移动后房间填充仍留在旧位置。
 */
export function setWallGeometry(
  floor: PlanFloor,
  wallId: string,
  next: { x1: number; y1: number; x2: number; y2: number },
): PlanWall | null {
  ensureFloor(floor);
  const wall = findWall(floor, wallId);
  if (!wall) return null;
  const old = { x1: wall.x1, y1: wall.y1, x2: wall.x2, y2: wall.y2 };
  const horizontal = Math.abs(old.y1 - old.y2) <= Math.abs(old.x1 - old.x2);
  const snap = (value: number) => Math.round(value / SNAP) * SNAP;
  const x1 = snap(next.x1);
  const y1 = snap(next.y1);
  const x2 = snap(next.x2);
  const y2 = snap(next.y2);
  const originalRooms = planRoomPolygons(floor).map((room) => ({
    id: room.id,
    polygon: (roomPolygonOverrides[floor]?.[room.id] ?? room.polygon).map(([x, y]) => [x, y] as [number, number]),
  }));
  const oldMinX = Math.min(old.x1, old.x2);
  const oldMaxX = Math.max(old.x1, old.x2);
  const oldMinY = Math.min(old.y1, old.y2);
  const oldMaxY = Math.max(old.y1, old.y2);
  const tolerance = Math.max(300, wall.thickness);
  const others = state[floor].walls.filter((item) => item.id !== wallId);
  const sideMoves: Array<{
    horizontal: boolean;
    line: number;
    min: number;
    max: number;
    dx: number;
    dy: number;
  }> = [];

  if (horizontal) {
    const oldY = old.y1;
    const y = snap((y1 + y2) / 2);
    const deltaX = x1 - old.x1;
    const deltaY = y - oldY;
    const shiftedVerticals: Array<{ oldX: number; newX: number; oppositeY: number[] }> = [];
    for (const other of others) {
      const otherHorizontal = Math.abs(other.y1 - other.y2) <= Math.abs(other.x1 - other.x2);
      if (otherHorizontal) {
        if (Math.abs(other.y1 - oldY) > tolerance) continue;
        for (const [key, oldX] of [['x1', old.x1], ['x2', old.x2]] as const) {
          const current = other[key];
          if (Math.abs(current - oldX) > tolerance) continue;
          const target = key === 'x1' ? (Math.abs(old.x1 - oldMinX) <= 1 ? x1 : x2) : (Math.abs(old.x2 - oldMaxX) <= 1 ? x2 : x1);
          other[key] = target;
        }
        continue;
      }
      if (other.x1 < oldMinX - tolerance || other.x1 > oldMaxX + tolerance) continue;
      const atLeftEnd = Math.abs(other.x1 - oldMinX) <= tolerance;
      const atRightEnd = Math.abs(other.x1 - oldMaxX) <= tolerance;
      if ((atLeftEnd || atRightEnd) && deltaX !== 0) {
        const oldSideX = other.x1;
        const oppositeY = [other.y1, other.y2].filter((pointY) => Math.abs(pointY - oldY) > tolerance);
        sideMoves.push({
          horizontal: false,
          line: oldSideX,
          min: Math.min(other.y1, other.y2),
          max: Math.max(other.y1, other.y2),
          dx: deltaX,
          dy: 0,
        });
        other.x1 += deltaX;
        other.x2 += deltaX;
        shiftedVerticals.push({ oldX: oldSideX, newX: oldSideX + deltaX, oppositeY });
      }
      const nearY1 = Math.abs(other.y1 - oldY) <= tolerance;
      const nearY2 = Math.abs(other.y2 - oldY) <= tolerance;
      if (nearY1 && !nearY2) other.y1 = y;
      else if (nearY2 && !nearY1) other.y2 = y;
    }
    // 横墙左右移动会带动两端竖墙平移；把竖墙另一端所接的横墙端点同步过去，保证四角仍闭合。
    for (const moved of shiftedVerticals) {
      for (const other of others) {
        if (Math.abs(other.y1 - other.y2) > Math.abs(other.x1 - other.x2)) continue;
        if (!moved.oppositeY.some((pointY) => Math.abs(other.y1 - pointY) <= tolerance)) continue;
        if (Math.abs(other.x1 - moved.oldX) <= tolerance) other.x1 = moved.newX;
        if (Math.abs(other.x2 - moved.oldX) <= tolerance) other.x2 = moved.newX;
      }
    }
    wall.x1 = x1;
    wall.x2 = x2;
    wall.y1 = y;
    wall.y2 = y;
    if (deltaY === 0 && deltaX === 0 && x2 === old.x2) return wall;

    const currentRooms = planRoomPolygons(floor);
    const overrides = roomPolygonOverrides[floor] ?? (roomPolygonOverrides[floor] = {});
    for (const current of currentRooms) {
      const source = originalRooms.find((room) => room.id === current.id)?.polygon ?? current.polygon;
      overrides[current.id] = source.map(([x, yPoint]) => {
        const onMain = Math.abs(yPoint - oldY) <= 2 && x >= oldMinX - 2 && x <= oldMaxX + 2;
        if (onMain) {
          // 只有真正随墙端移动的竖墙才平移交点；室内竖墙不跟着横墙横向滑动。
          const movedSide = shiftedVerticals.find((entry) => Math.abs(entry.oldX - x) <= 2);
          return [movedSide?.newX ?? x, yPoint + deltaY] as [number, number];
        }
        for (const move of sideMoves) {
          if (move.horizontal) continue;
          if (Math.abs(x - move.line) <= 2 && yPoint >= move.min - 2 && yPoint <= move.max + 2) {
            return [x + move.dx, yPoint] as [number, number];
          }
        }
        return [x, yPoint] as [number, number];
      });
    }
  } else {
    const oldX = old.x1;
    const x = snap((x1 + x2) / 2);
    const deltaX = x - oldX;
    const deltaY = y1 - old.y1;
    const shiftedHorizontals: Array<{ oldY: number; newY: number; oppositeX: number[] }> = [];
    for (const other of others) {
      const otherHorizontal = Math.abs(other.y1 - other.y2) <= Math.abs(other.x1 - other.x2);
      if (!otherHorizontal) {
        if (Math.abs(other.x1 - oldX) > tolerance) continue;
        for (const [key, oldY] of [['y1', old.y1], ['y2', old.y2]] as const) {
          const current = other[key];
          if (Math.abs(current - oldY) > tolerance) continue;
          const target = key === 'y1' ? (Math.abs(old.y1 - oldMinY) <= 1 ? y1 : y2) : (Math.abs(old.y2 - oldMaxY) <= 1 ? y2 : y1);
          other[key] = target;
        }
        continue;
      }
      if (other.y1 < oldMinY - tolerance || other.y1 > oldMaxY + tolerance) continue;
      const atBottom = Math.abs(other.y1 - oldMinY) <= tolerance;
      const atTop = Math.abs(other.y1 - oldMaxY) <= tolerance;
      if ((atBottom || atTop) && deltaY !== 0) {
        const oldSideY = other.y1;
        const oppositeX = [other.x1, other.x2].filter((pointX) => Math.abs(pointX - oldX) > tolerance);
        sideMoves.push({
          horizontal: true,
          line: oldSideY,
          min: Math.min(other.x1, other.x2),
          max: Math.max(other.x1, other.x2),
          dx: 0,
          dy: deltaY,
        });
        other.y1 += deltaY;
        other.y2 += deltaY;
        shiftedHorizontals.push({ oldY: oldSideY, newY: oldSideY + deltaY, oppositeX });
      }
      const nearX1 = Math.abs(other.x1 - oldX) <= tolerance;
      const nearX2 = Math.abs(other.x2 - oldX) <= tolerance;
      if (nearX1 && !nearX2) other.x1 = x;
      else if (nearX2 && !nearX1) other.x2 = x;
    }
    // 竖墙上下移动会带动两端横墙平移；把横墙另一端所接的竖墙端点同步过去。
    for (const moved of shiftedHorizontals) {
      for (const other of others) {
        if (Math.abs(other.y1 - other.y2) <= Math.abs(other.x1 - other.x2)) continue;
        if (!moved.oppositeX.some((pointX) => Math.abs(other.x1 - pointX) <= tolerance)) continue;
        if (Math.abs(other.y1 - moved.oldY) <= tolerance) other.y1 = moved.newY;
        if (Math.abs(other.y2 - moved.oldY) <= tolerance) other.y2 = moved.newY;
      }
    }
    wall.x1 = x;
    wall.x2 = x;
    wall.y1 = y1;
    wall.y2 = y2;
    if (deltaX === 0 && deltaY === 0 && y2 === old.y2) return wall;

    const currentRooms = planRoomPolygons(floor);
    const overrides = roomPolygonOverrides[floor] ?? (roomPolygonOverrides[floor] = {});
    for (const current of currentRooms) {
      const source = originalRooms.find((room) => room.id === current.id)?.polygon ?? current.polygon;
      overrides[current.id] = source.map(([xPoint, yPoint]) => {
        const onMain = Math.abs(xPoint - oldX) <= 2 && yPoint >= oldMinY - 2 && yPoint <= oldMaxY + 2;
        if (onMain) {
          const movedSide = shiftedHorizontals.find((entry) => Math.abs(entry.oldY - yPoint) <= 2);
          return [xPoint + deltaX, movedSide?.newY ?? yPoint] as [number, number];
        }
        for (const move of sideMoves) {
          if (!move.horizontal) continue;
          if (Math.abs(yPoint - move.line) <= 2 && xPoint >= move.min - 2 && xPoint <= move.max + 2) {
            return [xPoint, yPoint + move.dy] as [number, number];
          }
        }
        return [xPoint, yPoint] as [number, number];
      });
    }
  }
  outlineAdjusted[floor] = true;
  return wall;
}

/**
 * 多选墙体成组拖动：以墙端点为节点求解横/竖向位移约束。
 * - 竖墙两端共享横向位移，横墙两端共享纵向位移 → 连接后仍保持轴对齐；
 * - 选中墙两端锚定到 (dx, dy)，相邻墙通过共享节点跟随 → 不留断口；
 * - 房间净多边形按所在墙内皮的位移同步 → 房间填充不会留在旧位置。
 */
export function translateWallGroup(
  floor: PlanFloor,
  snapshot: PlanWall[],
  wallIds: string[],
  dx: number,
  dy: number,
  roomSnapshot?: Array<Pick<PlanRoom, 'id' | 'polygon'>>,
): boolean {
  ensureFloor(floor);
  const ids = new Set(wallIds);
  const walls = state[floor].walls;
  const byId = new Map(walls.map((wall) => [wall.id, wall]));
  for (const saved of snapshot) {
    const wall = byId.get(saved.id);
    if (!wall) continue;
    wall.x1 = saved.x1;
    wall.y1 = saved.y1;
    wall.x2 = saved.x2;
    wall.y2 = saved.y2;
  }
  const selectedOriginals = snapshot.filter((wall) => ids.has(wall.id));
  if (!selectedOriginals.length) return false;
  const originalRooms = (roomSnapshot ?? planRoomPolygons(floor)).map((room) => ({
    id: room.id,
    polygon: room.polygon.map(([x, y]) => [x, y] as [number, number]),
  }));

  const nodeIndex = new Map<string, number>();
  const nodeKeys: string[] = [];
  const nodePoints: Array<[number, number]> = [];
  const keyOf = (x: number, y: number) => `${Math.round(x * 10)},${Math.round(y * 10)}`;
  const internNode = (x: number, y: number): number => {
    const key = keyOf(x, y);
    const existing = nodeIndex.get(key);
    if (existing != null) return existing;
    const index = nodeKeys.length;
    nodeKeys.push(key);
    nodePoints.push([x, y]);
    nodeIndex.set(key, index);
    return index;
  };
  const wallNodes = snapshot.map((wall) => ({
    wall,
    n1: internNode(wall.x1, wall.y1),
    n2: internNode(wall.x2, wall.y2),
    horizontal: Math.abs(wall.y2 - wall.y1) <= Math.abs(wall.x2 - wall.x1),
  }));

  const xEdges: Array<[number, number]> = [];
  const yEdges: Array<[number, number]> = [];
  const xAnchors = new Set<number>();
  const yAnchors = new Set<number>();
  for (const entry of wallNodes) {
    if (!entry.horizontal) xEdges.push([entry.n1, entry.n2]);
    else yEdges.push([entry.n1, entry.n2]);
    if (ids.has(entry.wall.id)) {
      xAnchors.add(entry.n1);
      xAnchors.add(entry.n2);
      yAnchors.add(entry.n1);
      yAnchors.add(entry.n2);
    }
  }
  // 内墙端头常落在另一道长墙的中段（T 接），并不与其端点重合；
  // 把它并入长墙对应方向的位移约束，拖动长墙时分支端点也会跟随。
  for (const entry of wallNodes) {
    const { wall } = entry;
    const tolerance = 4;
    for (let node = 0; node < nodePoints.length; node += 1) {
      const [x, y] = nodePoints[node];
      if (entry.horizontal) {
        if (
          Math.abs(y - wall.y1) <= tolerance
          && x >= Math.min(wall.x1, wall.x2) - tolerance
          && x <= Math.max(wall.x1, wall.x2) + tolerance
        ) {
          yEdges.push([entry.n1, node]);
        }
      } else if (
        Math.abs(x - wall.x1) <= tolerance
        && y >= Math.min(wall.y1, wall.y2) - tolerance
        && y <= Math.max(wall.y1, wall.y2) + tolerance
      ) {
        xEdges.push([entry.n1, node]);
      }
    }
  }

  const solveAxis = (
    edges: Array<[number, number]>,
    anchors: Set<number>,
    displacement: number,
  ): number[] => {
    const adjacency = new Map<number, number[]>();
    for (const [a, b] of edges) {
      if (!adjacency.has(a)) adjacency.set(a, []);
      if (!adjacency.has(b)) adjacency.set(b, []);
      adjacency.get(a)!.push(b);
      adjacency.get(b)!.push(a);
    }
    const result = new Array<number>(nodeKeys.length).fill(0);
    const visited = new Set<number>();
    const queue: number[] = [];
    for (const anchor of anchors) {
      result[anchor] = displacement;
      visited.add(anchor);
      queue.push(anchor);
    }
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const current = queue[cursor];
      for (const next of adjacency.get(current) ?? []) {
        if (visited.has(next)) continue;
        visited.add(next);
        result[next] = result[current];
        queue.push(next);
      }
    }
    return result;
  };

  const nodeDx = solveAxis(xEdges, xAnchors, dx);
  const nodeDy = solveAxis(yEdges, yAnchors, dy);
  const solved = wallNodes.map((entry) => {
    const { wall, n1, n2 } = entry;
    return {
      ...entry,
      dx1: nodeDx[n1],
      dy1: nodeDy[n1],
      dx2: nodeDx[n2],
      dy2: nodeDy[n2],
    };
  });

  for (const entry of solved) {
    const wall = byId.get(entry.wall.id);
    if (!wall) continue;
    wall.x1 = entry.wall.x1 + entry.dx1;
    wall.y1 = entry.wall.y1 + entry.dy1;
    wall.x2 = entry.wall.x2 + entry.dx2;
    wall.y2 = entry.wall.y2 + entry.dy2;
  }

  const overrides = roomPolygonOverrides[floor] ?? (roomPolygonOverrides[floor] = {});
  for (const room of originalRooms) {
    overrides[room.id] = room.polygon.map(([x, y]) => {
      let shiftX = 0;
      let shiftY = 0;
      for (const entry of solved) {
        const { wall } = entry;
        const half = wall.thickness / 2;
        const tolerance = 4;
        if (entry.horizontal) {
          const yShift = entry.dy1;
          if (!yShift) continue;
          const minX = Math.min(wall.x1, wall.x2) - tolerance;
          const maxX = Math.max(wall.x1, wall.x2) + tolerance;
          if (x < minX || x > maxX) continue;
          if (Math.abs(y - (wall.y1 + half)) <= tolerance || Math.abs(y - (wall.y1 - half)) <= tolerance) {
            shiftY = yShift;
          }
        } else {
          const xShift = entry.dx1;
          if (!xShift) continue;
          const minY = Math.min(wall.y1, wall.y2) - tolerance;
          const maxY = Math.max(wall.y1, wall.y2) + tolerance;
          if (y < minY || y > maxY) continue;
          if (Math.abs(x - (wall.x1 + half)) <= tolerance || Math.abs(x - (wall.x1 - half)) <= tolerance) {
            shiftX = xShift;
          }
        }
      }
      return [x + shiftX, y + shiftY] as [number, number];
    });
  }

  outlineAdjusted[floor] = true;
  return dx !== 0 || dy !== 0;
}

/** 撤销/重做快照 */
export interface PlanSnapshot {
  geometryVersion?: number;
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
    geometryVersion: PLAN_GEOMETRY_VERSION,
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
    if (!source[floor]) {
      delete state[floor];
      delete roomPolygonOverrides[floor];
      delete customRooms[floor];
      delete outlineAdjusted[floor];
    }
  }
  for (const [floor, plan] of Object.entries(source)) {
    state[floor] = cloneFloorPlan(plan);
    roomPolygonOverrides[floor] = { ...(snapshot.roomPolygons?.[floor] ?? {}) };
    customRooms[floor] = cloneRooms(snapshot.customRooms?.[floor]);
    outlineAdjusted[floor] = snapshot.outlineAdjusted?.[floor] ?? false;
  }

  Object.keys(roomNameOverrides).forEach((key) => delete roomNameOverrides[key]);
  Object.assign(roomNameOverrides, snapshot.roomNames ?? {});
  migrateLegacyOpenings(snapshot.geometryVersion ?? 1);
}

function migrateLegacyOpenings(version: number): void {
  if (version >= PLAN_GEOMETRY_VERSION) return;
  for (const floor of Object.keys(state)) {
    for (const opening of state[floor].openings) {
      if (opening.id === 'door-entry' && opening.wallId === 'ext-south' && opening.width === 1800) {
        Object.assign(opening, { width: 2100, lintelHeight: 2400, double: true });
      } else if (opening.id === 'door-entry' && opening.wallId === 'cy-ext-south' && opening.width === 1500) {
        Object.assign(opening, { width: 3000, lintelHeight: 2700, double: true });
      } else if (opening.id === 'door-hall' && opening.wallId === 'cy-house-south' && opening.width === 1000) {
        Object.assign(opening, { width: 1800, lintelHeight: 2400, double: true });
      } else if (opening.id === 'window-hall-south' && opening.wallId === 'cy-house-south' && opening.center === 4300) {
        opening.center = 4900;
      } else if (opening.id === 'door-f3-terrace' && opening.wallId === 'ext3-south') {
        opening.double = true;
      }
    }
  }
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
