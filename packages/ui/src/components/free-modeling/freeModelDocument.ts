export type FreeVec3 = [number, number, number];
export type FreeComponentMode = 'object' | 'vertex' | 'edge' | 'face';
export type FreeTransformMode = 'translate' | 'rotate' | 'scale';
export type FreePrimitiveKind = 'box' | 'cylinder' | 'sphere' | 'torus';
export type FreeAxis = 'X' | 'Y' | 'Z';

/** C4D 风格纹理标签投射；`uvw` 使用 mesh.uvs 的展 UV 坐标。 */
export type FreeUvProjection = 'box' | 'cylindrical' | 'spherical' | 'planar' | 'uvw';

export interface FreePolyMesh {
  vertices: FreeVec3[];
  /** 建模阶段保留四边形与多边形，展示和导出时再三角化。 */
  faces: number[][];
  /** 展 UV 后的逐顶点纹理坐标，与 vertices 一一对应；由 unwrapMesh 生成。 */
  uvs?: [number, number][];
}

export type FreeTextureKind = 'noise' | 'gradient' | 'checker' | 'brick' | 'image';

export interface FreeTextureLayer {
  kind: FreeTextureKind;
  /** kind=image 时的 PNG/JPEG dataURL。 */
  image?: string;
  colorA: string;
  colorB: string;
  /** 图案密度：每单位包围盒重复次数，1–16。 */
  scale: number;
  /** 边缘柔和度 0–1（噪波对比 / 棋盘砖缝模糊）。 */
  softness: number;
  seed: number;
  /** 渐变方向。 */
  direction: 'u' | 'v' | 'radial';
}

export interface FreePaintLayer {
  resolution: number;
  /** BodyPaint 笔迹层 PNG dataURL，叠加在纹理之上。 */
  image: string;
}

export interface FreeModelMaterial {
  projection: FreeUvProjection;
  tile: [number, number];
  offset: [number, number];
  rotationDeg: number;
  /** 漫反射强度（乘在纹理上），保留 object.color 作为对象主色。 */
  diffuse: number;
  roughness: number;
  metalness: number;
  emissive: string;
  emissiveIntensity: number;
  opacity: number;
  texture?: FreeTextureLayer;
  paint?: FreePaintLayer;
  /** 展 UV 前标记的 seam（顶点索引对）。 */
  seams?: [number, number][];
}

export interface FreePrimitiveGenerator {
  kind: FreePrimitiveKind;
  widthMm: number;
  heightMm: number;
  depthMm: number;
  radiusMm: number;
  tubeMm: number;
  segments: number;
}

export type FreeModifier =
  | {
      id: string;
      kind: 'subdivision';
      enabled: boolean;
      levels: 1 | 2;
    }
  | {
      id: string;
      kind: 'mirror';
      enabled: boolean;
      axis: FreeAxis;
      offsetMm: number;
    }
  | {
      id: string;
      kind: 'array';
      enabled: boolean;
      axis: FreeAxis;
      count: number;
      spacingMm: number;
    };

export interface FreeModelObject {
  id: string;
  name: string;
  kind: FreePrimitiveKind | 'character-part' | 'imported' | 'custom';
  generator?: FreePrimitiveGenerator;
  /** generator 转为可编辑多边形后保存的笼体；存在时优先于 generator。 */
  mesh?: FreePolyMesh;
  modifiers: FreeModifier[];
  positionMm: FreeVec3;
  rotationDeg: FreeVec3;
  scale: FreeVec3;
  color: string;
  material?: FreeModelMaterial;
  visible: boolean;
  locked?: boolean;
}

export interface FreeModelDocument {
  format: 'yanzhi.free-model';
  version: 1;
  units: 'mm';
  name: string;
  template: 'empty' | 'general' | 'character' | 'print';
  objects: FreeModelObject[];
  selectedObjectId: string;
  updatedAt: string;
}

export interface FreeMeshStats {
  vertices: number;
  faces: number;
  triangles: number;
  edges: number;
  sizeMm: FreeVec3;
  minMm: FreeVec3;
  maxMm: FreeVec3;
}

export interface FreeEvaluatedObject {
  object: FreeModelObject;
  mesh: FreePolyMesh;
}

export interface FreeSelectionState {
  mode: FreeComponentMode;
  objectId: string;
  indices: number[];
}

const DEFAULT_COLORS = ['#58a99b', '#e4965d', '#6e9bd1', '#d4bd65', '#b67cc8', '#d87e7e'];
let sequence = 0;

function nextId(prefix: string): string {
  sequence += 1;
  return `${prefix}_${Date.now().toString(36)}_${sequence.toString(36)}`;
}

