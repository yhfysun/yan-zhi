import type { CadMeshPayload } from './cadEvaluator';

export type FeaFace = 'bottom' | 'top' | 'left' | 'right' | 'front' | 'back';
export type FeaQuality = 'coarse' | 'normal' | 'fine';
export type FeaMaterialKey = 'PLA' | 'PETG' | 'ABS' | 'AL6061' | 'Q235';
export type FeaLoadDirection =
  | 'normal'
  | 'down'
  | 'up'
  | 'left'
  | 'right'
  | 'forward'
  | 'back';

export interface FeaMaterial {
  key: FeaMaterialKey;
  label: string;
  youngMpa: number;
  poisson: number;
  densityKgM3: number;
  allowableMpa: number;
  note: string;
}

export const FEA_MATERIALS: readonly FeaMaterial[] = [
  {
    key: 'PLA',
    label: 'PLA · 实体等效',
    youngMpa: 3500,
    poisson: 0.36,
    densityKgM3: 1240,
    allowableMpa: 40,
    note: '各向同性等效值；未包含层向强度、孔隙率和打印方向',
  },
  {
    key: 'PETG',
    label: 'PETG · 实体等效',
    youngMpa: 2000,
    poisson: 0.38,
    densityKgM3: 1270,
    allowableMpa: 42,
    note: '各向同性等效值；实际 FFF 件应按工艺标定',
  },
  {
    key: 'ABS',
    label: 'ABS · 实体等效',
    youngMpa: 2200,
    poisson: 0.35,
    densityKgM3: 1040,
    allowableMpa: 34,
    note: '各向同性等效值；层间方向可能明显更弱',
  },
  {
    key: 'AL6061',
    label: '6061 铝',
    youngMpa: 69000,
    poisson: 0.33,
    densityKgM3: 2700,
    allowableMpa: 180,
    note: '均质线弹性近似；未考虑牌号状态、焊缝和疲劳',
  },
  {
    key: 'Q235',
    label: 'Q235 钢',
    youngMpa: 206000,
    poisson: 0.3,
    densityKgM3: 7850,
    allowableMpa: 156,
    note: '均质线弹性近似；许用值来自简化取值，不用于正式校核',
  },
] as const;

export interface FeaStudy {
  supportFace: FeaFace;
  loadFace: FeaFace;
  loadDirection?: FeaLoadDirection;
  loadTotalN: number;
  material: FeaMaterialKey;
  quality: FeaQuality;
  includeGravity: boolean;
}

export interface FeaSurfaceMesh {
  positions: Float32Array;
  triangles: Uint32Array;
  vonMisesMpa: Float32Array;
  displacementMm: Float32Array;
}

export interface FeaResult {
  status: 'solved';
  nodes: number;
  elements: number;
  meshSizeMm: [number, number, number];
  voxelVolumeMm3: number;
  brepVolumeMm3: number;
  coveragePercent: number;
  iterations: number;
  residual: number;
  maxDisplacementMm: number;
  maxDisplacementAtMm: [number, number, number];
  maxVonMisesMpa: number;
  maxVonMisesAtMm: [number, number, number];
  safetyFactor: number | null;
  nodePositions: Float32Array;
  nodeDisplacements: Float32Array;
  nodeVonMisesMpa: Float32Array;
  surface: FeaSurfaceMesh;
  warnings: string[];
  meshComparison?: {
    baselineQuality: FeaQuality;
    deflectionDeltaPercent: number;
    stressDeltaPercent: number;
  };
}

export class FeaSolverError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FeaSolverError';
  }
}

const FACE_OUTWARD: Record<FeaFace, [number, number, number]> = {
  bottom: [0, -1, 0],
  top: [0, 1, 0],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  front: [0, 0, 1],
  back: [0, 0, -1],
};

const LOAD_DIRECTION_VECTORS: Record<Exclude<FeaLoadDirection, 'normal'>, [number, number, number]> = {
  down: [0, -1, 0],
  up: [0, 1, 0],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  forward: [0, 0, 1],
  back: [0, 0, -1],
};

const FACE_AXIS: Record<FeaFace, { axis: 0 | 1 | 2; side: -1 | 1 }> = {
  left: { axis: 0, side: -1 },
  right: { axis: 0, side: 1 },
  bottom: { axis: 1, side: -1 },
  top: { axis: 1, side: 1 },
  back: { axis: 2, side: -1 },
  front: { axis: 2, side: 1 },
};

// Natural coordinates for the eight nodes of a hexahedron.
const HEX_SIGNS: ReadonlyArray<readonly [number, number, number]> = [
  [-1, -1, -1],
  [1, -1, -1],
  [1, 1, -1],
  [-1, 1, -1],
  [-1, -1, 1],
  [1, -1, 1],
  [1, 1, 1],
  [-1, 1, 1],
];

// Local corner positions on each outward face, CCW when viewed from outside.
const HEX_FACE_NODES: Record<FeaFace, readonly [number, number, number, number]> = {
  back: [0, 3, 2, 1],
  front: [4, 5, 6, 7],
  left: [0, 4, 7, 3],
  right: [1, 2, 6, 5],
  bottom: [0, 1, 5, 4],
  top: [3, 7, 6, 2],
};

