import {
  EdgeFinder,
  FaceFinder,
  Plane,
  assembleWire,
  compoundShapes,
  draw,
  drawCircle,
  drawRectangle,
  drawRoundedRectangle,
  exportSTEP,
  genericSweep,
  importSTEP,
  importSTLAsMesh,
  isShape3D,
  makeLine,
  measureArea,
  measureVolume,
  type Drawing,
  type MeshShape,
  type Shape3D,
  type Sketch,
} from 'replicad';
import type {
  CadDocument,
  CadEdgeTarget,
  CadExtrudeFeature,
  CadExtrudeProfile,
  CadFeature,
  CadImportFeature,
  CadLinearPatternFeature,
  CadCircularPatternFeature,
  CadLoftFeature,
  CadPlane,
  CadRevolveFeature,
  CadSheetMetalFeature,
  CadSweepFeature,
} from './cadDocument';

const PLANE_CONFIG: Record<CadPlane, {
  xDir: [number, number, number];
  normal: [number, number, number];
  origin: (offset: number) => [number, number, number];
}> = {
  XY: {
    xDir: [1, 0, 0],
    normal: [0, 0, 1],
    origin: (offset) => [0, 0, offset],
  },
  XZ: {
    xDir: [1, 0, 0],
    normal: [0, -1, 0],
    origin: (offset) => [0, offset, 0],
  },
  YZ: {
    xDir: [0, 1, 0],
    normal: [1, 0, 0],
    origin: (offset) => [offset, 0, 0],
  },
};

export interface CadMeshPayload {
  vertices: Float32Array;
  normals: Float32Array;
  triangles: Uint32Array;
  edgeLines: Float32Array;
  edgeIds: Uint32Array;
  edges: Array<{
    id: number;
    centerThree: [number, number, number];
    pickPointMm: [number, number, number];
    lengthMm: number;
  }>;
  volumeMm3: number;
  surfaceAreaMm2: number;
  sizeMm: [number, number, number];
  boundsMm: {
    min: [number, number, number];
    max: [number, number, number];
  };
  featureCount: number;
  faceCount: number;
  triangleCount: number;
  kernel: 'opencascade-wasm';
  geometryMode: 'brep' | 'mesh';
}

export class CadEvaluationError extends Error {
  readonly featureId: string;
  readonly featureName: string;
  readonly featureIndex: number;
  readonly causeMessage: string;

  constructor(feature: CadFeature, featureIndex: number, cause: unknown) {
    const causeMessage = cause instanceof Error ? cause.message : String(cause);
    super(`「${feature.name}」计算失败：${causeMessage}`);
    this.name = 'CadEvaluationError';
    this.featureId = feature.id;
    this.featureName = feature.name;
    this.featureIndex = featureIndex;
    this.causeMessage = causeMessage;
  }
}

function disposeShape(shape: Shape3D | null | undefined): void {
  if (!shape) return;
  try {
    shape.delete();
  } catch {
    // A previous boolean may have already released the underlying OCCT shape.
  }
}

function polygonDrawing(points: ReadonlyArray<readonly [number, number]>): Drawing {
  const normalized = points.map((point) => [Number(point[0]), Number(point[1])] as [number, number]);
  if (normalized.length < 3) throw new Error('闭合轮廓至少需要 3 个点');
  const deduped: [number, number][] = [];
  for (const point of normalized) {
    const previous = deduped.at(-1);
    if (previous && Math.hypot(point[0] - previous[0], point[1] - previous[1]) < 1e-9) continue;
    deduped.push(point);
  }
  if (deduped.length < 3) throw new Error('闭合轮廓至少需要 3 个不同点');
  const first = deduped[0];
  const last = deduped.at(-1)!;
  if (first[0] === last[0] && first[1] === last[1]) deduped.pop();
  if (deduped.length < 3) throw new Error('闭合轮廓至少需要 3 个不同点');
  let pen = draw(deduped[0]);
  for (const point of deduped.slice(1)) pen = pen.lineTo(point);
  return pen.close();
}

