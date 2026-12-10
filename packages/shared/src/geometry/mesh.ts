// ygeo · 索引多边形网格与拓扑。
//
// 网格是内核唯一的几何表示：共享顶点 + 多边形面（n 边面，逆时针为外法线）。
// 之所以不直接用三角形，是因为倒角/抽壳/孔特征需要在**面**这一层做解析构造；
// 导出与求交时再三角化（triangulate.ts）。
//
// 确定性要求：同一脚本必须产出字节一致的产物，因此这里不做任何随机化，
// 拓扑表的遍历顺序只依赖输入顺序与数值比较结果。

import {
  type Vec3,
  cross,
  dot,
  len,
  normalize,
  sub,
  add,
  scale,
  EPS,
} from './vec';

export interface Mesh {
  /** 顶点坐标，扁平 xyz，长度 = 3 × 顶点数 */
  positions: number[];
  /** 面：顶点索引环；从实体外侧看逆时针为外法线 */
  faces: number[][];
  /** 每个面的语义标签（构造时写入，空串 = 未标记） */
  tags: string[];
}

export function emptyMesh(): Mesh {
  return { positions: [], faces: [], tags: [] };
}

export function vertexCount(m: Mesh): number {
  return m.positions.length / 3;
}

export function faceCount(m: Mesh): number {
  return m.faces.length;
}

export function vertex(m: Mesh, i: number): Vec3 {
  const o = i * 3;
  return [m.positions[o], m.positions[o + 1], m.positions[o + 2]];
}

export function setVertex(m: Mesh, i: number, p: Vec3): void {
  const o = i * 3;
  m.positions[o] = p[0];
  m.positions[o + 1] = p[1];
  m.positions[o + 2] = p[2];
}

export function addVertex(m: Mesh, p: Vec3): number {
  m.positions.push(p[0], p[1], p[2]);
  return m.positions.length / 3 - 1;
}

export function addFace(m: Mesh, indices: readonly number[], tag = ''): number {
  m.faces.push([...indices]);
  m.tags.push(tag);
  return m.faces.length - 1;
}

export function cloneMesh(m: Mesh): Mesh {
  return {
    positions: m.positions.slice(),
    faces: m.faces.map((f) => f.slice()),
    tags: m.tags.slice(),
  };
}

/** 追加另一个网格（顶点接在后面，面索引整体平移） */
export function appendMesh(target: Mesh, source: Mesh): void {
  const base = vertexCount(target);
  for (let i = 0; i < source.positions.length; i++) target.positions.push(source.positions[i]);
  for (const f of source.faces) target.faces.push(f.map((i) => i + base));
  for (const t of source.tags) target.tags.push(t);
}

/** 合并多个网格为一个（不做顶点焊接） */
export function mergeMeshes(meshes: readonly Mesh[]): Mesh {
  const out = emptyMesh();
  for (const m of meshes) appendMesh(out, m);
  return out;
}

/**
 * 焊接重合顶点。
 *
 * 为什么必须有：倒角会在相邻两个面上各生成一个「向内偏移」的新顶点，
 * 在盒子角点处这两个偏移点**位置完全相同但下标不同**，
 * 不焊接的话共享边会被拆成两条边界边，网格直接不水密。
 *
 * 做法：按容差做空间哈希，查 27 邻格（避免量化边界把同一对点判成两格）；
 * 焊接后丢掉退化面（下标去重后不足 3 个）。
 */
export function weldVertices(m: Mesh, tolerance?: number): Mesh {
  const bb = boundingBox(m);
  const maxDim = Math.max(bb.size[0], bb.size[1], bb.size[2]);
  const tol = tolerance ?? Math.max(1e-9, maxDim * 1e-9);
  const count = vertexCount(m);
  const remap = new Array<number>(count).fill(-1);
  const positions: number[] = [];
  const buckets = new Map<string, number[]>();
  const bucketKey = (cx: number, cy: number, cz: number): string => `${cx}_${cy}_${cz}`;

  for (let i = 0; i < count; i++) {
    const p = vertex(m, i);
    const cx = Math.floor(p[0] / tol);
    const cy = Math.floor(p[1] / tol);
    const cz = Math.floor(p[2] / tol);
    let found = -1;
    for (let dx = -1; dx <= 1 && found < 0; dx++) {
      for (let dy = -1; dy <= 1 && found < 0; dy++) {
        for (let dz = -1; dz <= 1 && found < 0; dz++) {
          const list = buckets.get(bucketKey(cx + dx, cy + dy, cz + dz));
          if (!list) continue;
          for (const j of list) {
            const q: Vec3 = [positions[j * 3], positions[j * 3 + 1], positions[j * 3 + 2]];
            if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) <= tol) { found = j; break; }
          }
        }
      }
    }
    if (found >= 0) {
      remap[i] = found;
      continue;
    }
    const next = positions.length / 3;
    positions.push(p[0], p[1], p[2]);
    remap[i] = next;
    const key = bucketKey(cx, cy, cz);
    const list = buckets.get(key);
    if (list) list.push(next);
    else buckets.set(key, [next]);
  }

  const out: Mesh = { positions, faces: [], tags: [] };
  for (let f = 0; f < m.faces.length; f++) {
    const ring: number[] = [];
    for (const i of m.faces[f]) {
      const j = remap[i];
      if (ring.length > 0 && ring[ring.length - 1] === j) continue;
      ring.push(j);
    }
    while (ring.length > 1 && ring[0] === ring[ring.length - 1]) ring.pop();
    if (ring.length < 3) continue;
    out.faces.push(ring);
    out.tags.push(m.tags[f]);
  }
  return out;
}

