import { describe, expect, it } from 'vitest';
import {
  analyzeManifold,
  boundingBox,
  box,
  buildTopology,
  cone,
  cyl,
  extrude,
  pipe,
  prism,
  rectProfile,
  revolve,
  signedVolume,
  sphere,
  surfaceArea,
  thread,
  torus,
} from './index';
import { bevel, hole, locateHoleFaces, shell } from './features';
import { selectEdges, selectFaces } from './selectors';
import { mirror, patternLinear, patternRadial, rotate, scaleMesh, translate } from './transform';
import { meshTriangles } from './features';
import { Bvh } from './bvh';

function expectWatertight(m: ReturnType<typeof box>, label: string): void {
  const r = analyzeManifold(m);
  expect(r.boundaryEdges, `${label} 边界边`).toBe(0);
  expect(r.nonManifoldEdges, `${label} 非流形边`).toBe(0);
  expect(r.inconsistentEdges, `${label} 定向不一致边`).toBe(0);
  expect(r.degenerateFaces, `${label} 退化面`).toBe(0);
  expect(r.watertight, `${label} 水密`).toBe(true);
}

describe('基元：体积与面积对照解析解', () => {
  it('box 体积 = w·d·h，表面积 = 2(wd+dh+hw)', () => {
    const m = box(4, 2, 0.4);
    expectWatertight(m, 'box');
    expect(signedVolume(m)).toBeCloseTo(4 * 2 * 0.4, 10);
    expect(surfaceArea(m)).toBeCloseTo(2 * (4 * 2 + 2 * 0.4 + 0.4 * 4), 10);
  });

  it('cyl 体积 ≈ πr²h（分段近似，误差随分段收敛）', () => {
    const coarse = cyl(1, 2, { segs: 32 });
    const fine = cyl(1, 2, { segs: 256 });
    expectWatertight(coarse, 'cyl32');
    expectWatertight(fine, 'cyl256');
    const exact = Math.PI * 1 * 1 * 2;
    expect(Math.abs(signedVolume(coarse) - exact) / exact).toBeLessThan(0.01);
    expect(Math.abs(signedVolume(fine) - exact) / exact).toBeLessThan(0.0005);
  });

  it('cone 体积 = πr²h/3', () => {
    const m = cone(1.5, 3, { segs: 256 });
    expectWatertight(m, 'cone');
    expect(signedVolume(m)).toBeCloseTo((Math.PI * 1.5 * 1.5 * 3) / 3, 1);
  });

  it('sphere 体积 ≈ 4/3·πr³', () => {
    const m = sphere(2, { segs: 64 });
    expectWatertight(m, 'sphere');
    expect(Math.abs(signedVolume(m) - (4 / 3) * Math.PI * 8)).toBeLessThan(0.2);
  });

  it('prism(n=6) 体积 = (n/2)·r²·sin(2π/n)·h', () => {
    const r = 2;
    const h = 1.5;
    const m = prism(6, r, h);
    expectWatertight(m, 'prism');
    const expected = (6 / 2) * r * r * Math.sin((2 * Math.PI) / 6) * h;
    expect(signedVolume(m)).toBeCloseTo(expected, 10);
  });

  it('torus 水密且体积 ≈ 2π²Rr²', () => {
    const m = torus(3, 0.5, { segs: 64 });
    expectWatertight(m, 'torus');
    expect(Math.abs(signedVolume(m) - 2 * Math.PI * Math.PI * 3 * 0.25)).toBeLessThan(0.3);
  });

  it('extrude 体积 = 轮廓面积 × 深度', () => {
    const m = extrude(rectProfile(3, 2), 5);
    expectWatertight(m, 'extrude');
    expect(signedVolume(m)).toBeCloseTo(3 * 2 * 5, 10);
  });

  it('revolve 一个矩形轮廓得到圆环柱，体积 = π(R²−r²)h', () => {
    // 轮廓：(r,z) 平面内的矩形，r 从 1 到 2，z 从 0 到 3
    const m = revolve([[1, 0], [2, 0], [2, 3], [1, 3]], { segs: 256 });
    expectWatertight(m, 'revolve');
    expect(Math.abs(signedVolume(m) - Math.PI * (4 - 1) * 3)).toBeLessThan(0.05);
  });

  it('revolve 轮廓贴轴时焊接成极点，仍水密', () => {
    // 实心圆柱：轮廓左边落在 r = 0 上
    const m = revolve([[0, 0], [1, 0], [1, 2], [0, 2]], { segs: 64 });
    expectWatertight(m, 'revolve-axis');
    expect(Math.abs(signedVolume(m) - Math.PI * 1 * 2)).toBeLessThan(0.02);
  });

  it('pipe 体积 = π(R²−r²)h', () => {
    const m = pipe(2, 1, 3, { segs: 256 });
    expectWatertight(m, 'pipe');
    expect(Math.abs(signedVolume(m) - Math.PI * (4 - 1) * 3)).toBeLessThan(0.05);
  });

  it('thread 牙体水密', () => {
    const m = thread({ pitch: 0.5, turns: 2, rMajor: 1.2, rMinor: 1.0, segs: 24 });
    expectWatertight(m, 'thread');
    expect(signedVolume(m)).toBeGreaterThan(0);
  });
});

