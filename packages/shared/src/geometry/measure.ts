// ygeo · 几何事实测量与截面。
//
// 这里产出的全部是**几何事实**：尺寸、体积、拓扑、壁厚、截面、间隙。
// 不含公差、工艺、可制造性或结构复核结论 —— 产物一律带 geometryOnly 标记。

import {
  type BoundingBox,
  type ManifoldReport,
  type Mesh,
  analyzeManifold,
  boundingBox,
  buildTopology,
  faceCentroid,
  faceNormal,
  signedVolume,
  surfaceArea,
  vertex,
  vertexCount,
  volumeCentroid,
} from './mesh';
import { type Vec2, type Vec3, addScaled, cross, dot, normalize, scale, sub } from './vec';
import { Bvh } from './bvh';
import { buildBvh, meshTriangles } from './features';

export interface WallThicknessStats {
  /** 最小壁厚 */
  min: number;
  /** 1% 分位（剔除个别退化采样） */
  p01: number;
  /** 中位数 */
  median: number;
  /** 有效采样数 */
  samples: number;
}

/**
 * 壁厚采样：从每个面沿内法线打射线，取最近命中距离。
 *
 * 已知近似：只在面质心处采样，薄壁局部特征可能被漏掉；
 * 开口曲面（无背面）上的面不产生采样。
 */
export function wallThickness(mesh: Mesh): WallThicknessStats {
  const bvh = buildBvh(mesh);
  const values: number[] = [];
  for (let f = 0; f < mesh.faces.length; f++) {
    const n = faceNormal(mesh, f);
    if (n[0] === 0 && n[1] === 0 && n[2] === 0) continue;
    const origin = addScaled(faceCentroid(mesh, f), n, -1e-9);
    const hit = bvh.raycast(origin, scale(n, -1));
    if (!hit || hit.face === f) continue;
    if (hit.t <= 1e-12) continue;
    values.push(hit.t);
  }
  if (values.length === 0) return { min: 0, p01: 0, median: 0, samples: 0 };
  values.sort((a, b) => a - b);
  const pick = (q: number): number => values[Math.min(values.length - 1, Math.max(0, Math.floor(q * values.length)))];
  return {
    min: values[0],
    p01: pick(0.01),
    median: pick(0.5),
    samples: values.length,
  };
}

export interface PartMeasures {
  boundingBox: BoundingBox;
  volume: number;
  surfaceArea: number;
  centroid: Vec3;
  manifold: ManifoldReport;
  wallThickness: WallThicknessStats;
}

export function measurePart(mesh: Mesh): PartMeasures {
  return {
    boundingBox: boundingBox(mesh),
    volume: signedVolume(mesh),
    surfaceArea: surfaceArea(mesh),
    centroid: volumeCentroid(mesh),
    manifold: analyzeManifold(mesh),
    wallThickness: wallThickness(mesh),
  };
}

// ───────────────────────── 截面 ─────────────────────────

export interface SectionResult {
  /** 截面环（2D，x/y 平面） */
  loops: Vec2[][];
  /** 净面积（外环为正、孔为负） */
  area: number;
  /** 环数量 */
  loopCount: number;
}

function quantKey(p: Vec2, tol: number): string {
  return `${Math.round(p[0] / tol)}_${Math.round(p[1] / tol)}`;
}

/**
 * 用平面 z = z0 剖切零件，得到截面环与净面积。
 *
 * 线段方向按 d = cross(m, n) 定向（m = 平面法向，n = 面外法线），
 * 这样外轮廓逆时针、孔顺时针，直接求和就是净面积。
 */