function round(value: number, digits = 3): number {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function finite(value: unknown, fallback: number, min = -10000, max = 10000): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function vec3(value: unknown, fallback: FreeVec3, min = -5000, max = 5000): FreeVec3 {
  if (!Array.isArray(value)) return [...fallback];
  return [
    finite(value[0], fallback[0], min, max),
    finite(value[1], fallback[1], min, max),
    finite(value[2], fallback[2], min, max),
  ];
}

function cloneMesh(mesh: FreePolyMesh): FreePolyMesh {
  const next: FreePolyMesh = {
    vertices: mesh.vertices.map((vertex) => [vertex[0], vertex[1], vertex[2]]),
    faces: mesh.faces.map((face) => face.slice()),
  };
  if (mesh.uvs) next.uvs = mesh.uvs.map((uv) => [uv[0], uv[1]]);
  return next;
}

function add(a: FreeVec3, b: FreeVec3, scale = 1): FreeVec3 {
  return [a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale];
}

function sub(a: FreeVec3, b: FreeVec3): FreeVec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function scaleVec(a: FreeVec3, scale: number): FreeVec3 {
  return [a[0] * scale, a[1] * scale, a[2] * scale];
}

function dot(a: FreeVec3, b: FreeVec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: FreeVec3, b: FreeVec3): FreeVec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function length(a: FreeVec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

function normalize(a: FreeVec3): FreeVec3 {
  const len = length(a);
  return len > 1e-9 ? [a[0] / len, a[1] / len, a[2] / len] : [0, 1, 0];
}

function rotateDegrees(point: FreeVec3, rotation: FreeVec3): FreeVec3 {
  const rx = rotation[0] * Math.PI / 180;
  const ry = rotation[1] * Math.PI / 180;
  const rz = rotation[2] * Math.PI / 180;
  const cosX = Math.cos(rx);
  const sinX = Math.sin(rx);
  const cosY = Math.cos(ry);
  const sinY = Math.sin(ry);
  const cosZ = Math.cos(rz);
  const sinZ = Math.sin(rz);
  const afterX: FreeVec3 = [
    point[0],
    point[1] * cosX - point[2] * sinX,
    point[1] * sinX + point[2] * cosX,
  ];
  const afterY: FreeVec3 = [
    afterX[0] * cosY + afterX[2] * sinY,
    afterX[1],
    -afterX[0] * sinY + afterX[2] * cosY,
  ];
  return [
    afterY[0] * cosZ - afterY[1] * sinZ,
    afterY[0] * sinZ + afterY[1] * cosZ,
    afterY[2],
  ];
}

function average(points: FreeVec3[]): FreeVec3 {
  if (!points.length) return [0, 0, 0];
  const total = points.reduce<FreeVec3>((sum, point) => add(sum, point), [0, 0, 0]);
  return scaleVec(total, 1 / points.length);
}

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

export function primitiveGenerator(kind: FreePrimitiveKind, partial: Partial<FreePrimitiveGenerator> = {}): FreePrimitiveGenerator {
  const defaults: Record<FreePrimitiveKind, FreePrimitiveGenerator> = {
    box: { kind, widthMm: 40, heightMm: 40, depthMm: 40, radiusMm: 20, tubeMm: 8, segments: 24 },
    cylinder: { kind, widthMm: 32, heightMm: 56, depthMm: 32, radiusMm: 16, tubeMm: 8, segments: 24 },
    sphere: { kind, widthMm: 40, heightMm: 40, depthMm: 40, radiusMm: 20, tubeMm: 8, segments: 24 },
    torus: { kind, widthMm: 52, heightMm: 20, depthMm: 52, radiusMm: 20, tubeMm: 6, segments: 28 },
  };
  const base = defaults[kind];
  return {
    kind,
    widthMm: finite(partial.widthMm, base.widthMm, 0.5, 500),
    heightMm: finite(partial.heightMm, base.heightMm, 0.5, 500),
    depthMm: finite(partial.depthMm, base.depthMm, 0.5, 500),
    radiusMm: finite(partial.radiusMm, base.radiusMm, 0.25, 250),
    tubeMm: finite(partial.tubeMm, base.tubeMm, 0.25, 125),
    segments: Math.round(finite(partial.segments, base.segments, 6, 64)),
  };
}

function boxMesh(width: number, height: number, depth: number): FreePolyMesh {
  const x = width / 2;
  const y = height / 2;
  const z = depth / 2;
  return {
    vertices: [
      [-x, -y, -z], [x, -y, -z], [x, y, -z], [-x, y, -z],
      [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z],
    ],
    faces: [
      [4, 5, 6, 7],
      [1, 2, 6, 5],
      [3, 7, 6, 2],
      [0, 4, 7, 3],
      [0, 1, 5, 4],
      [0, 3, 2, 1],
    ],
  };
}

function cylinderMesh(radius: number, height: number, segments: number): FreePolyMesh {
  const n = Math.max(6, segments);
  const half = height / 2;
  const vertices: FreeVec3[] = [];
  for (let i = 0; i < n; i += 1) {
    const angle = (i / n) * Math.PI * 2;
    vertices.push([Math.cos(angle) * radius, -half, Math.sin(angle) * radius]);
  }
  for (let i = 0; i < n; i += 1) {
    const angle = (i / n) * Math.PI * 2;
    vertices.push([Math.cos(angle) * radius, half, Math.sin(angle) * radius]);
  }
  const faces: number[][] = [];
  for (let i = 0; i < n; i += 1) {
    const next = (i + 1) % n;
    faces.push([i, next, n + next, n + i]);
  }
  faces.push(Array.from({ length: n }, (_, i) => n + n - 1 - i));
  faces.push(Array.from({ length: n }, (_, i) => i));
  return { vertices, faces };
}

function sphereMesh(radius: number, segments: number): FreePolyMesh {
  const lon = Math.max(8, segments);
  const lat = Math.max(5, Math.round(lon * 0.55));
  const vertices: FreeVec3[] = [[0, radius, 0]];
  for (let ring = 1; ring < lat; ring += 1) {
    const phi = (ring / lat) * Math.PI;
    const y = Math.cos(phi) * radius;
    const r = Math.sin(phi) * radius;
    for (let i = 0; i < lon; i += 1) {
      const theta = (i / lon) * Math.PI * 2;
      vertices.push([Math.cos(theta) * r, y, Math.sin(theta) * r]);
    }
  }
  const bottom = vertices.length;
  vertices.push([0, -radius, 0]);
  const faces: number[][] = [];
  for (let i = 0; i < lon; i += 1) {
    const next = (i + 1) % lon;
    faces.push([0, 1 + i, 1 + next]);
  }
  for (let ring = 0; ring < lat - 2; ring += 1) {
    const a = 1 + ring * lon;
    const b = a + lon;
    for (let i = 0; i < lon; i += 1) {
      const next = (i + 1) % lon;
      faces.push([a + i, b + i, b + next, a + next]);
    }
  }
  const last = 1 + (lat - 2) * lon;
  for (let i = 0; i < lon; i += 1) {
    const next = (i + 1) % lon;
    faces.push([last + i, bottom, last + next]);
  }
  return { vertices, faces };
}

function torusMesh(radius: number, tube: number, segments: number): FreePolyMesh {
  const major = Math.max(8, segments);
  const minor = Math.max(5, Math.round(segments * 0.45));
  const safeTube = Math.min(tube, radius * 0.92);
  const vertices: FreeVec3[] = [];
  const faces: number[][] = [];
  for (let i = 0; i < major; i += 1) {
    const u = (i / major) * Math.PI * 2;
    for (let j = 0; j < minor; j += 1) {
      const v = (j / minor) * Math.PI * 2;
      const ring = radius + Math.cos(v) * safeTube;
      vertices.push([Math.cos(u) * ring, Math.sin(v) * safeTube, Math.sin(u) * ring]);
    }
  }
  for (let i = 0; i < major; i += 1) {
    const ni = (i + 1) % major;
    for (let j = 0; j < minor; j += 1) {
      const nj = (j + 1) % minor;
      faces.push([
        i * minor + j,
        ni * minor + j,
        ni * minor + nj,
        i * minor + nj,
      ]);
    }
  }
  return { vertices, faces };
}

export function createPrimitiveMesh(generator: FreePrimitiveGenerator): FreePolyMesh {
  if (generator.kind === 'box') return boxMesh(generator.widthMm, generator.heightMm, generator.depthMm);
  if (generator.kind === 'cylinder') return cylinderMesh(generator.radiusMm, generator.heightMm, generator.segments);
  if (generator.kind === 'sphere') return sphereMesh(generator.radiusMm, generator.segments);
  return torusMesh(generator.radiusMm, generator.tubeMm, generator.segments);
}

export function baseMeshOf(object: FreeModelObject): FreePolyMesh {
  if (object.mesh) return cloneMesh(object.mesh);
  return createPrimitiveMesh(object.generator || primitiveGenerator(
    object.kind === 'cylinder' || object.kind === 'sphere' || object.kind === 'torus' ? object.kind : 'box',
  ));
}

function edgeUse(mesh: FreePolyMesh): Map<string, { a: number; b: number; faces: number[] }> {
  const edges = new Map<string, { a: number; b: number; faces: number[] }>();
  mesh.faces.forEach((face, faceIndex) => {
    for (let i = 0; i < face.length; i += 1) {
      const a = face[i];
      const b = face[(i + 1) % face.length];
      if (a === b) continue;
      const key = edgeKey(a, b);
      const existing = edges.get(key);
      if (existing) existing.faces.push(faceIndex);
      else edges.set(key, { a: Math.min(a, b), b: Math.max(a, b), faces: [faceIndex] });
    }
  });
  return edges;
}

export function subdivideMesh(mesh: FreePolyMesh, levels = 1): FreePolyMesh {
  let current = cloneMesh(mesh);
  for (let level = 0; level < Math.max(0, Math.min(2, levels)); level += 1) {
    const vertices = current.vertices;
    const faces = current.faces.filter((face) => face.length >= 3);
    const edgeMap = edgeUse({ vertices, faces });
    const facePoints = faces.map((face) => average(face.map((index) => vertices[index])));
    const edgePoints = new Map<string, FreeVec3>();
    for (const [key, edge] of edgeMap) {
      const midpoint = scaleVec(add(vertices[edge.a], vertices[edge.b]), 0.5);
      if (edge.faces.length === 2) {
        const f1 = facePoints[edge.faces[0]];
        const f2 = facePoints[edge.faces[1]];
        edgePoints.set(key, scaleVec(add(add(vertices[edge.a], vertices[edge.b]), add(f1, f2)), 0.25));
      } else {
        edgePoints.set(key, midpoint);
      }
    }
    const vertexFaces = vertices.map<number[]>(() => []);
    const vertexEdges = vertices.map<string[]>(() => []);
    faces.forEach((face, faceIndex) => {
      for (let i = 0; i < face.length; i += 1) {
        const a = face[i];
        const b = face[(i + 1) % face.length];
        vertexFaces[a].push(faceIndex);
        vertexEdges[a].push(edgeKey(a, b));
      }
    });
    const movedVertices = vertices.map<FreeVec3>((point, vertexIndex) => {
      const adjacentFaces = vertexFaces[vertexIndex];
      const adjacentEdges = [...new Set(vertexEdges[vertexIndex])];
      if (!adjacentFaces.length) return point;
      const boundaryEdges = adjacentEdges
        .map((key) => edgeMap.get(key))
        .filter((edge): edge is { a: number; b: number; faces: number[] } => !!edge && edge.faces.length === 1);
      if (boundaryEdges.length >= 2) {
        const neighbours = boundaryEdges.slice(0, 2).map((edge) => (
          edge.a === vertexIndex ? vertices[edge.b] : vertices[edge.a]
        ));
        return scaleVec(add(scaleVec(point, 6), add(neighbours[0], neighbours[1])), 1 / 8);
      }
      const n = adjacentFaces.length;
      const faceAvg = average(adjacentFaces.map((index) => facePoints[index]));
      const edgeMidAvg = average(adjacentEdges.map((key) => {
        const edge = edgeMap.get(key)!;
        return scaleVec(add(vertices[edge.a], vertices[edge.b]), 0.5);
      }));
      if (n < 3) return edgeMidAvg;
      return scaleVec(
        add(add(faceAvg, scaleVec(edgeMidAvg, 2)), scaleVec(point, n - 3)),
        1 / n,
      );
    });
    const nextVertices: FreeVec3[] = [...movedVertices, ...facePoints];
    const edgePointIndex = new Map<string, number>();
    for (const [key, point] of edgePoints) {
      edgePointIndex.set(key, nextVertices.length);
      nextVertices.push(point);
    }
    const nextFaces: number[][] = [];
    faces.forEach((face, faceIndex) => {
      const facePointIndex = movedVertices.length + faceIndex;
      for (let i = 0; i < face.length; i += 1) {
        const prev = face[(i - 1 + face.length) % face.length];
        const currentVertex = face[i];
        const next = face[(i + 1) % face.length];
        nextFaces.push([
          currentVertex,
          edgePointIndex.get(edgeKey(currentVertex, next))!,
          facePointIndex,
          edgePointIndex.get(edgeKey(prev, currentVertex))!,
        ]);
      }
    });
    current = { vertices: nextVertices, faces: nextFaces };
  }
  return current;
}

function mirrorMesh(mesh: FreePolyMesh, axis: FreeAxis, offset: number): FreePolyMesh {
  const component = axis === 'X' ? 0 : axis === 'Y' ? 1 : 2;
  const mirrored = mesh.vertices.map<FreeVec3>((vertex) => {
    const copy: FreeVec3 = [vertex[0], vertex[1], vertex[2]];
    copy[component] = -copy[component] + offset;
    return copy;
  });
  return {
    vertices: [...mesh.vertices, ...mirrored],
    faces: [
      ...mesh.faces,
      ...mesh.faces.map((face) => face.map((index) => index + mesh.vertices.length).reverse()),
    ],
  };
}

function arrayMesh(mesh: FreePolyMesh, axis: FreeAxis, count: number, spacing: number): FreePolyMesh {
  const component = axis === 'X' ? 0 : axis === 'Y' ? 1 : 2;
  const vertices: FreeVec3[] = [];
  const faces: number[][] = [];
  for (let copyIndex = 0; copyIndex < count; copyIndex += 1) {
    const offset = copyIndex * spacing;
    const base = vertices.length;
    for (const vertex of mesh.vertices) {
      const next: FreeVec3 = [vertex[0], vertex[1], vertex[2]];
      next[component] += offset;
      vertices.push(next);
    }
    for (const face of mesh.faces) faces.push(face.map((index) => index + base));
  }
  return { vertices, faces };
}

export function evaluateObjectMesh(object: FreeModelObject): FreePolyMesh {
  let mesh = baseMeshOf(object);
  for (const modifier of object.modifiers) {
    if (!modifier.enabled) continue;
    if (modifier.kind === 'subdivision') mesh = subdivideMesh(mesh, modifier.levels);
    else if (modifier.kind === 'mirror') mesh = mirrorMesh(mesh, modifier.axis, modifier.offsetMm);
    else mesh = arrayMesh(mesh, modifier.axis, modifier.count, modifier.spacingMm);
  }
  return mesh;
}

export function evaluateFreeModel(document: FreeModelDocument): FreeEvaluatedObject[] {
  return document.objects
    .filter((object) => object.visible)
    .map((object) => ({ object, mesh: evaluateObjectMesh(object) }));
}

export function meshToTriangles(mesh: FreePolyMesh): [number, number, number][] {
  const triangles: [number, number, number][] = [];
  for (const face of mesh.faces) {
    for (let i = 1; i + 1 < face.length; i += 1) {
      triangles.push([face[0], face[i], face[i + 1]]);
    }
  }
  return triangles;
}

export function meshEdges(mesh: FreePolyMesh): [number, number][] {
  const edges: [number, number][] = [];
  const seen = new Set<string>();
  for (const face of mesh.faces) {
    for (let i = 0; i < face.length; i += 1) {
      const a = face[i];
      const b = face[(i + 1) % face.length];
      const key = edgeKey(a, b);
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push([a, b]);
    }
  }
  return edges;
}

function faceNormal(mesh: FreePolyMesh, face: number[]): FreeVec3 {
  const points = face.map((index) => mesh.vertices[index]).filter(Boolean);
  if (points.length < 3) return [0, 1, 0];
  let normal: FreeVec3 = [0, 0, 0];
  for (let i = 0; i < points.length; i += 1) {
    const current = points[i];
    const next = points[(i + 1) % points.length];
    normal = [
      normal[0] + (current[1] - next[1]) * (current[2] + next[2]),
      normal[1] + (current[2] - next[2]) * (current[0] + next[0]),
      normal[2] + (current[0] - next[0]) * (current[1] + next[1]),
    ];
  }
  return normalize(normal);
}

export function convertObjectToEditable(document: FreeModelDocument, objectId: string): FreeModelDocument {
  return {
    ...document,
    objects: document.objects.map((object) => {
      if (object.id !== objectId) return object;
      const mesh = evaluateObjectMesh(object);
      return {
        ...object,
        kind: object.kind === 'character-part' || object.kind === 'imported' ? object.kind : 'custom',
        generator: undefined,
        mesh,
        modifiers: [],
      };
    }),
  };
}

export function objectCanEditComponents(object: FreeModelObject): boolean {
  return Boolean(object.mesh) && !object.modifiers.some((modifier) => modifier.enabled);
}

export function extrudeMeshFace(mesh: FreePolyMesh, faceIndex: number, distanceMm: number): FreePolyMesh {
  const source = mesh.faces[faceIndex];
  if (!source || source.length < 3 || Math.abs(distanceMm) < 1e-5) return cloneMesh(mesh);
  const next = cloneMesh(mesh);
  const normal = faceNormal(next, source);
  const offset = scaleVec(normal, distanceMm);
  const created = new Map<number, number>();
  for (const vertexIndex of source) {
    created.set(vertexIndex, next.vertices.length);
    next.vertices.push(add(next.vertices[vertexIndex], offset));
  }
  const replacement: number[][] = [];
  for (let i = 0; i < source.length; i += 1) {
    const a = source[i];
    const b = source[(i + 1) % source.length];
    replacement.push([a, b, created.get(b)!, created.get(a)!]);
  }
  replacement.push(source.map((index) => created.get(index)!));
  next.faces.splice(faceIndex, 1, ...replacement);
  return next;
}

export function insetMeshFace(mesh: FreePolyMesh, faceIndex: number, amountMm: number): FreePolyMesh {
  const source = mesh.faces[faceIndex];
  if (!source || source.length < 3 || amountMm <= 0) return cloneMesh(mesh);
  const next = cloneMesh(mesh);
  const center = average(source.map((index) => next.vertices[index]));
  const created = new Map<number, number>();
  for (const vertexIndex of source) {
    const vertex = next.vertices[vertexIndex];
    const direction = sub(vertex, center);
    const len = length(direction);
    const safeAmount = Math.min(amountMm, len * 0.82);
    const inner = add(vertex, normalize(direction), -safeAmount);
    created.set(vertexIndex, next.vertices.length);
    next.vertices.push(inner);
  }
  const replacement: number[][] = [];
  for (let i = 0; i < source.length; i += 1) {
    const a = source[i];
    const b = source[(i + 1) % source.length];
    replacement.push([a, b, created.get(b)!, created.get(a)!]);
  }
  replacement.push(source.map((index) => created.get(index)!));
  next.faces.splice(faceIndex, 1, ...replacement);
  return next;
}

export function deleteMeshFaces(mesh: FreePolyMesh, faceIndices: number[]): FreePolyMesh {
  const remove = new Set(faceIndices);
  return {
    vertices: mesh.vertices.map((vertex) => [...vertex] as FreeVec3),
    faces: mesh.faces.filter((_, index) => !remove.has(index)).map((face) => face.slice()),
  };
}

export function smoothMeshVertices(mesh: FreePolyMesh, selectedVertices: number[], factor = 0.35): FreePolyMesh {
  const selected = new Set(selectedVertices);
  const neighbours = mesh.vertices.map<Set<number>>(() => new Set());
  for (const [a, b] of meshEdges(mesh)) {
    neighbours[a].add(b);
    neighbours[b].add(a);
  }
  const next = cloneMesh(mesh);
  for (const index of selected) {
    const adjacent = [...neighbours[index]].map((neighbor) => mesh.vertices[neighbor]);
    if (!adjacent.length) continue;
    const target = average(adjacent);
    next.vertices[index] = add(mesh.vertices[index], sub(target, mesh.vertices[index]), Math.max(0, Math.min(1, factor)));
  }
  return next;
}

function compactMesh(mesh: FreePolyMesh): FreePolyMesh {
  const used = new Set<number>();
  const faces = mesh.faces
    .map((face) => {
      const unique: number[] = [];
      for (const vertex of face) {
        if (!unique.includes(vertex)) unique.push(vertex);
        used.add(vertex);
      }
      return unique;
    })
    .filter((face) => face.length >= 3);
  const remap = new Map<number, number>();
  const vertices: FreeVec3[] = [];
  for (const [oldIndex, vertex] of mesh.vertices.entries()) {
    if (!used.has(oldIndex)) continue;
    remap.set(oldIndex, vertices.length);
    vertices.push([vertex[0], vertex[1], vertex[2]]);
  }
  return {
    vertices,
    faces: faces.map((face) => face.map((index) => remap.get(index)!).filter((index) => index !== undefined)),
  };
}

export function weldMeshVertices(mesh: FreePolyMesh, selectedVertices: number[]): FreePolyMesh {
  const selected = [...new Set(selectedVertices)].filter((index) => Number.isInteger(index) && mesh.vertices[index]);
  if (selected.length < 2) return cloneMesh(mesh);
  const target = selected[0];
  const center = average(selected.map((index) => mesh.vertices[index]));
  const remap = new Map<number, number>(selected.map((index) => [index, target]));
  const vertices = mesh.vertices.map((vertex, index) => {
    if (index === target) return center;
    return [...vertex] as FreeVec3;
  });
  const faces = mesh.faces.map((face) => {
    const unique: number[] = [];
    for (const index of face) {
      const mapped = remap.get(index) ?? index;
      if (!unique.includes(mapped)) unique.push(mapped);
    }
    return unique;
  }).filter((face) => face.length >= 3);
  return compactMesh({ vertices, faces });
}

export function fillMeshEdges(mesh: FreePolyMesh, selectedEdgeIndices: number[]): FreePolyMesh {
  const allEdges = meshEdges(mesh);
  const selected = selectedEdgeIndices
    .map((index) => allEdges[index])
    .filter((edge): edge is [number, number] => !!edge);
  if (selected.length < 3) return cloneMesh(mesh);
  const adjacency = new Map<number, number[]>();
  for (const [a, b] of selected) {
    adjacency.set(a, [...(adjacency.get(a) || []), b]);
    adjacency.set(b, [...(adjacency.get(b) || []), a]);
  }
  if ([...adjacency.values()].some((neighbours) => neighbours.length !== 2)) return cloneMesh(mesh);
  const start = selected[0][0];
  const face: number[] = [];
  let previous = -1;
  let current = start;
  for (let guard = 0; guard <= selected.length; guard += 1) {
    face.push(current);
    const neighbours = adjacency.get(current) || [];
    const next = neighbours.find((index) => index !== previous);
    if (next === undefined) break;
    if (next === start) {
      if (face.length !== selected.length) return cloneMesh(mesh);
      const existing = mesh.faces.some((item) => item.length === face.length && item.every((index) => face.includes(index)));
      if (existing) return cloneMesh(mesh);
      return {
        vertices: mesh.vertices.map((vertex) => [...vertex] as FreeVec3),
        faces: [...mesh.faces.map((item) => item.slice()), face],
      };
    }
    previous = current;
    current = next;
  }
  return cloneMesh(mesh);
}

/**
 * 从一条四边面边出发，沿对边穿过相邻四边面，形成连续循环切线。
 * 遇到非四边面、开放边界或已访问面时停止，避免退化拓扑。
 */
export function loopCutMeshEdge(mesh: FreePolyMesh, edgeIndex: number): FreePolyMesh {
  const edges = meshEdges(mesh);
  const startEdge = edges[edgeIndex];
  if (!startEdge) return cloneMesh(mesh);
  const edgeMap = edgeUse(mesh);
  const startKey = edgeKey(startEdge[0], startEdge[1]);
  const startUse = edgeMap.get(startKey);
  if (!startUse || !startUse.faces.length) return cloneMesh(mesh);
  const cuts: Array<{ faceIndex: number; entryA: number; entryB: number; oppositeA: number; oppositeB: number }> = [];
  const visitedFaces = new Set<number>();

  const faceEdgeIndex = (face: number[], a: number, b: number): number => {
    for (let index = 0; index < face.length; index += 1) {
      const x = face[index];
      const y = face[(index + 1) % face.length];
      if ((x === a && y === b) || (x === b && y === a)) return index;
    }
    return -1;
  };

  const walk = (firstFace: number): void => {
    let faceIndex = firstFace;
    let entryA = startEdge[0];
    let entryB = startEdge[1];
    for (let guard = 0; guard < mesh.faces.length; guard += 1) {
      if (faceIndex < 0 || visitedFaces.has(faceIndex)) return;
      const face = mesh.faces[faceIndex];
      if (!face || face.length !== 4) return;
      const entryIndex = faceEdgeIndex(face, entryA, entryB);
      if (entryIndex < 0) return;
      const a = face[entryIndex];
      const b = face[(entryIndex + 1) % 4];
      const oppositeA = face[(entryIndex + 2) % 4];
      const oppositeB = face[(entryIndex + 3) % 4];
      cuts.push({ faceIndex, entryA: a, entryB: b, oppositeA, oppositeB });
      visitedFaces.add(faceIndex);
      const oppositeKey = edgeKey(oppositeA, oppositeB);
      if (oppositeKey === startKey) return;
      const adjacent = edgeMap.get(oppositeKey)?.faces || [];
      const nextFace = adjacent.find((index) => index !== faceIndex);
      if (nextFace === undefined) return;
      faceIndex = nextFace;
      entryA = oppositeA;
      entryB = oppositeB;
    }
  };

  for (const faceIndex of startUse.faces) walk(faceIndex);
  if (!cuts.length) return cloneMesh(mesh);

  const next = cloneMesh(mesh);
  const midpoints = new Map<string, number>();
  const midpoint = (a: number, b: number): number => {
    const key = edgeKey(a, b);
    const existing = midpoints.get(key);
    if (existing !== undefined) return existing;
    const index = next.vertices.length;
    next.vertices.push(scaleVec(add(next.vertices[a], next.vertices[b]), 0.5));
    midpoints.set(key, index);
    return index;
  };
  const replacements = new Map<number, number[][]>();
  for (const cut of cuts) {
    const face = next.faces[cut.faceIndex];
    const entryIndex = faceEdgeIndex(face, cut.entryA, cut.entryB);
    if (entryIndex < 0 || face.length !== 4) continue;
    const v0 = face[entryIndex];
    const v1 = face[(entryIndex + 1) % 4];
    const v2 = face[(entryIndex + 2) % 4];
    const v3 = face[(entryIndex + 3) % 4];
    const m01 = midpoint(v0, v1);
    const m23 = midpoint(v2, v3);
    replacements.set(cut.faceIndex, [
      [v0, m01, m23, v3],
      [m01, v1, v2, m23],
    ]);
  }
  if (!replacements.size) return cloneMesh(mesh);
  return {
    vertices: next.vertices,
    faces: next.faces.flatMap((face, index) => replacements.get(index) || [face]),
  };
}

export function moveMeshVertices(mesh: FreePolyMesh, indices: number[], delta: FreeVec3): FreePolyMesh {
  const selected = new Set(indices);
  return {
    vertices: mesh.vertices.map((vertex, index) => (selected.has(index) ? add(vertex, delta) : [...vertex] as FreeVec3)),
    faces: mesh.faces.map((face) => face.slice()),
  };
}

export function createFreeModelObject(
  kind: FreePrimitiveKind,
  options: {
    name?: string;
    positionMm?: FreeVec3;
    color?: string;
    parameters?: Partial<FreePrimitiveGenerator>;
  } = {},
): FreeModelObject {
  const generator = primitiveGenerator(kind, options.parameters);
  const defaultY = kind === 'box' || kind === 'cylinder'
    ? generator.heightMm / 2
    : kind === 'sphere'
      ? generator.radiusMm
      : generator.tubeMm;
  return {
    id: nextId('obj'),
    name: options.name || ({ box: '立方体', cylinder: '圆柱体', sphere: '球体', torus: '圆环' } as const)[kind],
    kind,
    generator,
    modifiers: [],
    positionMm: options.positionMm || [0, defaultY, 0],
    rotationDeg: [0, 0, 0],
    scale: [1, 1, 1],
    color: options.color || DEFAULT_COLORS[0],
    visible: true,
  };
}

function characterPart(
  name: string,
  kind: FreePrimitiveKind,
  positionMm: FreeVec3,
  color: string,
  parameters: Partial<FreePrimitiveGenerator>,
): FreeModelObject {
  return {
    ...createFreeModelObject(kind, { name, positionMm, color, parameters }),
    kind: 'character-part',
  };
}

export function createFreeModelDocument(template: FreeModelDocument['template'] = 'general'): FreeModelDocument {
  const now = new Date().toISOString();
  if (template === 'empty') {
    return {
      format: 'yanzhi.free-model',
      version: 1,
      units: 'mm',
      name: '未命名模型',
      template,
      objects: [],
      selectedObjectId: '',
      updatedAt: now,
    };
  }
  if (template === 'character') {
    const objects = [
      characterPart('头部', 'sphere', [0, 154, 0], '#e2ae86', { radiusMm: 27, segments: 28 }),
      characterPart('躯干', 'cylinder', [0, 92, 0], '#4f8b9c', { radiusMm: 18, heightMm: 52, segments: 24 }),
      characterPart('左臂', 'cylinder', [-27, 96, 0], '#e2ae86', { radiusMm: 6, heightMm: 42, segments: 18 }),
      characterPart('右臂', 'cylinder', [27, 96, 0], '#e2ae86', { radiusMm: 6, heightMm: 42, segments: 18 }),
      characterPart('左腿', 'cylinder', [-10, 34, 0], '#4c6179', { radiusMm: 7, heightMm: 52, segments: 18 }),
      characterPart('右腿', 'cylinder', [10, 34, 0], '#4c6179', { radiusMm: 7, heightMm: 52, segments: 18 }),
      characterPart('左眼', 'sphere', [-9, 164, 23], '#24282d', { radiusMm: 3.2, segments: 12 }),
      characterPart('右眼', 'sphere', [9, 164, 23], '#24282d', { radiusMm: 3.2, segments: 12 }),
    ];
    return {
      format: 'yanzhi.free-model',
      version: 1,
      units: 'mm',
      name: 'Q 版人物体块',
      template,
      objects,
      selectedObjectId: objects[0].id,
      updatedAt: now,
    };
  }
  if (template === 'print') {
    const objects = [
      createFreeModelObject('box', { name: '打印基体', parameters: { widthMm: 60, heightMm: 28, depthMm: 40 }, color: '#58a99b' }),
    ];
    return {
      format: 'yanzhi.free-model',
      version: 1,
      units: 'mm',
      name: '自由打印件',
      template,
      objects,
      selectedObjectId: objects[0].id,
      updatedAt: now,
    };
  }
  const objects = [
    createFreeModelObject('box', {
      name: '主体',
      parameters: { widthMm: 52, heightMm: 36, depthMm: 44 },
      color: '#58a99b',
    }),
  ];
  return {
    format: 'yanzhi.free-model',
    version: 1,
    units: 'mm',
    name: '自由建模项目',
    template,
    objects,
    selectedObjectId: objects[0].id,
    updatedAt: now,
  };
}

function normalizeMesh(raw: unknown): FreePolyMesh | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const source = raw as { vertices?: unknown; faces?: unknown; uvs?: unknown };
  if (!Array.isArray(source.vertices) || !Array.isArray(source.faces)) return undefined;
  const vertices = source.vertices.slice(0, 8000).map((point, index) => vec3(point, [index, 0, 0]));
  const faces: number[][] = [];
  for (const rawFace of source.faces.slice(0, 16000)) {
    if (!Array.isArray(rawFace)) continue;
    const face = rawFace
      .slice(0, 32)
      .map((index) => Math.round(Number(index)))
      .filter((index) => Number.isInteger(index) && index >= 0 && index < vertices.length);
    if (face.length >= 3) faces.push([...new Set(face)]);
  }
  if (!vertices.length || !faces.length) return undefined;
  const rawUvs = Array.isArray(source.uvs) ? source.uvs : undefined;
  const uvs = rawUvs && rawUvs.length === vertices.length
    ? rawUvs.map((uv) => {
      const pair = uv as [number, number];
      return [
        finite(Array.isArray(uv) ? pair?.[0] : Number.NaN, 0, -4, 5),
        finite(Array.isArray(uv) ? pair?.[1] : Number.NaN, 0, -4, 5),
      ] as [number, number];
    })
    : undefined;
  const mesh: FreePolyMesh = { vertices, faces };
  if (uvs) mesh.uvs = uvs;
  return mesh;
}

function normalizeModifier(raw: unknown, index: number): FreeModifier | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  const id = typeof source.id === 'string' && source.id ? source.id : `modifier_${index + 1}`;
  const enabled = source.enabled !== false;
  if (source.kind === 'subdivision') {
    return { id, kind: 'subdivision', enabled, levels: Number(source.levels) >= 2 ? 2 : 1 };
  }
  const axis: FreeAxis = source.axis === 'Y' || source.axis === 'Z' ? source.axis : 'X';
  if (source.kind === 'mirror') {
    return { id, kind: 'mirror', enabled, axis, offsetMm: finite(source.offsetMm, 0) };
  }
  if (source.kind === 'array') {
    return {
      id,
      kind: 'array',
      enabled,
      axis,
      count: Math.round(finite(source.count, 3, 2, 8)),
      spacingMm: finite(source.spacingMm, 30, 0.1, 500),
    };
  }
  return null;
}

