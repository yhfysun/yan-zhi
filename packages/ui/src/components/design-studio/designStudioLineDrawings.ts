// 智造设计 · 线稿推导（立面 / 剖面 / 轴测）—— 纯函数，输出 mm 坐标，Y 轴向上，不依赖 DOM。
//
// 为什么单独成模块：平面线稿已有（DesignStudioPlan.vue + designStudioGeometry.ts），
// 但立面/剖面/轴测此前全无。三者都能从「墙网 + 门窗洞口 + 楼层堆叠」确定性推导，
// 不经过大模型，与平面共用同一份 plan store 数据源，保证四张图始终一致。
//
// 约定：
//   · 立面/剖面水平轴为「沿墙方向」，竖直轴为「标高（mm，±0 起算）」。
//   · 北向/东向立面按制图习惯镜像，使阅读方向与平面一致。
//   · 洞口竖向位置 = 楼层底 + sillHeight（窗台）.. 楼层底 + lintelHeight（洞口顶）；门 sill=0。

import { PLAN_EXTENTS } from './designStudioGeometry';
import { floorModels } from './designStudioFloors';
import { planOpenings, planWalls } from './designStudioPlanStore';

export type ElevationFace = 'south' | 'north' | 'east' | 'west';
export const ELEVATION_FACES: readonly ElevationFace[] = ['south', 'north', 'east', 'west'];

/** 矩形：x/y 为左下角，mm，Y 向上 */
export interface DrawRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 线段：mm，Y 向上 */
export interface DrawLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface FloorBand {
  id: string;
  level: number;
  baseMm: number;
  topMm: number;
}

/** 楼层堆叠：按 level 升序，自 ±0 累加层高。地下层显式负标高不参与（线稿以地上堆叠示意为准）。 */
export function floorStack(): FloorBand[] {
  const sorted = [...floorModels()].sort((a, b) => a.level - b.level);
  let acc = 0;
  return sorted.map((floor) => {
    const baseMm = acc;
    acc += Math.max(0, floor.heightMm);
    return { id: floor.id, level: floor.level, baseMm, topMm: acc };
  });
}

/** 女儿墙/屋面构造高度（mm），现代平屋顶线稿在总高之上再叠一段。 */
export const PARAPET_MM = 500;

export function buildingTotalHeightMm(): number {
  const stack = floorStack();
  const top = stack.length ? stack[stack.length - 1].topMm : 0;
  return top + PARAPET_MM;
}

interface WallFaceInfo {
  face: ElevationFace;
  /** 沿墙方向单位向量分量 */
  horizontalAxis: 'x' | 'y';
  /** 墙起点在水平轴上的坐标（mm） */
  start: number;
  /** 方向（+1 / -1） */
  dir: 1 | -1;
}

const MID_X = (PLAN_EXTENTS.minX + PLAN_EXTENTS.maxX) / 2;
const MID_Y = (PLAN_EXTENTS.minY + PLAN_EXTENTS.maxY) / 2;

function classifyWall(wall: { x1: number; y1: number; x2: number; y2: number }): WallFaceInfo | null {
  const alongX = Math.abs(wall.y1 - wall.y2) < 1;
  const alongY = Math.abs(wall.x1 - wall.x2) < 1;
  if (alongX) {
    const isSouth = wall.y1 < MID_Y;
    return {
      face: isSouth ? 'south' : 'north',
      horizontalAxis: 'x',
      start: wall.x1,
      dir: wall.x2 >= wall.x1 ? 1 : -1,
    };
  }
  if (alongY) {
    const isWest = wall.x1 < MID_X;
    return {
      face: isWest ? 'west' : 'east',
      horizontalAxis: 'y',
      start: wall.y1,
      dir: wall.y2 >= wall.y1 ? 1 : -1,
    };
  }
  return null;
}

export interface ElevationDrawing {
  face: ElevationFace;
  /** 水平跨度（mm） */
  width: number;
  /** 竖直总高（mm，含女儿墙） */
  height: number;
  groundLine: DrawLine;
  outline: DrawRect;
  floorLines: DrawLine[];
  floorLabels: Array<{ y: number; text: string }>;
  openings: Array<DrawRect & { code?: string; kind: 'door' | 'window' | 'opening' }>;
}

