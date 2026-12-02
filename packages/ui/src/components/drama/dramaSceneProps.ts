import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { DramaScenePropKind } from '@yan-zhi/shared';
import {
  emissiveMaterial,
  glassMaterial,
  material,
  mesh,
  physicalMaterial,
  texturedMaterial,
  tubeBetween,
} from './dramaSceneMaterials';
import type { DramaSurfaceMaterial } from './dramaSceneToon';

// 道具构建层：调色板 + 构建工具 + kind → builder 注册表。
// 从渲染器拆出的扩展缝：未来 AI 生成 GLB 道具、Rapier 物理、实例化大场景
// 都通过 registerPropBuilder / buildRegisteredProp 接入，渲染器不感知具体道具实现。

export type PropSurface = DramaSurfaceMaterial | THREE.MeshPhysicalMaterial;

export interface PropPalette {
  wood: PropSurface;
  darkWood: PropSurface;
  metal: PropSurface;
  blackMetal: PropSurface;
  leather: PropSurface;
  fabric: PropSurface;
  paper: PropSurface;
  screen: PropSurface;
  ceramic: PropSurface;
  plastic: PropSurface;
  darkPlastic: PropSurface;
  rubber: PropSurface;
  carPaint: PropSurface;
  glass: PropSurface;
  warmEmission: PropSurface;
  plaster: PropSurface;
  plasterWarm: PropSurface;
  plasterTrim: PropSurface;
  floorTile: PropSurface;
  plazaTile: PropSurface;
  roadSurface: PropSurface;
  roofTile: PropSurface;
  bark: PropSurface;
  leaves: PropSurface;
  leavesDark: PropSurface;
  leavesWarm: PropSurface;
  flowerLeaf: PropSurface;
  windowFrame: PropSurface;
  snowWhite: PropSurface;
  snowPack: PropSurface;
  terracotta: PropSurface;
  ceramicWhite: PropSurface;
  redWood: PropSurface;
  goldTrim: PropSurface;
  stoneGray: PropSurface;
  stoneDark: PropSurface;
  brickRed: PropSurface;
  leavesPink: PropSurface;
  leavesPinkDeep: PropSurface;
  leavesPinkLight: PropSurface;
  pineLeaf: PropSurface;
  grassMeadow: PropSurface;
  glassClear: PropSurface;
  waterSurface: PropSurface;
  lotusLeaf: PropSurface;
  lotusFlower: PropSurface;
  pondBed: PropSurface;
  furOrange: PropSurface;
  furBrown: PropSurface;
  furCream: PropSurface;
  figureSkin: PropSurface;
  figureHair: PropSurface;
  figureCloth: PropSurface;
  figureTrousers: PropSurface;
  bulbWarm: PropSurface;
  flame: PropSurface;
  flameCore: PropSurface;
  artCanvas: PropSurface;
  rugBase: PropSurface;
  rugInner: PropSurface;
}

export interface PropKit {
  root: THREE.Group;
  palette: PropPalette;
  addBox: (
    width: number,
    height: number,
    depth: number,
    surface: THREE.Material,
    x?: number,
    y?: number,
    z?: number,
    radius?: number,
  ) => THREE.Mesh;
  addCylinder: (
    radiusTop: number,
    radiusBottom: number,
    height: number,
    surface: THREE.Material,
    x?: number,
    y?: number,
    z?: number,
    segments?: number,
  ) => THREE.Mesh;
  addWheels: (width: number, zOffset: number, radius?: number, xOffset?: number) => void;
}

