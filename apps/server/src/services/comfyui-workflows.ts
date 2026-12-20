// ComfyUI 工作流构建（纯函数，2026-12-20）。
//
// ★ 为什么是纯函数（长期记忆判据）：宿主依赖 electron/router 不好在 vitest 加载，
//   静态断言抓不住「连线接错 / 首帧注入到错节点 / 分支顺序」这类错误。
//   把 figure 构建抽成纯函数，让宿主和测试都 require 真跑，锚点钉到唯一实现。
//
// ★ API 格式（不是 UI 格式）：每个节点 {class_type, inputs, _meta}，
//   连线用 ["<nodeId>", <slot>] 表达，无需手编 link 编号。
//   模型名全部由调用方从 object_info 动态发现后传入，**不硬编码**。

import { randomUUID } from 'node:crypto';
import type { ComfyuiModels } from './comfyui-client.js';

export interface T2iGraphInput {
  checkpoint: string;
  prompt: string;
  negativePrompt?: string;
  width?: number;
  height?: number;
  steps?: number;
  cfg?: number;
  seed?: number;
  /** 图生图：已上传的首帧图在 ComfyUI 里的文件名 */
  initImage?: string;
}

export interface I2vGraphInput {
  checkpoint: string;
  clipVision: string;
  vae?: string;
  prompt: string;
  negativePrompt?: string;
  /** 已上传的首帧图在 ComfyUI 里的文件名（图生视频必填） */
  firstFrame: string;
  width?: number;
  height?: number;
  frames?: number;
  fps?: number;
  steps?: number;
  cfg?: number;
  seed?: number;
}

export type ComfyNode = {
  class_type: string;
  inputs: Record<string, unknown>;
  _meta?: { title?: string };
};
export type ComfyGraph = Record<string, ComfyNode>;

const DEFAULT_NEGATIVE = 'low quality, worst quality, blurry, watermark, text, artifacts, deformed';

/** 文生图 / 图生图工作流。initImage 存在时走 VAEEncode 图生图分支。 */
export function buildT2IGraph(input: T2iGraphInput): ComfyGraph {
  const ckpt = String(input.checkpoint || '').trim();
  if (!ckpt) throw new Error('buildT2IGraph 需要 checkpoint（从 object_info 动态发现）');

  const graph: ComfyGraph = {
    '1': {
      class_type: 'CheckpointLoaderSimple',
      inputs: { ckpt_name: ckpt },
      _meta: { title: '加载本机 checkpoint' },
    },
    '2': {
      class_type: 'CLIPTextEncode',
      inputs: { text: input.prompt || '', clip: ['1', 1] },
      _meta: { title: '正向提示词' },
    },
    '3': {
      class_type: 'CLIPTextEncode',
      inputs: { text: input.negativePrompt ?? DEFAULT_NEGATIVE, clip: ['1', 1] },
      _meta: { title: '负向提示词' },
    },
    '6': {
      class_type: 'KSampler',
      inputs: {
        seed: input.seed ?? Math.floor(Math.random() * 1e15),
        steps: input.steps ?? 28,
        cfg: input.cfg ?? 7.5,
        sampler_name: 'euler',
        scheduler: 'normal',
        positive: ['2', 0],
        negative: ['3', 0],
        latent_image: ['5', 0],
        denoise: input.initImage ? 0.6 : 1,
      },
      _meta: { title: '采样' },
    },
    '8': {
      class_type: 'VAEDecode',
      inputs: { samples: ['6', 0], vae: ['1', 2] },
      _meta: { title: '解码' },
    },
    '9': {
      class_type: 'SaveImage',
      inputs: { images: ['8', 0], filename_prefix: `yanzhi/${Date.now()}` },
      _meta: { title: '保存图片' },
    },
  };

  if (input.initImage) {
    graph['4'] = {
      class_type: 'LoadImage',
      inputs: { image: input.initImage },
      _meta: { title: '首帧 / 参考图' },
    };
    graph['5'] = {
      class_type: 'VAEEncode',
      inputs: { pixels: ['4', 0], vae: ['1', 2] },
      _meta: { title: '图生图编码' },
    };
  } else {
    graph['5'] = {
      class_type: 'EmptyLatentImage',
      inputs: {
        width: normalizeDimension(input.width, 1024),
        height: normalizeDimension(input.height, 1024),
        batch_size: 1,
      },
      _meta: { title: '空 latent' },
    };
  }
  return graph;
}

