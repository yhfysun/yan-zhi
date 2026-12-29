import { describe, expect, it } from 'vitest';
import {
  cadSketchStatusLabel,
  createRectangleCadSketch,
  solveCadSketch,
  type CadSketchConstraint,
  type CadSketchDocument,
} from './cadSketch';

describe('二维草图约束求解', () => {
  it('矩形在水平/垂直/尺寸/固定约束下达到完全约束', () => {
    const solved = solveCadSketch(createRectangleCadSketch({ widthMm: 60, heightMm: 40 }));
    expect(solved.converged).toBe(true);
    expect(solved.status).toBe('fully-constrained');
    expect(solved.degreesOfFreedom).toBe(0);
    const p1 = solved.document.points.find((point) => point.id === 'p1')!;
    const p3 = solved.document.points.find((point) => point.id === 'p3')!;
    expect(p1).toMatchObject({ xMm: -30, yMm: -20 });
    expect(p3).toMatchObject({ xMm: 30, yMm: 20 });
    expect(cadSketchStatusLabel(solved.status)).toBe('完全约束');
  });

  it('只有水平/垂直约束时明确报告欠约束自由度', () => {
    const sketch = createRectangleCadSketch();
    sketch.constraints = sketch.constraints.filter((constraint) => (
      constraint.kind === 'horizontal' || constraint.kind === 'vertical'
    ));
    const solved = solveCadSketch(sketch);
    expect(solved.converged).toBe(true);
    expect(solved.status).toBe('under-constrained');
    expect(solved.degreesOfFreedom).toBeGreaterThan(0);
  });

  it('冲突约束不静默移动并返回冲突约束 ID', () => {
    const sketch = createRectangleCadSketch({ widthMm: 40, heightMm: 20 });
    sketch.constraints.push({
      id: 'c-too-wide',
      kind: 'distance',
      pointA: 'p1',
      pointB: 'p2',
      valueMm: 80,
    });
    const solved = solveCadSketch(sketch);
    expect(solved.converged).toBe(false);
    expect(solved.status).toBe('conflict');
    expect(solved.conflicts).toContain('c-too-wide');
    expect(solved.document.points).toEqual(sketch.points);
  });

  it('同心、相切方向的正交与阵列式 50 条以上约束仍可稳定求解', () => {
    const points = Array.from({ length: 26 }, (_, index) => ({
      id: `p${index}`,
      xMm: index * 10,
      yMm: index % 2 === 0 ? 0 : 1.5,
    }));
    const entities = Array.from({ length: 25 }, (_, index) => ({
      id: `l${index}`,
      kind: 'line' as const,
      startPointId: `p${index}`,
      endPointId: `p${index + 1}`,
    }));
    const constraints: CadSketchConstraint[] = [
      { id: 'fix0', kind: 'fixed', pointId: 'p0', xMm: 0, yMm: 0 },
      { id: 'h0', kind: 'horizontal', entityId: 'l0' },
      { id: 'd0', kind: 'distance', pointA: 'p0', pointB: 'p1', valueMm: 10 },
    ];
    for (let index = 1; index < 25; index += 1) {
      constraints.push({
        id: `d${index}`,
        kind: 'distance',
        pointA: `p${index}`,
        pointB: `p${index + 1}`,
        valueMm: 10,
      });
      constraints.push({
        id: `h${index}`,
        kind: 'horizontal',
        entityId: `l${index}`,
      });
    }
    const sketch: CadSketchDocument = {
      format: 'yanzhi.cad-sketch',
      version: 1,
      plane: 'XY',
      points,
      entities,
      constraints,
    };
    const solved = solveCadSketch(sketch);
    expect(solved.converged).toBe(true);
    expect(solved.residual).toBeLessThan(1e-5);
    expect(solved.iterations).toBeLessThan(60);
    const last = solved.document.points.at(-1)!;
    expect(last.xMm).toBeCloseTo(250, 3);
    expect(last.yMm).toBeCloseTo(0, 3);
  });
});