function drawingForProfile(profile: CadExtrudeProfile): Drawing {
  if (profile.kind === 'circle') {
    if (!(profile.radiusMm > 0)) throw new Error('圆半径必须大于 0');
    return drawCircle(profile.radiusMm).translate(profile.center);
  }
  if (profile.kind === 'polygon') return polygonDrawing(profile.points);
  if (!(profile.widthMm > 0) || !(profile.heightMm > 0)) {
    throw new Error('矩形宽和高必须大于 0');
  }
  const maxRadius = Math.max(0, Math.min(profile.widthMm, profile.heightMm) / 2 - 0.001);
  const radius = Math.min(Math.max(0, profile.cornerRadiusMm), maxRadius);
  const drawing = radius > 0
    ? drawRoundedRectangle(profile.widthMm, profile.heightMm, radius)
    : drawRectangle(profile.widthMm, profile.heightMm);
  return drawing.translate(profile.center);
}

function extrudeTool(feature: CadExtrudeFeature): Shape3D {
  if (!(feature.depthMm > 0)) throw new Error('拉伸深度必须大于 0');
  const config = PLANE_CONFIG[feature.plane];
  const plane = new Plane(config.origin(feature.offsetMm), config.xDir, config.normal);
  try {
    const sketch = drawingForProfile(feature.profile).sketchOnPlane(plane);
    const signedDepth = feature.direction === 'reverse' ? -feature.depthMm : feature.depthMm;
    return sketch.extrude(signedDepth) as Shape3D;
  } finally {
    plane.delete();
  }
}

function revolveTool(feature: CadRevolveFeature): Shape3D {
  if (feature.profile.length < 3) throw new Error('旋转剖面至少需要 3 个点');
  if (feature.profile.some((point) => !Number.isFinite(point[0]) || point[0] < 0)) {
    throw new Error('旋转剖面的径向坐标必须大于等于 0');
  }
  const sketch = polygonDrawing(feature.profile).sketchOnPlane('XY');
  const revolved = sketch.revolve('Y', { angle: feature.angleDeg }) as Shape3D;
  const upright = revolved.rotate(90, [0, 0, 0], [1, 0, 0]) as Shape3D;
  disposeShape(revolved);
  return upright;
}

function appendArc(
  points: CadPoint2Like[],
  centerX: number,
  centerY: number,
  radius: number,
  startDeg: number,
  endDeg: number,
  segments = 8,
): void {
  for (let index = 0; index <= segments; index += 1) {
    const t = index / segments;
    const angle = (startDeg + (endDeg - startDeg) * t) * Math.PI / 180;
    points.push([
      centerX + Math.cos(angle) * radius,
      centerY + Math.sin(angle) * radius,
    ]);
  }
}

type CadPoint2Like = [number, number];

function sheetMetalProfile(feature: CadSheetMetalFeature): CadPoint2Like[] {
  const thickness = Math.min(
    Math.max(0.1, feature.thicknessMm),
    Math.max(0.2, Math.min(feature.baseLengthMm, feature.flangeHeightMm) / 2),
  );
  const base = Math.max(thickness * 2, feature.baseLengthMm);
  const height = Math.max(thickness * 2, feature.flangeHeightMm);
  const radius = Math.min(
    Math.max(0.1, feature.bendRadiusMm),
    Math.max(0.1, Math.min(base, height) / 2 - thickness),
  );
  const points: CadPoint2Like[] = [];
  if (feature.mode === 'U') {
    points.push([0, 0], [base, 0], [base, height], [base - thickness, height]);
    points.push([base - thickness, thickness + radius]);
    appendArc(
      points,
      base - thickness - radius,
      thickness + radius,
      radius,
      0,
      -90,
    );
    points.push([thickness + radius, thickness]);
    appendArc(
      points,
      thickness + radius,
      thickness + radius,
      radius,
      -90,
      -180,
    );
    points.push([thickness, height], [0, height]);
    return points;
  }
  if (feature.mode === 'Z') {
    points.push(
      [0, 0],
      [base, 0],
      [base, -height],
      [base - thickness, -height],
      [base - thickness, thickness],
      [thickness + radius, thickness],
    );
    appendArc(
      points,
      thickness + radius,
      thickness + radius,
      radius,
      -90,
      -180,
    );
    points.push([thickness, height], [0, height]);
    return points;
  }
  points.push([0, 0], [base, 0], [base, thickness], [thickness + radius, thickness]);
  appendArc(
    points,
    thickness + radius,
    thickness + radius,
    radius,
    -90,
    -180,
  );
  points.push([thickness, height], [0, height]);
  return points;
}

