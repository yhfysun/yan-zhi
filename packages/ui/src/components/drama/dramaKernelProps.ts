// 短剧 3D 预演 · 参数化道具接入层（ygeo 内核 → 本机 3D 资产库）。
//
// 链路：预设/自定义脚本 → 内核产出 GLB → putDrama3dBlob 进 IndexedDB →
//       返回可直接塞进 composition.props 的 kernel-model 道具。
// 渲染器不需要知道模型来自内核：它只看 assetId（已与 custom-model 同链路）。
//
// ★ 与 Meshy / TRELLIS 的关系：并列的第三条通道。
//   内核本地、免费、毫秒级、尺寸精确；外部生成付费、分钟级、适合有机形体。
//   两者互补，不是替代。

import {
  DRAMA_KERNEL_PROP_PRESETS,
  buildDramaKernelProp,
  buildDramaKernelPropFromScript,
  findDramaKernelProp,
  type DramaKernelPropPreset,
  type KernelAsset,
} from '@yan-zhi/shared';
import type { DramaSceneProp } from '@yan-zhi/shared';
import { putDrama3dBlob } from './drama3dAssets';

export interface KernelPropBuildResult {
  /** 可直接 push 进 composition.props 的道具 */
  prop: DramaSceneProp;
  /** 本机资产库记录 id */
  assetId: string;
  assetName: string;
  /** 几何事实（UI 显示用；不含网格数据） */
  facts: KernelAsset['facts'];
  /** 约束违反（严格模式下应为空） */
  violations: string[];
  /** 观测（接触图等） */
  observations: KernelAsset['observations'];
  /** GLB 字节数 */
  bytes: number;
}

export { DRAMA_KERNEL_PROP_PRESETS, findDramaKernelProp };
export type { DramaKernelPropPreset };

function nextPropId(): string {
  return `prop-kernel-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * 构建预设道具并放进场景。
 *
 * @param presetId 预设 id
 * @param position 场景坐标（米）
 */
export async function addKernelPropPreset(
  presetId: string,
  position: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 },
): Promise<KernelPropBuildResult> {
  const preset = findDramaKernelProp(presetId);
  if (!preset) throw new Error(`未知的参数化道具：${presetId}`);
  return addKernelPropFromAsset(preset.label, preset.script, buildDramaKernelProp(preset), position);
}

/** 用自定义脚本构建道具（语言模型写脚本时走这条） */
export async function addKernelPropFromScript(
  script: string,
  label: string,
  position: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 },
): Promise<KernelPropBuildResult> {
  return addKernelPropFromAsset(label, script, buildDramaKernelPropFromScript(script, label), position);
}

async function addKernelPropFromAsset(
  label: string,
  script: string,
  asset: KernelAsset,
  position: { x: number; y: number; z: number },
): Promise<KernelPropBuildResult> {
  const record = await putDrama3dBlob(label, asset.glb, 'glb');
  const prop: DramaSceneProp = {
    id: nextPropId(),
    kind: 'kernel-model',
    label,
    x: position.x,
    y: position.y,
    z: position.z,
    rotationY: 0,
    scale: 1,
    assetId: record.id,
    assetName: record.name,
    modelScript: script,
    modelBytes: asset.glb.byteLength,
  };
  return {
    prop,
    assetId: record.id,
    assetName: record.name,
    facts: asset.facts,
    violations: asset.violations.map((v) => v.message),
    observations: asset.observations,
    bytes: asset.glb.byteLength,
  };
}

/** 道具摘要（UI 提示用） */
export function summarizeKernelProp(result: KernelPropBuildResult): string {
  const parts = result.facts
    .map((f) => `${f.partId} ${f.size.join('×')}m ${f.watertight ? '水密' : '非水密'}`)
    .join('；');
  return `已生成参数化道具「${result.prop.label}」（${(result.bytes / 1024).toFixed(1)} KB）：${parts}`;
}
