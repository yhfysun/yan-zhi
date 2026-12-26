import AdmZip from 'adm-zip';
import { describe, expect, it } from 'vitest';
import {
  computeMeshStats,
  inspectThreeMf,
  inspectThreeMfHoles,
  parseThreeMf,
  repairMesh,
  resizeThreeMfHoles,
  writeThreeMf,
  type ThreeMfMesh,
  type Triangle,
  type Vec3,
} from '../src/plugins/cnc-studio/threemf.js';

const NS = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';

function meshXml(mesh: ThreeMfMesh, extraTriangles = ''): string {
  const vertices = mesh.vertices
    .map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`)
    .join('');
  const triangles = mesh.triangles
    .map((triangle, index) => {
      const attrs = mesh.triangleAttributes[index] || {};
      const attrText = Object.entries(attrs)
        .map(([key, value]) => `${key}="${value}"`)
        .join(' ');
      return `<triangle ${attrText ? `${attrText} ` : ''}v1="${triangle[0]}" v2="${triangle[1]}" v3="${triangle[2]}"/>`;
    })
    .join('');
  return `<object id="${mesh.objectId}" name="${mesh.name}" type="model"><mesh><vertices>${vertices}</vertices><triangles>${triangles}${extraTriangles}</triangles></mesh></object>`;
}

function makeArchive(modelXml: string): Buffer {
  const zip = new AdmZip();
  zip.addFile('3D/3dmodel.model', Buffer.from(modelXml, 'utf8'));
  zip.addFile('Metadata/model_settings.config', Buffer.from('preserve="yes"\n', 'utf8'));
  zip.addFile('Metadata/plate_1.png', Buffer.from([0, 1, 2, 3, 4, 5]));
  return zip.toBuffer();
}

function cubeMesh(size = 10): ThreeMfMesh {
  const h = size / 2;
  return {
    objectId: '1',
    name: 'cube',
    vertices: [
      [-h, -h, -h], [h, -h, -h], [h, h, -h], [-h, h, -h],
      [-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h],
    ],
    triangles: [
      [0, 2, 1], [0, 3, 2],
      [4, 5, 6], [4, 6, 7],
      [0, 1, 5], [0, 5, 4],
      [2, 3, 7], [2, 7, 6],
      [0, 4, 7], [0, 7, 3],
      [1, 2, 6], [1, 6, 5],
    ],
    triangleAttributes: Array.from({ length: 12 }, (_, index) => (
      index === 0 ? { pid: '7', p1: '1', p2: '2', p3: '3', 'vendor:tag': 'alpha' } : {}
    )),
  };
}

/** Closed annular mesh whose axis is Z, with inward-facing hole normals. */
function washerMesh(innerRadius = 4, outerRadius = 10, height = 6, segments = 48): ThreeMfMesh {
  const vertices: Vec3[] = [];
  const z0 = -height / 2;
  const z1 = height / 2;
  for (let i = 0; i < segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    vertices.push([Math.cos(angle) * outerRadius, Math.sin(angle) * outerRadius, z0]);
  }
  for (let i = 0; i < segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    vertices.push([Math.cos(angle) * innerRadius, Math.sin(angle) * innerRadius, z0]);
  }
  for (let i = 0; i < segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    vertices.push([Math.cos(angle) * outerRadius, Math.sin(angle) * outerRadius, z1]);
  }
  for (let i = 0; i < segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    vertices.push([Math.cos(angle) * innerRadius, Math.sin(angle) * innerRadius, z1]);
  }

  const triangles: Triangle[] = [];
  const addQuad = (a: number, b: number, c: number, d: number) => {
    triangles.push([a, b, c], [a, c, d]);
  };
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments;
    const boI = i;
    const boJ = j;
    const biI = segments + i;
    const biJ = segments + j;
    const toI = segments * 2 + i;
    const toJ = segments * 2 + j;
    const tiI = segments * 3 + i;
    const tiJ = segments * 3 + j;

    addQuad(toI, toJ, tiJ, tiI); // top (+Z)
    addQuad(boI, biI, biJ, boJ); // bottom (-Z)
    addQuad(boI, boJ, toJ, toI); // outer wall (outward)
    addQuad(biI, tiI, tiJ, biJ); // inner wall (toward axis)
  }
  return {
    objectId: '1',
    name: 'washer',
    vertices,
    triangles,
    triangleAttributes: triangles.map(() => ({})),
  };
}

function modelFor(mesh: ThreeMfMesh, unit = 'millimeter', extraObject = ''): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<model unit="${unit}" xmlns="${NS}" xmlns:vendor="urn:vendor:test">
  <metadata name="Title">fixture</metadata>
  <resources>
    ${meshXml(mesh)}
    ${extraObject}
  </resources>
  <build>
    <item objectid="1" transform="1 0 0 0 1 0 0 0 1 5 6 7"/>
  </build>
</model>`;
}

