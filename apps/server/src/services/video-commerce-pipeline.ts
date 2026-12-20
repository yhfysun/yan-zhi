/**
 * 电商带货短视频流水线（2026-12-19，融入 ClipForge C1/C2/C3/C7）。
 *
 * 全链路：商品输入 → 卖点提炼/脚本生成 → ★脚本闸门(confirm) → 分镜素材准备
 *        → 双档出片（免费快剪 / AI 成片）→ 配音+字幕+BGM → 导出 + 配套文案。
 *
 * ★ 复用现有底座（方案文档 §2.3 的判定）：
 *   - 脚本生成：memory-llm.callModel（同套模型池）
 *   - 免费素材：design-asset-openverse.searchOpenverseAssets（已集成）
 *   - 免费配音：edge-tts.edgeSpeak（已集成，0 元）
 *   - 合成出片：直接产出 ClipProject v2，交现有 clip_project 工具渲染（40+ 服务文件复用）
 *   - 商品数据：shop_product 表（image_url/title/category/attrs_json）
 *
 * ★ 不复制 ClipForge 源码（AGPL-3.0 传染性）——只借鉴产品流程。
 */
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { callModel, findDefaultModel } from './memory-llm.js';
import { searchOpenverseAssets } from './design-asset-openverse.js';
import { edgeSpeak, defaultEdgeVoice, listEdgeVoices } from '../mcp/edge-tts.js';
import { resolveArtifactDirFor } from '../host-bridge.js';
import { createLogger } from './logger.js';

const logger = createLogger('video-commerce');

// ────────────────────── 类型 ──────────────────────

export type SellingMode = 'smart_recommend' | 'talking_head' | 'scenario_drama' | 'image_text_mix';
export type ComposeTier = 'free' | 'ai';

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
  /** 配音性别/音色（免费档用 edge voice） */
  voiceGender?: 'female' | 'male';
  voiceName?: string;
  /** 背景音乐开关 */
  bgm?: boolean;
}

export const DEFAULT_PIPELINE_CONFIG: PipelineConfig = {
  sellingMode: 'smart_recommend',
  composeTier: 'free',
  aspectRatio: '9:16',
  voiceGender: 'female',
  bgm: false,
};

const SIZE_MAP: Record<PipelineConfig['aspectRatio'], string> = {
  '9:16': '1080x1920',
  '1:1': '1080x1080',
  '16:9': '1920x1080',
};

// ────────────────────── 1. 卖点提炼 + 脚本生成（C1）──────────────────────

const SCRIPT_SYSTEM = `你是短视频带货编导，擅长把商品卖点转化为高转化口播脚本。
要求：
- 开头 1 句钩子（3 秒内抓眼球，制造好奇/痛点共鸣）
- 中间 2-3 段痛点+演示（具体、有画面感）
- 结尾 1 句引导（评论/下单 CTA）
- 总时长 20-30 秒，每段标注作用与时长
严格按 JSON 输出，不要任何解释文字：
{"title":"视频标题","segments":[{"role":"钩子|痛点|演示|引导","text":"口播文案","durationSec":数字}]}`;

