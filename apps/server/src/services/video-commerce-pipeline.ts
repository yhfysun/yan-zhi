/**
 * 电商带货短视频：确定性纯函数层（2026-12-23 P0 升级）。
 *
 * 本文件只放无网络/无 DB 的纯逻辑：
 *   - 卖点脚本、配套文案
 *   - 镜头画面 prompt / 商品镜头判定
 *   - BGM 配乐规格
 *   - 时间线计算与合规的 ClipProject 构建
 *
 * 真正的生图/生视频/TTS/配乐/剪辑渲染由 `video-commerce-director.ts` 复用既有媒体工具完成。
 * 渲染唯一出口仍是 `clip_project`（clip-project.ts + clip-render.ts），这里不造第二套工程格式。
 */
import { randomUUID } from 'node:crypto';
import { callModel, findDefaultModel } from './memory-llm.js';
import { applyClipOp, createEmptyProject, type ClipProject } from './clip-project.js';

// ────────────────────── 类型 ──────────────────────

export type SellingMode = 'smart_recommend' | 'talking_head' | 'scenario_drama' | 'image_text_mix';
export type ComposeTier = 'free' | 'ai';
/** static=AI 静帧动效（稳、本地可渲染）；i2v=先生成静帧再尝试图生视频（需模型/引擎真实支持首帧） */
export type MotionMode = 'static' | 'i2v';

export interface ProductInput {
  name: string;
  imageUrl?: string;
  category?: string;
  sellingPoints?: string;
  productLink?: string;
}

export interface ScriptSegment {
  id: string;
  role: '钩子' | '痛点' | '演示' | '引导';
  text: string;
  durationSec: number;
}

export interface GeneratedScript {
  title: string;
  segments: ScriptSegment[];
  totalDurationSec: number;
  sellingMode: SellingMode;
  aigcLabel: boolean;
}

export interface PipelineConfig {
  sellingMode: SellingMode;
  composeTier: ComposeTier;
  /** 目标平台比例 */
  aspectRatio: '9:16' | '1:1' | '16:9';
  /** 配音性别/音色 */
  voiceGender?: 'female' | 'male';
  voiceName?: string;
  /** 背景音乐开关（默认开启；本地合成免版权器乐） */
  bgm?: boolean;
  /** 镜头运动方式；默认 static，避免在默认云端视频模型未开放首帧时谎称图生视频 */
  motionMode?: MotionMode;
}

export const DEFAULT_PIPELINE_CONFIG: PipelineConfig = {
  sellingMode: 'smart_recommend',
  composeTier: 'free',
  aspectRatio: '9:16',
  voiceGender: 'female',
  bgm: true,
  motionMode: 'static',
};

export const SIZE_MAP: Record<PipelineConfig['aspectRatio'], string> = {
  '9:16': '1080x1920',
  '1:1': '1080x1080',
  '16:9': '1920x1080',
};

export const SELLING_MODE_LABELS: Record<SellingMode, string> = {
  smart_recommend: '智能推荐',
  talking_head: '口播带货',
  scenario_drama: '情景短剧',
  image_text_mix: '图文混剪',
};

const SELLING_MODE_HINTS: Record<SellingMode, string> = {
  smart_recommend: '商品主体清晰、利益点直给，适合标品',
  talking_head: '画外音讲解 + 字幕/卖点包装（不含唇形同步）',
  scenario_drama: '生活化剧情场景植入商品',
  image_text_mix: '商品图/场景图轮播 + 文案花字，最快最稳',
};

// ────────────────────── 1. 卖点提炼 + 脚本生成 ──────────────────────

const SCRIPT_SYSTEM = `你是短视频带货编导，擅长把商品卖点转化为高转化口播脚本。
要求：
- 开头 1 句钩子（3 秒内抓眼球，制造好奇/痛点共鸣）
- 中间 2-3 段痛点+演示（具体、有画面感）
- 结尾 1 句引导（评论/下单 CTA）
- 总时长 20-30 秒，每段标注作用与时长
- 不编造商品不具备的功能、数据或功效
严格按 JSON 输出，不要任何解释文字：
{"title":"视频标题","segments":[{"role":"钩子|痛点|演示|引导","text":"口播文案","durationSec":数字}]}`;