describe('拓扑与亏格', () => {
  it('box 的欧拉示性数 = 2，亏格 0', () => {
    const r = analyzeManifold(box(1, 1, 1));
    expect(r.eulerCharacteristic).toBe(2);
    expect(r.components).toBe(1);
    expect(r.genusPerComponent).toEqual([0]);
  });

  it('torus 亏格 1', () => {
    const r = analyzeManifold(torus(3, 0.5, { segs: 32 }));
    expect(r.genusPerComponent).toEqual([1]);
  });

  it('封闭空腔抽壳是两个分量，各自亏格 0', () => {
    const { mesh } = shell(box(4, 4, 4), 0.5);
    const r = analyzeManifold(mesh);
    expect(r.components).toBe(2);
    expect(r.genusPerComponent).toEqual([0, 0]);
    expect(r.watertight).toBe(true);
  });
});

describe('语义选择器', () => {
  it('top / bottom / sides 选中正确的面', () => {
    const m = box(2, 3, 4);
    const topo = buildTopology(m);
    expect(selectFaces(m, topo, { kind: 'top' })).toHaveLength(1);
    expect(selectFaces(m, topo, { kind: 'bottom' })).toHaveLength(1);
    expect(selectFaces(m, topo, { kind: 'sides' })).toHaveLength(4);
  });

  it('vertical 选中 4 条竖直边', () => {
    const m = box(2, 3, 4);
    const topo = buildTopology(m);
    expect(selectEdges(m, topo, { kind: 'vertical' })).toHaveLength(4);
  });

  it('台阶零件的 top 只取最高一级', () => {
    // 下层大盒 + 上层小盒（两个分量，靠 top 的质心高度区分）
    const lower = box(4, 4, 1);
    const upper = translate(box(2, 2, 1), [0, 0, 1]);
    const base = lower.positions.length / 3;
    const merged = {
      positions: lower.positions.concat(upper.positions),
      faces: lower.faces.concat(upper.faces.map((f) => f.map((i) => i + base))),
      tags: lower.tags.concat(upper.tags),
    };
    const topo = buildTopology(merged);
    const top = selectFaces(merged, topo, { kind: 'top' });
    expect(top).toHaveLength(1);
    // 顶面必须落在最高处（上层盒子的顶面 z = 1.5）
    const zOfFace = (f: number): number => {
      const idx = merged.faces[f];
      let sum = 0;
      for (const i of idx) sum += merged.positions[i * 3 + 2];
      return sum / idx.length;
    };
    expect(zOfFace(top[0])).toBeCloseTo(1.5, 10);
    expect(boundingBox(merged).max[2]).toBeCloseTo(1.5, 10);
  });

  it('outer_rim 只给外轮廓，不含孔口', () => {
    const { mesh } = hole(box(4, 4, 0.4), { radius: 0.5, at: [[0, 0, 0.2]] });
    const topo = buildTopology(mesh);
    const outer = selectEdges(mesh, topo, { kind: 'outer_rim' });
    const rim = selectEdges(mesh, topo, { kind: 'top_rim' });
    expect(outer).toHaveLength(4);
    // 顶面边界 = 外轮廓 4 条 + 孔口 24 条
    expect(rim.length).toBe(4 + 24);
  });
});

