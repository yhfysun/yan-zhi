// ygeo · 零 GPU 工程蓝图（SVG）。
//
// 内核不实现像素光栅化（那是 three 视口的事），蓝图走**矢量投影**：
//   · 只画「轮廓边」（一正一背两个邻面）与「折痕边」（二面角 ≥ 阈值）；
//   · 遮挡用自写 BVH 沿视线方向做采样射线判定，隐藏线画虚线；
//   · 尺寸链取投影视图的包围盒尺寸。
//
// 硬约束 2：图签里必须写明这是几何示意图，不是工程图 —— 不含公差、工艺、结构复核。

import { type Model } from './model';
import {
  type Mesh,
  buildTopology,
  faceNormal,
  vertex,
} from './mesh';
import { type Vec2, type Vec3, add, addScaled, cross, dot, normalize, scale, sub } from './vec';
import { Bvh } from './bvh';
import { meshTriangles } from './features';
import { edgeDihedral } from './selectors';

export type BlueprintView = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'iso';

interface ViewBasis {
  right: Vec3;
  up: Vec3;
  toward: Vec3;
  label: string;
}

const V = (x: number, y: number, z: number): Vec3 => [x, y, z];

function makeBasis(right: Vec3, toward: Vec3, label: string): ViewBasis {
  const r = normalize(right);
  const t = normalize(toward);
  // up = toward × right，保证 right × up = toward（右手系）
  return { right: r, up: normalize(cross(t, r)), toward: t, label };
}

export const BLUEPRINT_VIEWS: Record<BlueprintView, ViewBasis> = {
  front: makeBasis(V(1, 0, 0), V(0, -1, 0), '主视图'),
  back: makeBasis(V(-1, 0, 0), V(0, 1, 0), '后视图'),
  right: makeBasis(V(0, 1, 0), V(1, 0, 0), '右视图'),
  left: makeBasis(V(0, -1, 0), V(-1, 0, 0), '左视图'),
  top: makeBasis(V(1, 0, 0), V(0, 0, 1), '俯视图'),
  bottom: makeBasis(V(1, 0, 0), V(0, 0, -1), '仰视图'),
  iso: makeBasis(V(1, 1, 0), V(1, -1, 1), '轴测'),
};

export interface BlueprintOptions {
  views?: BlueprintView[];
  /** 折痕阈值（度）：二面角小于它的边不画（曲面分段边） */
  creaseDeg?: number;
  /** 是否画隐藏线 */
  showHidden?: boolean;
  /** 是否画尺寸链 */
  showDimensions?: boolean;
  title?: string;
  cellWidth?: number;
  cellHeight?: number;
}

interface Segment2 {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  hidden: boolean;
}

/** 一个视图的投影结果（2D 坐标：x 向右、y 向上；单位与模型一致） */
export interface BlueprintViewData {
  view: BlueprintView;
  label: string;
  segments: Segment2[];
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
  /** 视图宽高（模型单位）—— 尺寸链直接取这两个值 */
  width: number;
  height: number;
}

/**
 * 只算投影，不出 SVG。
 *
 * 为什么要有这个出口：下游（如智造设计的 MechanicalDrawing）有自己的图框、标题栏与
 * 尺寸链样式，只需要内核给「线段 + 包围盒」，再自己排版。
 * 强行让它们复用内核的整张 SVG 等于把别人的版式覆盖掉。
 */
export function projectBlueprintViews(
  model: Model,
  views: readonly BlueprintView[],
  options: { creaseDeg?: number } = {},
): BlueprintViewData[] {
  const creaseDeg = options.creaseDeg ?? 20;
  const allTris = model.parts.flatMap((p) => meshTriangles(p.mesh));
  const bvh = new Bvh(allTris);
  return views.map((view) => {
    const basis = BLUEPRINT_VIEWS[view];
    const segments = projectSegments(model, basis, bvh, creaseDeg);
    const b = boundsOf(segments);
    return {
      view,
      label: basis.label,
      segments,
      bounds: b,
      width: b.maxX - b.minX,
      height: b.maxY - b.minY,
    };
  });
}

/** 立体视图的一个平涂三角形（画家算法用） */
export interface SolidTriangle {
  /** 屏幕坐标（x 向右、y 向上） */
  points: [Vec2, Vec2, Vec2];
  /** 视线方向深度（越大越靠后，先画） */
  depth: number;
  /** 0~1 亮度（按法向量与光照方向夹角） */
  shade: number;
  partIndex: number;
  partName: string;
}

export interface SolidOptions {
  view?: BlueprintView;
  /** 分解视图：每个部件沿 up 轴偏移的步长（模型单位）；0 = 不分解 */
  explode?: number;
  /** 光照方向（模型坐标，缺省取左上前方） */
  light?: Vec3;
}