/** 反转整个网格的朝向（外法线 ↔ 内法线），用于抽壳的内腔 */
export function reverseMesh(m: Mesh): Mesh {
  return {
    positions: m.positions.slice(),
    faces: m.faces.map((f) => f.slice().reverse()),
    tags: m.tags.slice(),
  };
}

/**
 * Newell 法向量（未归一化）。对任意平面多边形（含凹）都成立，
 * 其模长 = 2 × 面积，因此面积与法向量共用一次遍历。
 */
function newell(m: Mesh, f: number): Vec3 {
  const idx = m.faces[f];
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < idx.length; i++) {
    const p = vertex(m, idx[i]);
    const q = vertex(m, idx[(i + 1) % idx.length]);
    nx += (p[1] - q[1]) * (p[2] + q[2]);
    ny += (p[2] - q[2]) * (p[0] + q[0]);
    nz += (p[0] - q[0]) * (p[1] + q[1]);
  }
  return [nx, ny, nz];
}

/** 面法向量（单位向量；退化面返回零向量） */
export function faceNormal(m: Mesh, f: number): Vec3 {
  return normalize(newell(m, f));
}

/** 面面积（平面多边形，凹面同样正确） */
export function faceArea(m: Mesh, f: number): number {
  return len(newell(m, f)) / 2;
}

/**
 * 面积加权质心。用带符号的扇形三角化，凹面上也不会算错。
 */
export function faceCentroid(m: Mesh, f: number): Vec3 {
  const idx = m.faces[f];
  const n = faceNormal(m, f);
  const p0 = vertex(m, idx[0]);
  let cx = 0;
  let cy = 0;
  let cz = 0;
  let total = 0;
  for (let i = 1; i + 1 < idx.length; i++) {
    const p1 = vertex(m, idx[i]);
    const p2 = vertex(m, idx[i + 1]);
    const a = dot(cross(sub(p1, p0), sub(p2, p0)), n) / 2;
    cx += (a * (p0[0] + p1[0] + p2[0])) / 3;
    cy += (a * (p0[1] + p1[1] + p2[1])) / 3;
    cz += (a * (p0[2] + p1[2] + p2[2])) / 3;
    total += a;
  }
  if (Math.abs(total) < EPS) return p0;
  return [cx / total, cy / total, cz / total];
}

/** 面所在平面（用质心 + 法向量） */
export function facePlane(m: Mesh, f: number): { normal: Vec3; offset: number } {
  const normal = faceNormal(m, f);
  const c = faceCentroid(m, f);
  return { normal, offset: dot(normal, c) };
}

/** 面的顶点环（坐标形式） */
export function facePoints(m: Mesh, f: number): Vec3[] {
  return m.faces[f].map((i) => vertex(m, i));
}

// ───────────────────────── 拓扑 ─────────────────────────

/** 无向边键的乘数：支持最多 4194304 个顶点 */
const EDGE_STRIDE = 4194304;

export function edgeKey(a: number, b: number): number {
  return a < b ? a * EDGE_STRIDE + b : b * EDGE_STRIDE + a;
}

export interface MeshEdge {
  /** 较小索引 */
  a: number;
  /** 较大索引 */
  b: number;
  /** 邻接面索引：2 = 流形边；1 = 边界边；>2 = 非流形边 */
  faces: number[];
  /**
   * 邻接面遍历该边的方向是否一致。
   * 流形且定向正确时，两个面必然一正一反（同向即定向不一致）。
   */
  sameDirection: boolean;
}

export interface Topology {
  edges: MeshEdge[];
  /** 无向边键 → edges 下标 */
  edgeIndex: Map<number, number>;
  /** 每个顶点邻接的面 */
  vertexFaces: number[][];
  /** 每个顶点邻接的边（edges 下标） */
  vertexEdges: number[][];
  /** faceAdj[f][k] = 面 f 第 k 条边（f[k]→f[k+1]）的邻面下标，-1 表示没有 */
  faceAdj: number[][];
  /** 每个面所属连通分量编号 */
  faceComponent: number[];
  componentCount: number;
}

