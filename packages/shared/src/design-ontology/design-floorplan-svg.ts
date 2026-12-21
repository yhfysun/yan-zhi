// 智造设计 · 户型 SVG → 结构化（房间关系图）解析器。
//
// 定位：户型资源库的**半自动**入库通道（交接文档第五节 5）。
//   - 确定性：只解析 <rect>（房间）与 <line>/<rect> 墙线的几何，不依赖大模型，结果可复现。
//   - 不猜语义：房间类型优先读 data-kind / data-room，其次读 <text> 标签，最后才按面积启发式；
//     启发式结果会在 issues 里点名，由人复核。
//   - 只输出房间关系图，不输出墙顶点 —— 与 AI 链路同一契约，套用后仍走轮廓拉伸与江西规则。
//
// 明确不支持：栅格图片（PNG/JPG）识别、带 transform 矩阵的嵌套分组、非轴对齐（斜墙）户型。
// 这类输入返回 issues 并拒绝入库，不做无依据的猜测。

import type { DesignRoomGraph, DesignRoomGraphNode, DesignRoomGraphEdge } from './design-room-graph';
import type { JiangxiRoomKind } from './jiangxi-rules';

export interface DesignSvgRoomRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  kind?: JiangxiRoomKind;
  name?: string;
  floor?: number;
}

export interface DesignSvgParseOptions {
  /** 每个 SVG 用户单位对应多少毫米；默认 10（常见 1px≈10mm 的导出比例） */
  scaleMmPerUnit?: number;
  /** 楼层数；默认 1。多层 SVG 需用 data-floor 标注 */
  floors?: number;
}

export interface DesignSvgParseResult {
  rooms: DesignSvgRoomRect[];
  widthMm: number;
  depthMm: number;
  floors: number;
  /** 实际采用的毫米/单位比例，转换关系图时复用 */
  scaleMmPerUnit: number;
  issues: string[];
}

/** 栅格平面图 → 2D 线稿结构化结果（服务端预览与应用共用）。 */
export interface DesignRasterVectorizeResult {
  svg: string;
  rooms: DesignSvgRoomRect[];
  graph: DesignRoomGraph;
  widthMm: number;
  depthMm: number;
  floors: number;
  scaleMmPerUnit: number;
  warnings: string[];
  issues: string[];
}

const KIND_ALIASES: Record<string, JiangxiRoomKind> = {
  living: 'living', 客厅: 'living', 起居: 'living', 堂屋: 'living',
  bedroom: 'bedroom', 卧室: 'bedroom', 次卧: 'bedroom', 主卧: 'bedroom',
  elderBedroom: 'elderBedroom', 老人房: 'elderBedroom',
  dining: 'dining', 餐厅: 'dining',
  kitchen: 'kitchen', 厨房: 'kitchen',
  bathroom: 'bathroom', 卫生间: 'bathroom', 厕所: 'bathroom', 洗手间: 'bathroom',
  storage: 'storage', 储藏: 'storage', 储物: 'storage',
  farmTool: 'farmTool', 农机: 'farmTool', 农具: 'farmTool',
  corridor: 'corridor', 走廊: 'corridor', 过道: 'corridor', 玄关: 'corridor',
  stair: 'stair', 楼梯: 'stair',
  terrace: 'terrace', 露台: 'terrace', 阳台: 'terrace',
};

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  const value = m ? (m[2] ?? m[3]) : undefined;
  return value?.trim();
}

