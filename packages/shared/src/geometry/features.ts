// ygeo · 参数化特征（解析构造，**不做通用 CSG 布尔**）。
//
// 为什么不做通用布尔：三角形级 CSG 的共面/退化处理是内核里最容易出错的部分，
// 而法兰、支架、壳体、家具、几何体这类需求用「参数化特征 + 解析构造」就能覆盖。
// 需要「任意两实体求交/相贯」时本模块会直接报错，而不是给出一个错的结果。
//
// 三个特征：
//   · hole  —— 在平面上直接构造孔面片（通孔会同时改写出口面），不走布尔；
//   · bevel —— 顶点偏移倒角/圆角（segments=1 为倒角，>1 为圆角）；
//   · shell —— 沿顶点法向内偏得到内腔，可选开口并缝合口沿。
//
// 硬约束：特征**不记录面下标**（重建面后下标必然失效），
// 需要定位时用 locateHoleFaces 按几何判据重新找。

import {
  type Mesh,
  type Topology,
  addFace,
  addVertex,
  analyzeManifold,
  appendMesh,
  boundingBox,
  buildTopology,
  cloneMesh,
  edgeKey,
  emptyMesh,
  faceArea,
  faceCentroid,
  faceNormal,
  vertex,
  vertexCount,
  weldVertices,
} from './mesh';
import {
  type Vec2,
  type Vec3,
  add,
  addScaled,
  cross,
  dot,
  len,
  normalize,
  sameDir,
  scale,
  sub,
} from './vec';
import { Bvh, type Tri3 } from './bvh';
import { triangulatePolygon } from './triangulate';
import {
  type SelectorSpec,
  boundaryLoops,
  edgeDihedral,
  loopSignedArea,
  selectEdges,
  selectFaces,
} from './selectors';
import type { BevelFeature, HoleFeature, ShellFeature } from './model';

// ───────────────────────── 通用几何工具 ─────────────────────────

/** 面三角化（带凹面与带孔面都正确），供 BVH 与导出共用 */
export function meshTriangles(m: Mesh): Tri3[] {
  const out: Tri3[] = [];
  for (let f = 0; f < m.faces.length; f++) {
    const idx = m.faces[f];
    if (idx.length === 3) {
      out.push({ a: vertex(m, idx[0]), b: vertex(m, idx[1]), c: vertex(m, idx[2]), face: f });
      continue;
    }
    const n = faceNormal(m, f);
    const { u, v } = planeBasis(n);
    const origin = faceCentroid(m, f);
    const ring2 = idx.map((i) => to2D(vertex(m, i), origin, u, v));
    const tris = triangulatePolygon(ring2);
    for (let t = 0; t + 2 < tris.length; t += 3) {
      out.push({
        a: vertex(m, idx[tris[t]]),
        b: vertex(m, idx[tris[t + 1]]),
        c: vertex(m, idx[tris[t + 2]]),
        face: f,
      });
    }
  }
  return out;
}

/**
 * 平面着色的三角形汤（每个三角形 3 个独立顶点）。
 *
 * 导出用：CAD 场景下平面着色比共享顶点 + 平滑法线更忠实，
 * 也避免导出时再做一次顶点焊接。
 */
export function triangleSoup(m: Mesh): { positions: number[]; normals: number[]; indices: number[] } {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (const t of meshTriangles(m)) {
    const n = normalize(cross(sub(t.b, t.a), sub(t.c, t.a)));
    const base = positions.length / 3;
    for (const p of [t.a, t.b, t.c]) {
      positions.push(p[0], p[1], p[2]);
      normals.push(n[0], n[1], n[2]);
    }
    indices.push(base, base + 1, base + 2);
  }
  return { positions, normals, indices };
}

export function buildBvh(m: Mesh): Bvh {
  return new Bvh(meshTriangles(m));
}

/** 平面内的正交基，满足 u × v = n */
export function planeBasis(n: Vec3): { u: Vec3; v: Vec3 } {
  const nn = normalize(n);
  const helper: Vec3 = Math.abs(nn[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = normalize(cross(helper, nn));
  const v = cross(nn, u);
  return { u, v };
}

function to2D(p: Vec3, origin: Vec3, u: Vec3, v: Vec3): Vec2 {
  const d = sub(p, origin);
  return [dot(d, u), dot(d, v)];
}

function from2D(p: Vec2, origin: Vec3, u: Vec3, v: Vec3): Vec3 {
  return add(addScaled(origin, u, p[0]), scale(v, p[1]));
}

function polygonArea2D(poly: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    s += p[0] * q[1] - q[0] * p[1];
  }
  return s / 2;
}

function polygonCentroid2D(poly: readonly Vec2[]): Vec2 {
  const a = polygonArea2D(poly);
  if (Math.abs(a) < 1e-18) return poly[0];
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const w = p[0] * q[1] - q[0] * p[1];
    cx += (p[0] + q[0]) * w;
    cy += (p[1] + q[1]) * w;
  }
  return [cx / (6 * a), cy / (6 * a)];
}

