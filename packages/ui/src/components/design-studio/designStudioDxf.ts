import type { DesignFloor } from './designStudioModel';
import { ygeo, MB120_BRACKET, buildDesignPart } from '@yan-zhi/shared';
import { floorPlanName } from './designStudioFloors';
import {
  AXIS_LETTER_BUBBLE_CX,
  AXIS_NUMBER_BUBBLE_CY,
  PLAN_AXES,
  PLAN_VIEW,
  STAIRCASE,
  TITLE_BLOCK_RECT,
  doorSymbols,
  furnitureFootprint,
  openingSpan,
  roomAreaLabel,
  roomCenter,
  titleBlock,
  wallSegments,
  wallUnit,
  windowLines,
  type PlanFurniture,
} from './designStudioGeometry';
import { planDimChains, planOpeningSchedule, planOpenings, planRoomPolygons, planWalls } from './designStudioPlanStore';

/**
 * DXF 导出（AC1009 / R12 ASCII）。
 * 纯文本格式、零依赖：AutoCAD / 中望CAD / 浩辰CAD / 天正 可直接打开。
 * 单位 mm，1:1 真实坐标；1:100 出图由打印比例承担。
 * 中文以 UTF-8 写出（$DWGCODEPAGE = ANSI_65001），AutoCAD 2007+ / 中望 / 浩辰 均可识别。
 */

export type DxfEntity =
  | { type: 'line'; layer: string; x1: number; y1: number; x2: number; y2: number }
  | { type: 'circle'; layer: string; cx: number; cy: number; r: number }
  | { type: 'arc'; layer: string; cx: number; cy: number; r: number; startDeg: number; endDeg: number }
  | { type: 'text'; layer: string; x: number; y: number; height: number; value: string; center?: boolean; rotation?: number };

interface LayerDef {
  name: string;
  color: number;
}

const PLAN_LAYERS: LayerDef[] = [
  { name: 'WALL', color: 7 },
  { name: 'AXIS', color: 1 },
  { name: 'DIM', color: 3 },
  { name: 'DOOR-WINDOW', color: 4 },
  { name: 'FURNITURE', color: 8 },
  { name: 'TEXT', color: 2 },
  { name: 'TITLE', color: 6 },
];

const MECH_LAYERS: LayerDef[] = [
  { name: 'MECH-OUT', color: 7 },
  { name: 'MECH-HIDDEN', color: 8 },
  { name: 'MECH-HOLE', color: 1 },
  { name: 'MECH-CENTER', color: 3 },
  { name: 'TEXT', color: 2 },
];

