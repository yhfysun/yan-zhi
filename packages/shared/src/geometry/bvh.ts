// ygeo · 自写 AABB 层次包围盒（零依赖）。
//
// 用途：射线求交（壁厚采样、隐藏线遮挡判定）与最近点查询（间隙 / 接触图）。
// 这里**不引入 three-mesh-bvh**：内核要能在 Node 与浏览器同跑且不新增建模依赖，
// 而内核规模的网格（数百到数千三角形）用自写 BVH 已经足够。
//
// 确定性：建树只依赖输入顺序与中位数划分，不含随机化。

import { type Vec3, sub, dot, cross, add, scale, EPS } from './vec';

export interface Tri3 {
  a: Vec3;
  b: Vec3;
  c: Vec3;
  /** 来源面索引（透传给调用方） */
  face: number;
}

interface BvhNode {
  min: Vec3;
  max: Vec3;
  /** 叶子：三角形下标区间；内部节点：-1 */
  left: number;
  right: number;
  start: number;
  end: number;
}

export interface RayHit {
  /** 射线参数 t（origin + dir * t） */
  t: number;
  point: Vec3;
  /** 命中三角形所在的面索引 */
  face: number;
  /** 命中三角形的几何法向量（未按射线方向翻转） */
  normal: Vec3;
}

export interface ClosestHit {
  distance: number;
  point: Vec3;
  face: number;
}

export class Bvh {
  private readonly tris: Tri3[];
  private readonly order: number[];
  private readonly nodes: BvhNode[] = [];

  constructor(tris: readonly Tri3[]) {
    this.tris = [...tris];
    this.order = this.tris.map((_, i) => i);
    if (this.tris.length > 0) this.build(0, this.tris.length);
  }

  get triangleCount(): number {
    return this.tris.length;
  }

  private boundsOf(start: number, end: number): { min: Vec3; max: Vec3 } {
    const min: number[] = [Infinity, Infinity, Infinity];
    const max: number[] = [-Infinity, -Infinity, -Infinity];
    for (let i = start; i < end; i++) {
      const t = this.tris[this.order[i]];
      for (const p of [t.a, t.b, t.c]) {
        for (let k = 0; k < 3; k++) {
          if (p[k] < min[k]) min[k] = p[k];
          if (p[k] > max[k]) max[k] = p[k];
        }
      }
    }
    return { min: min as unknown as Vec3, max: max as unknown as Vec3 };
  }

  /** 在 [start, end) 上建子树，返回节点下标 */
  private build(start: number, end: number): number {
    const { min, max } = this.boundsOf(start, end);
    const index = this.nodes.length;
    this.nodes.push({ min, max, left: -1, right: -1, start, end });
    const count = end - start;
    if (count <= 4) return index;

    const size = sub(max, min);
    const axis = size[0] >= size[1] && size[0] >= size[2] ? 0 : size[1] >= size[2] ? 1 : 2;
    const slice = this.order.slice(start, end);
    slice.sort((x, y) => {
      const cx = centroid(this.tris[x], axis);
      const cy = centroid(this.tris[y], axis);
      if (cx !== cy) return cx - cy;
      return x - y; // 稳定：同质心按下标
    });
    for (let i = 0; i < slice.length; i++) this.order[start + i] = slice[i];

    const mid = start + Math.floor(count / 2);
    const left = this.build(start, mid);
    const right = this.build(mid, end);
    this.nodes[index].left = left;
    this.nodes[index].right = right;
    return index;
  }

  /** 最近一次射线命中；dir 需为非零向量（内部不归一化，t 以 dir 为单位） */
  raycast(origin: Vec3, dir: Vec3, tMax = Infinity): RayHit | null {
    if (this.nodes.length === 0) return null;
    let best: RayHit | null = null;
    const stack: number[] = [0];
    while (stack.length > 0) {
      const n = this.nodes[stack.pop()!];
      const tEnter = rayBoxEnter(origin, dir, n.min, n.max);
      if (tEnter === null || tEnter > (best ? best.t : tMax)) continue;
      if (n.left < 0) {
        for (let i = n.start; i < n.end; i++) {
          const tri = this.tris[this.order[i]];
          const t = rayTriangle(origin, dir, tri.a, tri.b, tri.c);
          if (t === null) continue;
          if (t > tMax) continue;
          if (!best || t < best.t) {
            best = {
              t,
              point: add(origin, scale(dir, t)),
              face: tri.face,
              normal: cross(sub(tri.b, tri.a), sub(tri.c, tri.a)),
            };
          }
        }
      } else {
        stack.push(n.left, n.right);
      }
    }
    return best;
  }

