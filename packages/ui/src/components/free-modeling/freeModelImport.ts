import * as THREE from 'three';
import {
  createDefaultFreeMaterial,
  type FreeModelMaterial,
  type FreeModelObject,
  type FreePolyMesh,
  type FreeVec3,
} from './freeModelDocument';

const MAX_IMPORT_VERTICES = 80000;
const MAX_IMPORT_FACES = 200000;

function coordinateKey(vertex: THREE.Vector3): string {
  return `${Math.round(vertex.x * 10000)},${Math.round(vertex.y * 10000)},${Math.round(vertex.z * 10000)}`;
}

/**
 * 把 Three 场景树合成可变形的三角网格。导入器不做重拓扑，保留真实三角面，
 * 但会合并重合顶点并以毫米尺度归一最大边，避免不同来源模型一入场就不可见。
 * 焊接键包含 uv，几何带 uv 时保留到 mesh.uvs，供 UVW 投射与笔迹绘制直接复用。
 */
export function freeMeshFromObject3D(root: THREE.Object3D): FreePolyMesh | null {
  root.updateMatrixWorld(true);
  const vertices: FreeVec3[] = [];
  const faces: number[][] = [];
  const uvs: [number, number][] = [];
  let sawUv = false;
  const lookup = new Map<string, number>();
  const point = new THREE.Vector3();
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const geometry = mesh.geometry as THREE.BufferGeometry;
    const position = geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!position || vertices.length >= MAX_IMPORT_VERTICES || faces.length >= MAX_IMPORT_FACES) return;
    const uvAttr = geometry.getAttribute('uv') as THREE.BufferAttribute | undefined;
    if (uvAttr) sawUv = true;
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
        const hasUv = Boolean(uvAttr);
        const uv: [number, number] = uvAttr
          ? [uvAttr.getX(sourceIndex), uvAttr.getY(sourceIndex)]
          : [0, 0];
        const uvKey = hasUv ? `|${Math.round(uv[0] * 1000)},${Math.round(uv[1] * 1000)}` : '';
        const key = coordinateKey(point) + uvKey;
        let target = lookup.get(key);
        if (target === undefined) {
          if (vertices.length >= MAX_IMPORT_VERTICES) break;
          target = vertices.length;
          lookup.set(key, target);
          vertices.push([point.x, point.y, point.z]);
          uvs.push(uv);
        }
        face.push(target);
      }
      if (face.length === 3 && new Set(face).size === 3) faces.push(face);
    }
  });
  if (!vertices.length || !faces.length) return null;
  const mesh: FreePolyMesh = { vertices, faces };
  if (sawUv && uvs.length === vertices.length) {
    mesh.uvs = uvs;
  }
  return mesh;
}

function textureToDataUrl(texture: THREE.Texture | null | undefined): string | null {
  const image = texture?.image as (HTMLImageElement | HTMLCanvasElement | ImageBitmap) | null;
  if (!image) return null;
  let width = 0;
  let height = 0;
  if (image instanceof HTMLImageElement) {
    width = image.naturalWidth;
    height = image.naturalHeight;
  } else {
    width = image.width;
    height = image.height;
  }
  if (!width || !height) return null;
  const size = Math.min(1024, Math.max(256, 2 ** Math.round(Math.log2(Math.max(width, height)))));
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  try {
    ctx.drawImage(image as CanvasImageSource, 0, 0, size, size);
  } catch {
    return null;
  }
  const dataUrl = canvas.toDataURL('image/png');
  return dataUrl.length <= 4_000_000 ? dataUrl : null;
}

interface ImportedMaterialInfo {
  textureUrl: string | null;
  color: string;
  material?: FreeModelMaterial;
}

/** 仅当所有带面网格共享同一张 baseColor 贴图时提取为图像纹理，否则退回投射。 */
function collectMaterialInfo(root: THREE.Object3D): ImportedMaterialInfo | null {
  // 用对象持有：闭包内的赋值在 traverse 返回后仍能被 TS 视为完整联合类型
  const acc: {
    dominant: THREE.MeshStandardMaterial | null;
    textureUrl: string | null;
  } = { dominant: null, textureUrl: null };
  let dominantTriangles = 0;
  const textureKeys = new Set<string>();
  let textureMismatch = false;
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const material = mesh.material as THREE.MeshStandardMaterial | THREE.MeshBasicMaterial | undefined;
    if (!material) return;
    const position = mesh.geometry.getAttribute('position');
    const triangles = position ? Math.floor(position.count / 3) : 0;
    if (triangles <= 0) return;
    if (triangles > dominantTriangles) {
      dominantTriangles = triangles;
      acc.dominant = (material as THREE.MeshStandardMaterial).isMeshStandardMaterial
        ? material as THREE.MeshStandardMaterial
        : null;
    }
    const map = (material as THREE.MeshStandardMaterial).map;
    if (map?.image) {
      const key = String(map.source?.uuid ?? (map.image as { src?: string })?.src ?? '');
      if (textureKeys.size && !textureKeys.has(key)) textureMismatch = true;
      textureKeys.add(key);
      if (!textureMismatch && !acc.textureUrl) acc.textureUrl = textureToDataUrl(map);
    }
  });
  const standard = acc.dominant;
  if (!standard && !acc.textureUrl) return null;
  const info: ImportedMaterialInfo = {
    textureUrl: textureMismatch ? null : acc.textureUrl,
    color: standard
      ? `#${standard.color.getHexString()}`
      : '#6e9bd1',
  };
  if (info.textureUrl) {
    const material = createDefaultFreeMaterial();
    material.projection = 'uvw';
    material.texture = {
      kind: 'image',
      image: info.textureUrl,
      colorA: '#ffffff',
      colorB: '#808080',
      scale: 1,
      softness: 0,
      seed: 0,
      direction: 'u',
    };
    if (standard) {
      material.roughness = Math.min(1, Math.max(0.02, standard.roughness ?? 0.56));
      material.metalness = Math.min(1, Math.max(0, standard.metalness ?? 0.06));
      if (standard.transparent) material.opacity = Math.min(1, Math.max(0.04, standard.opacity ?? 1));
    }
    info.material = material;
  }
  return info;
}

export interface ImportedFreeModel {
  mesh: FreePolyMesh;
  material?: FreeModelMaterial;
  color?: string;
}

export function createImportedFreeObject(
  name: string,
  mesh: FreePolyMesh,
  color = '#6e9bd1',
  material?: FreeModelMaterial,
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
  const object: FreeModelObject = {
    id: `imported_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: name.replace(/\.[^.]+$/, '').slice(0, 60) || '导入模型',
    kind: 'imported',
    mesh: {
      vertices: mesh.vertices.map((vertex) => [...vertex] as FreeVec3),
      faces: mesh.faces.map((face) => face.slice()),
      ...(mesh.uvs ? { uvs: mesh.uvs.map((uv) => [...uv] as [number, number]) } : {}),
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
  if (material) {
    object.material = mesh.uvs?.length ? material : { ...material, projection: 'box' };
  }
  return object;
}

export async function importFreeModelFile(file: File): Promise<ImportedFreeModel> {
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
  const info = extension === 'glb' || extension === 'gltf' ? collectMaterialInfo(root) : null;
  return {
    mesh,
    ...(info?.material ? { material: info.material } : {}),
    ...(info?.color ? { color: info.color } : {}),
  };
}
