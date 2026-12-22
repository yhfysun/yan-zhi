/**
 * 代码渲染视频 · 场景契约（2026-12-11 · motlab 机制融合）。
 *
 * 对齐 motlab 的 project.json + renderAt(t) 场景页契约，但不引它的 CLI（要求 Node 24+）。
 * 本模块是纯逻辑（无 DOM / Node 依赖），三端共用：类型 + 校验 + ffmpeg 命令拼装。
 *
 * 场景页契约（与 motlab 一致，Agent 照此写 HTML）：
 *   <canvas id="c"></canvas>
 *   window.TOTAL = 3; window.ready = false;
 *   window.renderAt = (t) => { ... };  window.ready = true;
 */

export type CodeVideoTransition = 'none' | 'fade' | 'cut';
export type CodeVideoResolution = '720p' | '1080p' | '1440p' | '4K';

export interface CodeVideoScene {
  id: string;
  /** 场景 HTML 文件路径（相对 project.json 所在目录） */
  file: string;
  /** 场景时长（秒，>0） */
  durationSec: number;
  /** 与下一场景的转场，默认 none */
  transition?: CodeVideoTransition;
}

export interface CodeVideoAudio {
  file: string;
  /** 音量 0~1 */
  gain?: number;
}

export interface CodeVideoProject {
  schemaVersion: 1;
  name: string;
  resolution: CodeVideoResolution;
  fps: number;
  scenes: CodeVideoScene[];
  audio?: CodeVideoAudio[];
}

export interface CodeVideoValidationResult {
  ok: boolean;
  errors: string[];
  project: CodeVideoProject | null;
}

export const CODE_VIDEO_RESOLUTIONS: Record<CodeVideoResolution, { width: number; height: number }> = {
  '720p': { width: 1280, height: 720 },
  '1080p': { width: 1920, height: 1080 },
  '1440p': { width: 2560, height: 1440 },
  '4K': { width: 3840, height: 2160 },
};

const TRANSITIONS = new Set<CodeVideoTransition>(['none', 'fade', 'cut']);
const MAX_SCENES = 200;
const MAX_NAME = 200;
const MAX_FILE = 1000;

function isObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** 校验并归一化 project.json；任一场景非法即整体拒绝 */
export function validateCodeVideoProject(input: unknown): CodeVideoValidationResult {
  const errors: string[] = [];
  if (!isObject(input)) return { ok: false, errors: ['project 必须是对象'], project: null };

  if (input.schemaVersion !== 1) errors.push('schemaVersion 必须为 1');
  const name = text(input.name, MAX_NAME);
  if (!name) errors.push('name 不能为空');
  const resolution = String(input.resolution ?? '') as CodeVideoResolution;
  if (!Object.prototype.hasOwnProperty.call(CODE_VIDEO_RESOLUTIONS, resolution)) {
    errors.push(`resolution 必须是 720p/1080p/1440p/4K，收到 ${String(input.resolution)}`);
  }
  const fps = Number(input.fps);
  if (!Number.isInteger(fps) || fps < 1 || fps > 120) errors.push('fps 必须是 1~120 的整数');

  const rawScenes = Array.isArray(input.scenes) ? input.scenes : [];
  if (!rawScenes.length) errors.push('scenes 不能为空');
  if (rawScenes.length > MAX_SCENES) errors.push(`scenes 超过上限 ${MAX_SCENES}`);

  const seen = new Set<string>();
  const scenes: CodeVideoScene[] = [];
  for (let i = 0; i < Math.min(rawScenes.length, MAX_SCENES); i++) {
    const raw = rawScenes[i];
    const at = `scenes[${i}]`;
    if (!isObject(raw)) { errors.push(`${at} 必须是对象`); continue; }
    const id = text(raw.id, 200);
    if (!id) errors.push(`${at}.id 不能为空`);
    else if (seen.has(id)) errors.push(`${at}.id 重复：${id}`);
    else seen.add(id);
    const file = text(raw.file, MAX_FILE);
    if (!file) errors.push(`${at}.file 不能为空`);
    const durationSec = Number(raw.durationSec);
    if (!Number.isFinite(durationSec) || durationSec <= 0) errors.push(`${at}.durationSec 必须 >0`);
    const transition = (raw.transition ?? 'none') as CodeVideoTransition;
    if (!TRANSITIONS.has(transition)) errors.push(`${at}.transition 必须是 none/fade/cut`);
    scenes.push({
      id,
      file,
      durationSec,
      transition,
    });
  }

  const audio: CodeVideoAudio[] = [];
  if (input.audio !== undefined && !Array.isArray(input.audio)) errors.push('audio 必须是数组');
  for (const raw of Array.isArray(input.audio) ? input.audio.slice(0, 50) : []) {
    if (!isObject(raw)) { errors.push('audio 项必须是对象'); continue; }
    const file = text(raw.file, MAX_FILE);
    if (!file) { errors.push('audio.file 不能为空'); continue; }
    const gain = raw.gain === undefined ? undefined : Number(raw.gain);
    if (gain !== undefined && (!Number.isFinite(gain) || gain < 0 || gain > 1)) errors.push('audio.gain 必须是 0~1');
    audio.push({ file, ...(gain !== undefined ? { gain } : {}) });
  }

  if (errors.length) return { ok: false, errors, project: null };
  return {
    ok: true,
    errors: [],
    project: {
      schemaVersion: 1,
      name,
      resolution,
      fps,
      scenes,
      ...(audio.length ? { audio } : {}),
    },
  };
}