/**
 * 某朝向立面图。
 * @param face 朝向
 * @param floorId 可选：仅画某一层（单层立面）；缺省画整栋。
 */
export function elevationForFace(face: ElevationFace, floorId?: string): ElevationDrawing {
  const alongX = face === 'south' || face === 'north';
  const width = alongX ? PLAN_EXTENTS.maxX - PLAN_EXTENTS.minX : PLAN_EXTENTS.maxY - PLAN_EXTENTS.minY;
  const height = buildingTotalHeightMm();
  const stack = floorStack();
  const bands = floorId ? stack.filter((band) => band.id === floorId) : stack;

  const floorLines: DrawLine[] = [];
  const floorLabels: Array<{ y: number; text: string }> = [];
  for (const band of bands) {
    floorLines.push({ x1: 0, y1: band.baseMm, x2: width, y2: band.baseMm });
    floorLabels.push({ y: band.baseMm, text: `${band.level}F ±${band.baseMm}` });
  }
  // 顶层楼板线
  const topBand = bands[bands.length - 1];
  if (topBand) {
    floorLines.push({ x1: 0, y1: topBand.topMm, x2: width, y2: topBand.topMm });
  }

  const openings: ElevationDrawing['openings'] = [];
  for (const band of bands) {
    const walls = planWalls(band.id as never).filter((wall) => wall.kind === 'external');
    const openList = planOpenings(band.id as never);
    for (const wall of walls) {
      const info = classifyWall(wall);
      if (!info || info.face !== face) continue;
      for (const opening of openList) {
        if (opening.wallId !== wall.id) continue;
        const posAlong = info.start + info.dir * opening.center;
        let elevX = alongX ? posAlong - PLAN_EXTENTS.minX : posAlong - PLAN_EXTENTS.minY;
        // 镜像北向 / 东向，使阅读方向与平面一致
        if (face === 'north' || face === 'east') elevX = width - elevX;
        const bottom = band.baseMm + (opening.kind === 'door' ? 0 : opening.sillHeight ?? 900);
        const top = band.baseMm + (opening.lintelHeight ?? (opening.kind === 'door' ? 2100 : 2400));
        openings.push({
          x: Math.max(0, elevX - opening.width / 2),
          y: bottom,
          w: opening.width,
          h: Math.max(0, top - bottom),
          code: opening.code,
          kind: opening.kind,
        });
      }
    }
  }

  return {
    face,
    width,
    height,
    groundLine: { x1: -300, y1: 0, x2: width + 300, y2: 0 },
    outline: { x: 0, y: 0, w: width, h: height },
    floorLines,
    floorLabels,
    openings,
  };
}

export interface SectionDrawing {
  /** 水平跨度 = 建筑进深（mm） */
  width: number;
  height: number;
  groundLine: DrawLine;
  outline: DrawRect;
  /** 各层楼板（薄矩形，横跨进深） */
  slabs: DrawRect[];
  /** 两侧外墙竖线 */
  sideWalls: DrawLine[];
  /** 屋面板 */
  roof: DrawRect;
  levelLabels: Array<{ y: number; text: string }>;
}

/**
 * 竖向剖面（沿横轴剖切，显示进深方向各层楼板/层高/屋顶堆叠）。
 * 取代表性一刀：剖到进深全宽，展示楼层关系。
 */
export function sectionAt(): SectionDrawing {
  const width = PLAN_EXTENTS.maxY - PLAN_EXTENTS.minY;
  const height = buildingTotalHeightMm();
  const stack = floorStack();
  const slabs: DrawRect[] = [];
  const levelLabels: Array<{ y: number; text: string }> = [];
  for (const band of stack) {
    slabs.push({ x: 0, y: band.baseMm, w: width, h: 120 });
    levelLabels.push({ y: band.baseMm + 60, text: `${band.level}F ${band.baseMm}~${band.topMm}` });
  }
  const top = stack.length ? stack[stack.length - 1].topMm : 0;
  slabs.push({ x: 0, y: top, w: width, h: 120 });
  const roof: DrawRect = { x: -200, y: top + 120, w: width + 400, h: PARAPET_MM };

  return {
    width,
    height,
    groundLine: { x1: -400, y1: 0, x2: width + 400, y2: 0 },
    outline: { x: 0, y: 0, w: width, h: top },
    slabs,
    sideWalls: [
      { x1: 0, y1: 0, x2: 0, y2: top },
      { x1: width, y1: 0, x2: width, y2: top },
    ],
    roof,
    levelLabels,
  };
}

