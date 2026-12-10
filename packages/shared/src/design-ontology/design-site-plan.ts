import type { JiangxiHomesteadLandType } from './jiangxi-rules';
import { calculateDesignSiteMetrics, type DesignSiteInput } from './design-site-metrics';

/**
 * 总平面几何（确定性，不经大模型）。
 *
 * 坐标约定：原点 = 基地临路侧外边界左下角，x 向右（面宽方向），y 向基地内部推进（进深方向）。
 * 即 y=0 是临路一侧（前），y=plotDepthMm 是后边界。所有单位为 mm。
 *
 * 分区采用「条带法」：前退界带 / 侧通道 / 前院 / 后院 / 建筑占位 在构造上互不重叠，
 * 因此任何分区都不会越出基地，也不会压到建筑。分区放不下时只报 issue，绝不硬塞。
 */

export type SiteZoneKind =
  | 'entry'
  | 'sidePassage'
  | 'frontCourt'
  | 'parking'
  | 'drying'
  | 'circulation'
  | 'rearGarden'
  | 'farmYard';

export type SiteIssueLevel = 'error' | 'warning';

export interface SiteIssue {
  level: SiteIssueLevel;
  code: string;
  message: string;
}

export interface SiteRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SiteZone extends SiteRect {
  id: string;
  kind: SiteZoneKind;
  label: string;
  /** 是否计入硬地铺装 */
  paved: boolean;
  areaM2: number;
}

export interface SiteWallSegment extends SiteRect {
  id: string;
  /** 所在边：前（临路）/后/左/右 */
  edge: 'front' | 'back' | 'left' | 'right';
  lengthMm: number;
}

export interface SitePoint {
  x: number;
  y: number;
}

export interface SitePlanInput {
  landType: JiangxiHomesteadLandType;
  plotWidthMm: number;
  plotDepthMm: number;
  buildingWidthMm: number;
  buildingDepthMm: number;
  floors?: number;
  courtyard?: {
    wallHeightMm?: number;
    supportsParking?: boolean;
    supportsFarmEquipment?: boolean;
    supportsDrying?: boolean;
    supportsVegetableGarden?: boolean;
  };
  /** 覆盖默认退界（mm），用于地方规划条件更严的情况 */
  setbacks?: Partial<SiteSetback>;
  /** 手动指定门楼宽度（mm），默认按是否停车取 3600 / 2100 */
  gateWidthMm?: number;
  /** 门楼中心相对基地左边界的位置（mm），默认居中 */
  gateCenterMm?: number;
  /** 非矩形宅基地轮廓；坐标为毫米，自动平移到左下角原点 */
  outline?: SitePoint[];
  /** 手动分区覆盖：键为 zone id；越界/压建筑/重叠时拒绝该覆盖并报 error */
  manualZones?: Record<string, SiteRect>;
}

export interface SiteSetback {
  frontMm: number;
  sideMm: number;
  backMm: number;
}

/**
 * 默认退界建议值：村内空地用地紧张取小值，耕地/荒坡留足绿化与排水。
 * 注意：这是设计经验值，不是规范强制条文；实际报建以当地规划条件为准，
 * 因此结果只用于方案示意，issue 里也按 warning 提示。
 */
const DEFAULT_SETBACKS: Record<JiangxiHomesteadLandType, SiteSetback> = {
  villageVacant: { frontMm: 2500, sideMm: 1200, backMm: 1500 },
  cultivated: { frontMm: 3000, sideMm: 2000, backMm: 2000 },
  wasteSlope: { frontMm: 3000, sideMm: 2000, backMm: 2500 },
};

/** 分区最小可用尺寸（mm），放不下就放弃该分区并记 issue */
const MIN_PARKING = { w: 2500, h: 5300 };
const MIN_DRYING = { w: 3000, h: 3000 };
const MIN_GARDEN_DEPTH = 1800;
const MIN_FARM = { w: 3000, h: 2000 };
const MIN_COURT_FOR_USE = 1200;

const WALL_THICKNESS_MM = 240;