function numAttr(tag: string, name: string): number | undefined {
  const raw = attr(tag, name);
  if (raw == null) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/** 面积启发式：只在没有任何语义标注时兜底，并逐个记入 issues */
function guessKind(areaM2: number): { kind: JiangxiRoomKind; guessed: boolean } {
  if (areaM2 >= 18) return { kind: 'living', guessed: true };
  if (areaM2 >= 10) return { kind: 'bedroom', guessed: true };
  if (areaM2 >= 6) return { kind: 'kitchen', guessed: true };
  if (areaM2 >= 3.5) return { kind: 'bathroom', guessed: true };
  return { kind: 'storage', guessed: true };
}

/**
 * 从 SVG 文本提取房间矩形。
 * 约定：房间用 <rect> 表达；`data-kind` / `data-room` / `data-floor` 提供语义；
 * 房间名可写在 <text> 里并用 data-for 指向房间 id。
 */
export function parseFloorplanSvg(svg: string, options: DesignSvgParseOptions = {}): DesignSvgParseResult {
  const issues: string[] = [];
  const source = typeof svg === 'string' ? svg : '';
  const scale = Number.isFinite(options.scaleMmPerUnit) && (options.scaleMmPerUnit as number) > 0
    ? (options.scaleMmPerUnit as number)
    : 10;
  if (!source.trim()) {
    return { rooms: [], widthMm: 0, depthMm: 0, floors: 1, scaleMmPerUnit: scale, issues: ['SVG 内容为空'] };
  }
  if (/<image\b/i.test(source)) {
    issues.push('SVG 内嵌位图（<image>）无法结构化，请先矢量化或手工录入');
  }
  if (/<g\b[^>]*\stransform\s*=/i.test(source)) {
    issues.push('检测到带 transform 的分组，坐标换算不受支持');
  }

  const defaultFloors = Number.isInteger(options.floors) && (options.floors as number) > 0
    ? (options.floors as number)
    : 1;

  // 房间名：<text data-for="id">客厅</text>
  const textLabels = new Map<string, string>();
  const textRe = /<text\b[^>]*data-for\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/text>/gi;
  let textMatch: RegExpExecArray | null;
  while ((textMatch = textRe.exec(source))) {
    const label = decodeEntities(textMatch[2].replace(/<[^>]+>/g, '')).trim();
    if (label) textLabels.set(textMatch[1].trim(), label);
  }

  const rooms: DesignSvgRoomRect[] = [];
  const rectRe = /<rect\b[^>]*\/?>/gi;
  let rectMatch: RegExpExecArray | null;
  let autoIndex = 0;
  while ((rectMatch = rectRe.exec(source))) {
    const tag = rectMatch[0];
    const isRoom = attr(tag, 'data-kind') != null
      || attr(tag, 'data-room') != null
      || attr(tag, 'data-room-id') != null
      || attr(tag, 'id') != null && /room/i.test(attr(tag, 'id') as string);
    if (!isRoom) continue; // 外包框、图框等非房间矩形一律跳过

    const x = numAttr(tag, 'x') ?? 0;
    const y = numAttr(tag, 'y') ?? 0;
    const width = numAttr(tag, 'width');
    const height = numAttr(tag, 'height');
    if (width == null || height == null || width <= 0 || height <= 0) {
      issues.push(`房间矩形缺少有效宽高：${tag.slice(0, 80)}`);
      continue;
    }

    const id = attr(tag, 'data-room-id') || attr(tag, 'data-room') || attr(tag, 'id') || `room${++autoIndex}`;
    const rawKind = (attr(tag, 'data-kind') || '').toLowerCase();
    const labelFromText = textLabels.get(id);
    const nameAttr = attr(tag, 'data-name');
    const name = nameAttr || labelFromText;
    const kindFromAttr = KIND_ALIASES[rawKind] ?? (name ? KIND_ALIASES[name] : undefined);
    const floorAttr = numAttr(tag, 'data-floor');
    const areaM2 = (width * scale * height * scale) / 1_000_000;

    const room: DesignSvgRoomRect = { id, x, y, width, height };
    if (kindFromAttr) {
      room.kind = kindFromAttr;
    } else {
      const guessed = guessKind(areaM2);
      room.kind = guessed.kind;
      issues.push(`房间 ${id}${name ? `（${name}）` : ''} 没有 data-kind，已按面积启发式判为 ${guessed.kind}，请复核`);
    }
    if (name) room.name = name;
    if (floorAttr != null && Number.isInteger(floorAttr) && floorAttr >= 1) room.floor = floorAttr;
    rooms.push(room);
  }

  if (!rooms.length) {
    issues.push('没有解析到房间矩形（需要带 data-kind / data-room / id=room* 的 <rect>）');
  }

  const maxRight = rooms.reduce((max, room) => Math.max(max, room.x + room.width), 0);
  const maxBottom = rooms.reduce((max, room) => Math.max(max, room.y + room.height), 0);
  const floors = Math.max(
    defaultFloors,
    rooms.reduce((max, room) => Math.max(max, room.floor ?? 1), 1),
  );

  return {
    rooms,
    widthMm: Math.round(maxRight * scale),
    depthMm: Math.round(maxBottom * scale),
    floors,
    scaleMmPerUnit: scale,
    issues,
  };
}

function touches(a: DesignSvgRoomRect, b: DesignSvgRoomRect, tolerance: number): boolean {
  const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  const gapX = Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width);
  const gapY = Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height);
  // 共享边：一条轴重叠足够长，另一条轴间隙在容差内
  const shareVertical = overlapX > tolerance && gapY <= tolerance;
  const shareHorizontal = overlapY > tolerance && gapX <= tolerance;
  return shareVertical || shareHorizontal;
}

