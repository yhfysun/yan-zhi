// ygeo · 平面多边形三角化（带孔）。
//
// 只在内核**导出**时需要（GLB / STL / OBJ 要三角形），以及 `hole` 特征构造带孔面时使用。
// 体积、面积、蓝图都不依赖三角化（走 Newell 与边表），因此这里的实现只需
// 「对受控输入正确」而非通用 CAD 级稳健：
//   · 外环逆时针、孔顺时针（构造时统一规整）；
//   · 孔按最左点排序后逐个用 earcut 的桥接法缝进外环；
//   · 再做耳切（凸顶点 + 三角形内无其它顶点）。
// 输入不满足前置条件（孔越界、孔相交）时由 features.ts 在构造阶段拒绝，不会走到这里。

import type { Vec2 } from './vec';

function cross2(a: Vec2, b: Vec2, c: Vec2): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function signedArea(pts: readonly Vec2[], indices: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < indices.length; i++) {
    const p = pts[indices[i]];
    const q = pts[indices[(i + 1) % indices.length]];
    s += p[0] * q[1] - q[0] * p[1];
  }
  return s / 2;
}

function samePoint(a: Vec2, b: Vec2, eps = 1e-12): boolean {
  return Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps;
}

/** 点是否在三角形内（含边界） */
function pointInTriangle(p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean {
  const d1 = cross2(a, b, p);
  const d2 = cross2(b, c, p);
  const d3 = cross2(c, a, p);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

/** 严格在三角形内部（不含边界），用于耳切时排除共边顶点 */
function pointInTriangleStrict(p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean {
  const d1 = cross2(a, b, p);
  const d2 = cross2(b, c, p);
  const d3 = cross2(c, a, p);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  if (hasNeg && hasPos) return false;
  return d1 !== 0 && d2 !== 0 && d3 !== 0;
}

function onSegment(a: Vec2, p: Vec2, b: Vec2, eps = 1e-12): boolean {
  return p[0] >= Math.min(a[0], b[0]) - eps && p[0] <= Math.max(a[0], b[0]) + eps
    && p[1] >= Math.min(a[1], b[1]) - eps && p[1] <= Math.max(a[1], b[1]) + eps;
}

/** 两线段是否相交（含端点落在对方线段上的退化情形） */
function segmentsIntersect(p1: Vec2, p2: Vec2, p3: Vec2, p4: Vec2): boolean {
  const d1 = cross2(p3, p4, p1);
  const d2 = cross2(p3, p4, p2);
  const d3 = cross2(p1, p2, p3);
  const d4 = cross2(p1, p2, p4);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  if (d1 === 0 && onSegment(p3, p1, p4)) return true;
  if (d2 === 0 && onSegment(p3, p2, p4)) return true;
  if (d3 === 0 && onSegment(p1, p3, p2)) return true;
  if (d4 === 0 && onSegment(p1, p4, p2)) return true;
  return false;
}

/**
 * 找到把孔缝进外环的桥接顶点对。
 *
 * 做法：取孔的最左点 M，在「当前外环 + 本孔」的所有边里做**可见性测试**，
 * 按「未被占用优先 → 距离最近优先」选一个桥接外点。
 *
 * 为什么不用射线启发式：射线法在多个孔桥接到同一个外环顶点时会把桥接线
 * 拉到穿过另一个孔，产出自交多边形；耳切只能硬切，最后吐出重叠三角形
 * （实测 4 孔阵列出现 40 次强制切 + 2 条非流形边）。
 */
function findBridge(
  pts: readonly Vec2[],
  outer: readonly number[],
  hole: readonly number[],
  usedBridgePoints: ReadonlySet<number>,
): { outerPos: number; holePos: number } {
  let holePos = 0;
  for (let k = 1; k < hole.length; k++) {
    const p = pts[hole[k]];
    const q = pts[hole[holePos]];
    if (p[0] < q[0] || (p[0] === q[0] && p[1] < q[1])) holePos = k;
  }
  const M = pts[hole[holePos]];

  const blocked = (target: number): boolean => {
    const P = pts[target];
    for (let k = 0; k < outer.length; k++) {
      const a = outer[k];
      const b = outer[(k + 1) % outer.length];
      if (a === target || b === target || a === hole[holePos] || b === hole[holePos]) continue;
      if (segmentsIntersect(M, P, pts[a], pts[b])) return true;
    }
    for (let k = 0; k < hole.length; k++) {
      const a = hole[k];
      const b = hole[(k + 1) % hole.length];
      if (a === hole[holePos] || b === hole[holePos] || a === target || b === target) continue;
      if (segmentsIntersect(M, P, pts[a], pts[b])) return true;
    }
    return false;
  };

  const candidates: Array<{ idx: number; pos: number; d: number; used: boolean }> = [];
  for (let pos = 0; pos < outer.length; pos++) {
    const idx = outer[pos];
    if (idx === hole[holePos]) continue;
    const p = pts[idx];
    candidates.push({
      idx,
      pos,
      d: Math.hypot(p[0] - M[0], p[1] - M[1]),
      used: usedBridgePoints.has(idx),
    });
  }
  // 确定性排序：未占用优先 → 距离近优先 → 位置靠前优先
  candidates.sort((a, b) => {
    if (a.used !== b.used) return a.used ? 1 : -1;
    if (a.d !== b.d) return a.d - b.d;
    return a.pos - b.pos;
  });

  for (const c of candidates) {
    if (!blocked(c.idx)) return { outerPos: c.pos, holePos };
  }
  throw new Error('找不到不穿越边界的桥接点；请检查孔是否越界、相互重叠或贴边');
}

function spliceHole(
  outer: readonly number[],
  outerPos: number,
  hole: readonly number[],
  holePos: number,
): number[] {
  const seq: number[] = [];
  for (let k = 0; k <= hole.length; k++) seq.push(hole[(holePos + k) % hole.length]);
  // ★ 桥接必须让**外环桥点出现两次**（进去一次、出来一次）。
  //   早期漏了第二次，桥接边 outer[outerPos] → outer[outerPos+1] 断掉，
  //   三角化出来的面组会留下边界边，直接不水密。
  return [
    ...outer.slice(0, outerPos + 1),
    ...seq,
    outer[outerPos],
    ...outer.slice(outerPos + 1),
  ];
}

/**
 * 三角化带孔平面多边形。
 *
 * @param outer 外环顶点（2D）
 * @param holes 孔顶点环（2D），每个孔必须完全落在外环内且互不相交
 * @returns 三角形顶点索引（扁平三元组），索引指向 `[...outer, ...holes[0], ...holes[1], ...]`
 */
export function triangulatePolygon(
  outer: readonly Vec2[],
  holes: readonly (readonly Vec2[])[] = [],
): number[] {
  const pts: Vec2[] = [...outer];
  const ranges: Array<{ start: number; end: number }> = [];
  for (const h of holes) {
    ranges.push({ start: pts.length, end: pts.length + h.length });
    for (const p of h) pts.push(p);
  }
  if (pts.length < 3) return [];

  let list: number[] = Array.from({ length: outer.length }, (_, i) => i);
  if (signedArea(pts, list) < 0) list.reverse();

  const holeLists: number[][] = ranges.map((r) => {
    const idx = Array.from({ length: r.end - r.start }, (_, i) => r.start + i);
    if (signedArea(pts, idx) > 0) idx.reverse(); // 孔必须是顺时针
    return idx;
  });

  // 按最左点排序，保证桥接顺序稳定（确定性要求）
  holeLists.sort((a, b) => {
    const ax = Math.min(...a.map((i) => pts[i][0]));
    const bx = Math.min(...b.map((i) => pts[i][0]));
    return ax - bx;
  });

  const usedBridgePoints = new Set<number>();
  for (const hole of holeLists) {
    const { outerPos, holePos } = findBridge(pts, list, hole, usedBridgePoints);
    usedBridgePoints.add(list[outerPos]);
    list = spliceHole(list, outerPos, hole, holePos);
  }

  const triangles = earclip(pts, list);
  assertManifoldTriangulation(pts, triangles);
  return triangles;
}

/**
 * 三角化结果必须流形且定向正确：每条无向边最多被 2 个三角形使用，
 * 没有退化三角形，也没有**反向**三角形。
 *
 * 内核宁可报错也不产出错几何 —— 桥接失败造成的自交多边形会在这里被拦下，
 * 而不是变成一个「看起来能导出、实际重叠」的网格。
 * 反向三角形同样要拦：它会让体积、质心、法向量全部算错且不报错。
 */
function assertManifoldTriangulation(pts: readonly Vec2[], triangles: readonly number[]): void {
  const use = new Map<string, number>();
  for (let t = 0; t + 2 < triangles.length; t += 3) {
    const i0 = triangles[t];
    const i1 = triangles[t + 1];
    const i2 = triangles[t + 2];
    const area = cross2(pts[i0], pts[i1], pts[i2]);
    if (area === 0) {
      throw new Error('三角化产出退化三角形（面积为 0）；通常是孔越界或孔相互重叠');
    }
    if (area < 0) {
      throw new Error('三角化产出反向三角形（绕序与外环相反）；通常是孔桥接自交');
    }
    for (const [a, b] of [[i0, i1], [i1, i2], [i2, i0]]) {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      const n = (use.get(key) ?? 0) + 1;
      if (n > 2) {
        throw new Error('三角化产出非流形边（被 3 个以上三角形共用）；通常是孔桥接自交');
      }
      use.set(key, n);
    }
  }
}

function earclip(pts: readonly Vec2[], list: number[]): number[] {
  const out: number[] = [];
  const maxIter = list.length * list.length + 64;
  let guard = 0;
  while (list.length > 3 && guard++ < maxIter) {
    let cut = false;
    for (let i = 0; i < list.length; i++) {
      const iPrev = list[(i - 1 + list.length) % list.length];
      const iCur = list[i];
      const iNext = list[(i + 1) % list.length];
      const a = pts[iPrev];
      const b = pts[iCur];
      const c = pts[iNext];
      if (cross2(a, b, c) <= 0) continue; // 凹顶点或共线，不是耳
      let blocked = false;
      for (let j = 0; j < list.length; j++) {
        const idx = list[j];
        if (idx === iPrev || idx === iCur || idx === iNext) continue;
        const p = pts[idx];
        if (samePoint(p, a) || samePoint(p, b) || samePoint(p, c)) continue;
        // ★ 只有**凹顶点**才能否决耳朵（earcut 的 isEar 判据）：
        //   `if (pointInTriangle(a,b,c,p) && area(p.prev,p,p.next) >= 0) return false`
        //   早期把**所有**落在三角形里的顶点都当否决者 —— 过度否决导致找不到耳朵，
        //   走进强制切分支，产出反向三角形（MB-120 的 5 孔可复现）。
        //   凸顶点落在耳朵三角形里是正常的，不可能破坏三角剖分的正确性。
        const pPrev = pts[list[(j - 1 + list.length) % list.length]];
        const pNext = pts[list[(j + 1) % list.length]];
        if (cross2(pPrev, p, pNext) > 0) continue; // 凸顶点不否决
        if (pointInTriangle(p, a, b, c)) { blocked = true; break; }
      }
      if (blocked) continue;
      out.push(iPrev, iCur, iNext);
      list.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) {
      // 退化（自交或重合点）：强制切一个，避免死循环。
      const iPrev = list[0];
      const iCur = list[1];
      const iNext = list[2];
      if (cross2(pts[iPrev], pts[iCur], pts[iNext]) !== 0) out.push(iPrev, iCur, iNext);
      list.splice(1, 1);
    }
  }
  if (list.length === 3) out.push(list[0], list[1], list[2]);
  return out;
}

/** 三角化结果是否含退化三角形（面积为 0） */
export function hasDegenerateTriangles(
  pts: readonly Vec2[],
  triangles: readonly number[],
): boolean {
  for (let i = 0; i + 2 < triangles.length; i += 3) {
    if (cross2(pts[triangles[i]], pts[triangles[i + 1]], pts[triangles[i + 2]]) === 0) return true;
  }
  return false;
}