function sheetMetalTool(feature: CadSheetMetalFeature): Shape3D {
  if (!(feature.widthMm > 0)) throw new Error('钣金宽度必须大于 0');
  if (!(feature.baseLengthMm > 0) || !(feature.flangeHeightMm > 0)) {
    throw new Error('钣金基体长度和翻边高度必须大于 0');
  }
  if (!(feature.thicknessMm > 0)) throw new Error('钣金厚度必须大于 0');
  const sketch = polygonDrawing(sheetMetalProfile(feature)).sketchOnPlane('XY');
  return sketch.extrude(feature.widthMm) as Shape3D;
}

function loftTool(feature: CadLoftFeature): Shape3D {
  if (feature.sections.length < 2) throw new Error('放样至少需要两个截面');
  const config = PLANE_CONFIG[feature.plane];
  const sketches = feature.sections.map((section): Sketch => {
    const plane = new Plane(config.origin(section.offsetMm), config.xDir, config.normal);
    try {
      return drawingForProfile(section.profile).sketchOnPlane(plane) as Sketch;
    } finally {
      plane.delete();
    }
  });
  const [first, ...rest] = sketches;
  if (!rest.length) throw new Error('放样截面不足');
  return first.loftWith(rest, { ruled: feature.ruled }, feature.surfaceOnly) as Shape3D;
}

function sweepTool(feature: CadSweepFeature): Shape3D {
  if (feature.pathPointsMm.length < 2) throw new Error('扫描路径至少需要两个点');
  const profileSketch = drawingForProfile(feature.profile).sketchOnPlane('XY') as Sketch;
  const edges = [];
  for (let index = 1; index < feature.pathPointsMm.length; index += 1) {
    const start = feature.pathPointsMm[index - 1];
    const end = feature.pathPointsMm[index];
    if (Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]) < 1e-6) {
      throw new Error(`扫描路径第 ${index} 段长度为 0`);
    }
    edges.push(makeLine(start, end));
  }
  const spine = assembleWire(edges);
  try {
    return genericSweep(
      profileSketch.wire,
      spine,
      {
        frenet: feature.frenet,
        transitionMode: 'round',
        forceProfileSpineOthogonality: true,
      },
    ) as Shape3D;
  } finally {
    profileSketch.delete();
    spine.delete();
  }
}

function combineShape(
  current: Shape3D,
  tool: Shape3D,
  operation: 'add' | 'cut',
): Shape3D {
  try {
    return operation === 'cut' ? current.cut(tool) : current.fuse(tool);
  } finally {
    disposeShape(tool);
  }
}

function axisVector(axis: 'X' | 'Y' | 'Z'): [number, number, number] {
  if (axis === 'X') return [1, 0, 0];
  if (axis === 'Y') return [0, 1, 0];
  return [0, 0, 1];
}

function compoundAsShape(shapes: Shape3D[]): Shape3D {
  if (shapes.length === 1) return shapes[0];
  const compound = compoundShapes(shapes);
  if (!isShape3D(compound)) throw new Error('组合多个实体后没有得到三维形状');
  return compound as Shape3D;
}

function applyTransform(
  feature: Extract<CadFeature, { kind: 'transform' }>,
  current: Shape3D,
): Shape3D {
  let shape = current;
  for (let axis = 0; axis < 3; axis += 1) {
    const angle = feature.rotateDeg[axis];
    if (Math.abs(angle) < 1e-9) continue;
    const direction: [number, number, number] = axis === 0
      ? [1, 0, 0]
      : axis === 1
        ? [0, 1, 0]
        : [0, 0, 1];
    const next = shape.rotate(angle, [0, 0, 0], direction) as Shape3D;
    if (shape !== current) disposeShape(shape);
    shape = next;
  }
  if (feature.translateMm.some((value) => Math.abs(value) > 1e-9)) {
    const next = shape.translate(feature.translateMm) as Shape3D;
    if (shape !== current) disposeShape(shape);
    shape = next;
  }
  return shape;
}

function applyLinearPattern(
  feature: CadLinearPatternFeature,
  current: Shape3D,
): Shape3D {
  const vector = axisVector(feature.axis);
  const copies: Shape3D[] = [current];
  for (let index = 1; index < feature.count; index += 1) {
    const distance = feature.spacingMm * index;
    copies.push(
      current.clone().translate([
        vector[0] * distance,
        vector[1] * distance,
        vector[2] * distance,
      ]) as Shape3D,
    );
  }
  return compoundAsShape(copies);
}