/** 射线法（奇偶规则） */
function pointInPolygon2D(p: Vec2, poly: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const pi = poly[i];
    const pj = poly[j];
    const intersect = (pi[1] > p[1]) !== (pj[1] > p[1])
      && p[0] < ((pj[0] - pi[0]) * (p[1] - pi[1])) / (pj[1] - pi[1]) + pi[0];
    if (intersect) inside = !inside;
  }
  return inside;
}

function distPointSegment2D(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-24) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/**
 * 点在多边形内**或**贴在边界上（容差内）。
 *
 * 倒角的偏移点常常正好落在面的边界上（例：盒子顶缘倒角时，
 * 侧面的顶角沿竖直边向下偏移，终点就在该竖直边上），
 * 只用射线法会把这些合法点误判为越界。
 */
function pointInOrOnPolygon2D(p: Vec2, poly: readonly Vec2[], tol: number): boolean {
  if (pointInPolygon2D(p, poly)) return true;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if (distPointSegment2D(p, a, b) <= tol) return true;
  }
  return false;
}

/** 解 3×3 线性方程组（Cramer）；奇异时返回 null */
function solve3(A: readonly number[], b: readonly number[]): number[] | null {
  const det = A[0] * (A[4] * A[8] - A[5] * A[7])
    - A[1] * (A[3] * A[8] - A[5] * A[6])
    + A[2] * (A[3] * A[7] - A[4] * A[6]);
  if (Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;
  const x = (b[0] * (A[4] * A[8] - A[5] * A[7])
    - A[1] * (b[1] * A[8] - A[5] * b[2])
    + A[2] * (b[1] * A[7] - A[4] * b[2])) * inv;
  const y = (A[0] * (b[1] * A[8] - A[5] * b[2])
    - b[0] * (A[3] * A[8] - A[5] * A[6])
    + A[2] * (A[3] * b[2] - b[1] * A[6])) * inv;
  const z = (A[0] * (A[4] * b[2] - b[1] * A[7])
    - A[1] * (A[3] * b[2] - b[1] * A[6])
    + b[0] * (A[3] * A[7] - A[4] * A[6])) * inv;
  return [x, y, z];
}

function lengthTol(m: Mesh): number {
  const bb = boundingBox(m);
  return Math.max(1e-9, Math.max(bb.size[0], bb.size[1], bb.size[2]) * 1e-7);
}

const NORMAL_COS = Math.cos((1 * Math.PI) / 180);

/**
 * 特征构造后的水密闸：任何特征都不允许产出破面。
 * 宁可报错让脚本改，也不给下游一个「看起来对」但拓扑不闭合的网格。
 */
function assertWatertight(mesh: Mesh, what: string): void {
  const report = analyzeManifold(mesh);
  if (report.watertight) return;
  const parts: string[] = [];
  if (report.boundaryEdges) parts.push(`边界边 ${report.boundaryEdges}`);
  if (report.nonManifoldEdges) parts.push(`非流形边 ${report.nonManifoldEdges}`);
  if (report.inconsistentEdges) parts.push(`定向不一致边 ${report.inconsistentEdges}`);
  if (report.degenerateFaces) parts.push(`退化面 ${report.degenerateFaces}`);
  throw new Error(`${what} 之后零件不水密（${parts.join('、')}）；请缩小特征范围或调整参数`);
}

// ───────────────────────── 平面区域 ─────────────────────────

interface Region {
  normal: Vec3;
  origin: Vec3;
  u: Vec3;
  v: Vec3;
  /** 外轮廓顶点环（在 (u,v) 基下逆时针） */
  outer: number[];
  /** 孔顶点环（在 (u,v) 基下顺时针） */
  holes: number[][];
  outer2: Vec2[];
  holes2: Vec2[][];
  /** 组成该区域的面下标 */
  faces: number[];
}

/**
 * 把一组共面、同法向的面当作一个平面区域处理：求它的外轮廓与孔。
 * 面的边界环方向天然满足「外轮廓与法向同向、孔反向」，这里只做防御性规整。
 */
function extractRegion(mesh: Mesh, topo: Topology, faces: readonly number[]): Region {
  const normal = faceNormal(mesh, faces[0]);
  if (len(normal) === 0) throw new Error('选中的面是退化面（面积为 0），无法作为特征区域');
  const origin = faceCentroid(mesh, faces[0]);
  const offset = dot(normal, origin);
  const tol = lengthTol(mesh);
  for (const f of faces) {
    if (!sameDir(faceNormal(mesh, f), normal, NORMAL_COS)) {
      throw new Error('选中的面不共面（法向不一致），无法作为单一特征区域');
    }
    if (Math.abs(dot(normal, faceCentroid(mesh, f)) - offset) > tol) {
      throw new Error('选中的面不在同一平面上，无法作为单一特征区域');
    }
  }
  const { u, v } = planeBasis(normal);
  const loops = boundaryLoops(mesh, topo, faces);
  if (loops.length === 0) throw new Error('选中的面没有边界环（不是开放区域）');
  const measured = loops.map((loop) => ({
    loop,
    area: loopSignedArea(mesh, loop, origin, u, v),
  }));
  measured.sort((a, b) => Math.abs(b.area) - Math.abs(a.area));
  const outerEntry = measured[0];
  const outer = outerEntry.area >= 0 ? outerEntry.loop : outerEntry.loop.slice().reverse();
  const holes = measured.slice(1).map((e) => (e.area <= 0 ? e.loop : e.loop.slice().reverse()));
  return {
    normal,
    origin,
    u,
    v,
    outer,
    holes,
    outer2: outer.map((i) => to2D(vertex(mesh, i), origin, u, v)),
    holes2: holes.map((ring) => ring.map((i) => to2D(vertex(mesh, i), origin, u, v))),
    faces: [...faces],
  };
}

function growCoplanar(
  mesh: Mesh,
  topo: Topology,
  seeds: readonly number[],
  normal: Vec3,
  offset: number,
  tol: number,
): number[] {
  const inSet = new Set<number>(seeds);
  const queue = [...seeds];
  while (queue.length > 0) {
    const f = queue.pop()!;
    for (const g of topo.faceAdj[f]) {
      if (g < 0 || inSet.has(g)) continue;
      if (!sameDir(faceNormal(mesh, g), normal, NORMAL_COS)) continue;
      if (Math.abs(dot(normal, faceCentroid(mesh, g)) - offset) > tol) continue;
      inSet.add(g);
      queue.push(g);
    }
  }
  return [...inSet].sort((a, b) => a - b);
}

function assertCircleInRegion(
  region: Region,
  c: Vec2,
  radius: number,
  tol: number,
  what: string,
): void {
  if (!pointInPolygon2D(c, region.outer2)) throw new Error(`${what}：孔心不在面内`);
  for (let i = 0; i < region.outer2.length; i++) {
    const a = region.outer2[i];
    const b = region.outer2[(i + 1) % region.outer2.length];
    if (distPointSegment2D(c, a, b) < radius + tol) {
      throw new Error(`${what}：孔越出面边界（孔心到边界的距离小于半径）`);
    }
  }
  for (const ring of region.holes2) {
    if (pointInPolygon2D(c, ring)) throw new Error(`${what}：孔心落在已有孔内`);
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if (distPointSegment2D(c, a, b) < radius + tol) {
        throw new Error(`${what}：孔与已有孔相交`);
      }
    }
  }
}

