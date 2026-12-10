// ygeo · 基元构造（解析构造，全部产出水密流形网格）。
//
// 约定：
//   · 模型坐标系 z 向上；基元默认以原点为中心（圆柱/棱柱轴线沿 z）。
//   · 面标签（tags）只作为**语义提示**：`top` / `bottom` / `side` / `cap` / `wall`。
//     语义选择器（selectors.ts）一律按法向量与拓扑重新判定，不依赖标签，
//     这样脚本在布尔/变换后仍然有效，也不会让模型依赖面编号。
//   · 每个基元都必须通过 analyzeManifold 的水密检查（测试里钉住）。

import {
  type Mesh,
  addVertex,
  addFace,
  emptyMesh,
  signedVolume,
  reverseMesh,
} from './mesh';
import type { Vec2 } from './vec';

export interface PrimitiveOptions {
  /** 圆周分段数（默认随尺寸取 32） */
  segs?: number;
}

function ringAngles(segs: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < segs; i++) out.push((i / segs) * Math.PI * 2);
  return out;
}

function requirePositive(name: string, ...values: number[]): void {
  for (const v of values) {
    if (!Number.isFinite(v) || v <= 0) throw new Error(`${name} 必须是正数，收到 ${v}`);
  }
}

/**
 * 资源硬上限。
 *
 * ★ 为什么必须有：脚本由模型自己写，一次幻觉的 `segs=100000000` 或 `pattern count=1e6`
 *   就会同步分配海量顶点，把整个会话卡死（内核全程同步、无超时、无预算）。
 *   超限要报**可执行的错**（提示上限值），而不是让进程死掉。
 */
export const MAX_SEGMENTS = 4096;
export const MAX_PATTERN_COUNT = 4096;
export const MAX_PARTS = 512;
export const MAX_TRIANGLES = 2_000_000;

function requireSegs(segs: number, min = 3): number {
  if (!Number.isInteger(segs) || segs < min) {
    throw new Error(`分段数必须是 ≥ ${min} 的整数，收到 ${segs}`);
  }
  if (segs > MAX_SEGMENTS) {
    throw new Error(`分段数 ${segs} 超过上限 ${MAX_SEGMENTS}（会耗尽内存）；请减小分段数`);
  }
  return segs;
}

/** 闭合网格定向校正：有符号体积为负说明整体朝内，翻转一次 */
export function orientOutward(m: Mesh): Mesh {
  return signedVolume(m) < 0 ? reverseMesh(m) : m;
}

// ───────────────────────── box ─────────────────────────

/** 长方体：x 宽 w、y 深 d、z 高 h，中心在原点 */
export function box(w: number, d: number, h: number): Mesh {
  requirePositive('box 尺寸', w, d, h);
  const m = emptyMesh();
  const hx = w / 2;
  const hy = d / 2;
  const hz = h / 2;
  // 顶点下标 = ix + 2*iy + 4*iz
  const v = (ix: number, iy: number, iz: number): number =>
    addVertex(m, [ix ? hx : -hx, iy ? hy : -hy, iz ? hz : -hz]);
  const idx: number[] = [];
  for (let iz = 0; iz < 2; iz++) for (let iy = 0; iy < 2; iy++) for (let ix = 0; ix < 2; ix++) idx.push(v(ix, iy, iz));
  const at = (ix: number, iy: number, iz: number): number => idx[ix + 2 * iy + 4 * iz];

  addFace(m, [at(0, 0, 1), at(1, 0, 1), at(1, 1, 1), at(0, 1, 1)], 'top');
  addFace(m, [at(0, 0, 0), at(0, 1, 0), at(1, 1, 0), at(1, 0, 0)], 'bottom');
  addFace(m, [at(0, 0, 0), at(1, 0, 0), at(1, 0, 1), at(0, 0, 1)], 'side');
  addFace(m, [at(0, 1, 0), at(0, 1, 1), at(1, 1, 1), at(1, 1, 0)], 'side');
  addFace(m, [at(0, 0, 0), at(0, 0, 1), at(0, 1, 1), at(0, 1, 0)], 'side');
  addFace(m, [at(1, 0, 0), at(1, 1, 0), at(1, 1, 1), at(1, 0, 1)], 'side');
  return m;
}

// ───────────────────────── 圆柱 / 棱柱 / 圆锥 ─────────────────────────

/** 圆柱：半径 r、高 h，轴线沿 z，中心在原点 */
export function cyl(r: number, h: number, opts: PrimitiveOptions = {}): Mesh {
  requirePositive('cyl 尺寸', r, h);
  const segs = requireSegs(opts.segs ?? 32);
  const angles = ringAngles(segs);
  return prismRing(segs, (i) => [Math.cos(angles[i]) * r, Math.sin(angles[i]) * r], h);
}

