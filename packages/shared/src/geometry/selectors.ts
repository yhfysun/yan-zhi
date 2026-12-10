// ygeo · 语义选择器。
//
// 硬约束 3：选择器判据只能基于**法向量、拓扑与空间关系**，绝不暴露顶点或面的编号。
// 这样脚本在变换、阵列、抽壳之后依然有效，模型也不需要记住「第 37 号面」。
//
// 约定：
//   · top / bottom / sides 是**面**选择器；
//   · vertical / top_rim / bottom_rim / outer_rim / edges_by_angle 是**边**选择器；
//   · faces_by_normal / within_box 是**面**选择器。
// 顶层多级零件的 top 只取「最高的那个 +z 面组」，避免把台阶上每一级都选中。
//
// 环（rim）一律按**面组的边界环**算，而不是「面组的所有边」：
// 带孔面会被三角化，内部对角线不是边界；把它们算进 top_rim 会让倒角去处理共面边。
//   · top_rim    = 顶面组的全部边界边（外轮廓 + 孔口）
//   · outer_rim  = 顶面组里**面积最大的那个边界环**（只有外轮廓，不含孔口）

import {
  type Mesh,
  type Topology,
  boundingBox,
  edgeKey,
  faceCentroid,
  faceNormal,
  vertex,
} from './mesh';
import { type Vec3, dot, normalize, sub, add, scale, len } from './vec';

export type SelectorSpec =
  | { kind: 'top' }
  | { kind: 'bottom' }
  | { kind: 'sides' }
  | { kind: 'vertical' }
  | { kind: 'top_rim' }
  | { kind: 'bottom_rim' }
  | { kind: 'outer_rim' }
  | { kind: 'faces_by_normal'; normal: Vec3; toleranceDeg?: number }
  | { kind: 'edges_by_angle'; minDeg: number; maxDeg?: number }
  | { kind: 'within_box'; min: Vec3; max: Vec3 };

/** 选择器是面选择器还是边选择器 */
export function selectorTarget(spec: SelectorSpec): 'face' | 'edge' {
  switch (spec.kind) {
    case 'top':
    case 'bottom':
    case 'sides':
    case 'faces_by_normal':
    case 'within_box':
      return 'face';
    default:
      return 'edge';
  }
}

/** DSL 里允许直接写的选择器名（无参） */
export const SIMPLE_SELECTORS = [
  'top',
  'bottom',
  'sides',
  'vertical',
  'top_rim',
  'bottom_rim',
  'outer_rim',
] as const;

export type SimpleSelectorName = typeof SIMPLE_SELECTORS[number];

export function simpleSelector(name: string): SelectorSpec | null {
  switch (name) {
    case 'top': return { kind: 'top' };
    case 'bottom': return { kind: 'bottom' };
    case 'sides': return { kind: 'sides' };
    case 'vertical': return { kind: 'vertical' };
    case 'top_rim': return { kind: 'top_rim' };
    case 'bottom_rim': return { kind: 'bottom_rim' };
    case 'outer_rim': return { kind: 'outer_rim' };
    default: return null;
  }
}

const DEFAULT_NORMAL_TOLERANCE_DEG = 1;

function cosOfDeg(deg: number): number {
  return Math.cos((deg * Math.PI) / 180);
}

function lengthTolerance(mesh: Mesh): number {
  const bb = boundingBox(mesh);
  const maxDim = Math.max(bb.size[0], bb.size[1], bb.size[2]);
  return Math.max(1e-9, maxDim * 1e-7);
}

function directionMatches(n: Vec3, target: Vec3, cos: number): boolean {
  if (len(n) === 0 || len(target) === 0) return false;
  return dot(n, normalize(target)) >= cos;
}