// ───────────────────────── hole ─────────────────────────

export interface HoleOptions {
  radius: number;
  /** 孔心（3D，会投影到入口面所在平面）；缺省 = 入口区域中心 */
  at?: readonly Vec3[];
  /** 孔深；缺省或 ≥ 厚度时为通孔 */
  depth?: number;
  /** 入口面选择器；缺省 top */
  selector?: SelectorSpec;
  /** 孔圆周分段数（默认 24） */
  segs?: number;
}

/**
 * 在平面上打孔（解析构造）。
 *
 * 通孔会同时改写入口面与出口面；盲孔只改写入口面并补孔底。
 * 孔必须完全落在面内且互不相交，否则直接报错 —— 内核宁可拒绝也不产出错几何。
 */
export function hole(
  mesh: Mesh,
  options: HoleOptions,
): { mesh: Mesh; features: HoleFeature[] } {
  const radius = options.radius;
  if (!Number.isFinite(radius) || radius <= 0) {
    throw new Error(`hole 半径必须是正数，收到 ${radius}`);
  }
  const segs = options.segs ?? 24;
  if (!Number.isInteger(segs) || segs < 6) {
    throw new Error(`hole 分段数必须是 ≥ 6 的整数，收到 ${segs}`);
  }

  const work = cloneMesh(mesh);
  const topo = buildTopology(work);
  const tol = lengthTol(work);

  const entryFaces = selectFaces(work, topo, options.selector ?? { kind: 'top' });
  if (entryFaces.length === 0) throw new Error('hole：入口面选择器没有选中任何面');
  const entry = extractRegion(work, topo, entryFaces);
  const n = entry.normal;

  const centers2: Vec2[] = options.at && options.at.length > 0
    ? options.at.map((p) => to2D(p, entry.origin, entry.u, entry.v))
    : [polygonCentroid2D(entry.outer2)];

  for (const c of centers2) assertCircleInRegion(entry, c, radius, tol, 'hole 入口');
  for (let i = 0; i < centers2.length; i++) {
    for (let j = i + 1; j < centers2.length; j++) {
      const d = Math.hypot(centers2[i][0] - centers2[j][0], centers2[i][1] - centers2[j][1]);
      if (d < 2 * radius + tol) throw new Error('hole：孔相互重叠');
    }
  }

  // 沿 -n 打射线量厚度，同时找到出口面
  const bvh = buildBvh(mesh);
  const hits = centers2.map((c2) => {
    const c3 = from2D(c2, entry.origin, entry.u, entry.v);
    const hit = bvh.raycast(addScaled(c3, n, -tol), scale(n, -1));
    if (!hit) throw new Error('hole：入口面下方没有实体，无法打孔');
    return { thickness: hit.t + tol, face: hit.face, center: c3 };
  });
  const thickness = Math.min(...hits.map((h) => h.thickness));
  for (const h of hits) {
    if (Math.abs(h.thickness - thickness) > tol) {
      throw new Error('hole：各孔下方厚度不一致，无法确定通孔出口；请改用盲孔或分批打孔');
    }
  }

  const requested = options.depth;
  const through = requested === undefined || requested >= thickness - tol;
  const depth = through ? thickness : requested!;
  if (!through && !(depth > 0)) throw new Error(`hole 孔深必须是正数，收到 ${depth}`);

  let exit: Region | null = null;
  let exitFaces: number[] = [];
  if (through) {
    const exitNormal = scale(n, -1);
    const exitOffset = dot(exitNormal, addScaled(hits[0].center, n, -depth));
    for (const h of hits) {
      if (!sameDir(faceNormal(work, h.face), exitNormal, NORMAL_COS)) {
        throw new Error('hole：通孔出口不在与入口平行的面上（孔可能从侧面穿出）；请改用盲孔或调整孔位');
      }
      if (Math.abs(dot(exitNormal, faceCentroid(work, h.face)) - exitOffset) > tol) {
        throw new Error('hole：通孔出口不在同一平面上；请改用盲孔或调整孔位');
      }
    }
    exitFaces = growCoplanar(work, topo, hits.map((h) => h.face), exitNormal, exitOffset, tol);
    exit = extractRegion(work, topo, exitFaces);
    for (const c of centers2) {
      // 出口区域的 2D 基与入口不同，按实际顶点投影校验
      const cExit = to2D(from2D(c, entry.origin, entry.u, entry.v), exit.origin, exit.u, exit.v);
      assertCircleInRegion(exit, cExit, radius, tol, 'hole 出口');
    }
  }

  // 建孔口顶点（入口与出口用同一组角度，保证孔壁是直的）
  const entryRims: number[][] = [];
  const exitRims: number[][] = [];
  for (const c2 of centers2) {
    const c3 = from2D(c2, entry.origin, entry.u, entry.v);
    const e: number[] = [];
    const x: number[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const du = Math.cos(a) * radius;
      const dv = Math.sin(a) * radius;
      e.push(addVertex(work, add(addScaled(c3, entry.u, du), scale(entry.v, dv))));
      x.push(addVertex(work, add(addScaled(addScaled(c3, n, -depth), entry.u, du), scale(entry.v, dv))));
    }
    entryRims.push(e);
    exitRims.push(x);
  }

  const skip = new Set<number>([...entryFaces, ...exitFaces]);
  const rebuilt = emptyMesh();
  rebuilt.positions = work.positions.slice();
  for (let f = 0; f < work.faces.length; f++) {
    if (skip.has(f)) continue;
    addFace(rebuilt, work.faces[f], work.tags[f]);
  }

  const entryNewHoles2 = entryRims.map((rim) =>
    rim.map((vi) => to2D(vertex(work, vi), entry.origin, entry.u, entry.v)));
  const entryCombined = [...entry.outer, ...entry.holes.flat(), ...entryRims.flat()];
  const entryTris = triangulatePolygon(entry.outer2, [...entry.holes2, ...entryNewHoles2]);
  const entryTag = work.tags[entryFaces[0]] || 'top';
  for (let i = 0; i + 2 < entryTris.length; i += 3) {
    addFace(
      rebuilt,
      [entryCombined[entryTris[i]], entryCombined[entryTris[i + 1]], entryCombined[entryTris[i + 2]]],
      entryTag,
    );
  }

  if (exit) {
    const exitNewHoles2 = exitRims.map((rim) =>
      rim.map((vi) => to2D(vertex(work, vi), exit.origin, exit.u, exit.v)));
    const exitCombined = [...exit.outer, ...exit.holes.flat(), ...exitRims.flat()];
    const exitTris = triangulatePolygon(exit.outer2, [...exit.holes2, ...exitNewHoles2]);
    const exitTag = work.tags[exitFaces[0]] || 'bottom';
    for (let i = 0; i + 2 < exitTris.length; i += 3) {
      addFace(
        rebuilt,
        [exitCombined[exitTris[i]], exitCombined[exitTris[i + 1]], exitCombined[exitTris[i + 2]]],
        exitTag,
      );
    }
  }

  for (let h = 0; h < centers2.length; h++) {
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      addFace(
        rebuilt,
        [entryRims[h][i], entryRims[h][j], exitRims[h][j], exitRims[h][i]],
        'hole-wall',
      );
    }
    if (!through) addFace(rebuilt, exitRims[h].slice(), 'hole-bottom');
  }

  const features: HoleFeature[] = centers2.map((c2) => ({
    kind: 'hole',
    axis: n,
    center: from2D(c2, entry.origin, entry.u, entry.v),
    radius,
    depth,
    through,
  }));

  assertWatertight(rebuilt, 'hole');
  return { mesh: rebuilt, features };
}