export async function generateScript(userId: string, product: ProductInput, config: PipelineConfig): Promise<GeneratedScript> {
  const model = findDefaultModel(userId);
  if (!model) throw new Error('未配置可用模型，无法生成脚本');

  const sellingModeLabel = SELLING_MODE_LABELS[config.sellingMode];
  const userPrompt = `商品名称：${product.name}
分类：${product.category || '未知'}
核心卖点：${product.sellingPoints || '请根据名称推断'}
带货形式：${sellingModeLabel}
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
  const title = extractTitle(raw) || `${product.name} 种草视频`;
  const totalDurationSec = segments.reduce((s, x) => s + x.durationSec, 0);
  return {
    title,
    segments,
    totalDurationSec,
    sellingMode: config.sellingMode,
    // AIGC 标识（C8）：AI 成片默认带标，免费快剪也带（素材为 CC 检索，成片仍为 AI 合成）
    aigcLabel: true,
  };
}

function parseScriptJson(raw: string): ScriptSegment[] {
  // 容错：从文本里抠出 JSON 块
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

// ────────────────────── 2. 分镜素材准备 + 免费快剪（C2 免费档）──────────────────────

export interface ComposeResult {
  /** 可直接交 clip_project 渲染的工程（写到会话产物目录） */
  projectJson: unknown;
  /** 产物目录（clip 工程文件所在） */
  projectDir: string;
  /** 口播时间轴（供字幕烧录 / 前端预览） */
  timeline: Array<{ segId: string; start: number; duration: number; text: string; mediaFile: string; audioFile?: string }>;
  tier: ComposeTier;
  aigcLabel: boolean;
}

/**
 * 免费快剪：openverse 检索真实素材 + edge TTS 配音 + 本地构建 ClipProject。
 * ★ 全程 0 模型调用（除脚本已在上一步生成），目标 ~2 分钟。
 */
export async function composeFree(userId: string, script: GeneratedScript, product: ProductInput, config: PipelineConfig, conversationId?: string): Promise<ComposeResult> {
  const dir = resolveArtifactDirFor({ conversationId, category: 'intermediate' }).dir;
  await fs.mkdir(dir, { recursive: true });
  const assetDir = `${dir}/commerce-assets`;
  await fs.mkdir(assetDir, { recursive: true });

  // 解析 edge 音色
  let voice = config.voiceName;
  if (!voice) {
    try {
      const voices = await listEdgeVoices();
      voice = defaultEdgeVoice(voices, config.voiceGender || 'female');
    } catch { voice = 'zh-CN-XiaoxiaoNeural'; }
  }

  // 检索关键词（按卖点脚本 + 商品分类）
  const searchQuery = buildAssetQuery(product);
  const searchRes = await searchOpenverseAssets(searchQuery, Math.max(script.segments.length, 4));
  const assets = searchRes.ok ? searchRes.results : [];
  logger.info(`[free-compose] openverse 命中 ${assets.length} 个素材 (q=${searchQuery})`);

  const clips: any[] = [];
  const texts: any[] = [];
  const timeline: ComposeResult['timeline'] = [];
  let cursor = 0;

  for (let i = 0; i < script.segments.length; i++) {
    const seg = script.segments[i];
    // 配音（edge TTS，免费）
    let audioFile: string | undefined;
    let segDuration = seg.durationSec;
    try {
      const tts = await edgeSpeak(seg.text, { voice: voice!, timeoutMs: 30000 });
      const af = `${assetDir}/voice-${i}.mp3`;
      await fs.writeFile(af, tts.buffer);
      audioFile = af;
      // edge 音频 24khz-48kbps mono mp3，粗略按时长估算：以脚本时长为准（渲染时音频轨对齐）
    } catch (e) {
      logger.warn(`[free-compose] TTS 第${i}段失败:`, e instanceof Error ? e.message : e);
    }

    // 素材：商品图优先（首镜），其余用 openverse 真实素材
    let mediaFile = '';
    if (i === 0 && product.imageUrl) {
      mediaFile = await downloadAsset(product.imageUrl, `${assetDir}/product-hero.jpg`);
    }
    if (!mediaFile) {
      const asset = assets[i % Math.max(assets.length, 1)];
      if (asset) mediaFile = await downloadAsset(asset.url, `${assetDir}/bg-${i}.jpg`);
    }
    if (!mediaFile) continue; // 无素材则跳过该段

    clips.push({
      id: `c${i + 1}`,
      file: mediaFile,
      label: seg.role,
      trimStart: 0,
      trimEnd: segDuration,
    });
    texts.push({
      id: `t${i + 1}`,
      text: { content: seg.text, start: cursor, duration: segDuration },
    });
    timeline.push({ segId: seg.id, start: cursor, duration: segDuration, text: seg.text, mediaFile, audioFile });
    cursor += segDuration;
  }

  if (!clips.length) throw new Error('免费快剪失败：未获取到任何可用素材（检查网络 / openverse 可达性）');

  const project = buildClipProject(script, config, clips, texts, timeline);
  return { projectJson: project, projectDir: dir, timeline, tier: 'free', aigcLabel: script.aigcLabel };
}

/**
 * AI 成片：走模型池生成画面（image slot）+ 现有 TTS 链路。
 * ★ 具体图像/视频生成由调用方（agent 的 media_edit / 图像工具）完成，
 *   本函数只准备 prompt 骨架与时间线；画面文件由 agent 回填。
 */
export async function composeAi(userId: string, script: GeneratedScript, product: InputProductForAi, config: PipelineConfig, conversationId?: string): Promise<{ prompts: Array<{ segId: string; prompt: string; referenceImage?: string; lockProduct: boolean }>; projectSkeleton: unknown }> {
  const dir = resolveArtifactDirFor({ conversationId, category: 'intermediate' }).dir;
  const prompts = script.segments.map((seg, i) => {
    // 商品本体锁定（C5）：首镜或带商品的镜头，prompt 加硬约束 + 传参考图
    const isProductShot = config.sellingMode === 'smart_recommend' || i === 0 || /商品|产品|实物/.test(seg.text);
    return {
      segId: seg.id,
      prompt: buildImagePrompt(seg, product, config),
      referenceImage: isProductShot ? product.imageUrl : undefined,
      // ★ 商品锁定：要求模型不改商品外观，只换背景/打光
      lockProduct: isProductShot,
    };
  });
  return { prompts, projectSkeleton: { dir, script, config } };
}

interface InputProductForAi extends ProductInput {}

// ────────────────────── 3. 配套文案生成（C10）──────────────────────

export async function generateCopywriting(userId: string, script: GeneratedScript, product: ProductInput): Promise<{ title: string; tags: string[]; description: string }> {
  const model = findDefaultModel(userId);
  if (!model) return fallbackCopywriting(script, product);
  const raw = await callModel(model, [
    { role: 'system', content: `你是电商内容运营。为带货短视频生成发布配套文案。严格 JSON：
{"title":"吸引人的标题","tags":["#话题1","#话题2","#话题3"],"description":"50字内种草文案"}` },
    { role: 'user', content: `商品：${product.name}\n脚本标题：${script.title}\n口播：\n${script.segments.map(s => s.text).join(' ')}` },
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
  return { title: script.title, tags: [`#${product.name}`, '#好物推荐', '#种草'], description: script.segments.map(s => s.text).join(' ') };
}

