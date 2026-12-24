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
 *
 * ★★★ 2026-12-11 实测定案（勿改回）：**WebCodecs 需要 secure context**。
 *   用 `page.setContent()` / `about:blank` 打开场景页时 `typeof VideoEncoder === 'undefined'`
 *   （headless / 有头 / --headless=new / swiftshader 全都一样，UA 正常也没用），
 *   于是永远走降级截图。改由本地 HTTP 服务（127.0.0.1）托管场景页后
 *   `isSecureContext === true`，`VideoEncoder` 可用且 `avc1.42001f` supported。
 *   ⇒ 场景页必须经 http://127.0.0.1 加载，**不能用 setContent**。
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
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

/**
 * Playwright 已安装的 Chromium 候选（Linux 服务器/托管 Web 最常用的浏览器来源）。
 * deploy-server 会把浏览器装到共享目录并设置 PLAYWRIGHT_BROWSERS_PATH；此前
 * resolveChrome 只认系统路径，导致服务器明明装了 Chromium 仍报“未找到 Chrome”。
 */
export function playwrightChromeCandidates(
  browsersPath: string | undefined = process.env.PLAYWRIGHT_BROWSERS_PATH,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const base = String(browsersPath || '').trim();
  if (!base) return [];
  let entries: string[] = [];
  try { entries = fs.readdirSync(base); } catch { return []; }
  const out: string[] = [];
  for (const entry of entries.filter((n) => n.startsWith('chromium-')).sort().reverse()) {
    const dir = path.join(base, entry);
    if (platform === 'win32') {
      out.push(
        path.join(dir, 'chrome-win64', 'chrome.exe'),
        path.join(dir, 'chrome-win', 'chrome.exe'),
      );
    } else if (platform === 'darwin') {
      out.push(
        path.join(dir, 'chrome-mac-arm64', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
        path.join(dir, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
      );
    } else {
      out.push(
        path.join(dir, 'chrome-linux64', 'chrome'),
        path.join(dir, 'chrome-linux', 'chrome'),
      );
    }
  }
  return out;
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
  for (const p of input.bundledPaths === undefined ? playwrightChromeCandidates() : []) {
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
  // ★ avc level 必须跟分辨率×帧率匹配，否则 VideoEncoder.configure 直接失败 → 整场景掉「逐帧截图」降级。
  //   原写死 3.1（上限≈720p30）会让 1080p 及以上全部走截图慢路径。按像素档位取最小可用 level，并放大码率。
  const px = width * height;
  const avcLevel = px <= 1280 * 720 ? '1f'      // 3.1
    : px <= 1920 * 1080 ? '28'                   // 4.0
    : px <= 2560 * 1440 ? '2a'                   // 4.2
    : '32';                                      // 5.0（4K）
  const codec = `avc1.4200${avcLevel}`;          // 基线档 + 自适应 level
  const bitrate = px <= 1280 * 720 ? 8_000_000
    : px <= 1920 * 1080 ? 14_000_000
    : px <= 2560 * 1440 ? 24_000_000
    : 45_000_000;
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
    codec: '${codec}',
    width: ${width}, height: ${height},
    bitrate: ${bitrate}, framerate: ${fps},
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
  concatListFile?: string;
  reencode?: boolean;
}): string[] {
  return buildCodeVideoFfmpegArgs({
    parts: input.parts,
    out: input.out,
    audio: input.project.audio?.[0]?.file,
    resolution: input.project.resolution,
    fps: input.project.fps,
    concatListFile: input.concatListFile,
    reencode: input.reencode,
  });
}

/** concat demuxer 清单内容（每行一个分片绝对路径，单引号转义） */
export function buildConcatListContent(parts: string[]): string {
  return parts
    .map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
    .join('\n') + '\n';
}

/**
 * 降级路径：把 WebCodecs 编码出来的裸 H.264 字节流封装成 mp4（不重编码）。
 * WebCodecs chunk 已是 annexb 码流，ffmpeg 只需 remux。
 */
export function buildH264WrapArgs(input: {
  rawFile: string;
  partFile: string;
  fps: number;
}): string[] {
  return [
    '-y', '-f', 'h264', '-framerate', String(input.fps), '-i', input.rawFile,
    '-c', 'copy', '-movflags', '+faststart', input.partFile,
  ];
}

/**
 * 降级路径 2（WebCodecs 完全不可用）：Playwright 逐帧截图 → ffmpeg 用 libx264 编码。
 * 慢但稳（每帧一次 screenshot + PNG 落盘），是最后的兜底。
 */
export function buildScreenshotEncodeArgs(input: {
  framesDir: string;
  partFile: string;
  fps: number;
  pattern?: string;
}): string[] {
  const pattern = input.pattern ?? path.join(input.framesDir, 'frame-%06d.png');
  return [
    '-y', '-framerate', String(input.fps), '-i', pattern,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18',
    '-movflags', '+faststart', input.partFile,
  ];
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
  /** 走了截图降级的场景（"sceneId(N 帧截图)"），空 = 全部走 WebCodecs */
  usedFallback?: string[];
}

export interface CodeVideoPreviewMoment {
  sceneIndex: number;
  scene: CodeVideoScene;
  sceneTimeSec: number;
  globalTimeSec: number;
}

export function resolveCodeVideoPreviewMoment(
  project: CodeVideoProject,
  atSec: number,
): CodeVideoPreviewMoment {
  const total = project.scenes.reduce((sum, scene) => sum + scene.durationSec, 0);
  if (!Number.isFinite(atSec) || atSec < 0 || atSec > total) {
    throw new Error(`预览时间必须在 0~${total} 秒之间`);
  }
  let cursor = 0;
  for (let i = 0; i < project.scenes.length; i++) {
    const scene = project.scenes[i];
    const end = cursor + scene.durationSec;
    if (atSec < end || i === project.scenes.length - 1) {
      return {
        sceneIndex: i,
        scene,
        sceneTimeSec: Math.min(scene.durationSec, Math.max(0, atSec - cursor)),
        globalTimeSec: atSec,
      };
    }
    cursor = end;
  }
  throw new Error('项目没有可预览场景');
}

export interface RenderCodeVideoPreviewInput {
  project: CodeVideoProject;
  projectDir: string;
  atSec: number;
  outFile: string;
  chromePath?: string;
}

export interface RenderCodeVideoPreviewResult {
  ok: boolean;
  outFile: string;
  moment: CodeVideoPreviewMoment | null;
  chrome: ChromeStatus;
  errors: string[];
}

/**
 * 只渲染一个指定时刻的 PNG。复用与整片渲染相同的场景页宿主和 Chrome，
 * 用于先看一帧再决定是否整片重渲。
 */
export async function renderCodeVideoPreview(
  input: RenderCodeVideoPreviewInput,
): Promise<RenderCodeVideoPreviewResult> {
  const chrome = resolveChrome({ envPath: input.chromePath || process.env.YZ_CHROME_PATH });
  const errors: string[] = [];
  let moment: CodeVideoPreviewMoment | null = null;
  if (!chrome.ok) errors.push(chrome.error);
  try {
    moment = resolveCodeVideoPreviewMoment(input.project, input.atSec);
  } catch (e: any) {
    errors.push(String(e?.message || e));
  }
  if (!moment || errors.length) {
    return { ok: false, outFile: '', moment, chrome, errors };
  }

  let sceneServer: http.Server | null = null;
  try {
    const sceneFile = path.resolve(input.projectDir, moment.scene.file);
    const html = buildSceneHostHtml(fs.readFileSync(sceneFile, 'utf8'));
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    sceneServer = server;
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as { port: number }).port;
    const { createRequire } = await import('node:module');
    const { fileURLToPath } = await import('node:url');
    const here = path.dirname(fileURLToPath(import.meta.url));
    const requireFromServer = createRequire(path.resolve(here, '../../package.json'));
    const { chromium } = requireFromServer('playwright') as any;
    const browser = await chromium.launch({ executablePath: chrome.path, headless: true });
    try {
      const { width, height } = CODE_VIDEO_RESOLUTIONS[input.project.resolution];
      const page = await browser.newPage({ viewport: { width, height } });
      await page.goto(`http://127.0.0.1:${port}/preview`);
      await page.waitForFunction('window.ready === true', { timeout: 15_000 });
      await page.evaluate(`window.renderAt(${moment.sceneTimeSec})`);
      fs.mkdirSync(path.dirname(input.outFile), { recursive: true });
      await page.screenshot({ path: input.outFile });
      await page.close();
    } finally {
      await browser.close();
    }
    return { ok: true, outFile: input.outFile, moment, chrome, errors: [] };
  } catch (e: any) {
    errors.push(`单帧预览失败：${e?.message || e}`);
    return { ok: false, outFile: '', moment, chrome, errors };
  } finally {
    if (sceneServer) await new Promise<void>((resolve) => sceneServer!.close(() => resolve()));
  }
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

  let sceneServer: http.Server | null = null;
  try {
    // ★ 场景页必须经 http://127.0.0.1 加载（secure context），否则 WebCodecs 不存在
    //   （见文件头 2026-12-11 定案）。本地临时服务器：内存里存「场景 id → 宿主 HTML」。
    const sceneHtml = new Map<string, string>();
    for (const scene of input.project.scenes) {
      const sceneFile = path.resolve(input.projectDir, scene.file);
      sceneHtml.set(scene.id, buildSceneHostHtml(fs.readFileSync(sceneFile, 'utf8')));
    }
    const server = http.createServer((req, res) => {
      const id = decodeURIComponent((req.url || '/').replace(/^\/+/, '').split('?')[0]);
      const html = sceneHtml.get(id);
      if (!html) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    sceneServer = server;
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as { port: number }).port;

    // 延迟 require：playwright 是 apps/server 的依赖（声明的是 `playwright`，不是 `playwright-core`）。
    // ★ 基准必须是 apps/server/package.json —— 从工作目录解析不到，实测报 Cannot find module。
    const { createRequire } = await import('node:module');
    const { fileURLToPath } = await import('node:url');
    const here = path.dirname(fileURLToPath(import.meta.url)); // apps/server/src/services
    const serverPkg = path.resolve(here, '../../package.json'); // apps/server/package.json
    const requireFromServer = createRequire(serverPkg);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 根依赖动态解析，避免 TS 静态路径依赖
    const { chromium } = requireFromServer('playwright') as any;
    const browser = await chromium.launch({ executablePath: chrome.path, headless: true });
    const { width, height } = CODE_VIDEO_RESOLUTIONS[input.project.resolution];
    const usedFallback: string[] = [];
    try {
      for (let i = 0; i < input.project.scenes.length; i++) {
        const scene = input.project.scenes[i];
        const page = await browser.newPage({ viewport: { width, height } });
        await page.goto(`http://127.0.0.1:${port}/${encodeURIComponent(scene.id)}`);
        await page.waitForFunction('window.ready === true', { timeout: 15000 });

        // ── 首选：页内 WebCodecs 编码（快，帧不离开浏览器） ──
        const script = buildSceneFrameScript({ width, height, fps: input.project.fps, durationSec: scene.durationSec });
        let encodedOk = false;
        try {
          const encoded = await page.evaluate(script) as { chunks: number; error: string };
          if (!encoded?.error && encoded?.chunks > 0) {
            const chunks = await page.evaluate('window.__chunks.map(c => c.data)') as number[][];
            const rawFile = path.join(input.workDir, `part-${String(i).padStart(3, '0')}-${scene.id}.h264`);
            fs.writeFileSync(rawFile, Buffer.concat(chunks.map((c) => Buffer.from(c))));
            const wrap = await runCmd(
              ffmpegStatus.ffmpeg,
              buildH264WrapArgs({ rawFile, partFile: parts[i], fps: input.project.fps }),
              { timeoutMs: 120000 },
            );
            if (wrap.ok) encodedOk = true;
            else errors.push(`场景 ${scene.id} 封装失败：${wrap.error || wrap.stderr.slice(0, 300)}`);
          } else {
            errors.push(`场景 ${scene.id} WebCodecs 编码失败：${encoded?.error || '0 帧'}，转降级截图序列`);
          }
        } catch (error: any) {
          errors.push(`场景 ${scene.id} WebCodecs 异常：${error?.message || error}，转降级截图序列`);
        }

        // ── 降级：逐帧截图 → ffmpeg libx264 编码（慢但稳） ──
        if (!encodedOk) {
          const framesDir = path.join(input.workDir, `frames-${String(i).padStart(3, '0')}-${scene.id}`);
          fs.mkdirSync(framesDir, { recursive: true });
          const totalFrames = Math.max(1, Math.floor(scene.durationSec * input.project.fps));
          let shot = 0;
          for (let f = 0; f < totalFrames; f++) {
            await page.evaluate(`window.renderAt(${f / input.project.fps})`);
            const frameFile = path.join(framesDir, `frame-${String(f + 1).padStart(6, '0')}.png`);
            await page.screenshot({ path: frameFile });
            shot++;
          }
          const encode = await runCmd(
            ffmpegStatus.ffmpeg,
            buildScreenshotEncodeArgs({ framesDir, partFile: parts[i], fps: input.project.fps }),
            { timeoutMs: 600000 },
          );
          if (encode.ok) {
            usedFallback.push(`${scene.id}(${shot} 帧截图)`);
            // 降级成功：清掉前面记录的 WebCodecs 错误，避免整体判失败
            for (let k = errors.length - 1; k >= 0; k--) {
              if (errors[k].includes(`场景 ${scene.id}`) && errors[k].includes('转降级截图序列')) errors.splice(k, 1);
            }
          } else {
            errors.push(`场景 ${scene.id} 降级编码也失败：${encode.error || encode.stderr.slice(0, 400)}`);
          }
        }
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
    // 分片编码参数一致 ⇒ concat demuxer 纯流复制（滤镜与 copy 不能共存，见 shared 注释）
    const concatListFile = path.join(input.workDir, 'concat-list.txt');
    fs.writeFileSync(concatListFile, buildConcatListContent(parts), 'utf8');
    const joinArgs = buildFfmpegArgsForProject({
      project: input.project, parts, out: input.outFile, concatListFile,
    });
    const joined = await runCmd(ffmpegStatus.ffmpeg, joinArgs, { timeoutMs: 300000 });
    if (!joined.ok) errors.push(`ffmpeg 拼接失败：${joined.error || joined.stderr.slice(0, 400)}`);
    return {
      ok: errors.length === 0,
      outFile: errors.length ? '' : input.outFile,
      chrome,
      ffmpeg: { ok: ffmpegStatus.ok, source: ffmpegStatus.source, error: joined.error },
      parts,
      errors,
      usedFallback,
    };
  } catch (error: any) {
    errors.push(`渲染异常：${error?.message || String(error)}`);
    return {
      ok: false, outFile: '', chrome,
      ffmpeg: { ok: ffmpegStatus.ok, source: ffmpegStatus.source, error: '' },
      parts: [], errors,
    };
  } finally {
    // 无论成败都关掉临时场景服务器，避免端口泄漏
    if (sceneServer) await new Promise<void>((resolve) => sceneServer!.close(() => resolve()));
  }
}