interface HexMesh {
  nodePositions: Float64Array;
  elements: Uint32Array;
  cellCoords: Int32Array;
  gridDims: [number, number, number];
  insideGrid: Uint8Array;
  voxelSize: [number, number, number];
  voxelVolumeMm3: number;
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
  brepVolumeMm3: number;
}

function faceNeighborOffset(face: FeaFace): [number, number, number] {
  const config = FACE_AXIS[face];
  const offset: [number, number, number] = [0, 0, 0];
  offset[config.axis] = config.side;
  return offset;
}

function gridIndex(i: number, j: number, k: number, dims: [number, number, number]): number {
  return (k * dims[1] + j) * dims[0] + i;
}

function nodeGridIndex(
  i: number,
  j: number,
  k: number,
  dims: [number, number, number],
): number {
  return (k * (dims[1] + 1) + j) * (dims[0] + 1) + i;
}

function triangleAabbRayInside(
  px: number,
  py: number,
  pz: number,
  vertices: Float32Array,
  triangles: Uint32Array,
): boolean {
  let intersections = 0;
  for (let t = 0; t + 2 < triangles.length; t += 3) {
    const ia = triangles[t] * 3;
    const ib = triangles[t + 1] * 3;
    const ic = triangles[t + 2] * 3;
    const x1 = vertices[ia];
    const y1 = vertices[ia + 1];
    const z1 = vertices[ia + 2];
    const x2 = vertices[ib];
    const y2 = vertices[ib + 1];
    const z2 = vertices[ib + 2];
    const x3 = vertices[ic];
    const y3 = vertices[ic + 1];
    const z3 = vertices[ic + 2];
    if (Math.max(x1, x2, x3) <= px + 1e-9) continue;
    if (py < Math.min(y1, y2, y3) - 1e-9 || py > Math.max(y1, y2, y3) + 1e-9) continue;
    if (pz < Math.min(z1, z2, z3) - 1e-9 || pz > Math.max(z1, z2, z3) + 1e-9) continue;
    const denom = (y2 - y1) * (z3 - z1) - (z2 - z1) * (y3 - y1);
    if (Math.abs(denom) < 1e-12) continue;
    const u = ((py - y1) * (z3 - z1) - (pz - z1) * (y3 - y1)) / denom;
    const v = ((y2 - y1) * (pz - z1) - (z2 - z1) * (py - y1)) / denom;
    if (u < -1e-8 || v < -1e-8 || u + v > 1 + 1e-8) continue;
    const x = x1 + u * (x2 - x1) + v * (x3 - x1);
    if (x > px + 1e-8) intersections += 1;
  }
  return (intersections & 1) === 1;
}

function meshSizeFromPayload(payload: CadMeshPayload): {
  min: [number, number, number];
  max: [number, number, number];
} {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let index = 0; index + 2 < payload.vertices.length; index += 3) {
    const x = payload.vertices[index];
    const y = payload.vertices[index + 1];
    const z = payload.vertices[index + 2];
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  if (!Number.isFinite(minX)) throw new FeaSolverError('模型没有可分析的三角网格');
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
  };
}

function targetAxisCount(
  size: number,
  maxSize: number,
  target: number,
  minimum: number,
): number {
  return Math.max(minimum, Math.round(target * size / maxSize));
}