export function buildTopology(m: Mesh): Topology {
  const edges: MeshEdge[] = [];
  const edgeIndex = new Map<number, number>();
  const vertexFaces: number[][] = Array.from({ length: vertexCount(m) }, () => []);
  const vertexEdges: number[][] = Array.from({ length: vertexCount(m) }, () => []);
  // faceAdj 在下面按边表统一回填（遍历时邻面可能还没出现）
  const faceAdj: number[][] = m.faces.map(() => []);

  for (let f = 0; f < m.faces.length; f++) {
    const idx = m.faces[f];
    for (let k = 0; k < idx.length; k++) {
      const a = idx[k];
      const b = idx[(k + 1) % idx.length];
      if (a === b) continue; // 退化边不参与拓扑
      const key = edgeKey(a, b);
      let e = edgeIndex.get(key);
      if (e === undefined) {
        e = edges.length;
        edgeIndex.set(key, e);
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        edges.push({ a: lo, b: hi, faces: [], sameDirection: false });
        vertexEdges[lo].push(e);
        vertexEdges[hi].push(e);
      }
      const edge = edges[e];
      // ★ 第一个邻面到达时 faces 还是空的（push 在下面），必须按 length === 0 判首面。
      //   早期写成 length === 1 判首面，导致第一面的方向从未被记录，
      //   sameDirection 最后存的是**第二面**的方向 —— 一半的边被误报定向不一致。
      if (edge.faces.length === 0) {
        edge.sameDirection = a < b; // 记录首面是否按 lo→hi 遍历
      } else if (edge.faces.length === 1) {
        edge.sameDirection = edge.sameDirection === (a < b); // 两面同向 = 定向不一致
      }
      edge.faces.push(f);
      vertexFaces[a].push(f);
    }
  }

  // 面邻接：每条边恰有两个邻面时才算邻接（边界边与非流形边记 -1）
  for (let f = 0; f < m.faces.length; f++) {
    const idx = m.faces[f];
    for (let k = 0; k < idx.length; k++) {
      const a = idx[k];
      const b = idx[(k + 1) % idx.length];
      const e = a === b ? undefined : edgeIndex.get(edgeKey(a, b));
      const others = e === undefined ? [] : edges[e].faces.filter((x) => x !== f);
      faceAdj[f][k] = others.length === 1 ? others[0] : -1;
    }
  }

  // 连通分量：按共享顶点并查集（比按共享边更稳，退化边不影响结果）
  const parent = Array.from({ length: vertexCount(m) }, (_, i) => i);
  const find = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    let c = x;
    while (parent[c] !== r) { const nxt = parent[c]; parent[c] = r; c = nxt; }
    return r;
  };
  const union = (x: number, y: number): void => {
    const rx = find(x);
    const ry = find(y);
    if (rx !== ry) parent[Math.max(rx, ry)] = Math.min(rx, ry);
  };
  for (const f of m.faces) for (let k = 1; k < f.length; k++) union(f[0], f[k]);
  const compId = new Map<number, number>();
  const faceComponent: number[] = [];
  for (let f = 0; f < m.faces.length; f++) {
    const root = find(m.faces[f][0]);
    let id = compId.get(root);
    if (id === undefined) { id = compId.size; compId.set(root, id); }
    faceComponent.push(id);
  }

  return {
    edges,
    edgeIndex,
    vertexFaces,
    vertexEdges,
    faceAdj,
    faceComponent,
    componentCount: compId.size,
  };
}

export interface ManifoldReport {
  /** 边界边（只属于一个面）数量 */
  boundaryEdges: number;
  /** 非流形边（属于 3 个以上面）数量 */
  nonManifoldEdges: number;
  /** 定向不一致的边数量（两个面同向遍历） */
  inconsistentEdges: number;
  /** 退化面（面积 ≈ 0）数量 */
  degenerateFaces: number;
  /** 未被任何面引用的顶点数量 */
  looseVertices: number;
  /** 顶点 / 边 / 面计数 */
  vertices: number;
  edges: number;
  faces: number;
  /** 欧拉示性数 V − E + F */
  eulerCharacteristic: number;
  /** 连通分量数 */
  components: number;
  /** 每个分量的亏格（仅对闭合流形分量有意义，否则为 null） */
  genusPerComponent: Array<number | null>;
  /** 是否水密流形：边界 / 非流形 / 定向不一致 / 退化 全部为 0 */
  watertight: boolean;
}

