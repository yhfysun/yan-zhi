export type CadVec3 = [number, number, number];
export type CadAssemblyAxis = 'X' | 'Y' | 'Z';

export interface CadAssemblyTransform {
  translateMm: CadVec3;
  rotateDeg: CadVec3;
}

export interface CadAssemblyComponent {
  id: string;
  name: string;
  partId: string;
  fixed: boolean;
  transform: CadAssemblyTransform;
}

export type CadAssemblyMate =
  | {
      id: string;
      kind: 'coincident';
      componentA: string;
      componentB: string;
      pointA?: CadVec3;
      pointB?: CadVec3;
    }
  | {
      id: string;
      kind: 'distance';
      componentA: string;
      componentB: string;
      pointA?: CadVec3;
      pointB?: CadVec3;
      valueMm: number;
    }
  | {
      id: string;
      kind: 'concentric';
      componentA: string;
      componentB: string;
    }
  | {
      id: string;
      kind: 'parallel' | 'perpendicular';
      componentA: string;
      componentB: string;
      axisA?: CadAssemblyAxis;
      axisB?: CadAssemblyAxis;
    }
  | {
      id: string;
      kind: 'angle';
      componentA: string;
      componentB: string;
      axisA?: CadAssemblyAxis;
      axisB?: CadAssemblyAxis;
      valueDeg: number;
    };

export interface CadAssemblyDocument {
  format: 'yanzhi.cad-assembly';
  version: 1;
  name: string;
  components: CadAssemblyComponent[];
  mates: CadAssemblyMate[];
}

export type CadAssemblySolveStatus = 'under-constrained' | 'fully-constrained' | 'conflict';

export interface CadAssemblySolveResult {
  status: CadAssemblySolveStatus;
  degreesOfFreedom: number;
  residual: number;
  iterations: number;
  converged: boolean;
  conflicts: string[];
  assembly: CadAssemblyDocument;
}

type Residual = {
  mateId: string;
  values: number[];
};

const MAX_ITERATIONS = 100;
const RESIDUAL_TOLERANCE = 1e-6;
const RANK_TOLERANCE = 1e-7;
const FINITE_DIFFERENCE_STEP = 1e-5;

function vec3(value: unknown, fallback: CadVec3 = [0, 0, 0]): CadVec3 {
  if (!Array.isArray(value)) return [...fallback];
  return [
    Number.isFinite(Number(value[0])) ? Number(value[0]) : fallback[0],
    Number.isFinite(Number(value[1])) ? Number(value[1]) : fallback[1],
    Number.isFinite(Number(value[2])) ? Number(value[2]) : fallback[2],
  ];
}