export function selectFaces(
  mesh: Mesh,
  topo: Topology,
  spec: SelectorSpec,
): number[] {
  const cos = cosOfDeg(DEFAULT_NORMAL_TOLERANCE_DEG);
  const tol = lengthTolerance(mesh);
  const out: number[] = [];
  const normals: Vec3[] = [];
  const centroids: Vec3[] = [];
  for (let f = 0; f < mesh.faces.length; f++) {
    normals.push(faceNormal(mesh, f));
    centroids.push(faceCentroid(mesh, f));
  }

  switch (spec.kind) {
    case 'top':
    case 'bottom': {
      const dir: Vec3 = spec.kind === 'top' ? [0, 0, 1] : [0, 0, -1];
      const candidates: number[] = [];
      for (let f = 0; f < normals.length; f++) {
        if (directionMatches(normals[f], dir, cos)) candidates.push(f);
      }
      if (candidates.length === 0) return [];
      // 只保留最外层那一组（台阶零件不会把每一级都选进来）
      const zOf = (f: number): number => centroids[f][2];
      const extreme = spec.kind === 'top'
        ? Math.max(...candidates.map(zOf))
        : Math.min(...candidates.map(zOf));
      for (const f of candidates) if (Math.abs(zOf(f) - extreme) <= tol) out.push(f);
      return out.sort((a, b) => a - b);
    }
    case 'sides': {
      for (let f = 0; f < normals.length; f++) {
        if (len(normals[f]) === 0) continue;
        if (Math.abs(normals[f][2]) <= cos) out.push(f);
      }
      return out.sort((a, b) => a - b);
    }
    case 'faces_by_normal': {
      const c = cosOfDeg(spec.toleranceDeg ?? DEFAULT_NORMAL_TOLERANCE_DEG);
      for (let f = 0; f < normals.length; f++) {
        if (directionMatches(normals[f], spec.normal, c)) out.push(f);
      }
      return out.sort((a, b) => a - b);
    }
    case 'within_box': {
      for (let f = 0; f < centroids.length; f++) {
        const c = centroids[f];
        if (c[0] < spec.min[0] - tol || c[0] > spec.max[0] + tol) continue;
        if (c[1] < spec.min[1] - tol || c[1] > spec.max[1] + tol) continue;
        if (c[2] < spec.min[2] - tol || c[2] > spec.max[2] + tol) continue;
        out.push(f);
      }
      return out.sort((a, b) => a - b);
    }
    default:
      throw new Error(`选择器 ${spec.kind} 是边选择器，不能用于选面`);
  }
}

export interface Dihedral {
  /** 两个邻面法向量的夹角（0 = 共面，180 = 对折） */
  angleDeg: number;
  convex: boolean;
  concave: boolean;
  flat: boolean;
}

export function edgeDihedral(mesh: Mesh, topo: Topology, edgeIndex: number): Dihedral {
  const edge = topo.edges[edgeIndex];
  if (edge.faces.length !== 2) {
    return { angleDeg: 180, convex: false, concave: false, flat: false };
  }
  const [fa, fb] = edge.faces;
  const na = faceNormal(mesh, fa);
  const nb = faceNormal(mesh, fb);
  const c = Math.max(-1, Math.min(1, dot(na, nb)));
  const angleDeg = (Math.acos(c) * 180) / Math.PI;
  const mid = scale(add(vertex(mesh, edge.a), vertex(mesh, edge.b)), 0.5);
  const tol = lengthTolerance(mesh);
  const da = dot(na, sub(faceCentroid(mesh, fb), mid));
  const db = dot(nb, sub(faceCentroid(mesh, fa), mid));
  const convex = da < -tol && db < -tol;
  const concave = da > tol && db > tol;
  return { angleDeg, convex, concave, flat: !convex && !concave };
}

function loopEdges(mesh: Mesh, topo: Topology, loop: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    if (a === b) continue;
    const e = topo.edgeIndex.get(edgeKey(a, b));
    if (e !== undefined) out.push(e);
  }
  return out.sort((x, y) => x - y);
}

/** 面组的全部边界边（外轮廓 + 孔口） */
function boundaryEdgesOf(mesh: Mesh, topo: Topology, faces: readonly number[]): number[] {
  const set = new Set<number>();
  for (const loop of boundaryLoops(mesh, topo, faces)) {
    for (const e of loopEdges(mesh, topo, loop)) set.add(e);
  }
  return [...set].sort((x, y) => x - y);
}

/**
 * 面组的边界环（顶点环）。
 * 判据：边在面组内只出现一次（内部边会出现两次），且该边本身是流形边。
 * 环的方向沿用面组内那个面的遍历方向 —— 因此外轮廓与 n 同向、孔口反向。
 */
