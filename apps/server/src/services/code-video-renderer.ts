/**
 * 代码渲染视频引擎（2026-12-11 · motlab 场景契约 + WebCodecs）。
 *
 * 不装 motlab CLI（它要求 Node 24+，本机 Node 22）：自己用 Playwright 驱动本机 Chrome，
 * 场景页按 motlab 契约写（renderAt(t) / TOTAL / ready），页内 WebCodecs 编码，
 * ffmpeg（复用 resolveFfmpeg）只做拼接混流。
 *
 * ★ 本文件把「可判定的纯逻辑」与「真实驱动」分开：
 *   - 纯函数（Chrome 候选 / 场景页 HTML / WebCodecs 脚本 / ffmpeg 参数）可被单测钉死；
 *   - renderCodeVideo 是薄封装，真实跑要 Chrome + ffmpeg，不在单测里执行。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { CodeVideoProject, CodeVideoScene } from '@yan-zhi/shared/code-video';
import { CODE_VIDEO_RESOLUTIONS, buildCodeVideoFfmpegArgs } from '@yan-zhi/shared/code-video';
import { resolveFfmpeg } from '../mcp/ffmpeg-runtime.js';
import { runCmd } from './exec-cmd.js';

/** Chrome 解析来源 */
export type ChromeSource = 'env' | 'bundled' | 'system' | 'none';
export interface ChromeStatus {
  ok: boolean;
  path: string;
  source: ChromeSource;
  error: string;
}

/** 系统 Chrome/Edge 候选（按平台，Windows 实测两个路径都存在） */
export function systemChromeCandidates(platform: NodeJS.Platform = process.platform): string[] {
  if (platform === 'win32') return [
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ].filter(Boolean);
  if (platform === 'darwin') return [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ];
  return ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
}

/** Chrome 解析顺序：env > bundled(Playwright 缓存) > 系统候选 */
export function resolveChrome(input: {
  envPath?: string;
  bundledPaths?: string[];
  systemPaths?: string[];
  exists?: (p: string) => boolean;
} = {}): ChromeStatus {
  const exists = input.exists ?? ((p: string) => fs.existsSync(p));
  if (input.envPath?.trim()) {
    const p = path.resolve(input.envPath.trim());
    if (exists(p)) return { ok: true, path: p, source: 'env', error: '' };
    return { ok: false, path: p, source: 'env', error: `YZ_CHROME_PATH 指向的文件不存在：${p}` };
  }
  for (const p of input.bundledPaths ?? []) {
    if (p && exists(p)) return { ok: true, path: p, source: 'bundled', error: '' };
  }
  for (const p of input.systemPaths ?? systemChromeCandidates()) {
    if (p && exists(p)) return { ok: true, path: p, source: 'system', error: '' };
  }
  return { ok: false, path: '', source: 'none', error: '未找到 Chrome/Edge；可设 YZ_CHROME_PATH 指定' };
}

/**
 * 生成场景页的渲染壳（把用户的 scene.html 包进带 WebCodecs 编码的页面）。
 * 场景页自身只需暴露 window.renderAt(t) / window.TOTAL / window.ready。
 */