export interface AxonDrawing {
  /** 投影后的水平/竖直范围（mm，已含边距） */
  width: number;
  height: number;
  edges: DrawLine[];
}

/** 等轴测投影：x 向右下、y 向右上、z 向上（mm，输出 Y 向上）。 */
function isoProject(x: number, y: number, z: number): [number, number] {
  const cos = Math.cos(Math.PI / 6);
  const sin = Math.sin(Math.PI / 6);
  return [(x - y) * cos, (x + y) * sin - z];
}

/**
 * 整栋轴测线框：每层外包络盒体按层高堆叠，输出可见棱线。
 */
export function axonometric(): AxonDrawing {
  const stack = floorStack();
  const x0 = PLAN_EXTENTS.minX;
  const x1 = PLAN_EXTENTS.maxX;
  const y0 = PLAN_EXTENTS.minY;
  const y1 = PLAN_EXTENTS.maxY;
  const edges: DrawLine[] = [];

  const corner = (x: number, y: number, z: number): [number, number] => isoProject(x - x0, y - y0, z);

  for (const band of stack) {
    const base = band.baseMm;
    const top = band.topMm;
    const pts = {
      a0: corner(x0, y0, base),
      b0: corner(x1, y0, base),
      c0: corner(x1, y1, base),
      d0: corner(x0, y1, base),
      a1: corner(x0, y0, top),
      b1: corner(x1, y0, top),
      c1: corner(x1, y1, top),
      d1: corner(x0, y1, top),
    };
    // 顶面四边
    edges.push({ x1: pts.a1[0], y1: pts.a1[1], x2: pts.b1[0], y2: pts.b1[1] });
    edges.push({ x1: pts.b1[0], y1: pts.b1[1], x2: pts.c1[0], y2: pts.c1[1] });
    edges.push({ x1: pts.c1[0], y1: pts.c1[1], x2: pts.d1[0], y2: pts.d1[1] });
    edges.push({ x1: pts.d1[0], y1: pts.d1[1], x2: pts.a1[0], y2: pts.a1[1] });
    // 竖棱（仅画外侧可见三根：a、b、c）
    edges.push({ x1: pts.a0[0], y1: pts.a0[1], x2: pts.a1[0], y2: pts.a1[1] });
    edges.push({ x1: pts.b0[0], y1: pts.b0[1], x2: pts.b1[0], y2: pts.b1[1] });
    edges.push({ x1: pts.c0[0], y1: pts.c0[1], x2: pts.c1[0], y2: pts.c1[1] });
    // 底面（仅首层画前侧两边）
    if (band === stack[0]) {
      edges.push({ x1: pts.a0[0], y1: pts.a0[1], x2: pts.b0[0], y2: pts.b0[1] });
      edges.push({ x1: pts.b0[0], y1: pts.b0[1], x2: pts.c0[0], y2: pts.c0[1] });
    }
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const edge of edges) {
    for (const [px, py] of [[edge.x1, edge.y1], [edge.x2, edge.y2]] as const) {
      minX = Math.min(minX, px);
      maxX = Math.max(maxX, px);
      minY = Math.min(minY, py);
      maxY = Math.max(maxY, py);
    }
  }
  if (!Number.isFinite(minX)) return { width: 0, height: 0, edges: [] };
  // 归一到原点，输出 bbox 尺寸（Y 向上，minY 为最低）
  const norm = edges.map((edge) => ({
    x1: edge.x1 - minX,
    y1: edge.y1 - minY,
    x2: edge.x2 - minX,
    y2: edge.y2 - minY,
  }));
  return { width: maxX - minX, height: maxY - minY, edges: norm };
}
