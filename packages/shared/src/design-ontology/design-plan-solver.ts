// 智造设计 · 平面求解器（确定性，不经过大模型）。
//
// 输入：房间关系图 + 建筑外包尺寸；输出：每层房间矩形布局（不重叠、不出界）。
// 定位（交接文档第五节 4）：AI 只给关系，几何由这里算；结果仍需用户审阅与规则复核。
//
// 算法：按层做"南北两排"货架式排布。
//   1. 主要房间（客厅/卧室/老人房/餐厅）与关系图里标了南向的房间进南排，其余进北排；
//   2. 排深按面积占比分配，排内按优先级顺序横向切分，末位吸收取整误差，保证排宽正好等于面宽；
//   3. 目标面积总和超过可用面积时整体等比压缩并报 issue，绝不出界；
//   4. 连通（connected）关系若落不到共边位置，报 issue 交由用户复核，不假装满足。
//
// 坐标系：x 向东为正，y 向南为正（与 2D 平面 SVG 一致）；南排在下方。

import type { DesignRoomGraph } from './design-room-graph';
import type { JiangxiOrientation, JiangxiRoomKind } from './jiangxi-rules';

export interface DesignSolvedRoom {
  id: string;
  kind: JiangxiRoomKind;
  name?: string;
  floor: number;
  xMm: number;
  yMm: number;
  widthMm: number;
  depthMm: number;
  areaM2: number;
  orientation: JiangxiOrientation;
}

export interface DesignPlanSolveInput {
  graph: DesignRoomGraph;
  footprintWidthMm: number;
  footprintDepthMm: number;
  originXMm?: number;
  originYMm?: number;
}

export interface DesignPlanSolveResult {
  rooms: DesignSolvedRoom[];
  issues: string[];
  usedAreaM2: number;
  availableAreaM2: number;
}

const DEFAULT_AREA_M2: Record<JiangxiRoomKind, number> = {
  living: 24,
  bedroom: 15,
  elderBedroom: 15,
  dining: 12,
  kitchen: 9,
  bathroom: 5,
  storage: 5,
  farmTool: 8,
  corridor: 6,
  stair: 6,
  terrace: 8,
};

/** 排内优先级：数值越小越靠左（西），保证同层布局稳定可复现 */
const KIND_PRIORITY: Record<JiangxiRoomKind, number> = {
  living: 1,
  elderBedroom: 2,
  bedroom: 3,
  dining: 4,
  kitchen: 5,
  bathroom: 6,
  storage: 7,
  farmTool: 8,
  corridor: 9,
  stair: 10,
  terrace: 11,
};

const SOUTH_PREFERRED_KINDS = new Set<JiangxiRoomKind>(['living', 'bedroom', 'elderBedroom', 'dining']);
const SOUTH_ORIENTATIONS = new Set<string>(['south', 'southeast', 'southwest']);

/** 房间最小净宽：低于此值视为布局不可用 */
export const MIN_ROOM_WIDTH_MM = 900;
/** 房间最小净深：低于此值视为布局不可用（进深过浅无法布置家具与通行） */
export const MIN_ROOM_DEPTH_MM = 1200;

function roundMm(value: number): number {
  return Math.round(value);
}

function areaOf(node: { targetAreaM2?: number }, kind: JiangxiRoomKind): number {
  const target = node.targetAreaM2;
  return typeof target === 'number' && Number.isFinite(target) && target > 0 ? target : DEFAULT_AREA_M2[kind];
}

function prefersSouth(node: DesignRoomGraph['nodes'][number]): boolean {
  if (node.orientation && SOUTH_ORIENTATIONS.has(node.orientation)) return true;
  if (node.orientation) return false; // 明确指定了非南向，尊重输入
  return SOUTH_PREFERRED_KINDS.has(node.kind);
}

function sortByPriority<T extends { kind: JiangxiRoomKind; id: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const byPriority = KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind];
    return byPriority !== 0 ? byPriority : a.id.localeCompare(b.id);
  });
}

interface RowPlan {
  nodes: DesignRoomGraph['nodes'];
  areas: number[];
  depthMm: number;
  yMm: number;
  orientation: JiangxiOrientation;
}