  /** 任意方向射线是否被遮挡（隐藏线判定用；忽略 t < tMin 的自遮挡） */
  occluded(origin: Vec3, dir: Vec3, tMin = EPS): boolean {
    if (this.nodes.length === 0) return false;
    const stack: number[] = [0];
    while (stack.length > 0) {
      const n = this.nodes[stack.pop()!];
      const tEnter = rayBoxEnter(origin, dir, n.min, n.max);
      if (tEnter === null) continue;
      if (n.left < 0) {
        for (let i = n.start; i < n.end; i++) {
          const tri = this.tris[this.order[i]];
          const t = rayTriangle(origin, dir, tri.a, tri.b, tri.c);
          if (t !== null && t > tMin) return true;
        }
      } else {
        stack.push(n.left, n.right);
      }
    }
    return false;
  }

  /**
   * 两棵 BVH 的表面是否**真的相交**（三角形级）。
   *
   * ★ 为什么必须有：只靠「顶点是否落在对方内部」会漏掉**穿过式相交** ——
   *   圆柱穿过板心时，板的顶点全在圆柱外、圆柱的顶点全在板外，两道判定都看不见，
   *   接触图会把严重干涉报成 DISJOINT。
   *
   * ★ absTol 必须给：倒角会让顶点漂移几个 ulp（实测板底面 z = -6.000000000000005，
   *   筋顶面正好 -6），近共面的射线求交数值不稳，会把**面贴面**误判成刺穿。
   *
   * 做法：节点对 AABB 重叠遍历；叶子层用「一条边是否刺穿对方三角形」判定。
   * 端点贴在对方平面上（距离 ≤ absTol）算贴合，不算相交。
   */
  intersectsBvh(other: Bvh, absTol = 0): boolean {
    if (this.nodes.length === 0 || other.nodes.length === 0) return false;
    const stack: Array<[number, number]> = [[0, 0]];
    while (stack.length > 0) {
      const [ia, ib] = stack.pop()!;
      const na = this.nodes[ia];
      const nb = other.nodes[ib];
      if (!boxesOverlap(na.min, na.max, nb.min, nb.max)) continue;
      const aLeaf = na.left < 0;
      const bLeaf = nb.left < 0;
      if (aLeaf && bLeaf) {
        for (let i = na.start; i < na.end; i++) {
          const ta = this.tris[this.order[i]];
          for (let j = nb.start; j < nb.end; j++) {
            if (trianglesIntersect(ta, other.tris[other.order[j]], absTol)) return true;
          }
        }
      } else if (aLeaf) {
        stack.push([ia, nb.left], [ia, nb.right]);
      } else if (bLeaf) {
        stack.push([na.left, ib], [na.right, ib]);
      } else {
        stack.push(
          [na.left, nb.left], [na.left, nb.right],
          [na.right, nb.left], [na.right, nb.right],
        );
      }
    }
    return false;
  }

  /**
   * 射线穿过的三角形数量（奇偶法判内外用）。
   *
   * 已知近似：射线恰好穿过共享边或顶点时会重复计数。
   * 调用方应使用非轴对齐的「无理方向」来规避，本内核只在接触图判定里用它。
   */
  countHits(origin: Vec3, dir: Vec3): number {
    if (this.nodes.length === 0) return 0;
    let count = 0;
    const stack: number[] = [0];
    while (stack.length > 0) {
      const n = this.nodes[stack.pop()!];
      const tEnter = rayBoxEnter(origin, dir, n.min, n.max);
      if (tEnter === null) continue;
      if (n.left < 0) {
        for (let i = n.start; i < n.end; i++) {
          const tri = this.tris[this.order[i]];
          const t = rayTriangle(origin, dir, tri.a, tri.b, tri.c);
          if (t !== null && t > EPS) count++;
        }
      } else {
        stack.push(n.left, n.right);
      }
    }
    return count;
  }

  /** 表面上离 p 最近的点（分支限界） */  closestPoint(p: Vec3): ClosestHit | null {
    if (this.nodes.length === 0) return null;
    let best: ClosestHit | null = null;
    const stack: number[] = [0];
    while (stack.length > 0) {
      const n = this.nodes[stack.pop()!];
      const dBox = boxDistance(p, n.min, n.max);
      if (best && dBox >= best.distance) continue;
      if (n.left < 0) {
        for (let i = n.start; i < n.end; i++) {
          const tri = this.tris[this.order[i]];
          const q = closestPointOnTriangle(p, tri.a, tri.b, tri.c);
          const d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
          if (!best || d < best.distance) best = { distance: d, point: q, face: tri.face };
        }
      } else {
        stack.push(n.left, n.right);
      }
    }
    return best;
  }
}

function boxesOverlap(aMin: Vec3, aMax: Vec3, bMin: Vec3, bMax: Vec3): boolean {
  for (let k = 0; k < 3; k++) {
    if (aMax[k] < bMin[k] || bMax[k] < aMin[k]) return false;
  }
  return true;
}

