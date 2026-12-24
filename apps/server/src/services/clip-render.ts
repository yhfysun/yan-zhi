// 剪辑工程 → ffmpeg 渲染 —— 剪辑模式的**唯一渲染出口**。
//
// 为什么单独一层（而不是让 UI 自己拼 ffmpeg 命令）：
//   ① UI 与智能体共用同一份工程，渲染必须也只有一份实现，否则「同一份 json 出两种成片」；
//   ② 渲染是本链路唯一不可单测的部分（要真跑 ffmpeg），所以把**可测的部分**（滤镜串构造、
//      时长换算）抽成纯函数 `buildRenderPlan`，`renderClipProject` 只负责执行；
//   ③ 与既有 media_edit 的关系：这里是「多段 + 字幕 + BGM」的组合渲染，
//      单段加工仍走 media_edit（不重复实现两套同样的滤镜逻辑）。
//
// ★ 已知铁律（沿用 media_edit / media_compose 的实测教训）：
//   · 有 `-map` 时 ffmpeg 默认流选择被禁用 → 视频流必须显式映射，否则可能只出音轨；
//   · anullsrc 是无限源，必须显式 `-t`（只靠 -shortest 在 ffmpeg 9.0 不生效）；
//   · concat 前各段规格必须一致 → 本模块统一先 normalize（scale+crop+setsar+fps）；
//   · moov 必须前置（`-movflags +faststart`），否则应用内预览要下完整文件才开播。

import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { runCmd } from './exec-cmd.js';
import { getPlatformAdapter } from '@yan-zhi/core';
import { currentDeviceExecution } from './device-execution.js';
import { dirnameAnyPath } from './path-any.js';
import { parseSrt, buildAss, SUBTITLE_ANIMATION_PRESETS } from '../mcp/subtitle-style.js';
import {
  MASK_KEYS, AUDIO_EFFECTS, COLOR_EFFECTS, effectFilter, fxFilter, buildPiecewiseExpr, easePointList,
  overlayAnchorOf, blendModeOf, effectLayerOf, speedCurveDuration, speedSlices, SPEED_SLICES,
  compoundCacheKey, type BlendModeId,
} from '@yan-zhi/shared';
import { buildMaskFilter, flattenMaskPath, polygonAlphaExpr } from './clip-mask.js';
import { hslCube } from './clip-hsl.js';
import { trackToCropExpr } from './clip-crop-track.js';
import type { ClipProject, ClipSegment, ClipText, ClipOverlay, ExportQuality } from './clip-project.js';
import { normalizeInterpolate } from './clip-project.js';
import {
  buildProjectV3ForWrite,
  isLoadedV3,
  materializeTrackTimes,
  v2ViewsOfV3,
  validateProjectV3,
  type AudioItem,
  type ClipItem,
  type ClipProjectV3,
  type CompoundItem,
  type Track,
  type TrackItem,
} from './clip-project-v3.js';

const EPS_NUM = 1e-6;

export interface RenderProbeResult {
  hasAudio: boolean;
  durationSec: number;
  width: number;
  height: number;
}

/**
 * 探测媒体元数据（时长/分辨率/有无音轨）—— **单一出口**。
 *
 * ★★★ 为什么必须只有一个实现：探测是"时间轴按真实时长排布"的依据，
 *   而这个依据要供三处用：渲染计划（本文件）、`clip_project` 工具、`/api/clip/probe`（前端时间轴）。
 *   三处各写一份必然会漂移 —— 症状是"模型算的时长与 UI 显示的不一致"，且都不报错。
 *   （此前 probeMedia 是 api-tool-executor 的私有函数，路由层根本用不到。）
 */
export function parseProbeJson(out: string): { hasAudio: boolean; durationSec: number; width: number; height: number } {
  try {
    const j = JSON.parse(out) as {
      streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
      format?: { duration?: string };
    };
    const streams = j.streams || [];
    const v = streams.find((s) => s.codec_type === 'video');
    const dur = Number(j.format?.duration);
    return {
      hasAudio: streams.some((s) => s.codec_type === 'audio'),
      durationSec: Number.isFinite(dur) && dur > 0 ? dur : 0,
      width: Number(v?.width) || 0,
      height: Number(v?.height) || 0,
    };
  } catch {
    return { hasAudio: false, durationSec: 0, width: 0, height: 0 };
  }
}

/** ffprobe 参数（各处必须一致，否则解析出来的字段口径不同）。 */
export function probeArgs(file: string): string[] {
  return ['-v', 'error', '-show_entries', 'format=duration', '-show_entries', 'stream=index,codec_type,width,height', '-of', 'json', file];
}

export interface RenderPlanStep {
  /** 人类可读的步骤说明（进度与排障用） */
  label: string;
  args: string[];
  /** 本步预期产出（绝对路径） */
  out: string;
}

/** 需要调用方先落盘的中间文本文件（纯函数层不写磁盘）。 */
export interface RenderAsset {
  file: string;
  content: string;
}

export interface RenderPlan {
  steps: RenderPlanStep[];
  /** 跑 steps 之前必须先写好的文本文件（concat 清单 / SRT / ASS） */
  assets: RenderAsset[];
  totalDuration: number;
  /** 封面图（导出时顺带抽的一帧）；preview 档不生成。
   *  ★ 单独一条、不塞进 steps：steps 的不变式是「末步产物 = 成片」，混进截图会打破它。 */
  cover?: { out: string; args: string[] };
}

export interface BuildPlanInput {
  project: ClipProject;
  /** 每段实测时长（秒），键为 clip.id 或 file */
  durations: Record<string, number>;
  /** 每段是否有音轨 */
  hasAudio: Record<string, number | boolean>;
  /** 中间与产出目录（临时文件都落这里） */
  workDir: string;
  /** 成片输出文件（绝对路径） */
  outFile: string;
  /** BGM 文件存在性由调用方保证；此处只用于是否生成混音步骤 */
  bgmFile?: string;
  /** 素材可解析性：已知不含视频流的图片素材（走 kenburns 分支） */
  imageFiles?: string[];
  /** 预览档：更快的 preset 与更高 crf */
  fast?: boolean;
  /** 本次导出的质量档（覆盖工程设置）；缺省用 project.output.quality，再缺省 std */
  quality?: ExportQuality;
  /** 是否顺带导出封面（缺省：非预览档就导） */
  cover?: boolean;
  /** 硬件编码器（P1-9）：null/缺省 = CPU；可用性由调用方探测后传入 */
  hwEncoder?: HwEncoder | null;
  /**
   * 多轨（S2）：本计划以**已合成好的视频文件**作为成片底片，跳过分段加工与拼接，
   * 只跑后续阶段（画中画/特效/字幕/音效链/音频层/BGM）。仅供 buildTrackPlan 内部使用。
   */
  precomposed?: { file: string; duration: number };
  /** 复合片段内部成片的稳定缓存目录；缺省落系统临时目录，跨单次渲染保留。 */
  compoundCacheDir?: string;
  /** 远程壳执行时禁止用服务器 fs 探测/创建路径；目录与写入由异步执行层负责。 */
  hostFilesystemDisabled?: boolean;
}

/**
 * 段有效时长（秒）：裁剪区间 / 变速后的时长。
 *
 * ★ 必须夹到源片长（rawDuration > 0 时）：trimEnd 写超了不夹的话，
 *   ① 时间轴累计会算出一个不存在的时间轴长度；
 *   ② 以 segDur 推算的 `fade=t=out:st=` 会落在成片之后 → 淡出静默不生效
 *      （ffmpeg 不报错，只是看不到效果）。探测失败（rawDuration=0）时不能夹，否则时长归零。
 */
/** 段被裁后的**源**时长（秒，未变速）。切片变速与时长换算都从这里出发。 */
export function trimmedSourceLength(seg: ClipSegment, rawDuration: number): number {
  const ts = seg.trimStart ?? 0;
  let te = seg.trimEnd ?? (rawDuration > 0 ? rawDuration : ts);
  if (rawDuration > 0) te = Math.min(te, rawDuration);
  return Math.max(0, te - ts);
}

export function segmentDuration(seg: ClipSegment, rawDuration: number): number {
  const trimmed = trimmedSourceLength(seg, rawDuration);
  // ★ 曲线变速的时长必须与渲染用同一份切片数学（speedCurveDuration），否则
  //   时间轴长度 / 字幕时间 / 成片长度三者对不上，且完全不报错。
  if (seg.speedCurve?.length) return speedCurveDuration(seg.speedCurve, trimmed);
  const sp = seg.speed && seg.speed > 0 ? seg.speed : 1;
  return trimmed / sp;
}

/**
 * 单段倒放的长度上限（秒）。
 *
 * ★ 为什么必须有：ffmpeg 的 `reverse` 滤镜会把**整段的所有帧**读进内存再倒序输出。
 *   1080x1920 的 yuv420p 一帧约 3MB，30fps 下 10 秒 ≈ 900MB —— 再长就有把桌面端
 *   子进程拖到 OOM 的风险，而 OOM 的表现是"进程消失"，完全看不出是倒放引起的。
 *   短视频里的倒放基本都在 1~3 秒，落在上限内；超长的让用户先裁短。
 */
export const REVERSE_MAX_SEC = 10;

/** 导出质量档（crf 越小越清晰、体积越大；audioK 为音轨码率）。 */
export interface QualityPreset {
  label: string;
  crf: number;
  preset: string;
  audioK: number;
}

/** 硬件编码器 id（P1-9）。null = CPU（libx264）。 */
export type HwEncoder = 'nvenc' | 'qsv' | 'amf';

/**
 * 视频编码参数（P1-9 硬件编码）。
 * ★ 硬件编码没有 crf，用各自的恒定质量参数近似：nvenc `-cq` / qsv `-global_quality` / amf `-qp`。
 *   数值沿用质量档的 crf（三档 18/21/28）—— 三家刻度与 x264 不完全等价，但相对关系成立。
 */
export function videoEncodeArgs(q: { crf: number; preset: string }, fast: boolean, hw: HwEncoder | null): string[] {
  const crf = fast ? 30 : q.crf;
  if (hw === 'nvenc') return ['-c:v', 'h264_nvenc', '-preset', fast ? 'p1' : 'p5', '-cq', String(crf), '-pix_fmt', 'yuv420p'];
  if (hw === 'qsv') return ['-c:v', 'h264_qsv', '-global_quality', String(crf), '-pix_fmt', 'yuv420p'];
  if (hw === 'amf') {
    return ['-c:v', 'h264_amf', '-quality', fast ? 'speed' : 'balanced', '-rc', 'cqp',
      '-qp_i', String(crf), '-qp_p', String(crf), '-pix_fmt', 'yuv420p'];
  }
  return ['-c:v', 'libx264', '-preset', fast ? 'veryfast' : q.preset, '-crf', String(crf), '-pix_fmt', 'yuv420p'];
}

export const QUALITY_PRESETS: Record<ExportQuality, QualityPreset> = {
  low: { label: '省流（体积小）', crf: 28, preset: 'veryfast', audioK: 128 },
  std: { label: '推荐（均衡）', crf: 21, preset: 'medium', audioK: 192 },
  high: { label: '高清（体积大）', crf: 18, preset: 'medium', audioK: 256 },
};

/** 目录名安全化（避免中文/空格进 ffmpeg 路径引发转义分支）。 */
function safeStem(s: string): string {
  return s.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 40) || 'clip';
}

/** subtitles 滤镜路径转义（Windows 盘符冒号是 filtergraph 特殊字符）。 */
export function escFilterPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:');
}

/**
 * 构造渲染计划（**纯函数**，不碰磁盘不跑命令 → 可脱机单测）。
 *
 * 渲染链路（段 → 拼接 → 字幕/BGM）：
 *   ① 每段加工成同规格 mp4（裁剪/变速/调色/淡入淡出/图片运镜/配音替换）；
 *   ② concat demuxer 直拼（规格已统一，-c copy 必过）；
 *   ③ 字幕：SRT→（有动画则 ASS）烧录；无字幕跳过；
 *   ④ BGM：与原声混音（可闪避）；无 BGM 跳过。
 */

/**
 * 构造一个片段的完整滤镜链（**渲染与实时预览共用**）。
 *
 * ★★★ 为什么必须共享（2026-10-07 用户报「边剪辑边预览没有？」）：
 *   预览与导出若各写一套滤镜逻辑，必然漂移 —— 用户会看到"预览挺好、导出不一样"，
 *   而且这种不一致几乎没有现场证据。本函数是**唯一**的段滤镜定义处。
 *
 * 滤镜顺序（每一步都有理由，别随意调换）：
 *   normVf（统一规格）→ 裁剪回填 → 关键帧运镜（zoompan）→ 蒙版（geq 依赖已确定的 W/H）
 *   → 调色 → 淡入淡出 → format=yuv420p
 * ★ 透明度关键帧**不在这里**：它需要垫黑底合成（yuv420p 无 alpha，直接改 alpha 会被
 *   丢掉——实测踩过），必须拆成 filter_complex（见 assembleSegmentChain）。
 */
/**
 * 手动调色 → ffmpeg 滤镜串（亮度/对比/饱和/色温/锐化/暗角）。
 *
 * ★ 全默认时返回空数组（不往链路里塞无效滤镜 —— 每多一个滤镜都要重新解码一遍）。
 * ★ 顺序：eq（整体明暗）→ colorbalance（色温）→ unsharp（锐化）→ vignette（暗角）。
 *   vignette 必须最后：它是按"画面边缘"算的，先压暗再做锐化会把暗角糊开。
 */
export function buildAdjustFilters(adj: ClipSegment['adjust']): string[] {
  if (!adj) return [];
  const out: string[] = [];
  const b = adj.brightness ?? 0, c = adj.contrast ?? 1, s = adj.saturation ?? 1;
  if (Math.abs(b) > 0.001 || Math.abs(c - 1) > 0.001 || Math.abs(s - 1) > 0.001) {
    out.push(`eq=brightness=${b.toFixed(3)}:contrast=${c.toFixed(3)}:saturation=${s.toFixed(3)}`);
  }
  const t = adj.temperature ?? 0;
  if (Math.abs(t) > 0.001) {
    // 暖：抬红压蓝；冷：反过来。系数 0.15 是"能看出冷暖但不脏"的实测值
    out.push(`colorbalance=rs=${(t * 0.15).toFixed(3)}:bs=${(-t * 0.15).toFixed(3)}`);
  }
  const sh = adj.sharpness ?? 0;
  if (sh > 0.001) out.push(`unsharp=5:5:${(sh * 1.5).toFixed(3)}:5:5:0`);
  const vg = adj.vignette ?? 0;
  if (vg > 0.001) out.push(`vignette=angle=PI/${(5 - 3 * vg).toFixed(2)}`);
  return out;
}

