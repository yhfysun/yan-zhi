import { describe, expect, it } from 'vitest';
import { createPrimitiveMesh, primitiveGenerator } from './freeModelDocument';
import type { FreePolyMesh } from './freeModelDocument';
import {
  meshBounds,
  projectPointUv,
  splitCharts,
  transformUv,
  unwrapMesh,
} from './freeModelUv';

const BOX_SEAMS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 0],
  [4, 5], [5, 6], [6, 7], [7, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

describe('freeModelUv 投射', () => {
  const mesh = createPrimitiveMesh(primitiveGenerator('box'));
  const bounds = meshBounds(mesh);

  it('box 投射按面法线主轴分面且确定', () => {
    const top = projectPointUv('box', bounds, [10, 20, -10], [0, 1, 0]);
    const topAgain = projectPointUv('box', bounds, [10, 20, -10], [0, 1, 0]);
    expect(top).toEqual(topAgain);
    expect(top[0]).toBeCloseTo((10 - bounds.min[0]) / bounds.size[0], 6);
    const front = projectPointUv('box', bounds, [0, 0, 20], [0, 0, 1]);
    expect(front[0]).toBeCloseTo(0.5, 6);
    expect(front[1]).toBeCloseTo(0.5, 6);
  });

  it('圆柱投射 u 随方位角环绕、v 随高度', () => {
    const cyl = createPrimitiveMesh(primitiveGenerator('cylinder'));
    const cylBounds = meshBounds(cyl);
    const a = projectPointUv('cylindrical', cylBounds, [16, 0, 0], [1, 0, 0]);
    const b = projectPointUv('cylindrical', cylBounds, [0, 0, 16], [0, 0, 1]);
    expect(Math.abs(a[0] - b[0])).toBeCloseTo(0.25, 6);
    const bottom = projectPointUv('cylindrical', cylBounds, [16, -28, 0], [1, 0, 0]);
    expect(bottom[1]).toBeCloseTo(0, 6);
  });

  it('transformUv 应用平铺偏移旋转', () => {
    const [u, v] = transformUv([0.5, 0.5], [2, 2], [0.25, 0], 0);
    expect(u).toBeCloseTo(0.75, 6);
    expect(v).toBeCloseTo(0.5, 6);
    const rotated = transformUv([1, 0.5], [1, 1], [0, 0], 90);
    expect(rotated[0]).toBeCloseTo(0.5, 6);
    expect(rotated[1]).toBeCloseTo(1, 6);
  });
});

describe('freeModelUv 展 UV', () => {
  const mesh = createPrimitiveMesh(primitiveGenerator('box'));

  it('全部棱边为 Seam 时切成 6 个岛', () => {
    const charts = splitCharts(mesh, BOX_SEAMS);
    expect(charts).toHaveLength(6);
    const total = charts.reduce((sum, chart) => sum + chart.length, 0);
    expect(total).toBe(mesh.faces.length);
  });

  it('无 Seam 时整网格为单一岛', () => {
    expect(splitCharts(mesh, [])).toHaveLength(1);
  });

  it('unwrapMesh 生成与顶点等长的 UV 且落在 0–1', () => {
    const unwrapped = unwrapMesh(mesh, BOX_SEAMS);
    expect(unwrapped.uvs).toBeDefined();
    expect(unwrapped.uvs).toHaveLength(unwrapped.vertices.length);
    // 每个面独立成岛后顶点从 8 拆到 24
    expect(unwrapped.vertices.length).toBe(24);
    expect(unwrapped.faces.length).toBe(mesh.faces.length);
    for (const [u, v] of unwrapped.uvs!) {
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThanOrEqual(1);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('展开结果对同输入确定（可回放）', () => {
    const first = unwrapMesh(mesh, BOX_SEAMS);
    const second = unwrapMesh(mesh, BOX_SEAMS);
    expect(first.uvs).toEqual(second.uvs);
    expect(first.vertices).toEqual(second.vertices);
    expect(first.faces).toEqual(second.faces);
  });

  it('部分 Seam 时岛数介于 1 与面数之间', () => {
    // 切开底面四条周边棱：底面独立成岛，侧面+顶面仍连通
    const charts = splitCharts(mesh, [[0, 1], [1, 5], [5, 4], [4, 0]]);
    expect(charts.length).toBe(2);
  });

  it('空网格不抛错', () => {
    const empty: FreePolyMesh = { vertices: [], faces: [] };
    const unwrapped = unwrapMesh(empty, []);
    expect(unwrapped.vertices).toEqual([]);
  });
});
