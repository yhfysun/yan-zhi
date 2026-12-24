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

export interface PlanBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface PlanSpatialNarrative {
  /** 只包含方位基准、房间方位与出入口，适合外观图提示词。 */
  roomText: string;
  /** 包含房间、出入口与家具语义位置的完整描述，适合平面效果图提示词。 */
  text: string;
  roomLines: string[];
  entranceLine: string;
  furnitureLines: string[];
}

export interface PlanSpatialNarrativeInput {
  rooms: PlanRoom[];
  walls: PlanWall[];
  openings: PlanOpening[];
  furniture: PlanFurniture[];
}

interface CompassPosition {
  compass: string;
  image: string;
}

function polygonBounds(polygon: Array<[number, number]>): PlanBounds {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const [x, y] of polygon) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

function resolveBounds(rooms: PlanRoom[], walls: PlanWall[]): PlanBounds {
  const boxes = rooms.map((room) => polygonBounds(room.polygon));
  if (!boxes.length) {
    for (const wall of walls) {
      boxes.push({
        minX: Math.min(wall.x1, wall.x2),
        minY: Math.min(wall.y1, wall.y2),
        maxX: Math.max(wall.x1, wall.x2),
        maxY: Math.max(wall.y1, wall.y2),
      });
    }
  }
  if (!boxes.length) return { minX: 0, minY: 0, maxX: 1, maxY: 1 };
  return boxes.reduce((box, item) => ({
    minX: Math.min(box.minX, item.minX),
    minY: Math.min(box.minY, item.minY),
    maxX: Math.max(box.maxX, item.maxX),
    maxY: Math.max(box.maxY, item.maxY),
  }), {
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
  });
}

function compassPosition(x: number, y: number, bounds: PlanBounds): CompassPosition {
  const width = Math.max(1, bounds.maxX - bounds.minX);
  const height = Math.max(1, bounds.maxY - bounds.minY);
  const nx = (x - bounds.minX) / width;
  const ny = (y - bounds.minY) / height;
  // 坐标系 Y 向上：图面上方 = 北，下方 = 南，左侧 = 西，右侧 = 东。
  const horizontal = nx < 0.36 ? 'west' : nx > 0.64 ? 'east' : 'center';
  const vertical = ny > 0.64 ? 'north' : ny < 0.36 ? 'south' : 'center';
  if (horizontal === 'center' && vertical === 'center') return { compass: '中央', image: '中央' };
  if (vertical === 'center') {
    return horizontal === 'west'
      ? { compass: '西侧中部', image: '左侧居中' }
      : { compass: '东侧中部', image: '右侧居中' };
  }
  if (horizontal === 'center') {
    return vertical === 'north'
      ? { compass: '北侧中部', image: '上方居中' }
      : { compass: '南侧中部', image: '下方居中' };
  }
  return {
    compass: `${horizontal === 'west' ? '西' : '东'}${vertical === 'north' ? '北' : '南'}角`,
    image: `${horizontal === 'west' ? '左' : '右'}${vertical === 'north' ? '上' : '下'}角`,
  };
}