/**
 * 基础美颜（**非 AI**，全画面生效）→ ffmpeg 滤镜串。
 *
 * · 柔肤 smooth：`boxblur` 轻度模糊（luma_radius 1~3，随 0~1 线性放大到 2 倍再取整）。
 * · 美白 whiten：`eq` 提亮 + 轻微降饱和（亮 0~0.06、饱和 1~0.92）。
 * ★ 不识别面部：整帧一起糊/提亮，背景与五官同样被处理（与剪映的人脸磨皮不是一个量级）。
 * ★ 两项都为 0/缺省 → 返回空数组，滤镜串与历史逐字节一致。
 * ★ 位置（见 buildSegmentFilters 调用处）：调色/adjust **之后**、结构类特效（FX）与
 *   淡入淡出之前 —— 先定色调再柔化质感；反过来调色的对比/锐化会把柔肤效果抵掉。
 *   蒙版更早，所以柔化不会糊掉蒙版边缘。
 */
export function buildBeautyFilters(beauty: ClipSegment['beauty']): string[] {
  if (!beauty) return [];
  const out: string[] = [];
  const sm = Math.min(1, Math.max(0, beauty.smooth ?? 0));
  if (sm > 0.001) {
    const r = 1 + Math.round(2 * sm); // 1~3
    out.push(`boxblur=luma_radius=${r}:luma_power=1`);
  }
  const wh = Math.min(1, Math.max(0, beauty.whiten ?? 0));
  if (wh > 0.001) {
    out.push(`eq=brightness=${(0.06 * wh).toFixed(3)}:saturation=${(1 - 0.08 * wh).toFixed(3)}`);
  }
  return out;
}

export function buildSegmentFilters(opts: {
  seg: ClipSegment;
  /** 段内有效时长（秒，已含变速） */
  segDur: number;
  isImage: boolean;
  W: number;
  H: number;
  fps: number;
  keyFilterOf?: (id: string) => string | null;
  /** 强制覆盖该段的恒定倍速（曲线变速的第一阶段要用 1 倍先出整段） */
  speedOverride?: number;
  /** 路径蒙版烘好的 PNG（P1-4；无路径蒙版时为空） */
  maskFile?: string;
  /** HSL 分色生成好的 .cube（P1-6；无色带时为空） */
  hslFile?: string;
  /**
   * 补帧方式（2026-11-02）：把**视频段**升到工程 fps 时用 minterpolate 代替 fps 帧复制。
   * off/缺省 = 老行为（逐字节不变）；blend/mci 见 clip-project 的 output.interpolate 注释。
   * ★ 图片段不走这里：zoompan 直接按目标 fps 生成帧，没有"源帧率"可插。
   */
  interpolate?: 'off' | 'blend' | 'mci';
}): string[] {
  const { seg, segDur, isImage, W, H, fps } = opts;
  const speedEff = opts.speedOverride ?? seg.speed ?? 1;
  const filters: string[] = [];

  // ★★ 旋转/镜像必须排在**规格化之前**：转 90° 后宽高互换，若先归一化到 W×H 再旋转，
  //   输出会变成 H×W → concat 时规格不一致（拼接失败或被迫重编码），
  //   而且失败点在"拼接"这一步，报错完全指不到这里。
  //   放在最前面则"先转正、再按工程画幅补边裁切"，语义与用户直觉一致。
  const rot = seg.rotate ?? 0;
  if (rot === 90) filters.push('transpose=1');
  else if (rot === 180) filters.push('transpose=1', 'transpose=1');
  else if (rot === 270) filters.push('transpose=2');
  if (seg.flip === 'h') filters.push('hflip');
  else if (seg.flip === 'v') filters.push('vflip');
  else if (seg.flip === 'both') filters.push('hflip', 'vflip');

  const kf = seg.keyframes;
  // 运镜关键帧（缩放/位移）对图片素材跳过：kenburns 本身就是运镜，两个 zoompan 串联会复合叠加
  const hasZoomPan = !isImage && !!kf?.some((k) => (k.scale != null && Math.abs(k.scale - 1) > 0.001) || (k.offsetX != null && k.offsetX !== 0) || (k.offsetY != null && k.offsetY !== 0));

  if (isImage) {
    // 图片运镜：先放大 4 倍再 zoompan（直接 zoom 会因亚像素抖动明显）
    const frames = Math.max(2, Math.round(segDur * fps));
    const dir = seg.kenburns?.direction === 'out' ? 'out' : seg.kenburns?.direction === 'none' ? 'none' : 'in';
    const stepZ = (0.25 / frames).toFixed(6);
    // ★ direction='none' → 恒 1 倍：定格帧/纯静图要的是不动，不是慢推
    const zExpr = dir === 'none'
      ? '1'
      : dir === 'out'
        ? `if(eq(on,1),1.25,max(zoom-${stepZ},1.0))`
        : `min(zoom+${stepZ},1.25)`;
    // 输入已在 planSegmentStage 按目标 fps 循环成 frames 帧；这里每帧只产 1 帧（d=1），
    // 避免 d=frames 对每个输入帧再展开一次导致 frames² 解码/编码。
    filters.push(`scale=${W * 4}:-2`, `zoompan=z='${zExpr}':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${W}x${H}:fps=${fps}`);
    filters.push('setsar=1');
  } else {
    // ★ 这是段链里**唯一**把素材升到工程帧率的位置。
    //   interpolate=off（缺省）时保持 fps=N（复制帧），滤镜串与历史逐字节一致；
    //   blend/mci 时换成 minterpolate —— 非 AI（不是 RIFE）：blend 只做时间混合（快），
    //   mci 是运动补偿光流（慢，可能伪影）。源帧率不低于输出时它自然近似原样。
    const rate = opts.interpolate && opts.interpolate !== 'off'
      ? `minterpolate=fps=${fps}:mi_mode=${opts.interpolate}${opts.interpolate === 'mci' ? ':mc_mode=aobmc:vsbmc=1' : ''}`
      : `fps=${fps}`;
    filters.push(`scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,${rate}`);
  }

  // ★ 画面裁剪（取景）：裁子区域后回填画幅（fill 不变形）——蒙版/字幕坐标不受影响
  if (seg.crop) {
    const c = seg.crop;
    // 动态跟随（P2-4 增强）：有 ≥2 点的 track 时用 x/y 表达式逐帧移动窗口；否则保持静态写法。
    // ★ 时间基准：本滤镜排在 setpts=PTS/speed 之后（见下方变速注释），所以 crop 的 `t`
    //   是**变速后的段内时间**；表达式内部用 `t/segDur` 归一化，与 track 的 0~1 定义域对齐。
    //   trim 走输入侧 -ss/-t，源时间戳已重基到 0 —— 三者的组合口径见 trackToCropExpr 注释。
    const expr = c.track && c.track.length >= 2
      ? trackToCropExpr(c.track, { w: c.w ?? 1, h: c.h ?? 1, dur: segDur })
      : null;
    if (expr) {
      // 表达式含逗号 → 必须用单引号包住，否则 filtergraph 会把它当分隔符
      filters.push(
        `crop=iw*${c.w?.toFixed(4)}:ih*${c.h?.toFixed(4)}:x='${expr.x}':y='${expr.y}'`,
        `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1`,
      );
    } else {
      filters.push(
        `crop=iw*${c.w?.toFixed(4)}:ih*${c.h?.toFixed(4)}:iw*${c.x?.toFixed(4)}:ih*${c.y?.toFixed(4)}`,
        `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1`,
      );
    }
  }

  // ★ 关键帧运镜：放大 4 倍后 zoompan，z/x/y 都是分段线性表达式（变量 ot = 输出时间秒；
  //   归一化 t(0~1) 换算成 (ot/段长) 进表达式，与 buildPiecewiseExpr 的 0~1 定义域对齐）
  if (hasZoomPan && kf) {
    const tVar = `(ot/${segDur.toFixed(6)})`;
    const hasOffset = kf.some((k) => (k.offsetX != null && k.offsetX !== 0) || (k.offsetY != null && k.offsetY !== 0));
    // ★ 逐属性取点 → 走 easePointList 把缓动采样成更多线性点（线性段不插点，长度不变）
    const curve = (pick: (k: NonNullable<typeof kf>[number]) => number | undefined) =>
      easePointList(
        kf.filter((k) => pick(k) != null).map((k) => ({ t: k.t, v: pick(k)!, ease: k.ease, bezier: k.bezier })),
      );
    let zExpr = buildPiecewiseExpr(curve((k) => k.scale), tVar);
    // ★ 只有位移没有缩放时 zoom=1 没有画面外的内容可移 → 兜底放大 1.2 倍留出位移余量
    if (hasOffset) zExpr = `max(${zExpr},1.2)`;
    const xExpr = `${kf.some((k) => k.offsetX) ? `(${buildPiecewiseExpr(curve((k) => k.offsetX), tVar)})*iw/zoom+` : ''}iw/2-(iw/zoom/2)`;
    const yExpr = `${kf.some((k) => k.offsetY) ? `(${buildPiecewiseExpr(curve((k) => k.offsetY), tVar)})*ih/zoom+` : ''}ih/2-(ih/zoom/2)`;
    filters.push(`scale=${W * 4}:-2`);
    filters.push(`zoompan=z='${zExpr}':x='${xExpr}':y='${yExpr}':d=1:s=${W}x${H}:fps=${fps}`, 'setsar=1');
  }

  // ★ 蒙版紧跟规格化：geq 的 X/Y/W/H 依赖已确定的画面尺寸；
  //   且必须早于 format=yuv420p（yuv 无 alpha 通道，否则蒙版被丢弃）
  const mf = seg.mask
    ? buildMaskFilter(seg.mask, opts.keyFilterOf, {
      segDur,
      ...(opts.maskFile ? { pathFile: opts.maskFile } : {}),
      W, H,
    })
    : null;
  if (mf) filters.push(mf);

  // ★★ 调色走效果库注册表（2026-10-21 修）：此处原有一份手写的 7 项 COLOR_PRESETS，
  //   而 UI/工具侧能选 32 项 —— 选到不在那 7 项里的滤镜（黄昏/青橙/素描…）会**静默回退成"鲜艳"**，
  //   用户只觉得"选什么都一个样"却查不出原因。注册表才是唯一真相源，缺项应当没有效果而不是错效果。
  if (seg.colorPreset && seg.colorPreset !== 'none') {
    const cf = effectFilter(seg.colorPreset, COLOR_EFFECTS);
    if (cf) {
      const st = seg.colorStrength ?? 1;
      if (st >= 0.999) filters.push(cf);
      else if (st > 0.001) {
        // ★ 预设强度：原片与"上过滤镜的画面"按比例混合。
        //   为什么用 blend 而不是逐个参数插值：预设里有 noise/vignette 这类**无法线性插值**
        //   的效果（半个噪点没有意义），只有对画面混合才通用。
        filters.push(
          `format=yuv420p,split[csA][csB];[csB]${cf}[csF];[csA][csF]blend=all_mode=normal:all_opacity=${st.toFixed(3)}`,
        );
      }
      // st ≈ 0 → 什么都不加（等价原片）
    }
  }
  // ★ HSL 分色（P1-6）：由色带参数生成 3D LUT（本机 ffmpeg 没有 HSL 分色滤镜）。
  //   放在用户 LUT 之前：先按色相修正，再上整体风格。
  if (opts.hslFile) filters.push(`lut3d=file='${escFilterPath(opts.hslFile)}'`);
  // ★ 3D LUT（P1-5）：先建立整体风格，再叠手动调节（与剪映的"LUT→微调"顺序一致）。
  //   强度 <1 时和 colorStrength 同一套做法：原片与 LUT 结果按比例混合
  //   （lut3d 本身没有强度参数，逐参数插值对 3D LUT 不成立）。
  if (seg.lut?.file) {
    const lf = `lut3d=file='${escFilterPath(seg.lut.file)}'`;
    const st = seg.lut.strength ?? 1;
    if (st >= 0.999) filters.push(lf);
    else if (st > 0.001) {
      filters.push(
        `format=yuv420p,split[luA][luB];[luB]${lf}[luF];[luA][luF]blend=all_mode=normal:all_opacity=${st.toFixed(3)}`,
      );
    }
  }
  // 手动调节叠在预设**之上**：用户是想先在风格上调，再微调明暗
  filters.push(...buildAdjustFilters(seg.adjust));
  // ★ 基础美颜（非 AI，全画面）排在调色/adjust 之后、结构类特效之前：
  //   先定色调再做质感柔化（柔肤是模糊，若在调色前，后面的对比/锐化会把柔化抵掉）；
  //   而蒙版更早（柔化不糊蒙版边缘）、fade 更晚（黑场过渡不被柔化）。
  filters.push(...buildBeautyFilters(seg.beauty));

  // ★ 动态特效（FX）排在调色之后、淡入淡出之前：
  //   先定色调再上结构类效果（扫描线/马赛克/残影），否则"调色"会把特效的纹理一起洗掉；
  //   而 fade 必须最后 —— 它是整段黑场过渡，被特效再处理一遍就不均匀了。
  if (seg.fx && seg.fx !== 'none') {
    const fx = fxFilter(seg.fx, W, H, seg.fxParams);
    if (fx) filters.push(fx);
  }
  // 变速：对已统一的帧率做 setpts（必须在 scale 之后）
  const speed = isImage ? 1 : speedEff;
  if (Math.abs(speed - 1) > 0.001) {
    const ptIdx = filters.findIndex((f) => f.startsWith('scale='));
    filters.splice(ptIdx + 1, 0, `setpts=PTS/${speed.toFixed(6)}`);
  }
  // ★ 倒放排在淡入淡出**之前**：reverse 只是把帧序列倒过来，淡入淡出仍按"成片时间"生效，
  //   否则倒放后原本的淡出会跑到开头（用户看到的与设置不符，且不报错）。
  //   ★ reverse 会把整段帧读进内存 → 段长上限由 buildRenderPlan 把关（REVERSE_MAX_SEC）。
  if (seg.reverse && !isImage) filters.push('reverse');
  if (seg.fadeIn) filters.push(`fade=t=in:st=0:d=${seg.fadeIn}`);
  if (seg.fadeOut) filters.push(`fade=t=out:st=${Math.max(0, segDur - seg.fadeOut).toFixed(3)}:d=${seg.fadeOut}`);
  filters.push('format=yuv420p');
  return filters;
}