function applyCircularPattern(
  feature: CadCircularPatternFeature,
  current: Shape3D,
): Shape3D {
  const direction = axisVector(feature.axis);
  const step = feature.angleDeg >= 359.999
    ? feature.angleDeg / feature.count
    : feature.angleDeg / Math.max(1, feature.count - 1);
  const copies: Shape3D[] = [current];
  for (let index = 1; index < feature.count; index += 1) {
    copies.push(current.clone().rotate(step * index, [0, 0, 0], direction) as Shape3D);
  }
  return compoundAsShape(copies);
}

function applyMirror(
  feature: Extract<CadFeature, { kind: 'mirror' }>,
  current: Shape3D,
): Shape3D {
  const mirrored = current.clone().mirror(feature.plane, [0, 0, 0]) as Shape3D;
  return compoundAsShape([current, mirrored]);
}

function decodeBase64(source: string): Uint8Array {
  if (typeof atob !== 'function') throw new Error('当前环境不支持 STEP/STL 解码');
  const binary = atob(source);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function bytesAsArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

async function applyImport(feature: CadImportFeature, bodies: Shape3D[]): Promise<Shape3D> {
  if (feature.kind === 'import-stl') {
    throw new Error('STL 属于网格模式，不能与 B-Rep 特征混算');
  }
  const bytes = decodeBase64(feature.sourceBase64);
  if (!bytes.length) throw new Error('导入文件内容为空');
  const blob = new Blob([bytesAsArrayBuffer(bytes)], {
    type: feature.kind === 'import-step' ? 'model/step' : 'model/stl',
  });
  const imported = await importSTEP(blob);
  if (!isShape3D(imported)) throw new Error('导入文件没有生成三维实体');
  const shape = imported as Shape3D;
  if (feature.merge) {
    if (!bodies.length) return shape;
    const active = bodies.at(-1)!;
    const merged = active.fuse(shape);
    disposeShape(shape);
    disposeShape(active);
    bodies[bodies.length - 1] = merged;
    return merged;
  }
  bodies.push(shape);
  return bodies.at(-1)!;
}

function edgeFinderForTarget(
  shape: Shape3D,
  target: CadEdgeTarget,
  edgeId?: number,
  edgePointMm?: [number, number, number],
): ((finder: EdgeFinder) => EdgeFinder) | null {
  if (target === 'all') return null;
  if (target === 'edge') {
    let edge: (typeof shape.edges)[number] | null = null;
    if (edgePointMm) {
      const finder = new EdgeFinder().atDistance(0, edgePointMm, 0.2);
      const matches = finder.find(shape);
      finder.delete();
      edge = matches[0] || null;
    } else if (edgeId !== undefined) {
      edge = shape.edges.find((item) => item.hashCode === edgeId) || null;
    }
    if (!edge) throw new Error('选中的边在当前实体中不存在');
    return (finder) => finder.inList([edge]);
  }
  if (target === 'vertical') {
    return (finder) => finder.atAngleWith('Z', 0);
  }
  const bounds = shape.boundingBox.bounds;
  const z = target === 'top' ? bounds[1][2] : bounds[0][2];
  return (finder) => finder.inPlane('XY', z);
}

function applyFillet(
  feature: Extract<CadFeature, { kind: 'fillet' }>,
  current: Shape3D,
): Shape3D {
  if (!(feature.radiusMm > 0)) throw new Error('圆角半径必须大于 0');
  const filter = edgeFinderForTarget(
    current,
    feature.target,
    feature.edgeId,
    feature.edgePointMm,
  );
  return filter
    ? current.fillet(feature.radiusMm, filter)
    : current.fillet(feature.radiusMm);
}

function applyChamfer(
  feature: Extract<CadFeature, { kind: 'chamfer' }>,
  current: Shape3D,
): Shape3D {
  if (!(feature.distanceMm > 0)) throw new Error('倒角距离必须大于 0');
  const filter = edgeFinderForTarget(
    current,
    feature.target,
    feature.edgeId,
    feature.edgePointMm,
  );
  return filter
    ? current.chamfer(feature.distanceMm, filter)
    : current.chamfer(feature.distanceMm);
}

function applyShell(
  feature: Extract<CadFeature, { kind: 'shell' }>,
  current: Shape3D,
): Shape3D {
  if (!(feature.thicknessMm > 0)) throw new Error('抽壳厚度必须大于 0');
  const bounds = current.boundingBox.bounds;
  const z = feature.openFace === 'top' ? bounds[1][2] : bounds[0][2];
  const finder = new FaceFinder().inPlane('XY', z);
  return current.shell({ filter: finder, thickness: feature.thicknessMm });
}

async function evaluateFeature(feature: CadFeature, bodies: Shape3D[]): Promise<void> {
  if (feature.kind === 'import-step' || feature.kind === 'import-stl') {
    await applyImport(feature, bodies);
    return;
  }
  if (
    feature.kind === 'extrude'
    || feature.kind === 'revolve'
    || feature.kind === 'sheet-metal'
    || feature.kind === 'loft'
    || feature.kind === 'sweep'
  ) {
    const tool = feature.kind === 'extrude'
      ? extrudeTool(feature)
      : feature.kind === 'revolve'
        ? revolveTool(feature as CadRevolveFeature)
        : feature.kind === 'sheet-metal'
          ? sheetMetalTool(feature)
          : feature.kind === 'loft'
            ? loftTool(feature)
            : sweepTool(feature as CadSweepFeature);
    if (feature.operation === 'new') {
      bodies.push(tool);
      return;
    }
    const active = bodies.at(-1);
    if (!active) throw new Error('增料或切除前没有可用的基础实体');
    const combined = combineShape(active, tool, feature.operation);
    disposeShape(active);
    bodies[bodies.length - 1] = combined;
    return;
  }

  const active = bodies.at(-1);
  if (!active) throw new Error('该特征前没有实体');
  let next: Shape3D;
  if (feature.kind === 'fillet') next = applyFillet(feature, active);
  else if (feature.kind === 'chamfer') next = applyChamfer(feature, active);
  else if (feature.kind === 'shell') next = applyShell(feature, active);
  else if (feature.kind === 'transform') next = applyTransform(feature, active);
  else if (feature.kind === 'linear-pattern') next = applyLinearPattern(feature, active);
  else if (feature.kind === 'circular-pattern') next = applyCircularPattern(feature, active);
  else if (feature.kind === 'mirror') next = applyMirror(feature, active);
  else throw new Error('当前特征不能作用到实体');
  if (next !== active) disposeShape(active);
  bodies[bodies.length - 1] = next;
}

export async function evaluateCadShape(
  document: CadDocument,
  rollbackIndex = document.features.length - 1,
): Promise<Shape3D> {
  const limit = Math.min(document.features.length, Math.max(0, rollbackIndex + 1));
  if (document.features.length === 0) throw new Error('零件还没有特征，请先创建第一个拉伸或旋转体');
  const bodies: Shape3D[] = [];
  for (let index = 0; index < limit; index += 1) {
    const feature = document.features[index];
    try {
      await evaluateFeature(feature, bodies);
    } catch (error) {
      for (const body of bodies) disposeShape(body);
      throw new CadEvaluationError(feature, index, error);
    }
  }
  if (!bodies.length) throw new Error('回滚位置之前没有可显示实体');
  if (bodies.length === 1) return bodies[0];
  const result = compoundAsShape(bodies);
  // The compound owns its child topology. Wrappers are intentionally not
  // deleted here to avoid invalidating the returned OCCT shape.
  return result;
}

function mapCadPointToThree(x: number, y: number, z: number): [number, number, number] {
  return [x, z, -y];
}

function mapVectorArray(values: ArrayLike<number>): Float32Array {
  const result = new Float32Array(Math.floor(values.length / 3) * 3);
  for (let index = 0, out = 0; index + 2 < values.length; index += 3, out += 3) {
    const mapped = mapCadPointToThree(values[index], values[index + 1], values[index + 2]);
    result[out] = mapped[0];
    result[out + 1] = mapped[1];
    result[out + 2] = mapped[2];
  }
  return result;
}

function meshTolerance(sizeMm: [number, number, number]): {
  tolerance: number;
  angularTolerance: number;
} {
  const minSide = Math.max(0.5, Math.min(...sizeMm.filter((value) => value > 0)));
  return {
    tolerance: Math.min(0.35, Math.max(0.05, minSide / 240)),
    angularTolerance: 0.2,
  };
}

function meshOnlyFeatures(document: CadDocument, rollbackIndex: number): CadImportFeature[] {
  const limit = Math.min(document.features.length, Math.max(0, rollbackIndex + 1));
  const features = document.features.slice(0, limit);
  const stl = features.filter((feature): feature is CadImportFeature => feature.kind === 'import-stl');
  if (!stl.length) return [];
  const invalid = features.find((feature) => feature.kind !== 'import-stl');
  if (invalid) {
    const index = document.features.findIndex((feature) => feature.id === invalid.id);
    throw new CadEvaluationError(
      invalid,
      index,
      new Error('STL 网格模式不能与 B-Rep 拉伸、布尔或 STEP 特征混合；请新建干净项目再导入 STL'),
    );
  }
  return stl;
}

async function loadStlMesh(features: CadImportFeature[]): Promise<MeshShape> {
  let current: MeshShape | null = null;
  for (const feature of features) {
    const bytes = decodeBase64(feature.sourceBase64);
    if (!bytes.length) throw new Error(`「${feature.fileName}」内容为空`);
    const blob = new Blob([bytesAsArrayBuffer(bytes)], { type: 'model/stl' });
    const shape = await importSTLAsMesh(blob);
    current = current ? current.fuse(shape) : shape;
  }
  if (!current) throw new Error('没有可导入的 STL 网格');
  return current;
}

async function buildStlMeshPayload(
  document: CadDocument,
  rollbackIndex: number,
): Promise<CadMeshPayload> {
  const features = meshOnlyFeatures(document, rollbackIndex);
  const meshShape = await loadStlMesh(features);
  try {
    const mesh = meshShape.mesh();
    const vertices = mapVectorArray(mesh.vertices);
    const triangles = Uint32Array.from(mesh.triangles);
    const normals = mesh.normals.length === mesh.vertices.length
      ? mapVectorArray(mesh.normals)
      : new Float32Array(mesh.vertices.length);
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let minZ = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    let maxZ = Number.NEGATIVE_INFINITY;
    for (let index = 0; index + 2 < vertices.length; index += 3) {
      minX = Math.min(minX, vertices[index]);
      maxX = Math.max(maxX, vertices[index]);
      minY = Math.min(minY, vertices[index + 1]);
      maxY = Math.max(maxY, vertices[index + 1]);
      minZ = Math.min(minZ, vertices[index + 2]);
      maxZ = Math.max(maxZ, vertices[index + 2]);
    }
    const mappedMin: [number, number, number] = [minX, minY, minZ];
    const mappedMax: [number, number, number] = [maxX, maxY, maxZ];
    return {
      vertices,
      normals,
      triangles,
      edgeLines: new Float32Array(0),
      edgeIds: new Uint32Array(0),
      edges: [],
      volumeMm3: Math.max(0, meshShape.volume()),
      surfaceAreaMm2: Math.max(0, meshShape.surfaceArea()),
      // Return CAD axes for dimensions (x, depth/y, build/z).
      sizeMm: [
        Math.max(0, maxX - minX),
        Math.max(0, maxZ - minZ),
        Math.max(0, maxY - minY),
      ],
      boundsMm: { min: mappedMin, max: mappedMax },
      featureCount: features.length,
      faceCount: Math.max(0, meshShape.numTri()),
      triangleCount: Math.floor(triangles.length / 3),
      kernel: 'opencascade-wasm',
      geometryMode: 'mesh',
    };
  } finally {
    meshShape.delete();
  }
}

export async function buildCadMesh(
  document: CadDocument,
  rollbackIndex = document.features.length - 1,
): Promise<CadMeshPayload> {
  if (document.features.slice(0, rollbackIndex + 1).some((feature) => feature.kind === 'import-stl')) {
    return buildStlMeshPayload(document, rollbackIndex);
  }
  const shape = await evaluateCadShape(document, rollbackIndex);
  try {
    const bounds = shape.boundingBox.bounds;
    const sizeMm: [number, number, number] = [
      Math.max(0, bounds[1][0] - bounds[0][0]),
      Math.max(0, bounds[1][1] - bounds[0][1]),
      Math.max(0, bounds[1][2] - bounds[0][2]),
    ];
    const options = meshTolerance(sizeMm);
    const faceMesh = shape.mesh(options);
    const edgeMesh = shape.meshEdges(options);
    const vertices = mapVectorArray(faceMesh.vertices);
    const normals = mapVectorArray(faceMesh.normals);
    const triangles = Uint32Array.from(faceMesh.triangles);
    const edgePoints = mapVectorArray(edgeMesh.lines);
    const edgeSegments: number[] = [];
    const edgeIds: number[] = [];
    const edges: CadMeshPayload['edges'] = [];
    for (const group of edgeMesh.edgeGroups) {
      if (group.count < 2) continue;
      let length = 0;
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (let point = 0; point < group.count; point += 1) {
        const offset = (group.start + point) * 3;
        cx += edgePoints[offset];
        cy += edgePoints[offset + 1];
        cz += edgePoints[offset + 2];
        if (point > 0) {
          const previous = (group.start + point - 1) * 3;
          length += Math.hypot(
            edgePoints[offset] - edgePoints[previous],
            edgePoints[offset + 1] - edgePoints[previous + 1],
            edgePoints[offset + 2] - edgePoints[previous + 2],
          );
          edgeSegments.push(
            edgePoints[previous],
            edgePoints[previous + 1],
            edgePoints[previous + 2],
            edgePoints[offset],
            edgePoints[offset + 1],
            edgePoints[offset + 2],
          );
          edgeIds.push(group.edgeId);
        }
      }
      const first = group.start * 3;
      const second = (group.start + 1) * 3;
      const pickX = (edgePoints[first] + edgePoints[second]) / 2;
      const pickY = (edgePoints[first + 1] + edgePoints[second + 1]) / 2;
      const pickZ = (edgePoints[first + 2] + edgePoints[second + 2]) / 2;
      edges.push({
        id: group.edgeId,
        centerThree: [
          cx / group.count,
          cy / group.count,
          cz / group.count,
        ],
        // Convert Three's Y-up frame back to Replicad/OCCT's Z-up frame.
        pickPointMm: [pickX, -pickZ, pickY],
        lengthMm: length,
      });
    }
    const edgeLines = Float32Array.from(edgeSegments);
    return {
      vertices,
      normals,
      triangles,
      edgeLines,
      edgeIds: Uint32Array.from(edgeIds),
      edges,
      volumeMm3: (() => {
        try {
          return Math.max(0, measureVolume(shape));
        } catch {
          // 未加厚的曲面壳没有封闭体积，仍可显示面积与网格。
          return 0;
        }
      })(),
      surfaceAreaMm2: Math.max(0, measureArea(shape)),
      sizeMm,
      boundsMm: {
        min: [...bounds[0]] as [number, number, number],
        max: [...bounds[1]] as [number, number, number],
      },
      featureCount: Math.min(document.features.length, Math.max(0, rollbackIndex + 1)),
      faceCount: faceMesh.faceGroups.length,
      triangleCount: Math.floor(triangles.length / 3),
      kernel: 'opencascade-wasm',
      geometryMode: 'brep',
    };
  } finally {
    disposeShape(shape);
  }
}

export async function exportCadStepBytes(
  document: CadDocument,
  rollbackIndex = document.features.length - 1,
): Promise<Uint8Array> {
  if (document.features.slice(0, rollbackIndex + 1).some((feature) => feature.kind === 'import-stl')) {
    throw new Error('STL 是网格文件，不能反向导出为可编辑 STEP');
  }
  const shape = await evaluateCadShape(document, rollbackIndex);
  try {
    const blob = exportSTEP([{ shape, name: 'YanZhi CAD Body' }], {
      unit: 'MM',
      modelUnit: 'MM',
    });
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    disposeShape(shape);
  }
}

export async function exportCadStlBytes(
  document: CadDocument,
  binary = true,
  rollbackIndex = document.features.length - 1,
): Promise<Uint8Array> {
  if (document.features.slice(0, rollbackIndex + 1).some((feature) => feature.kind === 'import-stl')) {
    const features = meshOnlyFeatures(document, rollbackIndex);
    const meshShape = await loadStlMesh(features);
    try {
      const blob = meshShape.blobSTL({ binary });
      return new Uint8Array(await blob.arrayBuffer());
    } finally {
      meshShape.delete();
    }
  }
  const shape = await evaluateCadShape(document, rollbackIndex);
  try {
    const bounds = shape.boundingBox.bounds;
    const sizeMm: [number, number, number] = [
      Math.max(0, bounds[1][0] - bounds[0][0]),
      Math.max(0, bounds[1][1] - bounds[0][1]),
      Math.max(0, bounds[1][2] - bounds[0][2]),
    ];
    const blob = shape.blobSTL({ ...meshTolerance(sizeMm), binary });
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    disposeShape(shape);
  }
}

export function cadMeshTransferables(payload: CadMeshPayload): Transferable[] {
  return [
    payload.vertices.buffer,
    payload.normals.buffer,
    payload.triangles.buffer,
    payload.edgeLines.buffer,
    payload.edgeIds.buffer,
  ];
}
