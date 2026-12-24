// 智造设计 · 路径 B：应用侧几何结构化导出。
// 直接复用平面几何数据生成条件清单与掩膜配色，供去标注线稿、mask 合成和图生图条件使用。

import {
  furnitureFootprint,
  openingSpan,
  roomArea,
  roomCenter,
  type PlanFurniture,
  type PlanOpening,
  type PlanRoom,
  type PlanWall,
} from './designStudioGeometry';

/** 房间 mask 的唯一颜色表；每个颜色只对应一个房间。 */
export const PLAN_GEOMETRY_ROOM_COLORS = [
  '#ff3b30',
  '#34c759',
  '#0a84ff',
  '#ffcc00',
  '#af52de',
  '#ff9500',
  '#5ac8fa',
  '#ff2d55',
  '#30d158',
  '#64d2ff',
  '#bf5af2',
  '#ffd60a',
  '#ff6482',
  '#66d4cf',
  '#ff9f0a',
  '#8e8e93',
] as const;

export function geometryRoomColor(index: number): string {
  const safe = Number.isFinite(index) && index >= 0 ? Math.floor(index) : 0;
  return PLAN_GEOMETRY_ROOM_COLORS[safe % PLAN_GEOMETRY_ROOM_COLORS.length];
}

export interface DesignGeometryRoomCondition {
  id: string;
  roomId: string;
  name: string;
  areaM2: number;
  polygon: Array<[number, number]>;
  center: [number, number];
  maskColor: string;
}

export interface DesignGeometryOpeningCondition {
  id: string;
  code: string;
  kind: PlanOpening['kind'];
  wallId: string;
  center: number;
  width: number;
  double: boolean;
  swing?: 1 | -1;
  span: { a: [number, number]; b: [number, number] };
}

export interface DesignGeometryFurnitureCondition {
  id: string;
  name: string;
  kind: PlanFurniture['kind'];
  shape: PlanFurniture['shape'];
  x: number;
  y: number;
  w: number;
  h: number;
  height: number;
  rotation: number;
  roomId: string;
}

export interface DesignGeometryConditions {
  schema: 'yanzhi.design.geometry';
  schemaVersion: 1;
  floor: string;
  floorLabel: string;
  storey_count: number;
  width_mm: number;
  depth_mm: number;
  rooms: DesignGeometryRoomCondition[];
  openings: DesignGeometryOpeningCondition[];
  furniture: DesignGeometryFurnitureCondition[];
}

export interface PlanGeometryAssets {
  /** 去标注后的几何 SVG（保留房间底色与几何线条；仅作几何数据源，不再作为模型参考图）。 */
  cleanSvg: string;
  /** 仅墙/门窗/家具等线条的透明叠加 SVG，用于最终合成。 */
  overlaySvg: string;
  wallMaskSvg: string;
  openingMaskSvg: string;
  roomMaskSvg: string;
  contourMaskSvg: string;
  furnitureMaskSvg: string;
  roomMaskPalette: Record<string, string>;
}

export interface DesignGeometryConditionsInput {
  floor: string;
  floorLabel: string;
  storeyCount: number;
  widthMm: number;
  depthMm: number;
  walls: PlanWall[];
  openings: PlanOpening[];
  rooms: PlanRoom[];
  furniture: PlanFurniture[];
}