/**
 * 图生视频工作流（Wan2.1-I2V-1.3B）。
 * 连线：checkpoint(model)→KSampler；clip→CLIPTextEncode(±)；
 *       clipVision+首帧→WanImageToVideo→latent；KSampler→VAEDecode→SaveWEBM。
 */
export function buildI2VGraph(input: I2vGraphInput): ComfyGraph {
  const ckpt = String(input.checkpoint || '').trim();
  const vision = String(input.clipVision || '').trim();
  const frame = String(input.firstFrame || '').trim();
  if (!ckpt) throw new Error('buildI2VGraph 需要 checkpoint（从 object_info 动态发现）');
  if (!vision) throw new Error('buildI2VGraph 需要 clipVision（从 object_info 动态发现）');
  if (!frame) throw new Error('buildI2VGraph 需要 firstFrame（图生视频必须有首帧图）');

  const graph: ComfyGraph = {
    '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: ckpt }, _meta: { title: 'Wan2.1-I2V' } },
    '2': { class_type: 'CLIPTextEncode', inputs: { text: input.prompt || '', clip: ['1', 1] }, _meta: { title: '正向提示词' } },
    '3': { class_type: 'CLIPTextEncode', inputs: { text: input.negativePrompt ?? DEFAULT_NEGATIVE, clip: ['1', 1] }, _meta: { title: '负向提示词' } },
    '4': { class_type: 'LoadImage', inputs: { image: frame }, _meta: { title: '首帧图' } },
    '5': { class_type: 'CLIPVisionLoader', inputs: { clip_vision_name: vision }, _meta: { title: 'CLIP Vision' } },
    '6': {
      class_type: 'CLIPVisionEncode',
      inputs: { clip_vision: ['5', 0], image: ['4', 0], crop: 'center' },
      _meta: { title: '视觉编码' },
    },
    '7': {
      class_type: 'WanImageToVideo',
      inputs: {
        positive: ['2', 0],
        negative: ['3', 0],
        vae: input.vae ? ['10', 0] : ['1', 2],
        clip_vision_output: ['6', 0],
        start_image: ['4', 0],
        width: normalizeDimension(input.width, 832),
        height: normalizeDimension(input.height, 480),
        length: clampInt(input.frames, 81, 1, 241),
        fps: clampInt(input.fps, 16, 1, 60),
      },
      _meta: { title: '图生视频 latent' },
    },
    '8': {
      class_type: 'KSampler',
      inputs: {
        seed: input.seed ?? Math.floor(Math.random() * 1e15),
        steps: clampInt(input.steps, 20, 1, 100),
        cfg: input.cfg ?? 5.0,
        sampler_name: 'euler',
        scheduler: 'normal',
        positive: ['7', 0],
        negative: ['7', 1],
        latent_image: ['7', 2],
        denoise: 1,
      },
      _meta: { title: '采样' },
    },
    '9': {
      class_type: 'VAEDecode',
      inputs: { samples: ['8', 0], vae: input.vae ? ['10', 0] : ['1', 2] },
      _meta: { title: '解码' },
    },
    '11': {
      class_type: 'SaveWEBM',
      inputs: {
        images: ['9', 0],
        filename_prefix: `yanzhi/i2v-${Date.now()}`,
        format: 'webm',
        codec: 'vp9',
        crf: 32,
      },
      _meta: { title: '保存视频' },
    },
  };

  if (input.vae) {
    graph['10'] = { class_type: 'VAELoader', inputs: { vae_name: input.vae }, _meta: { title: '独立 VAE' } };
  }
  return graph;
}

/**
 * LTX-Video 2B 图生视频工作流（ComfyUI 核心节点 LTXVImgToVideo，速度快、省显存）。
 * ★ LTX 约束：宽高必须是 32 的倍数；length 必须是 8n+1（97/81/121）；I2V strength 用 1.0 锁定首帧。
 */