/** 正 n 边形棱柱：外接圆半径 r、高 h，轴线沿 z，中心在原点 */
export function prism(n: number, r: number, h: number): Mesh {
  requirePositive('prism 尺寸', r, h);
  const segs = requireSegs(n, 3);
  const angles = ringAngles(segs);
  return prismRing(segs, (i) => [Math.cos(angles[i]) * r, Math.sin(angles[i]) * r], h);
}

function prismRing(
  segs: number,
  pointAt: (i: number) => Vec2,
  h: number,
): Mesh {
  const m = emptyMesh();
  const bottom: number[] = [];
  const top: number[] = [];
  for (let i = 0; i < segs; i++) {
    const p = pointAt(i);
    bottom.push(addVertex(m, [p[0], p[1], -h / 2]));
    top.push(addVertex(m, [p[0], p[1], h / 2]));
  }
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    addFace(m, [bottom[i], bottom[j], top[j], top[i]], 'wall');
  }
  addFace(m, top.slice(), 'top');
  addFace(m, bottom.slice().reverse(), 'bottom');
  return m;
}

/** 圆锥：底面半径 r、高 h，底面在 z = -h/2，顶点在 z = +h/2 */
export function cone(r: number, h: number, opts: PrimitiveOptions = {}): Mesh {
  requirePositive('cone 尺寸', r, h);
  const segs = requireSegs(opts.segs ?? 32);
  const m = emptyMesh();
  const angles = ringAngles(segs);
  const bottom: number[] = [];
  for (let i = 0; i < segs; i++) {
    bottom.push(addVertex(m, [Math.cos(angles[i]) * r, Math.sin(angles[i]) * r, -h / 2]));
  }
  const apex = addVertex(m, [0, 0, h / 2]);
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    addFace(m, [bottom[i], bottom[j], apex], 'wall');
  }
  addFace(m, bottom.slice().reverse(), 'bottom');
  return m;
}

// ───────────────────────── 球 / 圆环 ─────────────────────────

/** UV 球：半径 r，中心在原点 */
export function sphere(r: number, opts: PrimitiveOptions = {}): Mesh {
  requirePositive('sphere 半径', r);
  const segs = requireSegs(opts.segs ?? 24);
  const rings = Math.max(2, Math.floor(segs / 2));
  const m = emptyMesh();
  const south = addVertex(m, [0, 0, -r]);
  const north = addVertex(m, [0, 0, r]);
  const ringIdx: number[][] = [];
  for (let k = 1; k < rings; k++) {
    const phi = -Math.PI / 2 + (k / rings) * Math.PI;
    const z = Math.sin(phi) * r;
    const rad = Math.cos(phi) * r;
    const row: number[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      row.push(addVertex(m, [Math.cos(a) * rad, Math.sin(a) * rad, z]));
    }
    ringIdx.push(row);
  }
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    addFace(m, [south, ringIdx[0][j], ringIdx[0][i]], 'wall');
    addFace(m, [ringIdx[ringIdx.length - 1][i], ringIdx[ringIdx.length - 1][j], north], 'wall');
  }
  for (let k = 0; k + 1 < ringIdx.length; k++) {
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      addFace(m, [ringIdx[k][i], ringIdx[k][j], ringIdx[k + 1][j], ringIdx[k + 1][i]], 'wall');
    }
  }
  return m;
}

/** 圆环：主半径 R、管半径 r，轴线沿 z，中心在原点 */
export function torus(R: number, r: number, opts: PrimitiveOptions = {}): Mesh {
  requirePositive('torus 尺寸', R, r);
  if (r >= R) throw new Error(`torus 管半径必须小于主半径（收到 R=${R}, r=${r}）`);
  const segs = requireSegs(opts.segs ?? 32);
  const tube = requireSegs(opts.segs ? Math.max(8, Math.floor(opts.segs / 2)) : 16, 6);
  const m = emptyMesh();
  const grid: number[][] = [];
  for (let i = 0; i < segs; i++) {
    const u = (i / segs) * Math.PI * 2;
    const row: number[] = [];
    for (let j = 0; j < tube; j++) {
      const v = (j / tube) * Math.PI * 2;
      const rad = R + Math.cos(v) * r;
      row.push(addVertex(m, [Math.cos(u) * rad, Math.sin(u) * rad, Math.sin(v) * r]));
    }
    grid.push(row);
  }
  for (let i = 0; i < segs; i++) {
    const i2 = (i + 1) % segs;
    for (let j = 0; j < tube; j++) {
      const j2 = (j + 1) % tube;
      addFace(m, [grid[i][j], grid[i2][j], grid[i2][j2], grid[i][j2]], 'wall');
    }
  }
  return orientOutward(m);
}