// ────────────────────── 内部工具（导出供单测：确定性、无网络/无 DB）──────────────────────

export const SELLING_MODE_LABELS: Record<SellingMode, string> = {
  smart_recommend: '智能推荐',
  talking_head: '真人口播',
  scenario_drama: '情景短剧',
  image_text_mix: '图文混剪',
};

export function buildAssetQuery(product: ProductInput): string {
  const base = product.category || product.name;
  return base.slice(0, 30) || 'product lifestyle';
}

export function buildImagePrompt(seg: ScriptSegment, product: ProductInput, config: PipelineConfig): string {
  const modeHint = config.sellingMode === 'talking_head' ? 'presenter holding product, eye contact, studio lighting'
    : config.sellingMode === 'scenario_drama' ? 'cinematic lifestyle scene, product as prop'
    : 'clean background, product hero shot, text overlay space';
  // ★ 商品锁定硬约束（C5）
  return `${modeHint}. Subject: ${product.name}. DO NOT modify the product's shape, color, text, or packaging — only change background and lighting.`;
}

/** 产出与现网兼容的 ClipProject v2（仅 clips/layers/texts/output，渲染交 clip_project 工具） */
export function buildClipProject(script: GeneratedScript, config: PipelineConfig, clips: any[], texts: any[], timeline: ComposeResult['timeline']): unknown {
  const size = SIZE_MAP[config.aspectRatio] || '1080x1920';
  const totalDur = timeline.length ? timeline[timeline.length - 1].start + timeline[timeline.length - 1].duration : script.totalDurationSec;
  if (script.aigcLabel) {
    texts.push({
      id: 't-aigc',
      text: { content: 'AI生成', start: 0, duration: totalDur, x: 0.82, y: 0.92, fontSize: 28, color: '#ffffff', opacity: 0.7 },
    });
  }
  return {
    version: 2,
    name: `${script.title}-带货`,
    updatedAt: Date.now(),
    output: { size, fps: 30, encoder: 'auto' },
    clips,
    layers: [],
    texts,
  };
}

async function downloadAsset(url: string, dest: string): Promise<string> {
  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!resp.ok) return '';
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length < 100) return '';
    await fs.writeFile(dest, buf);
    return dest;
  } catch (e) {
    logger.warn(`[commerce] 素材下载失败 ${url}:`, e instanceof Error ? e.message : e);
    return '';
  }
}
