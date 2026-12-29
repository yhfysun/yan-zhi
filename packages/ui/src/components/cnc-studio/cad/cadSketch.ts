export type CadSketchPoint = {
  id: string;
  xMm: number;
  yMm: number;
};

export type CadSketchLine = {
  id: string;
  kind: 'line';
  startPointId: string;
  endPointId: string;
};

export type CadSketchCircle = {
  id: string;
  kind: 'circle';
  centerPointId: string;
  radiusMm: number;
};

export type CadSketchEntity = CadSketchLine | CadSketchCircle;

export type CadSketchConstraint =
  | { id: string; kind: 'coincident'; pointA: string; pointB: string }
  | { id: string; kind: 'horizontal'; entityId: string }
  | { id: string; kind: 'vertical'; entityId: string }
  | { id: string; kind: 'distance'; pointA: string; pointB: string; valueMm: number }
  | { id: string; kind: 'radius'; entityId: string; valueMm: number }
  | { id: string; kind: 'diameter'; entityId: string; valueMm: number }
  | { id: string; kind: 'parallel'; entityA: string; entityB: string }
  | { id: string; kind: 'perpendicular'; entityA: string; entityB: string }
  | { id: string; kind: 'concentric'; entityA: string; entityB: string }
  | { id: string; kind: 'fixed'; pointId: string; xMm: number; yMm: number };

export type CadSketchDocument = {
  format: 'yanzhi.cad-sketch';
  version: 1;
  plane: 'XY' | 'XZ' | 'YZ';
  points: CadSketchPoint[];
  entities: CadSketchEntity[];
  constraints: CadSketchConstraint[];
};

export type CadSketchStatus =
  | 'under-constrained'
  | 'fully-constrained'
  | 'over-constrained'
  | 'conflict';

export type CadSketchSolveResult = {
  status: CadSketchStatus;
  degreesOfFreedom: number;
  residual: number;
  iterations: number;
  converged: boolean;
  conflicts: string[];
  document: CadSketchDocument;
};

type VariableLayout = {
  pointVariables: Map<string, [number, number]>;
  circleRadiusVariables: Map<string, number>;
  values: number[];
  pointCount: number;
};

type Residual = {
  constraintId: string;
  values: number[];
};

const MAX_ITERATIONS = 80;
const RESIDUAL_TOLERANCE = 1e-7;
const RANK_TOLERANCE = 1e-7;
const FINITE_DIFFERENCE_STEP = 1e-5;

function clampNumber(value: number, fallback = 0): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function buildLayout(document: CadSketchDocument): VariableLayout {
  const pointVariables = new Map<string, [number, number]>();
  const circleRadiusVariables = new Map<string, number>();
  const values: number[] = [];
  for (const point of document.points) {
    pointVariables.set(point.id, [values.length, values.length + 1]);
    values.push(clampNumber(point.xMm), clampNumber(point.yMm));
  }
  for (const entity of document.entities) {
    if (entity.kind !== 'circle') continue;
    circleRadiusVariables.set(entity.id, values.length);
    values.push(Math.max(1e-6, clampNumber(entity.radiusMm, 1)));
  }
  return {
    pointVariables,
    circleRadiusVariables,
    values,
    pointCount: document.points.length,
  };
}

function pointAt(layout: VariableLayout, pointId: string, values: number[]): [number, number] {
  const indexes = layout.pointVariables.get(pointId);
  if (!indexes) throw new Error(`草图点 ${pointId} 不存在`);
  return [values[indexes[0]], values[indexes[1]]];
}

function lineVector(
  layout: VariableLayout,
  entity: CadSketchEntity,
  values: number[],
): [number, number] {
  if (entity.kind !== 'line') throw new Error(`实体 ${entity.id} 不是直线`);
  const start = pointAt(layout, entity.startPointId, values);
  const end = pointAt(layout, entity.endPointId, values);
  return [end[0] - start[0], end[1] - start[1]];
}

function normalizedVector(vector: [number, number]): [number, number] {
  const length = Math.hypot(vector[0], vector[1]);
  return length > 1e-12 ? [vector[0] / length, vector[1] / length] : [0, 0];
}