export function boundaryLoops(
  mesh: Mesh,
  topo: Topology,
  faces: readonly number[],
): number[][] {
  const inSet = new Set(faces);
  const next = new Map<number, number>();
  for (const f of faces) {
    const idx = mesh.faces[f];
    for (let k = 0; k < idx.length; k++) {
      const a = idx[k];
      const b = idx[(k + 1) % idx.length];
      if (a === b) continue;
      const e = topo.edgeIndex.get(edgeKey(a, b));
      if (e === undefined) continue;
      const edge = topo.edges[e];
      if (edge.faces.length !== 2) {
        throw new Error('面组边界含非流形边，无法确定环（请先检查零件拓扑）');
      }
      const inside = edge.faces.filter((x) => inSet.has(x)).length;
      if (inside !== 1) continue;
      if (next.has(a)) {
        throw new Error('面组边界在顶点处出现分叉（两处出口），无法确定环');
      }
      next.set(a, b);
    }
  }
  const loops: number[][] = [];
  const visited = new Set<number>();
  for (const start of next.keys()) {
    if (visited.has(start)) continue;
    const loop: number[] = [];
    let cur: number | undefined = start;
    while (cur !== undefined && !visited.has(cur)) {
      visited.add(cur);
      loop.push(cur);
      cur = next.get(cur);
    }
    if (cur !== start) throw new Error('面组边界没有闭合，零件拓扑不完整');
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

/** 环在给定平面基下的有符号面积（外轮廓为正，孔为负） */
export function loopSignedArea(
  mesh: Mesh,
  loop: readonly number[],
  origin: Vec3,
  u: Vec3,
  v: Vec3,
): number {
  let s = 0;
  for (let i = 0; i < loop.length; i++) {
    const p = vertex(mesh, loop[i]);
    const q = vertex(mesh, loop[(i + 1) % loop.length]);
    const px = dot(sub(p, origin), u);
    const py = dot(sub(p, origin), v);
    const qx = dot(sub(q, origin), u);
    const qy = dot(sub(q, origin), v);
    s += px * qy - qx * py;
  }
  return s / 2;
}

function largestLoop(mesh: Mesh, loops: readonly number[][]): number[] {
  if (loops.length === 0) return [];
  const bb = boundingBox(mesh);
  const maxDim = Math.max(bb.size[0], bb.size[1], bb.size[2], 1);
  // 用包围盒主轴做近似基：只用来比大小，不需要精确面积
  let best = loops[0];
  let bestArea = -Infinity;
  for (const loop of loops) {
    let s = 0;
    for (let i = 0; i < loop.length; i++) {
      const p = vertex(mesh, loop[i]);
      const q = vertex(mesh, loop[(i + 1) % loop.length]);
      s += p[0] * q[1] - q[0] * p[1] + p[1] * q[2] - q[1] * p[2] + p[2] * q[0] - q[2] * p[0];
    }
    const area = Math.abs(s);
    if (area > bestArea + maxDim * 1e-12) {
      bestArea = area;
      best = loop;
    }
  }
  return best;
}

export function selectEdges(
  mesh: Mesh,
  topo: Topology,
  spec: SelectorSpec,
): number[] {
  const out: number[] = [];
  switch (spec.kind) {
    case 'vertical': {
      const cos = cosOfDeg(DEFAULT_NORMAL_TOLERANCE_DEG);
      for (let e = 0; e < topo.edges.length; e++) {
        const edge = topo.edges[e];
        const d = normalize(sub(vertex(mesh, edge.b), vertex(mesh, edge.a)));
        if (len(d) === 0) continue;
        if (Math.abs(d[2]) >= cos) out.push(e);
      }
      return out;
    }
    case 'top_rim':
      return boundaryEdgesOf(mesh, topo, selectFaces(mesh, topo, { kind: 'top' }));
    case 'bottom_rim':
      return boundaryEdgesOf(mesh, topo, selectFaces(mesh, topo, { kind: 'bottom' }));
    case 'outer_rim': {
      const loops = boundaryLoops(mesh, topo, selectFaces(mesh, topo, { kind: 'top' }));
      return loopEdges(mesh, topo, largestLoop(mesh, loops));
    }
    case 'edges_by_angle': {
      const max = spec.maxDeg ?? 180;
      for (let e = 0; e < topo.edges.length; e++) {
        const d = edgeDihedral(mesh, topo, e);
        if (d.angleDeg >= spec.minDeg && d.angleDeg <= max) out.push(e);
      }
      return out;
    }
    default:
      throw new Error(`选择器 ${spec.kind} 是面选择器，不能用于选边`);
  }
}

/** 按规格统一分派（工具层与 DSL 都走这里） */
export function select(
  mesh: Mesh,
  topo: Topology,
  spec: SelectorSpec,
): { faces: number[]; edges: number[] } {
  return selectorTarget(spec) === 'face'
    ? { faces: selectFaces(mesh, topo, spec), edges: [] }
    : { faces: [], edges: selectEdges(mesh, topo, spec) };
}