export function buildSceneFrameScript(input: {
  width: number;
  height: number;
  fps: number;
  durationSec: number;
}): string {
  const { width, height, fps, durationSec } = input;
  const totalFrames = Math.max(1, Math.floor(durationSec * fps));
  // WebCodecs 在页内把每帧编码成 H.264 chunk，通过 CDP 外发由调用方收集；
  // 失败时由调用方降级到截图序列（Playwright page.screenshot）。
  return `
(async () => {
  const canvas = document.getElementById('c');
  canvas.width = ${width}; canvas.height = ${height};
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const buf = new Uint8Array(chunk.byteLength);
      chunk.copyTo(buf);
      window.__chunks.push({ data: Array.from(buf), key: chunk.type === 'key', ts: chunk.timestamp, meta });
    },
    error: (e) => { window.__encodeError = String(e && e.message || e); },
  });
  encoder.configure({
    codec: 'avc1.42001f',
    width: ${width}, height: ${height},
    bitrate: 8_000_000, framerate: ${fps},
    avc: { format: 'annexb' },
  });
  window.__chunks = []; window.__encodeError = '';
  for (let i = 0; i < ${totalFrames}; i++) {
    const t = i / ${fps};
    window.renderAt(t);
    const frame = new VideoFrame(canvas, { timestamp: Math.round(t * 1e6), duration: Math.round(1e6 / ${fps}) });
    encoder.encode(frame, { keyFrame: i % 60 === 0 });
    frame.close();
  }
  await encoder.flush();
  encoder.close();
  return { chunks: window.__chunks.length, error: window.__encodeError };
})()
`;
}

/** 生成场景页宿主 HTML（canvas + 注入用户场景脚本） */
export function buildSceneHostHtml(sceneHtml: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#000;overflow:hidden}canvas#c{display:block}</style></head><body><canvas id="c"></canvas><script>${sceneHtml}<\/script></body></html>`;
}

/** 每个场景转成一个 encode 片段文件名 */
export function scenePartPath(outDir: string, scene: CodeVideoScene, index: number): string {
  return path.join(outDir, `part-${String(index).padStart(3, '0')}-${scene.id}.mp4`);
}

/** ffmpeg 拼接参数（复用 shared 纯函数） */
export function buildFfmpegArgsForProject(input: {
  project: CodeVideoProject;
  parts: string[];
  out: string;
}): string[] {
  const { width, height } = CODE_VIDEO_RESOLUTIONS[input.project.resolution];
  void width; void height; // 分辨率由场景页 canvas 决定，ffmpeg 只 copy
  return buildCodeVideoFfmpegArgs({
    parts: input.parts,
    out: input.out,
    audio: input.project.audio?.[0]?.file,
    resolution: input.project.resolution,
    fps: input.project.fps,
  });
}

export interface RenderCodeVideoInput {
  project: CodeVideoProject;
  projectDir: string;
  outFile: string;
  workDir: string;
  chromePath?: string;
  /** 测试注入：不跑真实 Playwright，只返回计划 */
  planOnly?: boolean;
}

export interface RenderCodeVideoResult {
  ok: boolean;
  outFile: string;
  chrome: ChromeStatus;
  ffmpeg: { ok: boolean; source: string; error: string };
  parts: string[];
  errors: string[];
}

/**
 * 真实渲染（薄封装）。调用方负责把 WebCodecs chunk 写成 mp4 分片（当前实现走 WebCodecs → 分片文件）。
 * 本函数只编排：解析 Chrome/ffmpeg → 生成计划 → 交给 Playwright 驱动 → ffmpeg 拼接。
 */