export function createPropPalette(): PropPalette {
  const wood = texturedMaterial('wood', 0x765237, 0.76, 0.02, 3, 3);
  const darkWood = texturedMaterial('wood', 0x3E2B1D, 0.82, 0.02, 4, 4);
  const metal = texturedMaterial('metal', 0x59636A, 0.42, 0.72, 3, 3);
  const blackMetal = texturedMaterial('metal', 0x242B30, 0.36, 0.78, 3, 3);
  const leather = texturedMaterial('leather', 0x3A2A20, 0.62, 0.04, 3, 3);
  const fabric = texturedMaterial('fabric', 0x556068, 0.82, 0.02, 3, 3);
  const paper = texturedMaterial('paper', 0xE6E0D4, 0.86, 0, 2, 2);
  const screen = texturedMaterial('screen', 0x142432, 0.24, 0.18, 1, 1);
  const ceramic = texturedMaterial('ceramic', 0xEAE5D8, 0.44, 0.01, 1, 1);
  const plastic = physicalMaterial(0xCCD2D5, 0.48, 0.02, 0.16);
  const darkPlastic = physicalMaterial(0x22292E, 0.4, 0.03, 0.24);
  const rubber = material(0x111417, 0.9, 0.01);
  const carPaint = physicalMaterial(0x2C5368, 0.3, 0.5, 0.62);
  const glass = glassMaterial();
  const warmEmission = material(0xFFD7A2, 0.18, 0, 0xFFAA5A);
  const plaster = texturedMaterial('plaster', 0xC9BBA6, 0.9, 0.01, 2, 2);
  const plasterWarm = texturedMaterial('plaster', 0xD8C9B0, 0.9, 0.01, 2, 2);
  const plasterTrim = texturedMaterial('plaster', 0xA89577, 0.92, 0.01, 2, 2);
  const floorTile = texturedMaterial('tile', 0x8B8174, 0.8, 0.03, 2, 2);
  const plazaTile = texturedMaterial('tile', 0xB9B2A4, 0.76, 0.03, 3, 3);
  const roadSurface = texturedMaterial('asphalt', 0x484C50, 0.88, 0.02, 4, 4);
  const roofTile = texturedMaterial('tile', 0x4B4A46, 0.82, 0.08, 2, 2);
  const bark = texturedMaterial('wood', 0x4B3424, 0.9, 0, 2, 2);
  const leaves = texturedMaterial('leaves', 0x3B6D3E, 0.92, 0, 2, 2);
  const leavesDark = texturedMaterial('leaves', 0x2C5233, 0.92, 0, 2, 2);
  const leavesWarm = texturedMaterial('leaves', 0x5B8C46, 0.92, 0, 2, 2);
  const flowerLeaf = texturedMaterial('leaves', 0x4E7E42, 0.88, 0, 2, 2);
  const windowFrame = material(0x3E464C, 0.55, 0.25);
  // —— 精修素材包 v2：建筑 / 植物 / 动物 / 灯具 / 水系 / 地形 ——
  const snowWhite = material(0xE9EEF2, 0.78, 0);
  const snowPack = material(0xDDE6EE, 0.84, 0);
  const terracotta = texturedMaterial('ceramic', 0xA75E42, 0.72, 0.02, 1, 1);
  const ceramicWhite = texturedMaterial('ceramic', 0xEDE8DC, 0.35, 0.02, 1, 1);
  const redWood = material(0x9E3D2E, 0.6, 0.04);
  const goldTrim = material(0xC9A44C, 0.34, 0.72);
  const stoneGray = texturedMaterial('concrete', 0x9A968C, 0.9, 0.01, 2, 2);
  const stoneDark = texturedMaterial('concrete', 0x6E6A62, 0.92, 0.01, 2, 2);
  const brickRed = texturedMaterial('brick', 0x8A5A48, 0.9, 0.01, 2, 2);
  const leavesPink = texturedMaterial('leaves', 0xE8A7BC, 0.92, 0, 2, 2);
  const leavesPinkDeep = texturedMaterial('leaves', 0xD98BA6, 0.92, 0, 2, 2);
  const leavesPinkLight = texturedMaterial('leaves', 0xF2C3D0, 0.92, 0, 2, 2);
  const pineLeaf = texturedMaterial('leaves', 0x2E4A30, 0.92, 0, 2, 2);
  const grassMeadow = texturedMaterial('leaves', 0x5E8C4A, 0.9, 0, 3, 3);
  const glassClear = glassMaterial(0xBFDCE6, 0.42);
  const waterSurface = glassMaterial(0x4E9EB8, 0.5, 0x2C6E84, 0.42);
  const lotusLeaf = material(0x3E7A4A, 0.86, 0);
  const lotusFlower = material(0xE7B6C8, 0.7, 0);
  const pondBed = material(0x2E3A30, 0.95, 0);
  const furOrange = material(0xD98E4A, 0.85, 0);
  const furBrown = material(0x8A6A42, 0.85, 0);
  const furCream = material(0xD8CBB4, 0.85, 0);
  const figureSkin = material(0xD9B18C, 0.8, 0);
  const figureHair = material(0x2A211C, 0.85, 0);
  const figureCloth = material(0x4A5A6A, 0.85, 0);
  const figureTrousers = material(0x2A3138, 0.86, 0);
  const bulbWarm = emissiveMaterial(0xFFF2D8, 0xFFD9A0, 1.8);
  const flame = emissiveMaterial(0xFFB25A, 0xFF8A2A, 2.6);
  const flameCore = emissiveMaterial(0xFFF0C8, 0xFFC86E, 3.2);
  const artCanvas = texturedMaterial('art', 0xD8CFC0, 0.85, 0, 1, 1);
  const rugBase = texturedMaterial('fabric', 0x8A5A48, 0.88, 0.02, 3, 3);
  const rugInner = texturedMaterial('fabric', 0xC9BBA6, 0.86, 0.02, 2, 2);
  return {
    wood, darkWood, metal, blackMetal, leather, fabric, paper, screen, ceramic,
    plastic, darkPlastic, rubber, carPaint, glass, warmEmission, plaster,
    plasterWarm, plasterTrim, floorTile, plazaTile, roadSurface, roofTile, bark,
    leaves, leavesDark, leavesWarm, flowerLeaf, windowFrame, snowWhite, snowPack,
    terracotta, ceramicWhite, redWood, goldTrim, stoneGray, stoneDark, brickRed,
    leavesPink, leavesPinkDeep, leavesPinkLight, pineLeaf, grassMeadow, glassClear,
    waterSurface, lotusLeaf, lotusFlower, pondBed, furOrange, furBrown, furCream,
    figureSkin, figureHair, figureCloth, figureTrousers, bulbWarm, flame, flameCore,
    artCanvas, rugBase, rugInner,
  };
}