export function normalizeCadAssembly(raw: unknown): CadAssemblyDocument {
  const source = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const components = Array.isArray(source.components)
    ? source.components.slice(0, 256).map((item, index) => {
        const row = item && typeof item === 'object' ? item as Record<string, unknown> : {};
        const transform = row.transform && typeof row.transform === 'object'
          ? row.transform as Record<string, unknown>
          : {};
        return {
          id: typeof row.id === 'string' && row.id.trim() ? row.id.trim() : `component_${index + 1}`,
          name: typeof row.name === 'string' && row.name.trim() ? row.name.trim().slice(0, 80) : `零件 ${index + 1}`,
          partId: typeof row.partId === 'string' ? row.partId.trim() : '',
          fixed: row.fixed === true,
          transform: {
            translateMm: vec3(transform.translateMm),
            rotateDeg: vec3(transform.rotateDeg),
          },
        } satisfies CadAssemblyComponent;
      }).filter((component) => Boolean(component.partId))
    : [];
  const componentIds = new Set(components.map((component) => component.id));
  const mates: CadAssemblyMate[] = [];
  if (Array.isArray(source.mates)) {
    for (const item of source.mates.slice(0, 256)) {
      if (!item || typeof item !== 'object') continue;
      const row = item as Record<string, unknown>;
      const id = typeof row.id === 'string' && row.id.trim() ? row.id.trim() : `mate_${mates.length + 1}`;
      const componentA = typeof row.componentA === 'string' ? row.componentA : '';
      const componentB = typeof row.componentB === 'string' ? row.componentB : '';
      if (!componentIds.has(componentA) || !componentIds.has(componentB)) continue;
      if (row.kind === 'coincident') {
        mates.push({
          id,
          kind: 'coincident',
          componentA,
          componentB,
          ...(Array.isArray(row.pointA) ? { pointA: vec3(row.pointA) } : {}),
          ...(Array.isArray(row.pointB) ? { pointB: vec3(row.pointB) } : {}),
        });
      } else if (row.kind === 'distance') {
        mates.push({
          id,
          kind: 'distance',
          componentA,
          componentB,
          ...(Array.isArray(row.pointA) ? { pointA: vec3(row.pointA) } : {}),
          ...(Array.isArray(row.pointB) ? { pointB: vec3(row.pointB) } : {}),
          valueMm: Math.max(0, Number.isFinite(Number(row.valueMm)) ? Number(row.valueMm) : 0),
        });
      } else if (row.kind === 'concentric') {
        mates.push({ id, kind: 'concentric', componentA, componentB });
      } else if (row.kind === 'parallel' || row.kind === 'perpendicular') {
        mates.push({
          id,
          kind: row.kind,
          componentA,
          componentB,
          axisA: row.axisA === 'X' || row.axisA === 'Y' ? row.axisA : 'Z',
          axisB: row.axisB === 'X' || row.axisB === 'Y' ? row.axisB : 'Z',
        });
      } else if (row.kind === 'angle') {
        mates.push({
          id,
          kind: 'angle',
          componentA,
          componentB,
          axisA: row.axisA === 'X' || row.axisA === 'Y' ? row.axisA : 'Z',
          axisB: row.axisB === 'X' || row.axisB === 'Y' ? row.axisB : 'Z',
          valueDeg: Number.isFinite(Number(row.valueDeg)) ? Number(row.valueDeg) : 90,
        });
      }
    }
  }
  return {
    format: 'yanzhi.cad-assembly',
    version: 1,
    name: typeof source.name === 'string' && source.name.trim() ? source.name.trim().slice(0, 80) : '装配体',
    components,
    mates,
  };
}

export function createCadAssembly(
  options: Partial<Pick<CadAssemblyDocument, 'name' | 'components' | 'mates'>> = {},
): CadAssemblyDocument {
  return normalizeCadAssembly({
    name: options.name || '装配体',
    components: options.components || [],
    mates: options.mates || [],
  });
}

function axisVector(axis: CadAssemblyAxis = 'Z'): CadVec3 {
  if (axis === 'X') return [1, 0, 0];
  if (axis === 'Y') return [0, 1, 0];
  return [0, 0, 1];
}