export function buildI2VGraphLtx(input: LtxI2vGraphInput): ComfyGraph {
  const ckpt = String(input.checkpoint || '').trim();
  const frame = String(input.firstFrame || '').trim();
  if (!ckpt) throw new Error('buildI2VGraphLtx 需要 LTX checkpoint（从 object_info 动态发现）');
  if (!frame) throw new Error('buildI2VGraphLtx 需要 firstFrame');

  const graph: ComfyGraph = {
    '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: ckpt }, _meta: { title: 'LTX-Video 2B' } },
    '2': { class_type: 'CLIPTextEncode', inputs: { text: input.prompt || '', clip: ['1', 1] }, _meta: { title: '正向提示词' } },
    '3': { class_type: 'CLIPTextEncode', inputs: { text: input.negativePrompt ?? DEFAULT_NEGATIVE, clip: ['1', 1] }, _meta: { title: '负向提示词' } },
    '4': { class_type: 'LoadImage', inputs: { image: frame }, _meta: { title: '首帧图' } },
    '5': {
      class_type: 'LTXVImgToVideo',
      inputs: {
        positive: ['2', 0],
        negative: ['3', 0],
        vae: ['1', 2],
        image: ['4', 0],
        width: ltxDim(input.width, 768),
        height: ltxDim(input.height, 512),
        length: ltxFrames(input.frames, 97),
        batch_size: 1,
        strength: input.strength ?? 1.0,
      },
      _meta: { title: 'LTX 图生视频 latent' },
    },
    '8': {
      class_type: 'KSampler',
      inputs: {
        seed: input.seed ?? Math.floor(Math.random() * 1e15),
        steps: clampInt(input.steps, 8, 1, 100),
        cfg: input.cfg ?? 3.0,
        sampler_name: 'euler',
        scheduler: 'normal',
        positive: ['5', 0],
        negative: ['5', 1],
        latent_image: ['5', 2],
        denoise: 1,
      },
      _meta: { title: '采样（蒸馏步数少）' },
    },
    '9': { class_type: 'VAEDecode', inputs: { samples: ['8', 0], vae: ['1', 2] }, _meta: { title: '解码' } },
    '11': {
      class_type: 'SaveWEBM',
      inputs: { images: ['9', 0], filename_prefix: `yanzhi/ltx-${Date.now()}`, format: 'webm', codec: 'vp9', crf: 32 },
      _meta: { title: '保存视频' },
    },
  };
  return graph;
}

export interface LtxI2vGraphInput {
  checkpoint: string;
  prompt: string;
  negativePrompt?: string;
  firstFrame: string;
  width?: number;
  height?: number;
  frames?: number;
  fps?: number;
  steps?: number;
  cfg?: number;
  seed?: number;
  strength?: number;
}

function ltxDim(v: number | undefined, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 64) return fallback;
  return Math.max(64, Math.round(n / 32) * 32);
}
function ltxFrames(v: number | undefined, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 9) return fallback;
  return Math.min(241, Math.max(9, Math.round((n - 1) / 8) * 8 + 1));
}

/** 从本机模型清单里挑出适配的 checkpoint / clipVision / vae（关键字匹配，绝不硬编码具体文件名）。 */
export function pickModels(models: ComfyuiModels): {
  checkpoint?: string;
  ltxCheckpoint?: string;
  clipVision?: string;
  vae?: string;
} {
  const find = (arr: string[], patterns: RegExp[]): string | undefined =>
    arr.find((name) => patterns.some((p) => p.test(name.toLowerCase())));
  return {
    checkpoint: find(models.checkpoints, [/i2v/i, /1\.3b/i, /wan/]) || find(models.checkpoints, [/sdxl/i, /flux/i]) || models.checkpoints[0],
    ltxCheckpoint: find(models.checkpoints, [/ltx/i, /ltxv/i]),
    clipVision: find(models.clipVision, [/clip_vision_h/i, /clip.vision/i]) || models.clipVision[0],
    vae: find(models.vaes, [/wan.*vae/i, /wan2/i]) || undefined,
  };
}

function normalizeDimension(value: number | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 64 ? Math.round(n / 8) * 8 : fallback;
}
function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(Math.max(Math.round(n), min), max) : fallback;
}

/** 生成输出文件名前缀（工具侧落盘用，避免覆盖）。 */
export function outputPrefix(kind: 'image' | 'video'): string {
  return `yanzhi/${kind}-${Date.now()}-${randomUUID().slice(0, 6)}`;
}