/**
 * 按几何判据定位某个孔的孔壁与孔底面（不依赖任何缓存下标）。
 *
 * 注意轴向：feature.axis 指向**入口面外法线**，而孔是往实体里打的，
 * 所以孔壁与孔底都落在 along ∈ [−depth, 0]，不是 [0, depth]。
 */
export function locateHoleFaces(
  mesh: Mesh,
  feature: HoleFeature,
): { walls: number[]; bottom: number[] } {
  const axis = normalize(feature.axis);
  const tol = lengthTol(mesh);
  const walls: number[] = [];
  const bottom: number[] = [];
  for (let f = 0; f < mesh.faces.length; f++) {
    const rel = sub(faceCentroid(mesh, f), feature.center);
    const along = dot(rel, axis);
    if (along > tol || along < -feature.depth - tol) continue;
    const radial = len(sub(rel, scale(axis, along)));
    if (radial > feature.radius * 1.05 + tol) continue;
    const nn = faceNormal(mesh, f);
    const axial = Math.abs(dot(nn, axis));
    if (axial <= 0.2) {
      if (radial >= feature.radius * 0.5) walls.push(f);
    } else if (!feature.through && sameDir(nn, axis, NORMAL_COS)
      && Math.abs(along + feature.depth) <= tol && radial < feature.radius * 0.5) {
      bottom.push(f);
    }
  }
  return { walls: walls.sort((a, b) => a - b), bottom: bottom.sort((a, b) => a - b) };
}

