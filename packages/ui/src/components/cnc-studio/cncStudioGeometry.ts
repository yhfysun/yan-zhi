import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  CNC_VASE_RADIUS_SCALE,
  placedDimensionsMm,
  type CncParams,
} from './cncStudioModel';

const MM_TO_SCENE = 0.1;

function nonIndexedClone(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  return geometry.index ? geometry.toNonIndexed() : geometry.clone();
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = parts.map(nonIndexedClone);
  const merged = mergeGeometries(normalized, false);
  for (const geometry of normalized) geometry.dispose();
  if (merged) return merged;
  const fallback = parts[0];
  for (const geometry of parts.slice(1)) geometry.dispose();
  return fallback;
}

function buildVase(params: CncParams): THREE.BufferGeometry {
  const rOut = params.widthMm / (2 * CNC_VASE_RADIUS_SCALE);
  const rIn = Math.max(2, rOut - params.wallMm);
  const h = params.heightMm;
  const wall = Math.min(params.wallMm, h * 0.4);
  const profile = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(rOut, 0),
    new THREE.Vector2(rOut, h * 0.24),
    new THREE.Vector2(rOut * 1.035, h * 0.46),
    new THREE.Vector2(rOut * 1.02, h * 0.66),
    new THREE.Vector2(rOut, h * 0.84),
    new THREE.Vector2(rOut * 1.01, h),
    new THREE.Vector2(rIn, h),
    new THREE.Vector2(rIn * 0.995, h * 0.82),
    new THREE.Vector2(rIn * 0.965, h * 0.62),
    new THREE.Vector2(rIn * 0.985, h * 0.42),
    new THREE.Vector2(rIn, h * 0.2),
    new THREE.Vector2(rIn, wall),
    new THREE.Vector2(0, wall),
  ];
  const geometry = new THREE.LatheGeometry(profile, 72);
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const radius = Math.hypot(x, z);
    if (radius < 0.01) continue;
    const theta = Math.atan2(z, x);
    const heightMix = y / Math.max(1, h);
    const ribs = params.template === 'vase'
      ? 1 + 0.045 * Math.sin(theta * 8 + heightMix * Math.PI * 2) * Math.sin(Math.PI * heightMix)
      : 1;
    position.setXYZ(i, x * ribs, y, z * ribs);
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

function box(width: number, height: number, depth: number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(Math.max(0.5, width), Math.max(0.5, height), Math.max(0.5, depth));
}

function buildOrganizer(params: CncParams): THREE.BufferGeometry {
  const w = params.widthMm;
  const d = params.depthMm;
  const h = params.heightMm;
  const wall = params.wallMm;
  const wallHeight = Math.max(0.8, h - wall);
  const parts: THREE.BufferGeometry[] = [];

  const base = box(w, wall, d);
  base.translate(0, wall / 2, 0);
  parts.push(base);

  for (const z of [-d / 2 + wall / 2, d / 2 - wall / 2]) {
    const side = box(w, wallHeight, wall);
    side.translate(0, wall + wallHeight / 2, z);
    parts.push(side);
  }
  const innerDepth = Math.max(0.8, d - wall * 2);
  for (const x of [-w / 2 + wall / 2, w / 2 - wall / 2]) {
    const side = box(wall, wallHeight, innerDepth);
    side.translate(x, wall + wallHeight / 2, 0);
    parts.push(side);
  }
  return mergeParts(parts);
}

function buildPhoneStand(params: CncParams): THREE.BufferGeometry {
  const w = params.widthMm;
  const d = params.depthMm;
  const h = params.heightMm;
  const wall = params.wallMm;
  const base = box(w, wall, d);
  base.translate(0, wall / 2, 0);

  const lipHeight = Math.max(wall * 2, h * 0.12);
  const lip = box(w, lipHeight, wall);
  lip.translate(0, wall + lipHeight / 2, -d / 2 + wall / 2);

  const tilt = 12 * Math.PI / 180;
  const supportHeight = Math.max(wall, Math.min(h - wall, (d - wall) / (Math.sin(tilt) + 0.28)));
  const support = box(w, supportHeight, wall * 1.2);
  support.rotateX(tilt);
  support.translate(
    0,
    wall + Math.cos(tilt) * supportHeight / 2,
    d / 2 - Math.sin(tilt) * supportHeight / 2 - wall * 0.6,
  );

  return mergeParts([base, lip, support]);
}

function buildBracket(params: CncParams): THREE.BufferGeometry {
  const w = params.widthMm;
  const d = params.depthMm;
  const h = params.heightMm;
  const wall = params.wallMm;
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(d, 0);
  shape.lineTo(d, wall);
  shape.lineTo(wall, wall);
  shape.lineTo(wall, h);
  shape.lineTo(0, h);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: w,
    bevelEnabled: false,
    curveSegments: 1,
    steps: 1,
  });
  geometry.rotateY(Math.PI / 2);
  return geometry;
}

function baseGeometry(params: CncParams): THREE.BufferGeometry {
  if (params.template === 'vase') return buildVase(params);
  if (params.template === 'organizer') return buildOrganizer(params);
  if (params.template === 'phone-stand') return buildPhoneStand(params);
  return buildBracket(params);
}

export function buildCncGeometry(params: CncParams): THREE.BufferGeometry {
  const geometry = baseGeometry(params);
  if (params.orientation === 'flat') geometry.rotateX(Math.PI / 2);
  else if (params.orientation === 'side') geometry.rotateZ(Math.PI / 2);

  geometry.scale(MM_TO_SCENE, MM_TO_SCENE, MM_TO_SCENE);
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;
  if (bounds) {
    const center = bounds.getCenter(new THREE.Vector3());
    geometry.translate(-center.x, -bounds.min.y, -center.z);
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

export function measureCncGeometry(geometry: THREE.BufferGeometry): {
  x: number;
  y: number;
  z: number;
  triangles: number;
} {
  geometry.computeBoundingBox();
  const size = geometry.boundingBox?.getSize(new THREE.Vector3()) ?? new THREE.Vector3();
  const triangles = geometry.index
    ? Math.floor(geometry.index.count / 3)
    : Math.floor((geometry.getAttribute('position')?.count || 0) / 3);
  return { x: size.x, y: size.y, z: size.z, triangles };
}

export function geometryVolumeCm3(geometry: THREE.BufferGeometry): number {
  const source = geometry.index ? geometry.toNonIndexed() : geometry;
  const position = source.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!position) return 0;
  let volume = 0;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i + 2 < position.count; i += 3) {
    a.fromBufferAttribute(position, i);
    b.fromBufferAttribute(position, i + 1);
    c.fromBufferAttribute(position, i + 2);
    volume += a.dot(b.cross(c)) / 6;
  }
  if (source !== geometry) source.dispose();
  return Math.abs(volume);
}

export function serializeCncAsciiStl(geometry: THREE.BufferGeometry, name = 'yanzhi-cnc-model'): string {
  const source = geometry.index ? geometry.toNonIndexed() : geometry;
  source.computeVertexNormals();
  const position = source.getAttribute('position') as THREE.BufferAttribute | undefined;
  const normal = source.getAttribute('normal') as THREE.BufferAttribute | undefined;
  if (!position || !normal) {
    if (source !== geometry) source.dispose();
    throw new Error('模型缺少可导出的三角网格');
  }
  const safeName = name.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 48) || 'yanzhi-cnc-model';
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
}

export function placedSceneDimensions(params: CncParams): [number, number, number] {
  const [x, y, z] = placedDimensionsMm(params);
  return [x * MM_TO_SCENE, y * MM_TO_SCENE, z * MM_TO_SCENE];
}
