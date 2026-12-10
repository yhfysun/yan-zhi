// ygeo · 内核资产（把脚本变成可直接落盘/进资产库的产物包）。
//
// 三个接入方向（短剧道具 / 视觉学习教学模型 / 游戏资产）要的东西是一样的：
// 脚本 → 模型 + GLB + 蓝图 + 几何事实。与其各写一套，不如收口在这里。
//
// ★ 硬约束 2：产物只表达几何事实。不含公差、工艺与结构复核。

import { type Model } from './model';
import { runPipe } from './pipe';
import { exportGlb } from './export-glb';
import { renderBlueprint } from './blueprint';
import { measurePart } from './measure';
import { type ConstraintViolation } from './tx';

export interface KernelAssetFacts {
  /** 稳定对象 ID（部件名） */
  partId: string;
  size: [number, number, number];
  volume: number;
  surfaceArea: number;
  watertight: boolean;
  minWallThickness: number;
  triangleCount: number;
}

export interface KernelAsset {
  name: string;
  units: string;
  partCount: number;
  /** 每个部件的几何事实（不含网格数据） */
  facts: KernelAssetFacts[];
  /** GLB 字节（glTF 2.0 binary，Y-up，单位米） */
  glb: Uint8Array;
  /** 零 GPU 矢量蓝图 */
  svg: string;
  model: Model;
  violations: ConstraintViolation[];
  observations: Model['observations'];
}

function round(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

export function kernelAssetFacts(model: Model): KernelAssetFacts[] {
  return model.parts.map((part) => {
    const m = measurePart(part.mesh);
    let triangles = 0;
    for (const face of part.mesh.faces) triangles += Math.max(0, face.length - 2);
    return {
      partId: part.name,
      size: [
        round(m.boundingBox.size[0]),
        round(m.boundingBox.size[1]),
        round(m.boundingBox.size[2]),
      ],
      volume: round(m.volume),
      surfaceArea: round(m.surfaceArea),
      watertight: m.manifold.watertight,
      minWallThickness: round(m.wallThickness.min),
      triangleCount: triangles,
    };
  });
}

/**
 * 脚本 → 资产包。
 *
 * 严格模式：脚本里声明的约束不满足就抛错，不返回半成品 ——
 * 资产一旦进了资产库就会被当成可信素材，坏几何比没有资产更糟。
 */
export function buildKernelAsset(script: string, name = 'model'): KernelAsset {
  const { model, violations } = runPipe(script, { strict: true });
  return {
    name,
    units: model.units,
    partCount: model.parts.length,
    facts: kernelAssetFacts(model),
    glb: exportGlb(model),
    svg: renderBlueprint(model, { title: name }),
    model,
    violations,
    observations: model.observations,
  };
}

/** 资产摘要（给工具结果 / UI 用；不含网格数据） */
export function summarizeKernelAsset(asset: KernelAsset): string[] {
  return [
    `${asset.name}：${asset.partCount} 个部件，单位 ${asset.units}`,
    ...asset.facts.map(
      (f) =>
        `  ${f.partId}：${f.size.join(' × ')}，体积 ${f.volume}，`
        + `${f.watertight ? '水密' : '非水密'}，最小壁厚 ${f.minWallThickness}，三角形 ${f.triangleCount}`,
    ),
    'geometry_only: true（仅几何事实，不含公差/工艺/结构复核）',
  ];
}