function createHexMesh(payload: CadMeshPayload, quality: FeaQuality): HexMesh {
  if (!payload.triangles.length) throw new FeaSolverError('模型没有可用于仿真的表面三角面');
  const bounds = meshSizeFromPayload(payload);
  const size: [number, number, number] = [
    bounds.max[0] - bounds.min[0],
    bounds.max[1] - bounds.min[1],
    bounds.max[2] - bounds.min[2],
  ];
  const maxSize = Math.max(...size);
  if (!(maxSize > 0)) throw new FeaSolverError('模型包围盒退化，无法生成体积网格');
  const target = quality === 'coarse' ? 14 : quality === 'fine' ? 32 : 22;
  const minimum = quality === 'coarse' ? 3 : quality === 'fine' ? 8 : 5;
  let dims: [number, number, number] = [
    targetAxisCount(size[0], maxSize, target, minimum),
    targetAxisCount(size[1], maxSize, target, minimum),
    targetAxisCount(size[2], maxSize, target, minimum),
  ];
  while (dims[0] * dims[1] * dims[2] > 9000) {
    const largest = dims.indexOf(Math.max(...dims)) as 0 | 1 | 2;
    dims[largest] = Math.max(1, dims[largest] - 1);
  }
  const voxelSize: [number, number, number] = [
    size[0] / dims[0],
    size[1] / dims[1],
    size[2] / dims[2],
  ];
  const insideGrid = new Uint8Array(dims[0] * dims[1] * dims[2]);
  const cellCoordsList: number[] = [];
  for (let k = 0; k < dims[2]; k += 1) {
    const z = bounds.min[2] + (k + 0.5) * voxelSize[2];
    for (let j = 0; j < dims[1]; j += 1) {
      const y = bounds.min[1] + (j + 0.5) * voxelSize[1];
      for (let i = 0; i < dims[0]; i += 1) {
        const x = bounds.min[0] + (i + 0.5) * voxelSize[0];
        const index = gridIndex(i, j, k, dims);
        if (!triangleAabbRayInside(x, y, z, payload.vertices, payload.triangles)) continue;
        insideGrid[index] = 1;
        cellCoordsList.push(i, j, k);
      }
    }
  }
  if (cellCoordsList.length === 0) {
    throw new FeaSolverError('当前网格精度没有覆盖到实体，请提高精度或检查模型是否为封闭实体');
  }

  const globalToNode = new Int32Array(
    (dims[0] + 1) * (dims[1] + 1) * (dims[2] + 1),
  );
  globalToNode.fill(-1);
  const nodePositionsList: number[] = [];
  const elements = new Uint32Array((cellCoordsList.length / 3) * 8);
  const cellCoords = Int32Array.from(cellCoordsList);
  let nextNode = 0;
  let out = 0;

  function ensureNode(i: number, j: number, k: number): number {
    const gridIndexValue = nodeGridIndex(i, j, k, dims);
    const existing = globalToNode[gridIndexValue];
    if (existing >= 0) return existing;
    const id = nextNode;
    nextNode += 1;
    globalToNode[gridIndexValue] = id;
    nodePositionsList.push(
      bounds.min[0] + i * voxelSize[0],
      bounds.min[1] + j * voxelSize[1],
      bounds.min[2] + k * voxelSize[2],
    );
    return id;
  }

  for (let cell = 0; cell < cellCoords.length; cell += 3) {
    const i = cellCoords[cell];
    const j = cellCoords[cell + 1];
    const k = cellCoords[cell + 2];
    const corners: Array<[number, number, number]> = [
      [i, j, k],
      [i + 1, j, k],
      [i + 1, j + 1, k],
      [i, j + 1, k],
      [i, j, k + 1],
      [i + 1, j, k + 1],
      [i + 1, j + 1, k + 1],
      [i, j + 1, k + 1],
    ];
    for (const corner of corners) {
      elements[out] = ensureNode(corner[0], corner[1], corner[2]);
      out += 1;
    }
  }

  return {
    nodePositions: Float64Array.from(nodePositionsList),
    elements,
    cellCoords,
    gridDims: dims,
    insideGrid,
    voxelSize,
    voxelVolumeMm3: voxelSize[0] * voxelSize[1] * voxelSize[2],
    boundsMin: bounds.min,
    boundsMax: bounds.max,
    brepVolumeMm3: payload.volumeMm3,
  };
}

function elasticityMatrix(youngMpa: number, poisson: number): Float64Array {
  if (!(youngMpa > 0) || !(poisson > -0.5 && poisson < 0.5)) {
    throw new FeaSolverError('材料弹性参数无效');
  }
  const lambda = youngMpa * poisson
    / ((1 + poisson) * (1 - 2 * poisson));
  const mu = youngMpa / (2 * (1 + poisson));
  const d = new Float64Array(36);
  const normal = lambda + 2 * mu;
  d[0] = normal;
  d[1] = lambda;
  d[2] = lambda;
  d[6] = lambda;
  d[7] = normal;
  d[8] = lambda;
  d[12] = lambda;
  d[13] = lambda;
  d[14] = normal;
  d[21] = mu;
  d[28] = mu;
  d[35] = mu;
  return d;
}

function shapeDerivative(
  node: number,
  xi: number,
  eta: number,
  zeta: number,
): [number, number, number] {
  const [sx, sy, sz] = HEX_SIGNS[node];
  return [
    sx * (1 + eta * sy) * (1 + zeta * sz) / 8,
    sy * (1 + xi * sx) * (1 + zeta * sz) / 8,
    sz * (1 + xi * sx) * (1 + eta * sy) / 8,
  ];
}