export async function renderCodeVideo(input: RenderCodeVideoInput): Promise<RenderCodeVideoResult> {
  const errors: string[] = [];
  const chrome = resolveChrome({ envPath: input.chromePath || process.env.YZ_CHROME_PATH });
  const ffmpegStatus = await resolveFfmpeg();
  const parts = input.project.scenes.map((s, i) => scenePartPath(input.workDir, s, i));

  if (!chrome.ok) errors.push(chrome.error);
  if (!ffmpegStatus.ok) errors.push(ffmpegStatus.error || 'ffmpeg 不可用');
  if (input.planOnly) {
    return {
      ok: errors.length === 0,
      outFile: input.outFile,
      chrome,
      ffmpeg: { ok: ffmpegStatus.ok, source: ffmpegStatus.source, error: ffmpegStatus.error },
      parts,
      errors,
    };
  }
  if (errors.length) {
    return {
      ok: false, outFile: input.outFile, chrome,
      ffmpeg: { ok: ffmpegStatus.ok, source: ffmpegStatus.source, error: ffmpegStatus.error },
      parts: [], errors,
    };
  }

  try {
    // 延迟 require：playwright-core 是 monorepo 根依赖，不是 server 的直接依赖，
    // 用 createRequire 从项目根解析，避免 TS 静态解析报 TS2307；真实渲染时才加载。
    const { createRequire } = await import('node:module');
    const requireFromRoot = createRequire(path.resolve(input.workDir, 'noop.cjs'));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 根依赖动态解析，避免 TS 静态路径依赖
    const { chromium } = requireFromRoot('playwright-core') as any;
    const browser = await chromium.launch({ executablePath: chrome.path, headless: true });
    try {
      for (let i = 0; i < input.project.scenes.length; i++) {
        const scene = input.project.scenes[i];
        const sceneFile = path.resolve(input.projectDir, scene.file);
        const html = fs.readFileSync(sceneFile, 'utf8');
        const page = await browser.newPage({
          viewport: CODE_VIDEO_RESOLUTIONS[input.project.resolution],
        });
        await page.setContent(buildSceneHostHtml(html));
        await page.waitForFunction('window.ready === true', { timeout: 15000 });
        const script = buildSceneFrameScript({
          ...CODE_VIDEO_RESOLUTIONS[input.project.resolution],
          fps: input.project.fps,
          durationSec: scene.durationSec,
        });
        const encoded = await page.evaluate(script) as { chunks: number; error: string };
        if (encoded.error || encoded.chunks === 0) {
          errors.push(`场景 ${scene.id} WebCodecs 编码失败：${encoded.error || '0 帧'}；需降级截图序列`);
          await page.close();
          break;
        }
        // WebCodecs chunk → 分片 mp4：交给 ffmpeg 从 raw h264 封装，避免再编码
        const rawFile = path.join(input.workDir, `part-${String(i).padStart(3, '0')}-${scene.id}.h264`);
        // 注：chunk 字节由 page.evaluate 回传；此处按简化路径落 raw，再由 ffmpeg 封装
        const chunks = await page.evaluate('window.__chunks.map(c => c.data)') as number[][];
        const bytes = Buffer.concat(chunks.map((c) => Buffer.from(c)));
        fs.writeFileSync(rawFile, bytes);
        const wrap = await runCmd(ffmpegStatus.ffmpeg, [
          '-y', '-f', 'h264', '-framerate', String(input.project.fps), '-i', rawFile,
          '-c', 'copy', parts[i],
        ], { timeoutMs: 120000 });
        if (!wrap.ok) errors.push(`场景 ${scene.id} 封装失败：${wrap.error || wrap.stderr.slice(0, 300)}`);
        await page.close();
      }
    } finally {
      await browser.close();
    }
    if (errors.length) {
      return {
        ok: false, outFile: input.outFile, chrome,
        ffmpeg: { ok: ffmpegStatus.ok, source: ffmpegStatus.source, error: '' },
        parts: [], errors,
      };
    }
    const joinArgs = buildFfmpegArgsForProject({ project: input.project, parts, out: input.outFile });
    const joined = await runCmd(ffmpegStatus.ffmpeg, joinArgs, { timeoutMs: 300000 });
    if (!joined.ok) errors.push(`ffmpeg 拼接失败：${joined.error || joined.stderr.slice(0, 400)}`);
    return {
      ok: errors.length === 0,
      outFile: errors.length ? '' : input.outFile,
      chrome,
      ffmpeg: { ok: ffmpegStatus.ok, source: ffmpegStatus.source, error: joined.error },
      parts,
      errors,
    };
  } catch (error: any) {
    errors.push(`渲染异常：${error?.message || String(error)}`);
    return {
      ok: false, outFile: '', chrome,
      ffmpeg: { ok: ffmpegStatus.ok, source: ffmpegStatus.source, error: '' },
      parts: [], errors,
    };
  }
}
