import {
  faceNormalOf,
  type FreePolyMesh,
  type FreeUvProjection,
  type FreeVec3,
} from './freeModelDocument';

/**
 * 自由建模 UV 管线：C4D 风格的投射方式（立方体/圆柱/球/平面）在渲染时
 * 由几何包围盒确定性求值；`uvw` 使用 unwrapMesh 展平后存储在 mesh.uvs 的坐标。
 */

export interface FreeMeshBounds {
  min: FreeVec3;
  max: FreeVec3;
  size: FreeVec3;
}

export function meshBounds(mesh: FreePolyMesh): FreeMeshBounds {
  const min: FreeVec3 = [Infinity, Infinity, Infinity];
  const max: FreeVec3 = [-Infinity, -Infinity, -Infinity];
  for (const vertex of mesh.vertices) {
    for (let i = 0; i < 3; i += 1) {
      min[i] = Math.min(min[i], vertex[i]);
      max[i] = Math.max(max[i], vertex[i]);
    }
  }
  if (!Number.isFinite(min[0])) return { min: [0, 0, 0], max: [0, 0, 0], size: [1, 1, 1] };
  return {
    min,
    max,
    size: [
      Math.max(1e-6, max[0] - min[0]),
      Math.max(1e-6, max[1] - min[1]),
      Math.max(1e-6, max[2] - min[2]),
    ],
  };
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** 原始投射坐标（未应用平铺/偏移），范围约 0–1。 */
export function projectPointUv(
  projection: FreeUvProjection,
  bounds: FreeMeshBounds,
  point: FreeVec3,
  normal: FreeVec3,
): [number, number] {
  const u = (point[0] - bounds.min[0]) / bounds.size[0];
  const v = (point[1] - bounds.min[1]) / bounds.size[1];
  const w = (point[2] - bounds.min[2]) / bounds.size[2];
  if (projection === 'planar' || projection === 'uvw') return [u, v];
  if (projection === 'cylindrical') {
    const angle = Math.atan2(
      point[2] - (bounds.min[2] + bounds.size[2] / 2),
      point[0] - (bounds.min[0] + bounds.size[0] / 2),
    );
    return [angle / (Math.PI * 2) + 0.5, v];
  }
  if (projection === 'spherical') {
    const dx = point[0] - (bounds.min[0] + bounds.size[0] / 2);
    const dy = point[1] - (bounds.min[1] + bounds.size[1] / 2);
    const dz = point[2] - (bounds.min[2] + bounds.size[2] / 2);
    const radius = Math.max(1e-6, Math.hypot(dx, dy, dz));
    return [
      Math.atan2(dz, dx) / (Math.PI * 2) + 0.5,
      clamp01(Math.acos(Math.min(1, Math.max(-1, dy / radius))) / Math.PI),
    ];
  }
  // box：按面法线主轴分面投射，背面镜像保证外表面纹理方向一致。
  const ax = Math.abs(normal[0]);
  const ay = Math.abs(normal[1]);
  const az = Math.abs(normal[2]);
  if (ay >= ax && ay >= az) return [normal[1] >= 0 ? u : 1 - u, w];
  if (ax >= az) return [normal[0] >= 0 ? 1 - w : w, v];
  return [normal[2] >= 0 ? u : 1 - u, v];
}

export function transformUv(
  uv: [number, number],
  tile: [number, number],
  offset: [number, number],
  rotationDeg: number,
): [number, number] {
  let x = (uv[0] - 0.5) * tile[0];
  let y = (uv[1] - 0.5) * tile[1];
  if (rotationDeg) {
    const rad = (rotationDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const nextX = x * cos - y * sin;
    y = x * sin + y * cos;
    x = nextX;
  }
  return [x + 0.5 + offset[0], y + 0.5 + offset[1]];
}

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/** 按 seam 边切分面邻接图，返回互不连通的岛（face 索引组，按首面排序）。 */
export function splitCharts(mesh: FreePolyMesh, seamEdges: [number, number][]): number[][] {
  const seams = new Set(seamEdges.map(([a, b]) => edgeKey(a, b)));
  const faceOfEdge = new Map<string, number[]>();
  mesh.faces.forEach((face, faceIndex) => {
    for (let i = 0; i < face.length; i += 1) {
      const a = face[i];
      const b = face[(i + 1) % face.length];
      if (a === b) continue;
      const key = edgeKey(a, b);
      const list = faceOfEdge.get(key) || [];
      list.push(faceIndex);
      faceOfEdge.set(key, list);
    }
  });
  const adjacency = mesh.faces.map<Set<number>>(() => new Set());
  for (const [key, list] of faceOfEdge) {
    if (list.length !== 2 || seams.has(key)) continue;
    adjacency[list[0]].add(list[1]);
    adjacency[list[1]].add(list[0]);
  }
  const visited = new Set<number>();
  const charts: number[][] = [];
  for (let start = 0; start < mesh.faces.length; start += 1) {
    if (visited.has(start) || mesh.faces[start].length < 3) continue;
    const chart: number[] = [];
    const queue = [start];
    visited.add(start);
    while (queue.length) {
      const faceIndex = queue.shift()!;
      chart.push(faceIndex);
      for (const next of adjacency[faceIndex]) {
        if (visited.has(next)) continue;
        visited.add(next);
        queue.push(next);
      }
    }
    chart.sort((a, b) => a - b);
    charts.push(chart);
  }
  return charts.sort((a, b) => a[0] - b[0]);
}

type Point2 = [number, number];

/** 两圆求交，返回位于直线 ab 指定一侧的点。 */
function circleIntersect(
  a: Point2,
  b: Point2,
  radiusA: number,
  radiusB: number,
  side: number,
): Point2 | null {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const d = Math.hypot(dx, dy);
  if (d < 1e-9) return null;
  const x = (radiusA * radiusA - radiusB * radiusB + d * d) / (2 * d);
  const rest = radiusA * radiusA - x * x;
  if (rest < -1e-6) return null;
  const h = Math.sqrt(Math.max(0, rest));
  const px = a[0] + (dx * x) / d;
  const py = a[1] + (dy * x) / d;
  return [px + (-dy / d) * h * side, py + (dx / d) * h * side];
}

function planeBasis(normal: FreeVec3): [FreeVec3, FreeVec3] {
  const up: FreeVec3 = Math.abs(normal[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const bx: FreeVec3 = [
    up[1] * normal[2] - up[2] * normal[1],
    up[2] * normal[0] - up[0] * normal[2],
    up[0] * normal[1] - up[1] * normal[0],
  ];
  const len = Math.hypot(bx[0], bx[1], bx[2]) || 1;
  const u: FreeVec3 = [bx[0] / len, bx[1] / len, bx[2] / len];
  const v: FreeVec3 = [
    normal[1] * u[2] - normal[2] * u[1],
    normal[2] * u[0] - normal[0] * u[2],
    normal[0] * u[1] - normal[1] * u[0],
  ];
  return [u, v];
}

function projectPointsToPlane(points: FreeVec3[]): Point2[] {
  const total: FreeVec3 = [0, 0, 0];
  for (const point of points) {
    total[0] += point[0];
    total[1] += point[1];
    total[2] += point[2];
  }
  const len = Math.hypot(total[0], total[1], total[2]) || 1;
  const axis: FreeVec3 = [total[0] / len, total[1] / len, total[2] / len];
  const [u, v] = planeBasis(axis);
  return points.map((point) => [
    point[0] * u[0] + point[1] * u[1] + point[2] * u[2],
    point[0] * v[0] + point[1] * v[1] + point[2] * v[2],
  ] as Point2);
}

/**
 * 单岛展平：种子三角形按边长布局，其余沿铰链边刚性展开（hinge unfold）；
 * 无法刚性展开的部分退化为岛平面投影，保证稳健不缺片。
 */
function flattenChart(mesh: FreePolyMesh, faces: number[]): Map<number, Point2> {
  const triangles: Array<[number, number, number]> = [];
  for (const faceIndex of faces) {
    const face = mesh.faces[faceIndex];
    for (let i = 1; i + 1 < face.length; i += 1) {
      triangles.push([face[0], face[i], face[i + 1]]);
    }
  }
  const placed = new Map<number, Point2>();
  if (!triangles.length) return placed;
  const point3 = (index: number): FreeVec3 => mesh.vertices[index];
  const length3 = (a: number, b: number): number => {
    const va = point3(a);
    const vb = point3(b);
    return Math.hypot(va[0] - vb[0], va[1] - vb[1], va[2] - vb[2]);
  };
  let seedIndex = triangles.findIndex(
    ([a, b, c]) => length3(a, b) > 1e-9 && length3(b, c) > 1e-9 && length3(a, c) > 1e-9,
  );
  if (seedIndex < 0) seedIndex = 0;
  const [sa, sb, sc] = triangles[seedIndex];
  const ab = length3(sa, sb) || 1;
  placed.set(sa, [0, 0]);
  placed.set(sb, [ab, 0]);
  const seedPoint = circleIntersect([0, 0], [ab, 0], length3(sa, sc), length3(sb, sc), 1);
  if (seedPoint) placed.set(sc, seedPoint);

  const remaining = new Set(triangles.map((_, index) => index).filter((index) => index !== seedIndex));
  let guard = remaining.size * 4 + 4;
  while (remaining.size && guard > 0) {
    guard -= 1;
    for (const index of [...remaining]) {
      const [a, b, c] = triangles[index];
      const verts: [number, number, number] = [a, b, c];
      const freeVert = verts.find((vertex) => !placed.has(vertex));
      if (freeVert === undefined) {
        remaining.delete(index);
        continue;
      }
      const hinge = verts.filter((vertex) => vertex !== freeVert);
      const [pa, pb] = hinge;
      if (!placed.has(pa) || !placed.has(pb)) continue;
      // 展开方向：落在铰链边远离对侧已铺顶点的一侧，避免直接重叠
      let side = 1;
      const opposite = verts.find((vertex) => vertex !== pa && vertex !== pb && vertex !== freeVert);
      if (opposite !== undefined && placed.has(opposite)) {
        const p2 = placed.get(opposite)!;
        const a2 = placed.get(pa)!;
        const b2 = placed.get(pb)!;
        const cross = (b2[0] - a2[0]) * (p2[1] - a2[1]) - (b2[1] - a2[1]) * (p2[0] - a2[0]);
        side = cross >= 0 ? -1 : 1;
      }
      const paPoint = placed.get(pa)!;
      const pbPoint = placed.get(pb)!;
      const hit = circleIntersect(paPoint, pbPoint, length3(pa, freeVert), length3(pb, freeVert), side)
        || circleIntersect(paPoint, pbPoint, length3(pa, freeVert), length3(pb, freeVert), -side);
      if (!hit) continue;
      placed.set(freeVert, hit);
      remaining.delete(index);
    }
  }
  if (remaining.size) {
    // 铰链展开卡住的部分：按岛平面正交投影补铺，整体平移到现有布局右侧。
    const restPoints: FreeVec3[] = [];
    for (const index of [...remaining].sort((a, b) => a - b)) {
      for (const vertex of triangles[index]) restPoints.push(point3(vertex));
    }
    const flat = projectPointsToPlane(restPoints);
    let maxX = 0;
    for (const point of placed.values()) maxX = Math.max(maxX, point[0]);
    let k = 0;
    for (const index of [...remaining].sort((a, b) => a - b)) {
      for (const vertex of triangles[index]) {
        if (!placed.has(vertex)) {
          placed.set(vertex, [flat[k][0] + maxX + 1, flat[k][1]]);
        }
        k += 1;
      }
    }
  }
  return placed;
}

/**
 * seam 展开主函数：拆分岛 → 逐岛展平 → 行式装箱到 0–1。
 * 返回按岛拆分顶点并写入 uvs 的新网格（seam 处顶点会被复制）。
 */
export function unwrapMesh(mesh: FreePolyMesh, seamEdges: [number, number][]): FreePolyMesh {
  const charts = splitCharts(mesh, seamEdges);
  if (!charts.length) {
    const next: FreePolyMesh = {
      vertices: mesh.vertices.map((vertex) => [...vertex] as FreeVec3),
      faces: mesh.faces.map((face) => face.slice()),
    };
    if (mesh.uvs) next.uvs = mesh.uvs.map((uv) => [...uv] as [number, number]);
    return next;
  }
  const chartFlats = charts.map((faces) => {
    const points = flattenChart(mesh, faces);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const point of points.values()) {
      minX = Math.min(minX, point[0]);
      maxX = Math.max(maxX, point[0]);
      minY = Math.min(minY, point[1]);
      maxY = Math.max(maxY, point[1]);
    }
    if (!Number.isFinite(minX)) {
      minX = 0;
      minY = 0;
      maxX = 1;
      maxY = 1;
    }
    return {
      points,
      min: [minX, minY] as Point2,
      width: Math.max(1e-6, maxX - minX),
      height: Math.max(1e-6, maxY - minY),
    };
  });
  // 归一化到统一比例再行式装箱，岛大的先放。
  const totalArea = chartFlats.reduce((sum, chart) => sum + chart.width * chart.height, 0) || 1;
  const longest = Math.max(...chartFlats.map((chart) => Math.max(chart.width, chart.height)));
  const scale = longest > 0 ? Math.min(1, Math.sqrt(0.8 / totalArea) * longest) / longest : 1;
  const margin = 0.012;
  const order = chartFlats
    .map((_, index) => index)
    .sort((a, b) => chartFlats[b].width * chartFlats[b].height - chartFlats[a].width * chartFlats[a].height);
  const anchors = new Map<number, Point2>();
  let cursorX = margin;
  let cursorY = margin;
  let rowHeight = 0;
  for (const index of order) {
    const chart = chartFlats[index];
    const chartWidth = Math.min(1 - 2 * margin, chart.width * scale);
    const chartHeight = Math.min(1 - 2 * margin, chart.height * scale);
    if (cursorX + chartWidth + margin > 1) {
      cursorX = margin;
      cursorY += rowHeight + margin;
      rowHeight = 0;
    }
    anchors.set(index, [cursorX, cursorY]);
    cursorX += chartWidth + margin;
    rowHeight = Math.max(rowHeight, chartHeight);
  }
  const overflow = cursorY + rowHeight + margin;
  const fit = overflow > 1 ? 1 / overflow : 1;

  const vertices: FreeVec3[] = [];
  const uvs: [number, number][] = [];
  const faces: number[][] = [];
  charts.forEach((chartFaces, chartIndex) => {
    const chart = chartFlats[chartIndex];
    const anchor = anchors.get(chartIndex)!;
    const remap = new Map<number, number>();
    const vertexFor = (vertexIndex: number): number => {
      const existing = remap.get(vertexIndex);
      if (existing !== undefined) return existing;
      const point = mesh.vertices[vertexIndex];
      const flat = chart.points.get(vertexIndex) || chart.min;
      remap.set(vertexIndex, vertices.length);
      vertices.push([point[0], point[1], point[2]]);
      uvs.push([
        (anchor[0] + (flat[0] - chart.min[0]) * scale) * fit,
        (anchor[1] + (flat[1] - chart.min[1]) * scale) * fit,
      ]);
      return vertices.length - 1;
    };
    for (const faceIndex of chartFaces) {
      faces.push(mesh.faces[faceIndex].map(vertexFor));
    }
  });
  return { vertices, faces, uvs };
}

export function faceNormals(mesh: FreePolyMesh): FreeVec3[] {
  return mesh.faces.map((_, faceIndex) => faceNormalOf(mesh, faceIndex));
}