export function createPropKit(root: THREE.Group, palette: PropPalette): PropKit {
  const addBox = (
    width: number,
    height: number,
    depth: number,
    surface: THREE.Material,
    x = 0,
    y = 0,
    z = 0,
    radius = 0,
  ): THREE.Mesh => {
    // radius > 0 时用倒角圆角盒，去掉积木式锐边；0 保持原 BoxGeometry 行为。
    const geometry = radius > 0
      ? new RoundedBoxGeometry(width, height, depth, 3, Math.min(radius, Math.min(width, height, depth) / 2))
      : new THREE.BoxGeometry(width, height, depth);
    const object = mesh(geometry, surface);
    object.position.set(x, y, z);
    root.add(object);
    return object;
  };
  const addCylinder = (
    radiusTop: number,
    radiusBottom: number,
    height: number,
    surface: THREE.Material,
    x = 0,
    y = 0,
    z = 0,
    segments = 20,
  ): THREE.Mesh => {
    const object = mesh(new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments), surface);
    object.position.set(x, y, z);
    root.add(object);
    return object;
  };
  const addWheels = (width: number, zOffset: number, radius = 0.33, xOffset?: number): void => {
    for (const x of [-(xOffset ?? width / 2), xOffset ?? width / 2]) {
      for (const z of [-zOffset, zOffset]) {
        const wheel = mesh(new THREE.CylinderGeometry(radius, radius, 0.2, 20), palette.rubber);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(x, radius, z);
        root.add(wheel);
        const hub = mesh(new THREE.CylinderGeometry(radius * 0.38, radius * 0.38, 0.215, 16), palette.metal);
        hub.rotation.z = Math.PI / 2;
        hub.position.copy(wheel.position);
        root.add(hub);
      }
    }
  };
  return { root, palette, addBox, addCylinder, addWheels };
}

type PropBuilder = (kit: PropKit) => void;

