import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createImportedFreeObject, freeMeshFromObject3D } from './freeModelImport';

describe('free model import', () => {
  it('把 Three 网格合并为可编辑三角网格并归一最大尺寸', () => {
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 4, 6), new THREE.MeshBasicMaterial());
    mesh.position.set(10, 20, 30);
    root.add(mesh);
    const imported = freeMeshFromObject3D(root);
    expect(imported?.vertices.length).toBe(8);
    expect(imported?.faces.length).toBe(12);
    const object = createImportedFreeObject('demo.glb', imported!);
    expect(object.kind).toBe('imported');
    expect(object.scale[0]).toBeCloseTo(20, 5);
    expect(object.positionMm[0]).toBeLessThan(0);
  });

  it('没有网格的场景返回空结果', () => {
    expect(freeMeshFromObject3D(new THREE.Group())).toBeNull();
  });
});