function hexBMatrix(
  xi: number,
  eta: number,
  zeta: number,
  dx: number,
  dy: number,
  dz: number,
  withIncompatibleModes = false,
): Float64Array {
  const columns = withIncompatibleModes ? 33 : 24;
  const b = new Float64Array(6 * columns);
  for (let node = 0; node < 8; node += 1) {
    const [dxi, deta, dzeta] = shapeDerivative(node, xi, eta, zeta);
    const dNdx = dxi * 2 / dx;
    const dNdy = deta * 2 / dy;
    const dNdz = dzeta * 2 / dz;
    const col = node * 3;
    b[0 * columns + col] = dNdx;
    b[1 * columns + col + 1] = dNdy;
    b[2 * columns + col + 2] = dNdz;
    b[3 * columns + col] = dNdy;
    b[3 * columns + col + 1] = dNdx;
    b[4 * columns + col + 1] = dNdz;
    b[4 * columns + col + 2] = dNdy;
    b[5 * columns + col] = dNdz;
    b[5 * columns + col + 2] = dNdx;
  }
  if (withIncompatibleModes) {
    const coords = [xi, eta, zeta];
    const spans = [dx, dy, dz];
    for (let mode = 0; mode < 3; mode += 1) {
      // Wilson incompatible modes: 1 - xi^2, 1 - eta^2, 1 - zeta^2.
      const gradients = [0, 0, 0];
      gradients[mode] = -2 * coords[mode] * 2 / spans[mode];
      for (let component = 0; component < 3; component += 1) {
        const col = 24 + mode * 3 + component;
        if (component === 0) {
          b[0 * columns + col] = gradients[0];
          b[3 * columns + col] = gradients[1];
          b[5 * columns + col] = gradients[2];
        } else if (component === 1) {
          b[1 * columns + col] = gradients[1];
          b[3 * columns + col] = gradients[0];
          b[4 * columns + col] = gradients[2];
        } else {
          b[2 * columns + col] = gradients[2];
          b[4 * columns + col] = gradients[1];
          b[5 * columns + col] = gradients[0];
        }
      }
    }
  }
  return b;
}

function invertSquare(matrix: Float64Array, size: number): Float64Array {
  const augmented = new Float64Array(size * size * 2);
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      augmented[row * size * 2 + col] = matrix[row * size + col];
      augmented[row * size * 2 + size + col] = row === col ? 1 : 0;
    }
  }
  for (let pivot = 0; pivot < size; pivot += 1) {
    let best = pivot;
    for (let row = pivot + 1; row < size; row += 1) {
      if (Math.abs(augmented[row * size * 2 + pivot])
        > Math.abs(augmented[best * size * 2 + pivot])) {
        best = row;
      }
    }
    const pivotValue = augmented[best * size * 2 + pivot];
    if (Math.abs(pivotValue) < 1e-18) throw new FeaSolverError('非协调模式矩阵奇异');
    if (best !== pivot) {
      for (let col = 0; col < size * 2; col += 1) {
        const temp = augmented[pivot * size * 2 + col];
        augmented[pivot * size * 2 + col] = augmented[best * size * 2 + col];
        augmented[best * size * 2 + col] = temp;
      }
    }
    const pivotRow = pivot * size * 2;
    for (let col = 0; col < size * 2; col += 1) {
      augmented[pivotRow + col] /= pivotValue;
    }
    for (let row = 0; row < size; row += 1) {
      if (row === pivot) continue;
      const factor = augmented[row * size * 2 + pivot];
      if (Math.abs(factor) < 1e-20) continue;
      for (let col = 0; col < size * 2; col += 1) {
        augmented[row * size * 2 + col] -= factor * augmented[pivotRow + col];
      }
    }
  }
  const inverse = new Float64Array(size * size);
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      inverse[row * size + col] = augmented[row * size * 2 + size + col];
    }
  }
  return inverse;
}

function condenseIncompatibleModes(k33: Float64Array): Float64Array {
  const base = 24;
  const extra = 9;
  const total = base + extra;
  const kaa = new Float64Array(extra * extra);
  for (let row = 0; row < extra; row += 1) {
    for (let col = 0; col < extra; col += 1) {
      kaa[row * extra + col] = k33[(base + row) * total + base + col];
    }
  }
  const invKaa = invertSquare(kaa, extra);
  const condensed = new Float64Array(base * base);
  const temp = new Float64Array(extra * base);
  for (let col = 0; col < base; col += 1) {
    for (let row = 0; row < extra; row += 1) {
      let value = 0;
      for (let inner = 0; inner < extra; inner += 1) {
        value += invKaa[row * extra + inner] * k33[(base + inner) * total + col];
      }
      temp[row * base + col] = value;
    }
  }
  for (let row = 0; row < base; row += 1) {
    for (let col = 0; col < base; col += 1) {
      let correction = 0;
      for (let inner = 0; inner < extra; inner += 1) {
        correction += k33[row * total + base + inner] * temp[inner * base + col];
      }
      condensed[row * base + col] = k33[row * total + col] - correction;
    }
  }
  return condensed;
}

function hex8Stiffness(
  dx: number,
  dy: number,
  dz: number,
  d: Float64Array,
): Float64Array {
  const total = 33;
  const k33 = new Float64Array(total * total);
  const gauss = 1 / Math.sqrt(3);
  const detJ = dx * dy * dz / 8;
  for (const xi of [-gauss, gauss]) {
    for (const eta of [-gauss, gauss]) {
      for (const zeta of [-gauss, gauss]) {
        const b = hexBMatrix(xi, eta, zeta, dx, dy, dz, true);
        const db = new Float64Array(6 * total);
        for (let r = 0; r < 6; r += 1) {
          for (let c = 0; c < total; c += 1) {
            let value = 0;
            for (let m = 0; m < 6; m += 1) value += d[r * 6 + m] * b[m * total + c];
            db[r * total + c] = value * detJ;
          }
        }
        for (let c1 = 0; c1 < total; c1 += 1) {
          for (let c2 = 0; c2 < total; c2 += 1) {
            let value = 0;
            for (let r = 0; r < 6; r += 1) value += b[r * total + c1] * db[r * total + c2];
            k33[c1 * total + c2] += value;
          }
        }
      }
    }
  }
  return condenseIncompatibleModes(k33);
}