function areaOf(rect: SiteRect): number {
  return round1((Math.max(0, rect.w) * Math.max(0, rect.h)) / 1_000_000);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function clampRect(rect: SiteRect, plot: SiteRect): SiteRect | null {
  const x = Math.max(plot.x, rect.x);
  const y = Math.max(plot.y, rect.y);
  const right = Math.min(plot.x + plot.w, rect.x + rect.w);
  const top = Math.min(plot.y + plot.h, rect.y + rect.h);
  const w = right - x;
  const h = top - y;
  if (w < 1 || h < 1) return null;
  return { x, y, w, h };
}

function overlapsRect(a: SiteRect, b: SiteRect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function polygonAreaM2(points: SitePoint[]): number {
  let doubled = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    doubled += a.x * b.y - b.x * a.y;
  }
  return round1(Math.abs(doubled) / 2 / 1_000_000);
}

function pointOnSegment(point: SitePoint, a: SitePoint, b: SitePoint): boolean {
  const cross = (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);
  if (Math.abs(cross) > 1e-7) return false;
  return point.x >= Math.min(a.x, b.x) - 1e-7
    && point.x <= Math.max(a.x, b.x) + 1e-7
    && point.y >= Math.min(a.y, b.y) - 1e-7
    && point.y <= Math.max(a.y, b.y) + 1e-7;
}

function pointInPolygonInclusive(point: SitePoint, polygon: SitePoint[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i];
    const b = polygon[j];
    if (pointOnSegment(point, a, b)) return true;
    const crosses = (a.y > point.y) !== (b.y > point.y)
      && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

function segmentsIntersect(a: SitePoint, b: SitePoint, c: SitePoint, d: SitePoint): boolean {
  const orientation = (p: SitePoint, q: SitePoint, r: SitePoint) => {
    const value = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    if (Math.abs(value) < 1e-7) return 0;
    return value > 0 ? 1 : -1;
  };
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  return o1 !== o2 && o3 !== o4;
}

function isSimplePolygon(points: SitePoint[]): boolean {
  const edges = points.map((point, index) => ({
    a: point,
    b: points[(index + 1) % points.length],
  }));
  for (let i = 0; i < edges.length; i += 1) {
    for (let j = i + 1; j < edges.length; j += 1) {
      const adjacent = Math.abs(i - j) === 1
        || (i === 0 && j === edges.length - 1)
        || (j === 0 && i === edges.length - 1);
      if (adjacent) continue;
      if (segmentsIntersect(edges[i].a, edges[i].b, edges[j].a, edges[j].b)) return false;
    }
  }
  return true;
}

function isRectangularPolygon(points: SitePoint[]): boolean {
  if (points.length !== 4) return false;
  return points.every((point, index) => {
    const next = points[(index + 1) % points.length];
    return Math.abs(point.x - next.x) < 1e-7 || Math.abs(point.y - next.y) < 1e-7;
  });
}

function normalizePolygon(raw: SitePoint[] | undefined): {
  points: SitePoint[];
  widthMm: number;
  depthMm: number;
  areaM2: number;
  valid: boolean;
} | null {
  if (!Array.isArray(raw)) return null;
  const values = raw
    .filter((point) => point && typeof point === 'object')
    .map((point) => ({ x: Math.round(Number(point.x) || 0), y: Math.round(Number(point.y) || 0) }));
  if (values.length < 3 || !isSimplePolygon(values)) {
    return { points: [], widthMm: 0, depthMm: 0, areaM2: 0, valid: false };
  }
  const minX = Math.min(...values.map((point) => point.x));
  const minY = Math.min(...values.map((point) => point.y));
  const points = values.map((point) => ({ x: point.x - minX, y: point.y - minY }));
  const widthMm = Math.max(...points.map((point) => point.x));
  const depthMm = Math.max(...points.map((point) => point.y));
  return { points, widthMm, depthMm, areaM2: polygonAreaM2(points), valid: true };
}

/** 多边形条带法的降级路径：取顶点投影组合出的最大内接轴对齐矩形。 */
function largestAxisAlignedRectangle(polygon: SitePoint[]): SiteRect {
  const xs = [...new Set(polygon.map((point) => point.x))].sort((a, b) => a - b);
  const ys = [...new Set(polygon.map((point) => point.y))].sort((a, b) => a - b);
  let best: SiteRect = { x: polygon[0].x, y: polygon[0].y, w: 0, h: 0 };
  let bestArea = 0;
  for (let left = 0; left < xs.length; left += 1) {
    for (let right = left + 1; right < xs.length; right += 1) {
      for (let bottom = 0; bottom < ys.length; bottom += 1) {
        for (let top = bottom + 1; top < ys.length; top += 1) {
          const rect: SiteRect = { x: xs[left], y: ys[bottom], w: xs[right] - xs[left], h: ys[top] - ys[bottom] };
          const probes = [
            { x: rect.x, y: rect.y },
            { x: rect.x + rect.w, y: rect.y },
            { x: rect.x + rect.w, y: rect.y + rect.h },
            { x: rect.x, y: rect.y + rect.h },
            { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 },
          ];
          if (!probes.every((point) => pointInPolygonInclusive(point, polygon))) continue;
          const area = rect.w * rect.h;
          if (area > bestArea) {
            bestArea = area;
            best = rect;
          }
        }
      }
    }
  }
  return best;
}

export interface SitePlanGeometry {
  input: SitePlanInput;
  setbacks: SiteSetback;
  plot: SiteRect;
  /** 校验后的多边形轮廓；无效或矩形轮廓不输出 */
  outline?: SitePoint[];
  /** 多边形降级使用的最大内接矩形 */
  outlineEnvelope?: SiteRect;
  /** 退界后建筑可建范围 */
  envelope: SiteRect;
  /** 退界线（四边，供绘制用） */
  setbackLines: SiteRect[];
  building: SiteRect;
  zones: SiteZone[];
  walls: SiteWallSegment[];
  gate: SiteRect | null;
  metrics: {
    plotAreaM2: number;
    buildingFootprintM2: number;
    pavedAreaM2: number;
    gardenAreaM2: number;
    courtyardAreaM2: number;
    buildingCoveragePercent: number;
    wallTotalLengthMm: number;
    homesteadLimitM2: number;
  };
  issues: SiteIssue[];
}

/**
 * 生成总平面几何。
 * 输入非法（尺寸 < 1800mm）会被夹到下限，保证返回的几何始终自洽。
 */
export function buildSitePlan(input: SitePlanInput): SitePlanGeometry {
  const issues: SiteIssue[] = [];

  const plotWidthMm = Math.max(1800, Math.round(input.plotWidthMm || 0));
  const plotDepthMm = Math.max(1800, Math.round(input.plotDepthMm || 0));
  const buildingWidthMm = Math.max(1800, Math.round(input.buildingWidthMm || 0));
  const buildingDepthMm = Math.max(1800, Math.round(input.buildingDepthMm || 0));
  const outlineResult = normalizePolygon(input.outline);
  if (outlineResult && !outlineResult.valid) {
    issues.push({
      level: 'error',
      code: 'outline-invalid',
      message: '宅基地轮廓非法（至少 3 个不重复顶点的简单多边形）',
    });
  }

  const base = DEFAULT_SETBACKS[input.landType] ?? DEFAULT_SETBACKS.villageVacant;
  const setbacks: SiteSetback = {
    frontMm: clampSetback(input.setbacks?.frontMm ?? base.frontMm, plotDepthMm),
    sideMm: clampSetback(input.setbacks?.sideMm ?? base.sideMm, plotWidthMm),
    backMm: clampSetback(input.setbacks?.backMm ?? base.backMm, plotDepthMm),
  };
  if (input.setbacks && Object.keys(input.setbacks).length > 0) {
    issues.push({
      level: 'warning',
      code: 'setback-override',
      message: '退界采用手动值，报建前需与当地规划条件核对',
    });
  }

  const outline = outlineResult?.valid ? outlineResult.points : undefined;
  const plot: SiteRect = outlineResult?.valid
    ? { x: 0, y: 0, w: outlineResult.widthMm, h: outlineResult.depthMm }
    : { x: 0, y: 0, w: plotWidthMm, h: plotDepthMm };
  const outlineEnvelope = outline ? largestAxisAlignedRectangle(outline) : undefined;
  const workingPlot: SiteRect = outlineEnvelope ?? plot;

  const envelopeWidth = workingPlot.w - setbacks.sideMm * 2;
  const envelopeDepth = workingPlot.h - setbacks.frontMm - setbacks.backMm;
  const envelope: SiteRect = {
    x: workingPlot.x + setbacks.sideMm,
    y: workingPlot.y + setbacks.frontMm,
    w: Math.max(0, envelopeWidth),
    h: Math.max(0, envelopeDepth),
  };

  const setbackLines: SiteRect[] = [
    { x: workingPlot.x, y: workingPlot.y + setbacks.frontMm, w: workingPlot.w, h: 0 },
    { x: workingPlot.x, y: workingPlot.y + workingPlot.h - setbacks.backMm, w: workingPlot.w, h: 0 },
    { x: workingPlot.x + setbacks.sideMm, y: workingPlot.y, w: 0, h: workingPlot.h },
    { x: workingPlot.x + workingPlot.w - setbacks.sideMm, y: workingPlot.y, w: 0, h: workingPlot.h },
  ];

  // 建筑在可建范围内水平居中、贴后界布置，前院最大化（江西民居以前院为晒谷/活动主场地）。
  const buildingDepth = outlineEnvelope ? Math.min(buildingDepthMm, workingPlot.h) : buildingDepthMm;
  const buildingWidth = outlineEnvelope ? Math.min(buildingWidthMm, workingPlot.w) : buildingWidthMm;
  // 前院:后院 ≈ 2:1 —— 江西民居以前院为晒谷/停车/活动主场地，后院留菜地与排水。
  const leftoverDepth = Math.max(0, workingPlot.h - buildingDepth);
  const rearYard = Math.round(leftoverDepth / 3);
  const building: SiteRect = {
    x: Math.max(workingPlot.x, workingPlot.x + (workingPlot.w - buildingWidth) / 2),
    y: Math.max(workingPlot.y, workingPlot.y + workingPlot.h - rearYard - buildingDepth),
    w: buildingWidth,
    h: buildingDepth,
  };
  if (building.x + building.w > workingPlot.x + workingPlot.w) {
    building.x = Math.max(workingPlot.x, workingPlot.x + workingPlot.w - building.w);
  }
  if (outlineEnvelope && (buildingWidthMm > workingPlot.w || buildingDepthMm > workingPlot.h)) {
    issues.push({
      level: 'warning',
      code: 'building-clipped-to-outline-envelope',
      message: '建筑超出多边形内接矩形，已收缩到轮廓内继续出图',
    });
  }

  if (!outlineEnvelope && (buildingWidthMm > plotWidthMm || buildingDepthMm > plotDepthMm)) {
    issues.push({ level: 'error', code: 'building-outside-plot', message: '建筑轮廓超出基地，无法成图' });
  }

  // 退界越线在村内属常态（常见共墙/贴界），因此按 warning 提示而非阻断出图
  const envelopeViolations: string[] = [];
  if (building.x < envelope.x - 1) envelopeViolations.push('左侧');
  if (building.x + building.w > envelope.x + envelope.w + 1) envelopeViolations.push('右侧');
  if (building.y < envelope.y - 1) envelopeViolations.push('前侧');
  if (building.y + building.h > envelope.y + envelope.h + 1) envelopeViolations.push('后侧');
  if (envelopeViolations.length > 0) {
    issues.push({
      level: 'warning',
      code: 'building-crosses-setback',
      message: `建筑轮廓越过${envelopeViolations.join('/')}退界线，报建前需与当地规划条件核对`,
    });
  }

  const zones: SiteZone[] = [];

  const pushZone = (zone: SiteZone) => zones.push(zone);

  // ---- 前退界带（临路侧）：入户铺装 + 门楼 ----
  const entryHeight = Math.min(setbacks.frontMm, building.y - workingPlot.y);
  const entry: SiteRect = { x: workingPlot.x, y: workingPlot.y, w: workingPlot.w, h: entryHeight };
  pushZone({
    id: 'zone-entry',
    kind: 'entry',
    label: '入户通道',
    paved: true,
    ...entry,
    areaM2: areaOf(entry),
  });

  // ---- 侧通道：左右各一条，满足消防与检修（宽度被建筑位置夹住，绝不压建筑）----
  const leftWidth = Math.max(0, Math.min(setbacks.sideMm, building.x - workingPlot.x));
  const left: SiteRect = {
    x: workingPlot.x,
    y: workingPlot.y + entryHeight,
    w: leftWidth,
    h: workingPlot.h - entryHeight,
  };
  pushZone({ id: 'zone-side-left', kind: 'sidePassage', label: '侧通道', paved: true, ...left, areaM2: areaOf(left) });
  const rightStart = Math.max(workingPlot.x + workingPlot.w - setbacks.sideMm, building.x + building.w);
  const right: SiteRect = {
    x: rightStart,
    y: workingPlot.y + entryHeight,
    w: Math.max(0, workingPlot.x + workingPlot.w - rightStart),
    h: workingPlot.h - entryHeight,
  };
  pushZone({ id: 'zone-side-right', kind: 'sidePassage', label: '侧通道', paved: true, ...right, areaM2: areaOf(right) });

  // ---- 前院主体：入户带之后到建筑前沿 ----
  const courtLeft = leftWidth;
  const courtRaw: SiteRect = {
    x: workingPlot.x + courtLeft,
    y: workingPlot.y + entryHeight,
    w: Math.max(0, rightStart - (workingPlot.x + courtLeft)),
    h: Math.max(0, building.y - (workingPlot.y + entryHeight)),
  };
  const court = clampRect(courtRaw, workingPlot);

  const use = input.courtyard ?? {};

  if (court && court.w >= MIN_COURT_FOR_USE && court.h >= MIN_COURT_FOR_USE) {
    // 前院内部再切分：停车 → 晒谷 → 余下为活动场地
    let remaining: SiteRect = { ...court };

    if (use.supportsParking) {
      const pad = placeParking(remaining, workingPlot);
      if (pad) {
        pushZone({
          ...pad.zone,
          id: 'zone-parking',
          kind: 'parking',
          label: '停车位',
          paved: true,
          areaM2: areaOf(pad.zone),
        });
        remaining = subtractFromStrip(remaining, pad.zone);
      } else {
        issues.push({
          level: 'warning',
          code: 'parking-omitted',
          message: `前院放不下 ${MIN_PARKING.w}×${MIN_PARKING.h}mm 车位，已取消停车分区`,
        });
      }
    }

    if (use.supportsDrying && remaining.w >= MIN_DRYING.w && remaining.h >= MIN_DRYING.h) {
      // 晒谷场贴建筑前墙（向阳、不挡入户动线），余下留作前院活动场地。
      // 六成高度给晒谷；若六成不足则全给晒谷（此时前院由停车/通道承担）。
      const bandH = Math.max(MIN_DRYING.h, Math.round(remaining.h * 0.6));
      const drying: SiteRect = {
        x: remaining.x,
        y: remaining.y + remaining.h - bandH,
        w: remaining.w,
        h: Math.min(bandH, remaining.h),
      };
      const rect = clampRect(drying, workingPlot)!;
      pushZone({ id: 'zone-drying', kind: 'drying', label: '晒谷场', paved: true, ...rect, areaM2: areaOf(rect) });

      const courtH = Math.max(0, remaining.h - rect.h);
      if (courtH >= MIN_COURT_FOR_USE && remaining.w >= MIN_COURT_FOR_USE) {
        const courtRect = clampRect({ x: remaining.x, y: remaining.y, w: remaining.w, h: courtH }, workingPlot)!;
        pushZone({ id: 'zone-court', kind: 'frontCourt', label: '前院', paved: true, ...courtRect, areaM2: areaOf(courtRect) });
      }
      remaining = { ...remaining, h: 0 };
    } else if (use.supportsDrying) {
      issues.push({
        level: 'warning',
        code: 'drying-omitted',
        message: `前院剩余 ${Math.round(remaining.w)}×${Math.round(remaining.h)}mm 小于晒谷场下限 ${MIN_DRYING.w}×${MIN_DRYING.h}mm，已取消`,
      });
    }

    // 未切分出前院时，剩余整块作为前院活动场地（硬地）
    if (remaining.w >= MIN_COURT_FOR_USE && remaining.h >= MIN_COURT_FOR_USE) {
      const rect = clampRect(remaining, workingPlot)!;
      pushZone({ id: 'zone-court', kind: 'frontCourt', label: '前院', paved: true, ...rect, areaM2: areaOf(rect) });
    }
  } else {
    issues.push({
      level: 'warning',
      code: 'no-front-court',
      message: '退界后前院空间不足，无法布置晒谷/停车分区',
    });
  }

  // ---- 后院：建筑后墙到后边界 ----
  const rearRaw: SiteRect = {
    x: workingPlot.x + courtLeft,
    y: building.y + building.h,
    w: Math.max(0, rightStart - (workingPlot.x + courtLeft)),
    h: Math.max(0, workingPlot.y + workingPlot.h - (building.y + building.h)),
  };
  const rear = clampRect(rearRaw, workingPlot);

  if (rear && rear.w >= MIN_COURT_FOR_USE) {
    let rearRemaining: SiteRect = { ...rear };

    if (use.supportsVegetableGarden && rearRemaining.h >= MIN_GARDEN_DEPTH) {
      const depth = Math.min(rearRemaining.h, Math.max(MIN_GARDEN_DEPTH, Math.round(rearRemaining.h * 0.5)));
      const garden: SiteRect = { x: rearRemaining.x, y: rearRemaining.y, w: rearRemaining.w, h: depth };
      const rect = clampRect(garden, workingPlot)!;
      pushZone({ id: 'zone-garden', kind: 'rearGarden', label: '菜园', paved: false, ...rect, areaM2: areaOf(rect) });
      rearRemaining = {
        x: rearRemaining.x,
        y: rearRemaining.y + rect.h,
        w: rearRemaining.w,
        h: Math.max(0, rearRemaining.h - rect.h),
      };
    } else if (use.supportsVegetableGarden) {
      issues.push({
        level: 'warning',
        code: 'garden-omitted',
        message: `后院进深 ${Math.round(rearRemaining.h)}mm 小于菜园下限 ${MIN_GARDEN_DEPTH}mm，已取消`,
      });
    }

    if (use.supportsFarmEquipment) {
      if (rearRemaining.w >= MIN_FARM.w && rearRemaining.h >= MIN_FARM.h) {
        const rect = clampRect(rearRemaining, workingPlot)!;
        pushZone({ id: 'zone-farm', kind: 'farmYard', label: '农具堆放', paved: true, ...rect, areaM2: areaOf(rect) });
        rearRemaining = { ...rect, h: 0 };
      } else {
        issues.push({
          level: 'warning',
          code: 'farm-omitted',
          message: `后院剩余 ${Math.round(rearRemaining.w)}×${Math.round(rearRemaining.h)}mm 放不下农具区 ${MIN_FARM.w}×${MIN_FARM.h}mm，已取消`,
        });
      }
    }

    if (rearRemaining.w >= MIN_COURT_FOR_USE && rearRemaining.h >= MIN_COURT_FOR_USE) {
      const rect = clampRect(rearRemaining, workingPlot)!;
      pushZone({ id: 'zone-rear', kind: 'circulation', label: '后通道', paved: true, ...rect, areaM2: areaOf(rect) });
    }
  }

  if (input.manualZones && Object.keys(input.manualZones).length > 0) {
    for (const [zoneId, override] of Object.entries(input.manualZones)) {
      const index = zones.findIndex((zone) => zone.id === zoneId);
      if (index < 0) {
        issues.push({
          level: 'error',
          code: 'manual-zone-unknown',
          message: `手动分区引用了不存在的分区 ${zoneId}`,
        });
        continue;
      }
      const rect: SiteRect = {
        x: Math.round(Number(override.x) || 0),
        y: Math.round(Number(override.y) || 0),
        w: Math.max(0, Math.round(Number(override.w) || 0)),
        h: Math.max(0, Math.round(Number(override.h) || 0)),
      };
      const insideWorkingPlot = rect.x >= workingPlot.x
        && rect.y >= workingPlot.y
        && rect.x + rect.w <= workingPlot.x + workingPlot.w + 1
        && rect.y + rect.h <= workingPlot.y + workingPlot.h + 1;
      if (!insideWorkingPlot) {
        issues.push({
          level: 'error',
          code: 'manual-zone-outside',
          message: `${zones[index].label}超出可布置范围，导出已阻断`,
        });
      }
      zones[index] = {
        ...zones[index],
        ...rect,
        areaM2: areaOf(rect),
      };
    }
    for (let i = 0; i < zones.length; i += 1) {
      if (zones[i].areaM2 <= 0) continue;
      if (overlapsRect(zones[i], building)) {
        issues.push({
          level: 'error',
          code: 'manual-zone-overlap',
          message: `${zones[i].label}与建筑轮廓重叠，导出已阻断`,
        });
      }
      for (let j = i + 1; j < zones.length; j += 1) {
        if (zones[j].areaM2 <= 0) continue;
        if (overlapsRect(zones[i], zones[j])) {
          issues.push({
            level: 'error',
            code: 'manual-zone-overlap',
            message: `${zones[i].label}与${zones[j].label}重叠，导出已阻断`,
          });
        }
      }
    }
  }

  // ---- 围墙：沿基地四边，前墙开门楼缺口 ----
  const gateWidthMm = Math.max(
    1200,
    Math.round(input.gateWidthMm ?? (use.supportsParking ? 3600 : 2100)),
  );
  const gateActual = Math.min(gateWidthMm, Math.max(0, workingPlot.w - WALL_THICKNESS_MM * 2));
  if (gateWidthMm > gateActual) {
    issues.push({
      level: 'warning',
      code: 'gate-narrowed',
      message: `基地面宽不足，门楼由 ${gateWidthMm}mm 收窄为 ${Math.round(gateActual)}mm`,
    });
  }

  const gateCenter = Number.isFinite(input.gateCenterMm)
    ? Math.max(
        workingPlot.x + gateActual / 2,
        Math.min(workingPlot.x + workingPlot.w - gateActual / 2, Number(input.gateCenterMm)),
      )
    : workingPlot.x + workingPlot.w / 2;
  const gateX = Math.round(gateCenter - gateActual / 2);
  const gate: SiteRect | null =
    gateActual >= 1200 ? { x: gateX, y: workingPlot.y, w: gateActual, h: entryHeight } : null;

  const walls = buildWalls(workingPlot, gate);

  const wallHeightMm = use.wallHeightMm ?? 1800;
  if (wallHeightMm > 2000) {
    issues.push({
      level: 'warning',
      code: 'wall-too-high',
      message: `围墙高 ${wallHeightMm}mm 超过 2000mm，村内易挡邻家采光通风，建议降至 1800mm 以内`,
    });
  }

  // ---- 指标 ----
  const pavedAreaM2 = round1(zones.filter((z) => z.paved).reduce((sum, z) => sum + z.areaM2, 0));
  const gardenAreaM2 = round1(zones.filter((z) => !z.paved).reduce((sum, z) => sum + z.areaM2, 0));
  const wallTotalLengthMm = walls.reduce((sum, w) => sum + w.lengthMm, 0);

  const siteInput: DesignSiteInput = {
    landType: input.landType,
    plotWidthMm,
    plotDepthMm,
    buildingWidthMm,
    buildingDepthMm,
    floors: input.floors,
    courtyard: input.courtyard,
  };
  const metrics = calculateDesignSiteMetrics(siteInput);
  const plotAreaM2 = outlineResult?.valid ? outlineResult.areaM2 : metrics.plotAreaM2;
  const buildingFootprintM2 = round1((building.w * building.h) / 1_000_000);
  const buildingCoveragePercent = plotAreaM2 > 0
    ? round1((buildingFootprintM2 / plotAreaM2) * 100)
    : 0;
  const courtyardAreaM2 = round1(Math.max(0, plotAreaM2 - buildingFootprintM2));
  const homesteadLimitM2 = metrics.homesteadLimitM2;
  const homesteadExceeded = plotAreaM2 > homesteadLimitM2 + 1e-9;
  if (homesteadExceeded) {
    issues.push({
      level: 'warning',
      code: 'homestead-exceeded',
      message: `基地 ${plotAreaM2}㎡ 超过 ${input.landType} 用地限额 ${homesteadLimitM2}㎡`,
    });
  }
  if (outline && !isRectangularPolygon(outline)) {
    issues.push({
      level: 'warning',
      code: 'outline-rectangular-fallback',
      message: '非矩形宅基地暂以内接矩形布置分区，边界外区域不安排建筑',
    });
  }

  return {
    input: { ...input, plotWidthMm, plotDepthMm, buildingWidthMm, buildingDepthMm },
    setbacks,
    plot,
    ...(outline ? { outline, outlineEnvelope } : {}),
    envelope,
    setbackLines,
    building,
    zones,
    walls,
    gate,
    metrics: {
      plotAreaM2,
      buildingFootprintM2,
      pavedAreaM2,
      gardenAreaM2,
      courtyardAreaM2,
      buildingCoveragePercent,
      wallTotalLengthMm: Math.round(wallTotalLengthMm),
      homesteadLimitM2,
    },
    issues,
  };
}

function clampSetback(value: number, spanMm: number): number {
  const v = Math.max(0, Math.round(Number.isFinite(value) ? value : 0));
  // 退界最多占该向一半，避免可建范围反转
  return Math.min(v, Math.floor(spanMm / 2));
}

interface ParkingPlacement {
  zone: SiteRect;
}

/**
 * 在前院条带里放车位，贴右侧靠门楼动线最短。
 * 先试车位头朝内（2500 宽 × 5300 深，可并列两列），放不下再试顺排（5300 宽 × 2500 深）；
 * 两种都不行才放弃。返回的矩形已裁剪进基地。
 */
function placeParking(strip: SiteRect, plot: SiteRect): ParkingPlacement | null {
  const attempts = [
    { w: MIN_PARKING.w, h: MIN_PARKING.h },
    { w: MIN_PARKING.h, h: MIN_PARKING.w },
  ];

  for (const unit of attempts) {
    if (strip.w < unit.w || strip.h < unit.h) continue;
    const zone = clampRect({ x: strip.x + strip.w - unit.w, y: strip.y, w: unit.w, h: unit.h }, plot);
    if (zone && zone.w >= unit.w && zone.h >= unit.h) return { zone };
  }

  return null;
}

/** 车位贴右布置后，前院剩余取左侧条带（宁可少用一点，也不制造重叠） */
function subtractFromStrip(strip: SiteRect, cut: SiteRect): SiteRect {
  return { x: strip.x, y: strip.y, w: Math.max(0, strip.w - cut.w), h: strip.h };
}

function buildWalls(plot: SiteRect, gate: SiteRect | null): SiteWallSegment[] {
  const t = WALL_THICKNESS_MM;
  const segments: SiteWallSegment[] = [];

  if (gate) {
    const leftLen = gate.x;
    const rightStart = gate.x + gate.w;
    const rightLen = plot.w - rightStart;
    if (leftLen >= t) {
      segments.push({ id: 'wall-front-left', edge: 'front', x: 0, y: 0, w: leftLen, h: t, lengthMm: leftLen });
    }
    if (rightLen >= t) {
      segments.push({
        id: 'wall-front-right',
        edge: 'front',
        x: rightStart,
        y: 0,
        w: rightLen,
        h: t,
        lengthMm: rightLen,
      });
    }
  } else {
    segments.push({ id: 'wall-front', edge: 'front', x: 0, y: 0, w: plot.w, h: t, lengthMm: plot.w });
  }

  segments.push({
    id: 'wall-back',
    edge: 'back',
    x: 0,
    y: plot.h - t,
    w: plot.w,
    h: t,
    lengthMm: plot.w,
  });
  segments.push({
    id: 'wall-left',
    edge: 'left',
    x: 0,
    y: 0,
    w: t,
    h: plot.h,
    lengthMm: plot.h,
  });
  segments.push({
    id: 'wall-right',
    edge: 'right',
    x: plot.w - t,
    y: 0,
    w: t,
    h: plot.h,
    lengthMm: plot.h,
  });

  return segments;
}

/** 总平面是否有阻断出图的错误 */
export function sitePlanHasError(plan: SitePlanGeometry): boolean {
  return plan.issues.some((issue) => issue.level === 'error');
}