/**
 * 透明度关键帧的 alpha 表达式（geq 的 a= 参数值；T = 帧时间秒）。
 * 返回 null = 该段没有有效透明度关键帧。
 * ★ 只挑真正改透明度的点：全是 1 的点列生成"恒 255"没有意义。
 */
export function opacityKfExpr(seg: ClipSegment, segDur: number): string | null {
  const kf = seg.keyframes;
  if (!kf?.length) return null;
  const withOpacity = kf.filter((k) => k.opacity != null);
  // 没有任何一点把透明度压到 1 以下 → 不需要垫黑底合成（不付 geq 的性能代价）
  if (!withOpacity.some((k) => k.opacity! < 0.999)) return null;
  // ★★★ 必须带上**所有**给了 opacity 的点（含 =1 的起点锚）。
  //   此前只取 <0.999 的点：`[{t:0,opacity:1},{t:1,opacity:0}]` 会只剩一个点，
  //   buildPiecewiseExpr 对单点返回常量 → 表达式恒为 0 → **整段画面全黑**，
  //   而且 ffmpeg 不报错。缓动更依赖端点锚，这里一并修掉。
  const pts = easePointList(withOpacity.map((k) => ({ t: k.t, v: k.opacity!, ease: k.ease, bezier: k.bezier })));
  return buildPiecewiseExpr(pts, `(T/${segDur.toFixed(6)})`);
}

export interface SegmentVideoChain {
  /** -vf 用的滤镜串（fcHead 为 null 时有效） */
  vf: string | null;
  /** filter_complex 的视频段前缀（透明度关键帧需要垫黑底合成时非 null），产物流标签 [v0] */
  fcHead: string | null;
  /** 视频产物流标签（'-map' / filter_complex 引用用） */
  vLabel: string;
}

/**
 * 装配片段的视频滤镜链 —— 渲染与预览**共用**的第三层（vf 或 垫黑底 filter_complex）。
 *
 * ★ 为什么要有这一层：透明度关键帧必须把带 alpha 的画面 overlay 到黑底上，
 *   单条 -vf 做不到（需要第二个输入 color 源）。没有这一层的话，渲染与预览要各自
 *   拼一遍 fc 字符串 —— 又是两份必然漂移的实现。
 */
export function assembleSegmentChain(opts: {
  seg: ClipSegment;
  segDur: number;
  isImage: boolean;
  W: number;
  H: number;
  fps: number;
  keyFilterOf?: (id: string) => string | null;
  /** 路径蒙版烘好的 PNG（P1-4） */
  maskFile?: string;
  /** HSL 分色生成好的 .cube（P1-6） */
  hslFile?: string;
  /** 补帧方式（2026-11-02，渲染出口传工程 output.interpolate；预览/缺省由 off 保持原行为） */
  interpolate?: 'off' | 'blend' | 'mci';
}): SegmentVideoChain {
  const filters = buildSegmentFilters(opts);
  const opExpr = opacityKfExpr(opts.seg, opts.segDur);
  // ★ vf 路径的输出标签是 'v'（调用方包成 [0:v]<vf>[v]）；fc 路径 fcHead 产出 [v0]。
  //   不能把输入标签 '0:v' 当输出标签 —— map 到 [0:v] 会把未加工的原始流一并输出（实测踩过）。
  if (!opExpr) return { vf: filters.join(','), fcHead: null, vLabel: 'v' };
  const fcHead =
    `[0:v]${filters.join(',')},format=yuva420p,` +
    `geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='255*clip(${opExpr},0,1)'[kfg];` +
    `color=c=black:s=${opts.W}x${opts.H}:r=${opts.fps}[kbg];` +
    `[kbg][kfg]overlay=x=0:y=0:eof_action=repeat:shortest=1,format=yuv420p`;
  return { vf: null, fcHead, vLabel: 'v0' };
}

/**
 * 画中画层的滤镜与位置 —— 渲染（表达式）与抽帧预览（采样后的数字）**共用**。
 *
 * 入参既可以是数字也可以是 ffmpeg 表达式：
 *   · scaleW   目标宽度（数字=像素；表达式=逐帧求值，自动加 eval=frame）
 *   · rotation 旋转角度（度）；启用时画布按 1.5 倍**对称**外扩，避免任何角度切角
 *   · opacity  不透明度 0~1；常量走 colorchannelmixer，表达式走 geq 逐帧 alpha
 *   · xFrac/yFrac 中心偏移（-0.5~0.5，0=居中）；给了就用它，否则退回九宫格锚点
 *
 * ★ 旋转外扩后 overlay_w 是外扩框宽度，视觉块居中外扩框 → 非居中锚点要补 ±overlay_w/6，
 *   否则右下角的画中画会整体内缩一圈（差 25% 宽度，肉眼看得出）。
 */
export function overlayLayerChain(o: {
  scaleW: string;
  rotation?: string | null;
  opacity?: string | null;
  xFrac?: string | null;
  yFrac?: string | null;
  anchor: { x: string; y: string };
  centerX?: boolean;
  centerY?: boolean;
}): { filters: string[]; x: string; y: string } {
  const isNum = (v: string) => /^\d+(\.\d+)?$/.test(v);
  const filters: string[] = [];
  // ★ 表达式必须**引号包起来**：buildPiecewiseExpr 的 if(...) 里有逗号，
  //   裸写会被 filtergraph 当成分隔符（实测报 "No option name near 'frame'"）。
  filters.push(isNum(o.scaleW) ? `scale=${o.scaleW}:-2` : `scale=w='${o.scaleW}':h=-2:eval=frame`);
  filters.push('setsar=1');

  const rot = o.rotation ?? null;
  const hasRot = rot != null && !(isNum(rot) && Math.abs(Number(rot)) < 0.001);
  if (hasRot) {
    filters.push('format=rgba', `rotate=a='(${rot})*PI/180':ow=iw*1.5:oh=ih*1.5:fillcolor=black@0`);
  }
  if (o.opacity != null) {
    filters.push('format=yuva420p');
    filters.push(isNum(o.opacity)
      ? `colorchannelmixer=aa=${o.opacity}`
      // geq 只改 alpha，其它平面原样保留（表达式不会报错，只会在画面不对时才发现）
      : `geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='255*clip((${o.opacity}),0,1)'`);
  }

  const padX = hasRot && !o.centerX ? '-overlay_w/6' : '';
  const padY = hasRot && !o.centerY ? '-overlay_h/6' : '';
  const x = o.xFrac != null ? `(main_w-overlay_w)/2+main_w*(${o.xFrac})` : `${o.anchor.x}${padX}`;
  const y = o.yFrac != null ? `(main_h-overlay_h)/2+main_h*(${o.yFrac})` : `${o.anchor.y}${padY}`;
  return { filters, x, y };
}

// ===== 特效层（P1-3）=====
//
// ★ 两类沿完全不同的路径实现（见 shared 的 EFFECT_LAYERS.kind）：
//   · source（闪光/漏光/星点）：程序化生成一段全屏素材 → rgba → 强度=alpha →
//     淡入淡出 → `setpts=PTS+start/TB` 对齐成片时间轴 → 用 enable 窗口 overlay 上去。
//   · filter（颗粒）：直接给主画面挂 `noise`，用 `enable='between(t,s,e)'` 限定窗口。
//     noise 带 timeline 支持（`ffmpeg -filters` 里是 T 标志），所以不必另造源。
//
// ★ 图片/视频外的第三类输入：lavfi 源必须带 `d=`（时长），且不能 `-ss`。
//   `setpts=PTS+st/TB` 的理由与画中画一致：lavfi 输入的 PTS 从 0 起，而 enable
//   看的是成片时间 —— 不对齐会让特效整体前移 st 秒（且窗口前半段完全看不见）。
//
// ★ 强度在两类里的落点不同：
//   · source 是 `colorchannelmixer=aa`（真·透明度，overlay 认 alpha）；
//   · filter 是噪点幅度 `alls`（noise 的 alls 上限 100）。

/** 特效层的 lavfi 源规格（source 类）；filter 类返回 null。 */
export function effectSourceSpec(fx: string, o: { W: number; H: number; fps: number; dur: number }): string | null {
  const size = `${o.W}x${o.H}`;
  const d = o.dur.toFixed(3);
  switch (fx) {
    // 暖白：比纯白柔一点，闪起来不刺眼
    case 'flash': return `color=c=0xFFF3DC:s=${size}:r=${o.fps}:d=${d}`;
    // 漏光：从左上角往外衰减的暖橙径向渐变（不是整屏铺色——那是"滤镜"，不是"漏光"）。
    // ★ 用 gradients（本机随包 ffmpeg 6.1.1 实测可用）：纯色源做不出空间衰减。
    case 'light-leak': {
      // 半径 0.9 画面：光晕要覆盖到画面中上部才看得出"漏光"（0.55 太小，暗调片子上只剩一个角）
      const x1 = Math.round(o.W * 0.9);
      const y1 = Math.round(o.H * 0.9);
      return `gradients=s=${size}:r=${o.fps}:d=${d}:c0=0xFF7A1E:c1=black:x0=0:y0=0:x1=${x1}:y1=${y1}:t=radial`;
    }
    // 星点：白色底图 + geq 随机稀疏点当 alpha（见 effectLayerChain 的 split/alphamerge）
    case 'sparkle': return `color=c=white:s=${size}:r=${o.fps}:d=${d}`;
    default: return null;
  }
}

/**
 * 特效层滤镜片段（纯函数；渲染计划与单测共用同一份定义）。
 * ★ 输入/输出标签由调用方给：source 类的输入是 lavfi 输入流，filter 类的输入是主画面。
 */
export function effectLayerChain(fx: string, o: {
  inLabel: string;
  outLabel: string;
  W: number; H: number; fps: number;
  /** 窗口起点/终点（成片秒） */
  start: number; end: number;
  intensity: number;
  /** 用于生成唯一中间标签（同一张图里多条特效不能撞名） */
  idx: number;
}): { kind: 'source' | 'filter'; fc: string } | null {
  const def = effectLayerOf(fx);
  if (!def) return null;
  const I = Math.max(0, Math.min(1, o.intensity));
  const st = o.start.toFixed(3);
  const et = o.end.toFixed(3);

  if (def.kind === 'filter') {
    // 强度 0.4 → alls 60（实测在暗调素材上也一眼看得出；再高就"脏"了）
    const alls = Math.max(1, Math.min(100, Math.round(I * 150)));
    return {
      kind: 'filter',
      fc: `[${o.inLabel}]noise=alls=${alls}:allf=t:enable='between(t,${st},${et})'[${o.outLabel}]`,
    };
  }

  const dur = Math.max(0.04, o.end - o.start);
  // 淡入淡出取窗口的 1/3、最多 0.25s：再长就变成"缓慢呼吸"，不像闪光/漏光
  const fade = Math.min(0.25, dur / 3);
  const outSt = Math.max(0, dur - fade);
  const tail = `fade=t=in:st=0:d=${fade.toFixed(3)}:alpha=1,fade=t=out:st=${outSt.toFixed(3)}:d=${fade.toFixed(3)}:alpha=1,` +
    `fps=${o.fps},setpts=PTS+${st}/TB`;

  if (fx === 'sparkle') {
    // 白 → **半分辨率** geq 随机点（约 1% 像素、逐帧变化=闪烁）→ 最近邻放大回原尺寸
    // → 当 alpha → 合成"白点 + 透明底"。
    // ★ 两个实测结论：① 不适合用 noise 阈值——分布太密，阈值再高也是一层灰噪点；
    //   ② 点在原分辨率逐像素生成时只有 1px，1080p 上几乎看不见（用户实测反馈），
    //      所以先在半分辨率生成再放大，得到 2px 的"星点"。
    const w = `fw${o.idx}`, m = `fm${o.idx}`, mk = `fmk${o.idx}`;
    return {
      kind: 'source',
      fc: `[${o.inLabel}]format=rgba,split=2[${w}][${m}];` +
        `[${m}]format=gray,scale=ceil(iw/2):ceil(ih/2):flags=neighbor,` +
        `geq=lum='if(gt(random(1),0.99),255,0)',scale=${o.W}:${o.H}:flags=neighbor[${mk}];` +
        `[${w}][${mk}]alphamerge,colorchannelmixer=aa=${I.toFixed(3)},${tail}[${o.outLabel}]`,
    };
  }

  // flash / light-leak：纯色或渐变源 → alpha 强度 → 淡入淡出 → 对齐时间轴
  // ★ 漏光用"亮度当 alpha"（alphamerge）：渐变里的黑色区域完全透明，只往画面里**加光**。
  //   直接整屏铺暖橙会把暗部一起压暗/染色 —— 实测在灰底上整帧变暗，那是滤镜不是漏光。
  if (fx === 'light-leak') {
    const c = `lw${o.idx}`, m = `lm${o.idx}`, mk = `lmk${o.idx}`;
    const soft = Math.max(8, Math.round(Math.min(o.W, o.H) * 0.06));
    return {
      kind: 'source',
      fc: `[${o.inLabel}]gblur=sigma=${soft},noise=alls=12:allf=t,format=rgba,split=2[${c}][${m}];` +
        `[${m}]format=gray[${mk}];` +
        `[${c}][${mk}]alphamerge,colorchannelmixer=aa=${I.toFixed(3)},${tail}[${o.outLabel}]`,
    };
  }
  return {
    kind: 'source',
    fc: `[${o.inLabel}]format=rgba,colorchannelmixer=aa=${I.toFixed(3)},${tail}[${o.outLabel}]`,
  };
}

/**
 * 段加工阶段共享上下文（S2：多轨与单轨共用同一份段滤镜定义）。
 * ★ 抽出来不是为了好看：多轨若另写一套"轨内段加工"，滤镜/音频映射必然与主路径漂移，
 *   表现为"单轨导出正常、多轨导出颜色/音量不对"，且很难定位。
 */
interface SegmentStageCtx {
  workDir: string;
  W: number;
  H: number;
  fps: number;
  x264: string[];
  ab: string;
  interpolate: 'off' | 'blend' | 'mci';
  imgSet: Set<string>;
  keyFilterOf: (id: string) => string | null;
  maskFiles: Map<string, string>;
  hslFiles: Map<string, string>;
  durations: Record<string, number>;
  hasAudio: Record<string, number | boolean>;
  steps: RenderPlanStep[];
  assets: RenderAsset[];
}