function fixedDofsForFace(mesh: HexMesh, face: FeaFace): Uint8Array {
  const nodeCount = mesh.nodePositions.length / 3;
  const fixed = new Uint8Array(nodeCount * 3);
  const config = FACE_AXIS[face];
  const value = config.side < 0 ? mesh.boundsMin[config.axis] : mesh.boundsMax[config.axis];
  const tolerance = Math.max(1e-6, mesh.voxelSize[config.axis] * 1e-5);
  for (let node = 0; node < nodeCount; node += 1) {
    const coordinate = mesh.nodePositions[node * 3 + config.axis];
    if (Math.abs(coordinate - value) <= tolerance) {
      fixed[node * 3] = 1;
      fixed[node * 3 + 1] = 1;
      fixed[node * 3 + 2] = 1;
    }
  }
  return fixed;
}

function elementOnFace(
  mesh: HexMesh,
  elementIndex: number,
  face: FeaFace,
): boolean {
  const [di, dj, dk] = faceNeighborOffset(face);
  const i = mesh.cellCoords[elementIndex * 3] + di;
  const j = mesh.cellCoords[elementIndex * 3 + 1] + dj;
  const k = mesh.cellCoords[elementIndex * 3 + 2] + dk;
  const [nx, ny, nz] = mesh.gridDims;
  if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) return true;
  return mesh.insideGrid[gridIndex(i, j, k, mesh.gridDims)] === 0;
}

function faceArea(mesh: HexMesh, face: FeaFace): number {
  const { axis } = FACE_AXIS[face];
  const [dx, dy, dz] = mesh.voxelSize;
  if (axis === 0) return dy * dz;
  if (axis === 1) return dx * dz;
  return dx * dy;
}

function assembleLoadVector(
  mesh: HexMesh,
  study: FeaStudy,
  material: FeaMaterial,
): Float64Array {
  if (study.supportFace === study.loadFace) {
    throw new FeaSolverError('固定面与载荷面不能相同，否则没有有效加载路径');
  }
  if (!(study.loadTotalN > 0) && !study.includeGravity) {
    throw new FeaSolverError('至少需要设置一个大于 0 的面载荷或启用自重');
  }
  const load = new Float64Array((mesh.nodePositions.length / 3) * 3);
  const elementCount = mesh.elements.length / 8;
  if (study.loadTotalN > 0) {
    const loadedElements: number[] = [];
    for (let element = 0; element < elementCount; element += 1) {
      if (elementOnFace(mesh, element, study.loadFace)) loadedElements.push(element);
    }
    if (!loadedElements.length) throw new FeaSolverError('载荷面没有找到可加载的表面');
    const totalArea = loadedElements.length * faceArea(mesh, study.loadFace);
    const pressure = study.loadTotalN / totalArea;
    const outward = FACE_OUTWARD[study.loadFace];
    const direction = study.loadDirection && study.loadDirection !== 'normal'
      ? LOAD_DIRECTION_VECTORS[study.loadDirection]
      : outward.map((component) => -component);
    const elementForce = pressure * faceArea(mesh, study.loadFace);
    for (const element of loadedElements) {
      const faceNodes = HEX_FACE_NODES[study.loadFace];
      for (const localNode of faceNodes) {
        const node = mesh.elements[element * 8 + localNode];
        for (let axis = 0; axis < 3; axis += 1) {
          load[node * 3 + axis] += direction[axis] * elementForce / 4;
        }
      }
    }
  }
  if (study.includeGravity) {
    const elementWeight = material.densityKgM3 * 9.80665e-9 * mesh.voxelVolumeMm3;
    for (let element = 0; element < elementCount; element += 1) {
      for (let localNode = 0; localNode < 8; localNode += 1) {
        const node = mesh.elements[element * 8 + localNode];
        load[node * 3 + 1] -= elementWeight / 8;
      }
    }
  }
  return load;
}

interface ReducedMatrix {
  rowPtr: Uint32Array;
  cols: Uint32Array;
  values: Float64Array;
  diagonal: Float64Array;
  globalFromFree: Uint32Array;
  freeFromGlobal: Int32Array;
}

