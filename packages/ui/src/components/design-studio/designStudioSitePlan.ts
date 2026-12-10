import { reactive } from 'vue';
import {
  buildSitePlan,
  sitePlanHasError,
  type SitePlanGeometry,
  type SitePlanInput,
  type SiteRect,
  type SiteSetback,
} from '@yan-zhi/shared';
import { entitiesToDxf, type DxfEntity } from './designStudioDxf';
import { designSiteState } from './designStudioSiteStore';
import { floorModels } from './designStudioFloors';

/**
 * 总平面（基地 / 院子）几何与出图。
 *
 * 视图方向：上北下南，临路侧（前退界）在图纸下方。
 * 因此几何 y（从临路侧向基地内部推进）映射到 SVG 时需要翻转：svgY = plotHeight - y。
 */

export interface SitePlanOverrides {
  /** 手动退界，未设置的项沿用用地类型默认值 */
  setbacks: Partial<SiteSetback>;
  /** 手动门楼宽度 mm */
  gateWidthMm: number | null;
  /** 手动门楼中心相对基地左边界 mm */
  gateCenterMm: number | null;
}

const DEFAULT_OVERRIDES: SitePlanOverrides = {
  setbacks: {},
  gateWidthMm: null,
  gateCenterMm: null,
};
const overrides = reactive<SitePlanOverrides>({
  ...DEFAULT_OVERRIDES,
  setbacks: {},
});

export function sitePlanOverrides(): SitePlanOverrides {
  return overrides;
}

export function setSiteSetback(edge: keyof SiteSetback, valueMm: number | null): void {
  if (valueMm == null || !Number.isFinite(valueMm)) {
    delete overrides.setbacks[edge];
    return;
  }
  overrides.setbacks[edge] = Math.max(0, Math.round(valueMm));
}

export function setSiteGateWidth(valueMm: number | null): void {
  overrides.gateWidthMm = valueMm == null || !Number.isFinite(valueMm) ? null : Math.max(1200, Math.round(valueMm));
}

export function setSiteGateCenter(valueMm: number | null): void {
  overrides.gateCenterMm = valueMm == null || !Number.isFinite(valueMm) ? null : Math.max(0, Math.round(valueMm));
}

export function snapshotSitePlanOverrides(): SitePlanOverrides {
  return {
    setbacks: { ...overrides.setbacks },
    gateWidthMm: overrides.gateWidthMm,
    gateCenterMm: overrides.gateCenterMm,
  };
}

export function restoreSitePlanOverrides(snapshot?: Partial<SitePlanOverrides>): void {
  overrides.setbacks = { ...(snapshot?.setbacks ?? {}) };
  overrides.gateWidthMm = snapshot?.gateWidthMm == null ? null : Number(snapshot.gateWidthMm);
  overrides.gateCenterMm = snapshot?.gateCenterMm == null ? null : Number(snapshot.gateCenterMm);
}

export function resetSitePlanOverrides(): void {
  overrides.setbacks = {};
  overrides.gateWidthMm = null;
  overrides.gateCenterMm = null;
}

/** 由基地状态 + 覆盖项拼出总平面输入（层数取楼层注册表） */
export function sitePlanInput(): SitePlanInput {
  const state = designSiteState();
  return {
    landType: state.landType,
    plotWidthMm: state.plotWidthMm,
    plotDepthMm: state.plotDepthMm,
    buildingWidthMm: state.buildingWidthMm,
    buildingDepthMm: state.buildingDepthMm,
    floors: floorModels().length,
    courtyard: { ...state.courtyard },
    setbacks: { ...overrides.setbacks },
    gateWidthMm: overrides.gateWidthMm ?? undefined,
    gateCenterMm: overrides.gateCenterMm ?? undefined,
    outline: state.outline?.map((point) => ({ ...point })),
    manualZones: state.zoneRects
      ? Object.fromEntries(Object.entries(state.zoneRects).map(([id, rect]) => [id, { ...rect }]))
      : undefined,
  };
}

