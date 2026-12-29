import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createImportedFreeObject, freeMeshFromObject3D } from './freeModelImport';

describe('free model import', () => {
  it('把 Three 网格合并为可编辑三角网格并归一最大尺寸（含 uv 时按位置+uv 保留拆点）', () => {
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 4, 6), new THREE.MeshBasicMaterial());
    mesh.position.set(10, 20, 30);
    root.add(mesh);
    const imported = freeMeshFromObject3D(root);
    // BoxGeometry 自带 uv，位置+uv 全同的角点才焊接：24 → 20（4 个跨面角纹理兼容被合并）
    expect(imported?.vertices.length).toBe(20);
    expect(imported?.faces.length).toBe(12);
    expect(imported?.uvs).toHaveLength(20);
    const object = createImportedFreeObject('demo.glb', imported!);
    expect(object.kind).toBe('imported');
    expect(object.scale[0]).toBeCloseTo(20, 5);
    expect(object.positionMm[0]).toBeLessThan(0);
    expect(object.mesh?.uvs).toHaveLength(20);
  });

  it('无 uv 的网格仍按位置焊接去重', () => {
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array([
      0, 0, 0, 1, 0, 0, 1, 1, 0,
      0, 0, 0, 1, 1, 0, 0, 1, 0,
    ]);
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const root = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
    const imported = freeMeshFromObject3D(root);
    expect(imported?.vertices.length).toBe(4);
    expect(imported?.uvs).toBeUndefined();
  });

  it('没有网格的场景返回空结果', () => {
    expect(freeMeshFromObject3D(new THREE.Group())).toBeNull();
  });
});