function fmt(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function codeValue(code: number, value: string | number): string {
  return `${code}\n${typeof value === 'number' ? fmt(value) : value}`;
}

function entityToDxf(entity: DxfEntity): string {
  switch (entity.type) {
    case 'line':
      return [
        codeValue(0, 'LINE'),
        codeValue(8, entity.layer),
        codeValue(10, entity.x1),
        codeValue(20, entity.y1),
        codeValue(30, 0),
        codeValue(11, entity.x2),
        codeValue(21, entity.y2),
        codeValue(31, 0),
      ].join('\n');
    case 'circle':
      return [
        codeValue(0, 'CIRCLE'),
        codeValue(8, entity.layer),
        codeValue(10, entity.cx),
        codeValue(20, entity.cy),
        codeValue(30, 0),
        codeValue(40, entity.r),
      ].join('\n');
    case 'arc':
      return [
        codeValue(0, 'ARC'),
        codeValue(8, entity.layer),
        codeValue(10, entity.cx),
        codeValue(20, entity.cy),
        codeValue(30, 0),
        codeValue(40, entity.r),
        codeValue(50, entity.startDeg),
        codeValue(51, entity.endDeg),
      ].join('\n');
    case 'text': {
      const rows = [
        codeValue(0, 'TEXT'),
        codeValue(8, entity.layer),
        codeValue(10, entity.x),
        codeValue(20, entity.y),
        codeValue(30, 0),
        codeValue(40, entity.height),
        codeValue(1, entity.value),
        codeValue(7, 'STANDARD'),
      ];
      if (entity.rotation) {
        rows.push(codeValue(50, entity.rotation));
      }
      if (entity.center) {
        rows.push(codeValue(72, 1));
        rows.push(codeValue(11, entity.x));
        rows.push(codeValue(21, entity.y));
        rows.push(codeValue(31, 0));
      }
      return rows.join('\n');
    }
  }
}

export function entitiesToDxf(entities: DxfEntity[], layers: LayerDef[], min: [number, number], max: [number, number]): string {
  const rows: string[] = [];
  rows.push('0', 'SECTION', '2', 'HEADER');
  rows.push('9', '$ACADVER', '1', 'AC1009');
  rows.push('9', '$DWGCODEPAGE', '3', 'ANSI_65001');
  rows.push('9', '$INSUNITS', '70', '4');
  rows.push('9', '$EXTMIN', '10', fmt(min[0]), '20', fmt(min[1]), '30', '0.0');
  rows.push('9', '$EXTMAX', '10', fmt(max[0]), '20', fmt(max[1]), '30', '0.0');
  rows.push('0', 'ENDSEC');

  rows.push('0', 'SECTION', '2', 'TABLES');
  rows.push('0', 'TABLE', '2', 'LTYPE', '70', '1');
  rows.push('0', 'LTYPE', '2', 'CONTINUOUS', '70', '0', '3', 'Solid line', '72', '65', '73', '0', '40', '0.0');
  rows.push('0', 'ENDTAB');
  rows.push('0', 'TABLE', '2', 'LAYER', '70', String(layers.length));
  for (const layer of layers) {
    rows.push('0', 'LAYER', '2', layer.name, '70', '0', '62', String(layer.color), '6', 'CONTINUOUS');
  }
  rows.push('0', 'ENDTAB');
  rows.push('0', 'TABLE', '2', 'STYLE', '70', '1');
  rows.push('0', 'STYLE', '2', 'STANDARD', '70', '0', '40', '0.0', '41', '1.0', '50', '0.0', '71', '0', '42', '2.5', '3', 'txt', '4', '');
  rows.push('0', 'ENDTAB');
  rows.push('0', 'ENDSEC');

  rows.push('0', 'SECTION', '2', 'ENTITIES');
  for (const entity of entities) rows.push(entityToDxf(entity));
  rows.push('0', 'ENDSEC');
  rows.push('0', 'EOF');
  return rows.join('\n');
}

function rectLines(layer: string, x: number, y: number, w: number, h: number): DxfEntity[] {
  const corners: Array<[number, number]> = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  const entities: DxfEntity[] = [];
  for (let index = 0; index < corners.length; index += 1) {
    const a = corners[index];
    const b = corners[(index + 1) % corners.length];
    entities.push({ type: 'line', layer, x1: a[0], y1: a[1], x2: b[0], y2: b[1] });
  }
  return entities;
}

// ---------- 建筑平面 DXF ----------

function planEntities(floor: DesignFloor, furniture: PlanFurniture[]): DxfEntity[] {
  const entities: DxfEntity[] = [];
  const walls = planWalls(floor);
  const openings = planOpenings(floor);
  const openingsByWall = new Map<string, typeof openings>();
  for (const opening of openings) {
    const list = openingsByWall.get(opening.wallId) || [];
    list.push(opening);
    openingsByWall.set(opening.wallId, list);
  }

  // WALL：两面皮线（按洞口断开，CAD 专业画法）
  for (const wall of walls) {
    const segments = wallSegments(wall, openingsByWall.get(wall.id) || []);
    for (const face of segments.faces) {
      entities.push({ type: 'line', layer: 'WALL', x1: face.a[0], y1: face.a[1], x2: face.b[0], y2: face.b[1] });
    }
  }

  // DOOR-WINDOW：竖梿线 + 窗三线 + 门扇与开启弧
  for (const wall of walls) {
    for (const opening of openingsByWall.get(wall.id) || []) {
      const segments = wallSegments(wall, [opening]);
      for (const jamb of segments.jambs) {
        entities.push({ type: 'line', layer: 'DOOR-WINDOW', x1: jamb.a[0], y1: jamb.a[1], x2: jamb.b[0], y2: jamb.b[1] });
      }
      if (opening.kind === 'window') {
        const triple = windowLines(wall, opening);
        for (const line of [triple.face1, triple.face2, triple.center]) {
          entities.push({ type: 'line', layer: 'DOOR-WINDOW', x1: line.a[0], y1: line.a[1], x2: line.b[0], y2: line.b[1] });
        }
      } else if (opening.kind === 'door') {
        for (const symbol of doorSymbols(wall, opening)) {
          entities.push({ type: 'line', layer: 'DOOR-WINDOW', x1: symbol.hinge[0], y1: symbol.hinge[1], x2: symbol.leafEnd[0], y2: symbol.leafEnd[1] });
          entities.push({ type: 'arc', layer: 'DOOR-WINDOW', ...symbol.arc });
        }
      }
    }
  }

  // 门窗编号标注（靠外墙一侧）
  for (const wall of walls) {
    for (const opening of openingsByWall.get(wall.id) || []) {
      if (!opening.code) continue;
      const [ux, uy] = wallUnit(wall);
      const span = openingSpan(wall, opening);
      const cx = (span.ax + span.bx) / 2;
      const cy = (span.ay + span.by) / 2;
      const side = Math.abs(uy) < 0.5 ? (wall.id === 'ext-north' ? 1 : -1) : 1;
      entities.push({ type: 'text', layer: 'DOOR-WINDOW', x: cx - uy * 320 * side, y: cy + ux * 320 * side, height: 260, value: opening.code, center: true });
    }
  }

  // 楼梯符号（梯段 + 踏步线 + 上行箭头线）
  entities.push(...rectLines('FURNITURE', STAIRCASE.x1, STAIRCASE.y1, STAIRCASE.x2 - STAIRCASE.x1, STAIRCASE.y2 - STAIRCASE.y1));
  for (let index = 1; index < STAIRCASE.steps; index += 1) {
    const y = STAIRCASE.y1 + ((STAIRCASE.y2 - STAIRCASE.y1) * index) / STAIRCASE.steps;
    entities.push({ type: 'line', layer: 'FURNITURE', x1: STAIRCASE.x1, y1: y, x2: STAIRCASE.x2, y2: y });
  }
  const stairCenterX = (STAIRCASE.x1 + STAIRCASE.x2) / 2;
  entities.push({ type: 'line', layer: 'FURNITURE', x1: stairCenterX, y1: STAIRCASE.y1 + 350, x2: stairCenterX, y2: STAIRCASE.y2 - 450 });

  // AXIS：轴线 + 轴号圈
  for (const axis of PLAN_AXES.numbers) {    entities.push({ type: 'line', layer: 'AXIS', x1: axis.position, y1: -400, x2: axis.position, y2: AXIS_NUMBER_BUBBLE_CY - 400 });
    entities.push({ type: 'circle', layer: 'AXIS', cx: axis.position, cy: AXIS_NUMBER_BUBBLE_CY, r: 400 });
    entities.push({ type: 'text', layer: 'AXIS', x: axis.position, y: AXIS_NUMBER_BUBBLE_CY - 150, height: 360, value: axis.key, center: true });
  }
  for (const axis of PLAN_AXES.letters) {
    entities.push({ type: 'line', layer: 'AXIS', x1: AXIS_LETTER_BUBBLE_CX + 400, y1: axis.position, x2: 14100, y2: axis.position });
    entities.push({ type: 'circle', layer: 'AXIS', cx: AXIS_LETTER_BUBBLE_CX, cy: axis.position, r: 400 });
    entities.push({ type: 'text', layer: 'AXIS', x: AXIS_LETTER_BUBBLE_CX, y: axis.position - 150, height: 360, value: axis.key, center: true });
  }

  // DIM：尺寸标注链（洞口 / 轴线 / 总尺寸，几何推导）
  for (const chain of planDimChains(floor)) {
    entities.push(...chainEntities(chain));
  }

  // FURNITURE：固定家具与设备轮廓（当前编辑状态，旋转后取占地外接矩形）
  for (const item of furniture) {
    if (item.shape === 'circle') {
      entities.push({ type: 'circle', layer: 'FURNITURE', cx: item.x, cy: item.y, r: item.w / 2 });
      entities.push({ type: 'text', layer: 'TEXT', x: item.x, y: item.y, height: 180, value: item.name, center: true });
      continue;
    }
    const fp = furnitureFootprint(item);
    entities.push(...rectLines('FURNITURE', fp.x, fp.y, fp.w, fp.h));
    entities.push({ type: 'text', layer: 'TEXT', x: fp.x + fp.w / 2, y: fp.y + fp.h / 2, height: 180, value: item.name, center: true });
  }

  // TEXT：房间名 + 净面积（几何计算）
  for (const room of planRoomPolygons(floor)) {
    const [cx, cy] = roomCenter(room);
    entities.push({ type: 'text', layer: 'TEXT', x: cx, y: cy + 350, height: 480, value: room.name, center: true });
    entities.push({ type: 'text', layer: 'TEXT', x: cx, y: cy - 300, height: 320, value: roomAreaLabel(room), center: true });
  }

  // TITLE：图框 + 标题栏 + 门窗表
  entities.push(...scheduleEntities(floor));
  entities.push(...rectLines('TITLE', TITLE_BLOCK_RECT.x, TITLE_BLOCK_RECT.y, TITLE_BLOCK_RECT.w, TITLE_BLOCK_RECT.h));
  titleBlock(floor).forEach((field, index) => {
    entities.push({
      type: 'text',
      layer: 'TITLE',
      x: TITLE_BLOCK_RECT.x + 120,
      y: TITLE_BLOCK_RECT.y + TITLE_BLOCK_RECT.h - 150 - index * 130,
      height: 110,
      value: `${field.label}：${field.value}`,
    });
  });
  return entities;
}

function scheduleEntities(floor: DesignFloor): DxfEntity[] {
  const entities: DxfEntity[] = [];
  const rows = planOpeningSchedule(floor);
  const rect = { x: 2400, y: -3640, w: 6800, h: 180 + Math.max(rows.length, 1) * 120 };
  entities.push(...rectLines('TITLE', rect.x, rect.y, rect.w, rect.h));
  entities.push({ type: 'line', layer: 'TITLE', x1: rect.x, y1: rect.y + rect.h - 180, x2: rect.x + rect.w, y2: rect.y + rect.h - 180 });
  entities.push({ type: 'text', layer: 'TITLE', x: rect.x + 120, y: rect.y + rect.h - 160, height: 130, value: `门窗表 · ${floorPlanName(floor)}图 · 单位 mm` });
  rows.forEach((row, index) => {
    const y = rect.y + rect.h - 280 - index * 120;
    entities.push({ type: 'text', layer: 'TITLE', x: rect.x + 160, y, height: 110, value: `${row.code} ${row.name} 宽${row.width} 标高${row.bottom}~${row.top} ${row.count}樘` });
  });
  return entities;
}

function chainEntities(chain: { kind: 'h' | 'v'; at: number; points: number[]; labels: string[] }): DxfEntity[] {
  const entities: DxfEntity[] = [];
  const tick = 80;
  if (chain.kind === 'h') {
    const y = chain.at;
    entities.push({ type: 'line', layer: 'DIM', x1: chain.points[0], y1: y, x2: chain.points[chain.points.length - 1], y2: y });
    for (const point of chain.points) {
      entities.push({ type: 'line', layer: 'DIM', x1: point - tick, y1: y - tick, x2: point + tick, y2: y + tick });
    }
    for (let index = 0; index < chain.labels.length; index += 1) {
      const mid = (chain.points[index] + chain.points[index + 1]) / 2;
      entities.push({ type: 'text', layer: 'DIM', x: mid, y: y - 140, height: 300, value: chain.labels[index], center: true });
    }
  } else {
    const x = chain.at;
    entities.push({ type: 'line', layer: 'DIM', x1: x, y1: chain.points[0], x2: x, y2: chain.points[chain.points.length - 1] });
    for (const point of chain.points) {
      entities.push({ type: 'line', layer: 'DIM', x1: x - tick, y1: point - tick, x2: x + tick, y2: point + tick });
    }
    for (let index = 0; index < chain.labels.length; index += 1) {
      const mid = (chain.points[index] + chain.points[index + 1]) / 2;
      entities.push({ type: 'text', layer: 'DIM', x: x - 140, y: mid, height: 300, value: chain.labels[index], center: true, rotation: 90 });
    }
  }
  return entities;
}

export function createPlanDxf(floor: DesignFloor, furniture: PlanFurniture[]): string {
  const entities = planEntities(floor, furniture);
  return entitiesToDxf(
    entities,
    PLAN_LAYERS,
    [PLAN_VIEW.minX, PLAN_VIEW.minY],
    [PLAN_VIEW.minX + PLAN_VIEW.width, PLAN_VIEW.minY + PLAN_VIEW.height],
  );
}

// ---------- 机械零件 DXF（由 ygeo 内核从零件模型投影生成） ----------
//
// ★ 为什么不再写死：旧实现把 MB-120 写成 240×240×10、4×Ø10，
//   而同一张工程图画的是 12mm 厚、4×Ø9 —— 两处各写一套必然对不上，
//   而且改孔位要同时改两个文件。现在 DXF、图纸、接触图都从同一份模型算。
//
// ★ 硬约束 2：只导出**几何事实**。不写公差带（H7 之类）、不写工艺与结构复核。

export interface MechanicalDxfOptions {
  /** 投影视图；缺省 top —— 板上孔的轴线通常沿 z，俯视才呈圆形 */
  view?: ygeo.BlueprintView;
  title?: string;
}

export function createMechanicalDxfFromModel(
  model: ygeo.Model,
  options: MechanicalDxfOptions = {},
): string {
  const view = options.view ?? 'top';
  const basis = ygeo.BLUEPRINT_VIEWS[view];
  const [projected] = ygeo.projectBlueprintViews(model, [view]);
  const entities: DxfEntity[] = [];

  for (const s of projected.segments) {
    entities.push({
      type: 'line',
      layer: s.hidden ? 'MECH-HIDDEN' : 'MECH-OUT',
      x1: s.x1,
      y1: s.y1,
      x2: s.x2,
      y2: s.y2,
    });
  }

  // 孔：只有轴线与视线近似平行时才呈圆形；否则在图上是两条边（已由投影线段覆盖）
  const holeCircles: Array<{ cx: number; cy: number; r: number }> = [];
  for (const part of model.parts) {
    for (const f of part.features) {
      if (f.kind !== 'hole') continue;
      const along = Math.abs(f.axis[0] * basis.toward[0] + f.axis[1] * basis.toward[1] + f.axis[2] * basis.toward[2]);
      if (along < 0.9) continue;
      const cx = f.center[0] * basis.right[0] + f.center[1] * basis.right[1] + f.center[2] * basis.right[2];
      const cy = f.center[0] * basis.up[0] + f.center[1] * basis.up[1] + f.center[2] * basis.up[2];
      holeCircles.push({ cx, cy, r: f.radius });
      entities.push({ type: 'circle', layer: 'MECH-HOLE', cx, cy, r: f.radius });
      const arm = f.radius * 1.6;
      entities.push({ type: 'line', layer: 'MECH-CENTER', x1: cx - arm, y1: cy, x2: cx + arm, y2: cy });
      entities.push({ type: 'line', layer: 'MECH-CENTER', x1: cx, y1: cy - arm, x2: cx, y2: cy + arm });
    }
  }

  const b = projected.bounds;
  const w = b.maxX - b.minX;
  const h = b.maxY - b.minY;
  const midX = (b.minX + b.maxX) / 2;
  const title = options.title ?? `${model.parts.length} 个部件`;
  entities.push({
    type: 'text',
    layer: 'TEXT',
    x: midX,
    y: b.maxY + h * 0.12 + 8,
    height: Math.max(4, h * 0.05),
    value: `${title} · ${w.toFixed(1)}x${h.toFixed(1)} · 单位 ${model.units}`,
    center: true,
  });
  entities.push({
    type: 'text',
    layer: 'TEXT',
    x: midX,
    y: b.minY - h * 0.12 - 8,
    height: Math.max(3, h * 0.035),
    value: `孔 ${holeCircles.length} 个 · 几何示意图，不含公差与工艺`,
    center: true,
  });

  const margin = Math.max(w, h) * 0.2 + 10;
  return entitiesToDxf(
    entities,
    MECH_LAYERS,
    [b.minX - margin, b.minY - margin],
    [b.maxX + margin, b.maxY + margin],
  );
}

/** MB-120 立板组件的 DXF（从零件库构建模型后投影，保留旧调用点） */
export function createMechanicalDxf(): string {
  const built = buildDesignPart(MB120_BRACKET);
  return createMechanicalDxfFromModel(built.model, {
    view: 'top',
    title: `${MB120_BRACKET.drawingNo} ${MB120_BRACKET.name}`,
  });
}