/**
 * ②.0 段级媒体资产：钢笔路径蒙版烘焙（PNG）+ HSL 分色 LUT（.cube）。
 * ★ 必须排在所有段加工之前（段滤镜会引用这些文件）。
 */
function bakeSegmentAssets(opts: {
  clips: ClipSegment[];
  workDir: string;
  W: number;
  H: number;
  steps: RenderPlanStep[];
  assets: RenderAsset[];
  /** 多轨时区分同名 clip id 的文件前缀 */
  keyPrefix?: string;
}): { maskFiles: Map<string, string>; hslFiles: Map<string, string> } {
  const { clips, workDir, W, H, steps, assets } = opts;
  const p = opts.keyPrefix ?? '';
  const maskFiles = new Map<string, string>();
  for (const seg of clips) {
    if (!seg.mask?.path || seg.mask.path.points.length < 3) continue;
    const file = path.join(workDir, `${p}mask-${safeStem(seg.id)}.png`);
    const expr = polygonAlphaExpr(flattenMaskPath(seg.mask.path, W, H));
    steps.push({
      label: `生成蒙版 ${seg.id}（钢笔路径，${seg.mask.path.points.length} 个锚点）`,
      args: ['-y', '-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=1:d=1`,
        '-vf', `format=gray,geq=lum='${expr}'`, '-frames:v', '1', file],
      out: file,
    });
    maskFiles.set(seg.id, file);
  }
  const hslFiles = new Map<string, string>();
  for (const seg of clips) {
    if (!seg.hsl?.bands.length) continue;
    const file = path.join(workDir, `${p}hsl-${safeStem(seg.id)}.cube`);
    assets.push({ file, content: hslCube(seg.hsl.bands) });
    hslFiles.set(seg.id, file);
  }
  return { maskFiles, hslFiles };
}

/**
 * ① 单段加工：裁切/变速/调色/蒙版/配音 → 与工程同规格的 mp4。
 * ★ 渲染与多轨共用。`mute=true` 用于多轨里的非主轨（视频叠加轨默认不出声）。
 */