function describeRoom(room: PlanRoom, bounds: PlanBounds): string {
  const center = roomCenter(room);
  const position = compassPosition(center[0], center[1], bounds);
  const name = room.name || room.roomId || '未命名空间';
  return `${name}：${roomArea(room)}㎡，位于${position.compass}（图面${position.image}）`;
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

function findRoomForPoint(rooms: PlanRoom[], x: number, y: number): PlanRoom | undefined {
  return rooms.find((room) => room.polygon.length >= 3 && pointInPolygon(x, y, room.polygon));
}

function describeFurniture(
  item: PlanFurniture,
  rooms: PlanRoom[],
  bounds: PlanBounds,
): string {
  const footprint = furnitureFootprint(item);
  const cx = footprint.x + footprint.w / 2;
  const cy = footprint.y + footprint.h / 2;
  const room = findRoomForPoint(rooms, cx, cy);
  if (room) {
    const position = compassPosition(cx, cy, polygonBounds(room.polygon));
    const rotation = item.rotation ? `，平面旋转 ${item.rotation}°` : '';
    return `${item.name}：位于${room.name || room.roomId || '房间'}${position.compass}（图面${position.image}）${rotation}`;
  }
  const position = compassPosition(cx, cy, bounds);
  const rotation = item.rotation ? `，平面旋转 ${item.rotation}°` : '';
  return `${item.name}：位于平面${position.compass}（图面${position.image}）${rotation}`;
}

function normalizedPosition(
  value: number,
  min: number,
  max: number,
  low: string,
  middle: string,
  high: string,
): string {
  const ratio = (value - min) / Math.max(1, max - min);
  if (ratio < 0.36) return low;
  if (ratio > 0.64) return high;
  return middle;
}

function describeExteriorDoors(
  openings: PlanOpening[],
  walls: PlanWall[],
  bounds: PlanBounds,
): string {
  const wallMap = new Map(walls.map((wall) => [wall.id, wall]));
  const midX = (bounds.minX + bounds.maxX) / 2;
  const midY = (bounds.minY + bounds.maxY) / 2;
  const isBoundaryWall = (wall: PlanWall): boolean => {
    if (wall.kind === 'external') return true;
    const horizontal = Math.abs(wall.x2 - wall.x1) >= Math.abs(wall.y2 - wall.y1);
    return horizontal
      ? Math.min(Math.abs(wall.y1 - bounds.minY), Math.abs(wall.y1 - bounds.maxY)) <= 500
      : Math.min(Math.abs(wall.x1 - bounds.minX), Math.abs(wall.x1 - bounds.maxX)) <= 500;
  };
  const lines: string[] = [];
  for (const opening of openings) {
    if (opening.kind !== 'door') continue;
    const wall = wallMap.get(opening.wallId);
    if (!wall || !isBoundaryWall(wall)) continue;
    const span = openingSpan(wall, opening);
    const cx = (span.ax + span.bx) / 2;
    const cy = (span.ay + span.by) / 2;
    const horizontal = Math.abs(wall.x2 - wall.x1) >= Math.abs(wall.y2 - wall.y1);
    if (horizontal) {
      const north = cy >= midY;
      const along = normalizedPosition(cx, bounds.minX, bounds.maxX, '偏西', '中部', '偏东');
      lines.push(
        `${opening.double ? '主入口（双开门）' : '外门'}位于${north ? '北墙' : '南墙'}${along}（图面${north ? '上方' : '下方'}）`,
      );
    } else {
      const east = cx >= midX;
      const along = normalizedPosition(cy, bounds.minY, bounds.maxY, '偏南', '中部', '偏北');
      lines.push(
        `${opening.double ? '主入口（双开门）' : '外门'}位于${east ? '东墙' : '西墙'}${along}（图面${east ? '右侧' : '左侧'}）`,
      );
    }
  }
  return lines.length ? `出入口：${lines.join('；')}。` : '';
}

/**
 * 把当前平面几何转换成大模型能直接理解的方位描述。
 * 所有方向都以图面为准：上方为北、下方为南、左侧为西、右侧为东。
 */
export function buildPlanSpatialNarrative(input: PlanSpatialNarrativeInput): PlanSpatialNarrative {
  const rooms = input.rooms.filter((room) => room.polygon.length >= 3);
  if (!rooms.length) {
    return { roomText: '', text: '', roomLines: [], entranceLine: '', furnitureLines: [] };
  }
  const bounds = resolveBounds(rooms, input.walls);
  const sortedRooms = [...rooms].sort((a, b) => roomArea(b) - roomArea(a));
  const roomLines = sortedRooms.map((room) => describeRoom(room, bounds));
  const entranceLine = describeExteriorDoors(input.openings, input.walls, bounds);
  const furnitureLines = input.furniture.map((item) => describeFurniture(item, rooms, bounds));
  const roomText = [
    '图面方位基准：图面上方为北、下方为南、左侧为西、右侧为东。',
    `房间方位（逐间核对，不得增减、合并、改名或调换位置）：${roomLines.join('；')}。`,
    entranceLine,
  ].filter(Boolean).join('');
  const text = [
    roomText,
    furnitureLines.length
      ? `家具与设备位置（轮廓、大小、朝向和位置须与输入线稿一致）：${furnitureLines.join('；')}。`
      : '',
  ].filter(Boolean).join('');
  return { roomText, text, roomLines, entranceLine, furnitureLines };
}