export async function generateScript(userId: string, product: ProductInput, config: PipelineConfig): Promise<GeneratedScript> {
  const model = findDefaultModel(userId);
  if (!model) throw new Error('未配置可用模型，无法生成脚本');

  const sellingModeLabel = SELLING_MODE_LABELS[config.sellingMode];
  const modeHint = SELLING_MODE_HINTS[config.sellingMode];
  const userPrompt = `商品名称：${product.name}
分类：${product.category || '未知'}
核心卖点：${product.sellingPoints || '未知（请只做合理生活化表达，不要编造参数或功效）'}
带货形式：${sellingModeLabel}（${modeHint}）
请生成带货短视频脚本。`;

  let raw = '';
  try {
    raw = await callModel(model, [
      { role: 'system', content: SCRIPT_SYSTEM },
      { role: 'user', content: userPrompt },
    ]);
  } catch (e) {
    throw new Error(`脚本生成失败: ${e instanceof Error ? e.message : e}`);
  }

  const segments = parseScriptJson(raw);
  if (!segments.length) throw new Error('脚本生成失败：模型没有返回有效分段');
  const title = extractTitle(raw) || `${product.name} 种草视频`;
  const totalDurationSec = segments.reduce((s, x) => s + x.durationSec, 0);
  return {
    title,
    segments,
    totalDurationSec,
    sellingMode: config.sellingMode,
    // AIGC 标识：AI 合成成片默认带标，用户发布时可自行按平台要求处理
    aigcLabel: true,
  };
}

function parseScriptJson(raw: string): ScriptSegment[] {
  const match = raw.match(/\{[\s\S]*\}/);
  const obj = match ? JSON.parse(match[0]) : JSON.parse(raw);
  const segs = Array.isArray(obj?.segments) ? obj.segments : [];
  return segs.map((s: any) => ({
    id: `seg-${randomUUID().slice(0, 8)}`,
    role: (['钩子', '痛点', '演示', '引导'].includes(s.role) ? s.role : '演示') as ScriptSegment['role'],
    text: String(s.text || '').trim(),
    durationSec: Math.max(1, Math.min(15, Number(s.durationSec) || 4)),
  })).filter((s: ScriptSegment) => s.text);
}

function extractTitle(raw: string): string | null {
  try {
    const match = raw.match(/\{[\s\S]*\}/);
    const obj = match ? JSON.parse(match[0]) : null;
    return obj?.title ? String(obj.title) : null;
  } catch { return null; }
}

// ────────────────────── 2. 画面 prompt 与镜头计划 ──────────────────────

export function buildAssetQuery(product: ProductInput): string {
  const base = product.category || product.name;
  return base.slice(0, 30) || 'product lifestyle';
}

/** 兼容既有契约：商品本体锁定硬约束（单测直接断言此句）。 */
export function buildImagePrompt(seg: ScriptSegment, product: ProductInput, config: PipelineConfig): string {
  const modeHint = config.sellingMode === 'talking_head' ? 'presenter holding product, eye contact, studio lighting'
    : config.sellingMode === 'scenario_drama' ? 'cinematic lifestyle scene, product as prop'
    : 'clean background, product hero shot, text overlay space';
  return `${modeHint}. Subject: ${product.name}. DO NOT modify the product's shape, color, text, or packaging — only change background and lighting.`;
}

/** 商品镜头判定：首镜、智能推荐/口播全片、或文案明确提到商品/产品时锁定商品。 */
export function isProductShotForSegment(
  seg: ScriptSegment,
  index: number,
  config: PipelineConfig,
  product: ProductInput,
): boolean {
  if (index === 0) return true;
  const text = seg.text || '';
  const explicit = /商品|产品|实物|这款|包装|品牌/.test(text) || (!!product.name && text.includes(product.name));
  if (explicit) return true;
  return seg.role === '演示' && config.sellingMode !== 'scenario_drama';
}

/** 单镜生图完整 prompt：在既有商品锁定 prompt 上补镜头职能、画幅与文字纪律。 */
export function buildShotImagePrompt(
  seg: ScriptSegment,
  index: number,
  total: number,
  product: ProductInput,
  config: PipelineConfig,
): string {
  const roleHint: Record<ScriptSegment['role'], string> = {
    钩子: 'attention-grabbing opening hero frame, bold composition, high contrast',
    痛点: 'relatable everyday pain-point scene, clear subject focus',
    演示: 'clear product usage demonstration, product is the visual hero',
    引导: 'clean end card composition with space for a short call to action',
  };
  const ratioHint = config.aspectRatio === '9:16'
    ? 'vertical 9:16 social commerce composition, safe margins for captions'
    : config.aspectRatio === '1:1'
      ? 'square 1:1 social post composition'
      : 'widescreen 16:9 composition';
  const detail = [
    buildImagePrompt(seg, product, config),
    roleHint[seg.role] || roleHint.演示,
    ratioHint,
    `shot ${index + 1}/${total}`,
    `scene brief: ${seg.text}`,
    product.sellingPoints ? `verified selling point: ${product.sellingPoints}` : '',
    product.category ? `category: ${product.category}` : '',
    'photorealistic commercial photography, natural product scale, no gibberish text, no watermark, no extra brand logos',
  ].filter(Boolean).join('. ');
  return detail;
}