describe('hole 特征', () => {
  it('通孔：体积减少 = πr²·厚度，且仍然水密', () => {
    const base = box(4, 4, 0.4);
    const { mesh, features } = hole(base, { radius: 0.5, at: [[0, 0, 0.2]], segs: 64 });
    expectWatertight(mesh, 'hole-through');
    const expected = 4 * 4 * 0.4 - Math.PI * 0.25 * 0.4;
    expect(Math.abs(signedVolume(mesh) - expected)).toBeLessThan(0.01);
    expect(features).toHaveLength(1);
    expect(features[0].through).toBe(true);
    expect(features[0].depth).toBeCloseTo(0.4, 9);
  });

  it('盲孔：孔底在内部，体积按孔深减少', () => {
    const base = box(4, 4, 1);
    const { mesh, features } = hole(base, { radius: 0.5, depth: 0.3, at: [[0, 0, 0.5]], segs: 64 });
    expectWatertight(mesh, 'hole-blind');
    const expected = 4 * 4 * 1 - Math.PI * 0.25 * 0.3;
    expect(Math.abs(signedVolume(mesh) - expected)).toBeLessThan(0.01);
    expect(features[0].through).toBe(false);
    const located = locateHoleFaces(mesh, features[0]);
    expect(located.walls.length).toBe(64);
    expect(located.bottom.length).toBe(1);
  });

  it('多孔阵列一次打孔，互不重叠', () => {
    const base = box(6, 6, 0.5);
    const { mesh, features } = hole(base, {
      radius: 0.3,
      at: [[-1.5, -1.5, 0.25], [1.5, -1.5, 0.25], [-1.5, 1.5, 0.25], [1.5, 1.5, 0.25]],
      segs: 32,
    });
    expectWatertight(mesh, 'hole-array');
    expect(features).toHaveLength(4);
    const expected = 6 * 6 * 0.5 - 4 * Math.PI * 0.09 * 0.5;
    expect(Math.abs(signedVolume(mesh) - expected)).toBeLessThan(0.02);
  });

  it('孔越界 / 重叠 / 落在已有孔内都必须报错', () => {
    const base = box(4, 4, 0.4);
    expect(() => hole(base, { radius: 3, at: [[0, 0, 0.2]] })).toThrow(/越出面边界/);
    expect(() => hole(base, {
      radius: 0.5,
      at: [[0, 0, 0.2], [0.4, 0, 0.2]],
    })).toThrow(/相互重叠/);
    const { mesh } = hole(base, { radius: 0.5, at: [[0, 0, 0.2]] });
    expect(() => hole(mesh, { radius: 0.5, at: [[0, 0, 0.2]] })).toThrow(/已有孔/);
  });

  it('在已打过孔的面上再打孔（增量）仍然水密', () => {
    const base = box(6, 6, 0.5);
    const first = hole(base, { radius: 0.4, at: [[-1.5, 0, 0.25]], segs: 32 });
    const second = hole(first.mesh, { radius: 0.4, at: [[1.5, 0, 0.25]], segs: 32 });
    expectWatertight(second.mesh, 'hole-incremental');
    const expected = 6 * 6 * 0.5 - 2 * Math.PI * 0.16 * 0.5;
    expect(Math.abs(signedVolume(second.mesh) - expected)).toBeLessThan(0.02);
  });
});