function normalizeObject(raw: unknown, index: number): FreeModelObject | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  const id = typeof source.id === 'string' && source.id ? source.id : `object_${index + 1}`;
  const kindValue = String(source.kind || 'box');
  const kind: FreeModelObject['kind'] = ['box', 'cylinder', 'sphere', 'torus', 'character-part', 'imported', 'custom'].includes(kindValue)
    ? kindValue as FreeModelObject['kind']
    : 'box';
  const generatorRaw = source.generator && typeof source.generator === 'object'
    ? source.generator as Partial<FreePrimitiveGenerator>
    : undefined;
  const rawGeneratorKind = String(generatorRaw?.kind || '');
  const primitiveKind: FreePrimitiveKind = rawGeneratorKind === 'cylinder'
    || rawGeneratorKind === 'sphere'
    || rawGeneratorKind === 'torus'
    || rawGeneratorKind === 'box'
    ? rawGeneratorKind
    : kind === 'cylinder' || kind === 'sphere' || kind === 'torus'
      ? kind
      : 'box';
  const mesh = normalizeMesh(source.mesh);
  const generator = !mesh ? primitiveGenerator(primitiveKind, generatorRaw) : undefined;
  const modifiers = Array.isArray(source.modifiers)
    ? source.modifiers.map(normalizeModifier).filter((item): item is FreeModifier => !!item)
    : [];
  return {
    id,
    name: typeof source.name === 'string' && source.name.trim() ? source.name.trim().slice(0, 60) : `对象 ${index + 1}`,
    kind,
    ...(generator ? { generator } : {}),
    ...(mesh ? { mesh } : {}),
    modifiers,
    positionMm: vec3(source.positionMm, [0, 0, 0]),
    rotationDeg: vec3(source.rotationDeg, [0, 0, 0], -3600, 3600),
    scale: vec3(source.scale, [1, 1, 1], 0.01, 100),
    color: typeof source.color === 'string' && /^#[0-9a-f]{6}$/i.test(source.color) ? source.color : '#58a99b',
    ...(normalizeFreeMaterial(source.material) ? { material: normalizeFreeMaterial(source.material) } : {}),
    visible: source.visible !== false,
    ...(source.locked === true ? { locked: true } : {}),
  };
}