// ───────────────────────── 挤出 / 旋转体 / 管 ─────────────────────────

/**
 * 挤出：把 XY 平面上的闭合轮廓沿 +z 挤出 depth。
 * 轮廓会被规整为逆时针；凹轮廓允许（面积/质心/三角化都能处理）。
 */
export function extrude(profile: readonly Vec2[], depth: number): Mesh {
  requirePositive('extrude 深度', depth);
  if (profile.length < 3) throw new Error('extrude 轮廓至少需要 3 个顶点');
  const pts = normalizePolygon(profile);
  const m = emptyMesh();
  const bottom: number[] = [];
  const top: number[] = [];
  for (const p of pts) {
    bottom.push(addVertex(m, [p[0], p[1], 0]));
    top.push(addVertex(m, [p[0], p[1], depth]));
  }
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    addFace(m, [bottom[i], bottom[j], top[j], top[i]], 'wall');
  }
  addFace(m, top.slice(), 'top');
  addFace(m, bottom.slice().reverse(), 'bottom');
  return m;
}

/**
 * 旋转体：把 (r, z) 半平面内的闭合轮廓绕 z 轴旋转一周。
 * 轮廓必须全部落在 r ≥ 0 一侧；r = 0 的点会焊接成单个极点。
 */
export function revolve(profile: readonly Vec2[], opts: PrimitiveOptions = {}): Mesh {
  if (profile.length < 3) throw new Error('revolve 轮廓至少需要 3 个顶点');
  for (const p of profile) {
    if (p[0] < -1e-12) throw new Error(`revolve 轮廓的 r 不能为负（收到 ${p[0]}）`);
  }
  const segs = requireSegs(opts.segs ?? 32);
  const pts = normalizePolygon(profile);
  const m = emptyMesh();
  const angles = ringAngles(segs);
  const onAxis = (p: Vec2): boolean => Math.abs(p[0]) <= 1e-12;
  // 每个轮廓点在各角度上的顶点下标；轴上点只有一个顶点
  const grid: number[][] = pts.map((p) => {
    if (onAxis(p)) {
      const single = addVertex(m, [0, 0, p[1]]);
      return Array.from({ length: segs }, () => single);
    }
    return angles.map((a) => addVertex(m, [Math.cos(a) * p[0], Math.sin(a) * p[0], p[1]]));
  });
  const n = pts.length;
  for (let k = 0; k < n; k++) {
    const k2 = (k + 1) % n;
    const p1 = pts[k];
    const p2 = pts[k2];
    if (onAxis(p1) && onAxis(p2)) continue; // 轴上的边不产生面
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      if (onAxis(p1)) addFace(m, [grid[k][i], grid[k2][j], grid[k2][i]], 'wall');
      else if (onAxis(p2)) addFace(m, [grid[k][i], grid[k][j], grid[k2][i]], 'wall');
      else addFace(m, [grid[k][i], grid[k][j], grid[k2][j], grid[k2][i]], 'wall');
    }
  }
  return m;
}

/** 空心管：外半径 rOuter、内半径 rInner、高 h，轴线沿 z，中心在原点 */
export function pipe(
  rOuter: number,
  rInner: number,
  h: number,
  opts: PrimitiveOptions = {},
): Mesh {
  requirePositive('pipe 尺寸', rOuter, rInner, h);
  if (rInner >= rOuter) throw new Error(`pipe 内半径必须小于外半径（收到 ${rInner} / ${rOuter}）`);
  const segs = requireSegs(opts.segs ?? 32);
  const m = emptyMesh();
  const angles = ringAngles(segs);
  const bo: number[] = [];
  const to: number[] = [];
  const bi: number[] = [];
  const ti: number[] = [];
  for (const a of angles) {
    const c = Math.cos(a);
    const s = Math.sin(a);
    bo.push(addVertex(m, [c * rOuter, s * rOuter, -h / 2]));
    to.push(addVertex(m, [c * rOuter, s * rOuter, h / 2]));
    bi.push(addVertex(m, [c * rInner, s * rInner, -h / 2]));
    ti.push(addVertex(m, [c * rInner, s * rInner, h / 2]));
  }
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    addFace(m, [bo[i], bo[j], to[j], to[i]], 'wall');
    addFace(m, [bi[j], bi[i], ti[i], ti[j]], 'wall');
    addFace(m, [to[i], to[j], ti[j], ti[i]], 'top');
    addFace(m, [bo[j], bo[i], bi[i], bi[j]], 'bottom');
  }
  return m;
}