export function section(mesh: Mesh, z0: number): SectionResult {
  const tris = meshTriangles(mesh);
  const bb = boundingBox(mesh);
  const tol = Math.max(1e-9, Math.max(bb.size[0], bb.size[1], bb.size[2]) * 1e-7);
  const m: Vec3 = [0, 0, 1];

  interface Seg { p: Vec2; q: Vec2 }
  const segs: Seg[] = [];
  for (const t of tris) {
    const pts = [t.a, t.b, t.c];
    const hits: Vec3[] = [];
    for (let i = 0; i < 3; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % 3];
      const dp = p[2] - z0;
      const dq = q[2] - z0;
      if ((dp > 0) === (dq > 0)) continue;
      if (Math.abs(dp - dq) < 1e-18) continue;
      const s = dp / (dp - dq);
      hits.push([p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s, z0]);
    }
    if (hits.length !== 2) continue;
    const n = normalize(cross(sub(t.b, t.a), sub(t.c, t.a)));
    const dir = cross(m, n);
    let p = hits[0];
    let q = hits[1];
    if (dot(sub(q, p), dir) < 0) { const tmp = p; p = q; q = tmp; }
    segs.push({ p: [p[0], p[1]], q: [q[0], q[1]] });
  }

  // 按端点把线段串成环。
  // ★ 查找必须查 27 邻格：只查自己那一格时，相距 < tol 的两点可能被量化边界分到不同格，
  //   导致断链 —— 而断链后的未闭合折线仍会被 push 进 loops 并参与面积求和（静默算错）。
  const startMap = new Map<string, number[]>();
  segs.forEach((s, i) => {
    const key = quantKey(s.p, tol);
    const list = startMap.get(key) ?? [];
    list.push(i);
    startMap.set(key, list);
  });
  const findStart = (p: Vec2): number[] => {
    const cx = Math.round(p[0] / tol);
    const cy = Math.round(p[1] / tol);
    const out: number[] = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = startMap.get(`${cx + dx}_${cy + dy}`);
        if (list) out.push(...list);
      }
    }
    return out;
  };

  const used = new Set<number>();
  const loops: Vec2[][] = [];
  for (let i = 0; i < segs.length; i++) {
    if (used.has(i)) continue;
    const loop: Vec2[] = [];
    const first = segs[i];
    let cur = i;
    let guard = 0;
    let closed = false;
    while (!used.has(cur) && guard++ <= segs.length) {
      used.add(cur);
      loop.push(segs[cur].p);
      const candidates = findStart(segs[cur].q);
      // 回到起点即闭合
      if (candidates.some((x) => x === i && loop.length >= 3)) { closed = true; break; }
      const candidate = candidates.find((x) => !used.has(x));
      if (candidate === undefined) break;
      cur = candidate;
    }
    if (!closed) {
      throw new Error(
        `截面环未闭合（起点 ${first.p.map((v) => v.toFixed(3)).join(', ')}）；零件拓扑可能不完整`,
      );
    }
    if (loop.length >= 3) loops.push(loop);
  }

  let area = 0;
  for (const loop of loops) {
    let s = 0;
    for (let k = 0; k < loop.length; k++) {
      const p = loop[k];
      const q = loop[(k + 1) % loop.length];
      s += p[0] * q[1] - q[0] * p[1];
    }
    area += s / 2;
  }
  return { loops, area, loopCount: loops.length };
}

// ───────────────────────── 间隙 ─────────────────────────

/**
 * 两个零件表面之间的最小距离（采样估计）。
 *
 * 采样点 = 双方的三角形顶点 + 质心。已知近似：极窄的面对面对穿可能被漏掉，
 * 因此接触图另外用「顶点是否落在对方内部」补一道判定。
 */