function layoutRow(
  row: RowPlan,
  widthMm: number,
  originX: number,
  floor: number,
  issues: string[],
): DesignSolvedRoom[] {
  const solved: DesignSolvedRoom[] = [];
  const ordered = sortByPriority(row.nodes);
  const areaById = new Map(row.nodes.map((node, index) => [node.id, row.areas[index]]));
  const rowAreaMm2 = widthMm * row.depthMm;

  let cursorX = 0;
  ordered.forEach((node, index) => {
    const areaMm2 = (areaById.get(node.id) ?? 0) * 1_000_000;
    const isLast = index === ordered.length - 1;
    const width = isLast ? widthMm - cursorX : Math.min(widthMm - cursorX, roundMm(areaMm2 / row.depthMm));
    if (width <= 0) {
      issues.push(`第 ${floor} 层房间 ${node.id} 没有可用宽度，已跳过`);
      return;
    }
    if (width < MIN_ROOM_WIDTH_MM) {
      issues.push(`第 ${floor} 层房间 ${node.id} 净宽仅 ${width}mm，低于 ${MIN_ROOM_WIDTH_MM}mm，请调整面积或面宽`);
    }
    if (row.depthMm < MIN_ROOM_DEPTH_MM) {
      issues.push(`第 ${floor} 层房间 ${node.id} 净深仅 ${row.depthMm}mm，低于 ${MIN_ROOM_DEPTH_MM}mm，请调整面积或进深`);
    }
    const depth = row.depthMm;
    solved.push({
      id: node.id,
      kind: node.kind,
      ...(node.name ? { name: node.name } : {}),
      floor,
      xMm: originX + cursorX,
      yMm: row.yMm,
      widthMm: width,
      depthMm: depth,
      areaM2: Math.round((width * depth) / 100_000) / 10,
      orientation: row.orientation,
    });
    cursorX += width;
  });

  void rowAreaMm2;
  return solved;
}

/** 判断两个房间矩形是否共边（用于校验 connected 关系是否被满足） */
function sharesEdge(a: DesignSolvedRoom, b: DesignSolvedRoom, toleranceMm = 120): boolean {
  if (a.floor !== b.floor) return false;
  const overlapX = Math.min(a.xMm + a.widthMm, b.xMm + b.widthMm) - Math.max(a.xMm, b.xMm);
  const overlapY = Math.min(a.yMm + a.depthMm, b.yMm + b.depthMm) - Math.max(a.yMm, b.yMm);
  const gapX = Math.max(a.xMm, b.xMm) - Math.min(a.xMm + a.widthMm, b.xMm + b.widthMm);
  const gapY = Math.max(a.yMm, b.yMm) - Math.min(a.yMm + a.depthMm, b.yMm + b.depthMm);
  return (overlapX > toleranceMm && gapY <= toleranceMm) || (overlapY > toleranceMm && gapX <= toleranceMm);
}

/**
 * 求解平面布局。输入非法（尺寸非正、无节点）时返回空 rooms 与 issues，不抛异常。
 */