function evaluateResiduals(
  document: CadSketchDocument,
  layout: VariableLayout,
  values: number[],
): Residual[] {
  const entityById = new Map(document.entities.map((entity) => [entity.id, entity]));
  const residuals: Residual[] = [];
  const push = (constraintId: string, entries: number[]) => {
    residuals.push({ constraintId, values: entries });
  };
  for (const constraint of document.constraints) {
    if (constraint.kind === 'coincident') {
      const a = pointAt(layout, constraint.pointA, values);
      const b = pointAt(layout, constraint.pointB, values);
      push(constraint.id, [a[0] - b[0], a[1] - b[1]]);
      continue;
    }
    if (constraint.kind === 'fixed') {
      const point = pointAt(layout, constraint.pointId, values);
      push(constraint.id, [point[0] - constraint.xMm, point[1] - constraint.yMm]);
      continue;
    }
    if (constraint.kind === 'horizontal' || constraint.kind === 'vertical') {
      const entity = entityById.get(constraint.entityId);
      if (!entity || entity.kind !== 'line') {
        throw new Error(`约束 ${constraint.id} 引用的直线 ${constraint.entityId} 不存在`);
      }
      const vector = lineVector(layout, entity, values);
      push(constraint.id, [constraint.kind === 'horizontal' ? vector[1] : vector[0]]);
      continue;
    }
    if (constraint.kind === 'distance') {
      const a = pointAt(layout, constraint.pointA, values);
      const b = pointAt(layout, constraint.pointB, values);
      push(constraint.id, [Math.hypot(a[0] - b[0], a[1] - b[1]) - constraint.valueMm]);
      continue;
    }
    if (constraint.kind === 'radius' || constraint.kind === 'diameter') {
      const entity = entityById.get(constraint.entityId);
      if (!entity || entity.kind !== 'circle') {
        throw new Error(`约束 ${constraint.id} 引用的圆 ${constraint.entityId} 不存在`);
      }
      const variableIndex = layout.circleRadiusVariables.get(entity.id);
      if (variableIndex === undefined) throw new Error(`圆 ${entity.id} 缺少半径变量`);
      const radius = values[variableIndex];
      push(constraint.id, [
        (constraint.kind === 'radius' ? radius : radius * 2) - constraint.valueMm,
      ]);
      continue;
    }
    if (constraint.kind === 'parallel' || constraint.kind === 'perpendicular') {
      const entityA = entityById.get(constraint.entityA);
      const entityB = entityById.get(constraint.entityB);
      if (!entityA || !entityB || entityA.kind !== 'line' || entityB.kind !== 'line') {
        throw new Error(`约束 ${constraint.id} 引用的平行/垂直线不存在`);
      }
      const a = normalizedVector(lineVector(layout, entityA, values));
      const b = normalizedVector(lineVector(layout, entityB, values));
      const dot = a[0] * b[0] + a[1] * b[1];
      const cross = a[0] * b[1] - a[1] * b[0];
      push(constraint.id, [constraint.kind === 'parallel' ? cross : dot]);
      continue;
    }
    if (constraint.kind === 'concentric') {
      const entityA = entityById.get(constraint.entityA);
      const entityB = entityById.get(constraint.entityB);
      if (!entityA || !entityB || entityA.kind !== 'circle' || entityB.kind !== 'circle') {
        throw new Error(`约束 ${constraint.id} 引用的同心圆不存在`);
      }
      const a = pointAt(layout, entityA.centerPointId, values);
      const b = pointAt(layout, entityB.centerPointId, values);
      push(constraint.id, [a[0] - b[0], a[1] - b[1]]);
    }
  }
  return residuals;
}

function flattenResiduals(residuals: Residual[]): number[] {
  return residuals.flatMap((entry) => entry.values);
}

function matrixRank(matrix: number[][], tolerance = RANK_TOLERANCE): number {
  if (!matrix.length || !matrix[0]?.length) return 0;
  const rows = matrix.map((row) => [...row]);
  const rowCount = rows.length;
  const columnCount = rows[0].length;
  let rank = 0;
  for (let column = 0; column < columnCount && rank < rowCount; column += 1) {
    let pivotRow = rank;
    let pivotValue = Math.abs(rows[pivotRow][column]);
    for (let row = rank + 1; row < rowCount; row += 1) {
      const candidate = Math.abs(rows[row][column]);
      if (candidate > pivotValue) {
        pivotValue = candidate;
        pivotRow = row;
      }
    }
    if (pivotValue <= tolerance) continue;
    [rows[rank], rows[pivotRow]] = [rows[pivotRow], rows[rank]];
    const pivot = rows[rank][column];
    for (let row = rank + 1; row < rowCount; row += 1) {
      const factor = rows[row][column] / pivot;
      if (Math.abs(factor) <= 1e-15) continue;
      for (let nextColumn = column; nextColumn < columnCount; nextColumn += 1) {
        rows[row][nextColumn] -= factor * rows[rank][nextColumn];
      }
    }
    rank += 1;
  }
  return rank;
}

