// 智造设计 · 房间矩形 → 平面几何（墙网 + 房间多边形 + 门窗）。
//
// 桥接 shared 的平面求解器（design-plan-solver.ts）与 design-studio 的平面 store：
//   求解器坐标系：x 向东、**y 向南**（南排在下方），floor 为 1-based 数字。
//   design-studio：数学坐标 **y 向上**，墙按轴线、房间按净空多边形。
// 本文件负责：坐标翻转、边提取与共线合并、外墙/内墙判定、净空内缩、门窗自动生成。
//
// 确定性：不依赖大模型，相同输入必得相同几何；生成的门窗保证落在墙段内且互不重叠。

import type { DesignSolvedRoom } from '@yan-zhi/shared';
import type { JiangxiRoomKind } from '@yan-zhi/shared';
import {
  EXTERNAL_THICKNESS,
  INTERNAL_THICKNESS,
  type PlanOpening,
  type PlanRoom,
  type PlanWall,
} from './designStudioGeometry';
import type { PlanFloor } from './designStudioPlanStore';

export interface GeneratedFloorPlan {
  walls: PlanWall[];
  openings: PlanOpening[];
  rooms: PlanRoom[];
  issues: string[];
}

const DOOR_WIDTH = 900;
const WINDOW_WIDTH = 1500;
const MIN_OPENING_MARGIN = 150;

const KIND_LABEL: Record<JiangxiRoomKind, string> = {
  living: '客厅',
  bedroom: '卧室',
  elderBedroom: '老人房',
  dining: '餐厅',
  kitchen: '厨房',
  bathroom: '卫生间',
  storage: '储藏',
  farmTool: '农机间',
  corridor: '走廊',
  stair: '楼梯',
  terrace: '露台',
};

