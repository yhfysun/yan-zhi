// 智造设计 · 图片转 2D 线稿的确定性投影。
//
// 视觉模型只负责把图片里的房间还原为轴对齐矩形；这里负责把矩形映射为
// 现有 2D 平面求解结果契约，并生成与“应用到平面”后一致的线稿预览。

import type {
  DesignSolvedRoom,
  DesignSvgRoomRect,
  JiangxiRoomKind,
} from '@yan-zhi/shared';
import { buildPlanFromRoomRects } from './designStudioRoomRects';
import type { PlanWall } from './designStudioGeometry';
import type { PlanFloor } from './designStudioPlanStore';

export interface RasterLineArtFloor {
  floor: number;
  label: string;
  widthMm: number;
  depthMm: number;
  rooms: DesignSolvedRoom[];
  svg: string;
}

export interface RasterLineArtApplyPayload {
  sourceName: string;
  rooms: DesignSolvedRoom[];
  floors: RasterLineArtFloor[];
  widthMm: number;
  depthMm: number;
  floorCount: number;
}

export interface RasterLineArtUnderlayPayload {
  sourceName: string;
  svg: string;
  width: number;
  height: number;
}

const ROOM_LABELS: Record<JiangxiRoomKind, string> = {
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

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function roomLabel(room: DesignSvgRoomRect): string {
  return room.name?.trim() || ROOM_LABELS[room.kind ?? 'storage'] || '房间';
}

/**
 * 把解析出的房间矩形直接映射为 2D 平面可写入的房间，不重新做南北排版，
 * 从而保留图片里的相对位置、外轮廓和楼层关系。
 */
export function rasterRectsToSolvedRooms(
  rects: DesignSvgRoomRect[],
  scaleMmPerUnit = 1,
): DesignSolvedRoom[] {
  const scale = Number.isFinite(scaleMmPerUnit) && scaleMmPerUnit > 0 ? scaleMmPerUnit : 1;
  const usable = (rects ?? []).filter((rect) => (
    rect.width > 0
    && rect.height > 0
    && Number.isFinite(rect.x)
    && Number.isFinite(rect.y)
  ));
  if (!usable.length) return [];
  const minX = Math.min(...usable.map((rect) => rect.x));
  const minY = Math.min(...usable.map((rect) => rect.y));
  return usable.map((rect, index) => {
    const widthMm = Math.max(100, Math.round(rect.width * scale));
    const depthMm = Math.max(100, Math.round(rect.height * scale));
    const floor = Number.isInteger(rect.floor) && (rect.floor as number) >= 1 ? (rect.floor as number) : 1;
    const kind = rect.kind ?? 'storage';
    return {
      id: rect.id || `raster-room-${index + 1}`,
      kind,
      name: roomLabel(rect),
      floor,
      xMm: Math.max(0, Math.round((rect.x - minX) * scale)),
      yMm: Math.max(0, Math.round((rect.y - minY) * scale)),
      widthMm,
      depthMm,
      areaM2: Math.round((widthMm * depthMm) / 100_000) / 10,
      orientation: 'south',
    };
  });
}

function renderFloorLineArt(floor: number, rooms: DesignSolvedRoom[]): RasterLineArtFloor {
  const floorRooms = rooms.filter((room) => room.floor === floor);
  const widthMm = Math.max(...floorRooms.map((room) => room.xMm + room.widthMm), 1);
  const depthMm = Math.max(...floorRooms.map((room) => room.yMm + room.depthMm), 1);
  const pad = Math.max(400, Math.round(Math.max(widthMm, depthMm) * 0.04));
  const planFloor = `floor${floor}` as PlanFloor;
  const plan = buildPlanFromRoomRects(floorRooms, planFloor);
  const screenY = (y: number) => depthMm - y;
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${widthMm + pad * 2} ${depthMm + pad * 2}" role="img" aria-label="第 ${floor} 层平面线稿">`,
    `<rect x="${-pad}" y="${-pad}" width="${widthMm + pad * 2}" height="${depthMm + pad * 2}" fill="#ffffff"/>`,
  ];

  for (const room of floorRooms) {
    parts.push(
      `<rect x="${room.xMm}" y="${room.yMm}" width="${room.widthMm}" height="${room.depthMm}" `
      + 'fill="#f8fafc" stroke="none"/>',
    );
  }

  const wallByIndex = new Map<string, PlanWall>();
  for (const wall of plan.walls) {
    wallByIndex.set(wall.id, wall);
    parts.push(
      `<line x1="${wall.x1}" y1="${screenY(wall.y1)}" x2="${wall.x2}" y2="${screenY(wall.y2)}" `
      + `stroke="#111827" stroke-width="${wall.thickness}" stroke-linecap="butt"/>`,
    );
  }

  for (const opening of plan.openings) {
    const wall = wallByIndex.get(opening.wallId);
    if (!wall) continue;
    const x1 = wall.x1;
    const y1 = screenY(wall.y1);
    const x2 = wall.x2;
    const y2 = screenY(wall.y2);
    const length = Math.hypot(x2 - x1, y2 - y1) || 1;
    const ux = (x2 - x1) / length;
    const uy = (y2 - y1) / length;
    const ax = x1 + ux * (opening.center - opening.width / 2);
    const ay = y1 + uy * (opening.center - opening.width / 2);
    const bx = x1 + ux * (opening.center + opening.width / 2);
    const by = y1 + uy * (opening.center + opening.width / 2);
    parts.push(
      `<line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" stroke="#ffffff" stroke-width="${wall.thickness + 80}" stroke-linecap="butt"/>`,
    );
    if (opening.kind === 'window') {
      parts.push(
        `<line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" stroke="#111827" stroke-width="${Math.max(50, wall.thickness * 0.28)}" stroke-linecap="butt"/>`,
        `<line x1="${ax + uy * 55}" y1="${ay - ux * 55}" x2="${bx + uy * 55}" y2="${by - ux * 55}" stroke="#64748b" stroke-width="34"/>`,
      );
    } else {
      parts.push(
        `<line x1="${ax}" y1="${ay}" x2="${ax + uy * 55}" y2="${ay - ux * 55}" stroke="#111827" stroke-width="60"/>`,
        `<line x1="${bx}" y1="${by}" x2="${bx - uy * 55}" y2="${by + ux * 55}" stroke="#111827" stroke-width="60"/>`,
      );
    }
  }

  for (const room of floorRooms) {
    const cx = room.xMm + room.widthMm / 2;
    const cy = room.yMm + room.depthMm / 2;
    const fontSize = Math.max(180, Math.min(420, Math.min(room.widthMm, room.depthMm) * 0.11));
    const subSize = Math.max(130, fontSize * 0.58);
    parts.push(
      `<text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="middle" `
      + `font-family="Microsoft YaHei, PingFang SC, Noto Sans SC, sans-serif" font-size="${fontSize}" `
      + `font-weight="600" fill="#334155">${escapeXml(room.name || ROOM_LABELS[room.kind] || '房间')}</text>`,
      `<text x="${cx}" y="${cy + fontSize * 1.15}" text-anchor="middle" dominant-baseline="middle" `
      + `font-family="ui-monospace, monospace" font-size="${subSize}" fill="#64748b">${room.areaM2.toFixed(1)}㎡</text>`,
    );
  }

  parts.push('</svg>');
  return {
    floor,
    label: `${floor}F`,
    widthMm,
    depthMm,
    rooms: floorRooms,
    svg: parts.join(''),
  };
}

/** 为每层生成与最终 2D 可编辑平面一致的线稿预览。 */
export function buildRasterLineArtFloors(rooms: DesignSolvedRoom[]): RasterLineArtFloor[] {
  const floors = [...new Set((rooms ?? []).map((room) => room.floor))].sort((a, b) => a - b);
  return floors.map((floor) => renderFloorLineArt(floor, rooms));
}
