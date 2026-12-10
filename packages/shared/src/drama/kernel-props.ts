// 短剧 3D 预演 · 参数化道具（ygeo 内核）。
//
// 定位：给「语言模型生成可复用道具」一条**本地、免费、毫秒级**的通道。
// 现状是两条路：Meshy / TRELLIS（付费、需 Token、分钟级）与程序几何体（很假）。
// 内核补上中间那一档：尺寸精确、可复现、可审计，但只适合「能写成参数化特征」的道具
// （箱体、底座、支架、桌面、门框这类）。角色与有机形体仍然要走生成模型。
//
// ★ 硬约束 2：道具只表达几何事实，不含公差、工艺与结构复核。

import * as ygeo from '../geometry/index';

export interface DramaKernelPropPreset {
  id: string;
  label: string;
  /** 场景里的摆放高度提示（米）；渲染器按 assetId 走既有 GLB 链路 */
  footprintM: [number, number];
  script: string;
}

/** 道具箱：带加强筋的开口箱体 */
export const PROP_CRATE: DramaKernelPropPreset = {
  id: 'kernel-crate',
  label: '参数化道具箱',
  footprintM: [0.8, 0.6],
  script: [
    'units("m")',
    'crate = box(0.8, 0.6, 0.5)',
    '  | mat("wood", color=(0.55, 0.42, 0.28), metallic=0.0, roughness=0.75)',
    '  | shell(0.03, open=top)',
    '  | bevel(outer_rim, 0.01)',
    'local rib = box(0.82, 0.04, 0.5) | mat("wood", color=(0.45, 0.34, 0.22), metallic=0.0, roughness=0.8)',
    'rib_front = rib | translate((0, -0.31, 0))',
    'rib_back = rib | translate((0, 0.31, 0))',
    'constraint("requireWatertight")',
  ].join('\n'),
};

/** 路灯底座：圆柱底座 + 法兰盘 + 4 个地脚螺栓孔 */
export const PROP_LAMP_BASE: DramaKernelPropPreset = {
  id: 'kernel-lamp-base',
  label: '参数化路灯底座',
  footprintM: [0.4, 0.4],
  script: [
    'units("m")',
    'base = cyl(0.2, 0.06, segs=48)',
    '  | mat("cast_iron", color=(0.22, 0.24, 0.25), metallic=0.7, roughness=0.55)',
    '  | hole(0.012, at=[(0.14, 0, 0.03), (-0.14, 0, 0.03), (0, 0.14, 0.03), (0, -0.14, 0.03)], segs=16)',
    '  | bevel(outer_rim, 0.004)',
    'pole = cyl(0.04, 1.6, segs=24) | translate((0, 0, 0.83))',
    '  | mat("cast_iron", color=(0.2, 0.22, 0.23), metallic=0.7, roughness=0.5)',
    'constraint("requireWatertight")',
  ].join('\n'),
};

/** 门框：立柱 + 横梁 + 门洞 */
export const PROP_DOORFRAME: DramaKernelPropPreset = {
  id: 'kernel-doorframe',
  label: '参数化门框',
  footprintM: [1.0, 0.14],
  script: [
    'units("m")',
    'local post = box(0.08, 0.14, 2.1) | mat("wood", color=(0.5, 0.38, 0.26), metallic=0.0, roughness=0.7)',
    'post_left = post | translate((-0.46, 0, 0))',
    'post_right = post | translate((0.46, 0, 0))',
    'beam = box(1.0, 0.14, 0.1) | translate((0, 0, 1.1))',
    '  | mat("wood", color=(0.5, 0.38, 0.26), metallic=0.0, roughness=0.7)',
    '  | bevel(outer_rim, 0.006)',
    'constraint("requireWatertight")',
  ].join('\n'),
};

export const DRAMA_KERNEL_PROP_PRESETS: readonly DramaKernelPropPreset[] = [
  PROP_CRATE,
  PROP_LAMP_BASE,
  PROP_DOORFRAME,
];

export function findDramaKernelProp(id: string): DramaKernelPropPreset | undefined {
  return DRAMA_KERNEL_PROP_PRESETS.find((p) => p.id === id);
}

/** 构建道具资产（严格模式：约束不满足就抛错，不产出半成品） */
export function buildDramaKernelProp(preset: DramaKernelPropPreset): ygeo.KernelAsset {
  return ygeo.buildKernelAsset(preset.script, preset.label);
}

/** 用自定义脚本构建道具（语言模型写脚本时走这条） */
export function buildDramaKernelPropFromScript(script: string, label: string): ygeo.KernelAsset {
  return ygeo.buildKernelAsset(script, label);
}
