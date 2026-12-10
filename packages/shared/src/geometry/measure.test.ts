import { describe, expect, it } from 'vitest';
import { box, cyl, pipe, sphere } from './primitives';
import { translate } from './transform';
import { hole, shell } from './features';
import {
  clearance,
  detectPlanes,
  detectSymmetry,
  measurePart,
  section,
  wallThickness,
} from './measure';
import { classifyPair, contactGraph } from './contact';
import { emptyModel } from './model';
import { ModelTx, checkConstraints, withTx } from './tx';
import { cloneModel } from './model';

describe('测量', () => {
  it('measurePart 给出包围盒 / 体积 / 面积 / 质心 / 拓扑 / 壁厚', () => {
    const m = measurePart(box(2, 4, 6));
    expect(m.boundingBox.size).toEqual([2, 4, 6]);
    expect(m.volume).toBeCloseTo(48, 10);
    expect(m.surfaceArea).toBeCloseTo(2 * (8 + 24 + 12), 10);
    expect(m.centroid[0]).toBeCloseTo(0, 9);
    expect(m.manifold.watertight).toBe(true);
    expect(m.manifold.eulerCharacteristic).toBe(2);
  });

  it('实心零件的壁厚等于该方向尺寸', () => {
    const stats = wallThickness(box(2, 4, 6));
    // 从顶面/底面向内打射线 → 6；侧面 → 2 或 4
    expect(stats.min).toBeCloseTo(2, 6);
    expect(stats.samples).toBeGreaterThan(0);
  });

  it('开口抽壳的壁厚中位数等于壳厚', () => {
    const { mesh } = shell(box(10, 10, 10), 1, { kind: 'top' });
    const stats = wallThickness(mesh);
    // 平直壁面占多数 → 中位数就是壳厚。
    // min 会小于壳厚：开口口沿是 45° 斜面，沿它的内法线量出去确实更薄 —— 那是真实几何，不是测量误差。
    expect(stats.median).toBeCloseTo(1, 3);
    expect(stats.min).toBeGreaterThan(0);
    expect(stats.min).toBeLessThan(1);
  });

  it('detectPlanes 把共面面聚成一组', () => {
    const planes = detectPlanes(box(2, 2, 2));
    expect(planes).toHaveLength(6);
    for (const p of planes) expect(p.faceCount).toBe(1);
  });

  it('detectSymmetry 识别对称零件', () => {
    expect(detectSymmetry(box(2, 2, 2))).toEqual({ x: true, y: true, z: true });
    // 偏心孔：关于 y / z 仍对称，关于 x 不对称
    const { mesh } = hole(box(10, 10, 1), { radius: 1, at: [[3, 0, 0.5]], segs: 24 });
    const sym = detectSymmetry(mesh);
    expect(sym.x).toBe(false);
    expect(sym.y).toBe(true);
  });
});

describe('截面', () => {
  it('长方体在中间剖切：1 个环，面积 = 宽 × 深', () => {
    const r = section(box(4, 6, 2), 0);
    expect(r.loopCount).toBe(1);
    expect(r.area).toBeCloseTo(24, 6);
  });

  it('带通孔的板：2 个环，净面积 = 外轮廓 − 孔', () => {
    const { mesh } = hole(box(10, 10, 1), { radius: 2, at: [[0, 0, 0.5]], segs: 128 });
    const r = section(mesh, 0);
    expect(r.loopCount).toBe(2);
    expect(Math.abs(r.area - (100 - Math.PI * 4))).toBeLessThan(0.1);
  });

  it('空心管：2 个环', () => {
    const r = section(pipe(3, 1, 2, { segs: 128 }), 0);
    expect(r.loopCount).toBe(2);
    expect(Math.abs(r.area - Math.PI * (9 - 1))).toBeLessThan(0.1);
  });

  it('剖切面在零件之外时没有环', () => {
    const r = section(box(2, 2, 2), 10);
    expect(r.loopCount).toBe(0);
    expect(r.area).toBe(0);
  });
});