// ───────────────────────── 螺纹 ─────────────────────────

export interface ThreadOptions {
  /** 螺距 */
  pitch: number;
  /** 圈数 */
  turns: number;
  /** 大径（牙顶半径） */
  rMajor: number;
  /** 小径（牙底半径） */
  rMinor: number;
  /** 每圈分段数 */
  segs?: number;
  /** 牙型占螺距的比例（0~1，默认 0.5） */
  duty?: number;
}

/**
 * 螺纹牙体：把三角形截面沿螺旋线扫掠，两端封口，得到一个**独立的水密流形**。
 *
 * 注意：内核不做通用布尔，所以螺纹不会与芯轴合并。装配时把 `cyl(rMinor, …)`
 * 与本牙体放在一起，接触图会如实报 INTERSECTING —— 那是真实几何事实，不是缺陷。
 */
export function thread(o: ThreadOptions): Mesh {
  requirePositive('thread 尺寸', o.pitch, o.turns, o.rMajor, o.rMinor);
  if (o.rMinor >= o.rMajor) throw new Error('thread 小径必须小于大径');
  const duty = o.duty ?? 0.5;
  if (!(duty > 0 && duty < 1)) throw new Error(`thread duty 必须在 (0,1) 内，收到 ${duty}`);
  const perTurn = requireSegs(o.segs ?? 24, 6);
  const steps = Math.max(2, Math.round(o.turns * perTurn));
  const half = (o.pitch * duty) / 2;
  const m = emptyMesh();
  const rings: number[][] = [];
  for (let s = 0; s <= steps; s++) {
    const theta = (s / perTurn) * Math.PI * 2;
    const z = (s / perTurn) * o.pitch;
    const c = Math.cos(theta);
    const sn = Math.sin(theta);
    rings.push([
      addVertex(m, [c * o.rMinor, sn * o.rMinor, z - half]),
      addVertex(m, [c * o.rMajor, sn * o.rMajor, z]),
      addVertex(m, [c * o.rMinor, sn * o.rMinor, z + half]),
    ]);
  }
  for (let s = 0; s < steps; s++) {
    const a = rings[s];
    const b = rings[s + 1];
    for (let k = 0; k < 3; k++) {
      const k2 = (k + 1) % 3;
      addFace(m, [a[k], b[k], b[k2], a[k2]], 'wall');
    }
  }
  // 截面在 (r, z) 平面内是逆时针（p0 低内 → p1 牙顶 → p2 高内），
  // 其法向 = r × z，在 θ=0 处即 -θ 方向：起始端朝后、末端朝前。
  addFace(m, [rings[0][0], rings[0][1], rings[0][2]], 'cap');
  addFace(m, [rings[steps][0], rings[steps][2], rings[steps][1]], 'cap');
  return orientOutward(m);
}

// ───────────────────────── 工具 ─────────────────────────

/** 规整为逆时针并去掉相邻重复点 */
export function normalizePolygon(profile: readonly Vec2[]): Vec2[] {
  const pts: Vec2[] = [];
  for (const p of profile) {
    const last = pts[pts.length - 1];
    if (last && Math.abs(last[0] - p[0]) <= 1e-12 && Math.abs(last[1] - p[1]) <= 1e-12) continue;
    pts.push([p[0], p[1]]);
  }
  if (pts.length > 1) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.abs(first[0] - last[0]) <= 1e-12 && Math.abs(first[1] - last[1]) <= 1e-12) pts.pop();
  }
  if (pts.length < 3) throw new Error('轮廓至少需要 3 个互不相同的顶点');
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    area += p[0] * q[1] - q[0] * p[1];
  }
  if (Math.abs(area) <= 1e-18) throw new Error('轮廓面积为 0，无法构造实体');
  return area < 0 ? pts.reverse() : pts;
}

/** 常用轮廓：圆（逆时针） */
export function circleProfile(r: number, segs = 32): Vec2[] {
  requirePositive('圆轮廓半径', r);
  const n = requireSegs(segs);
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return out;
}

/** 常用轮廓：矩形（以原点为中心） */
export function rectProfile(w: number, d: number): Vec2[] {
  requirePositive('矩形轮廓尺寸', w, d);
  const hx = w / 2;
  const hy = d / 2;
  return [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]];
}

/** 常用轮廓：正多边形（外接圆半径 r） */
export function ngonProfile(n: number, r: number): Vec2[] {
  requirePositive('多边形轮廓半径', r);
  const segs = requireSegs(n, 3);
  const out: Vec2[] = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    out.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return out;
}
