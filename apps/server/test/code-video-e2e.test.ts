/**
 * 代码渲染视频 · 真实端到端（2026-12-11）。
 *
 * ★ 为什么这条必须真跑（不是 mock）：
 *   本方案的核心假设就是「WebCodecs 能在无头 Chrome 里编码」。实测发现它**依赖 secure context** ——
 *   `page.setContent()` 打开的页 `typeof VideoEncoder === 'undefined'`，必须经 http://127.0.0.1 加载。
 *   这个假设只能用真实 Chrome + ffmpeg 验证，mock 全部会骗过自己。
 *
 * 依赖：本机 Chrome/Edge + 可用 ffmpeg（应用运行时解析）。缺任一则 skip 而不是 fail ——
 * CI 无图形环境属预期，本地开发机必须过。设 YZ_CODE_VIDEO_E2E=0 可强制跳过。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderCodeVideo, resolveChrome } from '../src/services/code-video-renderer';
import { validateCodeVideoProject } from '@yan-zhi/shared/code-video';

const SCENE_A = `
const c = document.getElementById('c'); const ctx = c.getContext('2d');
c.width = 1280; c.height = 720;
window.TOTAL = 0.6;
window.ready = false;
window.renderAt = (t) => {
  ctx.fillStyle = '#0b1220'; ctx.fillRect(0, 0, 1280, 720);
  ctx.fillStyle = '#4ade80'; ctx.fillRect(120, 300, 1040 * Math.min(1, t / 0.6), 120);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 64px sans-serif'; ctx.fillText('CODE VIDEO', 120, 240);
};
window.ready = true;
`;

const SCENE_B = `
const c = document.getElementById('c'); const ctx = c.getContext('2d');
c.width = 1280; c.height = 720;
window.TOTAL = 0.5;
window.ready = false;
window.renderAt = () => {
  ctx.fillStyle = '#111827'; ctx.fillRect(0, 0, 1280, 720);
  ctx.fillStyle = '#fbbf24'; ctx.font = 'bold 80px sans-serif'; ctx.fillText('BY CODE', 120, 400);
};
window.ready = true;
`;

function makeProjectDir(): { dir: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-code-video-e2e-'));
  fs.mkdirSync(path.join(dir, 'scenes'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'scenes', 'a.html'), SCENE_A, 'utf8');
  fs.writeFileSync(path.join(dir, 'scenes', 'b.html'), SCENE_B, 'utf8');
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const enabled = process.env.YZ_CODE_VIDEO_E2E !== '0' && resolveChrome().ok;

describe.skipIf(!enabled)('code video · 真实端到端渲染', () => {
  it('两个场景合成一条 mp4，且走 WebCodecs 首选路径（非截图降级）', async () => {
    const { dir, cleanup } = makeProjectDir();
    try {
      const work = path.join(dir, 'work');
      const outFile = path.join(dir, 'out.mp4');
      fs.mkdirSync(work, { recursive: true });
      const project = validateCodeVideoProject({
        schemaVersion: 1, name: 'e2e', resolution: '720p', fps: 24,
        scenes: [
          { id: 'a', file: 'scenes/a.html', durationSec: 0.6 },
          { id: 'b', file: 'scenes/b.html', durationSec: 0.5 },
        ],
      }).project!;

      const result = await renderCodeVideo({ project, projectDir: dir, outFile, workDir: work });

      expect(result.errors).toEqual([]);
      expect(result.ok).toBe(true);
      // ★ 核心断言：WebCodecs 路径成功，没有回落到逐帧截图
      expect(result.usedFallback ?? []).toEqual([]);
      expect(fs.existsSync(outFile)).toBe(true);
      expect(fs.statSync(outFile).size).toBeGreaterThan(2000);
    } finally {
      cleanup();
    }
  }, 180000);

  it('★ 缺场景文件 → 明确失败，不产出成片', async () => {
    const { dir, cleanup } = makeProjectDir();
    try {
      const work = path.join(dir, 'work');
      fs.mkdirSync(work, { recursive: true });
      const project = validateCodeVideoProject({
        schemaVersion: 1, name: 'bad', resolution: '720p', fps: 24,
        scenes: [{ id: 'missing', file: 'scenes/nope.html', durationSec: 0.2 }],
      }).project!;
      const outFile = path.join(dir, 'bad.mp4');
      const result = await renderCodeVideo({ project, projectDir: dir, outFile, workDir: work });
      expect(result.ok).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
      expect(fs.existsSync(outFile)).toBe(false);
    } finally {
      cleanup();
    }
  }, 60000);
});