/**
 * 线段 p→q 是否**刺穿**三角形 t。
 *
 * ★ 两道容差缺一不可（都是实测踩出来的）：
 *   ① 端点贴在三角形平面上（|d| ≤ absTol）→ **贴合**，不是刺穿。
 *      倒角会让顶点漂移几个 ulp，近共面的射线求交数值不稳。
 *   ② 命中点必须**严格在三角形内部**（重心坐标留 margin）——
 *      板的边正好落在筋三角形的顶边上（z = -6）时，闭区间判定会把它算成刺穿。
 */
function segmentHitsTriangle(p: Vec3, q: Vec3, t: Tri3, absTol: number): boolean {
  const n = cross(sub(t.b, t.a), sub(t.c, t.a));
  const nLen = Math.hypot(n[0], n[1], n[2]);
  if (nLen < 1e-18) return false;
  const d1 = dot(n, sub(p, t.a)) / nLen;
  const d2 = dot(n, sub(q, t.a)) / nLen;
  // 端点贴在平面上 → 贴合，不算刺穿
  if (Math.abs(d1) <= absTol || Math.abs(d2) <= absTol) return false;
  // 两端同侧 → 根本不穿过这个平面
  if (d1 * d2 > 0) return false;

  const dir = sub(q, p);
  const e1 = sub(t.b, t.a);
  const e2 = sub(t.c, t.a);
  const pv = cross(dir, e2);
  const det = dot(e1, pv);
  if (Math.abs(det) < 1e-18) return false;
  const inv = 1 / det;
  const tv = sub(p, t.a);
  const u = dot(tv, pv) * inv;
  const qv = cross(tv, e1);
  const v = dot(dir, qv) * inv;
  const hit = dot(e2, qv) * inv;
  if (hit <= 0 || hit >= 1) return false;
  // ★ 命中点必须严格在内部：贴边 / 贴顶点算贴合
  const margin = 1e-9;
  return u > margin && v > margin && u + v < 1 - margin;
}

/** 两三角形是否相交（任一条边刺穿对方即相交） */
export function trianglesIntersect(a: Tri3, b: Tri3, absTol = 0): boolean {
  return segmentHitsTriangle(a.a, a.b, b, absTol)
    || segmentHitsTriangle(a.b, a.c, b, absTol)
    || segmentHitsTriangle(a.c, a.a, b, absTol)
    || segmentHitsTriangle(b.a, b.b, a, absTol)
    || segmentHitsTriangle(b.b, b.c, a, absTol)
    || segmentHitsTriangle(b.c, b.a, a, absTol);
}

function centroid(t: Tri3, axis: number): number {
  return (t.a[axis] + t.b[axis] + t.c[axis]) / 3;
}

function rayBoxEnter(origin: Vec3, dir: Vec3, min: Vec3, max: Vec3): number | null {
  let tMin = -Infinity;
  let tMax = Infinity;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(dir[k]) < EPS) {
      if (origin[k] < min[k] || origin[k] > max[k]) return null;
      continue;
    }
    const inv = 1 / dir[k];
    let t1 = (min[k] - origin[k]) * inv;
    let t2 = (max[k] - origin[k]) * inv;
    if (t1 > t2) { const s = t1; t1 = t2; t2 = s; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }
  if (tMax < 0) return null;
  return Math.max(tMin, 0);
}

/** Möller–Trumbore；返回 t 或 null（不接受背面剔除，壁厚采样要双向） */
export function rayTriangle(
  origin: Vec3,
  dir: Vec3,
  a: Vec3,
  b: Vec3,
  c: Vec3,
): number | null {
  const e1 = sub(b, a);
  const e2 = sub(c, a);
  const p = cross(dir, e2);
  const det = dot(e1, p);
  if (Math.abs(det) < 1e-14) return null;
  const inv = 1 / det;
  const tv = sub(origin, a);
  const u = dot(tv, p) * inv;
  if (u < -1e-12 || u > 1 + 1e-12) return null;
  const q = cross(tv, e1);
  const v = dot(dir, q) * inv;
  if (v < -1e-12 || u + v > 1 + 1e-12) return null;
  const t = dot(e2, q) * inv;
  return t >= 0 ? t : null;
}

function boxDistance(p: Vec3, min: Vec3, max: Vec3): number {
  let d = 0;
  for (let k = 0; k < 3; k++) {
    const over = p[k] < min[k] ? min[k] - p[k] : p[k] > max[k] ? p[k] - max[k] : 0;
    d += over * over;
  }
  return Math.sqrt(d);
}

/** 点到三角形的最近点（Ericson, Real-Time Collision Detection 5.1.5） */
export function closestPointOnTriangle(p: Vec3, a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const ab = sub(b, a);
  const ac = sub(c, a);
  const ap = sub(p, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;

  const bp = sub(p, b);
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return add(a, scale(ab, v));
  }

  const cp = sub(p, c);
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return add(a, scale(ac, w));
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return add(b, scale(sub(c, b), w));
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return add(add(a, scale(ab, v)), scale(ac, w));
}