function assembleReducedMatrix(
  mesh: HexMesh,
  stiffness: Float64Array,
  fixed: Uint8Array,
): ReducedMatrix {
  const nodeCount = mesh.nodePositions.length / 3;
  const dofCount = nodeCount * 3;
  const rows = Array.from({ length: dofCount }, () => new Map<number, number>());
  const elementCount = mesh.elements.length / 8;
  for (let element = 0; element < elementCount; element += 1) {
    const elementDofs = new Int32Array(24);
    for (let localNode = 0; localNode < 8; localNode += 1) {
      const node = mesh.elements[element * 8 + localNode];
      elementDofs[localNode * 3] = node * 3;
      elementDofs[localNode * 3 + 1] = node * 3 + 1;
      elementDofs[localNode * 3 + 2] = node * 3 + 2;
    }
    for (let row = 0; row < 24; row += 1) {
      const globalRow = elementDofs[row];
      if (fixed[globalRow]) continue;
      const target = rows[globalRow];
      for (let col = 0; col < 24; col += 1) {
        const globalCol = elementDofs[col];
        if (fixed[globalCol]) continue;
        const value = stiffness[row * 24 + col];
        if (Math.abs(value) < 1e-12) continue;
        target.set(globalCol, (target.get(globalCol) || 0) + value);
      }
    }
  }
  const freeFromGlobal = new Int32Array(dofCount);
  freeFromGlobal.fill(-1);
  const globalFromFreeBuffer = new Uint32Array(dofCount);
  let freeCount = 0;
  for (let dof = 0; dof < dofCount; dof += 1) {
    if (fixed[dof]) continue;
    freeFromGlobal[dof] = freeCount;
    globalFromFreeBuffer[freeCount] = dof;
    freeCount += 1;
  }
  if (freeCount === 0) throw new FeaSolverError('固定约束覆盖了全部节点，无法求解');
  const globalFromFree = globalFromFreeBuffer.slice(0, freeCount);
  const rowPtr = new Uint32Array(freeCount + 1);
  const colsList: number[] = [];
  const valuesList: number[] = [];
  const diagonal = new Float64Array(freeCount);
  for (let freeRow = 0; freeRow < freeCount; freeRow += 1) {
    rowPtr[freeRow] = colsList.length;
    const globalRow = globalFromFree[freeRow];
    const entries = [...rows[globalRow].entries()]
      .map(([globalCol, value]) => [freeFromGlobal[globalCol], value] as const)
      .filter(([freeCol]) => freeCol >= 0)
      .sort((a, b) => a[0] - b[0]);
    for (const [freeCol, value] of entries) {
      colsList.push(freeCol);
      valuesList.push(value);
      if (freeCol === freeRow) diagonal[freeRow] = value;
    }
  }
  rowPtr[freeCount] = colsList.length;
  return {
    rowPtr,
    cols: Uint32Array.from(colsList),
    values: Float64Array.from(valuesList),
    diagonal,
    globalFromFree,
    freeFromGlobal,
  };
}

function dot(a: Float64Array, b: Float64Array): number {
  let sum = 0;
  for (let index = 0; index < a.length; index += 1) sum += a[index] * b[index];
  return sum;
}

function multiplyReduced(matrix: ReducedMatrix, vector: Float64Array): Float64Array {
  const out = new Float64Array(vector.length);
  for (let row = 0; row < vector.length; row += 1) {
    let sum = 0;
    for (let pos = matrix.rowPtr[row]; pos < matrix.rowPtr[row + 1]; pos += 1) {
      sum += matrix.values[pos] * vector[matrix.cols[pos]];
    }
    out[row] = sum;
  }
  return out;
}

function solvePcg(
  matrix: ReducedMatrix,
  rhs: Float64Array,
  quality: FeaQuality,
): { solution: Float64Array; iterations: number; residual: number } {
  const size = rhs.length;
  const solution = new Float64Array(size);
  const r = Float64Array.from(rhs);
  const z = new Float64Array(size);
  const p = new Float64Array(size);
  const rhsNorm = Math.sqrt(dot(rhs, rhs));
  if (!(rhsNorm > 1e-14)) throw new FeaSolverError('载荷向量接近 0，无法计算有效结果');
  const tolerance = Math.max(1e-10, rhsNorm * (quality === 'fine' ? 2e-7 : 5e-7));
  for (let i = 0; i < size; i += 1) {
    const diag = matrix.diagonal[i];
    if (!(diag > 0) || !Number.isFinite(diag)) {
      throw new FeaSolverError('刚度矩阵出现零对角项，通常是网格不连通或约束不足');
    }
    z[i] = r[i] / diag;
    p[i] = z[i];
  }
  let rz = dot(r, z);
  const maxIterations = quality === 'coarse' ? 600 : quality === 'fine' ? 1500 : 1000;
  let iterations = 0;
  let residual = rhsNorm;
  for (; iterations < maxIterations; iterations += 1) {
    const ap = multiplyReduced(matrix, p);
    const pap = dot(p, ap);
    if (!(pap > 1e-20) || !Number.isFinite(pap)) {
      throw new FeaSolverError('刚度矩阵求解出现非正定结果，请增加约束或降低网格畸变');
    }
    const alpha = rz / pap;
    for (let i = 0; i < size; i += 1) {
      solution[i] += alpha * p[i];
      r[i] -= alpha * ap[i];
    }
    residual = Math.sqrt(dot(r, r));
    if (!Number.isFinite(residual)) throw new FeaSolverError('求解过程产生非有限数值');
    if (residual <= tolerance) break;
    for (let i = 0; i < size; i += 1) z[i] = r[i] / matrix.diagonal[i];
    const nextRz = dot(r, z);
    const beta = nextRz / Math.max(1e-30, rz);
    for (let i = 0; i < size; i += 1) p[i] = z[i] + beta * p[i];
    rz = nextRz;
  }
  if (residual > rhsNorm * 0.02) {
    throw new FeaSolverError(
      `线性求解未收敛（相对残差 ${(residual / rhsNorm * 100).toFixed(2)}%），请降低网格精度或加强约束`,
    );
  }
  return { solution, iterations, residual: residual / rhsNorm };
}

