// ygeo · 装配接触图。
//
// 对每一对零件给出关系：INTERSECTING / CONTACT / NEAR_GAP / DISJOINT。
// 这全部是**几何事实**：只说明两个零件在空间里是否穿入、贴合或留缝，
// 不代表装配合理、可装配或无干涉 —— 那是工艺判断，不在内核范围。

import { type ContactPair, type ContactRelation, type Part } from './model';
import { type Mesh, boundingBox, vertex, vertexCount } from './mesh';
import { type Vec3, normalize } from './vec';
import { type Bvh } from './bvh';
import { buildBvh } from './features';
import { clearance } from './measure';

export interface ContactOptions {
  /** 判定「接触」的距离阈值；缺省 = 双方包围盒主尺寸的 1e-6 */
  contactTolerance?: number;
  /** 判定「近缝」的距离阈值；缺省 = 双方包围盒主尺寸的 2% */
  nearGap?: number;
}

/** 奇偶法探针方向：故意取无理方向，规避射线恰好打在共享边/顶点上 */
const PROBE_DIR: Vec3 = normalize([0.7071067811865476, 0.5477225575051661, 0.4385290096945195]);

/** 是否有顶点真正落在对方实体内部（贴面的顶点不算） */
function anyVertexInside(mesh: Mesh, other: Bvh, tol: number): boolean {
  for (let i = 0; i < vertexCount(mesh); i++) {
    const p = vertex(mesh, i);
    const near = other.closestPoint(p);
    // 贴在对方表面上：奇偶法在这里不可靠，直接跳过（按 CONTACT 处理）
    if (near && near.distance <= tol) continue;
    if (other.countHits(p, PROBE_DIR) % 2 === 1) return true;
  }
  return false;
}

export function classifyPair(
  a: Part,
  b: Part,
  options: ContactOptions = {},
): ContactPair {
  const bbA = boundingBox(a.mesh);
  const bbB = boundingBox(b.mesh);
  const maxDim = Math.max(
    bbA.size[0], bbA.size[1], bbA.size[2],
    bbB.size[0], bbB.size[1], bbB.size[2],
  );
  const contactTol = options.contactTolerance ?? Math.max(1e-9, maxDim * 1e-6);
  const nearGap = options.nearGap ?? Math.max(contactTol * 2, maxDim * 0.02);

  const distance = clearance(a.mesh, b.mesh);
  const bvhA = buildBvh(a.mesh);
  const bvhB = buildBvh(b.mesh);
  // ★ 三道判定，缺一不可：
  //   ① 表面真的相交（三角形级）—— 抓「穿过式」干涉
  //   ② 顶点落在对方内部        —— 抓「完全包含」
  //   ③ 距离阈值                —— 抓贴合 / 近缝
  // 早期只有 ②③，圆柱穿过板心时板的顶点在圆柱外、圆柱的顶点在板外，
  // 严重干涉被静默报成 DISJOINT。
  const penetrating = bvhA.intersectsBvh(bvhB, contactTol)
    || anyVertexInside(a.mesh, bvhB, contactTol)
    || anyVertexInside(b.mesh, bvhA, contactTol);

  let relation: ContactRelation;
  if (penetrating) relation = 'INTERSECTING';
  else if (distance <= contactTol) relation = 'CONTACT';
  else if (distance <= nearGap) relation = 'NEAR_GAP';
  else relation = 'DISJOINT';

  return {
    a: a.name,
    b: b.name,
    relation,
    // 相交时真实距离是 0（采样法量到的可能是 11.33 那种假值）
    distance: penetrating ? 0 : distance,
  };
}

export function contactGraph(
  parts: readonly Part[],
  options: ContactOptions = {},
): ContactPair[] {
  const pairs: ContactPair[] = [];
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      pairs.push(classifyPair(parts[i], parts[j], options));
    }
  }
  return pairs;
}