function jacobian(
  document: CadSketchDocument,
  layout: VariableLayout,
  values: number[],
  baseline: number[],
): number[][] {
  const rows = baseline.length;
  const columns = values.length;
  const result: number[][] = Array.from({ length: rows }, () => new Array<number>(columns).fill(0));
  for (let column = 0; column < columns; column += 1) {
    const stepped = [...values];
    stepped[column] += FINITE_DIFFERENCE_STEP;
    const candidate = flattenResiduals(evaluateResiduals(document, layout, stepped));
    for (let row = 0; row < rows; row += 1) {
      result[row][column] = (candidate[row] - baseline[row]) / FINITE_DIFFERENCE_STEP;
    }
  }
  return result;
}

function solveLinearSystem(matrix: number[][], vector: number[]): number[] | null {
  const size = vector.length;
  const augmented = matrix.map((row, rowIndex) => [...row, vector[rowIndex]]);
  for (let column = 0; column < size; column += 1) {
    let pivotRow = column;
    let pivotValue = Math.abs(augmented[column][column]);
    for (let row = column + 1; row < size; row += 1) {
      const candidate = Math.abs(augmented[row][column]);
      if (candidate > pivotValue) {
        pivotValue = candidate;
        pivotRow = row;
      }
    }
    if (pivotValue <= 1e-14) return null;
    [augmented[column], augmented[pivotRow]] = [augmented[pivotRow], augmented[column]];
    const pivot = augmented[column][column];
    for (let nextColumn = column; nextColumn <= size; nextColumn += 1) {
      augmented[column][nextColumn] /= pivot;
    }
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = augmented[row][column];
      if (Math.abs(factor) <= 1e-15) continue;
      for (let nextColumn = column; nextColumn <= size; nextColumn += 1) {
        augmented[row][nextColumn] -= factor * augmented[column][nextColumn];
      }
    }
  }
  return augmented.map((row) => row[size]);
}

function lmStep(jacobianMatrix: number[][], residualVector: number[], damping: number): number[] | null {
  const columns = jacobianMatrix[0]?.length ?? 0;
  const normal: number[][] = Array.from({ length: columns }, () => new Array<number>(columns).fill(0));
  const gradient = new Array<number>(columns).fill(0);
  for (let row = 0; row < jacobianMatrix.length; row += 1) {
    const values = jacobianMatrix[row];
    for (let i = 0; i < columns; i += 1) {
      gradient[i] -= values[i] * residualVector[row];
      for (let j = i; j < columns; j += 1) {
        normal[i][j] += values[i] * values[j];
      }
    }
  }
  for (let i = 0; i < columns; i += 1) {
    for (let j = 0; j < i; j += 1) normal[i][j] = normal[j][i];
    normal[i][i] += damping;
  }
  return solveLinearSystem(normal, gradient);
}

function squaredError(vector: number[]): number {
  return vector.reduce((sum, value) => sum + value * value, 0);
}

function writeBack(document: CadSketchDocument, layout: VariableLayout, values: number[]): CadSketchDocument {
  const points = document.points.map((point) => {
    const indexes = layout.pointVariables.get(point.id)!;
    return {
      ...point,
      xMm: values[indexes[0]],
      yMm: values[indexes[1]],
    };
  });
  const entities = document.entities.map((entity) => {
    if (entity.kind !== 'circle') return { ...entity };
    const index = layout.circleRadiusVariables.get(entity.id)!;
    return { ...entity, radiusMm: Math.max(1e-6, values[index]) };
  });
  return { ...document, points, entities };
}

function conflictConstraintIds(residuals: Residual[]): string[] {
  const ids = new Set<string>();
  for (const residual of residuals) {
    if (Math.max(...residual.values.map((value) => Math.abs(value)), 0) > 1e-4) {
      ids.add(residual.constraintId);
    }
  }
  return [...ids];
}