function elementStress(
  mesh: HexMesh,
  element: number,
  displacements: Float64Array,
  d: Float64Array,
): Float64Array {
  const b = hexBMatrix(0, 0, 0, mesh.voxelSize[0], mesh.voxelSize[1], mesh.voxelSize[2]);
  const localU = new Float64Array(24);
  for (let localNode = 0; localNode < 8; localNode += 1) {
    const node = mesh.elements[element * 8 + localNode];
    localU[localNode * 3] = displacements[node * 3];
    localU[localNode * 3 + 1] = displacements[node * 3 + 1];
    localU[localNode * 3 + 2] = displacements[node * 3 + 2];
  }
  const strain = new Float64Array(6);
  for (let row = 0; row < 6; row += 1) {
    for (let col = 0; col < 24; col += 1) {
      strain[row] += b[row * 24 + col] * localU[col];
    }
  }
  const stress = new Float64Array(6);
  for (let row = 0; row < 6; row += 1) {
    for (let col = 0; col < 6; col += 1) {
      stress[row] += d[row * 6 + col] * strain[col];
    }
  }
  return stress;
}

function vonMises(stress: Float64Array): number {
  const sx = stress[0];
  const sy = stress[1];
  const sz = stress[2];
  const txy = stress[3];
  const tyz = stress[4];
  const tzx = stress[5];
  return Math.sqrt(Math.max(
    0,
    0.5 * ((sx - sy) ** 2 + (sy - sz) ** 2 + (sz - sx) ** 2)
      + 3 * (txy ** 2 + tyz ** 2 + tzx ** 2),
  ));
}

interface SurfacePayload {
  positions: Float32Array;
  triangles: Uint32Array;
  vonMisesMpa: Float32Array;
  displacementMm: Float32Array;
}