// ───────────────────────── 边界封口 ─────────────────────────

/**
 * 把小的边界环封成面。
 *
 * 倒角在多边交汇处会留下三角形/四边形缺口；这里按「与现存面反向」的定向封口，
 * 保证封出来的面与邻面定向一致。只封小环（≤ maxEdges），大开口一律报错，
 * 避免把真正的破面悄悄糊上。
 */
export function fillBoundaryLoops(
  mesh: Mesh,
  maxEdges = 12,
): { mesh: Mesh; filled: number } {
  let out = cloneMesh(mesh);
  let filled = 0;
  for (let pass = 0; pass < 8; pass++) {
    const topo = buildTopology(out);
    const boundary = topo.edges.filter((e) => e.faces.length === 1);
    if (boundary.length === 0) break;
    const next = new Map<number, number>();
    for (const e of boundary) {
      const f = e.faces[0];
      const idx = out.faces[f];
      let dir: [number, number] | null = null;
      for (let k = 0; k < idx.length; k++) {
        const a = idx[k];
        const b = idx[(k + 1) % idx.length];
        if ((a === e.a && b === e.b) || (a === e.b && b === e.a)) { dir = [a, b]; break; }
      }
      if (!dir) continue;
      const from = dir[1];
      const to = dir[0];
      if (next.has(from)) throw new Error('边界环在顶点处分叉，无法自动封口');
      next.set(from, to);
    }
    const visited = new Set<number>();
    let addedThisPass = 0;
    for (const start of next.keys()) {
      if (visited.has(start)) continue;
      const loop: number[] = [];
      let cur: number | undefined = start;
      while (cur !== undefined && !visited.has(cur)) {
        visited.add(cur);
        loop.push(cur);
        cur = next.get(cur);
      }
      if (loop.length < 3) continue;
      if (loop.length > maxEdges) {
        throw new Error(`边界环有 ${loop.length} 条边，超过自动封口上限 ${maxEdges}；请检查特征选择范围`);
      }
      addFace(out, loop, 'patch');
      addedThisPass++;
    }
    if (addedThisPass === 0) throw new Error('存在无法闭合的边界边，零件拓扑不完整');
    filled += addedThisPass;
  }
  return { mesh: out, filled };
}

// ───────────────────────── bevel / chamfer / fillet ─────────────────────────

export interface BevelOptions {
  width: number;
  /** 1 = 倒角（chamfer）；>1 = 圆角（fillet） */
  segments?: number;
  /** 二面角小于该值的边（共面）会被跳过，默认 1° */
  minAngleDeg?: number;
}

function inwardDir(mesh: Mesh, f: number, a: number, b: number): Vec3 {
  const n = faceNormal(mesh, f);
  const d = normalize(sub(vertex(mesh, b), vertex(mesh, a)));
  let inw = normalize(cross(n, d));
  const mid = scale(add(vertex(mesh, a), vertex(mesh, b)), 0.5);
  if (dot(inw, sub(faceCentroid(mesh, f), mid)) < 0) inw = scale(inw, -1);
  return inw;
}

/**
 * 按「平面」给面分组（共面且同法向的面归一组）。
 *
 * 为什么不能按面算倒角偏移：带孔面会被三角化成很多三角形，
 * 同一个外轮廓顶点同时属于好几个三角形，按面算会为它生成多个互相不重合的偏移点，
 * 边界直接裂开。按平面组算则保证「同一平面上同一顶点只有一个偏移点」。
 */