export function clearance(a: Mesh, b: Mesh): number {
  const bvhA = buildBvh(a);
  const bvhB = buildBvh(b);
  // ★ 表面真的相交时真实距离是 0；只靠采样会量出「11.33」那种假值
  //   （圆柱穿过板心时，两边顶点都在对方之外）。
  //   容差取双方包围盒主尺寸的 1e-6：倒角带来的 ulp 级漂移算贴合，不算刺穿。
  const bbA = boundingBox(a);
  const bbB = boundingBox(b);
  const maxDim = Math.max(
    bbA.size[0], bbA.size[1], bbA.size[2],
    bbB.size[0], bbB.size[1], bbB.size[2],
  );
  if (bvhA.intersectsBvh(bvhB, Math.max(1e-9, maxDim * 1e-6))) return 0;
  let best = Infinity;
  const sample = (mesh: Mesh, bvh: Bvh): void => {
    for (const t of meshTriangles(mesh)) {
      const pts = [t.a, t.b, t.c, [
        (t.a[0] + t.b[0] + t.c[0]) / 3,
        (t.a[1] + t.b[1] + t.c[1]) / 3,
        (t.a[2] + t.b[2] + t.c[2]) / 3,
      ] as Vec3];
      for (const p of pts) {
        const hit = bvh.closestPoint(p);
        if (hit && hit.distance < best) best = hit.distance;
      }
    }
  };
  sample(a, bvhB);
  sample(b, bvhA);
  return best;
}

// ───────────────────────── 特征识别 ─────────────────────────

export interface PlaneFeature {
  normal: Vec3;
  offset: number;
  area: number;
  faceCount: number;
}

/** 识别共面面组（按法向量与平面偏移聚类） */
export function detectPlanes(mesh: Mesh): PlaneFeature[] {
  const tol = Math.max(1e-9, Math.max(...boundingBox(mesh).size) * 1e-7);
  const groups: PlaneFeature[] = [];
  for (let f = 0; f < mesh.faces.length; f++) {
    const n = faceNormal(mesh, f);
    if (n[0] === 0 && n[1] === 0 && n[2] === 0) continue;
    const off = dot(n, faceCentroid(mesh, f));
    const area = surfaceAreaOfFace(mesh, f);
    let found = groups.find(
      (g) => dot(g.normal, n) >= 0.999999 && Math.abs(g.offset - off) <= tol,
    );
    if (!found) {
      found = { normal: n, offset: off, area: 0, faceCount: 0 };
      groups.push(found);
    }
    found.area += area;
    found.faceCount += 1;
  }
  groups.sort((x, y) => y.area - x.area);
  return groups;
}

function surfaceAreaOfFace(mesh: Mesh, f: number): number {
  const idx = mesh.faces[f];
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < idx.length; i++) {
    const p = vertex(mesh, idx[i]);
    const q = vertex(mesh, idx[(i + 1) % idx.length]);
    nx += (p[1] - q[1]) * (p[2] + q[2]);
    ny += (p[2] - q[2]) * (p[0] + q[0]);
    nz += (p[0] - q[0]) * (p[1] + q[1]);
  }
  return Math.hypot(nx, ny, nz) / 2;
}

export interface SymmetryReport {
  x: boolean;
  y: boolean;
  z: boolean;
}

/** 判零件是否关于包围盒中心平面镜像对称（按顶点集合匹配） */
export function detectSymmetry(mesh: Mesh): SymmetryReport {
  const bb = boundingBox(mesh);
  const tol = Math.max(1e-9, Math.max(...bb.size) * 1e-6);
  const buckets = new Map<string, Vec3[]>();
  const key = (p: Vec3): string =>
    `${Math.round(p[0] / tol)}_${Math.round(p[1] / tol)}_${Math.round(p[2] / tol)}`;
  for (let i = 0; i < vertexCount(mesh); i++) {
    const p = vertex(mesh, i);
    const k = key(p);
    const list = buckets.get(k) ?? [];
    list.push(p);
    buckets.set(k, list);
  }
  const has = (p: Vec3): boolean => {
    const list = buckets.get(key(p));
    if (!list) return false;
    return list.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) <= tol);
  };
  const axisSymmetric = (k: number): boolean => {
    for (let i = 0; i < vertexCount(mesh); i++) {
      const p = vertex(mesh, i);
      const mirrored: number[] = [p[0], p[1], p[2]];
      mirrored[k] = 2 * bb.center[k] - p[k];
      if (!has(mirrored as unknown as Vec3)) return false;
    }
    return true;
  };
  return { x: axisSymmetric(0), y: axisSymmetric(1), z: axisSymmetric(2) };
}

/** 复用 buildTopology 的导出，供工具层按需取拓扑 */
export { buildTopology };