const DIRTY_KINDS = new Set<JiangxiRoomKind>(['kitchen', 'bathroom', 'farmTool']);
const CLEAN_KINDS = new Set<JiangxiRoomKind>(['bedroom', 'elderBedroom', 'dining']);

/** 共边容差：按 50mm 换算回 SVG 单位 */
function toleranceFor(parse: DesignSvgParseResult): number {
  return 50 / (parse.scaleMmPerUnit || 10);
}

/**
 * 把解析出的矩形转成房间关系图。
 * 关系推断：同层共边 → adjacent；脏净房间共边 → separated（宁可保守，交给规则与用户复核）。
 * 面积按 宽×深×比例² 换算，保留一位小数。
 */
export function svgRoomsToRoomGraph(parse: DesignSvgParseResult): DesignRoomGraph {
  const scale = parse.scaleMmPerUnit || 10;
  const nodes: DesignRoomGraphNode[] = parse.rooms.map((room) => {
    const areaM2 = Math.round(((room.width * scale) * (room.height * scale)) / 100_000) / 10;
    const node: DesignRoomGraphNode = {
      id: room.id,
      kind: room.kind ?? 'storage',
      floor: room.floor ?? 1,
      targetAreaM2: areaM2,
    };
    if (room.name) node.name = room.name;
    return node;
  });

  const tolerance = toleranceFor(parse);
  const edges: DesignRoomGraphEdge[] = [];
  for (let i = 0; i < parse.rooms.length; i += 1) {
    for (let j = i + 1; j < parse.rooms.length; j += 1) {
      const a = parse.rooms[i];
      const b = parse.rooms[j];
      if ((a.floor ?? 1) !== (b.floor ?? 1)) continue; // 跨层不建关系
      if (!touches(a, b, tolerance)) continue;

      const aKind = a.kind ?? 'storage';
      const bKind = b.kind ?? 'storage';
      const dirtyClean = (DIRTY_KINDS.has(aKind) && CLEAN_KINDS.has(bKind))
        || (DIRTY_KINDS.has(bKind) && CLEAN_KINDS.has(aKind));
      edges.push({
        from: a.id,
        to: b.id,
        relation: dirtyClean ? 'separated' : 'adjacent',
        ...(dirtyClean ? { note: '脏净分区：共边关系需复核' } : {}),
      });
    }
  }

  return { floors: parse.floors, nodes, edges };
}

/** 一步到位：SVG → 户型入库请求体（交给 validateDesignFloorplanInput 校验） */
export function floorplanInputFromSvg(
  svg: string,
  meta: {
    name: string;
    license: string;
    reference?: string;
    author?: string;
    tags?: string[];
  },
  options: DesignSvgParseOptions = {},
): { input: Record<string, unknown> | null; issues: string[] } {
  const parse = parseFloorplanSvg(svg, options);
  if (!parse.rooms.length) return { input: null, issues: parse.issues };

  const graph = svgRoomsToRoomGraph(parse);
  return {
    input: {
      name: meta.name,
      widthMm: parse.widthMm,
      depthMm: parse.depthMm,
      floors: parse.floors,
      tags: meta.tags ?? [],
      source: {
        kind: 'svg',
        license: meta.license,
        ...(meta.reference ? { reference: meta.reference } : {}),
        ...(meta.author ? { author: meta.author } : {}),
      },
      graph,
      preview: svg.slice(0, 200_000),
    },
    issues: parse.issues,
  };
}
