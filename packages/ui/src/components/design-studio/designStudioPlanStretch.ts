import type { PlanOpening, PlanRoom, PlanWall } from './designStudioGeometry';
import { wallAabb, wallLength } from './designStudioGeometry';

export interface PlanStretchInput {
  walls: PlanWall[];
  openings: PlanOpening[];
  rooms: PlanRoom[];
  targetWidthMm: number;
  targetDepthMm: number;
  strategy?: 'proportional' | 'priority';
}

export interface PlanStretchResult {
  walls: PlanWall[];
  openings: PlanOpening[];
  rooms: PlanRoom[];
  errors: string[];
}

interface AxisTransform {
  source: number[];
  target: number[];
}

function mapAxis(value: number, axis: AxisTransform): number {
  for (let index = 0; index < axis.source.length - 1; index += 1) {
    const start = axis.source[index];
    const end = axis.source[index + 1];
    if (value <= end || index === axis.source.length - 2) {
      const span = end - start;
      if (span <= 0) return axis.target[index];
      const ratio = Math.max(0, Math.min(1, (value - start) / span));
      return Math.round(axis.target[index] + ratio * (axis.target[index + 1] - axis.target[index]));
    }
  }
  return axis.target[axis.target.length - 1];
}

function planBounds(walls: PlanWall[]): { minX: number; minY: number; maxX: number; maxY: number } {
  return walls.reduce((bounds, wall) => {
    const box = wallAabb(wall);
    return {
      minX: Math.min(bounds.minX, box.minX),
      minY: Math.min(bounds.minY, box.minY),
      maxX: Math.max(bounds.maxX, box.maxX),
      maxY: Math.max(bounds.maxY, box.maxY),
    };
  }, { minX: Number.POSITIVE_INFINITY, minY: Number.POSITIVE_INFINITY, maxX: Number.NEGATIVE_INFINITY, maxY: Number.NEGATIVE_INFINITY });
}

function proportionalAxisTransform(
  sourceOuterMin: number,
  sourceOuterMax: number,
  sourceAxisMin: number,
  sourceAxisMax: number,
  targetOuterSize: number,
): AxisTransform | null {
  const leftInset = sourceAxisMin - sourceOuterMin;
  const rightInset = sourceOuterMax - sourceAxisMax;
  if (targetOuterSize < leftInset + rightInset) return null;
  return {
    source: [sourceAxisMin, sourceAxisMax],
    target: [sourceOuterMin + leftInset, sourceOuterMin + targetOuterSize - rightInset],
  };
}

const PRIORITY_WEIGHTS: Array<{ match: RegExp; weight: number }> = [
  { match: /老人房/, weight: 6 },
  { match: /客厅|堂屋|起居/, weight: 5 },
  { match: /卧室|主卧|次卧|书房/, weight: 4 },
  { match: /厨房|餐厅|餐厨/, weight: 3 },
  { match: /卫生间|公卫|浴室|储藏|衣帽|农机/, weight: 2 },
];

function roomPriority(room: PlanRoom): number {
  for (const item of PRIORITY_WEIGHTS) {
    if (item.match.test(room.name)) return item.weight;
  }
  return 1;
}

function axisAnchors(walls: PlanWall[], axis: 'x' | 'y', sourceMin: number, sourceMax: number): number[] {
  const positions = new Set<number>([sourceMin, sourceMax]);
  for (const wall of walls) {
    const isAligned = axis === 'x' ? wall.x1 === wall.x2 : wall.y1 === wall.y2;
    if (!isAligned) continue;
    positions.add(axis === 'x' ? wall.x1 : wall.y1);
  }
  return [...positions].sort((a, b) => a - b);
}

function roomAxisSpan(room: PlanRoom, axis: 'x' | 'y'): { min: number; max: number } {
  const values = room.polygon.map((point) => point[axis === 'x' ? 0 : 1]);
  return { min: Math.min(...values), max: Math.max(...values) };
}

function allocateTargetSpans(
  sourceSpans: number[],
  weights: number[],
  targetTotal: number,
): number[] | null {
  const sourceTotal = sourceSpans.reduce((total, span) => total + span, 0);
  const delta = targetTotal - sourceTotal;
  const shares = delta >= 0 ? weights : weights.map((weight) => Math.max(1, 7 - weight));
  const shareTotal = shares.reduce((total, share) => total + share, 0);
  const raw = sourceSpans.map((span, index) => span + (delta * shares[index]) / shareTotal);
  const rounded = raw.map((span) => Math.round(span));
  const remainder = targetTotal - rounded.reduce((total, span) => total + span, 0);
  rounded[rounded.length - 1] += remainder;
  return rounded.some((span) => span < 900) ? null : rounded;
}

