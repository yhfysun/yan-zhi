import { describe, expect, it } from 'vitest';
import {
  buildCadDrawingGeometry,
  createCadDrawingView,
  createDefaultCadDrawingSheet,
  projectCadDrawingView,
  type CadDrawingSheet,
} from './cadDrawing';
import type { CadMeshPayload } from './cadEvaluator';

function payload(): CadMeshPayload {
  const vertices = new Float32Array([
    0, 0, 0,
    40, 0, 0,
    40, 20, 0,
    0, 20, 0,
  ]);
  return {
    vertices,
    normals: new Float32Array(vertices.length),
    triangles: new Uint32Array([0, 1, 2, 0, 2, 3]),
    edgeLines: new Float32Array([
      0, 0, 0, 40, 0, 0,
      40, 0, 0, 40, 20, 0,
      40, 20, 0, 0, 20, 0,
      0, 20, 0, 0, 0, 0,
    ]),
    edgeIds: new Uint32Array([1, 1, 1, 1]),
    edges: [],
    volumeMm3: 0,
    surfaceAreaMm2: 800,
    sizeMm: [40, 20, 0],
    boundsMm: { min: [0, 0, 0], max: [40, 20, 0] },
    featureCount: 1,
    faceCount: 1,
    triangleCount: 2,
    kernel: 'opencascade-wasm',
    geometryMode: 'brep',
  };
}

describe('工程图派生视图', () => {
  it('主视图/俯视图/右视图/轴测图都从 B-Rep 边线投影', () => {
    const front = projectCadDrawingView(payload(), 'front');
    const top = projectCadDrawingView(payload(), 'top');
    const right = projectCadDrawingView(payload(), 'right');
    const iso = projectCadDrawingView(payload(), 'iso');
    expect(front.lines).toHaveLength(4);
    expect(front.widthMm).toBeCloseTo(40, 5);
    expect(front.heightMm).toBeCloseTo(20, 5);
    expect(top.widthMm).toBeCloseTo(40, 5);
    expect(right.heightMm).toBeCloseTo(20, 5);
    expect(iso.lines.length).toBeGreaterThan(0);
  });

  it('图纸自动生成包络尺寸、视图标签和标题栏 SVG', () => {
    const sheet = createDefaultCadDrawingSheet('part-1', '底座工程图');
    const geometry = buildCadDrawingGeometry(
      sheet,
      new Map([['part-1', payload()]]),
    );
    expect(geometry.widthMm).toBe(297);
    expect(geometry.heightMm).toBe(210);
    expect(geometry.views).toHaveLength(4);
    expect(geometry.svg).toContain('<svg');
    expect(geometry.svg).toContain('底座工程图');
    expect(geometry.svg).toContain('40 mm');
    expect(geometry.svg).toContain('主视图');
  });

  it('明确保存的尺寸覆盖自动包络尺寸并保留目标特征引用', () => {
    const base = createDefaultCadDrawingSheet('part-1');
    const view = base.views[0];
    const sheet: CadDrawingSheet = {
      ...base,
      dimensions: [{
        id: 'dim-1',
        viewId: view.id,
        partId: 'part-1',
        targetFeatureId: 'extrude_1',
        label: '总宽',
        valueMm: 42,
        offsetXMm: 0,
        offsetYMm: -10,
      }],
    };
    const geometry = buildCadDrawingGeometry(
      sheet,
      new Map([['part-1', payload()]]),
    );
    expect(geometry.views[0].dimensions[0].valueMm).toBe(42);
    expect(geometry.svg).toContain('42 mm');
    expect(sheet.dimensions[0].targetFeatureId).toBe('extrude_1');
  });

  it('视图位置与比例可以归一化恢复', () => {
    const view = createCadDrawingView({
      partId: 'part-1',
      kind: 'iso',
      xMm: 100,
      yMm: 80,
      scale: 0.5,
    });
    expect(view.name).toBe('轴测图');
    expect(view.scale).toBe(0.5);
  });
});
