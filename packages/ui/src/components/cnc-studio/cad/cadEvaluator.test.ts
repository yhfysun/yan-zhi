import { beforeAll, describe, expect, it } from 'vitest';
import {
  createCircleExtrude,
  createChamfer,
  createCircularPattern,
  createDefaultCadDocument,
  createFillet,
  createImportFeature,
  createLinearPattern,
  createLoft,
  createMirror,
  createPolygonExtrude,
  createRectangleExtrude,
  createRevolve,
  createSheetMetal,
  createShell,
  createSweep,
  createTransform,
  type CadDocument,
} from './cadDocument';
import {
  CadEvaluationError,
  buildCadMesh,
  exportCadStepBytes,
  exportCadStlBytes,
} from './cadEvaluator';
import { initCadRuntime } from './cadRuntime';

beforeAll(async () => {
  await initCadRuntime();
}, 30_000);

function cadDocument(features: CadDocument['features']): CadDocument {
  return {
    format: 'yanzhi.cnc-studio.cad',
    version: 1,
    units: 'mm',
    features,
  };
}

describe('Replicad/OCCT 手动 CAD 求值器', () => {
  it('矩形拉伸生成真实水密 B-Rep 与可传回 Three.js 的网格', async () => {
    const result = await buildCadMesh(createDefaultCadDocument());
    expect(result.volumeMm3).toBeCloseTo(80 * 48 * 8, 3);
    expect(result.sizeMm[0]).toBeCloseTo(80, 4);
    expect(result.sizeMm[1]).toBeCloseTo(48, 4);
    expect(result.sizeMm[2]).toBeCloseTo(8, 4);
    expect(result.vertices.length).toBeGreaterThan(0);
    expect(result.normals.length).toBe(result.vertices.length);
    expect(result.triangles.length).toBeGreaterThan(0);
    expect(result.edgeLines.length).toBeGreaterThan(0);
    expect(result.edgeIds.length).toBe(result.edgeLines.length / 6);
    expect(result.edges.length).toBeGreaterThan(0);
    expect(result.kernel).toBe('opencascade-wasm');
  });

  it('圆形切除会从实体中减去精确体积', async () => {
    const base = createRectangleExtrude({
      widthMm: 60,
      heightMm: 40,
      depthMm: 10,
    });
    const hole = createCircleExtrude({
      radiusMm: 8,
      center: [0, 0],
      plane: 'XY',
      offsetMm: 10,
      depthMm: 10,
      direction: 'reverse',
      operation: 'cut',
    });
    const result = await buildCadMesh(cadDocument([base, hole]));
    expect(result.volumeMm3).toBeCloseTo(60 * 40 * 10 - Math.PI * 64 * 10, 1);
    expect(result.volumeMm3).toBeLessThan(60 * 40 * 10);
  });

  it('竖直边圆角与顶部开口抽壳都能完成重建', async () => {
    const base = createRectangleExtrude({
      widthMm: 80,
      heightMm: 50,
      depthMm: 20,
    });
    const filleted = await buildCadMesh(cadDocument([
      base,
      createFillet({ radiusMm: 4, target: 'vertical' }),
    ]));
    expect(filleted.volumeMm3).toBeGreaterThan(0);
    expect(filleted.volumeMm3).toBeLessThan(80 * 50 * 20);

    const shelled = await buildCadMesh(cadDocument([
      base,
      createShell({ thicknessMm: 2, openFace: 'top' }),
    ]));
    expect(shelled.volumeMm3).toBeGreaterThan(0);
    expect(shelled.volumeMm3).toBeLessThan(80 * 50 * 20);
    expect(shelled.faceCount).toBeGreaterThan(0);
  });

  it('按视口点选的单条边 ID 可以做圆角和倒角', async () => {
    const base = createRectangleExtrude({
      widthMm: 40,
      heightMm: 30,
      depthMm: 20,
    });
    const baseMesh = await buildCadMesh(cadDocument([base]));
    const edge = baseMesh.edges[0];
    const singleFillet = await buildCadMesh(cadDocument([
      base,
      createFillet({
        radiusMm: 2,
        target: 'edge',
        edgeId: edge.id,
        edgePointMm: edge.pickPointMm,
      }),
    ]));
    expect(singleFillet.volumeMm3).toBeGreaterThan(0);
    expect(singleFillet.volumeMm3).toBeLessThan(40 * 30 * 20);
  });

  it('旋转剖面沿 Z 轴形成可打印实体', async () => {
    const result = await buildCadMesh(cadDocument([
      createRevolve({
        profile: [
          [10, 0],
          [20, 0],
          [20, 30],
          [10, 30],
        ],
      }),
    ]));
    expect(result.volumeMm3).toBeCloseTo(Math.PI * (20 ** 2 - 10 ** 2) * 30, 1);
    expect(result.sizeMm[2]).toBeCloseTo(30, 4);
  });

  it('多边形拉伸、增料合并和倒角继续使用同一特征栈', async () => {
    const lShape = createPolygonExtrude({
      points: [[0, 0], [46, 0], [46, 12], [14, 12], [14, 38], [0, 38]],
      depthMm: 10,
    });
    const lResult = await buildCadMesh(cadDocument([lShape]));
    expect(lResult.volumeMm3).toBeCloseTo((46 * 12 + 14 * 26) * 10, 1);

    const base = createRectangleExtrude({ widthMm: 40, heightMm: 30, depthMm: 10 });
    const boss = createRectangleExtrude({
      widthMm: 20,
      heightMm: 10,
      depthMm: 5,
      plane: 'XY',
      offsetMm: 10,
      operation: 'add',
    });
    const combined = await buildCadMesh(cadDocument([
      base,
      boss,
      createChamfer({ distanceMm: 1, target: 'top' }),
    ]));
    expect(combined.volumeMm3).toBeGreaterThan(12000);
    expect(combined.volumeMm3).toBeLessThan(13000);
  });

  it('STEP 与 STL 导出包含真实文件内容', async () => {
    const document = createDefaultCadDocument();
    const step = await exportCadStepBytes(document);
    expect(new TextDecoder().decode(step.slice(0, 64))).toContain('ISO-10303-21');

    const binaryStl = await exportCadStlBytes(document, true);
    expect(binaryStl.byteLength).toBeGreaterThan(84);

    const asciiStl = new TextDecoder().decode(await exportCadStlBytes(document, false));
    expect(asciiStl).toMatch(/^solid /);
    expect(asciiStl).toContain('endsolid');
  });

  it('多实体、移动、阵列和镜像都保留在同一工程组合中', async () => {
    const first = createRectangleExtrude({
      widthMm: 20,
      heightMm: 10,
      depthMm: 5,
      center: [20, 0],
    });
    const second = createRectangleExtrude({
      widthMm: 10,
      heightMm: 10,
      depthMm: 5,
      center: [-20, 0],
    });
    const bodies = await buildCadMesh(cadDocument([first, second]));
    expect(bodies.volumeMm3).toBeCloseTo((20 * 10 + 10 * 10) * 5, 1);
    expect(bodies.sizeMm[0]).toBeCloseTo(55, 2);

    const patterned = await buildCadMesh(cadDocument([
      createRectangleExtrude({
        widthMm: 10,
        heightMm: 10,
        depthMm: 5,
        center: [0, 0],
      }),
      createLinearPattern({ axis: 'X', count: 3, spacingMm: 20 }),
    ]));
    expect(patterned.volumeMm3).toBeCloseTo(10 * 10 * 5 * 3, 1);
    expect(patterned.sizeMm[0]).toBeGreaterThan(49);

    const mirrored = await buildCadMesh(cadDocument([
      createRectangleExtrude({
        widthMm: 10,
        heightMm: 10,
        depthMm: 5,
        center: [30, 0],
      }),
      createMirror({ plane: 'YZ' }),
    ]));
    expect(mirrored.volumeMm3).toBeCloseTo(10 * 10 * 5 * 2, 1);
    expect(mirrored.sizeMm[0]).toBeGreaterThan(69);

    const moved = await buildCadMesh(cadDocument([
      createRectangleExtrude({ widthMm: 10, heightMm: 10, depthMm: 5 }),
      createTransform({ translateMm: [100, 0, 0] }),
      createCircularPattern({ axis: 'Z', count: 4, angleDeg: 360 }),
    ]));
    expect(moved.volumeMm3).toBeCloseTo(10 * 10 * 5 * 4, 1);
  });

  it('项目导出的 STEP/STL 可重新作为实体导入', async () => {
    const source = createDefaultCadDocument();
    const stepBytes = await exportCadStepBytes(source);
    const stepBase64 = Buffer.from(stepBytes).toString('base64');
    const importedStep = await buildCadMesh(cadDocument([
      createImportFeature('import-step', stepBase64, 'source.step'),
    ]));
    expect(importedStep.volumeMm3).toBeGreaterThan(30000);

    const stlBytes = await exportCadStlBytes(source, false);
    const stlBase64 = Buffer.from(stlBytes).toString('base64');
    const importedStl = await buildCadMesh(cadDocument([
      createImportFeature('import-stl', stlBase64, 'source.stl'),
    ]));
    expect(importedStl.volumeMm3).toBeGreaterThan(30000);
    expect(importedStl.triangles.length).toBeGreaterThan(0);
  });

  it('失败特征带回明确的特征名和索引', async () => {
    const document = cadDocument([
      createRectangleExtrude({ widthMm: 20, heightMm: 20, depthMm: 5 }),
      createFillet({ radiusMm: 30, target: 'vertical' }),
    ]);
    await expect(buildCadMesh(document)).rejects.toBeInstanceOf(CadEvaluationError);
    try {
      await buildCadMesh(document);
    } catch (error) {
      expect(error).toBeInstanceOf(CadEvaluationError);
      expect((error as CadEvaluationError).featureIndex).toBe(1);
      expect((error as CadEvaluationError).featureName).toBe('圆角');
    }
  });

  it('钣金 L/U/Z 基体生成真实 B-Rep，并保留厚度与翻边尺寸', async () => {
    for (const mode of ['L', 'U', 'Z'] as const) {
      const result = await buildCadMesh(cadDocument([
        createSheetMetal({
          mode,
          widthMm: 60,
          baseLengthMm: 90,
          flangeHeightMm: 30,
          thicknessMm: 2,
          bendRadiusMm: 3,
        }),
      ]));
      expect(result.volumeMm3).toBeGreaterThan(0);
      expect(result.sizeMm[2]).toBeCloseTo(60, 3);
      expect(result.triangleCount).toBeGreaterThan(20);
    }
  });

  it('放样实体与未加厚曲面都能从截面栈重建', async () => {
    const solid = await buildCadMesh(cadDocument([
      createLoft({ surfaceOnly: false }),
    ]));
    expect(solid.volumeMm3).toBeGreaterThan(0);
    expect(solid.surfaceAreaMm2).toBeGreaterThan(0);

    const surface = await buildCadMesh(cadDocument([
      createLoft({ surfaceOnly: true }),
    ]));
    expect(surface.geometryMode).toBe('brep');
    expect(surface.triangleCount).toBeGreaterThan(0);
    expect(surface.surfaceAreaMm2).toBeGreaterThan(0);
  });

  it('闭合截面沿三维折线路径扫描生成实体', async () => {
    const sweep = await buildCadMesh(cadDocument([
      createSweep({
        profile: { kind: 'circle', center: [0, 0], radiusMm: 4 },
        pathPointsMm: [[0, 0, 0], [0, 0, 24], [18, 0, 36]],
      }),
    ]));
    expect(sweep.volumeMm3).toBeGreaterThan(0);
    expect(sweep.triangleCount).toBeGreaterThan(20);
  });
});
