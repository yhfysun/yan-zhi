import { describe, expect, it } from 'vitest';
import {
  computeFreeMeshStats,
  convertObjectToEditable,
  createFreeModelDocument,
  createModifier,
  evaluateFreeModel,
  extrudeMeshFace,
  fillMeshEdges,
  freeModelStats,
  insetMeshFace,
  loopCutMeshEdge,
  meshEdges,
  normalizeFreeModelDocument,
  smoothMeshVertices,
  subdivideMesh,
  updateModifier,
  weldMeshVertices,
} from './freeModelDocument';

describe('free model document', () => {
  it('提供通用、空场景和人物体块模板', () => {
    expect(createFreeModelDocument('empty').objects).toHaveLength(0);
    expect(createFreeModelDocument('general').objects[0].kind).toBe('box');
    const character = createFreeModelDocument('character');
    expect(character.objects.length).toBeGreaterThanOrEqual(8);
    expect(character.objects.map((item) => item.name)).toContain('头部');
  });

  it('保留可编辑四边面并在细分后增加拓扑', () => {
    const document = createFreeModelDocument('general');
    const evaluated = evaluateFreeModel(document)[0].mesh;
    expect(evaluated.faces.every((face) => face.length === 4)).toBe(true);
    const subdivided = subdivideMesh(evaluated, 1);
    expect(subdivided.faces.length).toBeGreaterThan(evaluated.faces.length);
    expect(subdivided.faces.every((face) => face.length === 4)).toBe(true);
  });

  it('挤出、内插和平滑继续写回可编辑网格', () => {
    const document = createFreeModelDocument('general');
    const object = document.objects[0];
    const editable = convertObjectToEditable(document, object.id).objects[0];
    const mesh = editable.mesh!;
    const extruded = insetMeshFace(extrudeMeshFace(mesh, 0, 12), 0, 4);
    expect(extruded.vertices.length).toBeGreaterThan(mesh.vertices.length);
    expect(extruded.faces.length).toBeGreaterThan(mesh.faces.length);
    const smoothed = smoothMeshVertices(extruded, [0, 1, 2], 0.4);
    expect(smoothed.vertices).toHaveLength(extruded.vertices.length);
  });

  it('支持循环切线、顶点焊接和边界封口', () => {
    const document = createFreeModelDocument('general');
    const editable = convertObjectToEditable(document, document.objects[0].id).objects[0];
    const mesh = editable.mesh!;
    const loopCut = loopCutMeshEdge(mesh, 0);
    expect(loopCut.vertices.length).toBeGreaterThan(mesh.vertices.length);
    expect(loopCut.faces.length).toBeGreaterThan(mesh.faces.length);

    const welded = weldMeshVertices(mesh, [0, 1]);
    expect(welded.vertices.length).toBe(mesh.vertices.length - 1);
    expect(welded.faces.length).toBeLessThanOrEqual(mesh.faces.length);

    const open = { vertices: mesh.vertices, faces: mesh.faces.filter((_, index) => index !== 0) };
    const boundary = new Set(['4:5', '5:6', '6:7', '4:7']);
    const edgeIndices = meshEdges(open)
      .map((edge, index) => boundary.has(`${Math.min(...edge)}:${Math.max(...edge)}`) ? index : -1)
      .filter((index) => index >= 0);
    const filled = fillMeshEdges(open, edgeIndices);
    expect(filled.faces.length).toBe(open.faces.length + 1);
  });

  it('镜像与阵列修改器进入求值结果但不破坏基础笼体', () => {
    const document = createFreeModelDocument('general');
    const object = document.objects[0];
    const withSubdivision = updateModifier(document, object.id, '', {});
    const base = freeModelStats(withSubdivision);
    const modifier = createModifier('array');
    const next = {
      ...document,
      objects: [{ ...object, modifiers: [{ ...modifier, kind: 'array' as const, axis: 'X' as const, count: 3, spacingMm: 70 }] }],
    };
    const stats = computeFreeMeshStats(evaluateFreeModel(next));
    expect(stats.faces).toBe(base.faces * 3);
    expect(stats.sizeMm[0]).toBeGreaterThan(base.sizeMm[0] * 2);
    expect(object.mesh).toBeUndefined();
  });

  it('项目文档可归一化恢复并拒绝错误格式', () => {
    const document = createFreeModelDocument('character');
    const normalized = normalizeFreeModelDocument(JSON.parse(JSON.stringify(document)));
    expect(normalized?.format).toBe('yanzhi.free-model');
    expect(normalized?.objects).toHaveLength(document.objects.length);
    expect(normalized?.objects.find((item) => item.name === '头部')?.generator?.kind).toBe('sphere');
    expect(normalized?.objects.find((item) => item.name === '左臂')?.generator?.kind).toBe('cylinder');
    expect(normalizeFreeModelDocument({ format: 'other', version: 1, objects: [] })).toBeNull();
  });
});