function planeGroupIds(mesh: Mesh, tol: number): number[] {
  const ids: number[] = [];
  const reps: Array<{ normal: Vec3; offset: number }> = [];
  for (let f = 0; f < mesh.faces.length; f++) {
    const n = faceNormal(mesh, f);
    const off = dot(n, faceCentroid(mesh, f));
    let found = -1;
    for (let g = 0; g < reps.length; g++) {
      if (sameDir(reps[g].normal, n, NORMAL_COS) && Math.abs(reps[g].offset - off) <= tol) {
        found = g;
        break;
      }
    }
    if (found < 0) {
      found = reps.length;
      reps.push({ normal: n, offset: off });
    }
    ids.push(found);
  }
  return ids;
}

/** 选中边在某个平面组一侧的「向内」方向 */
function groupInwardDir(
  mesh: Mesh,
  topo: Topology,
  groupOf: readonly number[],
  g: number,
  e: number,
): Vec3 {
  const edge = topo.edges[e];
  const f = edge.faces.find((x) => groupOf[x] === g);
  if (f === undefined) throw new Error('bevel：内部错误，选中边不属于该平面组');
  return inwardDir(mesh, f, edge.a, edge.b);
}

/** 点是否落在某个平面组的任一面内（含边界） */
function pointInGroupFaces(
  mesh: Mesh,
  faces: readonly number[],
  p: Vec3,
  tol: number,
): boolean {
  for (const f of faces) {
    const n = faceNormal(mesh, f);
    const { u, v } = planeBasis(n);
    const origin = faceCentroid(mesh, f);
    const ring2 = mesh.faces[f].map((i) => to2D(vertex(mesh, i), origin, u, v));
    if (pointInOrOnPolygon2D(to2D(p, origin, u, v), ring2, tol)) return true;
  }
  return false;
}

function arcPoint(p0: Vec3, p1: Vec3, center: Vec3, t: number): Vec3 {
  const v0 = sub(p0, center);
  const v1 = sub(p1, center);
  const r0 = len(v0);
  const r1 = len(v1);
  if (r0 < 1e-12 || r1 < 1e-12) {
    return addScaled(p0, sub(p1, p0), t);
  }
  const u0 = scale(v0, 1 / r0);
  const u1 = scale(v1, 1 / r1);
  const cosA = Math.max(-1, Math.min(1, dot(u0, u1)));
  const a = Math.acos(cosA);
  if (a < 1e-9) return addScaled(p0, sub(p1, p0), t);
  const s = Math.sin(a);
  const w0 = Math.sin((1 - t) * a) / s;
  const w1 = Math.sin(t * a) / s;
  const dir = normalize(add(scale(u0, w0), scale(u1, w1)));
  return add(center, scale(dir, r0 + (r1 - r0) * t));
}

/**
 * 倒角 / 圆角（顶点偏移法）。
 *
 * 实现要点：
 *   · 对每个「被选中的边」在它的两个邻面里各生成一个向内偏移的新顶点；
 *   · 同一个面内两条被选边交汇的顶点按斜接（miter）合并成一个新顶点，
 *     否则角点处会裂开；
 *   · 生成的偏移点必须仍落在原面内，否则报「宽度超过相邻面尺寸」而不是产出翻折几何；
 *   · 最后焊接重合顶点并封掉角点缺口 —— 盒子顶缘倒角时两个邻面的偏移点位置相同但下标不同，
 *     不焊接就不水密。
 *
 * 已知近似：圆角在多边交汇顶点处按斜接过渡，不是精确球面。
 */