export function normalizeFreeModelDocument(raw: unknown): FreeModelDocument | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  if (source.format !== 'yanzhi.free-model' || Number(source.version) !== 1) return null;
  const objects = Array.isArray(source.objects)
    ? source.objects.slice(0, 120).map(normalizeObject).filter((item): item is FreeModelObject => !!item)
    : [];
  const template = source.template === 'empty'
    || source.template === 'character'
    || source.template === 'print'
    ? source.template
    : objects.length ? 'general' : 'empty';
  const selected = typeof source.selectedObjectId === 'string'
    && objects.some((object) => object.id === source.selectedObjectId)
    ? source.selectedObjectId
    : objects[0]?.id || '';
  return {
    format: 'yanzhi.free-model',
    version: 1,
    units: 'mm',
    name: typeof source.name === 'string' && source.name.trim() ? source.name.trim().slice(0, 60) : '未命名模型',
    template,
    objects,
    selectedObjectId: selected,
    updatedAt: typeof source.updatedAt === 'string' ? source.updatedAt : new Date().toISOString(),
  };
}

export function createDefaultFreeMaterial(): FreeModelMaterial {
  return {
    projection: 'box',
    tile: [1, 1],
    offset: [0, 0],
    rotationDeg: 0,
    diffuse: 1,
    roughness: 0.56,
    metalness: 0.06,
    emissive: '#000000',
    emissiveIntensity: 0,
    opacity: 1,
  };
}