/**
 * 轴测平涂投影（画家算法）。
 *
 * 内核不做像素光栅化，但**矢量平涂**足够表达立体感：
 * 三角形按视线深度排序后由远及近填充，颜色按法向量与光照方向的夹角取亮度。
 * 这让 `solid` / `exploded` 视图也变成模型驱动，不再是手绘坐标。
 */
export function projectSolidTriangles(
  model: Model,
  options: SolidOptions = {},
): SolidTriangle[] {
  const basis = BLUEPRINT_VIEWS[options.view ?? 'iso'];
  const light = normalize(options.light ?? [0.35, -0.45, 0.82]);
  const explode = options.explode ?? 0;
  const out: SolidTriangle[] = [];

  model.parts.forEach((part, partIndex) => {
    // 分解：每个部件沿视线 up 方向平移，部件之间拉开
    const offset: Vec3 = explode ? scale(basis.up, partIndex * explode) : [0, 0, 0];
    for (const t of meshTriangles(part.mesh)) {
      const a = add(t.a, offset);
      const b = add(t.b, offset);
      const c = add(t.c, offset);
      const n = normalize(cross(sub(b, a), sub(c, a)));
      const facing = dot(n, basis.toward);
      // 背向视线的三角形不画（实体表面挡住背面）
      if (facing <= 0) continue;
      const shade = Math.max(0.18, Math.min(1, 0.32 + 0.68 * Math.max(0, dot(n, light))));
      const depth = (dot(a, basis.toward) + dot(b, basis.toward) + dot(c, basis.toward)) / 3;
      out.push({
        points: [
          [dot(a, basis.right), dot(a, basis.up)],
          [dot(b, basis.right), dot(b, basis.up)],
          [dot(c, basis.right), dot(c, basis.up)],
        ],
        depth,
        shade,
        partIndex,
        partName: part.name,
      });
    }
  });

  // 画家算法：远的先画
  out.sort((x, y) => x.depth - y.depth || x.partIndex - y.partIndex);
  return out;
}

function fmt(n: number): string {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/**
 * 沿视线方向采样，判断边是否被遮挡。
 *
 * ★ 采样点必须落在边的不同位置上：早期版本把循环变量 t 漏用了，
 *   5 次迭代打的是同一条射线，投票永远 5/5 或 0/5 ——
 *   长边只有一端被遮挡时判定错误且静默，还白付 5 倍射线开销。
 */
function isHidden(
  p: Vec3,
  q: Vec3,
  toward: Vec3,
  bvh: Bvh,
  samples: readonly number[],
): boolean {
  let occluded = 0;
  for (const t of samples) {
    const point = addScaled(p, sub(q, p), t);
    const origin = addScaled(point, toward, 1e-7);
    if (bvh.occluded(origin, toward)) occluded++;
  }
  return occluded * 2 > samples.length;
}

function projectSegments(
  model: Model,
  basis: ViewBasis,
  bvh: Bvh,
  creaseDeg: number,
): Segment2[] {
  const out: Segment2[] = [];
  const samples = [0.15, 0.35, 0.5, 0.65, 0.85];
  for (const part of model.parts) {
    const mesh: Mesh = part.mesh;
    const topo = buildTopology(mesh);
    for (let e = 0; e < topo.edges.length; e++) {
      const edge = topo.edges[e];
      if (edge.faces.length !== 2) continue;
      const [fa, fb] = edge.faces;
      const na = faceNormal(mesh, fa);
      const nb = faceNormal(mesh, fb);
      const frontA = dot(na, basis.toward) > 0;
      const frontB = dot(nb, basis.toward) > 0;
      const silhouette = frontA !== frontB;
      const dihedral = edgeDihedral(mesh, topo, e);
      const crease = dihedral.angleDeg >= creaseDeg;
      if (!silhouette && !crease) continue;

      const p = vertex(mesh, edge.a);
      const q = vertex(mesh, edge.b);
      const hidden = isHidden(p, q, basis.toward, bvh, samples);
      out.push({
        x1: dot(p, basis.right),
        y1: dot(p, basis.up),
        x2: dot(q, basis.right),
        y2: dot(q, basis.up),
        hidden,
      });
    }
  }
  return out;
}

function boundsOf(segments: readonly Segment2[]): { minX: number; maxX: number; minY: number; maxY: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const s of segments) {
    minX = Math.min(minX, s.x1, s.x2);
    maxX = Math.max(maxX, s.x1, s.x2);
    minY = Math.min(minY, s.y1, s.y2);
    maxY = Math.max(maxY, s.y1, s.y2);
  }
  if (!Number.isFinite(minX)) return { minX: 0, maxX: 1, minY: 0, maxY: 1 };
  return { minX, maxX, minY, maxY };
}

/**
 * 渲染工程蓝图 SVG。
 *
 * 输出是确定性的：同样的模型与选项必然得到同样的字符串（便于快照测试与 diff）。
 */