function priorityAxisTransform(
  sourceOuterMin: number,
  sourceOuterMax: number,
  sourceAxisMin: number,
  sourceAxisMax: number,
  targetOuterSize: number,
  walls: PlanWall[],
  rooms: PlanRoom[],
  axis: 'x' | 'y',
): AxisTransform | null {
  const proportional = proportionalAxisTransform(sourceOuterMin, sourceOuterMax, sourceAxisMin, sourceAxisMax, targetOuterSize);
  if (!proportional) return null;
  const source = axisAnchors(walls, axis, sourceAxisMin, sourceAxisMax);
  if (source.length <= 2) return proportional;

  const sourceSpans = source.slice(1).map((position, index) => position - source[index]);
  const weights = sourceSpans.map((_, index) => {
    const midpoint = source[index] + sourceSpans[index] / 2;
    const covering = rooms.filter((room) => {
      const span = roomAxisSpan(room, axis);
      return midpoint >= span.min && midpoint <= span.max;
    });
    return covering.length ? Math.max(...covering.map(roomPriority)) : 1;
  });
  const targetSpans = allocateTargetSpans(sourceSpans, weights, proportional.target[1] - proportional.target[0]);
  if (!targetSpans) return null;

  const target = [proportional.target[0]];
  for (const span of targetSpans) {
    target.push(target[target.length - 1] + span);
  }
  return { source, target };
}

function transformWall(wall: PlanWall, xAxis: AxisTransform, yAxis: AxisTransform): PlanWall {
  const horizontal = wall.y1 === wall.y2;
  const vertical = wall.x1 === wall.x2;
  return {
    ...wall,
    x1: mapAxis(wall.x1, xAxis),
    y1: mapAxis(wall.y1, yAxis),
    x2: mapAxis(wall.x2, xAxis),
    y2: mapAxis(wall.y2, yAxis),
    // 轴对齐墙体的位置坐标不允许在拉伸中变成斜线。
    ...(horizontal ? { y1: mapAxis(wall.y1, yAxis), y2: mapAxis(wall.y1, yAxis) } : {}),
    ...(vertical ? { x1: mapAxis(wall.x1, xAxis), x2: mapAxis(wall.x1, xAxis) } : {}),
  };
}

function transformOpening(opening: PlanOpening, sourceWall: PlanWall, targetWall: PlanWall): PlanOpening {
  const sourceLength = wallLength(sourceWall);
  const targetLength = wallLength(targetWall);
  return {
    ...opening,
    center: sourceLength > 0 ? Math.round((opening.center / sourceLength) * targetLength) : 0,
  };
}

function transformRoom(room: PlanRoom, xAxis: AxisTransform, yAxis: AxisTransform): PlanRoom {
  return {
    ...room,
    polygon: room.polygon.map(([x, y]) => [mapAxis(x, xAxis), mapAxis(y, yAxis)] as [number, number]),
  };
}

export function stretchPlan(input: PlanStretchInput): PlanStretchResult {
  if (input.walls.length === 0) {
    return { ...input, errors: [] };
  }
  if (input.targetWidthMm < 1800 || input.targetDepthMm < 1800) {
    return {
      walls: input.walls,
      openings: input.openings,
      rooms: input.rooms,
      errors: [
        ...(input.targetWidthMm < 1800 ? ['目标面宽过小，至少需要 1800mm。'] : []),
        ...(input.targetDepthMm < 1800 ? ['目标进深过小，至少需要 1800mm。'] : []),
      ],
    };
  }

  const outer = planBounds(input.walls);
  const sourceAxisMinX = Math.min(...input.walls.map((wall) => Math.min(wall.x1, wall.x2)));
  const sourceAxisMaxX = Math.max(...input.walls.map((wall) => Math.max(wall.x1, wall.x2)));
  const sourceAxisMinY = Math.min(...input.walls.map((wall) => Math.min(wall.y1, wall.y2)));
  const sourceAxisMaxY = Math.max(...input.walls.map((wall) => Math.max(wall.y1, wall.y2)));

  const strategy = input.strategy ?? 'proportional';
  const xAxis = strategy === 'priority'
    ? priorityAxisTransform(outer.minX, outer.maxX, sourceAxisMinX, sourceAxisMaxX, input.targetWidthMm, input.walls, input.rooms, 'x')
    : proportionalAxisTransform(outer.minX, outer.maxX, sourceAxisMinX, sourceAxisMaxX, input.targetWidthMm);
  const yAxis = strategy === 'priority'
    ? priorityAxisTransform(outer.minY, outer.maxY, sourceAxisMinY, sourceAxisMaxY, input.targetDepthMm, input.walls, input.rooms, 'y')
    : proportionalAxisTransform(outer.minY, outer.maxY, sourceAxisMinY, sourceAxisMaxY, input.targetDepthMm);
  if (!xAxis || !yAxis) {
    return {
      walls: input.walls,
      openings: input.openings,
      rooms: input.rooms,
      errors: ['目标轮廓小于墙厚和最小可建尺寸，无法拉伸。'],
    };
  }

  const walls = input.walls.map((wall) => transformWall(wall, xAxis, yAxis));
  const openings: PlanOpening[] = [];
  for (const opening of input.openings) {
    const sourceWall = input.walls.find((wall) => wall.id === opening.wallId);
    const targetWall = walls.find((wall) => wall.id === opening.wallId);
    if (!sourceWall || !targetWall) continue;
    if (opening.width > wallLength(targetWall)) {
      return {
        walls: input.walls,
        openings: input.openings,
        rooms: input.rooms,
        errors: [`目标尺寸会导致门窗 ${opening.code ?? opening.id} 无法落在墙上。`],
      };
    }
    openings.push(transformOpening(opening, sourceWall, targetWall));
  }
  const rooms = input.rooms.map((room) => transformRoom(room, xAxis, yAxis));

  return { walls, openings, rooms, errors: [] };
}