interface StudioRect {
  id: string;
  kind: JiangxiRoomKind;
  name: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface Interval {
  start: number;
  end: number;
}

function mergeIntervals(intervals: Interval[]): Interval[] {
  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  const merged: Interval[] = [];
  for (const item of sorted) {
    const last = merged[merged.length - 1];
    if (last && item.start <= last.end + 1) {
      last.end = Math.max(last.end, item.end);
    } else {
      merged.push({ ...item });
    }
  }
  return merged;
}

function overlap(a: Interval, b: Interval): Interval | null {
  const start = Math.max(a.start, b.start);
  const end = Math.min(a.end, b.end);
  return end - start > 0 ? { start, end } : null;
}

/** 求解器 y 向南 → studio y 向上 */
function toStudioRects(rooms: DesignSolvedRoom[]): { rects: StudioRect[]; issues: string[] } {
  const issues: string[] = [];
  const depth = rooms.reduce((max, room) => Math.max(max, room.yMm + room.depthMm), 0);
  const rects = rooms
    .filter((room) => room.widthMm > 0 && room.depthMm > 0)
    .map((room) => ({
      id: room.id,
      kind: room.kind,
      name: room.name || KIND_LABEL[room.kind] || room.id,
      x1: room.xMm,
      x2: room.xMm + room.widthMm,
      y1: depth - (room.yMm + room.depthMm),
      y2: depth - room.yMm,
    }));
  if (rects.length !== rooms.length) {
    issues.push('存在宽高非正的房间，已跳过');
  }
  return { rects, issues };
}

/**
 * 由房间矩形生成整层平面几何。
 * @param solvedRooms 该层的求解结果（调用方按 floor 过滤）
 * @param floor 目标楼层
 */
export function buildPlanFromRoomRects(solvedRooms: DesignSolvedRoom[], floor: PlanFloor): GeneratedFloorPlan {
  const issues: string[] = [];
  const rooms = (solvedRooms ?? []).filter((room) => room && Number.isFinite(room.xMm) && Number.isFinite(room.yMm));
  if (!rooms.length) {
    return { walls: [], openings: [], rooms: [], issues: ['没有可用于生成平面的房间矩形'] };
  }

  const { rects, issues: rectIssues } = toStudioRects(rooms);
  issues.push(...rectIssues);
  if (!rects.length) {
    return { walls: [], openings: [], rooms: [], issues };
  }

  const minX = Math.min(...rects.map((r) => r.x1));
  const maxX = Math.max(...rects.map((r) => r.x2));
  const minY = Math.min(...rects.map((r) => r.y1));
  const maxY = Math.max(...rects.map((r) => r.y2));

  // ---- 1. 边提取 + 共线合并 ----
  const vertical = new Map<number, Interval[]>();
  const horizontal = new Map<number, Interval[]>();
  for (const rect of rects) {
    for (const x of [rect.x1, rect.x2]) {
      const list = vertical.get(x) ?? [];
      list.push({ start: rect.y1, end: rect.y2 });
      vertical.set(x, list);
    }
    for (const y of [rect.y1, rect.y2]) {
      const list = horizontal.get(y) ?? [];
      list.push({ start: rect.x1, end: rect.x2 });
      horizontal.set(y, list);
    }
  }

  const walls: PlanWall[] = [];
  let wallIndex = 0;
  const wallSpans = new Map<string, Interval>();

  const pushWall = (
    axis: 'v' | 'h',
    coord: number,
    span: Interval,
  ): void => {
    const isExternal = axis === 'v'
      ? coord === minX || coord === maxX
      : coord === minY || coord === maxY;
    const kind = isExternal ? 'external' : 'internal';
    const thickness = isExternal ? EXTERNAL_THICKNESS : INTERNAL_THICKNESS;
    wallIndex += 1;
    const id = `wall-gen-${floor}-${wallIndex}`;
    const wall: PlanWall = axis === 'v'
      ? { id, floor, kind, thickness, x1: coord, y1: span.start, x2: coord, y2: span.end }
      : { id, floor, kind, thickness, x1: span.start, y1: coord, x2: span.end, y2: coord };
    walls.push(wall);
    wallSpans.set(id, span);
  };

  for (const [x, list] of [...vertical.entries()].sort((a, b) => a[0] - b[0])) {
    for (const span of mergeIntervals(list)) pushWall('v', x, span);
  }
  for (const [y, list] of [...horizontal.entries()].sort((a, b) => a[0] - b[0])) {
    for (const span of mergeIntervals(list)) pushWall('h', y, span);
  }

  // 同一条轴线上可能有多段（被房间打断），按坐标取全部候选
  const wallsAt = (axis: 'v' | 'h', coord: number): PlanWall[] =>
    walls.filter((wall) => (axis === 'v'
      ? wall.x1 === coord && wall.x2 === coord
      : wall.y1 === coord && wall.y2 === coord));

  // ---- 2. 房间净空多边形（按所在墙厚内缩） ----
  const halfExternal = EXTERNAL_THICKNESS / 2;
  const halfInternal = INTERNAL_THICKNESS / 2;
  const inset = (value: number, isEnvelope: boolean): number => (isEnvelope ? halfExternal : halfInternal);

  const planRooms: PlanRoom[] = rects.map((rect) => ({
    id: `room-${rect.id}`,
    roomId: rect.id,
    name: rect.name,
    floor,
    polygon: [
      [rect.x1 + inset(rect.x1, rect.x1 === minX), rect.y1 + inset(rect.y1, rect.y1 === minY)],
      [rect.x2 - inset(rect.x2, rect.x2 === maxX), rect.y1 + inset(rect.y1, rect.y1 === minY)],
      [rect.x2 - inset(rect.x2, rect.x2 === maxX), rect.y2 - inset(rect.y2, rect.y2 === maxY)],
      [rect.x1 + inset(rect.x1, rect.x1 === minX), rect.y2 - inset(rect.y2, rect.y2 === maxY)],
    ],
  }));

  // ---- 3. 门窗自动生成 ----
  const openings: PlanOpening[] = [];
  const usedByWall = new Map<string, Interval[]>();
  let doorSeq = 0;
  let windowSeq = 0;

  const placeOpening = (
    wall: PlanWall,
    kind: 'door' | 'window',
    targetSpan: Interval,
    width: number,
    sillHeight?: number,
  ): boolean => {
    const wallSpan = wallSpans.get(wall.id);
    if (!wallSpan) return false;
    const usable = overlap(wallSpan, targetSpan);
    if (!usable) return false;
    if (usable.end - usable.start < width + MIN_OPENING_MARGIN * 2) return false;

    const mid = (usable.start + usable.end) / 2;
    const center = wall.x1 === wall.x2
      ? Math.abs(mid - wall.y1) // 竖墙：沿 y 方向
      : Math.abs(mid - wall.x1); // 横墙：沿 x 方向

    const used = usedByWall.get(wall.id) ?? [];
    const candidate: Interval = { start: center - width / 2, end: center + width / 2 };
    if (used.some((item) => candidate.start < item.end && item.start < candidate.end)) return false;
    used.push(candidate);
    usedByWall.set(wall.id, used);

    if (kind === 'door') {
      doorSeq += 1;
      openings.push({
        id: `door-gen-${floor}-${doorSeq}`,
        wallId: wall.id,
        kind: 'door',
        center: Math.round(center),
        width,
        swing: 1,
        lintelHeight: 2100,
        code: `M${doorSeq}`,
      });
    } else {
      windowSeq += 1;
      openings.push({
        id: `window-gen-${floor}-${windowSeq}`,
        wallId: wall.id,
        kind: 'window',
        center: Math.round(center),
        width,
        sillHeight: sillHeight ?? 900,
        lintelHeight: 2400,
        code: `C${windowSeq}`,
      });
    }
    return true;
  };

  const wallForSide = (side: { axis: 'v' | 'h'; coord: number; span: Interval }): PlanWall | undefined =>
    wallsAt(side.axis, side.coord)
      .find((item) => overlap(wallSpans.get(item.id) ?? { start: 0, end: 0 }, side.span));

  for (const rect of rects) {
    const sides: Array<{ axis: 'v' | 'h'; coord: number; span: Interval; external: boolean }> = [
      { axis: 'v', coord: rect.x1, span: { start: rect.y1, end: rect.y2 }, external: rect.x1 === minX },
      { axis: 'v', coord: rect.x2, span: { start: rect.y1, end: rect.y2 }, external: rect.x2 === maxX },
      { axis: 'h', coord: rect.y1, span: { start: rect.x1, end: rect.x2 }, external: rect.y1 === minY },
      { axis: 'h', coord: rect.y2, span: { start: rect.x1, end: rect.x2 }, external: rect.y2 === maxY },
    ];

    // 门：优先内部墙（与相邻房间共用），其次外墙（当作出入口）；
    // 首选墙段已被占用时依次尝试其余边，避免共边房间抢同一段墙导致有人无门
    if (rect.kind !== 'terrace') {
      const candidates = [...sides].sort((a, b) => {
        if (a.external !== b.external) return a.external ? 1 : -1;
        return (b.span.end - b.span.start) - (a.span.end - a.span.start);
      });
      let placed = false;
      for (const side of candidates) {
        const wall = wallForSide(side);
        if (wall && placeOpening(wall, 'door', side.span, DOOR_WIDTH)) {
          placed = true;
          break;
        }
      }
      if (!placed) issues.push(`房间 ${rect.id} 没有找到可开门的墙段`);
    }

    // 窗：只开在贴外包络的墙上
    const windowSides = sides
      .filter((side) => side.external)
      .sort((a, b) => (b.span.end - b.span.start) - (a.span.end - a.span.start));
    const sill = rect.kind === 'bathroom' ? 1500 : 900;
    for (const side of windowSides) {
      const wall = wallForSide(side);
      if (wall && placeOpening(wall, 'window', side.span, WINDOW_WIDTH, sill)) break;
    }
  }

  return { walls, openings, rooms: planRooms, issues };
}
