import * as THREE from 'three';
import { evaluateFreeModel, meshToTriangles } from './freeModelDocument';
import type { FreeModelDocument } from './freeModelDocument';
import { buildRenderGeometry, createObjectThreeMaterial } from './freeModelTexture';

/**
 * 自由建模统一在毫米坐标中导出。对象旋转、缩放和镜像修改器都在这里求值，
 * STL 与打印检查使用同一份三角网格，避免“视口看起来对、导出却是另一份”。
 */
export function buildFreeModelWorldGeometry(document: FreeModelDocument): THREE.BufferGeometry {
  const positions: number[] = [];
  for (const evaluated of evaluateFreeModel(document)) {
    const { object, mesh } = evaluated;
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(...object.positionMm),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(
        THREE.MathUtils.degToRad(object.rotationDeg[0]),
        THREE.MathUtils.degToRad(object.rotationDeg[1]),
        THREE.MathUtils.degToRad(object.rotationDeg[2]),
        'XYZ',
      )),
      new THREE.Vector3(...object.scale),
    );
    for (const triangle of meshToTriangles(mesh)) {
      for (const vertexIndex of triangle) {
        const vertex = mesh.vertices[vertexIndex];
        if (!vertex) continue;
        const point = new THREE.Vector3(vertex[0], vertex[1], vertex[2]).applyMatrix4(matrix);
        positions.push(point.x, point.y, point.z);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

export function freeModelWorldBounds(document: FreeModelDocument): {
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
  triangles: number;
} | null {
  const geometry = buildFreeModelWorldGeometry(document);
  const box = geometry.boundingBox;
  const position = geometry.getAttribute('position');
  const result = box && !box.isEmpty()
    ? {
        min: [box.min.x, box.min.y, box.min.z] as [number, number, number],
        max: [box.max.x, box.max.y, box.max.z] as [number, number, number],
        size: [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z] as [number, number, number],
        triangles: Math.floor((position?.count || 0) / 3),
      }
    : null;
  geometry.dispose();
  return result;
}

export function serializeFreeModelAsciiStl(document: FreeModelDocument, name = 'yanzhi-free-model'): string {
  const geometry = buildFreeModelWorldGeometry(document);
  try {
    const source = geometry.index ? geometry.toNonIndexed() : geometry;
    source.computeVertexNormals();
    const position = source.getAttribute('position') as THREE.BufferAttribute | undefined;
    const normal = source.getAttribute('normal') as THREE.BufferAttribute | undefined;
    if (!position || !normal || position.count < 3) {
      throw new Error('自由建模场景中还没有可导出的三角面');
    }
    const safeName = name.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 48) || 'yanzhi-free-model';
    const lines: string[] = [`solid ${safeName}`];
    for (let i = 0; i + 2 < position.count; i += 3) {
      lines.push(
        `  facet normal ${normal.getX(i).toFixed(6)} ${normal.getY(i).toFixed(6)} ${normal.getZ(i).toFixed(6)}`,
        '    outer loop',
        `      vertex ${position.getX(i).toFixed(4)} ${position.getY(i).toFixed(4)} ${position.getZ(i).toFixed(4)}`,
        `      vertex ${position.getX(i + 1).toFixed(4)} ${position.getY(i + 1).toFixed(4)} ${position.getZ(i + 1).toFixed(4)}`,
        `      vertex ${position.getX(i + 2).toFixed(4)} ${position.getY(i + 2).toFixed(4)} ${position.getZ(i + 2).toFixed(4)}`,
        '    endloop',
        '  endfacet',
      );
    }
    lines.push(`endsolid ${safeName}`, '');
    if (source !== geometry) source.dispose();
    return lines.join('\n');
  } finally {
    geometry.dispose();
  }
}

/**
 * 带贴图导出 GLB。复用视口同一套几何/材质工厂，展 UV 或投射纹理会写进
 * glTF 的 baseColorTexture，保证“所见即所导”。
 */
export async function serializeFreeModelGlb(document: FreeModelDocument): Promise<ArrayBuffer> {
  const evaluated = evaluateFreeModel(document);
  if (!evaluated.length) throw new Error('场景里没有可导出的可见对象');
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const scene = new THREE.Scene();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  for (const { object, mesh } of evaluated) {
    const { geometry } = buildRenderGeometry(object, mesh, 1);
    const material = createObjectThreeMaterial(object);
    const node = new THREE.Mesh(geometry, material);
    node.name = object.name;
    node.position.set(...object.positionMm);
    node.rotation.set(
      THREE.MathUtils.degToRad(object.rotationDeg[0]),
      THREE.MathUtils.degToRad(object.rotationDeg[1]),
      THREE.MathUtils.degToRad(object.rotationDeg[2]),
    );
    node.scale.set(...object.scale);
    scene.add(node);
    geometries.push(geometry);
    materials.push(material);
  }
  const exporter = new GLTFExporter();
  try {
    const result = await exporter.parseAsync(scene, { binary: true, onlyVisible: true });
    return result instanceof ArrayBuffer
      ? result
      : (new TextEncoder().encode(JSON.stringify(result)) as Uint8Array).buffer as ArrayBuffer;
  } finally {
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) {
      const standard = material as THREE.MeshStandardMaterial;
      standard.map?.dispose();
      material.dispose();
    }
  }
}
