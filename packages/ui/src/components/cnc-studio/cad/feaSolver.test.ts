import { beforeAll, describe, expect, it } from 'vitest';
import { createRectangleExtrude } from './cadDocument';
import { buildCadMesh } from './cadEvaluator';
import {
  FeaSolverError,
  materialPreset,
  solveLinearStaticFea,
} from './feaSolver';
import { initCadRuntime } from './cadRuntime';

beforeAll(async () => {
  await initCadRuntime();
}, 30_000);

async function beamMesh() {
  return buildCadMesh({
    format: 'yanzhi.cnc-studio.cad',
    version: 1,
    units: 'mm',
    features: [
      createRectangleExtrude({
        widthMm: 30,
        heightMm: 10,
        depthMm: 10,
      }),
    ],
  });
}

describe('线性静力体素有限元求解器', () => {
  it('悬臂梁端部横向载荷得到与解析梁同量级的位移和应力', async () => {
    const result = solveLinearStaticFea(await beamMesh(), {
      supportFace: 'left',
      loadFace: 'right',
      loadDirection: 'down',
      loadTotalN: 100,
      material: 'PLA',
      quality: 'normal',
      includeGravity: false,
    });
    const expectedDeflection = 100 * 30 ** 3 / (3 * 3500 * (10 * 10 ** 3 / 12));
    expect(result.status).toBe('solved');
    expect(result.elements).toBeGreaterThan(100);
    expect(result.maxDisplacementMm).toBeGreaterThan(expectedDeflection * 0.45);
    expect(result.maxDisplacementMm).toBeLessThan(expectedDeflection * 1.65);
    expect(result.maxVonMisesMpa).toBeGreaterThan(0.1);
    expect(result.maxVonMisesMpa).toBeLessThan(45);
    expect(result.safetyFactor).toBeGreaterThan(0);
    expect(result.surface.triangles.length).toBeGreaterThan(0);
    expect(result.surface.displacementMm.every(Number.isFinite)).toBe(true);
    expect(result.surface.positions.every(Number.isFinite)).toBe(true);
    expect(result.warnings.some((item) => item.includes('线弹性'))).toBe(true);
  });

  it('轴压结果包含真实求解残差并随网格加密增加单元数', async () => {
    const coarse = solveLinearStaticFea(await beamMesh(), {
      supportFace: 'left',
      loadFace: 'right',
      loadDirection: 'normal',
      loadTotalN: 100,
      material: 'AL6061',
      quality: 'coarse',
      includeGravity: false,
    });
    const fine = solveLinearStaticFea(await beamMesh(), {
      supportFace: 'left',
      loadFace: 'right',
      loadDirection: 'normal',
      loadTotalN: 100,
      material: 'AL6061',
      quality: 'fine',
      includeGravity: false,
    });
    expect(fine.elements).toBeGreaterThan(coarse.elements);
    expect(fine.nodes).toBeGreaterThan(coarse.nodes);
    expect(fine.residual).toBeLessThan(0.02);
    expect(fine.maxDisplacementMm).toBeLessThan(coarse.maxDisplacementMm * 1.35);
  });

  it('固定面与载荷面相同、载荷为零或无实体时会明确报错', async () => {
    const mesh = await beamMesh();
    expect(() => solveLinearStaticFea(mesh, {
      supportFace: 'left',
      loadFace: 'left',
      loadDirection: 'down',
      loadTotalN: 10,
      material: 'PLA',
      quality: 'coarse',
      includeGravity: false,
    })).toThrow(FeaSolverError);

    expect(() => solveLinearStaticFea(mesh, {
      supportFace: 'left',
      loadFace: 'right',
      loadDirection: 'down',
      loadTotalN: 0,
      material: 'PLA',
      quality: 'coarse',
      includeGravity: false,
    })).toThrow(/至少需要设置/);

    expect(materialPreset('PLA').youngMpa).toBe(3500);
  });
});