export function bevel(
  mesh: Mesh,
  spec: SelectorSpec,
  options: BevelOptions,
): { mesh: Mesh; feature: BevelFeature } {
  const width = options.width;
  if (!Number.isFinite(width) || width <= 0) throw new Error(`bevel 宽度必须是正数，收到 ${width}`);
  const segments = options.segments ?? 1;
  if (!Number.isInteger(segments) || segments < 1) {
    throw new Error(`bevel 分段数必须是 ≥ 1 的整数，收到 ${segments}`);
  }
  const minAngle = options.minAngleDeg ?? 1;

  const work = cloneMesh(mesh);
  const topo = buildTopology(work);
  const tol = lengthTol(work);

  const selected = selectEdges(work, topo, spec).filter((e) => {
    const edge = topo.edges[e];
    if (edge.faces.length !== 2) return false;
    const d = edgeDihedral(work, topo, e);
    return d.angleDeg >= minAngle && !d.flat;
  });
  if (selected.length === 0) {
    throw new Error('bevel：选择器没有选中可倒角的边（共面边与非流形边会被跳过）');
  }
  const groupOf = planeGroupIds(work, tol);
  const groupFaces = new Map<number, number[]>();
  for (let f = 0; f < work.faces.length; f++) {
    const g = groupOf[f];
    const list = groupFaces.get(g) ?? [];
    list.push(f);
    groupFaces.set(g, list);
  }

  // 只有跨平面组的边才是真正的棱；组内边是共面边，不倒角
  const sel = new Set<number>();
  for (const e of selected) {
    const [fa, fb] = topo.edges[e].faces;
    if (groupOf[fa] !== groupOf[fb]) sel.add(e);
  }
  if (sel.size === 0) {
    throw new Error('bevel：选择器没有选中跨平面的棱（共面边与非流形边会被跳过）');
  }

  // (平面组, 顶点) → 该顶点上属于组边界的选中边
  const groupVertexEdges = new Map<string, number[]>();
  for (const e of sel) {
    const edge = topo.edges[e];
    const groups = new Set([groupOf[edge.faces[0]], groupOf[edge.faces[1]]]);
    for (const g of groups) {
      for (const v of [edge.a, edge.b]) {
        const key = `${g}:${v}`;
        const list = groupVertexEdges.get(key) ?? [];
        if (!list.includes(e)) list.push(e);
        groupVertexEdges.set(key, list);
      }
    }
  }

  const newVertex = new Map<string, number>();
  for (const [key, edges] of groupVertexEdges) {
    const sep = key.indexOf(':');
    const g = Number(key.slice(0, sep));
    const v = Number(key.slice(sep + 1));
    const dirs = edges.map((e) => groupInwardDir(work, topo, groupOf, g, e));
    let offset: Vec3;
    if (dirs.length === 1) {
      offset = scale(dirs[0], width);
    } else if (dirs.length === 2) {
      const dd = dot(dirs[0], dirs[1]);
      if (dd < -0.999) offset = scale(dirs[0], width);
      else offset = scale(add(dirs[0], dirs[1]), width / Math.max(0.1, 1 + dd));
    } else {
      throw new Error('bevel：同一平面上有顶点连接了 3 条以上被选中的棱，暂不支持');
    }
    const moved = add(vertex(work, v), offset);
    if (!pointInGroupFaces(work, groupFaces.get(g)!, moved, tol)) {
      throw new Error(`bevel 宽度 ${width} 超过相邻面尺寸（偏移点落到了面外）`);
    }
    newVertex.set(key, addVertex(work, moved));
  }

  const rebuilt = emptyMesh();
  rebuilt.positions = work.positions.slice();
  for (let f = 0; f < work.faces.length; f++) {
    const g = groupOf[f];
    const mapped = work.faces[f].map((v) => newVertex.get(`${g}:${v}`) ?? v);
    addFace(rebuilt, mapped, work.tags[f]);
  }

  for (const e of sel) {
    const edge = topo.edges[e];
    const [fa, fb] = edge.faces;
    const ga = groupOf[fa];
    const gb = groupOf[fb];
    const p = edge.a;
    const q = edge.b;
    const pA = newVertex.get(`${ga}:${p}`);
    const qA = newVertex.get(`${ga}:${q}`);
    const pB = newVertex.get(`${gb}:${p}`);
    const qB = newVertex.get(`${gb}:${q}`);
    if (pA === undefined || qA === undefined || pB === undefined || qB === undefined) {
      throw new Error('bevel：内部错误，被选棱缺少偏移顶点');
    }
    const outward = add(faceNormal(work, fa), faceNormal(work, fb));

    if (segments === 1) {
      const quad = [pA, qA, qB, pB];
      addFace(rebuilt, orientQuad(rebuilt, quad, outward), 'bevel');
      continue;
    }

    // 圆角：沿边在两端各取一段圆弧（圆心 = 两邻面内偏平面的交点）
    const dA = groupInwardDir(work, topo, groupOf, ga, e);
    const dB = groupInwardDir(work, topo, groupOf, gb, e);
    const k = width / Math.max(0.1, 1 + dot(dA, dB));
    const cp = addScaled(vertex(work, p), add(dA, dB), k);
    const cq = addScaled(vertex(work, q), add(dA, dB), k);
    const pA3 = vertex(work, pA);
    const pB3 = vertex(work, pB);
    const qA3 = vertex(work, qA);
    const qB3 = vertex(work, qB);
    let flip = false;
    for (let s = 0; s < segments; s++) {
      const t0 = s / segments;
      const t1 = (s + 1) / segments;
      const quad = [
        arcPoint(pA3, pB3, cp, t0),
        arcPoint(qA3, qB3, cq, t0),
        arcPoint(qA3, qB3, cq, t1),
        arcPoint(pA3, pB3, cp, t1),
      ].map((pt) => addVertex(rebuilt, pt));
      if (s === 0) {
        const nrm = quadNormal(rebuilt, quad);
        flip = dot(nrm, outward) < 0;
      }
      addFace(rebuilt, flip ? quad.slice().reverse() : quad, 'bevel');
    }
  }

  const welded = weldVertices(rebuilt, tol);
  const { mesh: closed } = fillBoundaryLoops(welded);
  assertWatertight(closed, 'bevel');
  return {
    mesh: closed,
    feature: { kind: 'bevel', width, segments, edgeCount: sel.size },
  };
}

function quadNormal(mesh: Mesh, quad: readonly number[]): Vec3 {
  const pts = quad.map((i) => vertex(mesh, i));
  const n: number[] = [0, 0, 0];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    n[0] += (p[1] - q[1]) * (p[2] + q[2]);
    n[1] += (p[2] - q[2]) * (p[0] + q[0]);
    n[2] += (p[0] - q[0]) * (p[1] + q[1]);
  }
  return n as unknown as Vec3;
}