export interface ImageSizeForRatio {
  promptSize: string;
}

export function imageSizeForRatio(ratio: PipelineConfig['aspectRatio']): string {
  if (ratio === '9:16') return '1024x1536';
  if (ratio === '16:9') return '1536x1024';
  return '1024x1024';
}

// ────────────────────── 3. 配乐规格 ──────────────────────

export interface BgmSpec {
  title: string;
  bpm: number;
  bars: number;
  style: 'gentle' | 'ballad' | 'lofi' | 'pop' | 'epic' | 'edm' | 'rock' | 'folk' | 'cn';
  chords: string[];
  drums: 'none' | 'ballad' | 'pop' | 'rock' | 'edm' | 'lofi';
  seed: number;
}

/** 按带货形式与成片时长生成确定性本地配乐参数（免版权，不调用外部音乐模型）。 */
export function buildBgmSpec(config: PipelineConfig, totalDurationSec: number): BgmSpec {
  const styleByMode: Record<SellingMode, BgmSpec['style']> = {
    smart_recommend: 'pop',
    talking_head: 'lofi',
    scenario_drama: 'ballad',
    image_text_mix: 'gentle',
  };
  const bpmByMode: Record<SellingMode, number> = {
    smart_recommend: 108,
    talking_head: 92,
    scenario_drama: 100,
    image_text_mix: 96,
  };
  const drumsByMode: Record<SellingMode, BgmSpec['drums']> = {
    smart_recommend: 'pop',
    talking_head: 'lofi',
    scenario_drama: 'ballad',
    image_text_mix: 'none',
  };
  const chordsByMode: Record<SellingMode, string[]> = {
    smart_recommend: ['C', 'G', 'Am', 'F'],
    talking_head: ['C', 'Am', 'F', 'G'],
    scenario_drama: ['Am', 'F', 'C', 'G'],
    image_text_mix: ['C', 'Am', 'F', 'G'],
  };
  const style = styleByMode[config.sellingMode] || 'pop';
  const bpm = bpmByMode[config.sellingMode] || 108;
  const bars = Math.min(64, Math.max(4, Math.ceil((Math.max(4, totalDurationSec) * bpm) / 60 / 4) + 1));
  return {
    title: `commerce-bgm-${config.sellingMode}`,
    bpm,
    bars,
    style,
    chords: chordsByMode[config.sellingMode] || ['C', 'G', 'Am', 'F'],
    drums: drumsByMode[config.sellingMode] || 'pop',
    seed: 20261223,
  };
}

// ────────────────────── 4. 时间线与 ClipProject ──────────────────────

export interface TimedShotInput {
  segId: string;
  text: string;
  /** 实测语音时长（秒） */
  speechDurationSec: number;
  /** 段间留白（秒，默认 0.25） */
  gapSec?: number;
}

export interface TimedShotSegment {
  segId: string;
  text: string;
  start: number;
  /** 语音在成片中的结束时间（字幕覆盖到此处） */
  speechEnd: number;
  /** 画面在成片中的结束时间（含段间留白） */
  end: number;
  duration: number;
  speechDurationSec: number;
}

/** 以实测配音时长排时间线；最后一段不额外加长画面，避免片尾空等。 */
export function computeTimedSegments(inputs: TimedShotInput[]): TimedShotSegment[] {
  let cursor = 0;
  return inputs.map((item, index) => {
    const speech = Math.max(0.6, Number(item.speechDurationSec) || 0);
    const gap = index === inputs.length - 1 ? 0 : Math.max(0, Math.min(2, Number(item.gapSec ?? 0.25)));
    const start = Number(cursor.toFixed(3));
    const speechEnd = Number((cursor + speech).toFixed(3));
    const end = Number((cursor + speech + gap).toFixed(3));
    cursor = end;
    return {
      segId: item.segId,
      text: item.text,
      start,
      speechEnd,
      end,
      duration: Number((end - start).toFixed(3)),
      speechDurationSec: speech,
    };
  });
}