export function solveDesignPlan(input: DesignPlanSolveInput): DesignPlanSolveResult {
  const issues: string[] = [];
  const widthMm = Number(input?.footprintWidthMm);
  const depthMm = Number(input?.footprintDepthMm);
  const graph = input?.graph;

  if (!graph || !Array.isArray(graph.nodes) || !graph.nodes.length) {
    return { rooms: [], issues: ['房间关系图没有节点，无法求解'], usedAreaM2: 0, availableAreaM2: 0 };
  }
  if (!Number.isFinite(widthMm) || widthMm <= 0 || !Number.isFinite(depthMm) || depthMm <= 0) {
    return { rooms: [], issues: ['建筑外包尺寸必须是正数（毫米）'], usedAreaM2: 0, availableAreaM2: 0 };
  }

  const originX = Number.isFinite(input.originXMm) ? Number(input.originXMm) : 0;
  const originY = Number.isFinite(input.originYMm) ? Number(input.originYMm) : 0;
  const availableAreaM2 = Math.round((widthMm * depthMm) / 100_000) / 10;
  const rooms: DesignSolvedRoom[] = [];
  let usedAreaM2 = 0;

  const floors = Array.from(new Set(graph.nodes.map((node) => node.floor))).sort((a, b) => a - b);

  for (const floor of floors) {
    const floorNodes = graph.nodes.filter((node) => node.floor === floor);
    const areas = floorNodes.map((node) => areaOf(node, node.kind));
    const totalAreaM2 = areas.reduce((sum, value) => sum + value, 0);
    const availableMm2 = widthMm * depthMm;

    let scale = 1;
    if (totalAreaM2 * 1_000_000 > availableMm2) {
      scale = availableMm2 / (totalAreaM2 * 1_000_000);
      issues.push(
        `第 ${floor} 层目标面积合计 ${Math.round(totalAreaM2 * 10) / 10}㎡ 超过可用 ${availableAreaM2}㎡，已整体等比压缩`,
      );
    }
    const scaledAreas = areas.map((value) => value * scale);

    const southNodes: DesignRoomGraph['nodes'] = [];
    const northNodes: DesignRoomGraph['nodes'] = [];
    floorNodes.forEach((node, index) => {
      const bucket = prefersSouth(node) ? southNodes : northNodes;
      bucket.push({ ...node, targetAreaM2: scaledAreas[index] });
    });

    // 只有一排时不必分排深，避免把整层压成细条
    const southArea = southNodes.reduce((sum, node) => sum + (node.targetAreaM2 ?? 0), 0);
    const northArea = northNodes.reduce((sum, node) => sum + (node.targetAreaM2 ?? 0), 0);
    const totalScaled = southArea + northArea || 1;
    const hasBothRows = southNodes.length > 0 && northNodes.length > 0;
    const southDepth = hasBothRows
      ? Math.max(roundMm((depthMm * southArea) / totalScaled), Math.min(roundMm(depthMm / 2), depthMm))
      : depthMm;
    const clampedSouthDepth = Math.min(Math.max(southDepth, 0), depthMm);
    const northDepth = depthMm - clampedSouthDepth;

    if (hasBothRows && (clampedSouthDepth <= 0 || northDepth <= 0)) {
      issues.push(`第 ${floor} 层排深分配失败（南 ${clampedSouthDepth}mm / 北 ${northDepth}mm），请调整面积或进深`);
    }

    if (southNodes.length) {
      rooms.push(...layoutRow(
        {
          nodes: southNodes,
          areas: southNodes.map((node) => node.targetAreaM2 ?? 0),
          depthMm: hasBothRows ? clampedSouthDepth : depthMm,
          yMm: originY + (hasBothRows ? northDepth : 0),
          orientation: 'south',
        },
        widthMm,
        originX,
        floor,
        issues,
      ));
    }
    if (northNodes.length) {
      rooms.push(...layoutRow(
        {
          nodes: northNodes,
          areas: northNodes.map((node) => node.targetAreaM2 ?? 0),
          depthMm: hasBothRows ? northDepth : depthMm,
          yMm: originY,
          orientation: 'north',
        },
        widthMm,
        originX,
        floor,
        issues,
      ));
    }
  }

  // 竖向贯通：楼梯井跨层对齐、挑空在上方楼层保持为空（确定性，仅当存在楼梯/挑空时生效）
  applyVerticalFeatures(rooms, graph, issues);

  usedAreaM2 = Math.round(rooms.reduce((sum, room) => sum + room.areaM2, 0) * 10) / 10;

  // 关系满足性复核：connected 必须共边，separated 不应共边
  const byId = new Map(rooms.map((room) => [room.id, room]));
  for (const edge of graph.edges ?? []) {
    const a = byId.get(edge.from);
    const b = byId.get(edge.to);
    if (!a || !b) continue;
    const shared = sharesEdge(a, b);
    if (edge.relation === 'connected' && !shared) {
      issues.push(`关系 ${edge.from} → ${edge.to} 要求连通，但求解结果未共边，请复核`);
    }
    if (edge.relation === 'separated' && shared) {
      issues.push(`关系 ${edge.from} → ${edge.to} 要求分离，但求解结果共边，请复核`);
    }
  }

  return { rooms, issues, usedAreaM2, availableAreaM2 };
}

// ---------- 竖向贯通（楼梯井对齐 / 挑空） ----------

interface FloorRect { x: number; y: number; w: number; d: number }

/** 两矩形是否真实重叠（共享边不算）。tol 为容差，默认 1mm 避免边界误判 */
function rectOverlaps(a: FloorRect, b: FloorRect, tol = 1): boolean {
  return a.x < b.x + b.w - tol
    && b.x < a.x + a.w - tol
    && a.y < b.y + b.d - tol
    && b.y < a.y + a.d - tol;
}

function roomRect(room: DesignSolvedRoom): FloorRect {
  return { x: room.xMm, y: room.yMm, w: room.widthMm, d: room.depthMm };
}

/** 挑空最多向上贯通的楼层数，避免构造无限空洞 */
const MAX_VOID_STACK = 3;

