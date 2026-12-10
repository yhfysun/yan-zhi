// 游戏工作室 · 3D 资产生产（ygeo 内核）。
//
// 定位：游戏工程需要大量 3D 资产，内核提供一条**本地、免费、毫秒级**的生产线。
// 与短剧道具的区别：游戏资产要进工程文件树（assets/），所以这里额外给出
// 「建议落盘路径 + 字节大小 + 确定性指纹」，方便工程侧校验与去重。
//
// ★ 硬约束 2：只表达几何事实，不含公差、工艺与结构复核。

import * as ygeo from '../geometry/index';

export interface GameKernelAssetPreset {
  id: string;
  label: string;
  /** 建议落进工程文件树的路径（相对工程根） */
  suggestedPath: string;
  script: string;
}

/** 收集品：带倒角的六棱柱晶体 */
export const ASSET_CRYSTAL: GameKernelAssetPreset = {
  id: 'kernel-crystal',
  label: '六棱柱晶体',
  suggestedPath: 'assets/models/crystal.glb',
  script: [
    'units("m")',
    'crystal = prism(6, 0.25, 0.6)',
    '  | mat("crystal", color=(0.35, 0.75, 0.9), metallic=0.1, roughness=0.15)',
    '  | bevel(outer_rim, 0.03)',
    'constraint("requireWatertight")',
  ].join('\n'),
};

/** 平台：带四个铆钉孔的方形平台 */
export const ASSET_PLATFORM: GameKernelAssetPreset = {
  id: 'kernel-platform',
  label: '方形平台',
  suggestedPath: 'assets/models/platform.glb',
  script: [
    'units("m")',
    'platform = box(2, 2, 0.2)',
    '  | mat("stone", color=(0.62, 0.62, 0.6), metallic=0.0, roughness=0.85)',
    '  | hole(0.05, at=[(-0.8, -0.8, 0.1), (0.8, -0.8, 0.1), (-0.8, 0.8, 0.1), (0.8, 0.8, 0.1)], segs=16)',
    '  | bevel(outer_rim, 0.02)',
    'constraint("requireWatertight")',
  ].join('\n'),
};

/** 弹药箱：开口薄壁箱 + 盖子 */
export const ASSET_AMMO_BOX: GameKernelAssetPreset = {
  id: 'kernel-ammo-box',
  label: '弹药箱',
  suggestedPath: 'assets/models/ammo-box.glb',
  script: [
    'units("m")',
    'body = box(0.5, 0.3, 0.3)',
    '  | mat("olive", color=(0.3, 0.36, 0.22), metallic=0.3, roughness=0.7)',
    '  | shell(0.012, open=top)',
    'lid = box(0.52, 0.32, 0.03) | translate((0, 0, 0.165))',
    '  | mat("olive", color=(0.27, 0.33, 0.2), metallic=0.3, roughness=0.75)',
    '  | bevel(outer_rim, 0.004)',
    'constraint("requireWatertight")',
  ].join('\n'),
};

export const GAME_KERNEL_ASSET_PRESETS: readonly GameKernelAssetPreset[] = [
  ASSET_CRYSTAL,
  ASSET_PLATFORM,
  ASSET_AMMO_BOX,
];

export function findGameKernelAsset(id: string): GameKernelAssetPreset | undefined {
  return GAME_KERNEL_ASSET_PRESETS.find((a) => a.id === id);
}

export interface GameKernelAssetBuild {
  preset: GameKernelAssetPreset;
  asset: ygeo.KernelAsset;
  /** GLB 字节数（工程侧落盘与预算用） */
  byteLength: number;
  /** 内容指纹：同脚本必然同指纹（工程侧去重与校验用） */
  fingerprint: string;
  /** 建议落盘路径 */
  suggestedPath: string;
}

/** 指纹：FNV-1a（32 位）。够用来判「同脚本是否产出同字节」，不是加密哈希。 */
function fingerprintOf(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function buildGameKernelAsset(preset: GameKernelAssetPreset): GameKernelAssetBuild {
  const asset = ygeo.buildKernelAsset(preset.script, preset.label);
  return {
    preset,
    asset,
    byteLength: asset.glb.byteLength,
    fingerprint: fingerprintOf(asset.glb),
    suggestedPath: preset.suggestedPath,
  };
}

/** 用自定义脚本生产资产（游戏制作人写脚本时走这条） */
export function buildGameKernelAssetFromScript(
  script: string,
  label: string,
  suggestedPath: string,
): GameKernelAssetBuild {
  const asset = ygeo.buildKernelAsset(script, label);
  return {
    preset: { id: 'custom', label, suggestedPath, script },
    asset,
    byteLength: asset.glb.byteLength,
    fingerprint: fingerprintOf(asset.glb),
    suggestedPath,
  };
}
