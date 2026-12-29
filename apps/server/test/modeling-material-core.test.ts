import { describe, expect, it } from 'vitest';
import {
  applyMaterialOperations,
  summarizeFreeModelMaterials,
  validateMaterialPatch,
  validateTexturePatch,
} from '../src/plugins/modeling-studio/material-core.js';

function demoDocument(): Record<string, unknown> {
  return {
    format: 'yanzhi.modeling.project',
    version: 2,
    name: '测试工程',
    parts: [],
    freeModel: {
      format: 'yanzhi.free-model',
      version: 1,
      objects: [
        { id: 'obj_box', name: '主体', kind: 'box', color: '#58a99b', mesh: { vertices: [[0, 0, 0]], faces: [[0, 0, 0]] } },
        { id: 'obj_uv', name: '皮革件', kind: 'imported', color: '#e4965d', mesh: { vertices: [[0, 0, 0], [1, 0, 0]], faces: [[0, 1, 0]], uvs: [[0, 0], [1, 0]] } },
      ],
      selectedObjectId: 'obj_box',
    },
  };
}

describe('validateMaterialPatch', () => {
  it('合法投射与纹理通过并原样返回', () => {
    const patch = validateMaterialPatch({ projection: 'box', roughness: 0.4, texture: { kind: 'noise' } }, { hasUvs: false });
    expect(patch.projection).toBe('box');
    expect(patch.roughness).toBe(0.4);
    expect(patch.texture?.kind).toBe('noise');
  });

  it('uvw 在未展 UV 的对象上被拒绝', () => {
    expect(() => validateMaterialPatch({ projection: 'uvw' }, { hasUvs: false })).toThrow(/Seam|展 UV/);
    expect(validateMaterialPatch({ projection: 'uvw' }, { hasUvs: true }).projection).toBe('uvw');
  });

  it('seams/paint 等画布能力字段被拒绝并指引人工操作', () => {
    expect(() => validateMaterialPatch({ seams: [[0, 1]] }, { hasUvs: true })).toThrow(/手工/);
    expect(() => validateMaterialPatch({ paint: { image: 'x' } }, { hasUvs: true })).toThrow(/手工/);
  });

  it('越界与格式错误报明确原因', () => {
    expect(() => validateMaterialPatch({ roughness: 4 }, { hasUvs: false })).toThrow(/roughness/);
    expect(() => validateMaterialPatch({ tile: [1] }, { hasUvs: false })).toThrow(/tile/);
    expect(() => validateMaterialPatch({ emissive: 'red' }, { hasUvs: false })).toThrow(/emissive/);
  });

  it('image 纹理必须带合法 dataURL', () => {
    expect(() => validateTexturePatch({ kind: 'image' })).toThrow(/image/);
    expect(() => validateTexturePatch({ kind: 'image', image: 'data:text/plain;base64,AAA' })).toThrow(/image/);
    expect(validateTexturePatch({ kind: 'image', image: 'data:image/png;base64,AAAA' }).image).toBeTruthy();
  });
});

describe('applyMaterialOperations', () => {
  it('按对象名设置材质并补齐默认层，不改几何', () => {
    const before = demoDocument();
    const result = applyMaterialOperations(before, [
      { object: '主体', action: 'set', material: { projection: 'cylindrical', texture: { kind: 'checker', colorA: '#FFFFFF', colorB: '#101010' } } },
    ]);
    const objects = (result.document.freeModel as { objects: Array<Record<string, unknown>> }).objects;
    const material = objects[0].material as Record<string, unknown>;
    expect(material.projection).toBe('cylindrical');
    expect(material.roughness).toBe(0.56);
    expect((material.texture as Record<string, unknown>).kind).toBe('checker');
    expect((material.texture as Record<string, unknown>).colorA).toBe('#ffffff');
    expect((material.texture as Record<string, unknown>).scale).toBe(4);
    // 原文档不被修改
    expect((before.freeModel as { objects: Array<{ material?: unknown }> }).objects[0].material).toBeUndefined();
    expect(objects[0].mesh).toEqual((demoDocument().freeModel as { objects: Array<{ mesh: unknown }> }).objects[0].mesh);
    expect(result.applied[0].textureKind).toBe('checker');
  });

  it('二次 set 增量合并已有材质与纹理', () => {
    const once = applyMaterialOperations(demoDocument(), [
      { object: '主体', action: 'set', material: { roughness: 0.2, texture: { kind: 'noise', seed: 42 } } },
    ]);
    const twice = applyMaterialOperations(once.document, [
      { object: '主体', action: 'set', material: { texture: { kind: 'noise', colorA: '#112233' } } },
    ]);
    const material = ((twice.document.freeModel as { objects: Array<Record<string, unknown>> }).objects[0]).material as Record<string, unknown>;
    expect(material.roughness).toBe(0.2);
    expect((material.texture as Record<string, unknown>).seed).toBe(42);
    expect((material.texture as Record<string, unknown>).colorA).toBe('#112233');
  });

  it('对象找不到时报错并列出可用名', () => {
    expect(() => applyMaterialOperations(demoDocument(), [{ object: '不存在', action: 'set', material: { roughness: 0.5 } }]))
      .toThrow(/主体/);
  });

  it('remove 清空材质；texture:null 只清纹理', () => {
    const withMat = applyMaterialOperations(demoDocument(), [
      { object: '主体', action: 'set', material: { projection: 'planar', texture: { kind: 'brick' } } },
    ]).document;
    const removed = applyMaterialOperations(withMat, [{ object: '主体', action: 'remove' }]);
    expect(((removed.document.freeModel as { objects: Array<Record<string, unknown>> }).objects[0]).material).toBeUndefined();
    const texCleared = applyMaterialOperations(withMat, [{ object: '主体', action: 'set', material: { texture: null } }]);
    const material = ((texCleared.document.freeModel as { objects: Array<Record<string, unknown>> }).objects[0]).material as Record<string, unknown>;
    expect(material.projection).toBe('planar');
    expect(material.texture).toBeUndefined();
  });

  it('未展 UV 的对象请求 uvw 会被拒绝', () => {
    expect(() => applyMaterialOperations(demoDocument(), [
      { object: '主体', action: 'set', material: { projection: 'uvw' } },
    ])).toThrow(/展 UV/);
    expect(() => applyMaterialOperations(demoDocument(), [
      { object: '皮革件', action: 'set', material: { projection: 'uvw' } },
    ])).not.toThrow();
  });
});

describe('summarizeFreeModelMaterials', () => {
  it('给出对象 id/name/hasUvs/材质摘要', () => {
    const doc = applyMaterialOperations(demoDocument(), [
      { object: '皮革件', action: 'set', material: { projection: 'uvw', texture: { kind: 'image', image: 'data:image/png;base64,AAAA' } } },
    ]).document;
    const rows = summarizeFreeModelMaterials(doc);
    expect(rows).toHaveLength(2);
    const leather = rows.find((row) => row.name === '皮革件');
    expect(leather?.hasUvs).toBe(true);
    expect((leather?.material as Record<string, unknown>).projection).toBe('uvw');
    expect((leather?.material as Record<string, unknown>).textureKind).toBe('image');
    const plain = rows.find((row) => row.name === '主体');
    expect(plain?.material).toBeNull();
    expect(plain?.hasUvs).toBe(false);
  });
});