describe('间隙与接触图', () => {
  it('两个分离盒子的间隙等于面间距', () => {
    const a = box(2, 2, 2);
    const b = translate(box(2, 2, 2), [10, 0, 0]);
    expect(clearance(a, b)).toBeCloseTo(8, 6);
  });

  it('贴合 = CONTACT，分离 = DISJOINT，穿入 = INTERSECTING', () => {
    const model = emptyModel();
    model.parts.push(
      { name: 'a', mesh: box(2, 2, 2), material: null, features: [] },
      { name: 'touch', mesh: translate(box(2, 2, 2), [2, 0, 0]), material: null, features: [] },
      { name: 'far', mesh: translate(box(2, 2, 2), [100, 0, 0]), material: null, features: [] },
      { name: 'inside', mesh: translate(box(1, 1, 1), [0, 0, 0]), material: null, features: [] },
    );
    const pairs = contactGraph(model.parts);
    const find = (x: string, y: string) => pairs.find((p) => p.a === x && p.b === y)!;
    expect(find('a', 'touch').relation).toBe('CONTACT');
    expect(find('a', 'far').relation).toBe('DISJOINT');
    expect(find('a', 'inside').relation).toBe('INTERSECTING');
  });

  it('classifyPair 对单对零件给出关系与距离', () => {
    const pair = classifyPair(
      { name: 'a', mesh: box(2, 2, 2), material: null, features: [] },
      { name: 'b', mesh: translate(box(2, 2, 2), [5, 0, 0]), material: null, features: [] },
    );
    expect(pair.relation).toBe('DISJOINT');
    expect(pair.distance).toBeCloseTo(3, 6);
  });
});

describe('事务与约束', () => {
  it('快照 / 回滚 / 提交', () => {
    const model = emptyModel();
    model.parts.push({ name: 'a', mesh: box(2, 2, 2), material: null, features: [] });
    const tx = new ModelTx(model);
    expect(tx.depth()).toBe(1);
    tx.snapshot();
    tx.current().parts.push({ name: 'b', mesh: sphere(1), material: null, features: [] });
    expect(tx.current().parts).toHaveLength(2);
    tx.rollback();
    expect(tx.current().parts).toHaveLength(1);
    const committed = tx.commit();
    expect(committed.parts).toHaveLength(1);
  });

  it('回滚到指定深度', () => {
    const model = emptyModel();
    const tx = new ModelTx(model);
    const d1 = tx.snapshot();
    tx.snapshot();
    tx.snapshot();
    expect(tx.depth()).toBe(4);
    tx.rollback(d1);
    expect(tx.depth()).toBe(d1 + 1);
  });

  it('withTx 严格模式：违反约束时回滚并抛错', () => {
    const model = emptyModel();
    model.parts.push({ name: 'a', mesh: box(10, 10, 10), material: null, features: [] });
    model.constraints.push({ kind: 'maxBoundingBox', value: [5, 5, 5], parts: ['a'], source: { line: 1, column: 1 } });
    expect(() => withTx(model, (draft) => {
      draft.parts[0].mesh = box(20, 20, 20);
    }, { strict: true })).toThrow(/事务已回滚/);
  });

  it('withTx 非严格：返回违反但保留改动', () => {
    const model = emptyModel();
    model.parts.push({ name: 'a', mesh: box(10, 10, 10), material: null, features: [] });
    model.constraints.push({ kind: 'maxBoundingBox', value: [5, 5, 5], parts: ['a'], source: { line: 1, column: 1 } });
    const { model: next, violations } = withTx(model, (draft) => {
      draft.parts[0].mesh = box(20, 20, 20);
    });
    expect(violations.length).toBeGreaterThan(0);
    expect(checkConstraints(next).length).toBeGreaterThan(0);
  });

  it('cloneModel 深拷贝，改副本不影响原件', () => {
    const model = emptyModel();
    model.parts.push({ name: 'a', mesh: box(2, 2, 2), material: null, features: [] });
    const copy = cloneModel(model);
    copy.parts[0].mesh.positions[0] = 999;
    expect(model.parts[0].mesh.positions[0]).not.toBe(999);
  });

  it('圆柱与球的基本测量', () => {
    expect(measurePart(cyl(1, 2, { segs: 64 })).manifold.watertight).toBe(true);
    expect(measurePart(sphere(1, { segs: 32 })).manifold.watertight).toBe(true);
  });
});
