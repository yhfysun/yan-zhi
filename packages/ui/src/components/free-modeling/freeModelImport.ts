import * as THREE from 'three';
import type { FreeModelObject, FreePolyMesh, FreeVec3 } from './freeModelDocument';

const MAX_IMPORT_VERTICES = 80000;
const MAX_IMPORT_FACES = 200000;

function coordinateKey(vertex: THREE.Vector3): string {
  return `${Math.round(vertex.x * 10000)},${Math.round(vertex.y * 10000)},${Math.round(vertex.z * 10000)}`;
}

/**
 * 把 Three 场景树合成可变形的三角网格。导入器不做重拓扑，保留真实三角面，
 * 但会合并重合顶点并以毫米尺度归一最大边，避免不同来源模型一入场就不可见。
 */
export function freeMeshFromObject3D(root: THREE.Object3D): FreePolyMesh | null {
  root.updateMatrixWorld(true);
  const vertices: FreeVec3[] = [];
  const faces: number[][] = [];
  const lookup = new Map<string, number>();
  const point = new THREE.Vector3();
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const geometry = mesh.geometry as THREE.BufferGeometry;
    const position = geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!position || vertices.length >= MAX_IMPORT_VERTICES || faces.length >= MAX_IMPORT_FACES) return;
    const index = geometry.getIndex();
    const faceCount = Math.min(
      index ? Math.floor(index.count / 3) : Math.floor(position.count / 3),
      MAX_IMPORT_FACES - faces.length,
    );
    for (let faceIndex = 0; faceIndex < faceCount; faceIndex += 1) {
      const face: number[] = [];
      for (let corner = 0; corner < 3; corner += 1) {
        const sourceIndex = index ? index.getX(faceIndex * 3 + corner) : faceIndex * 3 + corner;
        if (sourceIndex >= position.count) continue;
        point.fromBufferAttribute(position, sourceIndex).applyMatrix4(mesh.matrixWorld);
        const key = coordinateKey(point);
        let target = lookup.get(key);
        if (target === undefined) {
          if (vertices.length >= MAX_IMPORT_VERTICES) break;
          target = vertices.length;
          lookup.set(key, target);
          vertices.push([point.x, point.y, point.z]);
        }
        face.push(target);
      }
      if (face.length === 3 && new Set(face).size === 3) faces.push(face);
    }
  });
  return vertices.length && faces.length ? { vertices, faces } : null;
}

export function createImportedFreeObject(
  name: string,
  mesh: FreePolyMesh,
  color = '#6e9bd1',
): FreeModelObject {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const vertex of mesh.vertices) {
    minX = Math.min(minX, vertex[0]);
    minY = Math.min(minY, vertex[1]);
    minZ = Math.min(minZ, vertex[2]);
    maxX = Math.max(maxX, vertex[0]);
    maxY = Math.max(maxY, vertex[1]);
    maxZ = Math.max(maxZ, vertex[2]);
  }
  const maxDimension = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
  const scale = maxDimension > 1e-6 ? 120 / maxDimension : 1;
  return {
    id: `imported_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: name.replace(/\.[^.]+$/, '').slice(0, 60) || '导入模型',
    kind: 'imported',
    mesh: {
      vertices: mesh.vertices.map((vertex) => [...vertex] as FreeVec3),
      faces: mesh.faces.map((face) => face.slice()),
    },
    modifiers: [],
    positionMm: [
      -Math.round(((minX + maxX) / 2) * scale * 100) / 100,
      -Math.round(minY * scale * 100) / 100,
      -Math.round(((minZ + maxZ) / 2) * scale * 100) / 100,
    ],
    rotationDeg: [0, 0, 0],
    scale: [scale, scale, scale],
    color,
    visible: true,
  };
}

export async function importFreeModelFile(file: File): Promise<FreePolyMesh> {
  const extension = file.name.split('.').pop()?.toLowerCase() || '';
  let root: THREE.Object3D;
  if (extension === 'glb' || extension === 'gltf') {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const buffer = await file.arrayBuffer();
    const gltf = await new GLTFLoader().parseAsync(buffer, '');
    root = gltf.scene;
  } else if (extension === 'stl') {
    const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
    const geometry = new STLLoader().parse(await file.arrayBuffer());
    root = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  } else if (extension === 'obj') {
    const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
    root = new OBJLoader().parse(await file.text());
  } else {
    throw new Error('仅支持 GLB、GLTF、STL 和 OBJ 模型文件');
  }
  const mesh = freeMeshFromObject3D(root);
  if (!mesh) throw new Error('文件里没有可读取的三角网格');
  return mesh;
}