function orientQuad(mesh: Mesh, quad: number[], outward: Vec3): number[] {
  return dot(quadNormal(mesh, quad), outward) < 0 ? quad.slice().reverse() : quad;
}

// ───────────────────────── shell ─────────────────────────

/**
 * 抽壳：沿顶点法向内偏得到内腔。
 *
 * 不给 open 选择器时得到「封闭空腔」（两个闭合分量，体积 = 外 − 内）；
 * 给了 open 选择器时把该面组从内外表面同时去掉，并缝合口沿，得到真正的开口薄壁件。
 *
 * 已知近似：顶点法向内偏是朴素偏移，对凹角多的零件内腔可能自交；
 * 这里只做厚度上限校验（厚度必须小于最小尺寸的一半），不保证任意形状都成立。
 */
export function shell(
  mesh: Mesh,
  thickness: number,
  open?: SelectorSpec,
): { mesh: Mesh; feature: ShellFeature } {
  if (!Number.isFinite(thickness) || thickness <= 0) {
    throw new Error(`shell 厚度必须是正数，收到 ${thickness}`);
  }
  const topo = buildTopology(mesh);
  const tol = lengthTol(mesh);
  const bb = boundingBox(mesh);
  const minDim = Math.min(bb.size[0], bb.size[1], bb.size[2]);
  if (thickness * 2 >= minDim - tol) {
    throw new Error(`shell 厚度 ${thickness} 超过零件最小尺寸的一半（${minDim / 2}），内腔会自交`);
  }

  const count = vertexCount(mesh);
  const innerPositions: number[] = [];
  for (let v = 0; v < count; v++) {
    const p = vertex(mesh, v);
    // ★ 内偏点 = 相邻各面「向内平移 t 后的平面」的最小二乘交点。
    //   早期用「顶点法向 × t」是错的：盒子角点法向是 (1,1,1)/√3，
    //   实际每个分量只移动了 t/√3，内腔比预期大得多（实测 4×4×4 抽 0.5 得 40.1 而非 27）。
    //   加上 Tikhonov 项（偏好尽量少移动）后，共面区域的分量保持不动，
    //   平面内偏仍然精确。
    const A: number[] = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    const b: number[] = [0, 0, 0];
    let used = 0;
    for (const f of topo.vertexFaces[v]) {
      const n = faceNormal(mesh, f);
      if (len(n) === 0) continue;
      const target = dot(n, faceCentroid(mesh, f)) - thickness;
      for (let i = 0; i < 3; i++) {
        b[i] += n[i] * target;
        for (let j = 0; j < 3; j++) A[i * 3 + j] += n[i] * n[j];
      }
      used++;
    }
    if (used === 0) {
      innerPositions.push(p[0], p[1], p[2]);
      continue;
    }
    const eps = 1e-9 * Math.max(1, A[0] + A[4] + A[8]);
    for (let i = 0; i < 3; i++) {
      A[i * 3 + i] += eps;
      b[i] += eps * p[i];
    }
    const sol = solve3(A, b);
    if (!sol) {
      let acc: Vec3 = [0, 0, 0];
      for (const f of topo.vertexFaces[v]) acc = add(acc, scale(faceNormal(mesh, f), faceArea(mesh, f)));
      const q = addScaled(p, normalize(acc), -thickness);
      innerPositions.push(q[0], q[1], q[2]);
      continue;
    }
    innerPositions.push(sol[0], sol[1], sol[2]);
  }
  const inner: Mesh = {
    positions: innerPositions,
    faces: mesh.faces.map((f) => f.slice().reverse()),
    tags: mesh.tags.map((t) => (t ? `${t}-inner` : 'inner')),
  };

  if (!open) {
    const out = emptyMesh();
    appendMesh(out, mesh);
    appendMesh(out, inner);
    assertWatertight(out, 'shell');
    return { mesh: out, feature: { kind: 'shell', thickness, open: false } };
  }

  const openFaces = selectFaces(mesh, topo, open);
  if (openFaces.length === 0) throw new Error('shell：开口选择器没有选中任何面');
  const openSet = new Set(openFaces);
  const out = emptyMesh();
  out.positions = mesh.positions.concat(inner.positions);
  for (let f = 0; f < mesh.faces.length; f++) {
    if (openSet.has(f)) continue;
    addFace(out, mesh.faces[f], mesh.tags[f]);
  }
  for (let f = 0; f < inner.faces.length; f++) {
    if (openSet.has(f)) continue;
    addFace(out, inner.faces[f].map((i) => i + count), inner.tags[f]);
  }
  for (const f of openFaces) {
    const ring = mesh.faces[f];
    for (let k = 0; k < ring.length; k++) {
      const a = ring[k];
      const b = ring[(k + 1) % ring.length];
      addFace(out, [a, b, b + count, a + count], 'shell-rim');
    }
  }
  assertWatertight(out, 'shell');
  return { mesh: out, feature: { kind: 'shell', thickness, open: true } };
}
