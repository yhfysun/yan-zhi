import { describe, expect, it } from 'vitest';
import {
  cadAssemblyStatusLabel,
  createCadAssembly,
  solveCadAssembly,
  type CadAssemblyDocument,
} from './cadAssembly';

function twoPartAssembly(mates: CadAssemblyDocument['mates']): CadAssemblyDocument {
  return createCadAssembly({
    components: [
      {
        id: 'a',
        name: '固定座',
        partId: 'part-a',
        fixed: true,
        transform: { translateMm: [0, 0, 0], rotateDeg: [0, 0, 0] },
      },
      {
        id: 'b',
        name: '活动件',
        partId: 'part-b',
        fixed: false,
        transform: { translateMm: [50, 12, 6], rotateDeg: [0, 0, 35] },
      },
    ],
    mates,
  });
}

describe('装配配合求解', () => {
  it('重合配合固定平移，同时如实报告剩余旋转自由度', () => {
    const solved = solveCadAssembly(twoPartAssembly([
      {
        id: 'coincident-1',
        kind: 'coincident',
        componentA: 'a',
        componentB: 'b',
      },
    ]));
    expect(solved.converged).toBe(true);
    expect(solved.status).toBe('under-constrained');
    expect(solved.degreesOfFreedom).toBeGreaterThan(0);
    const translation = solved.assembly.components.find((item) => item.id === 'b')!
      .transform.translateMm;
    translation.forEach((value) => expect(value).toBeCloseTo(0, 5));
    expect(cadAssemblyStatusLabel(solved.status)).toBe('欠约束');
  });

  it('同心配合同时对齐轴线和原点', () => {
    const solved = solveCadAssembly(twoPartAssembly([
      {
        id: 'concentric-1',
        kind: 'concentric',
        componentA: 'a',
        componentB: 'b',
      },
    ]));
    expect(solved.converged).toBe(true);
    const component = solved.assembly.components.find((item) => item.id === 'b')!;
    expect(component.transform.translateMm.every((value) => Math.abs(value) < 1e-4)).toBe(true);
  });

  it('距离与角度配合进入同一求解并保留固定件不动', () => {
    const solved = solveCadAssembly(twoPartAssembly([
      {
        id: 'distance-1',
        kind: 'distance',
        componentA: 'a',
        componentB: 'b',
        valueMm: 40,
      },
      {
        id: 'angle-1',
        kind: 'angle',
        componentA: 'a',
        componentB: 'b',
        axisA: 'Z',
        axisB: 'Z',
        valueDeg: 60,
      },
    ]));
    expect(solved.converged).toBe(true);
    const fixed = solved.assembly.components.find((item) => item.id === 'a')!;
    expect(fixed.transform).toEqual({ translateMm: [0, 0, 0], rotateDeg: [0, 0, 0] });
    const moving = solved.assembly.components.find((item) => item.id === 'b')!;
    expect(Math.hypot(...moving.transform.translateMm)).toBeCloseTo(40, 3);
  });

  it('相互矛盾的距离约束报告冲突且不改动输入装配', () => {
    const assembly = twoPartAssembly([
      { id: 'distance-a', kind: 'distance', componentA: 'a', componentB: 'b', valueMm: 20 },
      { id: 'distance-b', kind: 'distance', componentA: 'a', componentB: 'b', valueMm: 80 },
    ]);
    const before = JSON.parse(JSON.stringify(assembly));
    const solved = solveCadAssembly(assembly);
    expect(solved.converged).toBe(false);
    expect(solved.status).toBe('conflict');
    expect(solved.conflicts.length).toBeGreaterThan(0);
    expect(solved.assembly).toEqual(before);
  });
});