function hexColor(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}

function normalizeTextureLayer(raw: unknown): FreeTextureLayer | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const source = raw as Record<string, unknown>;
  const kind = String(source.kind || '');
  if (!['noise', 'gradient', 'checker', 'brick', 'image'].includes(kind)) return undefined;
  const direction = source.direction === 'v' || source.direction === 'radial' ? source.direction : 'u';
  const image = typeof source.image === 'string' && /^data:image\/(png|jpe?g|webp);base64,[a-z0-9+/=]+$/i.test(source.image)
    ? source.image
    : undefined;
  if (kind === 'image' && !image) return undefined;
  return {
    kind: kind as FreeTextureKind,
    ...(image ? { image } : {}),
    colorA: hexColor(source.colorA, '#d8cdb8'),
    colorB: hexColor(source.colorB, '#7c6f58'),
    scale: Math.round(finite(source.scale, 4, 1, 16) * 10) / 10,
    softness: finite(source.softness, 0.12, 0, 1),
    seed: Math.round(finite(source.seed, 7, 0, 999999)),
    direction,
  };
}

function normalizePaintLayer(raw: unknown): FreePaintLayer | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const source = raw as Record<string, unknown>;
  if (typeof source.image !== 'string' || !/^data:image\/png;base64,/.test(source.image)) return undefined;
  const resolution = Math.round(finite(source.resolution, 512, 128, 1024));
  return {
    resolution: [128, 256, 512, 1024].includes(resolution) ? resolution : 512,
    image: source.image,
  };
}