/** 项目总时长（秒） */
export function codeVideoDuration(project: CodeVideoProject): number {
  return project.scenes.reduce((sum, s) => sum + s.durationSec, 0);
}

/**
 * 零件级改稿（2026-12-22 · Fotor「代码成片」融入方案 §2.2）：
 * 场景页把可改内容写成占位符 `@@NAME@@`，出片后只替换占位值、不重写整段代码。
 * 纯函数、确定性；配合 code_video_render 的可选 parts 入参使用。
 */
export const SCENE_PART_TOKEN = /^@@([A-Za-z0-9_]+)@@$/;

/** 从场景源码里提取所有零件占位符名（去重，按出现序） */
export function extractSceneParts(sourceJs: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of sourceJs.matchAll(/@@([A-Za-z0-9_]+)@@/g)) {
    if (!seen.has(m[1])) { seen.add(m[1]); out.push(m[1]); }
  }
  return out;
}

/** 把零件占位符 `@@NAME@@` 批量替换为给定值（未在 edits 里的占位符原样保留） */
export function applySceneParts(sourceJs: string, edits: Record<string, unknown>): string {
  let s = sourceJs;
  for (const [k, v] of Object.entries(edits)) {
    if (v === undefined) continue;
    s = s.split(`@@${k}@@`).join(String(v));
  }
  return s;
}

/**
 * 拼装 ffmpeg 拼接混流命令。
 *
 * ★ 2026-12-11 实测：`-filter_complex concat` 与 `-c:v copy` **不能共存**
 *   （ffmpeg 报 "Filtering and streamcopy cannot be used together"）。
 *   分片是同一次渲染产出的、编码参数一致 ⇒ 走 **concat demuxer** 纯流复制（快且无损）；
 *   只有需要改分辨率/帧率时才走滤镜重编码（reencode=true）。
 */
export function buildCodeVideoFfmpegArgs(input: {
  parts: string[];
  out: string;
  audio?: string;
  resolution: CodeVideoResolution;
  fps: number;
  /** true = 用滤镜重编码（分片参数不一致时）；默认 false = concat demuxer 流复制 */
  reencode?: boolean;
  /** concat demuxer 清单文件路径（reencode=false 时必填） */
  concatListFile?: string;
}): string[] {
  const args: string[] = ['-y'];
  if (!input.reencode) {
    // 纯流复制：concat demuxer
    args.push('-f', 'concat', '-safe', '0', '-i', input.concatListFile || input.parts[0]);
    if (input.audio) args.push('-i', input.audio);
    args.push('-c:v', 'copy');
    if (input.audio) args.push('-c:a', 'aac', '-shortest');
    args.push('-movflags', '+faststart', input.out);
    return args;
  }
  // 重编码路径：滤镜 concat
  for (const part of input.parts) args.push('-i', part);
  if (input.audio) args.push('-i', input.audio);
  const n = input.parts.length;
  const filter = input.audio
    ? `${Array.from({ length: n }, (_, i) => `[${i}:v]`).join('')}concat=n=${n}:v=1:a=0[v]`
    : `${Array.from({ length: n }, (_, i) => `[${i}:v]`).join('')}concat=n=${n}:v=1:a=0[v]`;
  args.push('-filter_complex', filter, '-map', '[v]');
  if (input.audio) args.push('-map', `${n}:a`, '-c:a', 'aac', '-shortest');
  args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', input.out);
  return args;
}