describe('3MF adapter core', () => {
  it('解析、统计并回写时保留真实 ZIP 条目、组件变换和三角面属性', () => {
    const cube = cubeMesh();
    const componentOnly = `<object id="component-only" type="model"><components><component objectid="1" transform="1 0 0 0 1 0 0 0 1 10 20 30"/></components></object>`;
    const buffer = makeArchive(modelFor(cube, 'millimeter', componentOnly));
    const document = parseThreeMf(buffer);
    expect(document.meshes).toHaveLength(1);
    expect(document.meshes[0].triangleAttributes[0]).toMatchObject({
      pid: '7',
      'vendor:tag': 'alpha',
    });

    const inspected = inspectThreeMf(document);
    expect(inspected.objects[0]).toMatchObject({
      vertexCount: 8,
      faceCount: 12,
      watertight: true,
    });
    expect(inspected.objects[0].volumeMm3).toBeCloseTo(1000, 6);
    expect(inspected.objects[0].boundingBox.size).toEqual([10, 10, 10]);

    const output = parseThreeMf(writeThreeMf(document, document.meshes));
    const zip = new AdmZip(output.zipBuffer);
    expect(zip.readAsText('Metadata/model_settings.config')).toBe('preserve="yes"\n');
    expect(zip.readFile('Metadata/plate_1.png')).toEqual(Buffer.from([0, 1, 2, 3, 4, 5]));
    expect(output.modelXml).toContain('transform="1 0 0 0 1 0 0 0 1 10 20 30"');
    expect(output.modelXml).toContain('transform="1 0 0 0 1 0 0 0 1 5 6 7"');
    expect(output.meshes[0].triangleAttributes[0]).toMatchObject({
      pid: '7',
      p1: '1',
      p2: '2',
      p3: '3',
      'vendor:tag': 'alpha',
    });
  });

  it('修复重复顶点、退化面和未引用顶点，并保持剩余三角面属性对齐', () => {
    const cube = cubeMesh(4);
    const mesh: ThreeMfMesh = {
      ...cube,
      vertices: [...cube.vertices, [...cube.vertices[0]], [100, 100, 100]],
      triangles: [...cube.triangles, [0, 8, 1], [0, 0, 1]],
      triangleAttributes: [
        ...cube.triangleAttributes,
        { keep: 'zero-area-removed' },
        { keep: 'repeated-index-removed' },
      ],
    };
    const { mesh: repaired, report } = repairMesh(mesh);
    expect(report).toMatchObject({
      verticesMerged: 1,
      degenerateFacesRemoved: 2,
      unreferencedVerticesRemoved: 1,
      finalVertexCount: 8,
      finalTriangleCount: 12,
    });
    const stats = computeMeshStats(repaired, 1);
    expect(stats.watertight).toBe(true);
    expect(stats.degenerateFaceCount).toBe(0);
    expect(repaired.triangleAttributes[0].pid).toBe('7');
  });

  it('在 Z 轴识别内孔、排除外轮廓，并可把孔径改到目标毫米数', () => {
    const washer = washerMesh();
    const document = parseThreeMf(makeArchive(modelFor(washer)));
    const inspection = inspectThreeMfHoles(document, { axis: 2, planes: 20, minConfidence: 0.7 });
    expect(inspection.windingConsistent).toBe(true);
    expect(inspection.holes).toHaveLength(1);
    expect(inspection.holes[0].diameterMm).toBeCloseTo(8, 1);
    expect(inspection.holes[0].axis).toBe(2);
    expect(inspection.holes[0].vertexCount).toBeGreaterThan(20);

    const resized = resizeThreeMfHoles(document, 0, [inspection.holes[0].holeId], 6, {
      axis: 2,
      planes: 20,
      minConfidence: 0.7,
    });
    expect(resized.result.changes[0]).toMatchObject({
      holeId: 0,
      newDiameterMm: 6,
    });
    expect(resized.result.changes[0].verticesMoved).toBeGreaterThan(20);
    expect(resized.result.repairs.degenerateFacesRemoved).toBe(0);

    const wrote = parseThreeMf(writeThreeMf(document, resized.meshes));
    const after = inspectThreeMfHoles(wrote, { axis: 2, planes: 20, minConfidence: 0.7 });
    expect(after.holes).toHaveLength(1);
    expect(after.holes[0].diameterMm).toBeCloseTo(6, 2);
  });

  it('英寸单位按毫米换算，目标孔径不会直接当作用户文件单位', () => {
    const washer = washerMesh(0.2, 0.5, 0.2, 40);
    const document = parseThreeMf(makeArchive(modelFor(washer, 'inch')));
    const inspection = inspectThreeMfHoles(document, { axis: 2, planes: 16, minDiameterMm: 1 });
    expect(inspection.holes[0].diameterMm).toBeCloseTo(0.4 * 25.4, 1);
    const resized = resizeThreeMfHoles(document, 0, [0], 12.7, { axis: 2, planes: 16, minDiameterMm: 1 });
    const wrote = parseThreeMf(writeThreeMf(document, resized.meshes));
    const after = inspectThreeMfHoles(wrote, { axis: 2, planes: 16, minDiameterMm: 1 });
    expect(after.holes[0].diameterMm).toBeCloseTo(12.7, 1);
  });
});