export function normalizeFreeMaterial(raw: unknown): FreeModelMaterial | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const source = raw as Record<string, unknown>;
  const projection = String(source.projection || '');
  const texture = normalizeTextureLayer(source.texture);
  const paint = normalizePaintLayer(source.paint);
  const seams = Array.isArray(source.seams)
    ? source.seams
      .map((edge) => (Array.isArray(edge)
        ? [Math.round(Number(edge[0])), Math.round(Number(edge[1]))] as [number, number]
        : null))
      .filter((edge): edge is [number, number] => !!edge
        && Number.isInteger(edge[0]) && Number.isInteger(edge[1]) && edge[0] >= 0 && edge[1] > edge[0])
      .slice(0, 4000)
    : [];
  return {
    projection: (['box', 'cylindrical', 'spherical', 'planar', 'uvw'].includes(projection)
      ? projection
      : 'box') as FreeUvProjection,
    tile: [finite(source.tile && (source.tile as [number, number])[0], 1, 0.01, 32), finite(source.tile && (source.tile as [number, number])[1], 1, 0.01, 32)],
    offset: [finite(source.offset && (source.offset as [number, number])[0], 0, -16, 16), finite(source.offset && (source.offset as [number, number])[1], 0, -16, 16)],
    rotationDeg: finite(source.rotationDeg, 0, -360, 360),
    diffuse: finite(source.diffuse, 1, 0, 1.5),
    roughness: finite(source.roughness, 0.56, 0.02, 1),
    metalness: finite(source.metalness, 0.06, 0, 1),
    emissive: hexColor(source.emissive, '#000000'),
    emissiveIntensity: finite(source.emissiveIntensity, 0, 0, 4),
    opacity: finite(source.opacity, 1, 0.04, 1),
    ...(texture ? { texture } : {}),
    ...(paint ? { paint } : {}),
    ...(seams.length ? { seams } : {}),
  };
}