export function currentSitePlan(): SitePlanGeometry {
  return buildSitePlan(sitePlanInput());
}

// ---------- SVG ----------

const SVG_MARGIN_MM = 3000;
const FONT_TITLE = 420;
const FONT_LABEL = 260;
const FONT_SMALL = 200;

function esc(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** 几何 mm → 图纸 mm（翻转 y，使临路侧落在图纸下方） */
function toView(rect: SiteRect, plotHeight: number): SiteRect {
  return { x: rect.x, y: plotHeight - rect.y - rect.h, w: rect.w, h: rect.h };
}

const ZONE_FILL: Record<string, string> = {
  entry: '#f2ede4',
  sidePassage: '#f6f3ee',
  frontCourt: '#eef2e6',
  parking: '#e7eef6',
  drying: '#f7f0dc',
  rearGarden: '#e3f0e0',
  farmYard: '#efe7dc',
  circulation: '#f6f3ee',
};

/**
 * 总平面图 SVG（含指北针、退界线、尺寸、分区、围墙门楼、技术经济指标表）。
 * 确定性输出：同样的输入必得同样的字符串，便于快照与回归测试。
 */
export function createSitePlanSvg(plan: SitePlanGeometry = currentSitePlan()): string {
  const { plot } = plan;
  const width = plot.w + SVG_MARGIN_MM * 2;
  const height = plot.h + SVG_MARGIN_MM * 2 + 5200;
  const ox = SVG_MARGIN_MM;
  const oy = SVG_MARGIN_MM;
  const shift = (rect: SiteRect) => {
    const v = toView(rect, plot.h);
    return { x: v.x + ox, y: v.y + oy, w: v.w, h: v.h };
  };

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="sans-serif">`,
  );
  parts.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>`);
  parts.push(
    '<defs><pattern id="hatch-garden" width="600" height="600" patternUnits="userSpaceOnUse">' +
      '<circle cx="150" cy="150" r="70" fill="#7fa876"/></pattern></defs>',
  );

  // 图框
  parts.push(
    `<rect x="600" y="600" width="${width - 1200}" height="${height - 1200}" fill="none" stroke="#222" stroke-width="60"/>`,
  );
  parts.push(
    `<text x="${ox}" y="${oy - 900}" font-size="${FONT_TITLE}" fill="#111">总平面图</text>`,
  );
  parts.push(
    `<text x="${ox}" y="${oy - 380}" font-size="${FONT_SMALL}" fill="#555">` +
      `基地 ${round1(plot.w / 1000)}m × ${round1(plot.h / 1000)}m · 建筑面积 ${plan.metrics.buildingFootprintM2}㎡ · 建筑密度 ${plan.metrics.buildingCoveragePercent}%</text>`,
  );

  // 基地边界
  if (plan.outline?.length) {
    const points = plan.outline
      .map((point) => `${round1(point.x + ox)},${round1(plot.h - point.y + oy)}`)
      .join(' ');
    parts.push(
      `<polygon points="${points}" fill="#fbfaf7" stroke="#111" stroke-width="90"/>`,
    );
  } else {
    parts.push(
      `<rect x="${ox}" y="${oy}" width="${plot.w}" height="${plot.h}" fill="#fbfaf7" stroke="#111" stroke-width="90"/>`,
    );
  }

  // 退界线（虚线）
  for (const line of plan.setbackLines) {
    const v = toView({ x: line.x, y: line.y, w: line.w, h: Math.max(line.h, 0) }, plot.h);
    const x1 = v.x + ox;
    const y1 = v.y + oy;
    const x2 = x1 + (line.w > 0 ? line.w : 0);
    const y2 = line.h > 0 ? y1 + line.h : y1;
    parts.push(
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#c0392b" stroke-width="40" stroke-dasharray="700,450"/>`,
    );
  }

  // 分区
  for (const zone of plan.zones) {
    if (zone.areaM2 <= 0) continue;
    const v = shift(zone);
    const fill = ZONE_FILL[zone.kind] ?? '#f4f4f4';
    parts.push(
      `<rect x="${round1(v.x)}" y="${round1(v.y)}" width="${round1(v.w)}" height="${round1(v.h)}" fill="${fill}" stroke="#9a9a9a" stroke-width="25"/>`,
    );
    if (zone.kind === 'rearGarden') {
      parts.push(
        `<rect x="${round1(v.x)}" y="${round1(v.y)}" width="${round1(v.w)}" height="${round1(v.h)}" fill="url(#hatch-garden)" opacity="0.55"/>`,
      );
    }
    if (Math.min(v.w, v.h) >= FONT_LABEL * 5) {
      parts.push(
        `<text x="${round1(v.x + v.w / 2)}" y="${round1(v.y + v.h / 2)}" font-size="${FONT_LABEL}" fill="#333" text-anchor="middle">${esc(zone.label)} ${zone.areaM2}㎡</text>`,
      );
    } else if (v.w < v.h && v.h >= FONT_LABEL * 6) {
      // 窄长条带（侧通道等）竖排标注，避免图上出现无名分区
      const cx = round1(v.x + v.w / 2);
      const cy = round1(v.y + v.h / 2);
      parts.push(
        `<text x="${cx}" y="${cy}" font-size="${FONT_SMALL}" fill="#333" text-anchor="middle" transform="rotate(-90 ${cx} ${cy})">${esc(zone.label)} ${zone.areaM2}㎡</text>`,
      );
    }
  }

  // 建筑轮廓（带填充与层数标注）
  const b = shift(plan.building);
  parts.push(
    `<rect x="${round1(b.x)}" y="${round1(b.y)}" width="${round1(b.w)}" height="${round1(b.h)}" fill="#dcd6cb" stroke="#111" stroke-width="70"/>`,
  );
  parts.push(
    `<text x="${round1(b.x + b.w / 2)}" y="${round1(b.y + b.h / 2)}" font-size="${FONT_TITLE}" fill="#111" text-anchor="middle">住宅 ${plan.input.floors ?? 1}F</text>`,
  );
  parts.push(
    `<text x="${round1(b.x + b.w / 2)}" y="${round1(b.y + b.h / 2 + 620)}" font-size="${FONT_SMALL}" fill="#444" text-anchor="middle">${round1(plan.building.w / 1000)}m × ${round1(plan.building.h / 1000)}m</text>`,
  );

  // 围墙 + 门楼
  for (const wall of plan.walls) {
    const v = shift(wall);
    parts.push(
      `<rect x="${round1(v.x)}" y="${round1(v.y)}" width="${round1(v.w)}" height="${round1(v.h)}" fill="#4a4a4a"/>`,
    );
  }
  if (plan.gate) {
    const g = shift(plan.gate);
    parts.push(
      `<rect x="${round1(g.x)}" y="${round1(plot.h + oy - 120)}" width="${round1(g.w)}" height="240" fill="#fff" stroke="#c0392b" stroke-width="60"/>`,
    );
    parts.push(
      `<text x="${round1(g.x + g.w / 2)}" y="${round1(plot.h + oy + 700)}" font-size="${FONT_SMALL}" fill="#c0392b" text-anchor="middle">门楼 ${round1(plan.gate.w / 1000)}m</text>`,
    );
  }

  // 尺寸链（面宽 / 进深，含退界三段）
  const dimY = oy + plot.h + 1500;
  parts.push(dimensionChain([plan.setbacks.sideMm, plan.building.w, plot.w - plan.setbacks.sideMm - plan.building.w], ox, dimY, plot.w, 'H'));
  const dimX = ox + plot.w + 1200;
  parts.push(
    dimensionChain(
      [plot.h - (plan.building.y + plan.building.h), plan.building.h, plan.building.y],
      dimX,
      oy,
      plot.h,
      'V',
    ),
  );

  // 指北针（上北，临路侧朝南在图下方）
  const nx = ox + plot.w - 1400;
  const ny = oy + 1600;
  parts.push(
    `<g><circle cx="${nx}" cy="${ny}" r="1000" fill="none" stroke="#111" stroke-width="40"/>` +
      `<path d="M ${nx} ${ny - 820} L ${nx - 420} ${ny + 520} L ${nx} ${ny + 180} L ${nx + 420} ${ny + 520} Z" fill="#111"/>` +
      `<text x="${nx}" y="${ny - 1150}" font-size="${FONT_LABEL}" fill="#111" text-anchor="middle">N</text></g>`,
  );

  // 技术经济指标表
  const rows: [string, string][] = [
    ['基地面积', `${plan.metrics.plotAreaM2} ㎡`],
    ['宅基地限额', `${plan.metrics.homesteadLimitM2} ㎡`],
    ['建筑占地面积', `${plan.metrics.buildingFootprintM2} ㎡`],
    ['建筑密度', `${plan.metrics.buildingCoveragePercent} %`],
    ['院子面积', `${plan.metrics.courtyardAreaM2} ㎡`],
    ['硬地铺装', `${plan.metrics.pavedAreaM2} ㎡`],
    ['软地（菜园等）', `${plan.metrics.gardenAreaM2} ㎡`],
    ['围墙长度', `${round1(plan.metrics.wallTotalLengthMm / 1000)} m`],
    ['退界（前/侧/后）', `${round1(plan.setbacks.frontMm / 1000)} / ${round1(plan.setbacks.sideMm / 1000)} / ${round1(plan.setbacks.backMm / 1000)} m`],
  ];
  const tableX = ox;
  const tableY = oy + plot.h + 2900;
  const rowH = 520;
  parts.push(
    `<text x="${tableX}" y="${tableY - 260}" font-size="${FONT_LABEL}" fill="#111">技术经济指标</text>`,
  );
  rows.forEach(([k, v], i) => {
    const y = tableY + i * rowH;
    parts.push(
      `<text x="${tableX}" y="${y + 360}" font-size="${FONT_SMALL}" fill="#333">${esc(k)}</text>`,
    );
    parts.push(
      `<text x="${tableX + 5200}" y="${y + 360}" font-size="${FONT_SMALL}" fill="#111">${esc(v)}</text>`,
    );
  });

  // 提示条（问题清单，如实列出）
  if (plan.issues.length > 0) {
    const noteY = tableY + rows.length * rowH + 700;
    parts.push(
      `<text x="${tableX}" y="${noteY}" font-size="${FONT_SMALL}" fill="#c0392b">${esc(
        '提示：' + plan.issues.map((i) => i.message).join('；'),
      )}</text>`,
    );
  }

  parts.push('</svg>');
  return parts.join('\n');
}