export interface ClipTimelineItem {
  segId: string;
  start: number;
  duration: number;
  text: string;
  mediaFile?: string;
}

export interface BuildClipProjectOptions {
  audioLayers?: Array<{ file: string; start: number; end: number; volume?: number }>;
  bgmFile?: string;
  bgmVolume?: number;
}

/**
 * 产出 `clip_project` 能直接读写/渲染的 v2 视图工程。
 * 所有字段经 applyClipOp 校验，不再手拼旧版 `{text:{content}}` 结构导致渲染读不到字幕。
 */
export function buildClipProject(
  script: GeneratedScript,
  config: PipelineConfig,
  clips: Array<Record<string, unknown>>,
  timeline: ClipTimelineItem[],
  options: BuildClipProjectOptions = {},
): ClipProject {
  let project = createEmptyProject(`${script.title}-带货`);
  const apply = (op: string, args: Record<string, unknown>) => {
    const r = applyClipOp(project, op, args);
    if (!r.ok) throw new Error(`构建剪辑工程失败（${op}）：${r.error}`);
    project = r.project;
  };

  apply('create', {
    name: `${script.title}-带货`,
    size: SIZE_MAP[config.aspectRatio] || '1080x1920',
    fps: 30,
    quality: 'std',
    // 后台无人值守生产默认 CPU 编码：encoder=auto 在部分机器上探测到 NVENC 但实际会卡死，
    // 成片链路优先稳定可预期；用户仍可在剪辑模式手动切 auto。
    encoder: 'cpu',
  });

  if (clips.length) apply('add_clip', { clips });

  const totalDuration = timeline.length
    ? timeline[timeline.length - 1].start + timeline[timeline.length - 1].duration
    : script.totalDurationSec;

  if (timeline.length) {
    apply('add_text', {
      texts: timeline.map((item) => ({
        text: item.text,
        start: Number(item.start.toFixed(3)),
        end: Number((item.start + item.duration).toFixed(3)),
        position: 'bottom',
        safeArea: true,
        animation: 'fade',
        fontSizePx: config.aspectRatio === '16:9' ? 56 : 64,
        outlinePx: 8,
        bold: true,
      })),
    });
  }

  if (options.audioLayers?.length) {
    apply('add_audio', {
      audios: options.audioLayers.map((item) => ({
        file: item.file,
        start: Number(item.start.toFixed(3)),
        end: Number(item.end.toFixed(3)),
        ...(item.volume == null ? {} : { volume: item.volume }),
      })),
    });
  }

  if (options.bgmFile) {
    apply('set_bgm', {
      file: options.bgmFile,
      volume: options.bgmVolume ?? 0.22,
      duck: true,
    });
  }

  if (script.aigcLabel) {
    apply('add_text', {
      texts: [{
        text: 'AI生成',
        start: 0,
        end: Number(totalDuration.toFixed(3)),
        position: 'bottom',
        fontSizePx: 28,
        outlinePx: 2,
        color: '#ffffff',
        backColor: '#00000066',
        transform: { x: 0.38, y: -0.43, opacity: 0.8 },
      }],
    });
  }

  return project;
}

// ────────────────────── 5. 配套文案 ──────────────────────

export async function generateCopywriting(
  userId: string,
  script: GeneratedScript,
  product: ProductInput,
): Promise<{ title: string; tags: string[]; description: string }> {
  const model = findDefaultModel(userId);
  if (!model) return fallbackCopywriting(script, product);
  const raw = await callModel(model, [
    {
      role: 'system',
      content: `你是电商内容运营。为带货短视频生成发布配套文案。不夸大、不编造功效。严格 JSON：
{"title":"吸引人的标题","tags":["#话题1","#话题2","#话题3"],"description":"50字内种草文案"}`,
    },
    { role: 'user', content: `商品：${product.name}\n脚本标题：${script.title}\n口播：\n${script.segments.map((s) => s.text).join(' ')}` },
  ]).catch(() => '');
  try {
    const obj = JSON.parse((raw.match(/\{[\s\S]*\}/) || ['{}'])[0]);
    return {
      title: String(obj.title || script.title),
      tags: Array.isArray(obj.tags) ? obj.tags.map(String) : [],
      description: String(obj.description || ''),
    };
  } catch {
    return fallbackCopywriting(script, product);
  }
}

function fallbackCopywriting(script: GeneratedScript, product: ProductInput) {
  return {
    title: script.title,
    tags: [`#${product.name}`, '#好物推荐', '#种草'],
    description: script.segments.map((s) => s.text).join(' '),
  };
}