function rotateVector(point: CadVec3, rotationDeg: CadVec3): CadVec3 {
  const [rx, ry, rz] = rotationDeg.map((value) => value * Math.PI / 180);
  const cosX = Math.cos(rx);
  const sinX = Math.sin(rx);
  const cosY = Math.cos(ry);
  const sinY = Math.sin(ry);
  const cosZ = Math.cos(rz);
  const sinZ = Math.sin(rz);
  const afterX: CadVec3 = [
    point[0],
    point[1] * cosX - point[2] * sinX,
    point[1] * sinX + point[2] * cosX,
  ];
  const afterY: CadVec3 = [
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

function add(a: CadVec3, b: CadVec3): CadVec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function sub(a: CadVec3, b: CadVec3): CadVec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: CadVec3, b: CadVec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: CadVec3, b: CadVec3): CadVec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalize(a: CadVec3): CadVec3 {
  const length = Math.hypot(a[0], a[1], a[2]);
  return length > 1e-12 ? [a[0] / length, a[1] / length, a[2] / length] : [0, 0, 0];
}

export function applyAssemblyTransform(
  point: CadVec3,
  transform: CadAssemblyTransform,
): CadVec3 {
  return add(rotateVector(point, transform.rotateDeg), transform.translateMm);
}

type AssemblyLayout = {
  componentById: Map<string, CadAssemblyComponent>;
  variableStart: Map<string, number>;
  values: number[];
};

function buildLayout(assembly: CadAssemblyDocument): AssemblyLayout {
  const componentById = new Map(assembly.components.map((component) => [component.id, component]));
  const variableStart = new Map<string, number>();
  const values: number[] = [];
  for (const component of assembly.components) {
    if (component.fixed) continue;
    variableStart.set(component.id, values.length);
    values.push(
      component.transform.translateMm[0],
      component.transform.translateMm[1],
      component.transform.translateMm[2],
      component.transform.rotateDeg[0],
      component.transform.rotateDeg[1],
      component.transform.rotateDeg[2],
    );
  }
  return { componentById, variableStart, values };
}

function stateTransforms(
  layout: AssemblyLayout,
  values: number[],
): Map<string, CadAssemblyTransform> {
  const result = new Map<string, CadAssemblyTransform>();
  for (const [componentId, component] of layout.componentById) {
    const index = layout.variableStart.get(componentId);
    if (index === undefined) {
      result.set(componentId, {
        translateMm: [...component.transform.translateMm],
        rotateDeg: [...component.transform.rotateDeg],
      });
      continue;
    }
    result.set(componentId, {
      translateMm: [values[index], values[index + 1], values[index + 2]],
      rotateDeg: [values[index + 3], values[index + 4], values[index + 5]],
    });
  }
  return result;
}

function worldPoint(
  componentId: string,
  localPoint: CadVec3 | undefined,
  transforms: Map<string, CadAssemblyTransform>,
): CadVec3 {
  const transform = transforms.get(componentId);
  if (!transform) throw new Error(`装配实例 ${componentId} 不存在`);
  return applyAssemblyTransform(localPoint || [0, 0, 0], transform);
}

function worldAxis(
  componentId: string,
  axis: CadAssemblyAxis | undefined,
  transforms: Map<string, CadAssemblyTransform>,
): CadVec3 {
  const transform = transforms.get(componentId);
  if (!transform) throw new Error(`装配实例 ${componentId} 不存在`);
  return normalize(rotateVector(axisVector(axis), transform.rotateDeg));
}

function evaluateResiduals(
  assembly: CadAssemblyDocument,
  layout: AssemblyLayout,
  values: number[],
): Residual[] {
  const transforms = stateTransforms(layout, values);
  return assembly.mates.map((mate) => {
    if (mate.kind === 'coincident') {
      const a = worldPoint(mate.componentA, mate.pointA, transforms);
      const b = worldPoint(mate.componentB, mate.pointB, transforms);
      return { mateId: mate.id, values: sub(a, b) };
    }
    if (mate.kind === 'distance') {
      const a = worldPoint(mate.componentA, mate.pointA, transforms);
      const b = worldPoint(mate.componentB, mate.pointB, transforms);
      const delta = sub(a, b);
      return {
        mateId: mate.id,
        values: [Math.hypot(delta[0], delta[1], delta[2]) - Math.max(0, mate.valueMm)],
      };
    }
    if (mate.kind === 'concentric') {
      const originDelta = sub(
        worldPoint(mate.componentA, undefined, transforms),
        worldPoint(mate.componentB, undefined, transforms),
      );
      const axes = cross(
        worldAxis(mate.componentA, 'Z', transforms),
        worldAxis(mate.componentB, 'Z', transforms),
      );
      return { mateId: mate.id, values: [...originDelta, ...axes] };
    }
    const axisA = worldAxis(mate.componentA, mate.axisA, transforms);
    const axisB = worldAxis(mate.componentB, mate.axisB, transforms);
    if (mate.kind === 'parallel') {
      return { mateId: mate.id, values: cross(axisA, axisB) };
    }
    if (mate.kind === 'perpendicular') {
      return { mateId: mate.id, values: [dot(axisA, axisB)] };
    }
    if (mate.kind === 'angle') {
      return {
        mateId: mate.id,
        values: [dot(axisA, axisB) - Math.cos(mate.valueDeg * Math.PI / 180)],
      };
    }
    return { mateId: mate.id, values: [] };
  });
}

function flattenResiduals(residuals: Residual[]): number[] {
  return residuals.flatMap((entry) => entry.values);
}

function squaredError(values: number[]): number {
  return values.reduce((sum, value) => sum + value * value, 0);
}

function matrixRank(matrix: number[][]): number {
  if (!matrix.length || !matrix[0]?.length) return 0;
  const rows = matrix.map((row) => [...row]);
  let rank = 0;
  for (let column = 0; column < rows[0].length && rank < rows.length; column += 1) {
    let pivotRow = rank;
    let pivotValue = Math.abs(rows[pivotRow][column]);
    for (let row = rank + 1; row < rows.length; row += 1) {
      const candidate = Math.abs(rows[row][column]);
      if (candidate > pivotValue) {
        pivotValue = candidate;
        pivotRow = row;
      }
    }
    if (pivotValue <= RANK_TOLERANCE) continue;
    [rows[rank], rows[pivotRow]] = [rows[pivotRow], rows[rank]];
    const pivot = rows[rank][column];
    for (let row = rank + 1; row < rows.length; row += 1) {
      const factor = rows[row][column] / pivot;
      if (Math.abs(factor) <= 1e-15) continue;
      for (let nextColumn = column; nextColumn < rows[0].length; nextColumn += 1) {
        rows[row][nextColumn] -= factor * rows[rank][nextColumn];
      }
    }
    rank += 1;
  }
  return rank;
}

function jacobian(
  assembly: CadAssemblyDocument,
  layout: AssemblyLayout,
  values: number[],
  baseline: number[],
): number[][] {
  const rows = baseline.length;
  const columns = values.length;
  const result: number[][] = Array.from({ length: rows }, () => new Array<number>(columns).fill(0));
  for (let column = 0; column < columns; column += 1) {
    const stepped = [...values];
    stepped[column] += FINITE_DIFFERENCE_STEP;
    const candidate = flattenResiduals(evaluateResiduals(assembly, layout, stepped));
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
    for (let next = column; next <= size; next += 1) augmented[column][next] /= pivot;
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = augmented[row][column];
      if (Math.abs(factor) <= 1e-15) continue;
      for (let next = column; next <= size; next += 1) {
        augmented[row][next] -= factor * augmented[column][next];
      }
    }
  }
  return augmented.map((row) => row[size]);
}