function pointInPolygon(x: number, y: number, polygon: Array<[number, number]>): boolean {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const [xi, yi] = polygon[index];
    const [xj, yj] = polygon[previous];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function roomIdForPoint(rooms: PlanRoom[], x: number, y: number): string {
  const hit = rooms.find((room) => room.polygon.length >= 3 && pointInPolygon(x, y, room.polygon));
  return hit?.roomId || '';
}

/**
 * 把当前平面几何转成网关可直接消费的结构化条件。
 * 坐标全部为 mm，与原平面几何一致；maskColor 与 roomMaskSvg 中该房间的填充颜色一致。
 */
export function buildDesignGeometryConditions(input: DesignGeometryConditionsInput): DesignGeometryConditions {
  const rooms = input.rooms.map((room, index) => ({
    id: room.id,
    roomId: room.roomId,
    name: room.name || room.roomId || `房间${index + 1}`,
    areaM2: roomArea(room),
    polygon: room.polygon.map(([x, y]) => [x, y] as [number, number]),
    center: roomCenter(room),
    maskColor: geometryRoomColor(index),
  }));
  const wallMap = new Map(input.walls.map((wall) => [wall.id, wall]));
  const openings = input.openings.map((opening) => {
    const wall = wallMap.get(opening.wallId);
    const span = wall ? openingSpan(wall, opening) : { ax: 0, ay: 0, bx: 0, by: 0 };
    return {
      id: opening.id,
      code: opening.code || '',
      kind: opening.kind,
      wallId: opening.wallId,
      center: opening.center,
      width: opening.width,
      double: !!opening.double,
      ...(opening.swing ? { swing: opening.swing } : {}),
      span: {
        a: [span.ax, span.ay] as [number, number],
        b: [span.bx, span.by] as [number, number],
      },
    };
  });
  const furniture = input.furniture.map((item) => {
    const footprint = furnitureFootprint(item);
    const cx = footprint.x + footprint.w / 2;
    const cy = footprint.y + footprint.h / 2;
    return {
      id: item.id,
      name: item.name,
      kind: item.kind,
      shape: item.shape,
      x: item.x,
      y: item.y,
      w: item.w,
      h: item.h,
      height: item.height,
      rotation: item.rotation ?? 0,
      roomId: roomIdForPoint(input.rooms, cx, cy),
    };
  });
  return {
    schema: 'yanzhi.design.geometry',
    schemaVersion: 1,
    floor: input.floor,
    floorLabel: input.floorLabel,
    storey_count: Math.max(1, Math.round(Number(input.storeyCount) || 1)),
    width_mm: Math.max(0, Math.round(Number(input.widthMm) || 0)),
    depth_mm: Math.max(0, Math.round(Number(input.depthMm) || 0)),
    rooms,
    openings,
    furniture,
  };
}

/** 短提示词用的房间功能与图面方位，避免去标注后模型把厨房/卧室互换。 */
export function compactRoomLayoutPrompt(roomLines: string[]): string {
  return roomLines
    .map((line) => line
      .replace(/：.*?，位于/, '位于')
      .replace(/[（(]图面[^）)]*[）)]/g, '')
      .trim())
    .filter(Boolean)
    .join('；');
}

/**
 * 把应用直接导出的平面 SVG 适配到与几何 mask 相同的方形画布（只补白边，不改任何图形/标注）。
 * 模型参考图必须用导出的 PNG，而不是另一套 cleanSvg 重新栅格化的结果。
 */
export function squareDesignPlanSvg(sourceSvg: string): string {
  const match = /viewBox=["']([^"']+)["']/i.exec(sourceSvg);
  const parts = (match?.[1] || '0 0 1600 1000').trim().split(/\s+/).map(Number);
  const [rawX, rawY, rawW, rawH] = parts;
  const x = Number.isFinite(rawX) ? rawX : 0;
  const y = Number.isFinite(rawY) ? rawY : 0;
  const width = Number.isFinite(rawW) && rawW > 0 ? rawW : 1600;
  const height = Number.isFinite(rawH) && rawH > 0 ? rawH : 1000;
  const side = Math.max(width, height, 1);
  const minX = x - (side - width) / 2;
  const minY = y - (side - height) / 2;
  const viewBox = `${minX} ${minY} ${side} ${side}`;
  let out = sourceSvg;
  if (match) {
    out = out.replace(match[0], `viewBox="${viewBox}"`);
  } else {
    out = out.replace(/<svg\b/i, `<svg viewBox="${viewBox}"`);
  }
  return out
    .replace(/\bwidth=["'][^"']*["']/i, 'width="1024"')
    .replace(/\bheight=["'][^"']*["']/i, 'height="1024"')
    .replace(/\bpreserveAspectRatio=["'][^"']*["']/i, 'preserveAspectRatio="xMidYMid meet"');
}