function planSegmentStage(
  ctx: SegmentStageCtx,
  seg: ClipSegment,
  opts: { key: string; index: number; title?: string; mute?: boolean },
): { ok: true; file: string; filmDur: number } | { ok: false; error: string } {
  const { workDir, W, H, fps, x264, ab } = ctx;
  const rawDur = ctx.durations[seg.id] ?? ctx.durations[seg.file] ?? 0;
  const isImage = ctx.imgSet.has(seg.file.toLowerCase()) || seg.kenburns != null;
  const segDur = isImage
    ? (seg.kenburns?.duration ?? Math.max(3, rawDur || 3))
    : segmentDuration(seg, rawDur);
  if (seg.reverse && !isImage && segDur > REVERSE_MAX_SEC) {
    return {
      ok: false,
      error: `第 ${opts.index} 段开了倒放，但时长 ${segDur.toFixed(1)}s 超过单段上限 ${REVERSE_MAX_SEC}s：`
        + 'ffmpeg 的 reverse 会把整段帧读进内存，长段会把进程拖垮。先把这一段裁短再倒放。',
    };
  }

  const pad = String(opts.index).padStart(3, '0');
  const segOut = path.join(workDir, `${opts.key}-${pad}-${safeStem(seg.id)}.mp4`);
  // ★ 曲线变速：先按 1 倍出整段（视觉处理与淡入淡出都在**源时间**里生效，随画面一起被时移，
  //   语义一致），再按曲线切成 N 片各自 setpts + atempo，最后拼回 —— 音画共用同一套切片边界。
  const isRamp = !isImage && !!seg.speedCurve?.length;
  const srcLen = isImage ? segDur : trimmedSourceLength(seg, rawDur);
  const stage1Out = isRamp ? path.join(workDir, `${opts.key}-${pad}-src.mp4`) : segOut;
  const chainDur = isRamp ? srcLen : segDur;
  // ★ 段滤镜链走**共享装配层**（与实时预览同一份定义）—— 各写一套必然漂移
  const chain = assembleSegmentChain({
    seg, segDur: chainDur, isImage, W, H, fps, keyFilterOf: ctx.keyFilterOf,
    // 只给视频段传补帧（图片段 zoompan 已按目标 fps 生成，无需插帧）
    ...(ctx.interpolate !== 'off' && !isImage ? { interpolate: ctx.interpolate } : {}),
    ...(isRamp ? { speedOverride: 1 } : {}),
    ...(ctx.maskFiles.has(seg.id) ? { maskFile: ctx.maskFiles.get(seg.id) } : {}),
    ...(ctx.hslFiles.has(seg.id) ? { hslFile: ctx.hslFiles.get(seg.id) } : {}),
  });

  const args: string[] = ['-y'];
  const speed = isImage ? 1 : (isRamp ? 1 : (seg.speed ?? 1));
  // 从源读多少秒：变速前的原始长度（setpts 之后自然变成 segDur）
  const readDur = isImage ? segDur : (isRamp ? srcLen : segDur * speed);
  if (isImage) {
    // 按目标 fps 循环输入 frames 帧，zoompan 每帧只产 1 帧（d=1）。
    // 旧写法 `-loop 1 -t`（默认 25fps）+ `zoompan d=frames` 会把帧数平方放大，
    // 2.5s@30fps 实际处理约 5625 帧，1080P 单镜可慢到数分钟。
    args.push('-loop', '1', '-framerate', String(fps), '-t', String(segDur), '-i', seg.file);
  } else {
    if (seg.trimStart != null && seg.trimStart > 0) args.push('-ss', String(seg.trimStart));
    // ★★ `-t` 必须紧跟在 `-ss` 之后、**本输入 `-i` 之前**。
    //   放在两个 `-i` 之间时 ffmpeg 会把它归属到**后一个**输入 → 视频根本没被裁、
    //   反而把配音截短了：成片时长错、且完全不报错（实测踩到：3 段预算 10.5s 出了 12.5s）。
    if (seg.trimStart != null || seg.trimEnd != null) args.push('-t', readDur.toFixed(3), '-i', seg.file);
    else args.push('-i', seg.file);
  }

  const hasAudioIn = opts.mute ? false : Boolean(ctx.hasAudio[seg.id] ?? ctx.hasAudio[seg.file]);
  const audioFile = opts.mute ? undefined : seg.audioFile;
  // P1-7 升降调：半音 → 频率比 2^(n/12)，rubberband 变调不变速（时长/时间轴不受影响）。
  const pitchFilter = seg.pitch && Math.abs(seg.pitch) > 0.001
    ? `rubberband=pitch=${Math.pow(2, seg.pitch / 12).toFixed(6)}`
    : null;
  // 倒放时音轨同步倒放（补的静音源不用处理：倒过来还是静音）
  const revAudio = Boolean(seg.reverse) && !isImage;
  // ★ 透明度关键帧存在时视频必须走 filter_complex（垫黑底），音频也要并进同一条 fc
  const useKfFc = chain.fcHead != null;
  const vLabel = `[${chain.vLabel}]`;

  if (audioFile) {
    args.push('-i', audioFile);
    const vol = seg.volume ?? 1;
    const aChain = [...(revAudio ? ['areverse'] : []), `volume=${vol.toFixed(3)}`, ...(pitchFilter ? [pitchFilter] : [])];
    // ★★ 用 filter_complex 时**不能**再前置裸 `-map 0:v:0` ——
    //   那样会同时映射「原始未加工视频流」与滤镜链产物 `[v]`，产出**两条视频流**，
    //   而 ffmpeg 把未加工的那条放在前面 → 成片分辨率/裁剪/调色全部静默失效
    //   （实测：1080x1920 工程出成 1920x1080，且不报任何错）。
    if (!seg.keepOriginalAudio) {
      // 配音替换原声：只映射配音轨
      if (Math.abs(speed - 1) > 0.001) aChain.push(atempoChain(speed));
      const fc = useKfFc
        ? `${chain.fcHead};[1:a]${aChain.join(',')}[a]`
        : `[0:v]${chain.vf}[v];[1:a]${aChain.join(',')}[a]`;
      args.push('-filter_complex', fc, '-map', vLabel, '-map', '[a]');
    } else if (hasAudioIn) {
      // 保留原声并与配音混音（倒放时两路都倒，保持同步）
      const rev = revAudio ? 'areverse,' : '';
      const fc = (useKfFc ? `${chain.fcHead};` : `[0:v]${chain.vf}[v];`) +
        `[0:a]${rev}volume=${vol.toFixed(3)}[o];[1:a]${rev}volume=${vol.toFixed(3)}[d];[o][d]amix=inputs=2:duration=first:dropout_transition=2${pitchFilter ? `,${pitchFilter}` : ''}[a]`;
      args.push('-filter_complex', fc, '-map', vLabel, '-map', '[a]');
    } else {
      const fc = useKfFc
        ? `${chain.fcHead};[1:a]${aChain.join(',')}[a]`
        : `[0:v]${chain.vf}[v];[1:a]${aChain.join(',')}[a]`;
      args.push('-filter_complex', fc, '-map', vLabel, '-map', '[a]');
    }
    args.push(...x264, '-c:a', 'aac', '-b:a', ab, '-ar', '48000', '-ac', '2', '-movflags', '+faststart', stage1Out);
  } else {
    // 无配音：用原音轨；无音轨则补等长静音（anullsrc 必须显式 -t）
    const vol = seg.volume;
    if (useKfFc) {
      // 透明度关键帧：视频+音频全走 filter_complex
      if (hasAudioIn) {
        const volExpr = vol != null && Math.abs(vol - 1) > 0.001 ? `volume=${vol.toFixed(3)}` : 'anull';
        const volPart = `[0:a]${revAudio ? 'areverse,' : ''}${volExpr}${pitchFilter ? `,${pitchFilter}` : ''}[a]`;
        args.push('-filter_complex', `${chain.fcHead};${volPart}`, '-map', vLabel, '-map', '[a]');
        // ★★ 这里原本**漏了输出路径**：透明度关键帧 + 有原声时 args 到 "-map [a]" 就结束了，
        //   ffmpeg 会报 "At least one output file must be specified"。纯函数测试只看字符串，
        //   所以一直没暴露 —— 属于"只有真跑才炸"的那类。
        args.push(...x264, '-c:a', 'aac', '-b:a', ab, '-ar', '48000', '-ac', '2', '-movflags', '+faststart', stage1Out);
      } else {
        args.push('-f', 'lavfi', '-t', String(chainDur), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
        args.push('-filter_complex', chain.fcHead!, '-map', vLabel, '-map', '1:a:0');
        // ★ 同上：这段原本也没有输出路径（透明度关键帧 + 无音轨），一并补上
        args.push(...x264, '-c:a', 'aac', '-b:a', ab, '-shortest', '-movflags', '+faststart', stage1Out);
      }
    } else if (hasAudioIn) {
      const afParts: string[] = [];
      if (revAudio) afParts.push('areverse');
      if (vol != null && Math.abs(vol - 1) > 0.001) afParts.push(`volume=${vol.toFixed(3)}`);
      if (pitchFilter) afParts.push(pitchFilter);
      const vArgs = afParts.length ? ['-af', afParts.join(',')] : [];
      args.push('-map', '0:v:0', '-map', '0:a:0', '-vf', chain.vf!, ...vArgs, ...x264, '-c:a', 'aac', '-b:a', ab, '-ar', '48000', '-ac', '2', '-movflags', '+faststart', stage1Out);
    } else {
      args.push('-f', 'lavfi', '-t', String(chainDur), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000', '-map', '0:v:0', '-map', '1:a:0', '-vf', chain.vf!, ...x264, '-c:a', 'aac', '-b:a', ab, '-shortest', '-movflags', '+faststart', stage1Out);
    }
  }
  ctx.steps.push({ label: `${opts.title ?? `加工第 ${opts.index} 段`}（${seg.label || path.basename(seg.file)}，${chainDur.toFixed(2)}s）`, args, out: stage1Out });

  if (isRamp) {
    // ★ 切片变速：每片恒定倍速（视频 setpts、音轨 atempo），切点来自共享的 speedSlices ——
    //   时长计算/预览定位用的是同一份切片数学，三处不会漂移。
    const slices = speedSlices(seg.speedCurve!, SPEED_SLICES);
    const sliceFiles: string[] = [];
    for (let k = 0; k < slices.length; k++) {
      const s = slices[k];
      const startSec = srcLen * s.t0;
      const takeSec = srcLen * (s.t1 - s.t0);
      if (!(takeSec > 0.001)) continue;
      const outK = path.join(workDir, `${opts.key}-${pad}-ramp-${String(k + 1).padStart(2, '0')}.mp4`);
      const a: string[] = ['-y', '-ss', startSec.toFixed(3), '-t', takeSec.toFixed(3), '-i', stage1Out];
      if (Math.abs(s.speed - 1) > 0.001) {
        a.push('-vf', `setpts=PTS/${s.speed.toFixed(6)}`, '-af', atempoChain(s.speed));
      }
      a.push(...x264, '-c:a', 'aac', '-b:a', ab, '-ar', '48000', '-ac', '2', '-movflags', '+faststart', outK);
      ctx.steps.push({ label: `变速片 ${k + 1}/${slices.length}（${s.speed.toFixed(2)}×）`, args: a, out: outK });
      sliceFiles.push(outK);
    }
    const listFile = path.join(workDir, `${opts.key}-ramp-${opts.index}.txt`);
    ctx.assets.push({
      file: listFile,
      content: sliceFiles.map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'),
    });
    ctx.steps.push({
      label: `拼接变速片（${sliceFiles.length} 段）`,
      args: ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', segOut],
      out: segOut,
    });
  }

  return { ok: true, file: segOut, filmDur: segDur };
}

/**
 * ② 拼接：**有转场走 xfade 链，无转场走 -c copy 直拼**。
 *
 * ★★★ 为什么分两条路（2026-10-07）：
 *   转场必须重编码（xfade 是滤镜），而**绝大多数工程没有转场** ——
 *   一律走 xfade 会让所有导出白白慢几倍、还掉画质。所以"有转场才付代价"。
 * ★ xfade 链是**逐段串接**的：每接一段都要把前面已拼好的结果当输入之一，
 *   所以 offset 要用"累计到该交界处的时长 - 转场时长"。
 * ★ S2：多轨的主轨拼接也走这里（空档已由补黑段填成普通 item）。
 */
function planConcatStage(opts: {
  items: Array<{ file: string; segDur: number; transition?: ClipSegment['transition'] }>;
  workDir: string;
  x264: string[];
  ab: string;
  steps: RenderPlanStep[];
  assets: RenderAsset[];
  /** 多轨时区分中间文件名的前缀 */
  prefix?: string;
}): { file: string; duration: number } {
  const { items, workDir, x264, ab, steps, assets } = opts;
  const p = opts.prefix ?? '';
  if (!items.length) return { file: '', duration: 0 };
  if (items.length === 1) return { file: items[0].file, duration: items[0].segDur };

  const hasTransition = items.some((it, i) => i > 0 && it.transition);
  let cursorFile = '';

  if (!hasTransition) {
    const listBody = items.map((it) => `file '${it.file.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n');
    const listFile = path.join(workDir, `${p}concat.txt`);
    const joined = path.join(workDir, `${p}joined.mp4`);
    assets.push({ file: listFile, content: listBody });
    steps.push({
      label: `拼接 ${items.length} 段（直拼）`,
      args: ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', joined],
      out: joined,
    });
    return { file: joined, duration: items.reduce((s, it) => s + it.segDur, 0) };
  }

  // 逐段 xfade：先算出每段时长（复用与时间轴一致的口径）
  let acc = items[0].file;
  let accDur = items[0].segDur;
  for (let i = 1; i < items.length; i++) {
    const tr = items[i].transition;
    const outFile = path.join(workDir, `${p}xfade-${String(i).padStart(3, '0')}.mp4`);
    if (!tr) {
      // 该交界无转场：用 concat 把两段接起来（保持 copy，不重编码）
      const lf = path.join(workDir, `${p}cat-${i}.txt`);
      const body = [acc, items[i].file].map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n');
      assets.push({ file: lf, content: body });
      steps.push({
        label: `接第 ${i + 1} 段（无转场直拼）`,
        args: ['-y', '-f', 'concat', '-safe', '0', '-i', lf, '-c', 'copy', '-movflags', '+faststart', outFile],
        out: outFile,
      });
      acc = outFile;
      accDur += items[i].segDur;
      continue;
    }
    // 有转场：xfade。duration 不能超过任一段时长（否则 offset 为负 → ffmpeg 报错）
    const want = tr.duration ?? 0.8;
    const d = Math.max(0.1, Math.min(want, accDur - 0.05, items[i].segDur - 0.05));
    const offset = Math.max(0, accDur - d);
    // ★ 音频：两段都有音轨才做 acrossfade（我们的段管线保证每段都有音轨——无音轨已补静音）
    const fc = `[0:v][1:v]xfade=transition=${tr.type}:duration=${d.toFixed(3)}:offset=${offset.toFixed(3)},format=yuv420p[v];[0:a][1:a]acrossfade=d=${d.toFixed(3)}[a]`;
    steps.push({
      label: `转场 ${tr.type}（第 ${i} → ${i + 1} 段，${d.toFixed(2)}s）`,
      args: ['-y', '-i', acc, '-i', items[i].file, '-filter_complex', fc, '-map', '[v]', '-map', '[a]',
        ...x264, '-c:a', 'aac', '-b:a', ab, '-movflags', '+faststart', outFile],
      out: outFile,
    });
    acc = outFile;
    accDur = accDur + items[i].segDur - d;   // 转场让总时长缩短 d
  }
  return { file: acc, duration: accDur };
}

export function buildRenderPlan(input: BuildPlanInput): { ok: true; plan: RenderPlan } | { ok: false; error: string } {
  const { project, workDir, outFile } = input;
  // S2 多轨：底片已由 buildTrackPlan 合成好 → 跳过分段加工与拼接，只跑后续阶段
  const precomposed = input.precomposed;
  if (!precomposed && !project.clips.length) return { ok: false, error: '工程里没有任何片段（先用 add_clip 加素材或 clip_import 导入目录）' };

  const [W, H] = project.output.size.split('x').map(Number);
  if (!(W > 0 && H > 0)) return { ok: false, error: `导出规格非法：${project.output.size}` };
  const fps = project.output.fps || 30;
  // 补帧方式：只认三值，脏值/缺省一律 off（老工程走原 fps 帧复制，逐字节不变）
  const interpolate = normalizeInterpolate(project.output.interpolate);
  const imgSet = new Set((input.imageFiles || []).map((f) => f.toLowerCase()));
  const q = QUALITY_PRESETS[(input.quality ?? project.output.quality ?? 'std') as ExportQuality] ?? QUALITY_PRESETS.std;
  const x264 = videoEncodeArgs(q, input.fast === true, input.hwEncoder ?? null);
  const ab = `${q.audioK}k`;
  // 统一规格：较短边放大到覆盖目标框后居中裁切（横竖屏都填满不变形）
  const normVf = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=${fps}`;

  const steps: RenderPlanStep[] = [];
  const assets: RenderAsset[] = [];
  const segFiles: string[] = [];
  let totalDuration = 0;

  // 蒙版滤镜构造所需的色键查表（来自效果库，单一真相源）
  const keyFilterOf = (id: string) => MASK_KEYS.find((k) => k.id === id)?.filter || null;

  // ②.0 路径蒙版烘焙（P1-4）/ HSL 分色（P1-6）—— 与多轨共用同一份实现。
  //   ★ 必须排在所有段加工之前（段滤镜会引用这些文件）。
  //   ★ precomposed：底片已经合成好，没有任何段加工，也就不需要这些中间资产。
  let maskFiles = new Map<string, string>();
  let hslFiles = new Map<string, string>();
  if (!precomposed) {
    ({ maskFiles, hslFiles } = bakeSegmentAssets({ clips: project.clips, workDir, W, H, steps, assets }));
  }

  // ① 段加工：主轨逐段 → 同规格 mp4（多轨时同一函数处理其它轨，见 buildTrackPlan）
  const segDurs: number[] = [];
  if (precomposed) {
    segFiles.push(precomposed.file);
    totalDuration = precomposed.duration;
  } else {
    const stageCtx: SegmentStageCtx = {
      workDir, W, H, fps, x264, ab, interpolate, imgSet, keyFilterOf,
      maskFiles, hslFiles, durations: input.durations, hasAudio: input.hasAudio, steps, assets,
    };
    for (let i = 0; i < project.clips.length; i++) {
      const r = planSegmentStage(stageCtx, project.clips[i], { key: 'seg', index: i + 1 });
      if (!r.ok) return r;
      segDurs.push(r.filmDur);
      totalDuration += r.filmDur;
      segFiles.push(r.file);
    }
  }

  // ② 拼接（含转场）；多轨时主轨空档已由补黑段填成普通 item
  let cursorFile = precomposed
    ? precomposed.file
    : planConcatStage({
        items: segFiles.map((f, i) => ({ file: f, segDur: segDurs[i], transition: project.clips[i].transition })),
        workDir, x264, ab, steps, assets,
      }).file;

  // ②.5 画中画（叠加轨）：在成片的某段时间叠一个小画面
  //
  // ★ 放在拼接之后、字幕之前：字幕永远在最上层（压在画中画上）；
  //   BGM 混音在最前（画中画不带音频——口播/配乐由主轨与 BGM 负责，小窗出声反而吵）。
  // ★ 贴纸（P1-1）与画中画走**同一条** overlay 链路：默认居中、宽度占画面 30%，
  //   变换/关键帧/时间窗口语义完全一致 —— 不为贴纸再写一套叠加实现（必然漂移）。
  //   没有贴纸的工程这条合并结果与 project.overlays 完全相同 → 渲染计划逐字节不变。
  const pipLayers: ClipOverlay[] = [
    ...(project.overlays || []),
    ...(project.stickers || []).map((s) => ({
      id: s.id,
      file: s.file,
      start: s.start,
      end: s.end,
      pos: 'center',
      scale: s.scale ?? 0.3,
      ...(s.x != null ? { x: s.x } : {}),
      ...(s.y != null ? { y: s.y } : {}),
      ...(s.rotation != null ? { rotation: s.rotation } : {}),
      ...(s.opacity != null ? { opacity: s.opacity } : {}),
      ...(s.keyframes?.length ? { keyframes: s.keyframes } : {}),
    })),
  ];
  if (pipLayers.length) {
    const piped = path.join(workDir, 'piped.mp4');
    const ovs = pipLayers.filter((o) => o.end > o.start && o.start < totalDuration);
    if (ovs.length) {
      const args: string[] = ['-y', '-i', cursorFile];
      const fc: string[] = [];
      let prev = '0:v';
      for (let k = 0; k < ovs.length; k++) {
        const ov = ovs[k];
        const st = Math.max(0, ov.start);
        const et = Math.min(totalDuration, ov.end);
        const dur = Math.max(0.04, et - st);
        // ★ 图片（贴纸/logo）必须用 `-loop 1` 输入，不能 `-ss`：
        //   image2 只有**一帧**，`-ss 1` 会把这一帧 seek 掉 → 输入为空、叠层永远不出现
        //   （实测：黑底 + 贴纸的出片里贴纸整段缺席，且 ffmpeg 不报错）。
        //   视频仍走 `-ss/-t` 取窗口；铁律照旧：`-t` 紧跟本输入、在 `-i` 之前。
        const ovIsImg = /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(ov.file);
        if (ovIsImg) args.push('-loop', '1', '-framerate', String(fps), '-t', dur.toFixed(3), '-i', ov.file);
        else args.push('-ss', st.toFixed(3), '-t', dur.toFixed(3), '-i', ov.file);
        const ovW = Math.max(16, Math.round(W * (ov.scale ?? 0.35)));

        // ── 图层变换/关键帧（P0-2）──
        // 关键帧 t 是层内 0~1；overlay 表达式里的 t 是**成片时间**，所以要换回层内比例。
        const kfs = ov.keyframes || [];
        const kfT = `((t-${st.toFixed(3)})/${dur.toFixed(3)})`;
        const kfExpr = (key: 'x' | 'y' | 'scale' | 'rotation' | 'opacity'): string | null => {
          const pts = kfs
            .filter((kf) => typeof kf[key] === 'number')
            .map((kf) => ({ t: kf.t, v: kf[key] as number, ease: kf.ease, bezier: kf.bezier }));
          return pts.length ? buildPiecewiseExpr(easePointList(pts), kfT) : null;
        };
        const scaleKf = kfExpr('scale');
        const rotKf = kfExpr('rotation');
        const opKf = kfExpr('opacity');
        let xKf = kfExpr('x');
        let yKf = kfExpr('y');
        // ★ 只要出现任何一种"绝对位置"（关键帧或静态 x/y），位置就整体改用中心偏移；
        //   否则保持九宫格锚点 —— 老工程因此逐字节不变。
        if (xKf != null || yKf != null || ov.x != null || ov.y != null) {
          xKf = xKf ?? String(ov.x ?? 0);
          yKf = yKf ?? String(ov.y ?? 0);
        }
        const posId = ov.pos || 'bottomright';
        const chain = overlayLayerChain({
          scaleW: scaleKf ? `${ovW}*(${scaleKf})` : String(ovW),
          rotation: rotKf ?? (ov.rotation != null ? String(ov.rotation) : null),
          opacity: opKf ?? (ov.opacity != null ? String(ov.opacity) : null),
          xFrac: xKf,
          yFrac: yKf,
          anchor: overlayAnchorOf(ov.pos),
          centerX: ['top', 'center', 'bottom'].includes(posId),
          centerY: ['left', 'center', 'right'].includes(posId),
        });

        const bm = ov.blend ? blendModeOf(ov.blend) : null;
        // ★ normal（含老工程无 blend 字段）保持普通覆盖。
        //   不为默认值白付一次全帧 blend —— 绝大多数画中画都是普通覆盖。
        if (!bm || !bm.mode || !bm.neutral) {
          // ★ `setpts=PTS+st/TB` 把裁剪过的输入对齐到成片时间轴：
          //   `-ss/-t` 之后输入的 PTS 从 0 起，而 `enable` 用的是成片时间 ——
          //   不对齐会让画中画内容整体后移 st 秒，且窗口后半段显示**冻结的最后一帧**
          //   （真机实测：1.2s 处显示的是素材 2.2s 的画面）。
          fc.push(`[${k + 1}:v]${chain.filters.join(',')},setpts=PTS+${st.toFixed(3)}/TB[ov${k}]`);
          fc.push(`[${prev}][ov${k}]overlay=x='${chain.x}':y='${chain.y}':enable='between(t,${st.toFixed(3)},${et.toFixed(3)})'[v${k}]`);
          prev = `v${k}`;
          continue;
        }
        // ★ 混合模式：blend 是**全画面两输入**运算，而画中画只占一块 →
        //   ① 先铺一张与画幅等大、按该模式取中性色的底（滤色→黑、正片叠底→白、叠加/柔光→中灰）；
        //   ② 把画中画按窗口叠上去（窗口外仍是中性色）；
        //   ③ 再与当前画面 blend —— 中性色在窗口外等价于"不改变下层"。
        //   `setpts=PTS+st/TB` 把裁剪过的输入对齐到成片时间轴（-ss/-t 后 PTS 从 0 起，
        //   不加这一步窗口会整体前移，表现为"混合从第 0 秒就开始/结束过早"）。
        fc.push(`color=c=0x${bm.neutral.slice(1)}:s=${W}x${H}:r=${fps}:d=${totalDuration.toFixed(3)}[bl${k}]`);
        fc.push(`[${k + 1}:v]${chain.filters.join(',')},fps=${fps},setpts=PTS+${st.toFixed(3)}/TB[ov${k}]`);
        fc.push(`[bl${k}][ov${k}]overlay=x='${chain.x}':y='${chain.y}':enable='between(t,${st.toFixed(3)},${et.toFixed(3)})':eof_action=repeat,format=yuv420p[ly${k}]`);
        fc.push(`[${prev}][ly${k}]blend=all_mode=${bm.mode}:all_opacity=1:shortest=1[v${k}]`);
        prev = `v${k}`;
      }
      args.push('-filter_complex', fc.join(';'), '-map', `[${prev}]`, '-map', '0:a?', ...x264, '-c:a', 'aac', '-b:a', ab, '-movflags', '+faststart', piped);
      steps.push({
        label: `画中画合成（${ovs.length} 层）`,
        args,
        out: piped,
      });
      cursorFile = piped;
    }
  }

  // ②.7 特效层（P1-3）：闪光/漏光/星点/颗粒，各带自己的时间窗口，可叠多条
  //
  // ★ 放在画中画/贴纸之后、字幕之前：特效是"画面氛围"，字幕必须永远压在最上层。
  // ★ 没有特效层的工程**一步不多**（老工程渲染计划与出片逐字节不变）。
  // ★ 每条独立分流：source 类加一路 lavfi 输入再 overlay（alpha 强度），
  //   filter 类直接挂在当前主画面上（enable 限窗）—— 两类共用同一份注册表与纯函数。
  if (project.effects?.length) {
    const fxed = path.join(workDir, 'fx-layers.mp4');
    const list = project.effects
      .filter((e) => e.end > e.start && e.start < totalDuration)
      .sort((a, b) => a.start - b.start);
    if (list.length) {
      const args: string[] = ['-y', '-i', cursorFile];
      const fc: string[] = [];
      let prev = '0:v';
      let srcCount = 0;
      let applied = 0;
      for (let k = 0; k < list.length; k++) {
        const e = list[k];
        const def = effectLayerOf(e.fx);
        // 注册表外的 id：什么都不加（归一化已拦；这里双保险，绝不回退到别的特效）
        if (!def) continue;
        const st = Math.max(0, e.start);
        const et = Math.min(totalDuration, e.end);
        const intensity = e.intensity ?? def.defaultIntensity;
        const outLink = `fx${k}`;

        if (def.kind === 'source') {
          const spec = effectSourceSpec(e.fx, { W, H, fps, dur: Math.max(0.04, et - st) });
          if (!spec) continue;
          args.push('-f', 'lavfi', '-i', spec);
          srcCount += 1;   // 输入 0 是当前成片，lavfi 从 1 开始
          const ch = effectLayerChain(e.fx, {
            inLabel: `${srcCount}:v`, outLabel: outLink, W, H, fps, start: st, end: et, intensity, idx: k,
          });
          if (!ch) continue;
          fc.push(ch.fc);
          fc.push(
            `[${prev}][${outLink}]overlay=x=0:y=0:enable='between(t,${st.toFixed(3)},${et.toFixed(3)})':eof_action=repeat,format=yuv420p[vfx${k}]`,
          );
          prev = `vfx${k}`;
        } else {
          const ch = effectLayerChain(e.fx, {
            inLabel: prev, outLabel: `vfx${k}`, W, H, fps, start: st, end: et, intensity, idx: k,
          });
          if (!ch) continue;
          fc.push(ch.fc);
          prev = `vfx${k}`;
        }
        applied += 1;
      }
      if (applied) {
        args.push('-filter_complex', fc.join(';'), '-map', `[${prev}]`, '-map', '0:a?',
          ...x264, '-c:a', 'copy', '-movflags', '+faststart', fxed);
        steps.push({ label: `特效层合成（${applied} 层）`, args, out: fxed });
        cursorFile = fxed;
      }
    }
  }

  // ③ 字幕（动画与非动画共用同一份 SRT；有动画时另生成 ASS 并用 subtitles 滤镜挂载）
  if (project.texts.length) {
    const subbed = path.join(workDir, 'subbed.mp4');
    const built = buildSubtitleAssets(project, W, H);
    const srtFile = path.join(workDir, 'subtitles.srt');
    assets.push({ file: srtFile, content: built.srt });
    const base = project.texts.find((t) => t.position === 'bottom') || project.texts[0];
    if (built.ass) {
      const assFile = path.join(workDir, 'subtitles.ass');
      assets.push({ file: assFile, content: built.ass });
      steps.push({
        // 有动画报动画预设；只靠图层变换触发 ASS 时报"图层变换"（别写出 undefined）
        label: `烧录字幕（${base.animation ? `动画 ${base.animation}` : '图层变换'}，${project.texts.length} 条）`,
        args: ['-y', '-i', cursorFile, '-vf', `subtitles='${escFilterPath(assFile)}'`, '-c:a', 'copy', '-movflags', '+faststart', subbed],
        out: subbed,
      });
    } else {
      const mvPx = base.safeArea ? 420 : 200;
      const style = `FontSize=${Math.max(6, Math.round((base.fontSizePx ?? 88) * 384 / 1920))},` +
        `PrimaryColour=${hexToAss(base.color, '&H00FFFFFF&')},OutlineColour=${hexToAss(base.outlineColor, '&H00000000&')},` +
        `Outline=${Math.max(1, Math.round(12 * 384 / 1920))},Shadow=1,` +
        `Alignment=${base.position === 'top' ? 8 : base.position === 'center' ? 5 : 2},MarginV=${Math.round(mvPx * 288 / 1920)}`;
      steps.push({
        label: `烧录字幕（${project.texts.length} 条）`,
        args: ['-y', '-i', cursorFile, '-vf', `subtitles='${escFilterPath(srtFile)}':force_style='${style}'`, '-c:a', 'copy', '-movflags', '+faststart', subbed],
        out: subbed,
      });
    }
    cursorFile = subbed;
  }

  // ③.5 音效链（整片，按顺序串联）
  //
  // ★ 放在字幕之后、BGM 之前：BGM 依赖"说话时压低"（sidechain），
  //   让 BGM 看到的是**已降噪/已归一**的人声，压低判定才准。
  // ★ 响度归一（loudnorm）放最后会与 BGM 混音打架（混完音量又变），
  //   所以若链里有 loudnorm，顺序上它应当由用户在链里显式放好 —— 我们按用户给的顺序执行，不擅自重排。
  if (project.audioFx?.length) {
    const work = path.join(workDir, 'fx.mp4');
    const inputs = project.audioFx.map((id) => effectFilter(id, AUDIO_EFFECTS)).filter((f): f is string => !!f);
    if (inputs.length) {
      // 音效链串成一条 -af（音效都是 A->A 滤镜，可逗号串联）
      steps.push({
        label: `音效链（${project.audioFx.join(' → ')}）`,
        args: ['-y', '-i', cursorFile, '-af', inputs.join(','), '-c:v', 'copy', '-c:a', 'aac', '-b:a', ab, '-movflags', '+faststart', work],
        out: work,
      });
      cursorFile = work;
    }
  }

  // ③.8 音频层（P0-7：独立音效轨 / 多段 BGM）
  //
  // ★ 放在 BGM 之前：让"说话自动压低"的侧链看到的是**已混入音效**的完整人声轨。
  // ★ 只是存在音频层才多这一步 —— 没有音频层的老工程渲染计划一步不多（与改动前一致）。
  // ★ 每条音频先 `-ss/-t` 从素材里取一段，再用 `adelay` 放到成片时间轴上：
  //   整段丢进 amix 会从第 0 秒就出声（时间点全错，且不报错）。
  // ★ 混音用 `normalize=0`：amix 默认会按输入数**整体**除以 N —— 一条 0.5 秒的转场音效
  //   会把全片人声都压掉一半（且在音效窗口之外也照样压）。改成直加后用 alimiter 兜住削波。
  if (project.audios?.length) {
    const list = project.audios
      .filter((a) => a.end > a.start && a.start < totalDuration)
      .sort((a, b) => a.start - b.start);
    if (list.length) {
      const mixed = path.join(workDir, 'audiolayers.mp4');
      const args: string[] = ['-y', '-i', cursorFile];
      const fc: string[] = [];
      const labels: string[] = ['0:a'];
      let inIdx = 0;
      for (const a of list) {
        const st = Math.max(0, a.start);
        const et = Math.min(totalDuration, a.end);
        const dur = et - st;
        if (!(dur > 0.02)) continue;
        const trim = a.trimStart ?? 0;
        if (trim > 0) args.push('-ss', trim.toFixed(3));
        args.push('-t', dur.toFixed(3), '-i', a.file);
        inIdx++;
        // ★ aformat 必须在 adelay 之前：adelay 的毫秒值按**通道**给，通道数不统一就会错位
        const chain = ['aformat=sample_rates=48000:channel_layouts=stereo'];
        const vol = a.volume ?? 1;
        if (Math.abs(vol - 1) > 0.001) chain.push(`volume=${vol.toFixed(3)}`);
        if (a.fadeIn) chain.push(`afade=t=in:st=0:d=${a.fadeIn.toFixed(3)}`);
        if (a.fadeOut) chain.push(`afade=t=out:st=${Math.max(0, dur - a.fadeOut).toFixed(3)}:d=${a.fadeOut.toFixed(3)}`);
        const ms = Math.round(st * 1000);
        if (ms > 0) chain.push(`adelay=${ms}|${ms}`);
        fc.push(`[${inIdx}:a]${chain.join(',')}[al${inIdx}]`);
        labels.push(`al${inIdx}`);
      }
      if (labels.length > 1) {
        fc.push(`${labels.map((l) => `[${l}]`).join('')}amix=inputs=${labels.length}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[a]`);
        args.push('-filter_complex', fc.join(';'), '-map', '0:v:0', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', ab, '-movflags', '+faststart', mixed);
        steps.push({ label: `混入音频层（${labels.length - 1} 段）`, args, out: mixed });
        cursorFile = mixed;
      }
    }
  }

  // ④ BGM 混音
  if (input.bgmFile) {
    const bgm = project.bgm!;
    const mixed = path.join(workDir, 'mixed.mp4');
    const bgChain = [`volume=${bgm.volume.toFixed(3)}`, `afade=t=in:st=0:d=0.5`];
    if (totalDuration > 0) bgChain.push(`afade=t=out:st=${Math.max(0, totalDuration - 1.5).toFixed(3)}:d=1.5`);
    const fc = bgm.duck
      ? `[0:a]asplit=2[v1][v2];[1:a]${bgChain.join(',')}[bg];[bg][v2]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[bgd];[v1][bgd]amix=inputs=2:duration=first:dropout_transition=2[a]`
      : `[1:a]${bgChain.join(',')}[bg];[0:a][bg]amix=inputs=2:duration=first:dropout_transition=2[a]`;
    steps.push({
      label: `混入 BGM（音量 ${bgm.volume}${bgm.duck ? '，说话自动压低' : ''}）`,
      args: ['-y', '-i', cursorFile, '-i', input.bgmFile, '-filter_complex', fc, '-map', '0:v:0', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', ab, '-shortest', '-movflags', '+faststart', mixed],
      out: mixed,
    });
    cursorFile = mixed;
  }

  // ⑤ 收尾：直接产出到目标文件（steps 内部已完成编码，末步产物改名为 outFile）
  const last = steps[steps.length - 1];
  if (!last) {
    // 仅 precomposed 且工程没有任何后续阶段（无字幕/图层/BGM/音效）会走到这里：
    // 底片本身就是成片，补一条落盘步骤（steps 的不变式：末步产物 = 成片）。
    steps.push({
      label: '收尾落盘',
      args: ['-y', '-i', cursorFile, '-c', 'copy', '-movflags', '+faststart', outFile],
      out: outFile,
    });
  } else if (last.out !== outFile) {
    if (steps.length === 1 && last.out === segFiles[0] && segFiles.length === 1) {
      // 单段无后续：直接输出到目标
      last.out = outFile;
      last.args[last.args.length - 1] = outFile;
    } else {
      steps.push({
        label: '收尾落盘',
        args: ['-y', '-i', cursorFile, '-c', 'copy', '-movflags', '+faststart', outFile],
        out: outFile,
      });
    }
  }

  // ⑥ 封面帧：从**成片**里抽一帧（不是从素材抽，否则封面与成片观感可能不一致）
  //
  // ★ 单独返回、不推进 steps：steps 的不变式是「末步产物 = 成片」（执行器与验收脚本都靠它），
  //   把一张 jpg 混进去会让"末步"变成封面，属于隐性破坏。
  // ★ 抽帧位置取 min(1s, 成片一半)：很短的片子落在中点，避免抽到片头黑场。
  let cover: RenderPlan['cover'];
  const wantCover = input.cover ?? !input.fast;
  if (wantCover && totalDuration > 0.05) {
    const out = `${outFile.replace(/\.[^./\\]+$/, '')}-cover.jpg`;
    const at = Math.min(1, totalDuration / 2);
    cover = {
      out,
      args: ['-y', '-v', 'error', '-ss', at.toFixed(3), '-i', outFile, '-frames:v', '1', '-q:v', '3', out],
    };
  }

  return {
    ok: true,
    plan: {
      steps,
      assets,
      totalDuration: Number(totalDuration.toFixed(3)),
      ...(cover ? { cover } : {}),
    },
  };
}

// ===== S2：多轨渲染计划（隐藏能力） =====

function isClipItem(it: TrackItem): it is ClipItem {
  return it.type === 'clip';
}
function isAudioItem(it: TrackItem): it is AudioItem {
  return it.type === 'audio';
}
function isCompoundItem(it: TrackItem): it is CompoundItem {
  return it.type === 'compound';
}

function hasCompoundInProject(project: ClipProjectV3): boolean {
  return project.tracks.some((track) => track.items.some((item) => item.type === 'compound'));
}

/**
 * P0 触发口径：工程存在 >1 条视频轨或任意 compound 时自动走多轨计划；
 * 单视频轨且无 compound 仍走旧计划，保证老工程出片计划逐字节不变。
 */
export function shouldUseTrackPlan(project: ClipProject): boolean {
  if (!isLoadedV3(project)) return false;
  const videoTracks = project.tracks.filter((track) => track.kind === 'video');
  return videoTracks.length > 1 || hasCompoundInProject(project);
}

export function planClipRender(
  input: BuildPlanInput,
  forceMultitrack = false,
): { ok: true; plan: RenderPlan } | { ok: false; error: string } {
  return forceMultitrack || shouldUseTrackPlan(input.project)
    ? buildTrackPlan(input)
    : buildRenderPlan(input);
}

/** v3 音频项 → v2 定时音频（复用下游 ③.8 混音阶段，不为多轨再写一套混音）。 */
function audioItemToClipAudio(
  a: AudioItem,
  trackVolume = 1,
): NonNullable<ClipProject['audios']>[number] {
  const volume = Math.max(0, Math.min(2, (a.volume ?? 1) * trackVolume));
  return {
    id: a.id,
    file: a.file,
    start: a.start,
    end: Number((a.start + a.duration).toFixed(6)),
    ...(Math.abs(volume - 1) > 1e-6 ? { volume } : {}),
    ...(a.fadeIn != null && a.fadeIn > 0 ? { fadeIn: a.fadeIn } : {}),
    ...(a.fadeOut != null && a.fadeOut > 0 ? { fadeOut: a.fadeOut } : {}),
    ...(a.trimStart != null && a.trimStart > 0 ? { trimStart: a.trimStart } : {}),
  };
}

function audioTrackItemsToClipAudio(tracks: Track[]): NonNullable<ClipProject['audios']> {
  return tracks
    .filter((track) => track.kind === 'audio' && !track.muted)
    .flatMap((track) => track.items
      .filter(isAudioItem)
      .map((item) => audioItemToClipAudio(item, track.volume ?? 1)));
}

/**
 * S2 多轨渲染计划：多视频轨叠加 + 多音频轨混音。
 *
 * 口径：
 *   · 主轨（第一条可见视频轨）= 底板：逐段走 `planSegmentStage` → 空档补黑 → concat/xfade
 *     （与单轨路径**同一套**实现，颜色/音量/转场不会漂移）；
 *   · 其它视频轨：每段加工成同规格文件后按 start/end 窗口 overlay（空档天然透明）；
 *     轨级 hidden/muted/opacity/blend 生效；非主轨**不出声**（B-roll 默认静音）；
 *   · 额外音频轨 → 转成 v2 定时音频，交给既有 ③.8 混音阶段
 *     （normalize=0 + alimiter；BGM duck 的侧链仍看到主轨人声）；
 *   · 字幕/画中画/贴纸/特效/音效链/BGM 全部复用 `buildRenderPlan` 的后续阶段。
 *
 * ★ 与方案 §4.1 的偏差（诚实记录）：文档建议"每轨先合成一个整段产物，再顶层叠加"。
 *   这里改为**按条目窗口叠加**：
 *     好处：空档不需要透明编码（qtrle/4444 体积大、且与 x264 段不可 copy 拼接）；
 *           编码次数从「轨数 + 1」降为 1 次顶层合成；
 *     代价：filtergraph 输入数 = 非主轨段数，单轨上百段时偏重（短视频量级无压力）。
 *   若将来要支持长片多轨，再换回按轨预合成。
 *
 * ★ 触发条件（隐藏开关）：执行器只在 `CLIP_MULTITRACK=1` 时调用本函数；
 *   即使调用，单视频轨 + 无额外音频轨的工程也会**直接复用旧计划**，出片逐字节不变。
 */
export function buildTrackPlan(input: BuildPlanInput): { ok: true; plan: RenderPlan } | { ok: false; error: string } {
  const project = input.project;
  // 不是 v3 内存对象（没有 tracks）→ 没有多轨信息，直接走既有单主轨计划
  if (!isLoadedV3(project)) return buildRenderPlan(input);

  let v3: ClipProjectV3;
  try {
    const forWrite = buildProjectV3ForWrite(project);
    const checked = validateProjectV3(forWrite);
    if (!checked.ok) return checked;
    v3 = materializeTrackTimes(forWrite, input.durations);
  } catch (e) {
    // 例如主轨含复合片段（S4）：不静默丢数据，把原因交给调用方
    return { ok: false, error: (e as Error).message };
  }
  const videoTracks = v3.tracks.filter((t) => t.kind === 'video' && !t.hidden && !t.muted && t.opacity !== 0);
  const allAudioTracks = v3.tracks.filter((t) => t.kind === 'audio');
  const audioTracks = allAudioTracks.filter((t) => !t.muted);
  const extraAudio = audioTracks.slice(1).flatMap((t) => t.items.filter(isAudioItem));
  const audioFromTracks = audioTrackItemsToClipAudio(allAudioTracks);
  const needsAudioTrackFold = allAudioTracks.some((track) =>
    !!track.muted || Math.abs((track.volume ?? 1) - 1) > EPS_NUM);
  const hasCompound = v3.tracks.some((t) => t.items.some(isCompoundItem));

  // 单视频轨 + 无额外音频轨：与既有计划**完全一致**（S2 不改变任何老工程出片）
  if (videoTracks.length <= 1 && extraAudio.length === 0 && !hasCompound && !needsAudioTrackFold) {
    return buildRenderPlan(input);
  }
  if (!videoTracks.length) return { ok: false, error: '多轨渲染：工程没有可用的视频轨（全部被隐藏/静音/透明）' };

  // 只有额外音频轨：视频仍走单主轨计划，音频项并进定时音频阶段
  if (videoTracks.length === 1 && !hasCompound) {
    return buildRenderPlan({
      ...input,
      project: { ...project, audios: audioFromTracks },
    });
  }

  const workDir = input.workDir;
  const [W, H] = project.output.size.split('x').map(Number);
  if (!(W > 0 && H > 0)) return { ok: false, error: `导出规格非法：${project.output.size}` };
  const fps = project.output.fps || 30;
  const interpolate = normalizeInterpolate(project.output.interpolate);
  const imgSet = new Set((input.imageFiles || []).map((f) => f.toLowerCase()));
  const q = QUALITY_PRESETS[(input.quality ?? project.output.quality ?? 'std') as ExportQuality] ?? QUALITY_PRESETS.std;
  const x264 = videoEncodeArgs(q, input.fast === true, input.hwEncoder ?? null);
  const ab = `${q.audioK}k`;
  const keyFilterOf = (id: string) => MASK_KEYS.find((k) => k.id === id)?.filter || null;
  const steps: RenderPlanStep[] = [];
  const assets: RenderAsset[] = [];
  const pad = (n: number) => String(n).padStart(3, '0');

  const makeCtx = (maskFiles: Map<string, string>, hslFiles: Map<string, string>): SegmentStageCtx => ({
    workDir, W, H, fps, x264, ab, interpolate, imgSet, keyFilterOf,
    maskFiles, hslFiles, durations: input.durations, hasAudio: input.hasAudio, steps, assets,
  });
  const orderByStart = <T extends { start?: number }>(items: T[]): T[] =>
    items.every((it) => it.start != null) ? [...items].sort((a, b) => (a.start as number) - (b.start as number)) : items;
  const outputSpec = {
    size: `${W}x${H}`,
    fps,
    quality: input.quality ?? project.output.quality ?? 'std',
    interpolate,
    fast: input.fast === true,
    hwEncoder: input.hwEncoder ?? 'cpu',
  };
  const compoundCacheDir = input.compoundCacheDir || path.join(os.tmpdir(), 'yz-clip-compound-cache');

  /**
   * 复合片段 = 递归内部轨道计划 → 稳定缓存 mp4 → 外层该段的源视频。
   * transform / audio 在外层适配一次；内部工程没变时命中缓存，不重复生成。
   */
  const planCompoundSource = (
    item: CompoundItem,
    title: string,
  ): { ok: true; file: string; duration: number } | { ok: false; error: string } => {
    const duration = Number(item.duration);
    if (!(duration > 0)) return { ok: false, error: `复合片段 ${item.id} 的时长必须大于 0` };
    const key = compoundCacheKey(item.id, item.project, outputSpec);
    const cacheFile = path.join(compoundCacheDir, `${key}.mp4`);
    const hit = !input.hostFilesystemDisabled
      && fs.existsSync(cacheFile)
      && fs.statSync(cacheFile).size > 0;
    let innerDuration = duration;

    if (!hit) {
      const innerWorkDir = path.join(workDir, `compound-${safeStem(item.id)}`);
      if (!input.hostFilesystemDisabled) {
        fs.mkdirSync(compoundCacheDir, { recursive: true });
        fs.mkdirSync(innerWorkDir, { recursive: true });
      }
      const innerProject = v2ViewsOfV3(item.project);
      innerProject.output = {
        ...innerProject.output,
        size: `${W}x${H}`,
        fps,
        quality: outputSpec.quality as ExportQuality,
        interpolate,
      };
      const recursive = buildTrackPlan({
        ...input,
        project: innerProject,
        workDir: innerWorkDir,
        outFile: cacheFile,
        cover: false,
        bgmFile: undefined,
        precomposed: undefined,
        compoundCacheDir,
      });
      if (!recursive.ok) return recursive;
      innerDuration = recursive.plan.totalDuration;
      steps.push(...recursive.plan.steps.map((step) => ({
        ...step,
        label: `复合片段 ${item.id} / ${step.label}`,
      })));
      assets.push(...recursive.plan.assets);
    }

    const transform = item.transform || {};
    const x = Number(transform.x ?? 0);
    const y = Number(transform.y ?? 0);
    const scale = Math.max(0.01, Number(transform.scale ?? 1));
    const rotation = Number(transform.rotation ?? 0);
    const opacity = Math.max(0, Math.min(1, Number(transform.opacity ?? 1)));
    const volume = Math.max(0, Number(item.audio?.volume ?? 1));
    const muted = item.audio?.muted === true;
    const needsTransform = Math.abs(x) > EPS_NUM || Math.abs(y) > EPS_NUM
      || Math.abs(scale - 1) > EPS_NUM || Math.abs(rotation) > EPS_NUM
      || opacity < 0.999;
    const needsAudio = muted || Math.abs(volume - 1) > EPS_NUM;
    const needsTiming = Math.abs(innerDuration - duration) > EPS_NUM;
    if (!needsTransform && !needsAudio && !needsTiming) {
      return { ok: true, file: cacheFile, duration };
    }

    const adapted = path.join(workDir, `${title}-${safeStem(item.id)}-${key.slice(-8)}.mp4`);
    const padSec = Math.max(0, duration - innerDuration);
    const visual: string[] = [
      `trim=duration=${duration.toFixed(3)}`,
      'setpts=PTS-STARTPTS',
      `scale=iw*${scale.toFixed(6)}:ih*${scale.toFixed(6)}:flags=lanczos`,
    ];
    if (Math.abs(rotation) > EPS_NUM) {
      visual.push(`rotate=${(rotation * Math.PI / 180).toFixed(9)}:ow=rotw(iw):oh=roth(ih):c=none`);
    }
    visual.push('setsar=1', 'format=rgba');
    if (padSec > EPS_NUM) visual.push(`tpad=stop_mode=clone:stop_duration=${padSec.toFixed(3)}`);
    if (opacity < 0.999) visual.push(`colorchannelmixer=aa=${opacity.toFixed(3)}`);
    const vol = muted ? 0 : volume;
    const fc = [
      `color=c=black:s=${W}x${H}:r=${fps}:d=${duration.toFixed(3)}[bg]`,
      `[0:v]${visual.join(',')}[fg]`,
      `[bg][fg]overlay=x=${(W / 2 + x).toFixed(3)}-w/2:y=${(H / 2 + y).toFixed(3)}-h/2:shortest=1,format=yuv420p[v]`,
      `[0:a]atrim=duration=${duration.toFixed(3)},asetpts=PTS-STARTPTS${padSec > EPS_NUM ? `,apad=pad_dur=${padSec.toFixed(3)}` : ''},volume=${vol.toFixed(3)}[a]`,
    ].join(';');
    steps.push({
      label: `${title}：应用变换/音频（复合片段 ${item.id}）`,
      args: ['-y', '-i', cacheFile, '-filter_complex', fc, '-map', '[v]', '-map', '[a]',
        '-t', duration.toFixed(3), ...x264, '-c:a', 'aac', '-b:a', ab, '-movflags', '+faststart', adapted],
      out: adapted,
    });
    return { ok: true, file: adapted, duration };
  };

  const blackSegment = (dur: number, file: string, label: string): void => {
    steps.push({
      label,
      args: ['-y',
        '-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=${fps}:d=${dur.toFixed(3)}`,
        '-f', 'lavfi', '-t', dur.toFixed(3), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
        '-shortest', ...x264, '-c:a', 'aac', '-b:a', ab, '-ar', '48000', '-ac', '2', file],
      out: file,
    });
  };

  // ── 非主轨：每段加工成同规格文件，记录窗口 ──
  type OverlayPlan = { file: string; start: number; end: number; opacity: number; blend?: BlendModeId };
  const overlays: OverlayPlan[] = [];
  for (let ti = 1; ti < videoTracks.length; ti++) {
    const track = videoTracks[ti];
    const items = orderByStart(track.items.filter((it) => isClipItem(it) || isCompoundItem(it)));
    const clips = items.filter(isClipItem);
    const baked = bakeSegmentAssets({
      clips: clips.map((c) => c.segment), workDir, W, H, steps, assets, keyPrefix: `t${ti}-`,
    });
    const ctx = makeCtx(baked.maskFiles, baked.hslFiles);
    let prevEnd = -Infinity;
    for (let k = 0; k < items.length; k++) {
      const it = items[k];
      if (it.start == null || it.duration == null) {
        return { ok: false, error: `视频轨 ${track.id} 的片段 ${it.id} 缺少时间信息（旧片段未探测时长）` };
      }
      if (it.start < prevEnd - 1e-6) {
        return { ok: false, error: `视频轨 ${track.id} 内片段重叠（${it.id}）：同轨不允许重叠，请移到新轨` };
      }
      prevEnd = it.start + it.duration;
      let file: string;
      if (isCompoundItem(it)) {
        const r = planCompoundSource(it, `轨 ${ti + 1} 第 ${k + 1} 段`);
        if (!r.ok) return r;
        file = r.file;
      } else {
        const r = planSegmentStage(ctx, it.segment, {
          key: `t${ti}`, index: k + 1, title: `轨 ${ti + 1} 第 ${k + 1} 段`, mute: true,
        });
        if (!r.ok) return r;
        file = r.file;
      }
      overlays.push({
        file, start: it.start, end: it.start + it.duration,
        opacity: track.opacity ?? 1,
        ...(track.blend ? { blend: track.blend } : {}),
      });
    }
  }

  // ── 主轨：逐段加工 + 空档补黑 → concat ──
  const mainTrack = videoTracks[0];
  const mainItems = orderByStart(mainTrack.items.filter((it) => isClipItem(it) || isCompoundItem(it)));
  const mainClips = mainItems.filter(isClipItem);
  const mainBaked = bakeSegmentAssets({
    clips: mainClips.map((c) => c.segment), workDir, W, H, steps, assets,
  });
  const mainCtx = makeCtx(mainBaked.maskFiles, mainBaked.hslFiles);

  const concatItems: Array<{ file: string; segDur: number; transition?: ClipSegment['transition'] }> = [];
  let cursor = 0;
  for (let k = 0; k < mainItems.length; k++) {
    const it = mainItems[k];
    if (it.start == null || it.duration == null) {
      return { ok: false, error: `主轨片段 ${it.id} 缺少时间信息（旧片段未探测时长）` };
    }
    if (it.start < cursor - 1e-6) {
      return { ok: false, error: `主轨片段 ${it.id} 与上一段重叠：同轨不允许重叠，请移到新轨` };
    }
    if (it.start > cursor + 1e-6) {
      const gap = it.start - cursor;
      const gapFile = path.join(workDir, `track0-gap-${pad(k + 1)}.mp4`);
      blackSegment(gap, gapFile, `主轨补黑场（${gap.toFixed(2)}s）`);
      concatItems.push({ file: gapFile, segDur: gap });
    }
    if (isCompoundItem(it)) {
      const r = planCompoundSource(it, `主轨第 ${k + 1} 段`);
      if (!r.ok) return r;
      concatItems.push({ file: r.file, segDur: r.duration });
      cursor = it.start + r.duration;
    } else {
      const r = planSegmentStage(mainCtx, it.segment, {
        key: 'track0', index: k + 1, title: `主轨第 ${k + 1} 段`,
      });
      if (!r.ok) return r;
      concatItems.push({
        file: r.file, segDur: r.filmDur,
        ...(it.segment.transition ? { transition: it.segment.transition } : {}),
      });
      cursor = it.start + r.filmDur;
    }
  }

  const overlayEnd = overlays.reduce((m, o) => Math.max(m, o.end), 0);
  if (!concatItems.length) {
    // 主轨为空：铺一段黑底当底板（时长为其它轨的最大结束时间）
    if (!(overlayEnd > 0)) return { ok: false, error: '多轨渲染：所有轨都没有内容' };
    const base = path.join(workDir, 'track0-blank.mp4');
    blackSegment(overlayEnd, base, `主轨空白（补黑 ${overlayEnd.toFixed(2)}s）`);
    concatItems.push({ file: base, segDur: overlayEnd });
  }
  const mainConcat = planConcatStage({ items: concatItems, workDir, x264, ab, steps, assets, prefix: 'track0-' });
  const total = Math.max(mainConcat.duration, overlayEnd);

  // ── 顶层：把非主轨按窗口叠加到主轨上 ──
  let compositeFile = mainConcat.file;
  if (overlays.length) {
    const composite = path.join(workDir, 'tracks.mp4');
    const args: string[] = ['-y', '-i', mainConcat.file];
    const fc: string[] = [];
    let prev = '0:v';
    for (let k = 0; k < overlays.length; k++) {
      const o = overlays[k];
      args.push('-i', o.file);
      // ★ setpts 对齐成片时间轴（与 ②.5 同一教训）：-ss/-t 后输入 PTS 从 0 起，
      //   不对齐会让叠加内容整体后移 start 秒。
      const chain = [`setpts=PTS+${o.start.toFixed(3)}/TB`];
      if (o.opacity < 0.999) chain.push('format=rgba', `colorchannelmixer=aa=${o.opacity.toFixed(3)}`);
      const bm = o.blend ? blendModeOf(o.blend) : null;
      if (!bm || !bm.mode || !bm.neutral) {
        fc.push(`[${k + 1}:v]${chain.join(',')}[ov${k}]`);
        fc.push(`[${prev}][ov${k}]overlay=x=0:y=0:enable='between(t,${o.start.toFixed(3)},${o.end.toFixed(3)})'[v${k}]`);
      } else {
        // 混合模式：中性色画布 + 窗口叠层 + blend（与 ②.5 同一套做法）
        fc.push(`color=c=0x${bm.neutral.slice(1)}:s=${W}x${H}:r=${fps}:d=${total.toFixed(3)}[bl${k}]`);
        fc.push(`[${k + 1}:v]${[...chain, `fps=${fps}`].join(',')}[ov${k}]`);
        fc.push(`[bl${k}][ov${k}]overlay=x=0:y=0:enable='between(t,${o.start.toFixed(3)},${o.end.toFixed(3)})':eof_action=repeat,format=yuv420p[ly${k}]`);
        fc.push(`[${prev}][ly${k}]blend=all_mode=${bm.mode}:all_opacity=${o.opacity.toFixed(3)}:shortest=1[v${k}]`);
      }
      prev = `v${k}`;
    }
    // 音频只取主轨（非主轨 mute=true 只有静音轨；额外音频由 ③.8 混入）
    args.push('-filter_complex', fc.join(';'), '-map', `[${prev}]`, '-map', '0:a?',
      ...x264, '-c:a', 'aac', '-b:a', ab, '-movflags', '+faststart', composite);
    steps.push({ label: `视频轨叠加（${overlays.length} 段）`, args, out: composite });
    compositeFile = composite;
  }

  // ── 后续阶段复用单轨计划（precomposed 跳过段加工/拼接） ──
  const synthetic: ClipProject = {
    ...project,
    clips: [{ id: '__tracks__', file: compositeFile, label: '多轨合成' }],
    audios: audioFromTracks,
  };
  const delegated = buildRenderPlan({
    ...input,
    project: synthetic,
    precomposed: { file: compositeFile, duration: total },
  });
  if (!delegated.ok) return delegated;
  return {
    ok: true,
    plan: {
      ...delegated.plan,
      steps: [...steps, ...delegated.plan.steps],
      assets: [...assets, ...delegated.plan.assets],
      totalDuration: Number(total.toFixed(3)),
    },
  };
}

function atempoChain(factor: number): string {
  let f = Math.max(0.25, Math.min(4, factor));
  const parts: string[] = [];
  while (f > 2.0) { parts.push('atempo=2.0'); f /= 2.0; }
  while (f < 0.5) { parts.push('atempo=0.5'); f /= 0.5; }
  parts.push(`atempo=${f.toFixed(4)}`);
  return parts.join(',');
}

/** #RRGGBB → libass &HAABBGGRR&（字节序反转）。 */
/**
 * #RRGGBB / #RRGGBBAA → ASS 颜色 `&HAABBGGRR&`。
 * ★ 8 位时必须换算 alpha：前端/工具里的 AA 是**不透明度**（FF=不透明），
 *   ASS 的 alpha 是**透明度**（00=不透明），直接沿用会让半透明底板变成全透明/全不透明。
 *   此前只认 6 位，8 位直接回落兜底色 —— 模板里的半透明底板其实一直没生效。
 */
export function hexToAss(v: string | undefined, fallback: string): string {
  const s = String(v || '').trim().replace(/^#/, '');
  const rgb = s.slice(0, 6);
  if (!/^[0-9a-fA-F]{6}$/.test(rgb)) return fallback;
  if (s.length !== 6 && !(s.length === 8 && /^[0-9a-fA-F]{2}$/.test(s.slice(6)))) return fallback;
  const r = rgb.slice(0, 2), g = rgb.slice(2, 4), b = rgb.slice(4, 6);
  const a = s.length === 8 ? (255 - parseInt(s.slice(6, 8), 16)).toString(16).padStart(2, '0') : '00';
  return `&H${a}${b}${g}${r}&`.toUpperCase();
}

/** 字幕条目 → SRT（供无动画路线与外部播放器；有动画时另生成 ASS）。 */
export function buildSrtFromTexts(texts: ClipProject['texts']): string {
  const fmt = (sec: number) => {
    const c = Math.max(0, sec);
    const h = Math.floor(c / 3600), m = Math.floor((c % 3600) / 60), s = Math.floor(c % 60);
    const ms = Math.round((c - Math.floor(c)) * 1000);
    const p = (n: number, w = 2) => String(n).padStart(w, '0');
    return `${p(h)}:${p(m)}:${p(s)},${p(ms, 3)}`;
  };
  return texts
    .slice()
    .sort((a, b) => a.start - b.start)
    .map((t, i) => `${i + 1}\n${fmt(t.start)} --> ${fmt(t.end)}\n${t.text}`)
    .join('\n\n') + '\n';
}

/**
 * 文字层是否带变换（P0-2b）—— 决定字幕走 ASS（有）还是原来的 SRT 路径（无）。
 * ★ 这是「老工程出片逐字节不变」的开关：没有 transform/keyframes 的工程永远走 SRT。
 */
export function textHasTransform(t: ClipText): boolean {
  const tf = t.transform;
  return !!(
    (tf && (tf.x != null || tf.y != null || tf.scale != null || tf.rotation != null || tf.opacity != null)) ||
    t.keyframes?.length
  );
}

/** P1-2：这条字幕是否用了 ASS 专属排版（字体/字距/行距/加粗斜体/花字底板）。 */
export function textHasTypography(t: ClipText): boolean {
  return !!(
    t.fontFamily ||
    t.letterSpacingPx ||
    t.lineSpacingPx ||
    t.bold ||
    t.italic ||
    t.plateColor
  );
}

/**
 * 生成字幕资产：返回 SRT 与（有动画/变换时的）ASS 文本。
 *
 * ★ 逐条动画：条片子可以混用多种动效（片头 zoom、中段 karaoke、结尾 fade）——
 *   所以对**每一条**分别标记它自己的 preset/方向/对齐，而不是拿第一条的预设套全片
 *   （那样后两条会被静默按第一条渲染，用户看到的效果与要求不一致且不报错）。
 * 用 buildAss 复用 mcp/subtitle-style.ts 的 8 种动画 —— 剪辑模式与对话剪辑同一套实现。
 * ★ P0-2b：任一条带图层变换（transform/keyframes）时**也要**出 ASS —— 位移/旋转/缩放/透明度
 *   是逐条内联标签，SRT+force_style 表达不了。两条路的选择只看"有没有动画/变换"。
 */
export function buildSubtitleAssets(
  project: ClipProject,
  resX: number,
  resY: number,
): { srt: string; ass?: string } {
  const srt = buildSrtFromTexts(project.texts);
  const anims = new Set(SUBTITLE_ANIMATION_PRESETS.map((p) => p.id));
  const withAnim = project.texts.filter((t) => t.animation && anims.has(t.animation));
  const hasTransform = project.texts.some(textHasTransform);
  // P1-2：字体/字距/行距/加粗斜体/花字底板都只能走 ASS（SRT 没有这些样式位）
  const hasTypo = project.texts.some(textHasTypography);
  if (!withAnim.length && !hasTransform && !hasTypo) return { srt };
  const base = withAnim[0] || project.texts[0];
  if (!base) return { srt };
  const fsPx = Math.max(6, Math.round((base.fontSizePx ?? 88) * resY / 1920));
  // ★ 用字幕自己的 outlinePx（模板会写不同宽度），缺省 12；此前固定 12 导致"样式模板改了描边没反应"
  const olPx = Math.max(0, Math.round((base.outlinePx ?? 12) * resY / 1920));
  const mvPx = base.safeArea ? Math.round(420 * resY / 1920) : Math.round(200 * resY / 1920);

  // SRT 解析出的条目与工程 texts 一一对应（buildSrtFromTexts 按时序排序，这里同序取动画）
  const ordered = project.texts.slice().sort((a, b) => a.start - b.start);
  const typoCueOf = (t: ClipText) => ({
    ...(t.fontFamily ? { fontFamily: t.fontFamily } : {}),
    ...(t.letterSpacingPx ? { letterSpacingPx: t.letterSpacingPx } : {}),
    ...(t.lineSpacingPx ? { lineSpacingPx: t.lineSpacingPx } : {}),
    ...(t.bold ? { bold: true } : {}),
    ...(t.italic ? { italic: true } : {}),
    ...(t.plateColor ? { plateColor: hexToAss(t.plateColor, '&H7F000000'), platePaddingPx: t.platePaddingPx ?? 18 } : {}),
  });
  const cues = parseSrt(srt).map((c, i) => {
    const t = ordered[i];
    if (!t) return { ...c, preset: 'none' };
    // ★ 变换优先于动画预设：两者都是整条 cue 的内联标签，同时套会互相覆盖（顺序决定谁赢），
    //   所以有变换时不再带 preset。
    if (textHasTransform(t)) {
      return {
        ...c,
        ...typoCueOf(t),
        ...(t.transform ? { transform: t.transform } : {}),
        ...(t.keyframes?.length ? { keyframes: t.keyframes } : {}),
      };
    }
    return t.animation && anims.has(t.animation)
      ? { ...c, ...typoCueOf(t), preset: t.animation, ...(t.slideDirection ? { slideDirection: t.slideDirection } : {}), ...(t.position ? { alignment: positionToAlign(t.position) } : {}) }
      : { ...c, ...typoCueOf(t), preset: 'none' };
  });

  const r = buildAss(cues, {
    preset: base.animation && anims.has(base.animation) ? base.animation : 'none',
    playResX: resX,
    playResY: resY,
    fontSizePx: fsPx,
    primaryColor: hexToAss(base.color, '&H00FFFFFF&'),
    outlineColor: hexToAss(base.outlineColor, '&H00000000&'),
    outlinePx: olPx,
    // 底板色（样式模板的"标签/新闻条"用它；ASS 走 BorderStyle=3）
    ...(base.backColor ? { backColor: hexToAss(base.backColor, '&H7F000000') } : {}),
    alignment: positionToAlign(base.position),
    marginVPx: mvPx,
    direction: base.slideDirection,
  });
  return r.ok ? { srt, ass: r.ass } : { srt };
}

function positionToAlign(p?: string): number {
  return p === 'top' ? 8 : p === 'center' ? 5 : 2;
}

export interface RunStepResult {
  ok: boolean;
  failedLabel?: string;
  stderr?: string;
  done: number;
}

/**
 * 执行渲染计划（调用方负责先落盘 concat.txt / srt / ass —— 见 plan steps 上的附挂字段）。
 * 任一步失败立即停止并回报失败步骤（不是笼统的"渲染失败"）。
 */
export async function runRenderPlan(
  ffmpegBin: string,
  steps: RenderPlanStep[],
  onProgress?: (done: number, total: number, label: string) => void,
): Promise<RunStepResult> {
  let done = 0;
  for (const step of steps) {
    if (!step.args.length) { done++; onProgress?.(done, steps.length, step.label); continue; }
    if (currentDeviceExecution()?.capabilities.filesystem && step.out) {
      await getPlatformAdapter().fs.mkdir(dirnameAnyPath(step.out)).catch(() => undefined);
    }
    const r = await runCmd(ffmpegBin, step.args, { timeoutMs: 1800000, maxBuffer: 16 * 1024 * 1024 });
    if (!r.ok) {
      return { ok: false, failedLabel: step.label, stderr: (r.stderr || r.error || '').slice(-1500), done };
    }
    done++;
    onProgress?.(done, steps.length, step.label);
  }
  return { ok: true, done };
}
