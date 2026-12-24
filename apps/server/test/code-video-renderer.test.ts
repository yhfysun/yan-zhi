/**
 * 代码视频渲染引擎守门测试（2026-12-11）。
 * 只钉纯逻辑：Chrome 候选解析、场景页宿主、WebCodecs 脚本参数、ffmpeg 命令拼装。
 * 不跑真实 Playwright/Chrome/GPU（那属于端到端，CI 环境不稳定）。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildConcatListContent,
  buildFfmpegArgsForProject,
  buildH264WrapArgs,
  buildSceneFrameScript,
  buildSceneHostHtml,
  buildScreenshotEncodeArgs,
  playwrightChromeCandidates,
  resolveChrome,
  scenePartPath,
  systemChromeCandidates,
} from '../src/services/code-video-renderer';
import { validateCodeVideoProject } from '@yan-zhi/shared/code-video';

const project = validateCodeVideoProject({
  schemaVersion: 1,
  name: 'demo',
  resolution: '1080p',
  fps: 30,
  scenes: [
    { id: 'intro', file: 'scenes/intro.html', durationSec: 2 },
    { id: 'main', file: 'scenes/main.html', durationSec: 3 },
  ],
  audio: [{ file: 'bgm.mp3', gain: 0.2 }],
}).project!;

describe('Chrome 解析', () => {
  it('PLAYWRIGHT_BROWSERS_PATH 下的 Chromium 可被识别为 bundled 候选', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-pw-chrome-'));
    try {
      const expected = path.join(dir, 'chromium-1234', 'chrome-linux64', 'chrome');
      fs.mkdirSync(path.dirname(expected), { recursive: true });
      fs.writeFileSync(expected, '');
      expect(playwrightChromeCandidates(dir, 'linux')).toContain(expected);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('系统候选包含 Windows Chrome 与 Edge', () => {
    const list = systemChromeCandidates('win32');
    expect(list.some((p) => p.includes('Google') && p.includes('chrome.exe'))).toBe(true);
    expect(list.some((p) => p.includes('Edge') && p.includes('msedge.exe'))).toBe(true);
  });

  it('★ 解析顺序：env 优先，显式路径不存在即报错而非回落', () => {
    const exists = (p: string) => /custom[/\\]chrome\.exe$/i.test(p) || p.endsWith('bundled/chrome') || p.endsWith('system/chrome');
    const env = resolveChrome({ envPath: 'C:/custom/chrome.exe', bundledPaths: ['bundled/chrome'], exists });
    expect(env.source).toBe('env');
    expect(env.ok).toBe(true);
    const badEnv = resolveChrome({ envPath: 'C:/missing/chrome.exe', bundledPaths: ['bundled/chrome'], exists });
    expect(badEnv.source).toBe('env');
    expect(badEnv.ok).toBe(false);
    expect(badEnv.error).toContain('不存在');
  });

  it('bundled 优先于 system，都没有则 none', () => {
    const exists = (p: string) => p.includes('bundled');
    expect(resolveChrome({ bundledPaths: ['/x/bundled/chrome'], systemPaths: ['/sys/chrome'], exists }).source).toBe('bundled');
    expect(resolveChrome({ bundledPaths: [], systemPaths: ['/sys/chrome'], exists }).source).toBe('none');
  });
});

describe('场景页与 WebCodecs 脚本', () => {
  it('宿主 HTML 含 canvas#c 与注入的场景脚本', () => {
    const html = buildSceneHostHtml('window.renderAt=()=>{};');
    expect(html).toContain('canvas id="c"');
    expect(html).toContain('window.renderAt=()=>{};');
  });

  it('★ WebCodecs 脚本按 fps*duration 计算帧数', () => {
    const script = buildSceneFrameScript({ width: 1920, height: 1080, fps: 30, durationSec: 2.5 });
    expect(script).toContain('new VideoEncoder');
    expect(script).toContain('i < 75');
    expect(script).toContain('1920');
    expect(script).toContain('window.renderAt(t)');
    expect(script).toContain('await encoder.flush()');
  });

  it('★ avc level 随分辨率自适应（1080p≥4.0、4K=5.0，否则整场景掉逐帧截图降级）', () => {
    expect(buildSceneFrameScript({ width: 1280, height: 720, fps: 30, durationSec: 1 })).toContain('avc1.42001f');   // 720p → 3.1
    expect(buildSceneFrameScript({ width: 1920, height: 1080, fps: 30, durationSec: 1 })).toContain('avc1.420028');  // 1080p → 4.0
    expect(buildSceneFrameScript({ width: 3840, height: 2160, fps: 30, durationSec: 1 })).toContain('avc1.420032');  // 4K → 5.0
    // 1080p 码率应随分辨率抬高（不再是写死的 8M）
    expect(buildSceneFrameScript({ width: 1920, height: 1080, fps: 30, durationSec: 1 })).toContain('14000000');
  });

  it('分片文件名带序号与场景 id', () => {
    expect(scenePartPath('/tmp/out', { id: 'intro', file: 'a.html', durationSec: 1 }, 2)).toMatch(/part-002-intro\.mp4$/);
  });
});

describe('ffmpeg 拼接命令', () => {
  it('★ 复用 shared 纯函数：concat demuxer 流复制 + 音频 aac', () => {
    const args = buildFfmpegArgsForProject({ project, parts: ['p1.mp4', 'p2.mp4'], out: 'out.mp4', concatListFile: 'list.txt' });
    expect(args[0]).toBe('-y');
    expect(args.join(' ')).toContain('-f concat');
    expect(args.join(' ')).toContain('-c:v copy');
    expect(args.join(' ')).toContain('aac');
    expect(args[args.length - 1]).toBe('out.mp4');
  });

  it('无音频项目不带音频参数', () => {
    const noAudio = { ...project, audio: undefined };
    const args = buildFfmpegArgsForProject({ project: noAudio, parts: ['p1.mp4'], out: 'out.mp4', concatListFile: 'l.txt' });
    expect(args.join(' ')).not.toContain('aac');
    expect(args.join(' ')).not.toContain('-shortest');
  });

  it('★ concat 清单按行写绝对路径并做单引号转义', () => {
    const content = buildConcatListContent(['C:\\a\\p1.mp4', "C:\\b\\it's.mp4"]);
    expect(content).toContain("file 'C:/a/p1.mp4'");
    expect(content).toContain("it'\\''s.mp4");
  });
});

describe('降级路径命令', () => {
  it('★ WebCodecs 裸流封装：-f h264 + -c copy（不重编码）', () => {
    const args = buildH264WrapArgs({ rawFile: 'p.h264', partFile: 'p.mp4', fps: 30 });
    expect(args.join(' ')).toContain('-f h264');
    expect(args.join(' ')).toContain('-c copy');
    expect(args.join(' ')).toContain('-framerate 30');
    expect(args[args.length - 1]).toBe('p.mp4');
  });

  it('★★ 截图序列降级：libx264 + yuv420p + crf', () => {
    const args = buildScreenshotEncodeArgs({ framesDir: '/tmp/frames', partFile: 'p.mp4', fps: 30 });
    expect(args.join(' ')).toContain('frame-%06d.png');
    expect(args.join(' ')).toContain('libx264');
    expect(args.join(' ')).toContain('yuv420p');
    expect(args.join(' ')).toContain('-crf 18');
    expect(args[args.length - 1]).toBe('p.mp4');
  });
});