export function analyzeManifold(m: Mesh, topo: Topology = buildTopology(m)): ManifoldReport {
  let boundaryEdges = 0;
  let nonManifoldEdges = 0;
  let inconsistentEdges = 0;
  for (const e of topo.edges) {
    if (e.faces.length === 1) boundaryEdges++;
    else if (e.faces.length > 2) nonManifoldEdges++;
    else if (e.sameDirection) inconsistentEdges++;
  }
  let degenerateFaces = 0;
  for (let f = 0; f < m.faces.length; f++) if (faceArea(m, f) < EPS) degenerateFaces++;
  let looseVertices = 0;
  for (let v = 0; v < topo.vertexFaces.length; v++) if (topo.vertexFaces[v].length === 0) looseVertices++;

  // 亏格按分量统计：闭合流形分量 χ = 2 − 2g
  const compChi = new Map<number, { v: Set<number>; e: number; f: number }>();
  for (let f = 0; f < m.faces.length; f++) {
    const c = topo.faceComponent[f];
    let acc = compChi.get(c);
    if (!acc) { acc = { v: new Set(), e: 0, f: 0 }; compChi.set(c, acc); }
    acc.f++;
    for (const i of m.faces[f]) acc.v.add(i);
  }
  const openComponents = new Set<number>();
  for (const edge of topo.edges) {
    const c = topo.faceComponent[edge.faces[0]];
    const acc = compChi.get(c);
    if (acc) acc.e++;
    // 边界边 / 非流形边 / 定向不一致都会让"闭合流形"不成立
    if (edge.faces.length !== 2 || edge.sameDirection) openComponents.add(c);
  }
  const compIds = [...compChi.keys()].sort((x, y) => x - y);
  const genusPerComponent: Array<number | null> = compIds.map((c) => {
    const acc = compChi.get(c)!;
    if (openComponents.has(c)) return null;
    return (2 - (acc.v.size - acc.e + acc.f)) / 2;
  });

  const vertices = vertexCount(m);
  const edgeTotal = topo.edges.length;
  const faces = m.faces.length;
  const eulerCharacteristic = vertices - edgeTotal + faces;

  return {
    boundaryEdges,
    nonManifoldEdges,
    inconsistentEdges,
    degenerateFaces,
    looseVertices,
    vertices,
    edges: edgeTotal,
    faces,
    eulerCharacteristic,
    components: topo.componentCount,
    genusPerComponent,
    watertight: boundaryEdges === 0
      && nonManifoldEdges === 0
      && inconsistentEdges === 0
      && degenerateFaces === 0,
  };
}

// ───────────────────────── 测量 ─────────────────────────

export interface BoundingBox {
  min: Vec3;
  max: Vec3;
  size: Vec3;
  center: Vec3;
}

export function boundingBox(m: Mesh): BoundingBox {
  if (vertexCount(m) === 0) {
    return { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0], center: [0, 0, 0] };
  }
  const min: number[] = [Infinity, Infinity, Infinity];
  const max: number[] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertexCount(m); i++) {
    const p = vertex(m, i);
    for (let k = 0; k < 3; k++) {
      if (p[k] < min[k]) min[k] = p[k];
      if (p[k] > max[k]) max[k] = p[k];
    }
  }
  const lo = min as unknown as Vec3;
  const hi = max as unknown as Vec3;
  const size = sub(hi, lo);
  return { min: lo, max: hi, size, center: add(lo, scale(size, 0.5)) };
}

/** 有符号体积（闭合且外法线一致时为正） */
export function signedVolume(m: Mesh): number {
  let vol = 0;
  for (let f = 0; f < m.faces.length; f++) {
    const idx = m.faces[f];
    const p0 = vertex(m, idx[0]);
    for (let i = 1; i + 1 < idx.length; i++) {
      const p1 = vertex(m, idx[i]);
      const p2 = vertex(m, idx[i + 1]);
      vol += dot(p0, cross(p1, p2)) / 6;
    }
  }
  return vol;
}

export function surfaceArea(m: Mesh): number {
  let total = 0;
  for (let f = 0; f < m.faces.length; f++) total += faceArea(m, f);
  return total;
}

/** 体积质心（按带符号四面体加权；空网格返回原点） */
export function volumeCentroid(m: Mesh): Vec3 {
  let vx = 0;
  let vy = 0;
  let vz = 0;
  let total = 0;
  for (let f = 0; f < m.faces.length; f++) {
    const idx = m.faces[f];
    const p0 = vertex(m, idx[0]);
    for (let i = 1; i + 1 < idx.length; i++) {
      const p1 = vertex(m, idx[i]);
      const p2 = vertex(m, idx[i + 1]);
      const v = dot(p0, cross(p1, p2)) / 6;
      vx += (v * (p0[0] + p1[0] + p2[0])) / 4;
      vy += (v * (p0[1] + p1[1] + p2[1])) / 4;
      vz += (v * (p0[2] + p1[2] + p2[2])) / 4;
      total += v;
    }
  }
  if (Math.abs(total) < EPS) return [0, 0, 0];
  return [vx / total, vy / total, vz / total];
}
