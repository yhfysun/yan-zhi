import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';

export const QUALITY_BEDROOM_ROOM_ID = 'master';
export const QUALITY_BEDROOM_FLOOR_ID = 'floor2';
export const QUALITY_BEDROOM_FOV = 58;

export interface QualityRectMm {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface QualityRectM {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  width: number;
  depth: number;
  centerX: number;
  centerZ: number;
}

export interface QualityOpeningM {
  startX: number;
  endX: number;
  sillM: number;
  lintelM: number;
}

export type QualityRoomSide = 'north' | 'south' | 'east' | 'west';

export interface QualityRoomOpening {
  id: string;
  side: QualityRoomSide;
  kind: 'door' | 'window' | 'opening';
  start: number;
  end: number;
  sillM: number;
  lintelM: number;
}

export interface QualityBedroomMaterials {
  floor: THREE.Material;
  wall: THREE.Material;
  ceiling: THREE.Material;
  trim: THREE.Material;
  oak: THREE.Material;
  stone: THREE.Material;
  metal: THREE.Material;
  glass: THREE.Material;
  rug: THREE.Material;
  curtainSheer: THREE.Material;
  curtainHeavy: THREE.Material;
  benchFabric: THREE.Material;
  lampShade: THREE.Material;
  recessedLight: THREE.Material;
  artWarm: THREE.Material;
  artCool: THREE.Material;
  vase: THREE.Material;
  windowSky: THREE.Material;
  windowGarden: THREE.Material;
}

export interface QualityBedAnchor {
  x: number;
  z: number;
  width: number;
  depth: number;
  rotation: number;
}

export interface QualityBedroomCamera {
  target: [number, number, number];
  yaw: number;
  pitch: number;
  radius: number;
}

export interface QualityOrbitLimits {
  yawMin: number;
  yawMax: number;
  pitchMin: number;
  pitchMax: number;
  radiusMin: number;
  radiusMax: number;
}

export interface QualityHorizontalOpeningSource {
  center: number;
  width: number;
  sillHeight?: number;
  lintelHeight?: number;
}

export interface QualityHorizontalWallSource {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export function rectangularBoundsMm(
  polygon: ReadonlyArray<readonly [number, number]> | ReadonlyArray<ReadonlyArray<number>>,
): QualityRectMm | null {
  if (!polygon.length) return null;
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const point of polygon) {
    const x = Number(point[0]);
    const y = Number(point[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return maxX > minX && maxY > minY ? { minX, maxX, minY, maxY } : null;
}

export function openingSpanMm(
  wall: QualityHorizontalWallSource,
  opening: QualityHorizontalOpeningSource,
): QualityRectMm | null {
  if (Math.abs(wall.y2 - wall.y1) > 1) return null;
  const ascending = wall.x2 >= wall.x1;
  const center = ascending ? wall.x1 + opening.center : wall.x1 - opening.center;
  return {
    minX: center - opening.width / 2,
    maxX: center + opening.width / 2,
    minY: opening.sillHeight ?? 0,
    maxY: opening.lintelHeight ?? opening.sillHeight ?? 0,
  };
}

export function qualityRectFromGeo(
  rect: QualityRectMm,
  toSceneX: (mm: number) => number,
  toSceneZ: (mm: number) => number,
): QualityRectM {
  const minX = toSceneX(rect.minX);
  const maxX = toSceneX(rect.maxX);
  const minZ = toSceneZ(rect.minY);
  const maxZ = toSceneZ(rect.maxY);
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    width: maxX - minX,
    depth: maxZ - minZ,
    centerX: (minX + maxX) / 2,
    centerZ: (minZ + maxZ) / 2,
  };
}

export function qualityOpeningFromGeo(
  span: QualityRectMm | null,
  toSceneX: (mm: number) => number,
): QualityOpeningM | undefined {
  if (!span) return undefined;
  return {
    startX: toSceneX(span.minX),
    endX: toSceneX(span.maxX),
    sillM: span.minY / 1000,
    lintelM: span.maxY / 1000,
  };
}

export function qualityBedroomCamera(rect: QualityRectM, floorY: number): QualityBedroomCamera {
  const targetX = rect.centerX - 0.45;
  const targetY = floorY + 1.08;
  const targetZ = rect.centerZ + 0.82;
  const desiredX = rect.centerX + 1.42;
  const desiredY = floorY + 1.67;
  const desiredZ = rect.centerZ - 1.52;
  const dx = desiredX - targetX;
  const dy = desiredY - targetY;
  const dz = desiredZ - targetZ;
  return {
    target: [targetX, targetY, targetZ],
    yaw: Math.atan2(dx, dz),
    pitch: Math.asin(dy / Math.hypot(dx, dy, dz)),
    radius: Math.hypot(dx, dy, dz),
  };
}

export function qualityOrbitLimits(camera: QualityBedroomCamera): QualityOrbitLimits {
  return {
    yawMin: camera.yaw - 0.3,
    yawMax: camera.yaw + 0.3,
    pitchMin: Math.max(0.04, camera.pitch - 0.1),
    pitchMax: Math.min(0.34, camera.pitch + 0.12),
    radiusMin: Math.max(2.1, camera.radius - 0.35),
    radiusMax: Math.min(2.95, camera.radius + 0.35),
  };
}

function addBox(
  parent: THREE.Object3D,
  size: [number, number, number],
  position: [number, number, number],
  material: THREE.Material,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function addRoundedBox(
  parent: THREE.Object3D,
  size: [number, number, number],
  radius: number,
  position: [number, number, number],
  material: THREE.Material,
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new RoundedBoxGeometry(
      Math.max(size[0], 0.01),
      Math.max(size[1], 0.01),
      Math.max(size[2], 0.01),
      4,
      Math.min(radius, Math.min(size[0], size[1], size[2]) / 2.2),
    ),
    material,
  );
  mesh.position.set(...position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function addCylinder(
  parent: THREE.Object3D,
  radiusTop: number,
  radiusBottom: number,
  height: number,
  position: [number, number, number],
  material: THREE.Material,
  segments = 32,
  openEnded = false,
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments, 1, openEnded),
    material,
  );
  mesh.position.set(...position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function curtainPanel(
  width: number,
  height: number,
  pleats: number,
  depth: number,
  material: THREE.Material,
): THREE.Mesh {
  const geometry = new THREE.PlaneGeometry(width, height, 32, 1);
  const position = geometry.attributes.position;
  for (let index = 0; index < position.count; index += 1) {
    const x = position.getX(index);
    const phase = (x / width + 0.5) * Math.PI * 2 * pleats;
    position.setZ(index, Math.sin(phase) * depth);
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function windowWallSegments(
  parent: THREE.Object3D,
  rect: QualityRectM,
  floorY: number,
  wallHeight: number,
  wallThickness: number,
  material: THREE.Material,
  opening?: QualityOpeningM,
): void {
  const z = rect.maxZ + wallThickness / 2;
  if (!opening) {
    addBox(parent, [rect.width + wallThickness * 2, wallHeight, wallThickness], [rect.centerX, floorY + wallHeight / 2, z], material);
    return;
  }
  const start = Math.max(rect.minX, Math.min(rect.maxX, opening.startX));
  const end = Math.max(start, Math.min(rect.maxX, opening.endX));
  const leftWidth = Math.max(0, start - rect.minX);
  const rightWidth = Math.max(0, rect.maxX - end);
  if (leftWidth > 0.001) {
    addBox(parent, [leftWidth, wallHeight, wallThickness], [rect.minX + leftWidth / 2, floorY + wallHeight / 2, z], material);
  }
  if (rightWidth > 0.001) {
    addBox(parent, [rightWidth, wallHeight, wallThickness], [end + rightWidth / 2, floorY + wallHeight / 2, z], material);
  }
  const openingWidth = end - start;
  const sill = Math.max(0, Math.min(wallHeight, opening.sillM));
  const lintel = Math.max(sill, Math.min(wallHeight, opening.lintelM));
  if (sill > 0.001) {
    addBox(parent, [openingWidth, sill, wallThickness], [(start + end) / 2, floorY + sill / 2, z], material);
  }
  if (wallHeight - lintel > 0.001) {
    addBox(parent, [openingWidth, wallHeight - lintel, wallThickness], [(start + end) / 2, floorY + lintel + (wallHeight - lintel) / 2, z], material);
  }
}

function doorWallSegments(
  parent: THREE.Object3D,
  rect: QualityRectM,
  floorY: number,
  wallHeight: number,
  wallThickness: number,
  material: THREE.Material,
  opening?: QualityOpeningM,
): void {
  const z = rect.minZ - wallThickness / 2;
  if (!opening) {
    addBox(parent, [rect.width + wallThickness * 2, wallHeight, wallThickness], [rect.centerX, floorY + wallHeight / 2, z], material);
    return;
  }
  const start = Math.max(rect.minX, Math.min(rect.maxX, opening.startX));
  const end = Math.max(start, Math.min(rect.maxX, opening.endX));
  const leftWidth = Math.max(0, start - rect.minX);
  const rightWidth = Math.max(0, rect.maxX - end);
  if (leftWidth > 0.001) {
    addBox(parent, [leftWidth, wallHeight, wallThickness], [rect.minX + leftWidth / 2, floorY + wallHeight / 2, z], material);
  }
  if (rightWidth > 0.001) {
    addBox(parent, [rightWidth, wallHeight, wallThickness], [end + rightWidth / 2, floorY + wallHeight / 2, z], material);
  }
  const doorHeight = Math.max(0, Math.min(wallHeight, opening.lintelM));
  if (wallHeight - doorHeight > 0.001) {
    addBox(parent, [end - start, wallHeight - doorHeight, wallThickness], [(start + end) / 2, floorY + doorHeight + (wallHeight - doorHeight) / 2, z], material);
  }
}

export function buildQualityBedroomShell(input: {
  rect: QualityRectM;
  floorY: number;
  wallHeight: number;
  window?: QualityOpeningM;
  door?: QualityOpeningM;
  materials: QualityBedroomMaterials;
}): THREE.Group {
  const { rect, floorY, wallHeight, window: windowOpening, door: doorOpening, materials } = input;
  const group = new THREE.Group();
  group.name = 'quality-master-bedroom-shell';
  const wallThickness = 0.12;
  const ceilingBottom = floorY + wallHeight - 0.05;

  addBox(group, [rect.width + 0.04, 0.02, rect.depth + 0.04], [rect.centerX, floorY - 0.01, rect.centerZ], materials.floor);
  addBox(group, [rect.width + wallThickness * 2, 0.05, rect.depth + wallThickness * 2], [rect.centerX, ceilingBottom + 0.025, rect.centerZ], materials.ceiling);

  addBox(group, [wallThickness, wallHeight, rect.depth + wallThickness * 2], [rect.minX - wallThickness / 2, floorY + wallHeight / 2, rect.centerZ], materials.wall);
  addBox(group, [wallThickness, wallHeight, rect.depth + wallThickness * 2], [rect.maxX + wallThickness / 2, floorY + wallHeight / 2, rect.centerZ], materials.wall);
  windowWallSegments(group, rect, floorY, wallHeight, wallThickness, materials.wall, windowOpening);
  doorWallSegments(group, rect, floorY, wallHeight, wallThickness, materials.wall, doorOpening);

  const skirtingHeight = 0.11;
  const skirtingDepth = 0.028;
  addBox(group, [skirtingDepth, skirtingHeight, rect.depth], [rect.minX + skirtingDepth / 2, floorY + skirtingHeight / 2, rect.centerZ], materials.trim);
  addBox(group, [skirtingDepth, skirtingHeight, rect.depth], [rect.maxX - skirtingDepth / 2, floorY + skirtingHeight / 2, rect.centerZ], materials.trim);
  addBox(group, [rect.width, skirtingHeight, skirtingDepth], [rect.centerX, floorY + skirtingHeight / 2, rect.maxZ - skirtingDepth / 2], materials.trim);
  if (doorOpening) {
    const doorStart = Math.max(rect.minX, doorOpening.startX);
    const doorEnd = Math.min(rect.maxX, doorOpening.endX);
    const left = Math.max(0, doorStart - rect.minX);
    const right = Math.max(0, rect.maxX - doorEnd);
    if (left > 0.001) {
      addBox(group, [left, skirtingHeight, skirtingDepth], [rect.minX + left / 2, floorY + skirtingHeight / 2, rect.minZ + skirtingDepth / 2], materials.trim);
    }
    if (right > 0.001) {
      addBox(group, [right, skirtingHeight, skirtingDepth], [doorEnd + right / 2, floorY + skirtingHeight / 2, rect.minZ + skirtingDepth / 2], materials.trim);
    }
  } else {
    addBox(group, [rect.width, skirtingHeight, skirtingDepth], [rect.centerX, floorY + skirtingHeight / 2, rect.minZ + skirtingDepth / 2], materials.trim);
  }

  if (windowOpening) {
    const windowWidth = windowOpening.endX - windowOpening.startX;
    const windowHeight = windowOpening.lintelM - windowOpening.sillM;
    const windowCenterX = (windowOpening.startX + windowOpening.endX) / 2;
    const windowCenterY = floorY + windowOpening.sillM + windowHeight / 2;
    const backdropZ = rect.maxZ + 0.96;
    addBox(group, [Math.max(3.2, windowWidth + 1.2), wallHeight + 1.2, 0.02], [windowCenterX, floorY + wallHeight * 0.58, backdropZ], materials.windowSky);
    addBox(group, [Math.max(3.2, windowWidth + 1.2), 0.92, 0.025], [windowCenterX, floorY + 0.3, backdropZ - 0.015], materials.windowGarden);
    const glassZ = rect.maxZ + 0.004;
    addBox(group, [windowWidth - 0.08, windowHeight - 0.08, 0.012], [windowCenterX, windowCenterY, glassZ], materials.glass);
    const frameDepth = 0.055;
    const frameSize = 0.05;
    const frameZ = rect.maxZ - 0.025;
    addBox(group, [windowWidth, frameSize, frameDepth], [windowCenterX, floorY + windowOpening.sillM + frameSize / 2, frameZ], materials.metal);
    addBox(group, [windowWidth, frameSize, frameDepth], [windowCenterX, floorY + windowOpening.lintelM - frameSize / 2, frameZ], materials.metal);
    addBox(group, [frameSize, windowHeight, frameDepth], [windowOpening.startX + frameSize / 2, windowCenterY, frameZ], materials.metal);
    addBox(group, [frameSize, windowHeight, frameDepth], [windowOpening.endX - frameSize / 2, windowCenterY, frameZ], materials.metal);
    addBox(group, [frameSize * 0.72, windowHeight - frameSize, frameDepth * 0.82], [windowCenterX, windowCenterY, frameZ], materials.metal);
    addBox(group, [windowWidth + 0.18, 0.045, 0.19], [windowCenterX, floorY + windowOpening.sillM - 0.022, rect.maxZ - 0.045], materials.stone);

    const curtainZ = rect.maxZ - 0.15;
    const rodY = floorY + wallHeight - 0.18;
    const rod = addCylinder(group, 0.012, 0.012, windowWidth + 0.62, [windowCenterX, rodY, curtainZ], materials.metal, 20);
    rod.rotation.z = Math.PI / 2;
    const curtainTop = rodY - 0.025;
    const curtainHeight = Math.max(1.2, curtainTop - floorY - 0.045);
    const curtainY = floorY + 0.045 + curtainHeight / 2;
    const sheer = curtainPanel(windowWidth - 0.02, curtainHeight, 7, 0.018, materials.curtainSheer);
    sheer.position.set(windowCenterX, curtainY, curtainZ - 0.005);
    group.add(sheer);
    const heavyWidth = Math.min(0.46, Math.max(0.34, windowWidth * 0.24));
    const leftHeavy = curtainPanel(heavyWidth, curtainHeight, 4, 0.035, materials.curtainHeavy);
    leftHeavy.position.set(windowOpening.startX - heavyWidth * 0.38, curtainY, curtainZ + 0.008);
    group.add(leftHeavy);
    const rightHeavy = curtainPanel(heavyWidth, curtainHeight, 4, 0.035, materials.curtainHeavy);
    rightHeavy.position.set(windowOpening.endX + heavyWidth * 0.38, curtainY, curtainZ + 0.008);
    group.add(rightHeavy);
  }

  if (doorOpening) {
    const doorStart = Math.max(rect.minX, doorOpening.startX);
    const doorEnd = Math.min(rect.maxX, doorOpening.endX);
    const doorWidth = Math.max(0.1, doorEnd - doorStart);
    const doorCenter = (doorStart + doorEnd) / 2;
    const doorHeight = Math.min(wallHeight - 0.02, Math.max(1.8, doorOpening.lintelM));
    const doorZ = rect.minZ + 0.018;
    addBox(group, [doorWidth - 0.07, doorHeight - 0.05, 0.042], [doorCenter, floorY + (doorHeight - 0.05) / 2, doorZ], materials.oak);
    const casingWidth = 0.065;
    const casingDepth = 0.09;
    addBox(group, [casingWidth, doorHeight + casingWidth, casingDepth], [doorStart - casingWidth / 2, floorY + (doorHeight + casingWidth) / 2, rect.minZ + 0.025], materials.trim);
    addBox(group, [casingWidth, doorHeight + casingWidth, casingDepth], [doorEnd + casingWidth / 2, floorY + (doorHeight + casingWidth) / 2, rect.minZ + 0.025], materials.trim);
    addBox(group, [doorWidth + casingWidth * 2, casingWidth, casingDepth], [doorCenter, floorY + doorHeight + casingWidth / 2, rect.minZ + 0.025], materials.trim);
    const handle = addCylinder(group, 0.018, 0.018, 0.11, [doorEnd - 0.14, floorY + 1.02, doorZ + 0.05], materials.metal, 20);
    handle.rotation.x = Math.PI / 2;
  }

  const spotY = ceilingBottom - 0.012;
  const spotPositions: Array<[number, number]> = [
    [rect.centerX - rect.width * 0.25, rect.centerZ - rect.depth * 0.22],
    [rect.centerX + rect.width * 0.25, rect.centerZ - rect.depth * 0.22],
    [rect.centerX - rect.width * 0.25, rect.centerZ + rect.depth * 0.22],
    [rect.centerX + rect.width * 0.25, rect.centerZ + rect.depth * 0.22],
  ];
  for (const [x, z] of spotPositions) {
    addCylinder(group, 0.055, 0.055, 0.018, [x, spotY, z], materials.recessedLight, 24);
  }

  const artX = rect.minX + 0.022;
  const frameDepth = 0.038;
  const artItems: Array<{ z: number; width: number; height: number; material: THREE.Material }> = [
    { z: rect.centerZ + 0.26, width: 0.5, height: 0.72, material: materials.artWarm },
    { z: rect.centerZ + 0.9, width: 0.42, height: 0.58, material: materials.artCool },
  ];
  for (const item of artItems) {
    addBox(group, [frameDepth, item.height, item.width], [artX, floorY + 1.52, item.z], materials.oak);
    addBox(group, [0.014, item.height - 0.09, item.width - 0.09], [artX + frameDepth / 2 + 0.008, floorY + 1.52, item.z], item.material);
  }

  return group;
}

function sideAxisRange(rect: QualityRectM, side: QualityRoomSide): [number, number] {
  return side === 'north' || side === 'south'
    ? [rect.minX, rect.maxX]
    : [rect.minZ, rect.maxZ];
}

function addSideWallBlock(
  parent: THREE.Object3D,
  rect: QualityRectM,
  floorY: number,
  wallThickness: number,
  side: QualityRoomSide,
  start: number,
  end: number,
  bottomM: number,
  topM: number,
  material: THREE.Material,
  faceOffset = 0,
): THREE.Mesh | null {
  const length = end - start;
  const height = topM - bottomM;
  if (length <= 0.001 || height <= 0.001) return null;
  const center = (start + end) / 2;
  const y = floorY + bottomM + height / 2;
  if (side === 'north' || side === 'south') {
    const z = side === 'north'
      ? rect.maxZ + wallThickness / 2 + faceOffset
      : rect.minZ - wallThickness / 2 - faceOffset;
    return addBox(parent, [length, height, wallThickness], [center, y, z], material);
  }
  const x = side === 'east'
    ? rect.maxX + wallThickness / 2 + faceOffset
    : rect.minX - wallThickness / 2 - faceOffset;
  return addBox(parent, [wallThickness, height, length], [x, y, center], material);
}

function addSideFaceBlock(
  parent: THREE.Object3D,
  rect: QualityRectM,
  floorY: number,
  side: QualityRoomSide,
  start: number,
  end: number,
  bottomM: number,
  topM: number,
  depth: number,
  inset: number,
  material: THREE.Material,
): THREE.Mesh | null {
  const length = end - start;
  const height = topM - bottomM;
  if (length <= 0.001 || height <= 0.001) return null;
  const center = (start + end) / 2;
  const y = floorY + bottomM + height / 2;
  if (side === 'north' || side === 'south') {
    const z = side === 'north' ? rect.maxZ - inset : rect.minZ + inset;
    return addBox(parent, [length, height, depth], [center, y, z], material);
  }
  const x = side === 'east' ? rect.maxX - inset : rect.minX + inset;
  return addBox(parent, [depth, height, length], [x, y, center], material);
}

function addOutsideBackdrop(
  parent: THREE.Object3D,
  rect: QualityRectM,
  floorY: number,
  wallHeight: number,
  side: QualityRoomSide,
  start: number,
  end: number,
  materials: QualityBedroomMaterials,
): void {
  const openingWidth = Math.max(0.9, end - start);
  const width = openingWidth + 1.2;
  const center = (start + end) / 2;
  const skyHeight = wallHeight + 1.2;
  const skyY = floorY + wallHeight * 0.58;
  const gardenY = floorY + 0.3;
  const distance = 0.96;
  if (side === 'north' || side === 'south') {
    const z = side === 'north' ? rect.maxZ + distance : rect.minZ - distance;
    addBox(parent, [width, skyHeight, 0.02], [center, skyY, z], materials.windowSky);
    addBox(parent, [width, 0.92, 0.025], [center, gardenY, z + (side === 'north' ? -0.015 : 0.015)], materials.windowGarden);
    return;
  }
  const x = side === 'east' ? rect.maxX + distance : rect.minX - distance;
  addBox(parent, [0.02, skyHeight, width], [x, skyY, center], materials.windowSky);
  addBox(parent, [0.025, 0.92, width], [x + (side === 'east' ? -0.015 : 0.015), gardenY, center], materials.windowGarden);
}

function addRoomWindow(
  parent: THREE.Object3D,
  rect: QualityRectM,
  floorY: number,
  wallHeight: number,
  side: QualityRoomSide,
  opening: QualityRoomOpening,
  materials: QualityBedroomMaterials,
): void {
  const start = opening.start;
  const end = opening.end;
  const width = end - start;
  const height = opening.lintelM - opening.sillM;
  const center = (start + end) / 2;
  const centerY = floorY + opening.sillM + height / 2;
  addOutsideBackdrop(parent, rect, floorY, wallHeight, side, start, end, materials);
  addSideWallBlock(parent, rect, floorY, 0.012, side, start + 0.04, end - 0.04, opening.sillM + 0.04, opening.lintelM - 0.04, materials.glass, 0.06);

  const frame = 0.05;
  const frameInset = 0.025;
  addSideFaceBlock(parent, rect, floorY, side, start, end, opening.lintelM - frame, opening.lintelM, 0.055, frameInset, materials.metal);
  addSideFaceBlock(parent, rect, floorY, side, start, end, opening.sillM, opening.sillM + frame, 0.055, frameInset, materials.metal);
  addSideFaceBlock(parent, rect, floorY, side, start, start + frame, opening.sillM, opening.lintelM, 0.055, frameInset, materials.metal);
  addSideFaceBlock(parent, rect, floorY, side, end - frame, end, opening.sillM, opening.lintelM, 0.055, frameInset, materials.metal);
  addSideFaceBlock(parent, rect, floorY, side, center - frame * 0.36, center + frame * 0.36, opening.sillM + frame, opening.lintelM - frame, 0.045, frameInset, materials.metal);
  addSideFaceBlock(parent, rect, floorY, side, start - 0.09, end + 0.09, opening.sillM - 0.045, opening.sillM, 0.19, 0.045, materials.stone);

  const rodY = floorY + wallHeight - 0.18;
  const curtainTop = rodY - 0.025;
  const curtainHeight = Math.max(1.2, curtainTop - floorY - 0.045);
  const curtainY = floorY + 0.045 + curtainHeight / 2;
  const rod = addCylinder(parent, 0.012, 0.012, width + 0.62, [0, rodY, 0], materials.metal, 20);
  let sheer: THREE.Mesh;
  let leftHeavy: THREE.Mesh;
  let rightHeavy: THREE.Mesh;
  if (side === 'north' || side === 'south') {
    const z = side === 'north' ? rect.maxZ - 0.15 : rect.minZ + 0.15;
    rod.position.set(center, rodY, z);
    rod.rotation.z = Math.PI / 2;
    sheer = curtainPanel(width - 0.02, curtainHeight, 7, 0.018, materials.curtainSheer);
    sheer.position.set(center, curtainY, z - (side === 'north' ? 0.005 : -0.005));
    const heavyWidth = Math.min(0.46, Math.max(0.34, width * 0.24));
    leftHeavy = curtainPanel(heavyWidth, curtainHeight, 4, 0.035, materials.curtainHeavy);
    leftHeavy.position.set(start - heavyWidth * 0.38, curtainY, z + (side === 'north' ? 0.008 : -0.008));
    rightHeavy = curtainPanel(heavyWidth, curtainHeight, 4, 0.035, materials.curtainHeavy);
    rightHeavy.position.set(end + heavyWidth * 0.38, curtainY, z + (side === 'north' ? 0.008 : -0.008));
  } else {
    const x = side === 'east' ? rect.maxX - 0.15 : rect.minX + 0.15;
    rod.position.set(x, rodY, center);
    rod.rotation.x = Math.PI / 2;
    sheer = curtainPanel(width - 0.02, curtainHeight, 7, 0.018, materials.curtainSheer);
    sheer.rotation.y = Math.PI / 2;
    sheer.position.set(x - (side === 'east' ? 0.005 : -0.005), curtainY, center);
    const heavyWidth = Math.min(0.46, Math.max(0.34, width * 0.24));
    leftHeavy = curtainPanel(heavyWidth, curtainHeight, 4, 0.035, materials.curtainHeavy);
    leftHeavy.rotation.y = Math.PI / 2;
    leftHeavy.position.set(x + (side === 'east' ? 0.008 : -0.008), curtainY, start - heavyWidth * 0.38);
    rightHeavy = curtainPanel(heavyWidth, curtainHeight, 4, 0.035, materials.curtainHeavy);
    rightHeavy.rotation.y = Math.PI / 2;
    rightHeavy.position.set(x + (side === 'east' ? 0.008 : -0.008), curtainY, end + heavyWidth * 0.38);
  }
  parent.add(rod, sheer, leftHeavy, rightHeavy);
}

function addRoomDoor(
  parent: THREE.Object3D,
  rect: QualityRectM,
  floorY: number,
  wallHeight: number,
  side: QualityRoomSide,
  opening: QualityRoomOpening,
  materials: QualityBedroomMaterials,
): void {
  const start = opening.start;
  const end = opening.end;
  const width = Math.max(0.1, end - start);
  const height = Math.min(wallHeight - 0.02, Math.max(1.8, opening.lintelM));
  const center = (start + end) / 2;
  if (opening.kind === 'door') {
    addSideFaceBlock(parent, rect, floorY, side, start + 0.035, end - 0.035, 0.02, height - 0.03, 0.042, 0.018, materials.oak);
  }
  const casing = 0.065;
  addSideFaceBlock(parent, rect, floorY, side, start - casing, start, 0, height + casing, 0.09, 0.025, materials.trim);
  addSideFaceBlock(parent, rect, floorY, side, end, end + casing, 0, height + casing, 0.09, 0.025, materials.trim);
  addSideFaceBlock(parent, rect, floorY, side, start, end, height, height + casing, 0.09, 0.025, materials.trim);
  if (opening.kind === 'door') {
    const handle = addCylinder(parent, 0.018, 0.018, 0.11, [0, floorY + 1.02, 0], materials.metal, 20);
    handle.rotation.x = Math.PI / 2;
    if (side === 'north' || side === 'south') {
      handle.position.set(end - 0.14, floorY + 1.02, side === 'north' ? rect.maxZ - 0.07 : rect.minZ + 0.07);
    } else {
      handle.rotation.z = Math.PI / 2;
      handle.position.set(side === 'east' ? rect.maxX - 0.07 : rect.minX + 0.07, floorY + 1.02, end - 0.14);
    }
  }
}

export function buildQualityRoomShell(input: {
  rect: QualityRectM;
  floorY: number;
  wallHeight: number;
  openings?: readonly QualityRoomOpening[];
  materials: QualityBedroomMaterials;
  showArt?: boolean;
}): THREE.Group {
  const { rect, floorY, wallHeight, openings = [], materials, showArt = false } = input;
  const group = new THREE.Group();
  group.name = 'quality-room-shell';
  const wallThickness = 0.12;
  const ceilingBottom = floorY + wallHeight - 0.05;
  addBox(group, [rect.width + 0.04, 0.02, rect.depth + 0.04], [rect.centerX, floorY - 0.01, rect.centerZ], materials.floor);
  addBox(group, [rect.width + wallThickness * 2, 0.05, rect.depth + wallThickness * 2], [rect.centerX, ceilingBottom + 0.025, rect.centerZ], materials.ceiling);

  const sides: QualityRoomSide[] = ['north', 'south', 'east', 'west'];
  for (const side of sides) {
    const [axisStart, axisEnd] = sideAxisRange(rect, side);
    const sideOpenings = openings
      .filter((opening) => opening.side === side)
      .map((opening) => ({
        ...opening,
        start: Math.max(axisStart, Math.min(axisEnd, opening.start)),
        end: Math.max(axisStart, Math.min(axisEnd, opening.end)),
      }))
      .filter((opening) => opening.end - opening.start > 0.02)
      .sort((left, right) => left.start - right.start);
    let cursor = axisStart;
    for (const opening of sideOpenings) {
      addSideWallBlock(group, rect, floorY, wallThickness, side, cursor, opening.start, 0, wallHeight, materials.wall);
      addSideWallBlock(group, rect, floorY, wallThickness, side, opening.start, opening.end, 0, opening.sillM, materials.wall);
      addSideWallBlock(group, rect, floorY, wallThickness, side, opening.start, opening.end, opening.lintelM, wallHeight, materials.wall);
      cursor = Math.max(cursor, opening.end);
    }
    addSideWallBlock(group, rect, floorY, wallThickness, side, cursor, axisEnd, 0, wallHeight, materials.wall);

    let trimCursor = axisStart;
    const doorOpenings = sideOpenings.filter((opening) => opening.kind !== 'window');
    for (const opening of doorOpenings) {
      addSideFaceBlock(group, rect, floorY, side, trimCursor, opening.start, 0, 0.11, 0.028, 0.014, materials.trim);
      trimCursor = Math.max(trimCursor, opening.end);
    }
    addSideFaceBlock(group, rect, floorY, side, trimCursor, axisEnd, 0, 0.11, 0.028, 0.014, materials.trim);

    for (const opening of sideOpenings) {
      if (opening.kind === 'window') {
        addRoomWindow(group, rect, floorY, wallHeight, side, opening, materials);
      } else {
        addRoomDoor(group, rect, floorY, wallHeight, side, opening, materials);
      }
    }
  }

  const spotY = ceilingBottom - 0.012;
  const spotPositions: Array<[number, number]> = [
    [rect.centerX - rect.width * 0.25, rect.centerZ - rect.depth * 0.22],
    [rect.centerX + rect.width * 0.25, rect.centerZ - rect.depth * 0.22],
    [rect.centerX - rect.width * 0.25, rect.centerZ + rect.depth * 0.22],
    [rect.centerX + rect.width * 0.25, rect.centerZ + rect.depth * 0.22],
  ];
  for (const [x, z] of spotPositions) {
    addCylinder(group, 0.055, 0.055, 0.018, [x, spotY, z], materials.recessedLight, 24);
  }

  if (showArt) {
    const artX = rect.minX + 0.022;
    const frameDepth = 0.038;
    const artItems: Array<{ z: number; width: number; height: number; material: THREE.Material }> = [
      { z: rect.centerZ + 0.26, width: 0.5, height: 0.72, material: materials.artWarm },
      { z: rect.centerZ + 0.9, width: 0.42, height: 0.58, material: materials.artCool },
    ];
    for (const item of artItems) {
      addBox(group, [frameDepth, item.height, item.width], [artX, floorY + 1.52, item.z], materials.oak);
      addBox(group, [0.014, item.height - 0.09, item.width - 0.09], [artX + frameDepth / 2 + 0.008, floorY + 1.52, item.z], item.material);
    }
  }
  return group;
}

function addBedsideLamp(
  parent: THREE.Object3D,
  x: number,
  z: number,
  materials: QualityBedroomMaterials,
): void {
  const baseY = 0.555;
  addCylinder(parent, 0.07, 0.085, 0.032, [x, baseY, z], materials.metal, 24);
  addCylinder(parent, 0.014, 0.018, 0.25, [x, baseY + 0.14, z], materials.metal, 20);
  const shade = addCylinder(parent, 0.115, 0.165, 0.22, [x, baseY + 0.36, z], materials.lampShade, 32, true);
  shade.castShadow = false;
  const light = new THREE.PointLight(0xffc98f, 4.2, 2.7, 2);
  light.position.set(x, baseY + 0.32, z);
  parent.add(light);
}

export function buildQualityBedroomAccessories(input: {
  bed: QualityBedAnchor;
  floorY: number;
  materials: QualityBedroomMaterials;
}): THREE.Group {
  const { bed, floorY, materials } = input;
  const group = new THREE.Group();
  group.name = 'quality-master-bedroom-accessories';
  group.position.set(bed.x, floorY, bed.z);
  group.rotation.y = bed.rotation;

  addRoundedBox(group, [bed.width + 1.28, 0.018, bed.depth + 0.7], 0.12, [0, 0.012, 0.16], materials.rug);

  const benchWidth = THREE.MathUtils.clamp(bed.width * 0.82, 1.18, 1.55);
  const benchZ = bed.depth / 2 + 0.34;
  addRoundedBox(group, [benchWidth, 0.13, 0.43], 0.065, [0, 0.43, benchZ], materials.benchFabric);
  addBox(group, [benchWidth - 0.12, 0.08, 0.31], [0, 0.305, benchZ], materials.oak);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addBox(group, [0.038, 0.26, 0.038], [sx * (benchWidth / 2 - 0.12), 0.14, benchZ + sz * 0.13], materials.metal);
    }
  }
  addRoundedBox(group, [0.48, 0.11, 0.14], 0.055, [-0.22, 0.54, benchZ - 0.04], materials.benchFabric);
  addRoundedBox(group, [0.42, 0.1, 0.14], 0.05, [0.22, 0.535, benchZ - 0.03], materials.curtainHeavy);

  const nightstandX = bed.width / 2 + 0.27;
  const nightstandZ = -bed.depth / 2 + 0.25;
  for (const side of [-1, 1]) {
    const x = side * nightstandX;
    addRoundedBox(group, [0.44, 0.42, 0.38], 0.04, [x, 0.31, nightstandZ], materials.oak);
    addRoundedBox(group, [0.48, 0.035, 0.42], 0.015, [x, 0.535, nightstandZ], materials.stone);
    addBox(group, [0.36, 0.14, 0.018], [x, 0.34, nightstandZ + 0.198], materials.trim);
    addBox(group, [0.36, 0.1, 0.018], [x, 0.18, nightstandZ + 0.198], materials.trim);
    addBox(group, [0.11, 0.012, 0.03], [x, 0.35, nightstandZ + 0.218], materials.metal);
    addBox(group, [0.11, 0.012, 0.03], [x, 0.18, nightstandZ + 0.218], materials.metal);
    addBedsideLamp(group, x, nightstandZ - 0.015, materials);
  }

  addCylinder(group, 0.04, 0.06, 0.17, [nightstandX + 0.1, 0.64, nightstandZ - 0.06], materials.vase, 24);
  addCylinder(group, 0.022, 0.034, 0.34, [nightstandX + 0.1, 0.89, nightstandZ - 0.06], materials.oak, 16);

  return group;
}

export function buildQualityBedroomLighting(input: {
  rect: QualityRectM;
  floorY: number;
  window?: QualityOpeningM;
}): THREE.Group {
  const { rect, floorY, window: windowOpening } = input;
  RectAreaLightUniformsLib.init();
  const group = new THREE.Group();
  group.name = 'quality-master-bedroom-lighting';

  const ambient = new THREE.AmbientLight(0xfff1df, 0.3);
  group.add(ambient);

  const windowCenterX = windowOpening
    ? (windowOpening.startX + windowOpening.endX) / 2
    : rect.centerX;
  const windowWidth = windowOpening
    ? Math.max(0.8, windowOpening.endX - windowOpening.startX)
    : 1.6;
  const windowY = floorY + (windowOpening
    ? (windowOpening.sillM + windowOpening.lintelM) / 2
    : 1.55);

  const windowArea = new THREE.RectAreaLight(0xfff0dd, 3.25, windowWidth, windowOpening ? 1.45 : 1.4);
  windowArea.position.set(windowCenterX, windowY, rect.maxZ - 0.12);
  windowArea.lookAt(rect.centerX + 0.2, floorY + 1.05, rect.centerZ - 0.65);
  group.add(windowArea);

  const ceilingArea = new THREE.RectAreaLight(0xffe3c6, 4.35, rect.width * 0.72, rect.depth * 0.58);
  ceilingArea.position.set(rect.centerX, floorY + 2.55, rect.centerZ);
  ceilingArea.lookAt(rect.centerX, floorY, rect.centerZ);
  group.add(ceilingArea);

  const sun = new THREE.DirectionalLight(0xfff0d6, 1.65);
  sun.position.set(windowCenterX - 0.35, floorY + 2.35, rect.maxZ + 2.4);
  sun.target.position.set(rect.centerX - 0.45, floorY + 0.72, rect.centerZ + 0.35);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 5;
  sun.shadow.bias = -0.00012;
  sun.shadow.normalBias = 0.018;
  sun.shadow.camera.near = 0.2;
  sun.shadow.camera.far = 12;
  sun.shadow.camera.left = -3.2;
  sun.shadow.camera.right = 3.2;
  sun.shadow.camera.top = 3.2;
  sun.shadow.camera.bottom = -3.2;
  group.add(sun, sun.target);

  const fill = new THREE.PointLight(0xffe3c4, 2.05, 5.2, 2);
  fill.position.set(rect.centerX + 0.35, floorY + 1.72, rect.centerZ - 0.55);
  group.add(fill);

  return group;
}

export function buildQualityRoomLighting(input: {
  rect: QualityRectM;
  floorY: number;
  openings?: readonly QualityRoomOpening[];
}): THREE.Group {
  const { rect, floorY, openings = [] } = input;
  RectAreaLightUniformsLib.init();
  const group = new THREE.Group();
  group.name = 'quality-room-lighting';
  group.add(new THREE.AmbientLight(0xfff1df, 0.3));

  const windows = openings
    .filter((opening) => opening.kind === 'window')
    .sort((left, right) => (right.end - right.start) - (left.end - left.start));
  const primaryWindow = windows[0];
  let windowCenterX = rect.centerX;
  let windowCenterZ = rect.centerZ + rect.depth * 0.42;
  let windowSpan = 1.6;
  let sunPosition: [number, number, number] = [rect.centerX, floorY + 2.35, rect.maxZ + 2.4];
  let lightTarget: [number, number, number] = [rect.centerX, floorY + 0.72, rect.centerZ + 0.35];
  if (primaryWindow) {
    windowSpan = Math.max(0.8, primaryWindow.end - primaryWindow.start);
    const center = (primaryWindow.start + primaryWindow.end) / 2;
    if (primaryWindow.side === 'north' || primaryWindow.side === 'south') {
      windowCenterX = center;
      windowCenterZ = primaryWindow.side === 'north' ? rect.maxZ - 0.12 : rect.minZ + 0.12;
      sunPosition = [
        center - 0.35,
        floorY + 2.35,
        primaryWindow.side === 'north' ? rect.maxZ + 2.4 : rect.minZ - 2.4,
      ];
      lightTarget = [rect.centerX - 0.3, floorY + 0.72, rect.centerZ + (primaryWindow.side === 'north' ? 0.35 : -0.35)];
    } else {
      windowCenterZ = center;
      windowCenterX = primaryWindow.side === 'east' ? rect.maxX - 0.12 : rect.minX + 0.12;
      sunPosition = [
        primaryWindow.side === 'east' ? rect.maxX + 2.4 : rect.minX - 2.4,
        floorY + 2.35,
        center - 0.35,
      ];
      lightTarget = [rect.centerX + (primaryWindow.side === 'east' ? -0.35 : 0.35), floorY + 0.72, rect.centerZ - 0.3];
    }
  }
  const windowCenterY = floorY + (primaryWindow
    ? Math.max(0.5, (primaryWindow.sillM + primaryWindow.lintelM) / 2)
    : 1.55);
  if (primaryWindow) {
    const windowArea = new THREE.RectAreaLight(0xfff0dd, 3.25, windowSpan, 1.45);
    windowArea.position.set(windowCenterX, windowCenterY, windowCenterZ);
    windowArea.lookAt(rect.centerX, floorY + 1.05, rect.centerZ);
    group.add(windowArea);
  }

  const ceilingArea = new THREE.RectAreaLight(0xffe3c6, 4.35, rect.width * 0.72, rect.depth * 0.58);
  ceilingArea.position.set(rect.centerX, floorY + 2.55, rect.centerZ);
  ceilingArea.lookAt(rect.centerX, floorY, rect.centerZ);
  group.add(ceilingArea);

  if (primaryWindow) {
    const sun = new THREE.DirectionalLight(0xfff0d6, 1.65);
    sun.position.set(...sunPosition);
    sun.target.position.set(...lightTarget);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.radius = 5;
    sun.shadow.bias = -0.00012;
    sun.shadow.normalBias = 0.018;
    sun.shadow.camera.near = 0.2;
    sun.shadow.camera.far = 12;
    sun.shadow.camera.left = -3.2;
    sun.shadow.camera.right = 3.2;
    sun.shadow.camera.top = 3.2;
    sun.shadow.camera.bottom = -3.2;
    group.add(sun, sun.target);
  }

  const fill = new THREE.PointLight(0xffe3c4, 2.05, 5.2, 2);
  fill.position.set(rect.centerX + 0.35, floorY + 1.72, rect.centerZ - 0.55);
  group.add(fill);
  return group;
}