export function createModifier(kind: FreeModifier['kind']): FreeModifier {
  const id = nextId('mod');
  if (kind === 'subdivision') return { id, kind, enabled: true, levels: 1 };
  if (kind === 'mirror') return { id, kind, enabled: true, axis: 'X', offsetMm: 0 };
  return { id, kind, enabled: true, axis: 'X', count: 3, spacingMm: 60 };
}

export function removeModifier(document: FreeModelDocument, objectId: string, modifierId: string): FreeModelDocument {
  return {
    ...document,
    objects: document.objects.map((object) => object.id === objectId
      ? { ...object, modifiers: object.modifiers.filter((modifier) => modifier.id !== modifierId) }
      : object),
  };
}

export function updateModifier(
  document: FreeModelDocument,
  objectId: string,
  modifierId: string,
  patch: Partial<FreeModifier>,
): FreeModelDocument {
  return {
    ...document,
    objects: document.objects.map((object) => object.id !== objectId
      ? object
      : {
          ...object,
          modifiers: object.modifiers.map((modifier) => modifier.id === modifierId
            ? { ...modifier, ...patch } as FreeModifier
            : modifier),
        }),
  };
}

export function computeFreeMeshStats(objects: FreeEvaluatedObject[]): FreeMeshStats {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let vertices = 0;
  let faces = 0;
  let triangles = 0;
  const edges = new Set<string>();
  for (const item of objects) {
    vertices += item.mesh.vertices.length;
    faces += item.mesh.faces.length;
    triangles += item.mesh.faces.reduce((sum, face) => sum + Math.max(0, face.length - 2), 0);
    for (const [a, b] of meshEdges(item.mesh)) edges.add(`${item.object.id}:${a}:${b}`);
    for (const vertex of item.mesh.vertices) {
      const rotated = rotateDegrees([
        vertex[0] * item.object.scale[0],
        vertex[1] * item.object.scale[1],
        vertex[2] * item.object.scale[2],
      ], item.object.rotationDeg);
      const x = rotated[0] + item.object.positionMm[0];
      const y = rotated[1] + item.object.positionMm[1];
      const z = rotated[2] + item.object.positionMm[2];
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
  }
  if (!Number.isFinite(minX)) {
    return { vertices: 0, faces: 0, triangles: 0, edges: 0, sizeMm: [0, 0, 0], minMm: [0, 0, 0], maxMm: [0, 0, 0] };
  }
  return {
    vertices,
    faces,
    triangles,
    edges: edges.size,
    sizeMm: [round(maxX - minX, 1), round(maxY - minY, 1), round(maxZ - minZ, 1)],
    minMm: [round(minX, 2), round(minY, 2), round(minZ, 2)],
    maxMm: [round(maxX, 2), round(maxY, 2), round(maxZ, 2)],
  };
}

export function freeModelStats(document: FreeModelDocument): FreeMeshStats {
  return computeFreeMeshStats(evaluateFreeModel(document));
}

export function faceNormalOf(mesh: FreePolyMesh, faceIndex: number): FreeVec3 {
  const face = mesh.faces[faceIndex];
  return face ? faceNormal(mesh, face) : [0, 1, 0];
}

export function distance3(a: FreeVec3, b: FreeVec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function vectorDot(a: FreeVec3, b: FreeVec3): number {
  return dot(a, b);
}

export function vectorCross(a: FreeVec3, b: FreeVec3): FreeVec3 {
  return cross(a, b);
}