describe('bevel / fillet 特征', () => {
  it('盒子顶缘倒角：体积减少量 = 4 条边各扣掉一个三角棱柱', () => {
    const base = box(4, 4, 1);
    const { mesh, feature } = bevel(base, { kind: 'top_rim' }, { width: 0.2 });
    expectWatertight(mesh, 'bevel-top-rim');
    expect(feature.edgeCount).toBe(4);
    // 每条边扣掉 0.2*0.2/2 * 长度；四角另有修正，这里只做量级检查
    const removed = 4 * 4 * 1 - signedVolume(mesh);
    expect(removed).toBeGreaterThan(0);
    expect(removed).toBeLessThan(4 * 0.5 * 4);
  });

  it('倒角宽度超过相邻面尺寸时报错，而不是产出翻折几何', () => {
    expect(() => bevel(box(4, 4, 1), { kind: 'top_rim' }, { width: 3 })).toThrow(/超过相邻面尺寸/);
  });

  it('圆角（segments>1）仍然水密', () => {
    const { mesh } = bevel(box(4, 4, 1), { kind: 'top_rim' }, { width: 0.3, segments: 4 });
    expectWatertight(mesh, 'fillet');
  });

  it('只倒外缘（outer_rim）不会碰孔口', () => {
    const holed = hole(box(6, 6, 0.5), { radius: 0.5, at: [[0, 0, 0.25]], segs: 24 });
    const { feature } = bevel(holed.mesh, { kind: 'outer_rim' }, { width: 0.1 });
    expect(feature.edgeCount).toBe(4);
  });
});

describe('shell 特征', () => {
  it('封闭空腔：体积 = 外 − 内', () => {
    const { mesh } = shell(box(4, 4, 4), 0.5);
    expectWatertight(mesh, 'shell-closed');
    expect(signedVolume(mesh)).toBeCloseTo(64 - 3 * 3 * 3, 6);
  });

  it('开口抽壳：得到单连通薄壁件，体积 = 外 − 内腔 − 口沿棱台', () => {
    const { mesh, feature } = shell(box(4, 4, 4), 0.5, { kind: 'top' });
    expectWatertight(mesh, 'shell-open');
    expect(feature.open).toBe(true);
    // 口沿是连接外顶面边界（4×4, z=2）与内顶面边界（3×3, z=1.5）的棱台侧面，
    // 因此内腔 = 3×3×3 + 棱台 (h/3)(A1+A2+√(A1·A2)) = 27 + (0.5/3)(9+16+12)
    const frustum = (0.5 / 3) * (9 + 16 + 12);
    expect(signedVolume(mesh)).toBeCloseTo(64 - 27 - frustum, 6);
    expect(analyzeManifold(mesh).components).toBe(1);
  });

  it('厚度超过最小尺寸的一半时报错', () => {
    expect(() => shell(box(4, 4, 1), 0.6)).toThrow(/超过零件最小尺寸的一半/);
  });
});

describe('变换与阵列', () => {
  it('平移 / 旋转 / 缩放保持水密与体积关系', () => {
    const m = box(2, 2, 2);
    expect(signedVolume(translate(m, [10, 0, 0]))).toBeCloseTo(8, 10);
    expect(signedVolume(rotate(m, 'z', 45))).toBeCloseTo(8, 10);
    expect(signedVolume(scaleMesh(m, 2))).toBeCloseTo(64, 10);
  });

  it('镜像保持外法线一致（体积为正）', () => {
    const m = mirror(box(2, 2, 2), 'x');
    expectWatertight(m, 'mirror');
    expect(signedVolume(m)).toBeCloseTo(8, 10);
  });

  it('线性阵列 / 环形阵列得到预期份数', () => {
    const linear = patternLinear(box(1, 1, 1), 'x', 3, 2);
    expect(analyzeManifold(linear).components).toBe(3);
    expect(signedVolume(linear)).toBeCloseTo(3, 10);
    const radial = patternRadial(box(1, 1, 1), 'z', 4);
    expect(analyzeManifold(radial).components).toBe(4);
  });
});

describe('BVH', () => {
  it('射线求交与最近点查询', () => {
    const m = box(2, 2, 2);
    const bvh = new Bvh(meshTriangles(m));
    const hit = bvh.raycast([0, 0, 10], [0, 0, -1]);
    expect(hit).not.toBeNull();
    expect(hit!.t).toBeCloseTo(9, 9);
    const near = bvh.closestPoint([0, 0, 5]);
    expect(near).not.toBeNull();
    expect(near!.distance).toBeCloseTo(4, 9);
  });
});