function createSurfacePayload(
  mesh: HexMesh,
  nodalVm: Float32Array,
  nodalDisp: Float32Array | Float64Array,
): SurfacePayload {
  const positions: number[] = [];
  const scalars: number[] = [];
  const displacements: number[] = [];
  const triangles: number[] = [];
  const elementCount = mesh.elements.length / 8;
  const faces: FeaFace[] = ['back', 'front', 'left', 'right', 'bottom', 'top'];
  for (let element = 0; element < elementCount; element += 1) {
    for (const face of faces) {
      if (!elementOnFace(mesh, element, face)) continue;
      const base = positions.length / 3;
      const faceNodes = HEX_FACE_NODES[face];
      for (const localNode of faceNodes) {
        const node = mesh.elements[element * 8 + localNode];
        positions.push(
          mesh.nodePositions[node * 3],
          mesh.nodePositions[node * 3 + 1],
          mesh.nodePositions[node * 3 + 2],
        );
        scalars.push(nodalVm[node]);
        displacements.push(
          nodalDisp[node * 3],
          nodalDisp[node * 3 + 1],
          nodalDisp[node * 3 + 2],
        );
      }
      triangles.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  return {
    positions: Float32Array.from(positions),
    triangles: Uint32Array.from(triangles),
    vonMisesMpa: Float32Array.from(scalars),
    displacementMm: Float32Array.from(displacements),
  };
}

export function materialPreset(key: FeaMaterialKey): FeaMaterial {
  return FEA_MATERIALS.find((item) => item.key === key) || FEA_MATERIALS[0];
}

export function solveLinearStaticFea(
  payload: CadMeshPayload,
  study: FeaStudy,
): FeaResult {
  const material = materialPreset(study.material);
  const mesh = createHexMesh(payload, study.quality);
  const d = elasticityMatrix(material.youngMpa, material.poisson);
  const stiffness = hex8Stiffness(
    mesh.voxelSize[0],
    mesh.voxelSize[1],
    mesh.voxelSize[2],
    d,
  );
  const fixed = fixedDofsForFace(mesh, study.supportFace);
  const matrix = assembleReducedMatrix(mesh, stiffness, fixed);
  const globalLoad = assembleLoadVector(mesh, study, material);
  const rhs = new Float64Array(matrix.globalFromFree.length);
  for (let free = 0; free < rhs.length; free += 1) {
    rhs[free] = globalLoad[matrix.globalFromFree[free]];
  }
  const solved = solvePcg(matrix, rhs, study.quality);
  const displacements = new Float64Array(globalLoad.length);
  for (let free = 0; free < solved.solution.length; free += 1) {
    displacements[matrix.globalFromFree[free]] = solved.solution[free];
  }

  const nodeCount = mesh.nodePositions.length / 3;
  const nodalVm = new Float32Array(nodeCount);
  const nodalVmSum = new Float64Array(nodeCount);
  const nodalVmCount = new Uint16Array(nodeCount);
  const elementCount = mesh.elements.length / 8;
  for (let element = 0; element < elementCount; element += 1) {
    const vm = vonMises(elementStress(mesh, element, displacements, d));
    for (let localNode = 0; localNode < 8; localNode += 1) {
      const node = mesh.elements[element * 8 + localNode];
      nodalVmSum[node] += vm;
      nodalVmCount[node] += 1;
    }
  }
  for (let node = 0; node < nodeCount; node += 1) {
    nodalVm[node] = nodalVmCount[node] > 0
      ? nodalVmSum[node] / nodalVmCount[node]
      : 0;
  }

  const nodalDisp = new Float32Array(nodeCount);
  let maxDisplacement = 0;
  let maxDisplacementNode = 0;
  let maxVm = 0;
  let maxVmNode = 0;
  for (let node = 0; node < nodeCount; node += 1) {
    const dx = displacements[node * 3];
    const dy = displacements[node * 3 + 1];
    const dz = displacements[node * 3 + 2];
    const magnitude = Math.hypot(dx, dy, dz);
    nodalDisp[node] = magnitude;
    if (magnitude > maxDisplacement) {
      maxDisplacement = magnitude;
      maxDisplacementNode = node;
    }
    if (nodalVm[node] > maxVm) {
      maxVm = nodalVm[node];
      maxVmNode = node;
    }
  }
  const coveragePercent = mesh.brepVolumeMm3 > 0
    ? mesh.voxelVolumeMm3 * elementCount / mesh.brepVolumeMm3 * 100
    : 0;
  const warnings: string[] = [
    '线弹性、小变形、各向同性近似；结果用于方案比较，不替代实验或认证',
  ];
  if (coveragePercent < 78 || coveragePercent > 135) {
    warnings.push(`体素网格体积覆盖为 ${coveragePercent.toFixed(0)}%，薄壁或曲面可能未被准确离散`);
  }
  if (study.material === 'PLA' || study.material === 'PETG' || study.material === 'ABS') {
    warnings.push('塑料件未包含 FFF 层向各向异性、层间强度、孔隙与蠕变');
  }
  if (maxDisplacement > Math.max(...payload.sizeMm) / 50) {
    warnings.push('最大位移超过模型最长尺寸的 2%，小变形假设可能不再适用');
  }
  if (maxVm > material.allowableMpa) {
    warnings.push('最大 von Mises 应力超过当前简化许用值，请增大截面或核对载荷');
  }

  return {
    status: 'solved',
    nodes: nodeCount,
    elements: elementCount,
    meshSizeMm: [mesh.voxelSize[0], mesh.voxelSize[1], mesh.voxelSize[2]],
    voxelVolumeMm3: mesh.voxelVolumeMm3 * elementCount,
    brepVolumeMm3: mesh.brepVolumeMm3,
    coveragePercent,
    iterations: solved.iterations,
    residual: solved.residual,
    maxDisplacementMm: maxDisplacement,
    maxDisplacementAtMm: [
      mesh.nodePositions[maxDisplacementNode * 3],
      mesh.nodePositions[maxDisplacementNode * 3 + 1],
      mesh.nodePositions[maxDisplacementNode * 3 + 2],
    ],
    maxVonMisesMpa: maxVm,
    maxVonMisesAtMm: [
      mesh.nodePositions[maxVmNode * 3],
      mesh.nodePositions[maxVmNode * 3 + 1],
      mesh.nodePositions[maxVmNode * 3 + 2],
    ],
    safetyFactor: maxVm > 1e-9 ? material.allowableMpa / maxVm : null,
    nodePositions: Float32Array.from(mesh.nodePositions),
    nodeDisplacements: Float32Array.from(displacements),
    nodeVonMisesMpa: nodalVm,
    surface: createSurfacePayload(mesh, nodalVm, displacements),
    warnings,
  };
}

export function feaResultTransferables(result: FeaResult): Transferable[] {
  return [
    result.nodePositions.buffer,
    result.nodeDisplacements.buffer,
    result.nodeVonMisesMpa.buffer,
    result.surface.positions.buffer,
    result.surface.triangles.buffer,
    result.surface.vonMisesMpa.buffer,
    result.surface.displacementMm.buffer,
  ];
}

export function maxStressColor(value: number, max: number): [number, number, number] {
  const t = max > 1e-9 ? Math.min(1, Math.max(0, value / max)) : 0;
  if (t < 0.5) {
    const s = t * 2;
    return [
      Math.round(38 + s * 185),
      Math.round(166 + s * 65),
      Math.round(154 - s * 38),
    ];
  }
  const s = (t - 0.5) * 2;
  return [
    Math.round(223 + s * 22),
    Math.round(231 - s * 162),
    Math.round(116 - s * 82),
  ];
}