export function renderBlueprint(model: Model, options: BlueprintOptions = {}): string {
  const views = options.views ?? ['front', 'top', 'right', 'iso'];
  const creaseDeg = options.creaseDeg ?? 20;
  const showHidden = options.showHidden ?? true;
  const showDimensions = options.showDimensions ?? true;
  const cellW = options.cellWidth ?? 420;
  const cellH = options.cellHeight ?? 320;
  const title = options.title ?? '几何示意图';
  const titleH = 64;

  // 全体零件共用一个 BVH 做遮挡判定（零件之间会互相遮挡）
  const allTris = model.parts.flatMap((p) => meshTriangles(p.mesh));
  const bvh = new Bvh(allTris);

  const cols = Math.max(1, Math.ceil(Math.sqrt(views.length)));
  const rows = Math.max(1, Math.ceil(views.length / cols));
  const width = cols * cellW;
  const height = rows * cellH + titleH;

  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`);
  parts.push('<rect x="0" y="0" width="100%" height="100%" fill="#ffffff"/>');
  parts.push('<style>'
    + '.ygeo-vis{stroke:#111;stroke-width:1.2;fill:none}'
    + (showHidden ? '.ygeo-hid{stroke:#888;stroke-width:0.8;fill:none;stroke-dasharray:4 3}' : '')
    + '.ygeo-dim{stroke:#c0392b;stroke-width:0.8;fill:none}'
    + '.ygeo-txt{font-family:monospace;font-size:11px;fill:#111}'
    + '.ygeo-lab{font-family:monospace;font-size:12px;fill:#333}'
    + '</style>');

  views.forEach((view, index) => {
    const basis = BLUEPRINT_VIEWS[view];
    const col = index % cols;
    const row = Math.floor(index / cols);
    const ox = col * cellW;
    const oy = row * cellH;

    const segments = projectSegments(model, basis, bvh, creaseDeg);
    const b = boundsOf(segments);
    const pad = 36;
    const spanX = Math.max(1e-9, b.maxX - b.minX);
    const spanY = Math.max(1e-9, b.maxY - b.minY);
    const scale = Math.min((cellW - pad * 2) / spanX, (cellH - pad * 2) / spanY);
    const tx = (x: number): number => ox + pad + (x - b.minX) * scale;
    // SVG 的 y 向下，翻一下让 up 朝上
    const ty = (y: number): number => oy + cellH - pad - (y - b.minY) * scale;

    parts.push(`<rect x="${fmt(ox + 8)}" y="${fmt(oy + 8)}" width="${fmt(cellW - 16)}" height="${fmt(cellH - 16)}" fill="none" stroke="#ddd"/>`);
    parts.push(`<text class="ygeo-lab" x="${fmt(ox + 16)}" y="${fmt(oy + 26)}">${escapeXml(basis.label)}</text>`);

    for (const s of segments) {
      if (s.hidden && !showHidden) continue;
      parts.push(
        `<line class="${s.hidden ? 'ygeo-hid' : 'ygeo-vis'}" `
        + `x1="${fmt(tx(s.x1))}" y1="${fmt(ty(s.y1))}" x2="${fmt(tx(s.x2))}" y2="${fmt(ty(s.y2))}"/>`,
      );
    }

    if (showDimensions && segments.length > 0) {
      const w = b.maxX - b.minX;
      const h = b.maxY - b.minY;
      const yDim = oy + cellH - pad + 18;
      const xDim = ox + pad - 18;
      parts.push(`<line class="ygeo-dim" x1="${fmt(tx(b.minX))}" y1="${fmt(yDim)}" x2="${fmt(tx(b.maxX))}" y2="${fmt(yDim)}"/>`);
      parts.push(`<text class="ygeo-txt" x="${fmt((tx(b.minX) + tx(b.maxX)) / 2)}" y="${fmt(yDim + 14)}" text-anchor="middle">${fmt(w)}</text>`);
      parts.push(`<line class="ygeo-dim" x1="${fmt(xDim)}" y1="${fmt(ty(b.minY))}" x2="${fmt(xDim)}" y2="${fmt(ty(b.maxY))}"/>`);
      parts.push(`<text class="ygeo-txt" x="${fmt(xDim - 6)}" y="${fmt((ty(b.minY) + ty(b.maxY)) / 2)}" text-anchor="end">${fmt(h)}</text>`);
    }
  });

  // 图签：单位、零件数、以及「只是几何事实」的免责说明
  const ty0 = rows * cellH;
  parts.push(`<rect x="0" y="${fmt(ty0)}" width="${width}" height="${titleH}" fill="#f7f7f7" stroke="#ddd"/>`);
  parts.push(`<text class="ygeo-lab" x="16" y="${fmt(ty0 + 22)}">${escapeXml(title)} · 单位 ${escapeXml(model.units)} · 部件 ${model.parts.length} 个</text>`);
  parts.push(`<text class="ygeo-txt" x="16" y="${fmt(ty0 + 44)}">几何示意图：仅表达几何事实，不含公差、工艺与结构复核，不可作为工程图使用。</text>`);
  parts.push('</svg>');
  return parts.join('\n');
}
