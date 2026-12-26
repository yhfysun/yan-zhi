/**
 * 3MF mesh adapter for CNC Studio.
 *
 * The mesh-repair and hole-inspection workflow is adapted from CLI-Anything's
 * 3MF harness (Apache-2.0; see apps/server/assets/third-party/cli-anything/),
 * then narrowed to an in-process TypeScript adapter:
 * ZIP/XML parsing stays local, outputs are always derived files, and no
 * external installer or Python runtime is required.
 */
import AdmZip from 'adm-zip';
import { load } from 'cheerio';

export const THREEMF_MAX_ARCHIVE_BYTES = 32 * 1024 * 1024;
export const THREEMF_MAX_UNCOMPRESSED_BYTES = 160 * 1024 * 1024;
export const THREEMF_MAX_MODEL_XML_BYTES = 64 * 1024 * 1024;
export const THREEMF_MAX_ENTRIES = 4096;
export const THREEMF_MAX_VERTICES = 1_500_000;
export const THREEMF_MAX_TRIANGLES = 2_500_000;
export const THREEMF_MAX_HOLES = 500;

const PLANE_INSET_FRACTION = 0.02;
const GROUP_DISTANCE_MM = 0.5;
const WALL_RADIUS_TOLERANCE_MM = 0.06;
const MIN_FIT_POINT_COUNT = 5;
const MAX_RELATIVE_FIT_ERROR = 0.05;

const UNIT_SCALE_TO_MM: Record<string, number> = {
  micron: 0.001,
  millimeter: 1,
  centimeter: 10,
  inch: 25.4,
  foot: 304.8,
  meter: 1000,
};

export type ThreeMfAxis = 0 | 1 | 2;
export type Vec3 = [number, number, number];
export type Triangle = [number, number, number];

export interface ThreeMfMesh {
  objectId: string;
  name: string;
  vertices: Vec3[];
  triangles: Triangle[];
  triangleAttributes: Array<Record<string, string>>;
}

export interface ThreeMfDocument {
  meshes: ThreeMfMesh[];
  unit: string;
  unitKnown: boolean;
  mmPerUnit: number;
  modelPath: string;
  modelXml: string;
  zipBuffer: Buffer;
}

export interface MeshStats {
  vertexCount: number;
  faceCount: number;
  boundingBox: {
    min: Vec3;
    max: Vec3;
    size: Vec3;
  };
  watertight: boolean;
  edgeManifold: boolean;
  windingConsistent: boolean;
  volumeMm3: number | null;
  surfaceAreaMm2: number;
  degenerateFaceCount: number;
  unreferencedVertexCount: number;
}

export interface ThreeMfObjectInfo extends MeshStats {
  index: number;
  objectId: string;
  name: string;
}

export interface ThreeMfInspectResult {
  file: {
    unit: string;
    unitKnown: boolean;
    mmPerUnit: number;
    modelPath: string;
    objectCount: number;
  };
  objects: ThreeMfObjectInfo[];
}

export interface RepairReport {
  verticesMerged: number;
  degenerateFacesRemoved: number;
  unreferencedVerticesRemoved: number;
  finalVertexCount: number;
  finalTriangleCount: number;
}

export interface HoleInspectOptions {
  meshIndex?: number;
  axis?: ThreeMfAxis;
  planes?: number;
  minDiameterMm?: number;
  minConfidence?: number;
}

export interface DetectedHole {
  holeId: number;
  centerMm: [number, number];
  diameterMm: number;
  axisMinMm: number;
  axisMaxMm: number;
  axis: ThreeMfAxis;
  confidence: number;
  vertexCount: number;
}

export interface HoleInspectResult {
  meshIndex: number;
  objectId: string;
  name: string;
  params: {
    axis: ThreeMfAxis;
    planes: number;
    minDiameterMm: number;
    minConfidence: number;
    perpendicularAxes: [number, number];
  };
  windingConsistent: boolean;
  holes: DetectedHole[];
}

export interface HoleResizeChange {
  holeId: number;
  oldDiameterMm: number;
  newDiameterMm: number;
  verticesMoved: number;
}

export interface HoleResizeResult {
  inspection: HoleInspectResult;
  changes: HoleResizeChange[];
  repairs: RepairReport;
}

interface MeshPlaneCircle {
  center: [number, number];
  centerMm: [number, number];
  radius: number;
  radiusMm: number;
  planeValue: number;
  numPoints: number;
  fitError: number;
  relativeError: number;
}

interface CircleGroup {
  circles: MeshPlaneCircle[];
}

interface BoundaryStats {
  edgeManifold: boolean;
  windingConsistent: boolean;
  degenerateFaceCount: number;
}

function rawNodeName(node: any): string {
  return String(node?.name || node?.tagName || '');
}

function localNodeName(node: any): string {
  const raw = rawNodeName(node);
  const colon = raw.lastIndexOf(':');
  return (colon >= 0 ? raw.slice(colon + 1) : raw).toLowerCase();
}

function elementsUnder($: any, parent: any, localName: string): any[] {
  return $(parent)
    .children()
    .toArray()
    .filter((node: any) => localNodeName(node) === localName);
}

function firstElementUnder($: any, parent: any, localName: string): any | null {
  return elementsUnder($, parent, localName)[0] || null;
}

function findRootElement($: any): any | null {
  const direct = $.root()
    .children()
    .toArray()
    .find((node: any) => localNodeName(node) === 'model');
  if (direct) return direct;
  return $('*')
    .toArray()
    .find((node: any) => localNodeName(node) === 'model') || null;
}

function xmlDeclaration(xml: string): string {
  return /^<\?xml[^>]*\?>/i.exec(xml.trimStart())?.[0] || '<?xml version="1.0" encoding="UTF-8"?>';
}

function escapeXmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatXmlNumber(value: number): string {
  if (!Number.isFinite(value)) throw new Error('3MF 含非有限数值');
  if (Object.is(value, -0) || Math.abs(value) < 1e-12) return '0';
  const fixed = value.toFixed(9).replace(/0+$/, '').replace(/\.$/, '');
  return fixed === '-0' ? '0' : fixed;
}

function unitScale(unit: string): { known: boolean; scale: number } {
  const key = unit.trim().toLowerCase();
  const scale = UNIT_SCALE_TO_MM[key];
  return scale === undefined ? { known: false, scale: 1 } : { known: true, scale };
}

function readFiniteNumber($: any, node: any, attribute: string, context: string): number {
  const raw = $(node).attr(attribute);
  if (raw === undefined) throw new Error(`${context} 缺少 ${attribute} 属性`);
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error(`${context} 的 ${attribute} 不是合法数值`);
  return value;
}

function readIntegerAttribute($: any, node: any, attribute: string, context: string): number {
  const raw = $(node).attr(attribute);
  if (raw === undefined || !/^-?\d+$/.test(raw.trim())) {
    throw new Error(`${context} 的 ${attribute} 不是合法整数`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) throw new Error(`${context} 的 ${attribute} 超出安全整数范围`);
  return value;
}

/**
 * Parse a 3MF archive while retaining the original ZIP bytes and model XML so
 * writes can patch only the edited mesh and preserve slicer metadata.
 */
export function parseThreeMf(buffer: Buffer): ThreeMfDocument {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('3MF 文件为空');
  if (buffer.length > THREEMF_MAX_ARCHIVE_BYTES) {
    throw new Error(`3MF 文件超过 ${Math.round(THREEMF_MAX_ARCHIVE_BYTES / 1024 / 1024)}MB 上限`);
  }

  let zip: AdmZip;
  try {
    zip = new AdmZip(buffer);
  } catch (error) {
    throw new Error(`不是有效的 3MF/ZIP 文件：${error instanceof Error ? error.message : String(error)}`);
  }

  const entries = zip.getEntries();
  if (!entries.length) throw new Error('3MF 压缩包为空');
  if (entries.length > THREEMF_MAX_ENTRIES) {
    throw new Error(`3MF 文件条目过多（上限 ${THREEMF_MAX_ENTRIES}）`);
  }

  let uncompressedBytes = 0;
  for (const entry of entries) {
    uncompressedBytes += Number(entry.header.size || 0);
    if (uncompressedBytes > THREEMF_MAX_UNCOMPRESSED_BYTES) {
      throw new Error(`3MF 解压后总大小超过 ${Math.round(THREEMF_MAX_UNCOMPRESSED_BYTES / 1024 / 1024)}MB 上限`);
    }
  }

  const modelEntry =
    entries.find((entry) => entry.entryName === '3D/3dmodel.model')
    || entries.find((entry) => entry.entryName.toLowerCase().endsWith('.model'));
  if (!modelEntry) throw new Error('3MF 内未找到 .model 模型文件');

  let modelBytes: Buffer;
  try {
    modelBytes = modelEntry.getData();
  } catch (error) {
    throw new Error(`读取 3MF 模型失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (!modelBytes.length) throw new Error('3MF 模型 XML 为空');
  if (modelBytes.length > THREEMF_MAX_MODEL_XML_BYTES) {
    throw new Error(`3MF 模型 XML 超过 ${Math.round(THREEMF_MAX_MODEL_XML_BYTES / 1024 / 1024)}MB 上限`);
  }

  const modelXml = modelBytes.toString('utf8');
  let $: any;
  try {
    $ = load(modelXml, { xmlMode: true });
  } catch (error) {
    throw new Error(`3MF 模型 XML 解析失败：${error instanceof Error ? error.message : String(error)}`);
  }

  const root = findRootElement($);
  if (!root) throw new Error('3MF 模型 XML 缺少 <model> 根节点');
  const unit = String($(root).attr('unit') || 'millimeter');
  const scale = unitScale(unit);
  const resources = firstElementUnder($, root, 'resources');
  const meshes: ThreeMfMesh[] = [];
  const seenObjectIds = new Set<string>();

  for (const objectNode of resources ? elementsUnder($, resources, 'object') : []) {
    const meshNode = firstElementUnder($, objectNode, 'mesh');
    if (!meshNode) continue;

    const objectId = String($(objectNode).attr('id') || '').trim();
    if (!objectId) throw new Error('3MF 网格对象缺少 id');
    if (seenObjectIds.has(objectId)) throw new Error(`3MF 存在重复 object id：${objectId}`);
    seenObjectIds.add(objectId);
    const name = String($(objectNode).attr('name') || '');
    const verticesNode = firstElementUnder($, meshNode, 'vertices');
    const trianglesNode = firstElementUnder($, meshNode, 'triangles');
    if (!verticesNode || !trianglesNode) {
      throw new Error(`3MF 对象 ${objectId} 的网格缺少 vertices 或 triangles`);
    }

    const vertexNodes = elementsUnder($, verticesNode, 'vertex');
    if (vertexNodes.length > THREEMF_MAX_VERTICES) {
      throw new Error(`3MF 对象 ${objectId} 顶点数超过上限 ${THREEMF_MAX_VERTICES}`);
    }
    const vertices: Vec3[] = vertexNodes.map((node: any, index: number) => {
      const context = `对象 ${objectId} 的第 ${index + 1} 个顶点`;
      return [
        readFiniteNumber($, node, 'x', context),
        readFiniteNumber($, node, 'y', context),
        readFiniteNumber($, node, 'z', context),
      ];
    });

    const triangleNodes = elementsUnder($, trianglesNode, 'triangle');
    if (triangleNodes.length > THREEMF_MAX_TRIANGLES) {
      throw new Error(`3MF 对象 ${objectId} 三角面数超过上限 ${THREEMF_MAX_TRIANGLES}`);
    }
    const triangles: Triangle[] = [];
    const triangleAttributes: Array<Record<string, string>> = [];
    for (let index = 0; index < triangleNodes.length; index++) {
      const node = triangleNodes[index];
      const context = `对象 ${objectId} 的第 ${index + 1} 个三角面`;
      const triangle: Triangle = [
        readIntegerAttribute($, node, 'v1', context),
        readIntegerAttribute($, node, 'v2', context),
        readIntegerAttribute($, node, 'v3', context),
      ];
      for (const vertexIndex of triangle) {
        if (vertexIndex < 0 || vertexIndex >= vertices.length) {
          throw new Error(`${context} 引用了不存在的顶点 ${vertexIndex}`);
        }
      }
      triangles.push(triangle);
      const attrs: Record<string, string> = {};
      const sourceAttrs = (node.attribs || {}) as Record<string, string>;
      for (const [key, value] of Object.entries(sourceAttrs)) {
        if (key !== 'v1' && key !== 'v2' && key !== 'v3') attrs[key] = String(value);
      }
      triangleAttributes.push(attrs);
    }

    meshes.push({ objectId, name, vertices, triangles, triangleAttributes });
  }

  return {
    meshes,
    unit,
    unitKnown: scale.known,
    mmPerUnit: scale.scale,
    modelPath: modelEntry.entryName,
    modelXml,
    zipBuffer: Buffer.from(buffer),
  };
}

function nextRenderedTag($: any, container: any, fallbackTag: string, containerRawTag: string): string {
  const first = $(container).children().first().get(0);
  if (first) return rawNodeName(first);
  const colon = containerRawTag.lastIndexOf(':');
  return colon >= 0 ? `${containerRawTag.slice(0, colon + 1)}${fallbackTag}` : fallbackTag;
}

function renderVertexXml(tagName: string, vertex: Vec3): string {
  return `<${tagName} x="${formatXmlNumber(vertex[0])}" y="${formatXmlNumber(vertex[1])}" z="${formatXmlNumber(vertex[2])}"/>`;
}

function renderTriangleXml(
  tagName: string,
  triangle: Triangle,
  attributes: Record<string, string>,
): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(attributes)) {
    if (key === 'v1' || key === 'v2' || key === 'v3') continue;
    parts.push(`${key}="${escapeXmlAttribute(String(value))}"`);
  }
  parts.push(`v1="${triangle[0]}"`, `v2="${triangle[1]}"`, `v3="${triangle[2]}"`);
  return `<${tagName} ${parts.join(' ')}/>`;
}

function renderModelXml(
  document: ThreeMfDocument,
  meshes: ThreeMfMesh[],
): string {
  const $: any = load(document.modelXml, { xmlMode: true });
  const root = findRootElement($);
  if (!root) throw new Error('3MF 模型 XML 缺少 <model> 根节点');
  const resources = firstElementUnder($, root, 'resources');
  if (!resources) throw new Error('3MF 模型 XML 缺少 <resources>');

  const meshById = new Map(meshes.map((mesh) => [mesh.objectId, mesh]));
  for (const objectNode of elementsUnder($, resources, 'object')) {
    const objectId = String($(objectNode).attr('id') || '').trim();
    const mesh = meshById.get(objectId);
    const meshNode = firstElementUnder($, objectNode, 'mesh');
    if (!mesh || !meshNode) continue;

    const verticesNode = firstElementUnder($, meshNode, 'vertices');
    const trianglesNode = firstElementUnder($, meshNode, 'triangles');
    if (!verticesNode || !trianglesNode) {
      throw new Error(`3MF 对象 ${objectId} 的网格缺少 vertices 或 triangles`);
    }

    const verticesTag = rawNodeName(verticesNode) || 'vertices';
    const trianglesTag = rawNodeName(trianglesNode) || 'triangles';
    const vertexTag = nextRenderedTag($, verticesNode, 'vertex', verticesTag);
    const triangleTag = nextRenderedTag($, trianglesNode, 'triangle', trianglesTag);
    $(verticesNode).html(mesh.vertices.map((vertex) => renderVertexXml(vertexTag, vertex)).join(''));
    $(trianglesNode).html(
      mesh.triangles
        .map((triangle, index) => renderTriangleXml(
          triangleTag,
          triangle,
          mesh.triangleAttributes[index] || {},
        ))
        .join(''),
    );
  }

  return `${xmlDeclaration(document.modelXml)}\n${$.xml()}`;
}

/** Write edited meshes while preserving all untouched ZIP entries and XML nodes. */
export function writeThreeMf(document: ThreeMfDocument, meshes: ThreeMfMesh[]): Buffer {
  const modelXml = renderModelXml(document, meshes);
  let zip: AdmZip;
  try {
    zip = new AdmZip(document.zipBuffer);
    zip.updateFile(document.modelPath, Buffer.from(modelXml, 'utf8'));
    return zip.toBuffer();
  } catch (error) {
    throw new Error(`写入 3MF 失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

function triangleAreaRaw(mesh: ThreeMfMesh, triangle: Triangle): number {
  const a = mesh.vertices[triangle[0]];
  const b = mesh.vertices[triangle[1]];
  const c = mesh.vertices[triangle[2]];
  if (!a || !b || !c) return 0;
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  const cx = aby * acz - abz * acy;
  const cy = abz * acx - abx * acz;
  const cz = abx * acy - aby * acx;
  return 0.5 * Math.sqrt(cx * cx + cy * cy + cz * cz);
}

function analyzeBoundary(mesh: ThreeMfMesh): BoundaryStats {
  const edges = new Map<string, { count: number; firstDirection: number; sameDirection: boolean }>();
  let degenerateFaceCount = 0;

  const addEdge = (a: number, b: number): void => {
    if (a === b) return;
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    const direction = a < b ? 1 : -1;
    const current = edges.get(key);
    if (!current) {
      edges.set(key, { count: 1, firstDirection: direction, sameDirection: false });
    } else {
      current.count += 1;
      if (current.firstDirection === direction) current.sameDirection = true;
    }
  };

  for (const triangle of mesh.triangles) {
    if (triangle[0] === triangle[1] || triangle[1] === triangle[2] || triangle[0] === triangle[2]) {
      degenerateFaceCount += 1;
      continue;
    }
    if (triangleAreaRaw(mesh, triangle) <= 1e-14) {
      degenerateFaceCount += 1;
      continue;
    }
    addEdge(triangle[0], triangle[1]);
    addEdge(triangle[1], triangle[2]);
    addEdge(triangle[2], triangle[0]);
  }

  if (!mesh.triangles.length || !edges.size) {
    return { edgeManifold: false, windingConsistent: false, degenerateFaceCount };
  }
  let edgeManifold = true;
  let windingConsistent = true;
  for (const edge of edges.values()) {
    if (edge.count !== 2) edgeManifold = false;
    if (edge.count !== 2 || edge.sameDirection) windingConsistent = false;
  }
  return { edgeManifold, windingConsistent, degenerateFaceCount };
}

export function computeMeshStats(mesh: ThreeMfMesh, mmPerUnit: number): MeshStats {
  if (!mesh.vertices.length || !mesh.triangles.length) {
    return {
      vertexCount: mesh.vertices.length,
      faceCount: mesh.triangles.length,
      boundingBox: { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0] },
      watertight: false,
      edgeManifold: false,
      windingConsistent: false,
      volumeMm3: null,
      surfaceAreaMm2: 0,
      degenerateFaceCount: mesh.triangles.length,
      unreferencedVertexCount: mesh.vertices.length,
    };
  }

  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const vertex of mesh.vertices) {
    for (let axis = 0; axis < 3; axis++) {
      if (vertex[axis] < min[axis]) min[axis] = vertex[axis];
      if (vertex[axis] > max[axis]) max[axis] = vertex[axis];
    }
  }

  const boundary = analyzeBoundary(mesh);
  let areaRaw = 0;
  let signedVolumeRaw = 0;
  for (const triangle of mesh.triangles) {
    const a = mesh.vertices[triangle[0]];
    const b = mesh.vertices[triangle[1]];
    const c = mesh.vertices[triangle[2]];
    if (!a || !b || !c) continue;
    areaRaw += triangleAreaRaw(mesh, triangle);
    signedVolumeRaw += (
      a[0] * (b[1] * c[2] - b[2] * c[1])
      + a[1] * (b[2] * c[0] - b[0] * c[2])
      + a[2] * (b[0] * c[1] - b[1] * c[0])
    ) / 6;
  }

  const referenced = new Uint8Array(mesh.vertices.length);
  for (const triangle of mesh.triangles) {
    for (const vertexIndex of triangle) {
      if (vertexIndex >= 0 && vertexIndex < referenced.length) referenced[vertexIndex] = 1;
    }
  }
  let unreferencedVertexCount = 0;
  for (const value of referenced) if (!value) unreferencedVertexCount += 1;

  const scale = mmPerUnit;
  const watertight = boundary.edgeManifold && boundary.windingConsistent;
  return {
    vertexCount: mesh.vertices.length,
    faceCount: mesh.triangles.length,
    boundingBox: {
      min: [min[0] * scale, min[1] * scale, min[2] * scale],
      max: [max[0] * scale, max[1] * scale, max[2] * scale],
      size: [(max[0] - min[0]) * scale, (max[1] - min[1]) * scale, (max[2] - min[2]) * scale],
    },
    watertight,
    edgeManifold: boundary.edgeManifold,
    windingConsistent: boundary.windingConsistent,
    volumeMm3: watertight ? Math.abs(signedVolumeRaw) * scale ** 3 : null,
    surfaceAreaMm2: areaRaw * scale ** 2,
    degenerateFaceCount: boundary.degenerateFaceCount,
    unreferencedVertexCount,
  };
}

export function inspectThreeMf(document: ThreeMfDocument): ThreeMfInspectResult {
  return {
    file: {
      unit: document.unit,
      unitKnown: document.unitKnown,
      mmPerUnit: document.mmPerUnit,
      modelPath: document.modelPath,
      objectCount: document.meshes.length,
    },
    objects: document.meshes.map((mesh, index) => ({
      index,
      objectId: mesh.objectId,
      name: mesh.name,
      ...computeMeshStats(mesh, document.mmPerUnit),
    })),
  };
}

function roundedCoordinateKey(vertex: Vec3, decimals = 6): string {
  const factor = 10 ** decimals;
  const x = Math.round(vertex[0] * factor) || 0;
  const y = Math.round(vertex[1] * factor) || 0;
  const z = Math.round(vertex[2] * factor) || 0;
  return `${x},${y},${z}`;
}

export function repairMesh(mesh: ThreeMfMesh): { mesh: ThreeMfMesh; report: RepairReport } {
  if (!mesh.vertices.length || !mesh.triangles.length) {
    return {
      mesh: {
        ...mesh,
        vertices: mesh.vertices.map((vertex) => [vertex[0], vertex[1], vertex[2]]),
        triangles: mesh.triangles.map((triangle) => [triangle[0], triangle[1], triangle[2]]),
        triangleAttributes: mesh.triangleAttributes.map((attrs) => ({ ...attrs })),
      },
      report: {
        verticesMerged: 0,
        degenerateFacesRemoved: 0,
        unreferencedVerticesRemoved: 0,
        finalVertexCount: mesh.vertices.length,
        finalTriangleCount: mesh.triangles.length,
      },
    };
  }

  const uniqueVertices: Vec3[] = [];
  const seen = new Map<string, number>();
  const oldToMerged = new Int32Array(mesh.vertices.length);
  for (let index = 0; index < mesh.vertices.length; index++) {
    const vertex = mesh.vertices[index];
    const key = roundedCoordinateKey(vertex);
    let mergedIndex = seen.get(key);
    if (mergedIndex === undefined) {
      mergedIndex = uniqueVertices.length;
      seen.set(key, mergedIndex);
      uniqueVertices.push([vertex[0], vertex[1], vertex[2]]);
    }
    oldToMerged[index] = mergedIndex;
  }
  const verticesMerged = mesh.vertices.length - uniqueVertices.length;

  const keptTriangles: Triangle[] = [];
  const keptAttributes: Array<Record<string, string>> = [];
  let degenerateFacesRemoved = 0;
  for (let faceIndex = 0; faceIndex < mesh.triangles.length; faceIndex++) {
    const source = mesh.triangles[faceIndex];
    const mapped: Triangle = [
      oldToMerged[source[0]],
      oldToMerged[source[1]],
      oldToMerged[source[2]],
    ];
    const repeatedIndex = mapped[0] === mapped[1] || mapped[1] === mapped[2] || mapped[0] === mapped[2];
    const pendingMesh: ThreeMfMesh = {
      objectId: mesh.objectId,
      name: mesh.name,
      vertices: uniqueVertices,
      triangles: [mapped],
      triangleAttributes: [],
    };
    if (repeatedIndex || triangleAreaRaw(pendingMesh, mapped) <= 1e-14) {
      degenerateFacesRemoved += 1;
      continue;
    }
    keptTriangles.push(mapped);
    keptAttributes.push({ ...(mesh.triangleAttributes[faceIndex] || {}) });
  }

  const referenced = new Int32Array(uniqueVertices.length).fill(-1);
  for (const triangle of keptTriangles) {
    for (const vertexIndex of triangle) {
      if (referenced[vertexIndex] < 0) referenced[vertexIndex] = 0;
    }
  }
  const compactVertices: Vec3[] = [];
  for (let index = 0; index < uniqueVertices.length; index++) {
    if (referenced[index] < 0) continue;
    referenced[index] = compactVertices.length;
    compactVertices.push(uniqueVertices[index]);
  }
  const unreferencedVerticesRemoved = uniqueVertices.length - compactVertices.length;
  const compactTriangles: Triangle[] = keptTriangles.map((triangle) => [
    referenced[triangle[0]],
    referenced[triangle[1]],
    referenced[triangle[2]],
  ]);

  return {
    mesh: {
      objectId: mesh.objectId,
      name: mesh.name,
      vertices: compactVertices,
      triangles: compactTriangles,
      triangleAttributes: keptTriangles.length ? keptAttributes : [],
    },
    report: {
      verticesMerged,
      degenerateFacesRemoved,
      unreferencedVerticesRemoved,
      finalVertexCount: compactVertices.length,
      finalTriangleCount: compactTriangles.length,
    },
  };
}

export function repairThreeMfMesh(
  document: ThreeMfDocument,
  meshIndex = 0,
): { mesh: ThreeMfMesh; report: RepairReport } {
  const mesh = document.meshes[meshIndex];
  if (!mesh) throw new Error(`3MF 网格索引 ${meshIndex} 超出范围`);
  return repairMesh(mesh);
}

function perpendicularAxes(axis: ThreeMfAxis): [number, number] {
  if (axis === 0) return [1, 2];
  if (axis === 1) return [0, 2];
  return [0, 1];
}

function planeCircleSegments(
  mesh: ThreeMfMesh,
  axis: ThreeMfAxis,
  planeValue: number,
): Array<[[number, number], [number, number]]> {
  const [uAxis, vAxis] = perpendicularAxes(axis);
  const segments: Array<[[number, number], [number, number]]> = [];
  for (const triangle of mesh.triangles) {
    const points: Array<[number, number]> = [];
    for (let edgeIndex = 0; edgeIndex < 3; edgeIndex++) {
      const a = mesh.vertices[triangle[edgeIndex]];
      const b = mesh.vertices[triangle[(edgeIndex + 1) % 3]];
      if (!a || !b) continue;
      const da = a[axis] - planeValue;
      const db = b[axis] - planeValue;
      if ((da > 0) === (db > 0)) continue;
      const t = da / (da - db);
      const u = a[uAxis] + (b[uAxis] - a[uAxis]) * t;
      const v = a[vAxis] + (b[vAxis] - a[vAxis]) * t;
      if (Number.isFinite(u) && Number.isFinite(v)) points.push([u, v]);
    }
    if (points.length < 2) continue;
    const unique: Array<[number, number]> = [];
    const seen = new Set<string>();
    for (const point of points) {
      const key = `${Math.round(point[0] * 1e6)},${Math.round(point[1] * 1e6)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(point);
    }
    if (unique.length === 2) segments.push([unique[0], unique[1]]);
  }
  return segments;
}

function quantizedPointKey(point: [number, number]): string {
  return `${Math.round(point[0] * 1e6)},${Math.round(point[1] * 1e6)}`;
}

function contourComponents(
  segments: Array<[[number, number], [number, number]]>,
): Array<Array<[number, number]>> {
  const adjacency = new Map<string, Set<string>>();
  const coordinates = new Map<string, [number, number]>();
  const addNode = (point: [number, number]): string => {
    const key = quantizedPointKey(point);
    if (!coordinates.has(key)) coordinates.set(key, point);
    if (!adjacency.has(key)) adjacency.set(key, new Set());
    return key;
  };
  for (const [a, b] of segments) {
    const aKey = addNode(a);
    const bKey = addNode(b);
    if (aKey === bKey) continue;
    adjacency.get(aKey)!.add(bKey);
    adjacency.get(bKey)!.add(aKey);
  }

  const visited = new Set<string>();
  const components: Array<Array<[number, number]>> = [];
  for (const key of adjacency.keys()) {
    if (visited.has(key)) continue;
    const queue = [key];
    visited.add(key);
    const points: Array<[number, number]> = [];
    while (queue.length) {
      const current = queue.pop()!;
      const coordinate = coordinates.get(current);
      if (coordinate) points.push(coordinate);
      for (const next of adjacency.get(current) || []) {
        if (visited.has(next)) continue;
        visited.add(next);
        queue.push(next);
      }
    }
    if (points.length >= MIN_FIT_POINT_COUNT) components.push(points);
  }
  return components;
}

function solve3x3(matrix: number[][], rhs: number[]): [number, number, number] | null {
  const a = matrix.map((row, index) => [...row, rhs[index]]);
  for (let column = 0; column < 3; column++) {
    let pivot = column;
    for (let row = column + 1; row < 3; row++) {
      if (Math.abs(a[row][column]) > Math.abs(a[pivot][column])) pivot = row;
    }
    if (Math.abs(a[pivot][column]) < 1e-14) return null;
    if (pivot !== column) [a[pivot], a[column]] = [a[column], a[pivot]];
    const divisor = a[column][column];
    for (let j = column; j < 4; j++) a[column][j] /= divisor;
    for (let row = 0; row < 3; row++) {
      if (row === column) continue;
      const factor = a[row][column];
      for (let j = column; j < 4; j++) a[row][j] -= factor * a[column][j];
    }
  }
  return [a[0][3], a[1][3], a[2][3]];
}

function fitCircle(points: Array<[number, number]>): {
  center: [number, number];
  radius: number;
  rmsError: number;
} | null {
  if (points.length < 3) return null;
  let meanX = 0;
  let meanY = 0;
  for (const point of points) {
    meanX += point[0];
    meanY += point[1];
  }
  meanX /= points.length;
  meanY /= points.length;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  let sx = 0;
  let sy = 0;
  let sxz = 0;
  let syz = 0;
  let sz = 0;
  for (const point of points) {
    const x = point[0] - meanX;
    const y = point[1] - meanY;
    const z = x * x + y * y;
    sxx += x * x;
    sxy += x * y;
    syy += y * y;
    sx += x;
    sy += y;
    sxz += x * z;
    syz += y * z;
    sz += z;
  }
  const n = points.length;
  const solved = solve3x3(
    [
      [sxx, sxy, sx],
      [sxy, syy, sy],
      [sx, sy, n],
    ],
    [sxz, syz, sz],
  );
  if (!solved) return null;
  const [a, b, c] = solved;
  const offsetX = a / 2;
  const offsetY = b / 2;
  const radiusSquared = c + offsetX * offsetX + offsetY * offsetY;
  if (!Number.isFinite(radiusSquared) || radiusSquared <= 0) return null;
  const radius = Math.sqrt(radiusSquared);
  const centerX = meanX + offsetX;
  const centerY = meanY + offsetY;
  let squaredError = 0;
  for (const point of points) {
    const dx = point[0] - centerX;
    const dy = point[1] - centerY;
    const error = Math.sqrt(dx * dx + dy * dy) - radius;
    squaredError += error * error;
  }
  const rmsError = Math.sqrt(squaredError / points.length);
  if (!Number.isFinite(rmsError)) return null;
  return { center: [centerX, centerY], radius, rmsError };
}

function crossSectionCircles(
  mesh: ThreeMfMesh,
  axis: ThreeMfAxis,
  numPlanes: number,
  mmPerUnit: number,
): MeshPlaneCircle[] {
  if (!mesh.vertices.length || !mesh.triangles.length) return [];
  let axisMin = Infinity;
  let axisMax = -Infinity;
  for (const vertex of mesh.vertices) {
    if (vertex[axis] < axisMin) axisMin = vertex[axis];
    if (vertex[axis] > axisMax) axisMax = vertex[axis];
  }
  const span = axisMax - axisMin;
  if (!Number.isFinite(span) || span < 1e-12) return [];
  const margin = span * PLANE_INSET_FRACTION;
  const results: MeshPlaneCircle[] = [];
  for (let planeIndex = 0; planeIndex < numPlanes; planeIndex++) {
    const ratio = numPlanes === 1 ? 0.5 : planeIndex / (numPlanes - 1);
    const planeValue = axisMin + margin + (span - margin * 2) * ratio;
    const segments = planeCircleSegments(mesh, axis, planeValue);
    for (const points of contourComponents(segments)) {
      const fit = fitCircle(points);
      if (!fit || fit.radius < 1e-9) continue;
      const relativeError = fit.rmsError / fit.radius;
      if (!Number.isFinite(relativeError) || relativeError > MAX_RELATIVE_FIT_ERROR) continue;
      results.push({
        center: fit.center,
        centerMm: [fit.center[0] * mmPerUnit, fit.center[1] * mmPerUnit],
        radius: fit.radius,
        radiusMm: fit.radius * mmPerUnit,
        planeValue,
        numPoints: points.length,
        fitError: fit.rmsError,
        relativeError,
      });
    }
  }
  return results;
}

function groupCircles(circles: MeshPlaneCircle[]): CircleGroup[] {
  const groups: CircleGroup[] = [];
  for (const circle of circles) {
    let bestGroup: CircleGroup | null = null;
    let bestDistance = Infinity;
    for (const group of groups) {
      for (const member of group.circles) {
        const dx = member.centerMm[0] - circle.centerMm[0];
        const dy = member.centerMm[1] - circle.centerMm[1];
        const dr = member.radiusMm - circle.radiusMm;
        const centerDistance = Math.sqrt(dx * dx + dy * dy);
        const distance = Math.sqrt(centerDistance * centerDistance + dr * dr);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestGroup = group;
        }
      }
    }
    if (bestGroup && bestDistance <= GROUP_DISTANCE_MM) {
      bestGroup.circles.push(circle);
    } else {
      groups.push({ circles: [circle] });
    }
  }
  return groups;
}

function wallAxialExtent(
  mesh: ThreeMfMesh,
  center: [number, number],
  radius: number,
  axis: ThreeMfAxis,
  searchLo: number,
  searchHi: number,
  tolerance: number,
): [number, number] | null {
  const [uAxis, vAxis] = perpendicularAxes(axis);
  let min = Infinity;
  let max = -Infinity;
  for (const vertex of mesh.vertices) {
    if (vertex[axis] < searchLo || vertex[axis] > searchHi) continue;
    const du = vertex[uAxis] - center[0];
    const dv = vertex[vAxis] - center[1];
    if (Math.abs(Math.sqrt(du * du + dv * dv) - radius) >= tolerance) continue;
    if (vertex[axis] < min) min = vertex[axis];
    if (vertex[axis] > max) max = vertex[axis];
  }
  return Number.isFinite(min) ? [min, max] : null;
}

function countWallVertices(
  mesh: ThreeMfMesh,
  center: [number, number],
  radius: number,
  axis: ThreeMfAxis,
  axisMin: number,
  axisMax: number,
  tolerance: number,
): number {
  const [uAxis, vAxis] = perpendicularAxes(axis);
  let count = 0;
  for (const vertex of mesh.vertices) {
    if (vertex[axis] < axisMin - tolerance || vertex[axis] > axisMax + tolerance) continue;
    const du = vertex[uAxis] - center[0];
    const dv = vertex[vAxis] - center[1];
    if (Math.abs(Math.sqrt(du * du + dv * dv) - radius) < tolerance) count += 1;
  }
  return count;
}

function isInteriorHole(
  mesh: ThreeMfMesh,
  center: [number, number],
  radius: number,
  axis: ThreeMfAxis,
  axisMin: number,
  axisMax: number,
  mmPerUnit: number,
  windingConsistent: boolean,
): boolean {
  if (!windingConsistent) return true;
  const [uAxis, vAxis] = perpendicularAxes(axis);
  const tolerance = WALL_RADIUS_TOLERANCE_MM / mmPerUnit;
  const normalBand = Math.max(0.15 * radius, 0.2 / mmPerUnit);
  let radialSum = 0;
  let samples = 0;

  for (const triangle of mesh.triangles) {
    const a = mesh.vertices[triangle[0]];
    const b = mesh.vertices[triangle[1]];
    const c = mesh.vertices[triangle[2]];
    const centroidAxis = (a[axis] + b[axis] + c[axis]) / 3;
    if (centroidAxis < axisMin - tolerance || centroidAxis > axisMax + tolerance) continue;
    const cu = (a[uAxis] + b[uAxis] + c[uAxis]) / 3;
    const cv = (a[vAxis] + b[vAxis] + c[vAxis]) / 3;
    const du = cu - center[0];
    const dv = cv - center[1];
    const distance = Math.sqrt(du * du + dv * dv);
    if (Math.abs(distance - radius) >= normalBand || distance <= 1e-12) continue;

    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const acx = c[0] - a[0];
    const acy = c[1] - a[1];
    const acz = c[2] - a[2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const components = [nx, ny, nz];
    radialSum += components[uAxis] * (du / distance) + components[vAxis] * (dv / distance);
    samples += 1;
  }
  return samples === 0 ? true : radialSum / samples < 0;
}

function normalizeHoleOptions(options: HoleInspectOptions): Required<HoleInspectOptions> {
  const meshIndex = options.meshIndex ?? 0;
  const axis = options.axis ?? 0;
  const planes = Math.trunc(options.planes ?? 20);
  const minDiameterMm = options.minDiameterMm ?? 0.5;
  const minConfidence = options.minConfidence ?? 0.7;
  if (!Number.isInteger(meshIndex) || meshIndex < 0) throw new Error('meshIndex 必须是非负整数');
  if (![0, 1, 2].includes(axis)) throw new Error('axis 只能是 0(X)、1(Y) 或 2(Z)');
  if (!Number.isInteger(planes) || planes < 3 || planes > 80) {
    throw new Error('planes 必须在 3 到 80 之间');
  }
  if (!Number.isFinite(minDiameterMm) || minDiameterMm < 0) {
    throw new Error('minDiameterMm 必须是非负有限数值');
  }
  if (!Number.isFinite(minConfidence) || minConfidence < 0 || minConfidence > 1) {
    throw new Error('minConfidence 必须在 0 到 1 之间');
  }
  return { meshIndex, axis, planes, minDiameterMm, minConfidence };
}

export function inspectThreeMfHoles(
  document: ThreeMfDocument,
  options: HoleInspectOptions = {},
): HoleInspectResult {
  const opts = normalizeHoleOptions(options);
  const mesh = document.meshes[opts.meshIndex];
  if (!mesh) throw new Error(`3MF 网格索引 ${opts.meshIndex} 超出范围`);
  const boundary = analyzeBoundary(mesh);
  const perpendicular = perpendicularAxes(opts.axis);
  const base: HoleInspectResult = {
    meshIndex: opts.meshIndex,
    objectId: mesh.objectId,
    name: mesh.name,
    params: {
      axis: opts.axis,
      planes: opts.planes,
      minDiameterMm: opts.minDiameterMm,
      minConfidence: opts.minConfidence,
      perpendicularAxes: perpendicular,
    },
    windingConsistent: boundary.windingConsistent,
    holes: [],
  };
  if (!mesh.vertices.length) return base;

  let axisLo = Infinity;
  let axisHi = -Infinity;
  for (const vertex of mesh.vertices) {
    if (vertex[opts.axis] < axisLo) axisLo = vertex[opts.axis];
    if (vertex[opts.axis] > axisHi) axisHi = vertex[opts.axis];
  }
  if (!Number.isFinite(axisLo) || axisHi - axisLo < 1e-9) return base;

  const circles = crossSectionCircles(mesh, opts.axis, opts.planes, document.mmPerUnit);
  const groups = groupCircles(circles);
  const inset = (axisHi - axisLo) * PLANE_INSET_FRACTION;
  const wallTolerance = WALL_RADIUS_TOLERANCE_MM / document.mmPerUnit;
  const holes: DetectedHole[] = [];

  for (const group of groups) {
    const meanRadius = group.circles.reduce((sum, circle) => sum + circle.radius, 0) / group.circles.length;
    const meanDiameterMm = meanRadius * 2 * document.mmPerUnit;
    if (meanDiameterMm < opts.minDiameterMm) continue;

    const meanRelativeError =
      group.circles.reduce((sum, circle) => sum + circle.relativeError, 0) / group.circles.length;
    const detectionRatio = group.circles.length / opts.planes;
    const quality = Math.max(0, 1 - meanRelativeError);
    const confidence = Math.max(0, Math.min(1, detectionRatio * quality));
    if (confidence < opts.minConfidence) continue;

    const avgCenter: [number, number] = [
      group.circles.reduce((sum, circle) => sum + circle.center[0], 0) / group.circles.length,
      group.circles.reduce((sum, circle) => sum + circle.center[1], 0) / group.circles.length,
    ];
    const levels = group.circles.map((circle) => circle.planeValue);
    const levelMin = Math.min(...levels);
    const levelMax = Math.max(...levels);
    const wallExtent = wallAxialExtent(
      mesh,
      avgCenter,
      meanRadius,
      opts.axis,
      Math.max(axisLo, levelMin - inset),
      Math.min(axisHi, levelMax + inset),
      wallTolerance,
    );
    const axisMin = wallExtent ? wallExtent[0] : levelMin;
    const axisMax = wallExtent ? wallExtent[1] : levelMax;
    if (!isInteriorHole(
      mesh,
      avgCenter,
      meanRadius,
      opts.axis,
      axisMin,
      axisMax,
      document.mmPerUnit,
      boundary.windingConsistent,
    )) {
      continue;
    }

    holes.push({
      holeId: holes.length,
      centerMm: [avgCenter[0] * document.mmPerUnit, avgCenter[1] * document.mmPerUnit],
      diameterMm: Number(meanDiameterMm.toFixed(4)),
      axisMinMm: Number((axisMin * document.mmPerUnit).toFixed(4)),
      axisMaxMm: Number((axisMax * document.mmPerUnit).toFixed(4)),
      axis: opts.axis,
      confidence: Number(confidence.toFixed(4)),
      vertexCount: countWallVertices(
        mesh,
        avgCenter,
        meanRadius,
        opts.axis,
        axisMin,
        axisMax,
        wallTolerance,
      ),
    });
    if (holes.length > THREEMF_MAX_HOLES) {
      throw new Error(`检测到的候选孔超过上限 ${THREEMF_MAX_HOLES}，请指定更严格的轴或置信度`);
    }
  }
  base.holes = holes;
  return base;
}

export function resizeThreeMfHoles(
  document: ThreeMfDocument,
  meshIndex: number,
  holeIds: number[],
  targetDiameterMm: number,
  options: HoleInspectOptions = {},
): {
  meshes: ThreeMfMesh[];
  result: HoleResizeResult;
} {
  if (!Number.isInteger(meshIndex) || meshIndex < 0) throw new Error('meshIndex 必须是非负整数');
  if (!Array.isArray(holeIds) || !holeIds.length) throw new Error('至少选择一个孔');
  const uniqueHoleIds = [...new Set(holeIds)];
  if (uniqueHoleIds.some((id) => !Number.isInteger(id) || id < 0)) {
    throw new Error('holeIds 只能包含非负整数');
  }
  if (!Number.isFinite(targetDiameterMm) || targetDiameterMm <= 0) {
    throw new Error('目标孔径必须是大于 0 的有限数值');
  }
  const inspection = inspectThreeMfHoles(document, { ...options, meshIndex });
  const knownIds = new Set(inspection.holes.map((hole) => hole.holeId));
  const unknown = uniqueHoleIds.filter((id) => !knownIds.has(id));
  if (unknown.length) {
    throw new Error(`未知 holeId：${unknown.join(', ')}；当前检测结果：${[...knownIds].join(', ') || '无'}`);
  }

  const sourceMesh = document.meshes[meshIndex];
  const vertices = sourceMesh.vertices.map((vertex) => [vertex[0], vertex[1], vertex[2]] as Vec3);
  const [uAxis, vAxis] = perpendicularAxes(inspection.params.axis);
  const tolerance = WALL_RADIUS_TOLERANCE_MM / document.mmPerUnit;
  const changes: HoleResizeChange[] = [];

  for (const hole of inspection.holes.filter((item) => uniqueHoleIds.includes(item.holeId))) {
    const centerRaw: [number, number] = [
      hole.centerMm[0] / document.mmPerUnit,
      hole.centerMm[1] / document.mmPerUnit,
    ];
    const oldRadiusRaw = (hole.diameterMm / 2) / document.mmPerUnit;
    const newRadiusRaw = (targetDiameterMm / 2) / document.mmPerUnit;
    const axisMinRaw = hole.axisMinMm / document.mmPerUnit;
    const axisMaxRaw = hole.axisMaxMm / document.mmPerUnit;
    let verticesMoved = 0;

    for (const vertex of vertices) {
      if (vertex[inspection.params.axis] < axisMinRaw - tolerance
        || vertex[inspection.params.axis] > axisMaxRaw + tolerance) continue;
      const du = vertex[uAxis] - centerRaw[0];
      const dv = vertex[vAxis] - centerRaw[1];
      const distance = Math.sqrt(du * du + dv * dv);
      if (Math.abs(distance - oldRadiusRaw) >= tolerance) continue;
      if (distance <= 1e-12) continue;
      const factor = newRadiusRaw / distance;
      vertex[uAxis] = centerRaw[0] + du * factor;
      vertex[vAxis] = centerRaw[1] + dv * factor;
      verticesMoved += 1;
    }

    changes.push({
      holeId: hole.holeId,
      oldDiameterMm: hole.diameterMm,
      newDiameterMm: Number(targetDiameterMm.toFixed(4)),
      verticesMoved,
    });
  }

  const repaired = repairMesh({ ...sourceMesh, vertices });
  const meshes = document.meshes.map((mesh, index) => index === meshIndex ? repaired.mesh : mesh);
  return {
    meshes,
    result: { inspection, changes, repairs: repaired.report },
  };
}