export function solveCadSketch(input: CadSketchDocument): CadSketchSolveResult {
  const document: CadSketchDocument = JSON.parse(JSON.stringify(input)) as CadSketchDocument;
  const layout = buildLayout(document);
  let values = [...layout.values];
  let residuals = evaluateResiduals(document, layout, values);
  let residualVector = flattenResiduals(residuals);
  let error = squaredError(residualVector);
  let damping = 1e-6;
  let iterations = 0;
  let converged = Math.sqrt(error) <= RESIDUAL_TOLERANCE;

  while (!converged && iterations < MAX_ITERATIONS && values.length > 0) {
    iterations += 1;
    const j = jacobian(document, layout, values, residualVector);
    let accepted = false;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const step = lmStep(j, residualVector, damping);
      if (!step) {
        damping *= 10;
        continue;
      }
      const candidate = values.map((value, index) => value + step[index]);
      const candidateResiduals = evaluateResiduals(document, layout, candidate);
      const candidateVector = flattenResiduals(candidateResiduals);
      const candidateError = squaredError(candidateVector);
      if (candidateError + 1e-16 < error) {
        values = candidate;
        residuals = candidateResiduals;
        residualVector = candidateVector;
        error = candidateError;
        damping = Math.max(1e-9, damping / 3);
        accepted = true;
        break;
      }
      damping *= 10;
    }
    if (!accepted) break;
    converged = Math.sqrt(error) <= RESIDUAL_TOLERANCE;
  }

  const finalJacobian = values.length
    ? jacobian(document, layout, values, residualVector)
    : [];
  const rank = matrixRank(finalJacobian);
  const degreesOfFreedom = Math.max(0, values.length - rank);
  const conflicts = converged ? [] : conflictConstraintIds(residuals);
  let status: CadSketchStatus;
  if (!converged) {
    status = 'conflict';
  } else if (degreesOfFreedom > 0) {
    status = 'under-constrained';
  } else if (residualVector.length > rank) {
    status = 'over-constrained';
  } else {
    status = 'fully-constrained';
  }

  return {
    status,
    degreesOfFreedom,
    residual: Math.sqrt(error),
    iterations,
    converged,
    conflicts,
    // 冲突时保留求解前草图，不能把失败迭代产生的半成品静默写回编辑区。
    document: converged ? writeBack(document, layout, values) : input,
  };
}

export function createEmptyCadSketch(plane: CadSketchDocument['plane'] = 'XY'): CadSketchDocument {
  return {
    format: 'yanzhi.cad-sketch',
    version: 1,
    plane,
    points: [],
    entities: [],
    constraints: [],
  };
}

export function createRectangleCadSketch(options: {
  widthMm?: number;
  heightMm?: number;
  plane?: CadSketchDocument['plane'];
} = {}): CadSketchDocument {
  const width = Math.max(1, Math.abs(options.widthMm ?? 60));
  const height = Math.max(1, Math.abs(options.heightMm ?? 40));
  return {
    format: 'yanzhi.cad-sketch',
    version: 1,
    plane: options.plane || 'XY',
    points: [
      { id: 'p1', xMm: -width / 2, yMm: -height / 2 },
      { id: 'p2', xMm: width / 2, yMm: -height / 2 },
      { id: 'p3', xMm: width / 2, yMm: height / 2 },
      { id: 'p4', xMm: -width / 2, yMm: height / 2 },
    ],
    entities: [
      { id: 'l1', kind: 'line', startPointId: 'p1', endPointId: 'p2' },
      { id: 'l2', kind: 'line', startPointId: 'p2', endPointId: 'p3' },
      { id: 'l3', kind: 'line', startPointId: 'p3', endPointId: 'p4' },
      { id: 'l4', kind: 'line', startPointId: 'p4', endPointId: 'p1' },
    ],
    constraints: [
      { id: 'c-h1', kind: 'horizontal', entityId: 'l1' },
      { id: 'c-v1', kind: 'vertical', entityId: 'l2' },
      { id: 'c-h2', kind: 'horizontal', entityId: 'l3' },
      { id: 'c-v2', kind: 'vertical', entityId: 'l4' },
      { id: 'c-w', kind: 'distance', pointA: 'p1', pointB: 'p2', valueMm: width },
      { id: 'c-h', kind: 'distance', pointA: 'p2', pointB: 'p3', valueMm: height },
      { id: 'c-fix', kind: 'fixed', pointId: 'p1', xMm: -width / 2, yMm: -height / 2 },
    ],
  };
}

export function cadSketchStatusLabel(status: CadSketchStatus): string {
  if (status === 'fully-constrained') return '完全约束';
  if (status === 'under-constrained') return '欠约束';
  if (status === 'over-constrained') return '过约束';
  return '约束冲突';
}