/**
 * 对单层排布结果做竖向协调：
 *   1. 楼梯井对齐：把所有楼梯房间（跨层）落到同一片矩形（以最低层楼梯为锚），保证上下层竖向连续；
 *      与井重叠的非楼梯房间被让位删除。
 *   2. 挑空：void 房间在其上部楼层（最多 MAX_VOID_STACK 层）保持为空，落在空洞内的房间删除；
 *      挑空与楼梯井冲突、挑空位于最高层等不支持的组合给出 issue，绝不静默产出冲突几何。
 * 仅当存在 ≥2 层时生效；无楼梯/无挑空时不改动 rooms，保证既有单层与无竖向特征结果完全不变。
 */
function applyVerticalFeatures(
  rooms: DesignSolvedRoom[],
  graph: DesignRoomGraph,
  issues: string[],
): void {
  if (!rooms.length) return;
  const topFloor = Math.max(graph.floors ?? 1, ...rooms.map((room) => room.floor));
  if (topFloor < 2) return;

  const voidIds = new Set(graph.nodes.filter((node) => node.void).map((node) => node.id));
  const removed = new Set<string>();

  // 1. 楼梯井对齐
  const stairs = rooms.filter((room) => room.kind === 'stair' && !removed.has(room.id));
  let stairWell: FloorRect | null = null;
  let stairWellLo = 0;
  let stairWellHi = -1;
  if (stairs.length) {
    const stairFloors = stairs.map((room) => room.floor);
    const minStairFloor = Math.min(...stairFloors);
    const maxStairFloor = Math.max(...stairFloors);
    const anchor = stairs.find((room) => room.floor === minStairFloor) ?? stairs[0];
    stairWell = roomRect(anchor);
    stairWellLo = minStairFloor;
    stairWellHi = maxStairFloor;
    for (const stair of stairs) {
      stair.xMm = stairWell.x;
      stair.yMm = stairWell.y;
      stair.widthMm = stairWell.w;
      stair.depthMm = stairWell.d;
      stair.areaM2 = Math.round((stairWell.w * stairWell.d) / 100_000) / 10;
    }
    if (maxStairFloor - minStairFloor + 1 > 2) {
      issues.push(`楼梯井跨越 ${minStairFloor}~${maxStairFloor} 层，中间楼层请复核是否需保留楼梯平台`);
    }
  }

  // 2. 挑空：上部楼层保持为空
  for (const room of rooms) {
    if (!voidIds.has(room.id) || removed.has(room.id)) continue;
    const vRect = roomRect(room);
    if (stairWell && rectOverlaps(vRect, stairWell)) {
      issues.push(`挑空房间 ${room.id}（第 ${room.floor} 层）与楼梯井重叠，挑空处不能有楼梯井，请复核`);
    }
    if (room.floor >= topFloor) {
      issues.push(`挑空房间 ${room.id} 位于最高层，无法向上挑空，请复核`);
      continue;
    }
    const stackTop = Math.min(topFloor, room.floor + MAX_VOID_STACK);
    for (const upper of rooms) {
      if (upper === room || removed.has(upper.id)) continue;
      if (upper.floor <= room.floor || upper.floor > stackTop) continue;
      if (!rectOverlaps(roomRect(upper), vRect)) continue;
      if (upper.kind === 'stair') {
        issues.push(`挑空房间 ${room.id} 与第 ${upper.floor} 层楼梯冲突：挑空区域不能布置楼梯，请复核`);
        continue;
      }
      removed.add(upper.id);
    }
  }

  // 3. 让位：仅楼梯井竖向贯通的楼层范围内（stairWellLo~stairWellHi），删除与井重叠的非楼梯、非挑空房间；
  //    范围外的楼层没有楼梯井，不得误删（单跑楼梯不影响其上/下其它层）
  if (stairWell) {
    for (const room of rooms) {
      if (room.kind === 'stair' || voidIds.has(room.id) || removed.has(room.id)) continue;
      if (room.floor < stairWellLo || room.floor > stairWellHi) continue;
      if (rectOverlaps(roomRect(room), stairWell)) {
        removed.add(room.id);
        issues.push(`第 ${room.floor} 层房间 ${room.id} 与楼梯井（${stairWellLo}~${stairWellHi} 层竖向贯通）冲突，已让位删除，请复核该层布局`);
      }
    }
  }

  if (removed.size) {
    for (let index = rooms.length - 1; index >= 0; index -= 1) {
      if (removed.has(rooms[index].id)) rooms.splice(index, 1);
    }
  }
}