const PROP_BUILDERS: Partial<Record<DramaScenePropKind, PropBuilder>> = {
  crate({ addBox, palette: { wood, darkWood, blackMetal } }) {
    // 板条箱：角柱 + 六面板条 + 金属包角，替换原来的整块木盒。
    for (const x of [-0.42, 0.42]) {
      for (const z of [-0.33, 0.33]) addBox(0.07, 0.72, 0.07, darkWood, x, 0.36, z, 0.015);
    }
    for (const y of [0.14, 0.36, 0.58]) {
      for (const z of [-0.36, 0.36]) addBox(0.82, 0.15, 0.025, wood, 0, y, z);
      for (const x of [-0.42, 0.42]) addBox(0.025, 0.15, 0.62, wood, x, y, 0);
    }
    addBox(0.9, 0.03, 0.72, darkWood, 0, 0.705, 0);
    addBox(0.9, 0.03, 0.72, darkWood, 0, 0.015, 0);
    for (const x of [-0.41, 0.41]) {
      for (const z of [-0.32, 0.32]) {
        addBox(0.09, 0.04, 0.09, blackMetal, x, 0.73, z, 0.01);
        addBox(0.09, 0.04, 0.09, blackMetal, x, 0.03, z, 0.01);
      }
    }
  },
  bench({ addBox, root, palette: { darkWood, blackMetal } }) {
    // 公园长椅：座面/靠背条板 + 铸铁弧腿。
    for (let index = 0; index < 3; index += 1) {
      addBox(2.2, 0.05, 0.16, darkWood, 0, 0.46, -0.18 + index * 0.18, 0.018);
    }
    for (const y of [0.72, 0.9]) addBox(2.2, 0.09, 0.05, darkWood, 0, y, -0.28);
    for (const x of [-0.9, 0.9]) {
      root.add(tubeBetween(new THREE.Vector3(x, 0, -0.3), new THREE.Vector3(x, 0.44, -0.22), 0.028, blackMetal));
      root.add(tubeBetween(new THREE.Vector3(x, 0, -0.14), new THREE.Vector3(x, 0.44, -0.22), 0.028, blackMetal));
      root.add(tubeBetween(new THREE.Vector3(x, 0.44, -0.22), new THREE.Vector3(x, 0.98, -0.28), 0.028, blackMetal));
    }
  },
  table({ addBox, palette: { wood, darkWood } }) {
    addBox(1.7, 0.12, 0.88, wood, 0, 0.78, 0, 0.025);
    addBox(1.56, 0.07, 0.74, darkWood, 0, 0.7, 0);
    addBox(1.44, 0.045, 0.62, darkWood, 0, 0.32, 0);
    for (const x of [-0.72, 0.72]) {
      for (const z of [-0.32, 0.32]) {
        addBox(0.1, 0.78, 0.1, darkWood, x, 0.39, z, 0.012);
      }
    }
  },
  chair({ addBox, palette: { darkWood, fabric } }) {
    addBox(0.52, 0.1, 0.5, darkWood, 0, 0.5, 0, 0.02);
    addBox(0.46, 0.06, 0.44, fabric, 0, 0.58, 0.01, 0.02);
    addBox(0.52, 0.7, 0.08, darkWood, 0, 0.85, -0.22, 0.02);
    for (const y of [0.72, 1.0]) addBox(0.44, 0.09, 0.04, darkWood, 0, y, -0.21);
    for (const x of [-0.2, 0.2]) {
      for (const z of [-0.18, 0.18]) {
        addBox(0.06, 0.52, 0.06, darkWood, x, 0.26, z, 0.014);
      }
    }
  },
  desk({ addBox, palette: { wood, metal, darkPlastic } }) {
    addBox(1.9, 0.1, 0.82, wood, 0, 0.79, 0, 0.02);
    addBox(0.08, 0.76, 0.72, metal, -0.78, 0.38, 0);
    addBox(0.08, 0.76, 0.72, metal, 0.78, 0.38, 0);
    addBox(0.62, 0.58, 0.72, texturedMaterial('metal', 0x656B6D, 0.52, 0.45), 0.54, 0.4, 0, 0.02);
    for (const y of [0.23, 0.43, 0.63]) addBox(0.56, 0.025, 0.75, darkPlastic, 0.54, y, 0.01);
  },
  'office-chair'({ addBox, addCylinder, root, palette: { fabric, darkPlastic, metal } }) {
    const base = addCylinder(0.34, 0.38, 0.06, darkPlastic, 0, 0.08, 0, 28);
    root.add(tubeBetween(new THREE.Vector3(0, 0.1, 0), new THREE.Vector3(0, 0.47, 0), 0.045, metal));
    for (let index = 0; index < 5; index += 1) {
      const angle = index * Math.PI * 2 / 5;
      root.add(tubeBetween(
        new THREE.Vector3(0, 0.12, 0),
        new THREE.Vector3(Math.sin(angle) * 0.38, 0.08, Math.cos(angle) * 0.38),
        0.025,
        metal,
      ));
    }
    addBox(0.68, 0.12, 0.62, fabric, 0, 0.58, 0, 0.03);
    const back = addBox(0.68, 0.86, 0.14, fabric, 0, 1.02, -0.27, 0.04);
    back.rotation.x = -0.12;
    for (const x of [-0.39, 0.39]) addBox(0.06, 0.38, 0.5, darkPlastic, x, 0.69, 0);
    base.userData.part = 'base';
  },
  sofa({ addBox, addCylinder, root, palette: { fabric, darkWood } }) {
    // 三人沙发：底座 + 微倾靠背 + 圆柱扶手 + 分体坐垫/靠垫 + 外八木腿。
    addBox(2.25, 0.3, 0.9, fabric, 0, 0.26, 0, 0.05);
    const sofaBack = addBox(2.25, 0.82, 0.2, fabric, 0, 0.74, -0.36, 0.06);
    sofaBack.rotation.x = -0.08;
    for (const x of [-1.08, 1.08]) {
      const armrest = mesh(new THREE.CapsuleGeometry(0.16, 0.46, 6, 14), fabric);
      armrest.rotation.x = Math.PI / 2;
      armrest.position.set(x, 0.58, 0.02);
      root.add(armrest);
    }
    for (const x of [-0.54, 0.54]) {
      addBox(1.0, 0.17, 0.7, fabric, x, 0.5, 0.04, 0.055);
      const cushion = addBox(0.96, 0.46, 0.17, fabric, x, 0.8, -0.26, 0.07);
      cushion.rotation.x = -0.16;
    }
    for (const x of [-0.9, 0.9]) {
      for (const z of [-0.3, 0.3]) {
        const leg = addCylinder(0.035, 0.055, 0.14, darkWood, x, 0.07, z, 10);
        leg.rotation.z = x > 0 ? -0.1 : 0.1;
      }
    }
  },
  bookshelf({ addBox, palette: { darkWood, leather, fabric, paper } }) {
    for (const x of [-0.72, 0.72]) addBox(0.1, 2.0, 0.38, darkWood, x, 1, 0);
    for (const y of [0.05, 0.5, 0.96, 1.42, 1.88]) addBox(1.55, 0.08, 0.4, darkWood, 0, y, 0);
    addBox(1.49, 1.98, 0.03, darkWood, 0, 1, -0.17);
    addBox(1.66, 0.06, 0.44, darkWood, 0, 2.03, 0);
    for (const y of [0.3, 0.72, 1.18, 1.65]) {
      for (let index = 0; index < 7; index += 1) {
        const bookMaterial = index % 3 === 0 ? leather : index % 3 === 1 ? fabric : paper;
        addBox(0.12 + (index % 2) * 0.04, 0.32, 0.24, bookMaterial, -0.56 + index * 0.18, y, 0.04);
      }
    }
  },
  cabinet({ addBox, palette: { darkPlastic, metal } }) {
    addBox(0.9, 1.65, 0.54, texturedMaterial('metal', 0x6A7073, 0.48, 0.5), 0, 0.825, 0, 0.03);
    for (const y of [0.36, 0.82, 1.28]) addBox(0.94, 0.025, 0.58, darkPlastic, 0, y, 0);
    for (const y of [0.59, 1.05, 1.5]) {
      for (const x of [-0.19, 0.19]) addBox(0.04, 0.11, 0.04, metal, x, y, 0.3);
    }
  },
  bicycle({ addBox, root, palette: { rubber, metal, leather } }) {
    for (const z of [-0.72, 0.72]) {
      const wheel = mesh(new THREE.TorusGeometry(0.38, 0.035, 10, 30), rubber);
      wheel.rotation.y = Math.PI / 2;
      wheel.position.set(0, 0.4, z);
      root.add(wheel);
      for (let spoke = 0; spoke < 8; spoke += 1) {
        const angle = spoke * Math.PI / 4;
        root.add(tubeBetween(
          new THREE.Vector3(0, 0.4, z),
          new THREE.Vector3(0, 0.4 + Math.sin(angle) * 0.34, z + Math.cos(angle) * 0.34),
          0.006,
          metal,
        ));
      }
    }
    const points = [
      new THREE.Vector3(0, 0.4, 0.72),
      new THREE.Vector3(0, 0.68, 0.2),
      new THREE.Vector3(0, 0.4, -0.72),
      new THREE.Vector3(0, 0.78, -0.05),
      new THREE.Vector3(0, 0.4, 0.72),
    ];
    for (let index = 0; index < points.length - 1; index += 1) {
      root.add(tubeBetween(points[index], points[index + 1], 0.022, texturedMaterial('metal', 0x58768A, 0.4, 0.56)));
    }
    root.add(tubeBetween(new THREE.Vector3(0, 0.78, -0.05), new THREE.Vector3(0, 0.86, 0.16), 0.018, metal));
    addBox(0.4, 0.05, 0.12, leather, 0, 0.88, -0.02, 0.018);
  },
  sedan({ addBox, addWheels, palette: { carPaint, glass, warmEmission, darkPlastic, paper } }) {
    addBox(1.78, 0.46, 3.8, carPaint, 0, 0.55, 0, 0.09);
    addBox(1.6, 0.22, 1.2, carPaint, 0, 0.92, 1.18, 0.07);
    addBox(1.58, 0.72, 1.75, glass, 0, 1.08, -0.18, 0.06);
    addBox(1.62, 0.16, 1.5, carPaint, 0, 1.48, -0.18, 0.05);
    addWheels(1.82, 1.28, 0.34, 0.94);
    for (const x of [-0.58, 0.58]) {
      addBox(0.34, 0.12, 0.035, warmEmission, x, 0.63, 1.92);
    }
    addBox(0.72, 0.18, 0.03, darkPlastic, 0, 0.42, 1.92);
    addBox(0.42, 0.1, 0.02, paper, 0, 0.42, 1.94);
    for (const x of [-0.8, 0.8]) addBox(0.1, 0.12, 0.24, darkPlastic, x, 0.96, 0.52);
  },
  van({ addBox, addWheels, palette: { carPaint, glass, warmEmission, darkPlastic } }) {
    addBox(2.0, 1.55, 4.9, texturedMaterial('metal', 0x7D8487, 0.48, 0.35, 2, 3), 0, 1.08, 0, 0.1);
    addBox(1.94, 0.85, 1.4, carPaint, 0, 0.94, 2.0, 0.08);
    addBox(1.78, 0.58, 0.04, glass, 0, 1.3, 2.72);
    addBox(1.36, 0.08, 4.35, physicalMaterial(0xD5D8D7, 0.62, 0.12), 0, 1.92, -0.2);
    addWheels(2.02, 1.62, 0.4, 1.01);
    for (const x of [-0.68, 0.68]) addBox(0.4, 0.16, 0.035, warmEmission, x, 0.76, 2.78);
    addBox(1.2, 0.06, 0.02, darkPlastic, 0, 0.55, 2.72);
  },
  bus({ addBox, addWheels, palette: { glass, warmEmission, screen, darkPlastic } }) {
    addBox(2.35, 2.3, 6.2, texturedMaterial('metal', 0x6F5C3C, 0.58, 0.25, 3, 2), 0, 1.42, 0, 0.12);
    addBox(2.16, 0.86, 5.4, glass, 0, 2.1, 0);
    addBox(2.42, 0.12, 6.4, physicalMaterial(0xA8A79B, 0.62, 0.12), 0, 2.63, 0);
    for (const z of [-2.6, -0.9, 0.9, 2.6]) {
      for (const x of [-1.17, 1.17]) addBox(0.06, 0.82, 1.15, glass, x, 1.86, z);
    }
    addWheels(2.38, 1.9, 0.46, 1.18);
    addBox(1.45, 0.22, 0.03, screen, 0, 2.45, 3.12);
    for (const x of [-0.7, 0.7]) addBox(0.42, 0.19, 0.03, warmEmission, x, 0.62, 3.12);
    addBox(2.0, 0.46, 0.03, glass, 0, 1.58, 3.11);
  },
};

/**
 * 注册/覆盖道具构建器：AI 生成 GLB 道具等后续能力由此接入，
 * 无需再往渲染器的巨型分支里加代码。
 */
export function registerPropBuilder(kind: DramaScenePropKind, builder: PropBuilder): void {
  PROP_BUILDERS[kind] = builder;
}

/** 注册表命中则构建并返回 true；渲染器据此跳过内置分支。 */
export function buildRegisteredProp(kind: DramaScenePropKind, root: THREE.Group, palette: PropPalette): boolean {
  const builder = PROP_BUILDERS[kind];
  if (!builder) return false;
  builder(createPropKit(root, palette));
  return true;
}