function lmStep(jacobianMatrix: number[][], residual: number[], damping: number): number[] | null {
  const columns = jacobianMatrix[0]?.length ?? 0;
  const normal: number[][] = Array.from({ length: columns }, () => new Array<number>(columns).fill(0));
  const gradient = new Array<number>(columns).fill(0);
  for (let row = 0; row < jacobianMatrix.length; row += 1) {
    const values = jacobianMatrix[row];
    for (let i = 0; i < columns; i += 1) {
      gradient[i] -= values[i] * residual[row];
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

function writeAssembly(
  assembly: CadAssemblyDocument,
  layout: AssemblyLayout,
  values: number[],
): CadAssemblyDocument {
  const transforms = stateTransforms(layout, values);
  return {
    ...assembly,
    components: assembly.components.map((component) => ({
      ...component,
      transform: transforms.get(component.id) || component.transform,
    })),
  };
}

export function solveCadAssembly(input: CadAssemblyDocument): CadAssemblySolveResult {
  const assembly = input;
  const layout = buildLayout(assembly);
  let values = [...layout.values];
  let residuals = evaluateResiduals(assembly, layout, values);
  let residualVector = flattenResiduals(residuals);
  let error = squaredError(residualVector);
  let damping = 1e-6;
  let iterations = 0;
  let converged = Math.sqrt(error) <= RESIDUAL_TOLERANCE;
  while (!converged && iterations < MAX_ITERATIONS && values.length > 0) {
    iterations += 1;
    const j = jacobian(assembly, layout, values, residualVector);
    let accepted = false;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const step = lmStep(j, residualVector, damping);
      if (!step) {
        damping *= 10;
        continue;
      }
      const candidate = values.map((value, index) => value + step[index]);
      const candidateResiduals = evaluateResiduals(assembly, layout, candidate);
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
    ? jacobian(assembly, layout, values, residualVector)
    : [];
  const degreesOfFreedom = Math.max(0, values.length - matrixRank(finalJacobian));
  const conflicts = converged
    ? []
    : residuals
        .filter((residual) => Math.max(...residual.values.map(Math.abs), 0) > 1e-4)
        .map((residual) => residual.mateId);
  return {
    status: !converged ? 'conflict' : degreesOfFreedom > 0 ? 'under-constrained' : 'fully-constrained',
    degreesOfFreedom,
    residual: Math.sqrt(error),
    iterations,
    converged,
    conflicts: [...new Set(conflicts)],
    assembly: converged ? writeAssembly(assembly, layout, values) : assembly,
  };
}

export function cadAssemblyStatusLabel(status: CadAssemblySolveStatus): string {
  if (status === 'fully-constrained') return '完全约束';
  if (status === 'under-constrained') return '欠约束';
  return '配合冲突';
}