function dimensionChain(
  segments: number[],
  start: number,
  offset: number,
  total: number,
  axis: 'H' | 'V',
): string {
  const out: string[] = [];
  let cursor = 0;
  for (const seg of segments) {
    const value = Math.max(0, seg);
    if (axis === 'H') {
      const x1 = round1(start + cursor);
      const x2 = round1(start + cursor + value);
      out.push(`<line x1="${x1}" y1="${offset}" x2="${x2}" y2="${offset}" stroke="#333" stroke-width="30"/>`);
      out.push(
        `<text x="${round1((x1 + x2) / 2)}" y="${offset - 260}" font-size="${FONT_SMALL}" fill="#333" text-anchor="middle">${round1(value / 1000)}</text>`,
      );
    } else {
      const y1 = round1(offset + total - cursor - value);
      const y2 = round1(offset + total - cursor);
      out.push(`<line x1="${offset}" y1="${y1}" x2="${offset}" y2="${y2}" stroke="#333" stroke-width="30"/>`);
      out.push(
        `<text x="${offset + 320}" y="${round1((y1 + y2) / 2 + 120)}" font-size="${FONT_SMALL}" fill="#333">${round1(value / 1000)}</text>`,
      );
    }
    cursor += value;
  }
  return out.join('\n');
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

// ---------- DXF ----------

const SITE_LAYERS = [
  { name: 'SITE-BOUNDARY', color: 7 },
  { name: 'SITE-SETBACK', color: 1 },
  { name: 'SITE-BUILDING', color: 3 },
  { name: 'SITE-ZONE', color: 8 },
  { name: 'SITE-WALL', color: 7 },
  { name: 'SITE-DIM', color: 4 },
  { name: 'TEXT', color: 2 },
];

function rectEntities(layer: string, rect: SiteRect, plotHeight: number): DxfEntity[] {
  const v = toView(rect, plotHeight);
  const { x, y, w, h } = v;
  return [
    { type: 'line', layer, x1: x, y1: y, x2: x + w, y2: y },
    { type: 'line', layer, x1: x + w, y1: y, x2: x + w, y2: y + h },
    { type: 'line', layer, x1: x + w, y1: y + h, x2: x, y2: y + h },
    { type: 'line', layer, x1: x, y1: y + h, x2: x, y2: y },
  ];
}

/** 总平面 DXF（AC1009 / R12），单位 mm，1:1 真实坐标 */
export function createSitePlanDxf(plan: SitePlanGeometry = currentSitePlan()): string {
  const entities: DxfEntity[] = [];
  const H = plan.plot.h;

  if (plan.outline?.length) {
    for (let index = 0; index < plan.outline.length; index += 1) {
      const a = plan.outline[index];
      const b = plan.outline[(index + 1) % plan.outline.length];
      entities.push({
        type: 'line',
        layer: 'SITE-BOUNDARY',
        x1: a.x,
        y1: H - a.y,
        x2: b.x,
        y2: H - b.y,
      });
    }
  } else {
    entities.push(...rectEntities('SITE-BOUNDARY', plan.plot, H));
  }

  for (const wall of plan.walls) entities.push(...rectEntities('SITE-WALL', wall, H));
  entities.push(...rectEntities('SITE-BUILDING', plan.building, H));

  for (const zone of plan.zones) {
    if (zone.areaM2 <= 0) continue;
    entities.push(...rectEntities('SITE-ZONE', zone, H));
    const v = toView(zone, H);
    entities.push({
      type: 'text',
      layer: 'TEXT',
      x: v.x + v.w / 2,
      y: v.y + v.h / 2,
      height: FONT_LABEL,
      value: `${zone.label} ${zone.areaM2}m2`,
      center: true,
    });
  }

  const b = toView(plan.building, H);
  entities.push({
    type: 'text',
    layer: 'TEXT',
    x: b.x + b.w / 2,
    y: b.y + b.h / 2,
    height: FONT_TITLE,
    value: `住宅 ${plan.input.floors ?? 1}F`,
    center: true,
  });

  if (plan.gate) {
    const g = toView(plan.gate, H);
    entities.push({
      type: 'text',
      layer: 'TEXT',
      x: g.x + g.w / 2,
      y: g.y + g.h + 900,
      height: FONT_SMALL,
      value: `门楼 ${round1(plan.gate.w / 1000)}m`,
      center: true,
    });
  }

  entities.push({
    type: 'text',
    layer: 'TEXT',
    x: plan.plot.w / 2,
    y: plan.plot.h + 3600,
    height: 700,
    value: '总平面图',
    center: true,
  });

  return entitiesToDxf(entities, SITE_LAYERS, [-2000, -6000], [plan.plot.w + 4000, plan.plot.h + 8000]);
}

export { sitePlanHasError };
